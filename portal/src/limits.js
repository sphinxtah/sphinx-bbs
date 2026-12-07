//  In-memory rate limiting and connection accounting, keyed by client IP.
//  The portal is a single process, so memory is the right store.

export class SlidingWindow {
    constructor({ limit, windowMs, now = () => Date.now() }) {
        this.limit = limit;
        this.windowMs = windowMs;
        this.now = now;
        this.hits = new Map(); //  key -> number[] (timestamps)
    }

    //  Records a hit if allowed. Returns { ok, retryAfterSec }.
    take(key) {
        const now = this.now();
        const cutoff = now - this.windowMs;
        const list = (this.hits.get(key) || []).filter(t => t > cutoff);
        if (list.length >= this.limit) {
            this.hits.set(key, list);
            return { ok: false, retryAfterSec: Math.max(1, Math.ceil((list[0] + this.windowMs - now) / 1000)) };
        }
        list.push(now);
        this.hits.set(key, list);
        return { ok: true, retryAfterSec: 0 };
    }

    sweep() {
        const cutoff = this.now() - this.windowMs;
        for (const [k, list] of this.hits) {
            const kept = list.filter(t => t > cutoff);
            if (kept.length) this.hits.set(k, kept);
            else this.hits.delete(k);
        }
    }
}

export class ConnectionTable {
    constructor({ maxTotal, maxPerIp }) {
        this.maxTotal = maxTotal;
        this.maxPerIp = maxPerIp;
        this.total = 0;
        this.perIp = new Map();
    }

    canOpen(ip) {
        if (this.total >= this.maxTotal) return { ok: false, reason: 'server-full' };
        if ((this.perIp.get(ip) || 0) >= this.maxPerIp) return { ok: false, reason: 'too-many-from-ip' };
        return { ok: true };
    }

    open(ip) {
        this.total++;
        this.perIp.set(ip, (this.perIp.get(ip) || 0) + 1);
        let closed = false;
        return () => {
            if (closed) return;
            closed = true;
            this.total--;
            const n = (this.perIp.get(ip) || 1) - 1;
            if (n <= 0) this.perIp.delete(ip);
            else this.perIp.set(ip, n);
        };
    }
}
