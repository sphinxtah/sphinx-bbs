//  WebSocket gateway: browser <-> portal (/ws) <-> ENiGMA½ (ws://enigma:8810)
//
//  Every upgrade must pass, in order:
//    1. Origin check (only our own site may open the socket)
//    2. Mode check (setup mode: LAN/admin addresses only; closed: nobody)
//    3. A valid, unspent, IP-bound gate pass cookie (proof-of-work solved)
//    4. Per-IP connect rate, per-IP concurrency and global concurrency caps
//  Then the frames are piped untouched (telnet-over-WebSocket) and ENiGMA is
//  told the caller's real address via X-Forwarded-For.

import { WebSocket, WebSocketServer } from 'ws';
import { clientIp } from './ip.js';
import { parseCookies } from './pass.js';

export const PASS_COOKIE = 'sphinx_pass';
const TELNET_SUBPROTOCOL = 'telnet';

function reject(socket, status, text, headers = {}) {
    const body = `${text}\n`;
    const head = [
        `HTTP/1.1 ${status} ${text}`,
        'Connection: close',
        'Content-Type: text/plain; charset=utf-8',
        `Content-Length: ${Buffer.byteLength(body)}`,
        ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
    ].join('\r\n');
    try {
        socket.write(`${head}\r\n\r\n${body}`);
    } finally {
        socket.destroy();
    }
}

export function attachGateway({ server, config, passes, connections, connectLimiter, log }) {
    const wss = new WebSocketServer({
        noServer: true,
        perMessageDeflate: false,
        maxPayload: 1 << 20,
        handleProtocols: protocols => (protocols.has(TELNET_SUBPROTOCOL) ? TELNET_SUBPROTOCOL : false),
    });

    server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => socket.destroy());
        const url = new URL(req.url, 'http://portal.local');
        if (url.pathname !== '/ws') {
            return reject(socket, 404, 'Not Found');
        }

        const ip = clientIp(req, config.trustedProxies);
        const origin = req.headers.origin;
        if (!origin || !config.allowedOrigins.has(origin)) {
            log.warn({ ip, origin }, 'ws rejected: origin');
            return reject(socket, 403, 'Forbidden');
        }

        if (config.mode === 'closed' || (config.mode === 'setup' && !config.setupAllow.has(ip))) {
            log.warn({ ip, mode: config.mode }, 'ws rejected: mode');
            return reject(socket, 403, 'Forbidden');
        }

        const token = parseCookies(req.headers.cookie)[PASS_COOKIE];
        const pass = passes.redeem(token, ip);
        if (!pass.ok) {
            log.info({ ip, reason: pass.reason }, 'ws rejected: gate pass');
            return reject(socket, 401, 'Unauthorized');
        }

        const rate = connectLimiter.take(ip);
        if (!rate.ok) {
            log.warn({ ip }, 'ws rejected: connect rate');
            return reject(socket, 429, 'Too Many Requests', { 'Retry-After': rate.retryAfterSec });
        }

        const room = connections.canOpen(ip);
        if (!room.ok) {
            log.warn({ ip, reason: room.reason }, 'ws rejected: capacity');
            return reject(socket, 503, 'Busy');
        }

        wss.handleUpgrade(req, socket, head, client => bridge(client, ip));
    });

    function bridge(client, ip) {
        const release = connections.open(ip);
        const started = Date.now();
        const pending = [];
        let upstreamOpen = false;
        let closed = false;

        const upstream = new WebSocket(config.enigmaWsUrl, TELNET_SUBPROTOCOL, {
            perMessageDeflate: false,
            handshakeTimeout: 10000,
            headers: {
                'X-Forwarded-For': ip,
                'X-Real-IP': ip,
                'X-Forwarded-Proto': config.publicOrigin.startsWith('https:') ? 'https' : 'http',
            },
        });

        log.info({ ip, total: connections.total }, 'caller connected');

        const shutdown = (why, code = 1000) => {
            if (closed) return;
            closed = true;
            clearInterval(pinger);
            release();
            for (const ws of [client, upstream]) {
                try {
                    if (ws.readyState === WebSocket.OPEN) ws.close(code, why.slice(0, 120));
                    else if (ws.readyState === WebSocket.CONNECTING) ws.terminate();
                } catch {
                    /* already gone */
                }
            }
            setTimeout(() => {
                for (const ws of [client, upstream]) {
                    if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
                }
            }, 5000).unref();
            log.info({ ip, why, seconds: Math.round((Date.now() - started) / 1000) }, 'caller disconnected');
        };

        //  keep nginx and NAT boxes from timing out an idle session
        let clientAlive = true;
        client.on('pong', () => (clientAlive = true));
        const pinger = setInterval(() => {
            if (!clientAlive) return shutdown('client ping timeout', 1001);
            clientAlive = false;
            try {
                client.ping();
            } catch {
                /* closing */
            }
        }, config.pingIntervalMs);

        upstream.on('open', () => {
            upstreamOpen = true;
            for (const [data, isBinary] of pending.splice(0)) upstream.send(data, { binary: isBinary });
        });
        upstream.on('message', (data, isBinary) => {
            if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
        });
        upstream.on('close', () => shutdown('bbs closed'));
        upstream.on('error', err => {
            log.error({ ip, err: err.message }, 'upstream error');
            shutdown('bbs unavailable', 1011);
        });

        client.on('message', (data, isBinary) => {
            if (upstreamOpen && upstream.readyState === WebSocket.OPEN) {
                upstream.send(data, { binary: isBinary });
            } else if (pending.length < 256) {
                pending.push([data, isBinary]);
            }
        });
        client.on('close', () => shutdown('caller hung up'));
        client.on('error', () => shutdown('caller error', 1011));
    }

    return wss;
}
