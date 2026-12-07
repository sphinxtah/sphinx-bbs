# Changelog

All notable changes to The Sphinx BBS. Versions follow [Semantic Versioning](https://semver.org).

## [0.1.0] - 2026-12-06

The first running version: a board for playing door games together.

### Fixed
- **Local doors would not start.** Every launch ended at once with
  `Bad command or file name - G:\NODES\NODE<n>\RUN.BAT`: the door launcher
  assumed dosemu2 mounts the door directory on `G:`, but current dosemu2
  builds (2.0pre9, late 2026) use `F:`. Each session's `RUN.BAT` now maps the
  door directory to `G:` itself with `LREDIR`, so LORD and Food Fight! start
  whatever letter dosemu2 picks.
- **Reconnecting after a dropped line locked you out of the door.** A caller
  who came back while their previous door was still in its hang-up grace
  got the same node; when the old door exited, ENiGMA's cleanup deleted the
  new session's drop file and the door failed to start. The launcher now
  reads the drop file the moment it starts.
- The placeholder doors menu that the container writes before the doorkit
  has run was not valid HJSON.
- A regenerated doors menu needs `docker compose restart enigma` (ENiGMA
  keeps the menus it already had when an include changes); the doorkit and
  the docs now say so.

### Changed
- **Local doors only.** `D` on the main menu opens the doors list directly:
  `LORD` (Legend of the Red Dragon) and `FF` (Food Fight!). The DoorParty!
  and BBSLink menus, their screens and their `.env` settings are gone.
- **Callers get three things:** Doors, Private Mail and Message Areas (plus
  `G` to log off). The SysOp keeps `WFC`, `W`, `L`, `U` and `C`, which are not
  on the screen and only work for the `sysops` group.
- **Straight to the main menu.** Login no longer walks through the welcome,
  last callers, who's online, oneliners, global new scan, system stats and
  user stats screens. New users go straight to the sign-up form (no stock
  "use a proper BBS terminal" warning) and into the board afterwards, without
  the forced "feedback to SysOp" letter. Log off no longer shows the board ads.
- New main menu screen; the login, connect and web landing pages list the
  games actually hosted here.

### Removed
- Oneliners, Rumors, Global New Scan, BBS List, MRC chat, File Areas,
  ActivityPub, Achievements (and their pop-ups), Node Messages, Page SysOp,
  Feedback to SysOp, user/system stats, status, 2FA and SSH-key menus.
