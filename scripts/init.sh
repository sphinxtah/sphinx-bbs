#!/usr/bin/env bash
#
#  First-run setup on the BBS VM: create .env with a fresh PORTAL_SECRET,
#  create the data directories, and build the images.
#
#    ./scripts/init.sh            # safe to re-run; never overwrites .env
#
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! -f .env ]]; then
    cp .env.example .env
    secret="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    sed -i "s/^PORTAL_SECRET=.*/PORTAL_SECRET=${secret}/" .env
    chmod 600 .env
    echo "created .env (PORTAL_MODE=setup). Review SPHINX_DOMAIN / PORTAL_TRUSTED_PROXIES."
else
    echo ".env exists; leaving it alone"
fi

mkdir -p data/enigma/{art,mods,db,filebase,logs,userdata,mail} data/dos
mkdir -p data/enigma/filebase/{vault,uploads}

echo "building images (first build takes a few minutes)..."
docker compose build

echo
echo "Next:"
echo "  1. docker compose run --rm doorkit     # install LORD, Food Fight! from ./doors"
echo "  2. docker compose up -d"
echo "  3. From your LAN, open the portal and APPLY: the first account is the SysOp."
echo "  4. Set PORTAL_MODE=public in .env, then: docker compose up -d portal"
