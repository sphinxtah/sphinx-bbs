# Doors

Put each DOS door in its own folder here, named however you like (the
folder name is only used as `source` in `doors.json`). Door files are not
committed to git; only `doors.json` and this README are.

```
doors/
├── doors.json
├── Legend of the Red Dragon/   LORD 4.0x files (LORD.EXE, LORDCFG.EXE, *.DAT, START.BAT …)
└── Food Fight!/                FOODFITE.EXE, FOODFITE.CFG, ITEM.DAT …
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
`.orig`). It runs one-time `setup` steps (LORDCFG creates `LORD.DAT`) and
writes the Doors menu. Then restart ENiGMA½ to load it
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
| `setup` | `[{ "run": "PROG.EXE", "keys": [...], "creates": "FILE" }]`: run once with keystrokes if `creates` is missing |
| `sessionFiles` | files written before every session: `{ "path\\with\\{node}": [lines] }` |
| `run` | DOS commands that start the door (`{node}`, `{nodeDirDos}`, `{dropFile}`, `{bbsName}`, `{sysopName}`) |
| `graceSeconds` | after a hang-up, how long the door gets to save before it is stopped |

Each session's drop file is copied to `G:\NODES\NODE<n>\`. `G:` is always
the door's own directory: the session batch file maps it with `LREDIR`, since
the drive dosemu2 picks by itself changes between builds. COM1 is the
caller (dosemu2 FOSSIL loaded); every node of a door shares one directory,
which is how multi-node doors such as LORD see each other.

## Registration

LORD and Food Fight! run in their unregistered/shareware modes until you
enter registration codes (LORD: `LORDCFG` → Enter Registration Code; Food
Fight!: line 4 of `FF.CFG`, see `sessionFiles`). Running a door publicly is
subject to its own licence.

## Maintenance

LORD runs its daily maintenance itself on the first play of each day. Food
Fight!'s `FFMAINT` (purge inactive players, trim the log) is optional.
