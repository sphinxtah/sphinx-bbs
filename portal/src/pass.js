//  "Gate passes": short-lived, single-use, IP-bound tokens issued after a
//  caller solves the proof-of-work challenge. The WebSocket gateway will not
//  open a session to the BBS without one.
//
//  Format: base64url(JSON payload) "." base64url(HMAC-SHA256(payload))

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const b64u = buf => Buffer.from(buf).toString('base64url');

export class PassBook {
    constructor({ secret, ttlSeconds, now = () => Date.now() }) {
        //  a key of its own, so the raw secret is never used directly
        this.key = createHmac('sha256', secret).update('sphinx-gate-pass-v1').digest();
        this.ttlMs = ttlSeconds * 1000;
        this.now = now;
        this.spent = new Map(); //  nonce -> expiry (ms)
    }

    issue(ip) {
        const payload = {
            v: 1,
            ip,
            exp: this.now() + this.ttlMs,
            n: b64u(randomBytes(16)),
        };
        const body = b64u(JSON.stringify(payload));
        return `${body}.${this.#sign(body)}`;
    }

    //  Returns { ok: true } or { ok: false, reason }. A good pass is spent.
    redeem(token, ip) {
        if (typeof token !== 'string' || token.length > 512 || !token.includes('.')) {
            return { ok: false, reason: 'missing' };
        }
        const [body, sig] = token.split('.', 2);
        const expected = Buffer.from(this.#sign(body));
        const given = Buffer.from(sig || '');
        if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
            return { ok: false, reason: 'bad-signature' };
        }
        let payload;
        try {
            payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
        } catch {
            return { ok: false, reason: 'malformed' };
        }
        const now = this.now();
        if (payload.v !== 1 || typeof payload.exp !== 'number' || typeof payload.n !== 'string') {
            return { ok: false, reason: 'malformed' };
        }
        if (payload.exp < now) {
            return { ok: false, reason: 'expired' };
        }
        if (payload.ip !== ip) {
            return { ok: false, reason: 'ip-mismatch' };
        }
        this.#sweep(now);
        if (this.spent.has(payload.n)) {
            return { ok: false, reason: 'replayed' };
        }
        this.spent.set(payload.n, payload.exp);
        return { ok: true };
    }

    #sign(body) {
        return createHmac('sha256', this.key).update(body).digest('base64url');
    }

    #sweep(now) {
        if (this.spent.size < 1000) return;
        for (const [n, exp] of this.spent) {
            if (exp < now) this.spent.delete(n);
        }
    }
}

export function parseCookies(header) {
    const out = {};
    for (const part of String(header || '').split(';')) {
        const i = part.indexOf('=');
        if (i < 1) continue;
        const k = part.slice(0, i).trim();
        const v = part.slice(i + 1).trim();
        if (k && !(k in out)) {
            try {
                out[k] = decodeURIComponent(v);
            } catch {
                out[k] = v;
            }
        }
    }
    return out;
}
