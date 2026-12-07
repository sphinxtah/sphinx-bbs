#!/usr/bin/env bash
#  The Sphinx BBS: prepare the DOS door volume, then hand off to ENiGMA½'s
#  own entrypoint (stock file seeding + pm2-runtime).
set -euo pipefail

DOS_ROOT="${SPHINX_DOS_ROOT:-/var/lib/sphinx-dos}"
MENU=/enigma-bbs/config/menus/sphinx-doors-local.hjson

mkdir -p "$DOS_ROOT/doors" "$DOS_ROOT/home"
chown doors:doors "$DOS_ROOT/home"

#  The main menu includes the generated Local Doors menu. Until the doorkit
#  has run, give it an empty one so the board starts.
if [[ ! -f "$MENU" ]]; then
    cat > "$MENU" <<'EOF'
//  Placeholder: run `docker compose run --rm doorkit` to install local doors.
{
    menus: {
        localDoorsMenu: {
            desc: Local Doors
            art: /enigma-bbs/sphinx-art/NODOORS.ANS
            prompt: sphinxCommand
            config: { cls: true }
            submit: [
                { value: { command: "Q" }, action: @systemMethod:prevMenu }
                { value: { command: "G" }, action: @menu:fullLogoffSequence }
            ]
        }
    }
}
EOF
    echo "INFO: created placeholder $MENU (no local doors installed yet)"
fi

#  Stale per-node session markers from before a restart
find "$DOS_ROOT/home" -maxdepth 2 -name session.pid -delete 2>/dev/null || true

if [[ $# -gt 0 ]]; then
    exec "$@"
fi
exec /enigma-bbs/docker/bin/docker-entrypoint.sh
