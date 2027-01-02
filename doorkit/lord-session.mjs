import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

// ENiGMA can signal the launcher while its local socket is still open.
// Own one loopback connection so a hang-up can always give socat EOF.
// dosemu2 then drops COM1 carrier and LORD gets its normal save path.
export async function connectLord(port, onDisconnect) {
    const host = '127.0.0.1';
    let com, bbs;
    let closed = false;
    function close() {
        closed = true;
        if (server.listening) server.close();
        com?.destroy();
        bbs?.destroy();
    }
    function lost() {
        if (!closed && !com?.readableEnded) onDisconnect('socket closed');
        close();
    }
    const server = net.createServer(socket => {
        if (closed || com) return socket.destroy();
        server.close();
        com = socket;
        bbs = net.createConnection({ host, port });
        com.on('error', lost);
        bbs.on('error', lost);
        // An EOF from DOS is a normal quit. Only a BBS-side EOF starts
        // the hang-up timer if no signal was delivered.
        bbs.once('end', lost);
        com.pipe(bbs).pipe(com);
    });
    server.listen(0, host);
    await once(server, 'listening');
    return { port: server.address().port, close };
}

// LORD 4.08 (LORDSTRC.PAS). Offsets within one packed player record.
const RECORD = 236;
const REAL_NAME = 21; // Pascal string[50], matched against DOOR.SYS line 10
const ON_NOW = 170;
const TIME_ON = 173;

function nameKey(name) {
    // Only fold ASCII. A guessed conversion of a DOS name is unsafe here.
    return /^[ -~]{1,50}$/.test(name) ? name.trim().toUpperCase() : '';
}

function dropKey(drop) {
    return nameKey(drop.toString('latin1').split(/\r?\n/)[9] || '');
}

// Backing out at the new-character prompt can leave one empty extension
// record past the roster. Accept only that specific case. Never truncate it.
function validExtensions(file, count) {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile()) return false;
        const expected = count * 513;
        if (stat.size === expected) return true;
        if (stat.size !== expected + 513) return false;
        const extra = Buffer.alloc(513);
        return fs.readSync(fd, extra, 0, extra.length, expected) === extra.length && extra.every(b => b === 0);
    } finally {
        fs.closeSync(fd);
    }
}

// The normal carrier-loss path never needs to write player data. A frozen
// emulator can't save, though. Arm recovery only for a known offline player
// who subsequently went online in this session and was on at disconnect.
export function trackLord({ programDir, homesDir, node, drop, uid, log }) {
    const key = dropKey(drop);
    if (!key) return;
    const file = path.join(programDir, 'player.dat');

    function withPlayer(access, visit) {
        const { O_NOFOLLOW, O_NONBLOCK } = fs.constants;
        const fd = fs.openSync(file, access | O_NOFOLLOW | O_NONBLOCK);
        try {
            const stat = fs.fstatSync(fd);
            const { dev, ino, size } = stat;
            if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== uid ||
                !size || size % RECORD || size > RECORD * 10000 ||
                !validExtensions(path.join(programDir, 'playext2.dat'), size / RECORD)) return;
            const data = Buffer.alloc(size);
            if (fs.readSync(fd, data, 0, size, 0) !== size) return;
            let match;
            for (let pos = 0; pos < size; pos += RECORD) {
                const record = data.subarray(pos, pos + RECORD);
                const len = record[REAL_NAME];
                if (len > 50 || record[ON_NOW] > 1) return;
                if (nameKey(record.toString('latin1', REAL_NAME + 1, REAL_NAME + 1 + len)) !== key) continue;
                if (match) return; // ambiguous BBS name
                match = { dev, ino, pos, record };
            }
            if (match) return visit(match, fd);
        } finally {
            fs.closeSync(fd);
        }
    }

    function exclusive(pid) {
        // A reconnect can take a different node while the previous game
        // is still shutting down. Treat unreadable session data as unsafe.
        for (const dir of fs.readdirSync(homesDir)) {
            if (!/^node\d+$/.test(dir)) continue;
            const marker = path.join(homesDir, dir, 'session.pid');
            if (!fs.existsSync(marker)) continue;
            const file = path.join(programDir, 'NODES', dir.toUpperCase(), 'DOOR.SYS');
            const stat = fs.lstatSync(file);
            if (!stat.isFile() || stat.size > 16384) return false;
            const name = dropKey(fs.readFileSync(file));
            if (!name) return false;
            if (dir === `node${node}` ? name !== key : name === key) return false;
        }
        const own = path.join(homesDir, `node${node}`, 'session.pid');
        return Number(fs.readFileSync(own, 'utf8')) === pid;
    }

    let before, atHangup;
    try {
        before = withPlayer(fs.constants.O_RDONLY, ({ dev, ino, pos, record }) => {
            if (!record[ON_NOW]) return { dev, ino, pos };
        });
    } catch {
        return; // missing or unsupported game files must never block play
    }
    if (!before) return;
    const sameSlot = p => p.dev === before.dev && p.ino === before.ino && p.pos === before.pos;
    return {
        capture(pid) {
            try {
                if (!exclusive(pid)) return;
                atHangup = withPlayer(fs.constants.O_RDONLY, p => {
                    const r = p.record;
                    if (sameSlot(p) && r[ON_NOW] && r[TIME_ON] === 5 &&
                        /^[ 0-2]\d:[0-5]\d$/.test(r.toString('latin1', TIME_ON + 1, TIME_ON + 6))) {
                        return Buffer.from(r);
                    }
                });
            } catch {
                log('LORD hang-up snapshot unavailable');
            }
        },
        recover(pid) {
            if (!atHangup) return;
            try {
                const cleared = withPlayer(fs.constants.O_RDWR, (p, fd) => {
                    // Check the entire saved record (including game day and
                    // login time), node ownership and concurrent logins.
                    if (!sameSlot(p) || !p.record.equals(atHangup) || !exclusive(pid)) return;
                    const latest = Buffer.alloc(RECORD);
                    if (fs.readSync(fd, latest, 0, RECORD, p.pos) !== RECORD || !latest.equals(atHangup)) return;
                    return fs.writeSync(fd, Buffer.of(0), 0, 1, p.pos + ON_NOW) === 1;
                });
                if (cleared) return log('LORD cleared stale on_now after forced stop');
            } catch {
                // Never retry against a possibly different session.
            }
            log('LORD recovery skipped: session or player data could not be verified');
        },
    };
}
