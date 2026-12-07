#!/usr/bin/env node
//  Solve the portal's proof-of-work like a browser would and print the
//  gate-pass cookie ("sphinx_pass=..."). Usage: node get-pass.mjs http://host:port
//  (lives in portal/test so altcha-lib resolves from portal/node_modules)
import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
const base = process.argv[2] || 'http://localhost:8090';
const extraHeaders = process.argv[3] ? JSON.parse(process.argv[3]) : {};
const challenge = await (await fetch(`${base}/api/altcha/challenge`, { headers: extraHeaders })).json();
const t = Date.now();
const solution = await solveChallenge({ challenge, deriveKey });
const payload = Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
const r = await fetch(`${base}/api/pass`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify({ altcha: payload }),
});
const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
console.error(`pow solved in ${Date.now() - t} ms; /api/pass -> ${r.status}`);
if (r.status !== 204 || !cookie) process.exit(1);
console.log(cookie);
