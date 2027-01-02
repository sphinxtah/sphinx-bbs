// node --test doorkit/lord-session.test.mjs
// Only loopback sockets and synthetic records in temporary directories.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { connectLord, trackLord } from './lord-session.mjs';

async function connection(t) {
    const host = '127.0.0.1';
    const server = net.createServer().listen(0, host);
    t.after(() => server.close());
    await once(server, 'listening');
    const events = [];
    const link = await connectLord(server.address().port, event => events.push(event));
    t.after(link.close);
    const incoming = once(server, 'connection');
    const dos = net.createConnection({ host, port: link.port });
    t.after(() => dos.destroy());
    const [bbs] = await incoming;
    t.after(() => bbs.destroy());
    return { dos, bbs, link, events };
}

test('hang-up passes carrier loss to DOS even when the BBS socket stays open', { timeout: 5000 }, async t => {
    const { dos, bbs, link } = await connection(t);
    const screen = Buffer.of(27, 91, 49, 109, 219, 0, 255);
    const output = once(bbs, 'data');
    dos.write(screen);
    assert.deepEqual((await output)[0], screen);
    const input = once(dos, 'data');
    bbs.write('E');
    assert.equal((await input)[0].toString(), 'E');
    const ends = Promise.all([once(dos, 'end'), once(bbs, 'end')]);
    link.close();
    link.close();
    await ends;
});

test('BBS socket loss without a signal starts cleanup once', { timeout: 5000 }, async t => {
    const { dos, bbs, events } = await connection(t);
    dos.resume();
    const eof = once(dos, 'end');
    bbs.destroy();
    await eof;
    assert.deepEqual(events, ['socket closed']);
});

test('a normal DOS quit delivers the last output without starting recovery', { timeout: 5000 }, async t => {
    const { dos, bbs, events } = await connection(t);
    let output = '';
    bbs.on('data', bytes => { output += bytes; });
    const closed = once(dos, 'close');
    dos.end('Goodbye');
    await closed;
    assert.equal(output, 'Goodbye');
    assert.deepEqual(events, []);
});

function drop(name) {
    return Buffer.from([...Array(9).fill(''), name, ''].join('\r\n'), 'latin1');
}

function record(name, online) {
    const data = Buffer.alloc(236, 42);
    data[21] = name.length;
    data.write(name, 22);
    data[170] = online;
    data.writeUInt16LE(12, 171);
    data[173] = 5;
    data.write(' 9:08', 174);
    return data;
}

function game(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sphinx-lord-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const programDir = path.join(root, 'LORD');
    const homesDir = path.join(root, 'home');
    const file = path.join(programDir, 'player.dat');
    const ext = path.join(programDir, 'playext2.dat');
    function login(node, name, pid) {
        const home = path.join(homesDir, `node${node}`);
        const dir = path.join(programDir, 'NODES', `NODE${node}`);
        fs.mkdirSync(home, { recursive: true });
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(home, 'session.pid'), String(pid));
        fs.writeFileSync(path.join(dir, 'DOOR.SYS'), drop(name));
    }
    login(1, 'Alex Doe', 101);
    login(2, 'Casey', 102);
    const roster = Buffer.concat([record('CASEY ', 1), record('ALEX DOE ', 0)]);
    fs.writeFileSync(ext, Buffer.alloc(2 * 513));
    const save = () => fs.writeFileSync(file, roster);
    save();
    const logs = [];
    const start = () => trackLord({
        programDir, homesDir, node: 1, drop: drop('Alex Doe'),
        uid: fs.statSync(file).uid, log: message => logs.push(message),
    });
    return { start, login, file, ext, roster, save, logs };
}

test('forced stop clears only the offline-to-online player flag and leaves the other node intact', t => {
    const { start, file, roster, save, logs } = game(t);
    const session = start();
    roster[236 + 170] = 1;
    save();
    session.capture(101);
    roster[110]++; // the other player can keep playing
    save();
    session.recover(101);
    roster[236 + 170] = 0;
    assert.deepEqual(fs.readFileSync(file), roster);
    assert.match(logs.join(), /cleared stale on_now/);
    assert.doesNotMatch(logs.join(), /alex|casey/i);
});

for (const [scenario, change] of [
    ['node reused', g => g.login(1, 'Alex Doe', 201)],
    ['node drop file changed', g => g.login(1, 'Another', 101)],
    ['same player on another node', g => g.login(3, 'ALEX DOE', 103)],
    ['ambiguous name', g => { record('Alex Doe', 1).copy(g.roster); g.save(); }],
    ['LORD saved normally', g => { g.roster[236 + 170] = 0; g.save(); }],
    ['new login time', g => { g.roster[236 + 178]++; g.save(); }],
    ['other change to player', g => { g.roster[236 + 120]++; g.save(); }],
    ['replaced player file', g => { fs.renameSync(g.file, g.file + '.old'); g.save(); }],
    ['truncated roster', g => fs.truncateSync(g.file, 471)],
    ['incompatible companion file', g => fs.truncateSync(g.ext, 9)],
]) {
    test(`recovery leaves the roster untouched with ${scenario}`, t => {
        const g = game(t);
        const session = g.start();
        g.roster[236 + 170] = 1;
        g.save();
        session.capture(101);
        change(g);
        const expected = fs.readFileSync(g.file);
        session.recover(101);
        assert.deepEqual(fs.readFileSync(g.file), expected);
    });
}

test('a player already online at launch cannot be claimed by another session', t => {
    const g = game(t);
    g.roster[236 + 170] = 1;
    g.save();
    assert.equal(g.start(), undefined);
});

test('one unused extension slot from a cancelled signup is safe and is never edited', t => {
    const g = game(t);
    fs.appendFileSync(g.ext, Buffer.alloc(513));
    const expected = fs.readFileSync(g.ext);
    const session = g.start();
    g.roster[236 + 170] = 1;
    g.save();
    session.capture(101);
    session.recover(101);
    assert.equal(fs.readFileSync(g.file)[236 + 170], 0);
    assert.deepEqual(fs.readFileSync(g.ext), expected);
    expected[expected.length - 1] = 1;
    fs.writeFileSync(g.ext, expected);
    assert.equal(g.start(), undefined);
    fs.writeFileSync(g.ext, Buffer.alloc(4 * 513));
    assert.equal(g.start(), undefined);
});

test('a competing login at hang-up disarms recovery even if it leaves first', t => {
    const g = game(t);
    const session = g.start();
    g.roster[236 + 170] = 1;
    g.save();
    g.login(3, 'Alex Doe', 103);
    session.capture(101);
    g.login(3, 'Another', 104);
    session.recover(101);
    assert.deepEqual(fs.readFileSync(g.file), g.roster);
});

test('a missing player file on a fresh install does not prevent launch', t => {
    const g = game(t);
    fs.unlinkSync(g.file);
    assert.equal(trackLord({
        programDir: path.dirname(g.file), drop: drop('Alex Doe'),
    }), undefined);
});

test('a disconnect at the title screen cannot clear a later login', t => {
    const g = game(t);
    const session = g.start();
    session.capture(101);
    g.roster[236 + 170] = 1;
    g.save();
    session.recover(101);
    assert.deepEqual(fs.readFileSync(g.file), g.roster);
});
