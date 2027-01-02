#!/usr/bin/env node
//
//  dosdoor.mjs — per-session DOS door launcher (spawned by ENiGMA½)
//
//    node dosdoor.mjs DOOR_ID NODE DROPFILE_PATH SRV_PORT
//
//  ENiGMA½'s abracadabra module (io: socket) listens on 127.0.0.1:SRV_PORT and
//  hands the caller to whatever connects. This launcher:
//    1. copies the drop file to <door>/NODES/NODE<n>/ (all nodes of a door
//       share one directory, which is how LORD does multi-node)
//    2. writes the door's per-session files (e.g. LORD's NODE<n>.DAT)
//    3. runs the door in dosemu2 as the unprivileged "doors" user, with
//       COM1 piped to the session socket through socat (io: fossil), or,
//       for programs that only drive the local screen (io: console), with
//       dosemu2's terminal on a pty that socat bridges to the socket
//    4. on hang-up (ENiGMA sends SIGHUP), gives the door graceSeconds to see
//       carrier loss and save, then stops it
//

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { connectLord, trackLord } from './lord-session.mjs';
import { lordDrop } from './lord-accounts.mjs';

import {
    DOS_ROOT,
    DOORS_DIR,
    consoleWrapper,
    DOOR_DRIVE,
    HOMES_DIR,
    INSTALLED_MANIFEST,
    chownR,
    crlf,
    doorDriveBatch,
    doorSysWithAlias,
    doorTimeZone,
    doorUserIds,
    dosemuArgv,
    dosemurc,
    fill,
    loadManifest,
} from './lib.mjs';

const [doorId, nodeArg, dropPath, portArg] = process.argv.slice(2);
const node = Number.parseInt(nodeArg, 10);
const port = Number.parseInt(portArg, 10);
const logLine = msg => {
    try {
        fs.appendFileSync(path.join(HOMES_DIR, `node${node}`, 'dosdoor.log'), `${new Date().toISOString()} ${msg}\n`);
    } catch {
        /* best effort */
    }
};

function fail(msg) {
    logLine(`ERROR ${msg}`);
    console.error(`[dosdoor] ${msg}`);
    process.exit(2);
}

if (!doorId || !Number.isInteger(node) || node < 1 || !dropPath || !Number.isInteger(port)) {
    fail('usage: dosdoor.mjs DOOR_ID NODE DROPFILE_PATH SRV_PORT');
}

const manifest = loadManifest(INSTALLED_MANIFEST);
const door = manifest.doors.find(d => d.id === doorId);
if (!door) fail(`door "${doorId}" is not installed (run the doorkit installer)`);

const ids = doorUserIds();
const programDir = path.join(DOORS_DIR, door.dosDir);
const nodeDir = path.join(programDir, 'NODES', `NODE${node}`);
const home = path.join(HOMES_DIR, `node${node}`);
fs.mkdirSync(nodeDir, { recursive: true });
fs.mkdirSync(home, { recursive: true });

//  One DOS session per node at a time. A previous session on this node
//  number may still be inside its hang-up grace period: wait for it.
const pidFile = path.join(home, 'session.pid');
function groupAlive(pid) {
    try {
        process.kill(-pid, 0);
        return true;
    } catch (e) {
        return e.code !== 'ESRCH';
    }
}

async function waitForPrevious() {
    const deadline = Date.now() + (door.graceSeconds + 10) * 1000;
    let exited;
    while (fs.existsSync(pidFile)) {
        let pid;
        try {
            pid = Number(fs.readFileSync(pidFile, 'utf8'));
        } catch (e) {
            if (e.code === 'ENOENT') break;
            throw e;
        }
        if (!Number.isSafeInteger(pid) || pid <= 1) fail('invalid session.pid');
        if (!groupAlive(pid)) {
            // Give the previous launcher time to finish cleanup before
            // reusing this node. A leftover marker alone can't block it.
            if (exited === pid) break;
            exited = pid;
        }
        if (Date.now() > deadline) {
            // Only the launcher that started a group may terminate it.
            fail(`previous session ${pid} is still running on node ${node}`);
        }
        await delay(500);
    }
}

async function main() {
    //  Read the drop file before anything else. ENiGMA writes every session
    //  on a node to the same path (drop/node<n>/DOOR.SYS) and deletes it when
    //  that session's door exits. A caller who reconnects while their
    //  previous door is still in its hang-up grace gets the same node; when
    //  that old door exits, ENiGMA's cleanup deletes the *new* drop file
    //  while this launcher is still waiting below.
    const dropData = fs.readFileSync(dropPath);

    await waitForPrevious();

    const vars = {
        node,
        bbsName: manifest.bbsName,
        sysopName: manifest.sysopName,
        dropFile: path.basename(dropPath).toUpperCase(),
        nodeDirDos: `${DOOR_DRIVE}:\\NODES\\NODE${node}`,
    };

    //  drop file -> G:\NODES\NODE<n>\DOOR.SYS (etc.)
    let drop = door.dropName === 'alias' ? doorSysWithAlias(dropData) : dropData;
    if (door.id === 'lord' && door.dosDir === 'LORD' && vars.dropFile === 'DOOR.SYS') {
        drop = lordDrop(drop, DOS_ROOT);
    }
    fs.writeFileSync(path.join(nodeDir, vars.dropFile), drop);

    //  per-session files, paths relative to the door directory
    for (const [rel, lines] of Object.entries(door.sessionFiles)) {
        const target = path.join(programDir, ...fill(rel, vars).split(/[\\/]/));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const text = Array.isArray(lines) ? lines.join('\n') : String(lines);
        fs.writeFileSync(target, crlf(fill(text, vars) + '\n'));
    }

    const consoleIo = door.io === 'console';
    const runBat = [
        '@ECHO OFF',
        ...(consoleIo ? ['CLS'] : ['FOSSIL > NUL']), //  dosemu2's built-in FOSSIL driver for COM1
        ...doorDriveBatch(programDir),
        ...door.run.map(l => fill(l, vars)),
        'EXITEMU',
    ].join('\n');
    fs.writeFileSync(path.join(nodeDir, 'RUN.BAT'), crlf(runBat + '\n'));

    let hungUp = false;
    let forced = false;
    let killTimer;
    let deadline;
    const link = door.id === 'lord' && !consoleIo ? await connectLord(port, onHangup) : null;
    const rcFile = path.join(home, 'dosemurc');
    fs.writeFileSync(
        rcFile,
        consoleIo ? dosemurc({ console: true }) : dosemurc({ comExec: `socat - TCP:127.0.0.1:${link?.port ?? port}` })
    );
    chownR(nodeDir, ids);
    chownR(home, ids);
    for (const rel of Object.keys(door.sessionFiles)) {
        const target = path.join(programDir, ...fill(rel, vars).split(/[\\/]/));
        fs.chownSync(target, ids.uid, ids.gid);
    }

    const log = fs.openSync(path.join(home, 'dosemu.out'), 'w');
    //  -K puts DOS in the door directory on whatever drive dosemu2 picks, so
    //  the batch file is named relative to it; RUN.BAT then moves to G:
    let argv = dosemuArgv({ home, rcFile, programDir, command: `NODES\\NODE${node}\\RUN.BAT`, console: consoleIo });
    if (consoleIo) {
        //  socat gives dosemu2 a pty as its terminal and joins it to the
        //  caller's socket; when either side closes, the other is hung up
        const wrapper = path.join(home, 'console.sh');
        fs.writeFileSync(wrapper, consoleWrapper(argv, path.join(home, 'dosemu.out')), { mode: 0o755 });
        argv = ['socat', `TCP:127.0.0.1:${port}`, `EXEC:${wrapper},pty,setsid,ctty,rawer`];
    }
    const player = link && vars.dropFile === 'DOOR.SYS' && door.dosDir === 'LORD'
        ? trackLord({ programDir, homesDir: HOMES_DIR, node, drop, uid: ids.uid, log: logLine })
        : null;
    for (const sig of ['SIGHUP', 'SIGTERM', 'SIGINT']) process.on(sig, () => onHangup(sig));
    //  detached: its own session and process group, so the pty hang-up that
    //  ENiGMA's disconnect causes does not kill DOS before the door saves
    const child = spawn(argv[0], argv.slice(1), { detached: true, stdio: ['ignore', log, log] });
    child.on('error', err => fail(`cannot start DOS: ${err.message}`));
    if (!child.pid) return;
    fs.writeFileSync(pidFile, String(child.pid));
    const zone = doorTimeZone();
    if (!zone.ok) logLine(`WARNING time zone "${zone.wanted}" not usable; doors run on UTC and change day at the wrong hour`);
    logLine(`start door=${door.id} pid=${child.pid} port=${port} tz=${zone.tz}`);

    function onHangup(sig) {
        if (hungUp) return;
        hungUp = true;
        player?.capture(child.pid);
        link?.close();
        logLine(`${sig}: caller gone; ${door.graceSeconds}s grace for ${door.id} to save`);
        deadline = Date.now() + door.graceSeconds * 1000 + 7000;
        killTimer = setTimeout(() => {
            logLine(`grace over; stopping pid ${child.pid}`);
            try {
                process.kill(-child.pid, 'SIGTERM');
                forced = true;
            } catch {
                /* gone */
            }
            killTimer = setTimeout(() => {
                try {
                    logLine(`still running; killing pid ${child.pid}`);
                    process.kill(-child.pid, 'SIGKILL');
                    forced = true;
                } catch {
                    /* gone */
                }
            }, 5000);
        }, door.graceSeconds * 1000);
    }

    child.on('exit', async (code, signal) => {
        link?.close();
        // The dosemu shell wrapper can exit before the actual emulator.
        // Keep the escalation timer and node marker until the group exits.
        if (hungUp && link) {
            while (groupAlive(child.pid) && Date.now() < deadline) await delay(50);
            if (groupAlive(child.pid)) {
                logLine('LORD group still running; retaining node marker and skipping recovery');
                process.exit(1);
            }
            if (forced) player?.recover(child.pid);
        }
        clearTimeout(killTimer);
        try {
            if (Number(fs.readFileSync(pidFile, 'utf8')) === child.pid) fs.unlinkSync(pidFile);
        } catch {
            /* already gone */
        }
        logLine(`exit door=${door.id} code=${code} signal=${signal}${hungUp ? ' (after hang-up)' : ''}`);
        process.exit(code ?? 0);
    });
}

main().catch(e => fail(e.stack || e.message));
