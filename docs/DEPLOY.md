# Deploying The Sphinx BBS

Target layout (as built):

| Host | Role |
|---|---|
| `tsh-bbs` 10.10.50.109, Debian 13, 8 vCPU / 8 GB / 64 GB | Docker: `enigma` + `portal` containers |
| nginx VM 10.10.50.2, Debian 12 | TLS for `bbs.thesphinx.co` (Let's Encrypt via certbot's nginx plugin), proxies to `10.10.50.109:8080` |
| DNS | `A bbs → 136.63.10.16` (GoDaddy) |

## 1. Prepare the VM

```bash
sudo ./scripts/bootstrap-vm.sh --proxy-ip 10.10.50.2 --ssh-from 10.10.0.0/16
```

Installs Docker Engine + Compose from download.docker.com, sets container log
rotation, enables unattended security upgrades, and turns on `ufw`:

* SSH (22) from `10.10.0.0/16` only
* portal (8080) from the proxy `10.10.50.2` only. Docker publishes ports
  through its own iptables chain, which bypasses ufw, so the script also
  installs a `DOCKER-USER` rule (`sphinx-docker-user.service`) enforcing the
  same restriction.

## 2. Configure and build

```bash
./scripts/init.sh
```

Creates `.env` from `.env.example` with a random `PORTAL_SECRET`, creates
`data/`, and builds both images. Check these in `.env`:

| Key | Value here |
|---|---|
| `SPHINX_DOMAIN` / `SPHINX_PUBLIC_URL` | `bbs.thesphinx.co` / `https://bbs.thesphinx.co` |
| `PORTAL_TRUSTED_PROXIES` | `10.10.50.2/32` (only nginx may set X-Forwarded-For) |
| `PORTAL_MODE` | `setup` until the SysOp account exists |
| `PORTAL_SETUP_ALLOW` | who may connect during setup (your LAN, or your public IP if you come in through nginx from outside) |

## 3. Doors

Copy door folders into `doors/` (they are git-ignored), list them in
`doors/doors.json`, then:

```bash
docker compose run --rm doorkit
docker compose restart enigma    # load the regenerated Doors menu
```

See [doors/README.md](../doors/README.md).

## 4. Start, and create the SysOp

```bash
docker compose up -d
./scripts/sysop.sh create Anubis      # any handle; prompts for the password
```

The first account on an ENiGMA½ board is root and joins the `sysops` group.
`sysop.sh create` refuses to run once any account exists, so nobody can race
you to it. To change a password later: `./scripts/sysop.sh password <handle>`.

## 5. nginx (on 10.10.50.2)

`nginx/bbs.thesphinx.co.conf` is the site file. First install, done in two
steps because the TLS block needs the certificate to exist:

```bash
# stage 1: the port-80 server block only, then
sudo certbot certonly --nginx -d bbs.thesphinx.co --key-type ecdsa \
     --deploy-hook "systemctl reload nginx"
# stage 2: the full file, nginx -t, reload
```

Renewal rides on the existing `certbot-venv-renew.timer`. The port-80 redirect
is in a `location` (not at server level) so the nginx plugin can answer
ACME challenges on renewal.

## 6. Go public

Test from the LAN at `https://bbs.thesphinx.co`, then:

```bash
sed -i 's/^PORTAL_MODE=.*/PORTAL_MODE=public/' .env
docker compose up -d portal
```

## Updating

Wait for callers to log off and back up with `./scripts/backup.sh`.
For v0.4.0 rebuild both images to install the ENiGMA session hooks and
update the web portal. This update requires no door installation.

```bash
git pull --ff-only
docker compose build --pull enigma portal
docker compose up -d --wait enigma portal
docker compose exec -T enigma node - < enigma/test/session-engine.cjs
```

The last command checks idle timing and reconnects with temporary loopback
connections and an in-memory user database. It leaves live callers alone.
The build checks that the selected ENiGMA½ version (`ENIGMA_REF` in `.env`)
still has the expected WebSocket and two-factor login code. Review
`enigma/patch-session.cjs` when upgrading the engine.

## Troubleshooting

| Symptom | Look at |
|---|---|
| Browser says "The gate is shut" | `PORTAL_MODE`, and in setup mode whether your IP is in `PORTAL_SETUP_ALLOW`. The portal logs every refusal with a reason: `docker compose logs portal`. |
| "NO CARRIER" right after the puzzle | `docker compose ps`; the enigma container must be healthy. |
| Every caller has the same IP in ENiGMA logs | nginx must send `X-Forwarded-For`; `PORTAL_TRUSTED_PROXIES` must be the nginx IP. |
| A door won't start | `data/dos/home/node<N>/dosdoor.log` and `dosemu.out`, `docker compose logs enigma`. |
| LORD says a player is still "on" after a crash | LORDCFG option T; run it with `docker compose run --rm --entrypoint bash doorkit` and dosemu, or ask on the issue tracker. |
