//  The Sphinx BBS — web portal
//
//  * Landing page and the in-browser terminal (enig-term)
//  * Proof-of-work gate (ALTCHA, self-hosted, no third parties)
//  * Gated WebSocket gateway to ENiGMA½ (see gateway.js)
//  * Pass-through of ENiGMA½'s own web routes (/_enig/*, /_f/*)

import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CappedMap, create as createAltcha, deriveHmacKeySecret, randomInt } from 'altcha-lib/frameworks/express';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';

import { loadConfig } from './config.js';
import { attachGateway, PASS_COOKIE } from './gateway.js';
import { clientIp, isSecureRequest } from './ip.js';
import { ConnectionTable, SlidingWindow } from './limits.js';
import { PassBook } from './pass.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, '..', 'public');
const altchaDist = path.join(here, '..', 'node_modules', 'altcha', 'dist');

function makeLogger(level) {
    const order = { debug: 10, info: 20, warn: 30, error: 40 };
    const min = order[level] ?? 20;
    const emit = (lvl, obj, msg) => {
        if (order[lvl] < min) return;
        const line = { t: new Date().toISOString(), lvl, msg, ...(typeof obj === 'object' ? obj : { detail: obj }) };
        (lvl === 'error' ? console.error : console.log)(JSON.stringify(line));
    };
    return {
        debug: (o, m) => emit('debug', o, m),
        info: (o, m) => emit('info', o, m),
        warn: (o, m) => emit('warn', o, m),
        error: (o, m) => emit('error', o, m),
    };
}

export async function buildApp(config, { log = makeLogger(config.logLevel), termDir } = {}) {
    const passes = new PassBook({ secret: config.secret, ttlSeconds: config.pass.ttlSeconds });
    const connections = new ConnectionTable({
        maxTotal: config.limits.maxConnTotal,
        maxPerIp: config.limits.maxConnPerIp,
    });
    const connectLimiter = new SlidingWindow({ limit: config.limits.connectsPerIpPerHour, windowMs: 3600_000 });
    const challengeLimiter = new SlidingWindow({ limit: config.limits.challengesPerIpPer10Min, windowMs: 600_000 });
    const passLimiter = new SlidingWindow({ limit: config.limits.passesPerIpPer10Min, windowMs: 600_000 });
    const sweeper = setInterval(() => {
        connectLimiter.sweep();
        challengeLimiter.sweep();
        passLimiter.sweep();
    }, 60_000);
    sweeper.unref();

    const hmacSignatureSecret = `${config.secret}:altcha`;
    const altcha = createAltcha({
        deriveKey,
        hmacSignatureSecret,
        hmacKeySignatureSecret: await deriveHmacKeySecret(hmacSignatureSecret),
        store: new CappedMap({ maxSize: 50_000 }), //  each solved challenge is accepted once
        createChallengeParameters: () => ({
            algorithm: 'PBKDF2/SHA-256',
            cost: config.altcha.cost,
            counter: randomInt(config.altcha.counterMax, config.altcha.counterMin),
            expiresAt: Math.floor(Date.now() / 1000) + config.altcha.ttlSeconds,
        }),
    });

    const app = express();
    app.disable('x-powered-by');
    app.set('etag', false);

    const wsOrigin = config.publicOrigin.replace(/^http/, 'ws');
    const csp = [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "worker-src 'self' blob:",
        "style-src 'self' 'unsafe-inline'",
        `connect-src 'self' ${wsOrigin}`,
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "media-src 'self' blob: data:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ].join('; ');

    app.use((req, res, next) => {
        req.clientIp = clientIp(req, config.trustedProxies);
        if (!req.path.startsWith('/_enig/') && !req.path.startsWith('/_f/')) {
            res.set('Content-Security-Policy', csp);
        }
        res.set({
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin',
            'X-Frame-Options': 'DENY',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
            'Cross-Origin-Opener-Policy': 'same-origin',
        });
        next();
    });

    const allowedHere = req =>
        config.mode === 'public' || (config.mode === 'setup' && config.setupAllow.has(req.clientIp));

    //  ---------------------------------------------------------------- API
    app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

    app.get('/api/status', (req, res) => {
        res.set('Cache-Control', 'no-store').json({
            name: config.bbsName,
            mode: config.mode,
            open: allowedHere(req),
            callersOnline: connections.total,
            passTtlSeconds: config.pass.ttlSeconds,
        });
    });

    const gate = (limiter, label) => (req, res, next) => {
        if (!allowedHere(req)) {
            return res.status(403).json({ error: config.mode === 'closed' ? 'The board is closed.' : 'The board is not open to the public yet.' });
        }
        const r = limiter.take(req.clientIp);
        if (!r.ok) {
            log.warn({ ip: req.clientIp }, `rate limited: ${label}`);
            return res.status(429).set('Retry-After', String(r.retryAfterSec)).json({ error: 'Slow down, traveler. Try again shortly.' });
        }
        next();
    };

    app.get('/api/altcha/challenge', gate(challengeLimiter, 'challenge'), altcha.challengeHandler);

    app.post(
        '/api/pass',
        gate(passLimiter, 'pass'),
        express.json({ limit: '16kb' }),
        altcha.middleware({ throwOnFailure: false }),
        (req, res) => {
            const result = res.locals.altcha;
            if (!result || result.error) {
                log.info({ ip: req.clientIp, reason: result?.error }, 'pass refused');
                return res.status(403).json({ error: 'Verification failed. Reload and try again.' });
            }
            const token = passes.issue(req.clientIp);
            res.cookie(PASS_COOKIE, token, {
                httpOnly: true,
                sameSite: 'strict',
                secure: isSecureRequest(req, config.trustedProxies),
                path: '/ws',
                maxAge: config.pass.ttlSeconds * 1000,
            });
            res.set('Cache-Control', 'no-store').status(204).end();
        }
    );

    app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

    //  ----------------------------------------------- ENiGMA web pass-through
    const enigmaWeb = new URL(config.enigmaWebUrl);
    const proxyToEnigma = (req, res) => {
        if (!['GET', 'HEAD', 'POST'].includes(req.method)) return res.status(405).end();
        const headers = { ...req.headers };
        delete headers.cookie;
        headers['x-forwarded-for'] = req.clientIp;
        headers['x-real-ip'] = req.clientIp;
        headers['x-forwarded-proto'] = config.publicOrigin.startsWith('https:') ? 'https' : 'http';
        headers.host = new URL(config.publicUrl).host;
        const upstream = http.request(
            {
                hostname: enigmaWeb.hostname,
                port: enigmaWeb.port || 80,
                method: req.method,
                path: req.originalUrl,
                headers,
                timeout: 30_000,
            },
            up => {
                res.status(up.statusCode || 502);
                for (const [k, v] of Object.entries(up.headers)) {
                    if (!['connection', 'transfer-encoding'].includes(k)) res.setHeader(k, v);
                }
                up.pipe(res);
            }
        );
        upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
        upstream.on('error', err => {
            log.error({ err: err.message }, 'enigma web proxy error');
            if (!res.headersSent) res.status(502).type('text/plain').send('The BBS web service is unavailable.');
            else res.destroy();
        });
        req.pipe(upstream);
    };
    app.use(['/_enig', '/_f'], proxyToEnigma);

    //  ---------------------------------------------------------- static
    const staticOpts = { index: false, maxAge: '1h', fallthrough: true };
    const termRoot = termDir || process.env.ENIG_TERM_DIR || '/opt/enig-term';
    if (fs.existsSync(path.join(termRoot, 'enig-term.js'))) {
        app.use(
            '/term',
            express.static(termRoot, {
                ...staticOpts,
                maxAge: 0,
                setHeaders: (res, p) => {
                    if (p.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
                    res.setHeader('Cache-Control', 'no-cache');
                },
            })
        );
    } else {
        log.warn({ termRoot }, 'enig-term not found; /term will 404');
    }
    app.use('/vendor/altcha', express.static(altchaDist, staticOpts));

    app.get('/', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));
    app.get('/connect', (req, res) => res.sendFile(path.join(publicDir, 'connect.html')));
    app.use(express.static(publicDir, staticOpts));
    app.use((req, res) => res.status(404).sendFile(path.join(publicDir, '404.html')));

    const server = http.createServer(app);
    server.headersTimeout = 20_000;
    server.requestTimeout = 60_000;
    attachGateway({ server, config, passes, connections, connectLimiter, log });
    return { app, server, passes, connections, log };
}

//  ------------------------------------------------------------------ main
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    let config;
    try {
        config = loadConfig();
    } catch (e) {
        console.error(`[portal] configuration error: ${e.message}`);
        process.exit(1);
    }
    const { server, log } = await buildApp(config);
    server.listen(config.port, () => {
        log.info(
            {
                port: config.port,
                mode: config.mode,
                publicUrl: config.publicUrl,
                trustedProxies: config.trustedProxies.entries,
                enigma: config.enigmaWsUrl,
            },
            'The Sphinx portal is listening'
        );
    });
    const stop = sig => {
        log.info({ sig }, 'shutting down');
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 5000).unref();
    };
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGINT', () => stop('SIGINT'));
}
