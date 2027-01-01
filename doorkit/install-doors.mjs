#!/usr/bin/env node
//
//  install-doors.mjs — install the DOS doors listed in doors/doors.json
//
//      docker compose run --rm doorkit                # install new doors
//      docker compose run --rm doorkit --update       # refresh programs except installed LORD
//      docker compose run --rm doorkit --check        # validate only
//      docker compose run --rm doorkit --maint        # daily door maintenance
//
//  For each door it:
//    * copies the door folder into the DOS volume (data/dos/doors/<DOSDIR>),
//      never overwriting game data (player files etc.)
//    * patches Turbo Pascal 7 "Runtime error 200" in every .EXE/.OVR
//    * runs one-time setup steps (e.g. LORDCFG to create LORD.DAT)
//    * with --maint, runs each installed door's daily "maint" commands
//      instead (e.g. Trade Wars' EXTERN); schedule it from cron
//    * writes the Doors menu (enigma/config/menus/sphinx-doors-local.hjson)
//      and its ANSI screen
//  Restart ENiGMA½ afterwards (docker compose restart enigma): it re-reads a
//  changed include but merges it under the menus it already has, so a
//  regenerated doors menu only takes effect after a restart.
//

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
    DOORS_DIR,
    DOS_ROOT,
    HOMES_DIR,
    INSTALLED_MANIFEST,
    chownR,
    crlf,
    doorDriveBatch,
    doorUserIds,
    dosemuArgv,
    dosemurc,
    isDos83,
    loadManifest,
    localDoorsArt,
} from './lib.mjs';
import { patchBuffer } from './patch-tp7.mjs';

const args = process.argv.slice(2);
const OPTS = {
    manifest: process.env.DOORKIT_MANIFEST || '/sphinx/doors-src/doors.json',
    srcDir: process.env.DOORKIT_SRC || '/sphinx/doors-src',
    menuFile: process.env.DOORKIT_MENU || '/enigma-bbs/config/menus/sphinx-doors-local.hjson',
    artFile: path.join(DOS_ROOT, 'LOCALDOORS.ANS'),
    launcher: process.env.DOORKIT_LAUNCHER || '/sphinx/doorkit/dosdoor.mjs',
    update: args.includes('--update'),
    check: args.includes('--check'),
    maint: args.includes('--maint'),
};

const log = (...m) => console.log('[doorkit]', ...m);
const die = m => {
    console.error(`[doorkit] ERROR: ${m}`);
    process.exit(1);
};

function walk(dir, base = dir) {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...walk(p, base));
        else if (e.isFile()) out.push(path.relative(base, p));
    }
    return out;
}

// LORD registration is stored in the executable as well as its data. Check
// the destination even with an older manifest, before copying or patching
// anything. Treat partial installs as protected too.
function skipInstalledLord(door) {
    if (door.id !== 'lord' && door.dosDir !== 'LORD') return false;
    const dest = path.join(DOORS_DIR, door.dosDir);
    if (!fs.existsSync(dest) || fs.readdirSync(dest).length === 0) return false;
    log(`${door.id}: PROTECTED data/dos/doors/${door.dosDir} — skipping files, patches and setup even with --update. See doors/README.md`);
    return true;
}

function installFiles(door, ids) {
    const src = path.join(OPTS.srcDir, door.source);
    if (!fs.existsSync(src)) die(`${door.id}: source folder "${door.source}" not found in doors/`);
    const dest = path.join(DOORS_DIR, door.dosDir);
    const fresh = !fs.existsSync(dest);
    fs.mkdirSync(dest, { recursive: true });

    let copied = 0;
    let kept = 0;
    for (const rel of walk(src)) {
        const parts = rel.split(path.sep);
        const bad = parts.find(p => !isDos83(p));
        if (bad) die(`${door.id}: "${rel}" is not a DOS 8.3 name; rename it in doors/${door.source}`);
        if (door.exclude.includes(parts.join('\\').toUpperCase()) || door.exclude.includes(parts.at(-1).toUpperCase())) {
            continue;
        }
        //  DOS names are case-insensitive: dosemu2 creates new files in
        //  lower case, so look for any existing case variant first
        const destParts = parts.map(p => p.toUpperCase());
        const target = path.join(dest, ...destParts);
        const dir = path.dirname(target);
        fs.mkdirSync(dir, { recursive: true });
        const existing = fs.readdirSync(dir).find(n => n.toUpperCase() === destParts.at(-1));
        if (existing && !OPTS.update) {
            kept++;
            continue;
        }
        if (existing && OPTS.update && /\.(DAT|IDX|USR|SAV|LOG)$/i.test(existing)) {
            kept++; //  --update refreshes programs and text, never game data
            continue;
        }
        const out = existing ? path.join(dir, existing) : target;
        fs.copyFileSync(path.join(src, rel), out);
        fs.chmodSync(out, 0o644); //  sources may be read-only (Windows attribs, uploads)
        copied++;
    }
    log(`${door.id}: ${fresh ? 'installed' : 'updated'} ${copied} file(s) in data/dos/doors/${door.dosDir}${kept ? `, kept ${kept} existing` : ''}`);

    if (door.patchTp7) {
        for (const rel of walk(dest)) {
            if (!/\.(EXE|OVR)$/i.test(rel)) continue;
            const file = path.join(dest, rel);
            const buf = fs.readFileSync(file);
            const r = patchBuffer(buf);
            if (r.calibrate || r.delay) {
                if (!fs.existsSync(`${file}.orig`)) fs.copyFileSync(file, `${file}.orig`);
                fs.writeFileSync(file, buf);
                log(`${door.id}: patched TP7 CRT in ${rel} (Runtime error 200 fix)`);
            }
        }
    }
    chownR(dest, ids);
    //  DOS read-only attribute (dosemu2 maps it to the host write bit). Some
    //  multi-node doors need their EXE read-only so several nodes can run it
    //  at once under DOS file sharing, e.g. Dragon's Breath Mountain.
    for (const rel of door.readOnly) {
        let file = dest;
        for (const part of rel.split(/[\\/]/)) {
            const hit = fs.existsSync(file) && fs.readdirSync(file).find(n => n.toUpperCase() === part);
            if (!hit) die(`${door.id}: readOnly file "${rel}" not found in data/dos/doors/${door.dosDir}`);
            file = path.join(file, hit);
        }
        fs.chmodSync(file, 0o444);
        log(`${door.id}: ${rel} set read-only`);
    }
    return dest;
}

//  Run a DOS program once, feeding it keystrokes, to create config files
//  that only an interactive setup program can make (LORDCFG -> LORD.DAT).
//  A step is done once its "creates" file exists or, for programs that only
//  change files that already exist (e.g. TEDIT's node records), once the
//  doorkit has written the step's "marker" file after running it.
function runSetup(door, step, dest, ids) {
    const creates = step.creates;
    if (creates && fs.readdirSync(dest).some(n => n.toUpperCase() === creates.toUpperCase())) {
        return Promise.resolve(false);
    }
    const marker = step.marker ? path.join(dest, step.marker.toUpperCase()) : null;
    if (marker && fs.existsSync(marker)) return Promise.resolve(false);
    const home = path.join(HOMES_DIR, 'setup');
    fs.mkdirSync(home, { recursive: true });
    const rcFile = path.join(home, 'dosemurc');
    fs.writeFileSync(rcFile, dosemurc());
    chownR(home, ids);
    const argv = dosemuArgv({ home, rcFile, programDir: dest, command: step.run });
    log(`${door.id}: running setup "${step.run}"${creates ? ` to create ${creates}` : ''}`);
    return new Promise((resolve, reject) => {
        const child = spawn(argv[0], argv.slice(1), { stdio: ['pipe', 'ignore', 'ignore'] });
        const keys = (step.keys || []).map(k => k.replace(/\\r/g, '\r'));
        let t = step.startDelayMs ?? 5000;
        for (const k of keys) {
            setTimeout(() => child.stdin.write(k), t);
            t += step.keyDelayMs ?? 2500;
        }
        const killer = setTimeout(() => child.kill('SIGKILL'), t + 20000);
        child.on('exit', () => {
            clearTimeout(killer);
            if (creates && !fs.readdirSync(dest).some(n => n.toUpperCase() === creates.toUpperCase())) {
                return reject(new Error(`${door.id}: setup did not create ${creates}`));
            }
            if (marker) fs.writeFileSync(marker, `done by the Sphinx doorkit ${new Date().toISOString()}\r\n`);
            chownR(dest, ids);
            resolve(true);
        });
    });
}

//  Daily maintenance: run a door's "maint" DOS commands in its directory
//  (as G:\\, like a session), headless, with a time limit.
function runMaint(door, ids) {
    const dest = path.join(DOORS_DIR, door.dosDir);
    if (!fs.existsSync(dest)) {
        log(`${door.id}: not installed, skipping maintenance`);
        return Promise.resolve();
    }
    const dir = path.join(dest, 'NODES', 'MAINT');
    fs.mkdirSync(dir, { recursive: true });
    const bat = ['@ECHO OFF', ...doorDriveBatch(dest), ...door.maint, 'EXITEMU'].join('\n');
    fs.writeFileSync(path.join(dir, 'RUN.BAT'), crlf(bat + '\n'));
    const home = path.join(HOMES_DIR, 'maint');
    fs.mkdirSync(home, { recursive: true });
    const rcFile = path.join(home, 'dosemurc');
    fs.writeFileSync(rcFile, dosemurc());
    chownR(home, ids);
    chownR(path.join(dest, 'NODES'), ids);
    const argv = dosemuArgv({ home, rcFile, programDir: dest, command: 'NODES\\MAINT\\RUN.BAT' });
    const limit = (door.maintTimeoutSeconds || 600) * 1000;
    log(`${door.id}: maintenance: ${door.maint.join(' ; ')}`);
    return new Promise(resolve => {
        const started = Date.now();
        const child = spawn(argv[0], argv.slice(1), { stdio: ['ignore', 'ignore', 'ignore'] });
        const killer = setTimeout(() => {
            log(`${door.id}: maintenance still running after ${limit / 1000}s; stopping it`);
            child.kill('SIGKILL');
        }, limit);
        child.on('exit', code => {
            clearTimeout(killer);
            chownR(dest, ids);
            log(`${door.id}: maintenance finished in ${Math.round((Date.now() - started) / 1000)}s (exit ${code})`);
            resolve();
        });
    });
}

function menuFor(doors) {
    const menus = {
        //  [D] on the main menu lands here: every local door, by command
        doorsMainMenu: {
            desc: 'Doors & Games',
            art: OPTS.artFile,
            prompt: 'sphinxCommand',
            config: { cls: true, interrupt: 'realtime' },
            submit: [
                { value: { command: 'Q' }, action: '@systemMethod:prevMenu' },
                { value: { command: 'G' }, action: '@menu:fullLogoffSequence' },
                ...doors.map(d => ({ value: { command: d.command }, action: `@menu:localDoor_${d.id}` })),
            ],
        },
    };
    for (const d of doors) {
        menus[`localDoor_${d.id}`] = {
            desc: `Playing ${d.name}`,
            //  abracadabra that the SysOp can break into (enigma/mods/sphinx)
            module: '@userModule:sphinx/sphinx_door',
            config: {
                name: d.id,
                dropFileType: d.dropFile,
                cmd: '/usr/local/bin/node',
                args: [OPTS.launcher, d.id, '{node}', '{dropFilePath}', '{srvPort}'],
                cwd: path.dirname(OPTS.launcher),
                nodeMax: d.nodeMax,
                tooManyArt: 'DOORMANY',
                io: 'socket',
                encoding: 'cp437',
            },
        };
    }
    return (
        '//\n//  GENERATED by doorkit/install-doors.mjs from doors/doors.json.\n' +
        '//  Edits here are overwritten: change doors/doors.json and re-run the doorkit.\n//\n' +
        JSON.stringify({ menus }, null, 4) +
        '\n'
    );
}

async function main() {
    let m;
    try {
        m = loadManifest(OPTS.manifest);
    } catch (e) {
        die(e.message);
    }
    log(`${m.doors.length} door(s) in ${OPTS.manifest}`);
    if (OPTS.check) {
        for (const d of m.doors) {
            if (skipInstalledLord(d)) continue;
            const src = path.join(OPTS.srcDir, d.source);
            log(`${d.id}: [${d.command}] ${d.name} <- doors/${d.source} ${fs.existsSync(src) ? 'OK' : 'MISSING'}`);
        }
        return;
    }

    const ids = doorUserIds();
    if (OPTS.maint) {
        //  the installed manifest, so maintenance matches what callers run
        const installed = fs.existsSync(INSTALLED_MANIFEST) ? loadManifest(INSTALLED_MANIFEST) : m;
        for (const door of installed.doors.filter(d => d.maint.length)) await runMaint(door, ids);
        log('maintenance done');
        return;
    }
    fs.mkdirSync(DOORS_DIR, { recursive: true });
    fs.mkdirSync(HOMES_DIR, { recursive: true });
    for (const door of m.doors) {
        if (skipInstalledLord(door)) continue;
        const dest = installFiles(door, ids);
        for (const step of door.setup) {
            await runSetup(door, step, dest, ids);
        }
    }

    fs.copyFileSync(OPTS.manifest, INSTALLED_MANIFEST);
    fs.writeFileSync(OPTS.artFile, localDoorsArt(m.doors));
    fs.writeFileSync(OPTS.menuFile, menuFor(m.doors));
    chownR(HOMES_DIR, ids);
    log(`wrote ${OPTS.menuFile} and ${OPTS.artFile}`);
    log('done. Load the new doors menu with: docker compose restart enigma');
}

main().catch(e => die(e.stack || e.message));
