//  The Sphinx BBS portal: configuration from the environment.
//  Every value has a safe default except PORTAL_SECRET and SPHINX_PUBLIC_URL.

import { parseCidrList } from './ip.js';

const int = (name, def, min = 0) => {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return def;
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n) || n < min) {
        throw new Error(`${name} must be an integer >= ${min} (got "${raw}")`);
    }
    return n;
};

const str = (name, def) => {
    const v = process.env[name];
    return v === undefined || v === '' ? def : v;
};

export function loadConfig(env = process.env) {
    //  allow tests to inject an env object
    const saved = process.env;
    process.env = env;
    try {
        const publicUrl = str('SPHINX_PUBLIC_URL', 'http://localhost:8080').replace(/\/+$/, '');
        let publicOrigin;
        try {
            publicOrigin = new URL(publicUrl).origin;
        } catch {
            throw new Error(`SPHINX_PUBLIC_URL is not a URL: "${publicUrl}"`);
        }

        const secret = str('PORTAL_SECRET', '');
        if (secret.length < 32) {
            throw new Error('PORTAL_SECRET must be set to at least 32 random characters (scripts/init.sh generates one)');
        }

        const mode = str('PORTAL_MODE', 'setup').toLowerCase();
        if (!['setup', 'public', 'closed'].includes(mode)) {
            throw new Error(`PORTAL_MODE must be setup, public or closed (got "${mode}")`);
        }

        const extraOrigins = str('PORTAL_EXTRA_ORIGINS', '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);

        return {
            port: int('PORTAL_PORT', 8080, 1),
            bbsName: str('SPHINX_BBS_NAME', 'The Sphinx BBS'),
            publicUrl,
            publicOrigin,
            allowedOrigins: new Set([publicOrigin, ...extraOrigins]),
            secret,
            mode,
            trustedProxies: parseCidrList(str('PORTAL_TRUSTED_PROXIES', '127.0.0.1/32,::1/128')),
            setupAllow: parseCidrList(str('PORTAL_SETUP_ALLOW', '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8,::1/128,fc00::/7')),
            enigmaWsUrl: str('ENIGMA_WS_URL', 'ws://enigma:8810'),
            enigmaWebUrl: str('ENIGMA_WEB_URL', 'http://enigma:8080').replace(/\/+$/, ''),
            altcha: {
                cost: int('ALTCHA_COST', 2000, 100),
                counterMin: int('ALTCHA_COUNTER_MIN', 2000, 1),
                counterMax: int('ALTCHA_COUNTER_MAX', 6000, 2),
                ttlSeconds: int('ALTCHA_TTL_SECONDS', 300, 30),
            },
            pass: {
                ttlSeconds: int('PASS_TTL_SECONDS', 90, 10),
            },
            limits: {
                maxConnTotal: int('MAX_CONN_TOTAL', 200, 1),
                maxConnPerIp: int('MAX_CONN_PER_IP', 3, 1),
                connectsPerIpPerHour: int('CONNECTS_PER_IP_PER_HOUR', 30, 1),
                challengesPerIpPer10Min: int('CHALLENGES_PER_IP_PER_10MIN', 40, 1),
                passesPerIpPer10Min: int('PASSES_PER_IP_PER_10MIN', 20, 1),
            },
            pingIntervalMs: int('WS_PING_INTERVAL_MS', 25000, 1000),
            logLevel: str('LOG_LEVEL', 'info'),
        };
    } finally {
        process.env = saved;
    }
}
