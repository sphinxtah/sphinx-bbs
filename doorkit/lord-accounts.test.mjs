import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { lordDrop } from './lord-accounts.mjs';

const created = '2026-03-01T17:01:02.123-07:00';
const later = '2026-04-01T17:01:02.123-07:00';
const original = { id: 7, created, login: 'Early Name' };
const lookup = id => ({ alias: 'Caller' + id, created });

function setup(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lord-accounts-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'lord-accounts.json');
    const put = links => fs.writeFileSync(file, JSON.stringify({ version: 1, links }));
    const run = (data, query = lookup) => lordDrop(data, dir, query);
    return { file, put, run };
}

function input(id = 7, name = 'Current Name', alias = 'Caller' + id) {
    const fields = Array(52).fill('');
    fields[9] = name;
    fields[10] = '\x81\x90\xdb';
    fields[25] = String(id);
    fields[35] = alias;
    return Buffer.from(fields.join('\r\n'), 'latin1');
}
const nameOf = drop => drop.toString('latin1').split('\r\n')[9];

test('without a private link file, existing boards keep their drop file and need no database', t => {
    const { run } = setup(t);
    const source = input();
    assert.equal(run(source, () => assert.fail('unexpected lookup')), source);
});

test('a linked player keeps the original LORD login after profile and handle changes', t => {
    const { put, run } = setup(t);
    put([original, { id: 8, created: later, login: 'Other' }]);
    const source = input(7, 'Other', 'Changed');
    const result = run(source, id => {
        assert.equal(id, 7);
        return { alias: 'Changed', created };
    });
    assert.deepEqual(result, input(7, 'Early Name', 'Changed'));
    assert.equal(nameOf(source), 'Other');
    assert.equal(nameOf(run(input(8), () => ({ alias: 'Caller8', created: later }))), 'Other');
});

test('an unlinked account gets its own stable login even if it copies a linked profile name', t => {
    const { put, run } = setup(t);
    put([original]);
    const first = nameOf(run(input(9, original.login)));
    assert.notEqual(first, original.login);
    assert.equal(first, nameOf(run(input(9, 'Another'))));
    assert.notEqual(first, nameOf(run(input(10))));
    assert.notEqual(first, nameOf(run(input(9), () => ({ alias: 'Caller9', created: later }))));
});

test('missing, stale and mismatched account information cannot claim a character', t => {
    const { put, run } = setup(t);
    put([original]);
    assert.throws(() => run(input(), () => null), /verify/);
    assert.throws(() => run(input(), () => ({ ...lookup(7), created: later })), /replaced/);
    assert.throws(() => run(input(), () => ({ ...lookup(7), created: null })), /verify/);
    assert.throws(() => run(input(7, 'Early Name', 'Another')), /verify/);
    for (const id of ['', '0', '7abc', '-7', '7.0']) assert.throws(() => run(input(id)), /number/);
});

test('invalid or ambiguous links fail without reverting to the caller-supplied name', t => {
    const { put, file, run } = setup(t);
    fs.writeFileSync(file, '{');
    assert.throws(() => run(input()), /parse/);
    for (const link of [
        { ...original, id: 9, login: 'EARLY NAME' },
        { ...original, login: 'Different' },
        { ...original, id: 9, login: 'One\r\nTwo' },
    ]) {
        put([original, link]);
        assert.throws(() => run(input()), /duplicate/);
    }
    put([]);
    const generated = nameOf(run(input(8)));
    put([{ ...original, login: generated }]);
    assert.throws(() => run(input(8)), /conflicts/);
});
