# Doors

Put each DOS door in its own folder here, named however you like (the
folder name is only used as `source` in `doors.json`). Door files are not
committed to git; only `doors.json` and this README are.

```
doors/
├── doors.json
├── Legend of the Red Dragon/   LORD 4.0x files (LORD.EXE, LORDCFG.EXE, *.DAT, START.BAT …)
├── Legend of the Red Dragon 2 New World/   LORD2 1.02 (L2.EXE, LORD2.BAT, MAP.DAT, *.REF …)
├── Food Fight!/                FOODFITE.EXE, FOODFITE.CFG, ITEM.DAT …
├── Barney Splat/               BS.EXE, BSBETA.KEY, *.TXT …
├── Trade Wars 2002/            TW2002 3.09, *unpacked* (see below)
├── dopewars/                   DOPEDOOR.EXE
└── Global War/                 GWARV27.EXE, *unpacked* (see below)
```

**Trade Wars 2002** ships as three self-extracting archives plus
`INSTALL.BAT`. Unpack them into the folder before running the doorkit (any
unzip works; this is what `INSTALL.BAT` does):

```bash
cd "doors/Trade Wars 2002"
unzip -n TWPGM.EXE                       # TW2002.EXE, TEDIT, BIGBANG, EXTERN, …
mkdir -p ANSI && (cd ANSI && unzip -n ../TWSUPP.EXE)
mkdir -p GOLD && (cd GOLD && unzip -n ../TWGOLD.EXE)
```

**Global War** 2.7 comes from its publisher, John Dailey Software
(<https://www.johndaileysoftware.com/products/bbsdoors/globalwar/>), as the
self-extracting ARJ archive `GWARV27.EXE`, SHA-256
`caaebac5d239d2b6aaac5683b2dc8cfc52f4947beffe60b93781cd0780e72b3a`. Unpack it
into the folder, then set line 1 of `WAR.CFG` to `Unregistered`, line 2 to the
board's name and line 9 to `F` (FOSSIL). 64-bit builds of `arj` wrongly report
"Damaged ARJ-SECURED archive" and refuse to unpack; a 32-bit build verifies it
("Valid ARJ-SECURITY envelope signature: John Dailey R#2890"). With the
SHA-256 checked, `arj x -he GWARV27.EXE` skips the faulty test.

File names inside a door folder must be DOS 8.3 (the installer checks).

## Install / update

**Installed LORD is protected.** Both commands that install doors skip a
nonempty `data/dos/doors/LORD/` directory, including its add-ons. Other
doors still update and LORD stays on the menu. [See the upgrade steps](#upgrading-lord).

```bash
docker compose run --rm doorkit             # install doors not yet installed
docker compose run --rm doorkit --update    # refresh other programs, skip installed LORD
docker compose run --rm doorkit --check     # report sources and protected doors
```

The installer copies each door to `data/dos/doors/<dosDir>` and patches
Turbo Pascal "Runtime error 200" in every `.EXE`/`.OVR` (originals saved as
`.orig`; turn off with `"patchTp7": false` for programs that checksum
themselves, like TW2002). It runs one-time `setup` steps (LORDCFG creates
`LORD.DAT`; BIGBANG creates the Trade Wars universe and TEDIT sets up its
node) and writes the Doors menu. Then restart ENiGMA½ to load it
(`docker compose restart enigma`; callers online are dropped): ENiGMA½
re-reads a changed include but keeps the menus it already had.

## Upgrading LORD

LORD 4.08 Beta stores registration in `LORD.EXE` as well as `lord.dat`.
Copying 4.00 programs over that installation can break registration
and leave a mix of incompatible files. Keep registered files private.

The installer reports `PROTECTED` for a nonempty destination with door ID
`lord` or DOS directory `LORD`, even with an older manifest. It skips source
copies, TP7 patches, permission changes and setup for that directory.
An empty or missing directory allows a first install. For a partial install,
inspect the directory and restore a matching backup before trying again.
LORD II is separate.

For an intentional upgrade, wait for LORD to be idle and back up the entire
installed directory, including the players, nodes and add-ons. Upgrade a
private copy using the publisher's instructions. Verify the title shows
**REGISTERED!**, returning characters can enter, and the add-ons work.
Deploy the tested changes while LORD is idle using the latest player data.
Keep the previous directory for rollback. There is no force flag.

## LORD account links

LORD finds a character by the name on line 10 of DOOR.SYS. ENiGMA normally
puts the caller's current real name there, falling back to the handle. If a
returning player sees the new-character prompt, leave it without signing up.
The character may still be intact under the previous name.

To keep logins stable, the launcher can read a private file at
`data/dos/lord-accounts.json`. Without it the original behavior continues.
The file applies only to LORD. Keep it out of Git and the DOS game directory.
Back it up with the BBS database and door saves.

1. With LORD idle, back up the installed game. For every existing character,
   verify the original BBS login in the player's `real_names` field against
   historical DOOR.SYS files or a known backup. Check the user number on
   line 26 and handle on line 36. A matching character nickname alone is
   insufficient.
2. For each verified character, record the ENiGMA user number, the exact
   `account_created` property from the user database and the original line
   10 login. Use one or two printable ASCII words, up to 32 characters total.
   Resolve any ambiguous owners or duplicate names before enabling links.
3. Test on a private copy first. Install the JSON file with access limited
   to the launcher and administrators. Keep all mapped logins unique.
   On a fresh board with **no existing characters**, use an empty `links` array.

This example uses fictional values.

```json
{
    "version": 1,
    "links": [
        { "id": 7, "created": "2026-03-01T17:01:02.123-07:00", "login": "Early Name" }
    ]
}
```

Members without a legacy link receive a stable DOS login derived from their
account number and creation time. They still choose their character names
in the game. The launcher refuses a mismatched handle, a reused linked
account number, or an invalid link file. If an account has been replaced,
check ownership before changing any links. Restore a missing file from
backup before allowing callers back in. No game installation is needed.

## LORD disconnects

When ENiGMA signals a hang-up or its local socket closes, the launcher
closes that caller's COM1 connection. LORD gets its usual chance to save
and sign the player out. The launcher waits `graceSeconds` (20 seconds by
default), then sends TERM to that DOS process group. A group still running
five seconds later gets KILL. A quiet connection or SysOp chat alone
doesn't start this timer.

**If DOS had to be stopped**, the launcher waits for the group to exit.
For the standard LORD 4.08 layout it can then clear one byte, `on_now` in
`player.dat`. This requires a unique match to the name in DOOR.SYS line 10,
an existing character offline at launch and online at hang-up, an unchanged
player record, and the same node ownership. A competing login, an uncertain
match, or an unexpected file layout skips the repair. One extra blank
`playext2.dat` slot after a cancelled signup is harmless. This cannot recover
unsaved progress or clear sessions left by a VM crash.

Check `data/dos/home/node<N>/dosdoor.log` for the hang-up, exit and any
`LORD cleared stale on_now` or `LORD recovery skipped` entry. If a player
still appears online, check for running LORD sessions before investigating
the files. Avoid resetting the roster while anyone is playing.

The launcher is mounted from the checkout. Changes apply to the next game
without a restart or door installation. Run the tests against temporary
data from the project directory.

```bash
docker compose exec -T enigma node --test /sphinx/doorkit/lord-accounts.test.mjs /sphinx/doorkit/lord-session.test.mjs
```

## doors.json

| Key | Meaning |
|---|---|
| `id` | short lowercase id (menu name, logs) |
| `command` | what callers type in the Local Doors menu (1-8 letters/digits) |
| `name`, `desc` | shown on the Local Doors screen |
| `source` | folder name under `doors/` |
| `dosDir` | 8.3 directory name in DOS (`G:\` is the door directory) |
| `dropFile` | `DOOR` (DOOR.SYS), `DORINFO` or `DOOR32` |
| `dropName` | whose name goes in `DOOR.SYS` line 10 ("User Full Name"): `real` (default), the real name from the sign-up form, or `alias`, the caller's handle. Use `alias` for doors that show that name to other players (Global War) |
| `nodeMax` | simultaneous players, `0` = unlimited |
| `exclude` | files not to install (archives, sample configs) |
| `setup` | `[{ "run": "PROG.EXE", "keys": [...], "creates": "FILE" }]`: run once with keystrokes if `creates` is missing. `"marker": "NAME.OK"` instead of `creates` for programs that only change existing files: the doorkit writes the marker after the run. `keyDelayMs` (default 2500) and `startDelayMs` (5000) pace the keys |
| `sessionFiles` | files written before every session: `{ "path\\with\\{node}": [lines] }` |
| `run` | DOS commands that start the door (`{node}`, `{nodeDirDos}`, `{dropFile}`, `{bbsName}`, `{sysopName}`) |
| `graceSeconds` | after a hang-up, how long the door gets to save before it is stopped |
| `io` | `fossil` (default): the door talks to the caller on COM1. `console`: for local-only programs that just draw on the PC screen (Dope Wars); the caller's terminal becomes the PC's screen and keyboard (dosemu2 terminal mode) |
| `maint` | DOS commands for daily maintenance, run by `doorkit --maint` (see Maintenance) |
| `patchTp7` | `false` to skip the Runtime error 200 patch |
| `readOnly` | files (relative to the door directory) to mark read-only after install, e.g. `["DBM\\DBREATH.EXE"]`: some multi-node programs need their EXE read-only so several nodes can run it at once |

Each session's drop file is copied to `G:\NODES\NODE<n>\`. `G:` is always
the door's own directory: the session batch file maps it with `LREDIR`, since
the drive dosemu2 picks by itself changes between builds. COM1 is the
caller (dosemu2 FOSSIL loaded); every node of a door shares one directory,
which is how multi-node doors such as LORD see each other.

## Notes per door

| Door | Players | Notes |
|---|---|---|
| LORD | any number | full multi-node |
| LORD II: New World | any number | real-time multi-node; arrow keys or numpad to walk |
| Food Fight! | any number | |
| BarneySplat! | one at a time | keeps scores and play counts in shared files without locking |
| Trade Wars 2002 | one at a time | the unregistered copy supports a single node; every session uses TW node 1 with `DOOR.SYS` copied to `G:\` |
| Dope Wars | any number | `io: console`; each game is separate, nothing is saved |
| Global War | any number | 3-6 players per game, one turn a day; a game in use on one node is locked on the others (`WARxx.LOK`) |

Global War takes a player's name from `DOOR.SYS` line 10 and shows it to
everyone in the game, so its entry has `"dropName": "alias"`. Its licence
forbids altering the program, hence `"patchTp7": false`; it does not need the
patch. A caller who drops mid-turn can resume it (`WARxx.REC`). If a crash
ever leaves a game "in use by another node" with nobody in the door, delete
`data/dos/doors/GWAR/war*.lok`. Renaming a user on the board does not rename
them inside their games.

## LORD In-Game Modules (IGMs)

IGMs live in their own folders inside `doors/Legend of the Red Dragon/`, so
the doorkit copies them with LORD and they appear under `G:\<FOLDER>`:

| Other Places | Folder | Version | Run line in `3RDPARTY.DAT` |
|---|---|---|---|
| Travel To Barak's House | `BARAK` | 2.02 | `G:\BARAK\BARAK.EXE *` |
| The Outlands Tavern | `OUTLANDS` | 1.6 | `G:\OUTLANDS\OUTLANDS.EXE *` |
| The Warrior's Graveyard | `GRAVEYRD` | 1.8 | `G:\GRAVEYRD\Gravyard.exe /TLord /N* /PG:\` |
| Felicity's Temple | `FELICITY` | 2.1 | `G:\FELICITY\Felicity.exe /TLord /N* /PG:\` |
| Dragon's Breath Mountain | `DBM` | 0.73 | `G:\DBM\DBREATH * G:\` |

Each IGM has its own setup program (`BARAKCFG`, `OTSETUP`, `GRASETUP`,
`FELSETUP`, `DBCFG`) that writes its config and its two lines in LORD's
`3RDPARTY.DAT`. Those files are game data under `data/dos/doors/LORD`, not
in git: after a fresh install, run each setup program once in dosemu2
(LORD path `G:\`, IGM path `G:\<FOLDER>\`).

* Dragon's Breath Mountain 0.73 dies with "Runtime error 200" under dosemu2
  unpatched. The doorkit's TP7 patch fixes `DBREATH.EXE` and `DBCFG.EXE`
  (originals kept as `.orig`); no third-party patch (CTBPPAT, DBMV74P) is
  needed. The other four IGMs were already rebuilt without the bug.
* `DBM\DBREATH.EXE` must be read-only on multi-node systems (DBM docs):
  `"readOnly"` in the LORD entry.
* `DBCFG` only saves its settings when you quit it; unregistered, Cavern
  Fights/Day (10), Max Gems (20) and Max Fairies (3) in the deposit box are
  fixed. Bank interest is 7%/day (LORD's own bank pays 10%).
* Rewards are the IGMs' built-in values. Daily limits: Barak's House one
  visit (it also costs a forest fight), one grave robbed (Graveyard), one
  blessing (Felicity), 10 cavern fights (DBM). Each IGM runs its own daily
  reset on the first visit of a new LORD day.
* To reset an IGM's player data delete `OUTLANDS\OUTLANDS.DAT` +
  `OT-USAGE.TXT`, `GRAVEYRD\PLAYER.GRA` + `COMMENT.GRA`, `FELICITY\PLAYER.FEL`
  + `WARRIOR.DAT`, or `DBM\DBMOUNT.DAT`; they are recreated on first use.
  Delete `COMMENT.GRA` together with `PLAYER.GRA`: a leftover `COMMENT.GRA`
  alone made Graveyard hang.

## Registration

These doors run in their unregistered/shareware modes until you enter
registration codes. Running a door publicly is subject to its own licence.

* LORD: `LORDCFG` → Enter Registration Code.
* Dragon's Breath Mountain: `DBCFG` → (R)egister (US$5 form in `DBM.REG`).
  Barak's House, Outlands Tavern, Warrior's Graveyard and Felicity's
  Temple are freeware.
* Food Fight!: line 4 of `FF.CFG` (see `sessionFiles`).
* LORD II: `L2CFG`. Unregistered, only part of the world is open.
* Trade Wars 2002 3.09: `TEDIT`. Unregistered: one node, no other ship
  types, no Citadels, no Photon Missiles, no editing in TEDIT, and it calls
  itself a "30-day evaluation copy".
* Global War 2.7: registration number in line 1 and the registered name in
  line 2 of `WAR.CFG`. The licence allows a 60-day trial, then register or
  remove it. Unregistered: 9 games at once, 1 game per player, finished games
  deleted after 3 days, sequential play only.
* BarneySplat!: `BSBETA.KEY` (the shipped key says "Unregistered").

## Maintenance

LORD and LORD II run their daily maintenance themselves on the first play of
each day. Food Fight!'s `FFMAINT` (purge inactive players, trim the log) is
optional.

Trade Wars 2002 needs `EXTERN` once a day (ports regenerate, aliens and
Ferrengi move, planets produce). Doors with a `maint` list get it from:

```bash
docker compose run --rm doorkit --maint
```

To run it every night at 04:05, add this to the `sphinx` user's crontab:

```
5 4 * * * cd /opt/sphinx-bbs && docker compose run --rm doorkit --maint >> data/dos/maint.log 2>&1
```
