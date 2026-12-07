//  Client address handling. X-Forwarded-For is only believed when the
//  connection comes from a trusted proxy (the nginx VM), and then the
//  right-most address that is not itself a trusted proxy is the client.

import net from 'node:net';

export function normalizeIp(addr) {
    if (!addr) return '';
    let a = String(addr).trim();
    if (a.startsWith('[') && a.includes(']')) a = a.slice(1, a.indexOf(']'));
    if (a.toLowerCase().startsWith('::ffff:') && net.isIPv4(a.slice(7))) a = a.slice(7);
    //  strip an IPv4 :port suffix
    if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(a)) a = a.split(':')[0];
    return a;
}

export function parseCidrList(text) {
    const list = new net.BlockList();
    const entries = [];
    for (const raw of String(text || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)) {
        const [addr, bitsRaw] = raw.split('/');
        const ip = normalizeIp(addr);
        const type = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null;
        if (!type) {
            throw new Error(`not an IP/CIDR: "${raw}"`);
        }
        const bits = bitsRaw === undefined ? (type === 'ipv4' ? 32 : 128) : Number.parseInt(bitsRaw, 10);
        if (!Number.isInteger(bits) || bits < 0 || bits > (type === 'ipv4' ? 32 : 128)) {
            throw new Error(`bad prefix length in "${raw}"`);
        }
        list.addSubnet(ip, bits, type);
        entries.push(`${ip}/${bits}`);
    }
    return { has: ip => ipIn(list, ip), entries };
}

function ipIn(list, ip) {
    const a = normalizeIp(ip);
    if (net.isIPv4(a)) return list.check(a, 'ipv4');
    if (net.isIPv6(a)) return list.check(a, 'ipv6');
    return false;
}

//  req: anything with .socket.remoteAddress and .headers
export function clientIp(req, trustedProxies) {
    const peer = normalizeIp(req.socket?.remoteAddress);
    if (!trustedProxies.has(peer)) {
        return peer;
    }
    const xff = String(req.headers['x-forwarded-for'] || '')
        .split(',')
        .map(normalizeIp)
        .filter(Boolean);
    for (let i = xff.length - 1; i >= 0; i--) {
        if (!net.isIP(xff[i])) continue;
        if (!trustedProxies.has(xff[i])) return xff[i];
    }
    const real = normalizeIp(req.headers['x-real-ip']);
    if (net.isIP(real)) return real;
    return peer;
}

//  The scheme the browser used: https when a trusted proxy says so.
export function isSecureRequest(req, trustedProxies) {
    if (req.socket?.encrypted) return true;
    const peer = normalizeIp(req.socket?.remoteAddress);
    if (!trustedProxies.has(peer)) return false;
    return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}
