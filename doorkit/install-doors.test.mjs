// Run with node --test doorkit/install-doors.test.mjs (requires id and chown).
// Only synthetic doors and temporary directories are used. No DOS emulator needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const installer = fileURLToPath(new URL('./install-doors.mjs', import.meta.url));
const lord = { id: 'lord', command: 'LORD', name: 'LORD', source: 'old', run: 'START.BAT' };
const sequel = { id: 'lord2', command: 'LORD2', name: 'LORD II', source: 'two', run: 'L2.EXE' };

function fixture(t, doors) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sphinx-doors-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const file = rel => path.join(root, rel);
    const put = (rel, bytes) => {
        fs.mkdirSync(path.dirname(file(rel)), { recursive: true });
        fs.writeFileSync(file(rel), bytes);
    };
    put('src/doors.json', JSON.stringify({ doors }));
    const run = (...args) => execFileSync(process.execPath, [installer, ...args], {
        encoding: 'utf8',
        timeout: 10000,
        env: {
            ...process.env,
            SPHINX_DOS_ROOT: file('dos'),
            SPHINX_DOOR_USER: os.userInfo().username,
            DOORKIT_SRC: file('src'),
            DOORKIT_MANIFEST: file('src/doors.json'),
            DOORKIT_MENU: file('menu.hjson'),
        },
    });
    return { file, put, run, read: rel => fs.readFileSync(file(rel), 'utf8') };
}

for (const args of [[], ['--update']]) {
    test(`${args[0] || 'install'} preserves installed LORD and still processes LORD II`, t => {
        const { file, put, run, read } = fixture(t, [
            { ...lord, setup: [{ run: 'NEVER.EXE', creates: 'MISSING.DAT' }] },
            sequel,
        ]);
        // Include a TP7 signature to catch patching even when no source file is copied.
        const program = Buffer.from('F7D0F7D2B93700F7F1', 'hex');
        put('dos/doors/LORD/lord.exe', program);
        put('dos/doors/LORD/lord.dat', 'registered');
        put('dos/doors/LORD/START.BAT', 'custom');
        put('dos/doors/LORD/DBM/IGM.EXE', 'live');
        put('src/old/LORD.EXE', '4.00');
        put('src/old/START.BAT', 'old');
        put('src/old/DBM/IGM.EXE', 'old');
        put('src/old/EXTRA.TXT', 'stale');
        put('src/two/L2.EXE', 'new');
        if (args.length) put('dos/doors/LORD2/L2.EXE', 'old');
        assert.match(run(...args), /lord: PROTECTED/);
        assert.deepEqual(fs.readFileSync(file('dos/doors/LORD/lord.exe')), program);
        assert.equal(read('dos/doors/LORD/lord.dat'), 'registered');
        assert.equal(read('dos/doors/LORD/START.BAT'), 'custom');
        assert.equal(read('dos/doors/LORD/DBM/IGM.EXE'), 'live');
        assert.ok(!fs.existsSync(file('dos/doors/LORD/EXTRA.TXT')));
        assert.equal(read('dos/doors/LORD2/L2.EXE'), 'new');
        assert.match(read('menu.hjson'), /"localDoor_lord"/);
    });
}

test('check and update protect even a partial LORD directory with a renamed ID and no source', t => {
    const { file, put, run, read } = fixture(t, [{ ...lord, id: 'dragon', dosDir: 'lord' }]);
    put('dos/doors/LORD/player.dat', 'saved');
    assert.match(run('--check'), /dragon: PROTECTED/);
    assert.ok(!fs.existsSync(file('menu.hjson')));
    assert.match(run('--update'), /dragon: PROTECTED/);
    assert.equal(read('dos/doors/LORD/player.dat'), 'saved');
});

test('a fresh install is allowed, then protected even with a custom directory', t => {
    const { put, run, read } = fixture(t, [{ ...lord, dosDir: 'DRAGON' }]);
    put('src/old/LORD.EXE', 'fresh');
    assert.doesNotMatch(run(), /PROTECTED/);
    put('src/old/LORD.EXE', 'stale');
    assert.match(run('--update'), /lord: PROTECTED/);
    assert.equal(read('dos/doors/DRAGON/LORD.EXE'), 'fresh');
});
