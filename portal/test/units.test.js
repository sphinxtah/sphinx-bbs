import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../src/config.js';
import { clientIp, isSecureRequest, parseCidrList } from '../src/ip.js';
import { ConnectionTable, SlidingWindow } from '../src/limits.js';
import { PassBook, parseCookies } from '../src/pass.js';

const SECRET = 'x'.repeat(64);

test('gate pass: valid once, bound to IP, expires, rejects tampering', () => {
    let now = 1_000_000;
    const book = new PassBook({ secret: SECRET, ttlSeconds: 90, now: () => now });
    const t = book.issue('203.0.113.7');
    assert.equal(book.redeem(t, '198.51.100.1').reason, 'ip-mismatch');
    assert.deepEqual(book.redeem(t, '203.0.113.7'), { ok: true });
    assert.equal(book.redeem(t, '203.0.113.7').reason, 'replayed');

    const t2 = book.issue('203.0.113.7');
    now += 91_000;
    assert.equal(book.redeem(t2, '203.0.113.7').reason, 'expired');

    const t3 = book.issue('203.0.113.7');
    const [body, sig] = t3.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), ip: '1.2.3.4' })).toString('base64url');
    assert.equal(book.redeem(`${forged}.${sig}`, '1.2.3.4').reason, 'bad-signature');
    assert.equal(book.redeem(undefined, '1.2.3.4').reason, 'missing');

    const other = new PassBook({ secret: 'y'.repeat(64), ttlSeconds: 90, now: () => now });
    assert.equal(other.redeem(book.issue('1.2.3.4'), '1.2.3.4').reason, 'bad-signature');
});

test('cookie parsing', () => {
    assert.deepEqual(parseCookies('a=1; sphinx_pass=abc.def; b=%20x'), { a: '1', sphinx_pass: 'abc.def', b: ' x' });
    assert.deepEqual(parseCookies(''), {});
});

test('client IP: XFF only believed from trusted proxies', () => {
    const trusted = parseCidrList('10.10.50.2/32,::1/128');
    const req = (peer, xff) => ({ socket: { remoteAddress: peer }, headers: xff ? { 'x-forwarded-for': xff } : {} });
    assert.equal(clientIp(req('::ffff:10.10.50.2', '198.51.100.9'), trusted), '198.51.100.9');
    assert.equal(clientIp(req('10.10.50.2', '6.6.6.6, 198.51.100.9'), trusted), '198.51.100.9');
    assert.equal(clientIp(req('203.0.113.5', '1.1.1.1'), trusted), '203.0.113.5'); //  spoof attempt ignored
    assert.equal(clientIp(req('10.10.50.2'), trusted), '10.10.50.2');
    const https = { socket: { remoteAddress: '10.10.50.2' }, headers: { 'x-forwarded-proto': 'https' } };
    assert.equal(isSecureRequest(https, trusted), true);
    assert.equal(isSecureRequest({ ...https, socket: { remoteAddress: '8.8.8.8' } }, trusted), false);
});

test('CIDR lists', () => {
    const l = parseCidrList('10.10.0.0/16, fc00::/7');
    assert.equal(l.has('10.10.1.9'), true);
    assert.equal(l.has('10.11.0.1'), false);
    assert.equal(l.has('fd00::1'), true);
    assert.throws(() => parseCidrList('10.0.0.0/33'));
    assert.throws(() => parseCidrList('bogus'));
});

test('sliding window and connection table', () => {
    let now = 0;
    const w = new SlidingWindow({ limit: 2, windowMs: 1000, now: () => now });
    assert.equal(w.take('a').ok, true);
    assert.equal(w.take('a').ok, true);
    const r = w.take('a');
    assert.equal(r.ok, false);
    assert.ok(r.retryAfterSec >= 1);
    now = 1500;
    assert.equal(w.take('a').ok, true);

    const c = new ConnectionTable({ maxTotal: 3, maxPerIp: 2 });
    const r1 = c.open('a');
    c.open('a');
    assert.equal(c.canOpen('a').reason, 'too-many-from-ip');
    c.open('b');
    assert.equal(c.canOpen('c').reason, 'server-full');
    r1();
    r1(); //  idempotent
    assert.equal(c.canOpen('c').ok, true);
    assert.equal(c.total, 2);
});

test('config: requires a real secret and a valid mode', () => {
    assert.throws(() => loadConfig({ PORTAL_SECRET: 'short' }), /PORTAL_SECRET/);
    assert.throws(() => loadConfig({ PORTAL_SECRET: SECRET, PORTAL_MODE: 'wide-open' }), /PORTAL_MODE/);
    const c = loadConfig({ PORTAL_SECRET: SECRET, SPHINX_PUBLIC_URL: 'https://bbs.thesphinx.co/', PORTAL_MODE: 'public' });
    assert.equal(c.publicOrigin, 'https://bbs.thesphinx.co');
    assert.equal(c.allowedOrigins.has('https://bbs.thesphinx.co'), true);
});
