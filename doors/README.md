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
└── dopewars/                   DOPEDOOR.EXE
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

File names inside a door folder must be DOS 8.3 (the installer checks).

## Install / update

```bash
docker compose run --rm doorkit             # install doors not yet installed
docker compose run --rm doorkit --update    # also refresh program files (never game data)
docker compose run --rm doorkit --check     # validate doors.json only
```

The installer copies each door to `data/dos/doors/<dosDir>` and patches
Turbo Pascal "Runtime error 200" in every `.EXE`/`.OVR` (originals saved as
`.orig`; turn off with `"patchTp7": false` for programs that checksum
themselves, like TW2002). It runs one-time `setup` steps (LORDCFG creates
`LORD.DAT`; BIGBANG creates the Trade Wars universe and TEDIT sets up its
node) and writes the Doors menu. Then restart ENiGMA½ to load it
(`docker compose restart enigma`; callers online are dropped): ENiGMA½
re-reads a changed include but keeps the menus it already had.

## doors.json

| Key | Meaning |
|---|---|
| `id` | short lowercase id (menu name, logs) |
| `command` | what callers type in the Local Doors menu (1-8 letters/digits) |
| `name`, `desc` | shown on the Local Doors screen |
| `source` | folder name under `doors/` |
| `dosDir` | 8.3 directory name in DOS (`G:\` is the door directory) |
| `dropFile` | `DOOR` (DOOR.SYS), `DORINFO` or `DOOR32` |
| `nodeMax` | simultaneous players, `0` = unlimited |
| `exclude` | files not to install (archives, sample configs) |
| `setup` | `[{ "run": "PROG.EXE", "keys": [...], "creates": "FILE" }]`: run once with keystrokes if `creates` is missing. `"marker": "NAME.OK"` instead of `creates` for programs that only change existing files: the doorkit writes the marker after the run. `keyDelayMs` (default 2500) and `startDelayMs` (5000) pace the keys |
| `sessionFiles` | files written before every session: `{ "path\\with\\{node}": [lines] }` |
| `run` | DOS commands that start the door (`{node}`, `{nodeDirDos}`, `{dropFile}`, `{bbsName}`, `{sysopName}`) |
| `graceSeconds` | after a hang-up, how long the door gets to save before it is stopped |
| `io` | `fossil` (default): the door talks to the caller on COM1. `console`: for local-only programs that just draw on the PC screen (Dope Wars); the caller's terminal becomes the PC's screen and keyboard (dosemu2 terminal mode) |
| `maint` | DOS commands for daily maintenance, run by `doorkit --maint` (see Maintenance) |
| `patchTp7` | `false` to skip the Runtime error 200 patch |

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

## Registration

These doors run in their unregistered/shareware modes until you enter
registration codes. Running a door publicly is subject to its own licence.

* LORD: `LORDCFG` → Enter Registration Code.
* Food Fight!: line 4 of `FF.CFG` (see `sessionFiles`).
* LORD II: `L2CFG`. Unregistered, only part of the world is open.
* Trade Wars 2002 3.09: `TEDIT`. Unregistered: one node, no other ship
  types, no Citadels, no Photon Missiles, no editing in TEDIT, and it calls
  itself a "30-day evaluation copy".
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

On tsh-bbs this runs from the `sphinx` user's crontab at 04:05:

```
5 4 * * * cd /opt/sphinx-bbs && docker compose run --rm doorkit --maint >> data/dos/maint.log 2>&1
```
