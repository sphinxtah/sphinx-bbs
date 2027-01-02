# Changelog

All notable changes to The Sphinx BBS. Versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.4.0] - 2027-01-02

### Added
- Web callers who are already online can [resume their session](docs/ARCHITECTURE.md#resuming-a-session)
  after signing in again, including two-factor authentication when enabled.
  Press **Y** to move the current screen, keyboard and game to the new
  connection. The original node stays online. **Enter** declines.

### Changed
- The signed-in BBS idle timeout increases from 15 minutes to one hour.
  The login screen still times out after three minutes.
- [Rebuild both images](docs/DEPLOY.md#updating) for this release. The ENiGMA
  image includes the new connection and authentication hooks.

## [0.3.1] - 2027-01-01

### Added
- [Private LORD account links](doors/README.md#lord-account-links) preserve a
  character's original login through changes to the member's profile or
  handle. The launcher verifies the account number and creation date before
  using a saved link. Existing boards can opt in after matching their roster.

### Fixed
- A cancelled character signup can leave one blank extension record.
  Disconnect recovery accepts that empty slot and leaves it intact.
- [LORD disconnects](doors/README.md#lord-disconnects) now drop the caller's
  carrier even if the BBS keeps its socket open. After a forced stop, the
  launcher can clear a verified stale online flag for just that player.
- The doorkit skips installed LORD during normal installs and `--update`
  so old program files cannot replace the registered game. Run `--check`
  to see its protection status. See [Upgrading LORD](doors/README.md#upgrading-lord).

## [0.3.0] - 2026-12-28

Running the board from inside the board: a SysOp menu, full member management
and chat that reaches callers in their games. Plus one new door, Global War.

### Added
- **Global War 2.7** (`GW`): 3-6 player world conquest, multi-node, one turn a
  day (see `doors/README.md`).
- Doorkit `"dropName": "alias"`: gives a door the caller's handle instead of
  the real name from the sign-up form. Global War shows that name to every
  player.
- **SysOp chat inside doors.** `B` on the `WFC` dashboard now works on a caller
  who is in a door: the door is paused, both sides chat on the split screen,
  and the caller drops back into the same game session with its screen
  redrawn. Stock ENiGMA½ let the door draw over the chat, played the caller's
  chat lines into the game and started the door a second time afterwards.
  The Doors menu uses the new `enigma/mods/sphinx/sphinx_door.js`.
- **SysOp menu.** The SysOp's main menu shows the SysOp commands next to the
  callers' ones. Callers still get the ordinary menu.
- **Member management in the BBS.** `U` on the SysOp menu lists every member
  (find, sort, add) and opens one to edit the profile, rename, set a new
  password, suspend for 1 to 60 days, lock, disconnect or delete. A suspension
  ends by itself; until then the login screen says when that is. Deleting also
  unlinks the member's old messages, because ENiGMA½ gives a deleted newest
  member's number to the next one who signs up. The SysOp's own account cannot
  be suspended, locked or deleted from here.

### Fixed
- **`WFC` opens for the SysOp.** It had been left on ENiGMA½'s default access
  rule (2FA and a `wfc` group, neither used here), so the command did nothing.
- **A caller's command after a SysOp one is no longer lost.** Typing `W`, `L`,
  `U`, `C` or `WFC` without being the SysOp left that text in front of the next
  command.

## [0.2.0] - 2026-12-24

More to play, and a day that starts at midnight: four new doors, five LORD
In-Game Modules, and doors that reset on local time.

### Added
- **LORD In-Game Modules.** Barak's House 2.02, The Outlands Tavern 1.6,
  The Warrior's Graveyard 1.8, Felicity's Temple 2.1 and Dragon's Breath
  Mountain 0.73 in LORD's Other Places menu (see `doors/README.md`).
- Doorkit `"readOnly"`: files to mark read-only after install (Dragon's
  Breath Mountain needs `DBREATH.EXE` read-only for multi-node use).
- **Four new doors.** `LORD2` (LORD II: New World, real-time multi-node),
  `TW` (Trade Wars 2002 3.09), `BS` (BarneySplat!) and `DW` (Dope Wars).
  Trade Wars and BarneySplat! take one caller at a time (see
  `doors/README.md`).
- **Console doors.** `"io": "console"` runs programs that only draw on the
  PC screen (Dope Wars) in dosemu2's terminal mode, with the caller's
  terminal as screen and keyboard.
- **Daily door maintenance.** `docker compose run --rm doorkit --maint` runs
  each door's `maint` commands (Trade Wars' `EXTERN`); schedule it nightly with
  cron (see `doors/README.md`).
- Doorkit `setup` steps can use a `marker` file instead of `creates`, and a
  door can opt out of the Runtime error 200 patch with `"patchTp7": false`
  (TW2002 checksums its own program files).

### Fixed
- **The doors' day now starts at midnight local time.** The enigma image had
  lost its zone files (`apt-get autoremove` took `tzdata` out), so `TZ` was
  ignored and doors reset at midnight UTC, 5 pm in Phoenix. The image installs
  `tzdata`, and the `doorkit` service gets `TZ` too. The door launcher also
  started DOS with `env -i`, which dropped `TZ` again; it now passes `TZ` on,
  logs it in `dosdoor.log` (`tz=`), and logs a warning if the zone is unusable.
- **Zombie processes.** Every finished door session left defunct
  `dosemu2.bin` and `socat` processes in the enigma container, because its
  PID 1 (pm2-runtime) does not reap orphans. The container now runs with
  `init: true`.

### Changed
- The connect screen, main menu, login screen and web landing page list the
  new games.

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
