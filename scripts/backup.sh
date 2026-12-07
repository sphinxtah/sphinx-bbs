#!/usr/bin/env bash
#
#  Back up The Sphinx BBS: data/, .env, doors/ and the tracked config.
#  SQLite databases are copied with the board paused for consistency.
#
#    ./scripts/backup.sh [DEST_DIR]      # default: ./backups
#
set -euo pipefail
cd "$(dirname "$0")/.."
dest="${1:-backups}"
mkdir -p "$dest"
stamp="$(date +%Y%m%d-%H%M%S)"
out="$dest/sphinx-bbs-$stamp.tar.gz"

running=0
if docker compose ps --status running --services 2>/dev/null | grep -qx enigma; then
    running=1
    echo "pausing enigma for a consistent copy..."
    docker compose pause enigma >/dev/null
fi
trap '[[ $running == 1 ]] && docker compose unpause enigma >/dev/null' EXIT

tar -czf "$out" --exclude='data/enigma/logs' data .env doors enigma/config
echo "wrote $out ($(du -h "$out" | cut -f1))"

#  keep the newest 14
ls -1t "$dest"/sphinx-bbs-*.tar.gz 2>/dev/null | tail -n +15 | xargs -r rm --
