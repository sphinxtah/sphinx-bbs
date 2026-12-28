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

import {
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
async function waitForPrevious() {
    const deadline = Date.now() + (door.graceSeconds + 10) * 1000;
    while (fs.existsSync(pidFile)) {
        const pid = Number(fs.readFileSync(pidFile, 'utf8'));
        let alive = false;
        try {
            process.kill(pid, 0);
            alive = true;
        } catch {
            /* gone */
        }
        if (!alive) break;
        if (Date.now() > deadline) {
            logLine(`previous session ${pid} did not finish; stopping it`);
            try {
                process.kill(-pid, 'SIGKILL');
            } catch {
                /* gone */
            }
            break;
        }
        await new Promise(r => setTimeout(r, 500));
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
    fs.writeFileSync(
        path.join(nodeDir, vars.dropFile),
        door.dropName === 'alias' ? doorSysWithAlias(dropData) : dropData
    );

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

    const rcFile = path.join(home, 'dosemurc');
    fs.writeFileSync(
        rcFile,
        consoleIo ? dosemurc({ console: true }) : dosemurc({ comExec: `socat - TCP:127.0.0.1:${port}` })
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
    //  detached: its own session and process group, so the pty hang-up that
    //  ENiGMA's disconnect causes does not kill DOS before the door saves
    const child = spawn(argv[0], argv.slice(1), { detached: true, stdio: ['ignore', log, log] });
    fs.writeFileSync(pidFile, String(child.pid));
    const zone = doorTimeZone();
    if (!zone.ok) logLine(`WARNING time zone "${zone.wanted}" not usable; doors run on UTC and change day at the wrong hour`);
    logLine(`start door=${door.id} pid=${child.pid} port=${port} tz=${zone.tz}`);

    let hungUp = false;
    let killTimer = null;
    const onHangup = sig => {
        if (hungUp) return;
        hungUp = true;
        logLine(`${sig}: caller gone; ${door.graceSeconds}s grace for ${door.id} to save`);
        killTimer = setTimeout(() => {
            logLine(`grace over; stopping pid ${child.pid}`);
            try {
                process.kill(-child.pid, 'SIGTERM');
            } catch {
                /* gone */
            }
            setTimeout(() => {
                try {
                    process.kill(-child.pid, 'SIGKILL');
                } catch {
                    /* gone */
                }
            }, 5000).unref();
        }, door.graceSeconds * 1000);
    };
    for (const sig of ['SIGHUP', 'SIGTERM', 'SIGINT']) process.on(sig, () => onHangup(sig));

    child.on('exit', (code, signal) => {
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
