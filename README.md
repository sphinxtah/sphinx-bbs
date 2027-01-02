# The Sphinx BBS

A retro bulletin board system you reach from a web browser, built for one job:
playing classic DOS door games together. Callers get **Doors** (Legend of the
Red Dragon and LORD II: New World in true multi-node, Trade Wars 2002, Food
Fight!, BarneySplat!, Dope Wars), **Private Mail** and **Message Areas**, and
nothing else to wade through. It looks and feels like a 1990s
Wildcat!-era board, but runs on modern, self-hosted software in Docker.

**Version:** 0.4.0 (see [CHANGELOG.md](CHANGELOG.md))

**Already online?** Sign in again in the web terminal. Complete two-factor
authentication if enabled, then press **Y** at the resume prompt to pick up
your existing menu or game in this window. The old connection closes.
**N**, **Enter** or 30 seconds without a reply leaves the old session alone.
Only a session still running on the board can be resumed.

The BBS idle timeout is **one hour** after sign-in and three minutes at
the login screen. Individual games can have their own time limits.

```
 Browser ──HTTPS/WSS──▶ nginx (TLS, 10.10.50.2) ──▶ portal :8080 ──ws──▶ ENiGMA½ ──▶ dosemu2 (LORD, …)
          bbs.thesphinx.co                          proof-of-work gate        BBS engine     one DOS VM per caller,
                                                    + rate limits            unlimited nodes  shared door directory
```

| Piece | What it is |
|---|---|
| [ENiGMA½](https://github.com/NuSkooler/enigma-bbs) v0.7.0 | The BBS engine (Node.js, BSD-2). Unlimited simultaneous callers, local accounts, menus/themes in HJSON. |
| `portal/` | Our web front end: landing page, the [enig-term](https://github.com/NuSkooler/enig-term) browser terminal, a self-hosted [ALTCHA](https://altcha.org) proof-of-work gate, and the WebSocket gateway to ENiGMA½. |
| `doorkit/` | Installs DOS doors from `doors/` and launches them per session in [dosemu2](https://github.com/dosemu2/dosemu2) as an unprivileged user, with COM1 bridged to the caller. |
| `enigma/` | Board config (`config/`), Sphinx ANSI screens (`art/sphinx/`), the one-screen login, member management and the doors' SysOp-chat pause (`mods/sphinx/`), the image Dockerfile, the SysOp tool. |
| `tools/art/` | Generators for the ANSI screens: `make_art.py` writes them all, `make_login.py` the login screen. |

## Quick start (on the BBS VM)

```bash
git clone https://github.com/sphinxtah/sphinx-bbs.git && cd sphinx-bbs
sudo ./scripts/bootstrap-vm.sh --proxy-ip 10.10.50.2 --ssh-from 10.10.0.0/16   # Docker, firewall
./scripts/init.sh                      # .env + secrets + data dirs + image build
#   copy your door folders into ./doors (see doors/README.md)
docker compose run --rm doorkit        # install the doors in ./doors
docker compose up -d
./scripts/sysop.sh create <handle>     # the SysOp account (asks for a password)
#   test from your LAN, then open it to the world:
sed -i 's/^PORTAL_MODE=.*/PORTAL_MODE=public/' .env && docker compose up -d portal
```

Full walkthrough: [docs/DEPLOY.md](docs/DEPLOY.md). How it fits together and
why: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Doors: [doors/README.md](doors/README.md).

## Everyday SysOp commands

| Task | Command |
|---|---|
| Logs | `docker compose logs -f enigma portal` |
| Reset a password | `./scripts/sysop.sh password <handle>` |
| ENiGMA½ admin CLI | `docker compose exec enigma ./oputil.js user list` |
| Local SysOp telnet | `ssh -L 2323:127.0.0.1:2323 you@vm`, then SyncTERM to `localhost:2323` |
| Add/refresh doors | edit `doors/doors.json`, then `docker compose run --rm doorkit && docker compose restart enigma` |
| Update to a new release | `git pull && docker compose up -d --build && docker compose run --rm doorkit && docker compose restart enigma` |
| Close the board for maintenance | `PORTAL_MODE=closed` in `.env`, `docker compose up -d portal` |
| Backup | `./scripts/backup.sh` |

**LORD upgrades are manual.** The doorkit skips an installed LORD even with
`--update` to preserve its registration. [Check protection and upgrade LORD](doors/README.md#upgrading-lord).

**LORD account links.** A private [account file](doors/README.md#lord-account-links)
keeps returning players connected to their characters after profile changes.
Match existing characters before enabling it on an established board.

Menus and config in `enigma/config/` hot-reload: save the file and ENiGMA½
picks it up. If a change does not show, `docker compose restart enigma`.

Callers sign up by typing `NEW` as their user name on the login screen
(`OFF` hangs up). After login they land on the main menu: `D` Doors, `E`
Private Mail, `M` Message Areas, `G` Goodbye.

The SysOp gets a main menu that also shows these (`sysops` group only;
anyone else just sees the ordinary menu redrawn):

| Command | What |
|---|---|
| `WFC` | Waiting-for-caller dashboard: who is on and what they are doing. Press a node number, then `B` to break in for a chat (also works while they are in a door), `S` to send a message, `K` to kick; `?` for help. Web only (needs https), not the maintenance telnet port |
| `U` | Members: list, find, add, edit, new password, suspend 1-60 days, lock, disconnect, delete. Web only |
| `W` / `L` | Who's online / last callers |
| `C` | Your own account settings | The first account ever created is the SysOp, which is why
`sysop.sh create` runs before the portal goes public.

## What is not in this repo

Door game files (LORD, Trade Wars 2002, …) are third-party software and are never
committed; put them in `doors/` on the server. `data/` (user database,
messages, door saves) and `.env` (secrets) are ignored by git.

## Licence

MIT for the code in this repository (see `LICENSE`). ENiGMA½ and enig-term
are BSD-2-Clause, dosemu2 is GPL-2.0, ALTCHA is MIT; each is used as
published, not modified here.
