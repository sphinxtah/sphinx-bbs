#!/usr/bin/env bash
#
#  SysOp account management (run on the BBS VM, from the repo directory)
#
#    ./scripts/sysop.sh create  <handle>   # make the SysOp (must be the first account)
#    ./scripts/sysop.sh password <handle>  # reset any account's password
#
#  You will be prompted for the password (hidden). The stack must be running.
#
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -ne 2 ]]; then
    sed -n '3,9p' "$0"
    exit 2
fi
exec docker compose exec -it enigma node /sphinx/tools/sysop.js "$1" "$2"
