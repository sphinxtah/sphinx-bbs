#!/usr/bin/env bash
#
#  Prepare a fresh Debian 12/13 or Ubuntu 22.04/24.04 VM for The Sphinx BBS:
#  Docker Engine + Compose plugin (official repo), log rotation, automatic
#  security updates, and a firewall that only lets the reverse proxy reach
#  the portal.
#
#  Usage:  sudo ./scripts/bootstrap-vm.sh --proxy-ip 10.10.50.2 [--ssh-from 10.10.50.0/24]
#
set -euo pipefail

PROXY_IP=""
SSH_FROM=""
PORTAL_PORT="${PORTAL_PORT:-8080}"
while [[ $# -gt 0 ]]; do
    case "$1" in
        --proxy-ip) PROXY_IP="$2"; shift 2 ;;
        --ssh-from) SSH_FROM="$2"; shift 2 ;;
        --portal-port) PORTAL_PORT="$2"; shift 2 ;;
        -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
        *) echo "unknown option: $1" >&2; exit 2 ;;
    esac
done

[[ $EUID -eq 0 ]] || exec sudo -E bash "$0" "$@"
# shellcheck disable=SC1091
. /etc/os-release
case "$ID" in debian|ubuntu) ;; *) echo "Unsupported distribution: $ID" >&2; exit 1 ;; esac

echo "==> Base packages"
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg git make rsync ufw unattended-upgrades apt-listchanges >/dev/null

echo "==> Docker Engine (download.docker.com, $ID $VERSION_CODENAME)"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
        > /etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
fi

#  Rotate container logs instead of letting them fill the disk
if [[ ! -f /etc/docker/daemon.json ]]; then
    cat > /etc/docker/daemon.json <<'EOF'
{
    "log-driver": "local",
    "log-opts": { "max-size": "20m", "max-file": "5" }
}
EOF
fi
systemctl enable --now docker >/dev/null
systemctl restart docker

if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != "root" ]]; then
    usermod -aG docker "$SUDO_USER"
    echo "    added $SUDO_USER to the docker group (log out and back in to use it)"
fi

echo "==> Automatic security updates"
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

if [[ -n "$PROXY_IP" ]]; then
    echo "==> Firewall (ufw): SSH${SSH_FROM:+ from $SSH_FROM}, portal :$PORTAL_PORT from $PROXY_IP only"
    ufw --force reset >/dev/null
    ufw default deny incoming >/dev/null
    ufw default allow outgoing >/dev/null
    if [[ -n "$SSH_FROM" ]]; then
        ufw allow from "$SSH_FROM" to any port 22 proto tcp >/dev/null
    else
        ufw allow 22/tcp >/dev/null
    fi
    ufw allow from "$PROXY_IP" to any port "$PORTAL_PORT" proto tcp >/dev/null
    ufw --force enable >/dev/null
    #  Docker publishes ports through its own iptables chain, which bypasses
    #  ufw. Restrict the published portal port there as well.
    mkdir -p /etc/sphinx-bbs
    cat > /etc/sphinx-bbs/docker-user-rules.sh <<EOF
#!/bin/sh
# Only the reverse proxy may reach the published portal port.
iptables -N SPHINX-PORTAL 2>/dev/null || iptables -F SPHINX-PORTAL
iptables -A SPHINX-PORTAL -s $PROXY_IP -j RETURN
iptables -A SPHINX-PORTAL -s 127.0.0.0/8 -j RETURN
iptables -A SPHINX-PORTAL -j DROP
iptables -C DOCKER-USER -p tcp -m conntrack --ctorigdstport $PORTAL_PORT --ctdir ORIGINAL -j SPHINX-PORTAL 2>/dev/null \\
  || iptables -I DOCKER-USER -p tcp -m conntrack --ctorigdstport $PORTAL_PORT --ctdir ORIGINAL -j SPHINX-PORTAL
EOF
    chmod +x /etc/sphinx-bbs/docker-user-rules.sh
    cat > /etc/systemd/system/sphinx-docker-user.service <<'EOF'
[Unit]
Description=The Sphinx BBS: restrict the published portal port to the reverse proxy
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
ExecStart=/etc/sphinx-bbs/docker-user-rules.sh
RemainAfterExit=yes

[Install]
WantedBy=docker.service
EOF
    systemctl daemon-reload
    systemctl enable --now sphinx-docker-user.service >/dev/null
fi

echo "==> Done"
docker --version
docker compose version
