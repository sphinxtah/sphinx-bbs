// LORD looks up characters by DOOR.SYS line 10. Preserve that login across
// profile changes, including when the original login was a single word.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

function currentAccount(id) {
    // Use the same dependencies and alias conversion as ENiGMA's dropfile.js.
    // This runs in the launcher, before dropping privileges to the DOS user.
    const require = createRequire('/enigma-bbs/package.json');
    const Database = require('better-sqlite3');
    const db = new Database('/enigma-bbs/db/user.sqlite3', { readonly: true, fileMustExist: true });
    try {
        const account = db.prepare(`
            SELECT u.user_name AS handle, p.prop_value AS created
            FROM user u JOIN user_property p ON p.user_id = u.id
            WHERE u.id = ? AND p.prop_name = 'account_created'
        `).get(id);
        if (!account) return;
        const alias = require('sanitize-filename')(account.handle) || `user${id}`;
        return { alias: require('iconv-lite').encode(alias, 'cp437').toString('latin1'), created: account.created };
    } finally {
        db.close();
    }
}

function validCreated(value) {
    return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
}

function loginFor(config, id, created) {
    if (config?.version !== 1 || !Array.isArray(config.links)) throw Error('Invalid LORD account file');
    const ids = new Set();
    const names = new Set();
    let match;
    for (const link of config.links) {
        if (!Number.isSafeInteger(link.id) || link.id < 1 || !validCreated(link.created) ||
            typeof link.login !== 'string' || !/^[!-~]+(?: [!-~]+)?$/.test(link.login) ||
            link.login.length > 32 || ids.has(link.id) || names.has(link.login.toUpperCase())) {
            throw Error('Invalid or duplicate LORD account link');
        }
        ids.add(link.id);
        names.add(link.login.toUpperCase());
        if (link.id === id) match = link;
    }
    if (match) {
        // ENiGMA can reuse a member number after an account is deleted.
        if (match.created !== created) throw Error('LORD account was replaced. Review its link before playing');
        return match.login;
    }
    // New accounts use two stable DOS words. Neither component is taken
    // from a user-editable field. The player picks their own character name.
    const login = `BBS${id} ${Date.parse(created).toString(36).toUpperCase()}`;
    if (names.has(login)) throw Error('Generated LORD login conflicts with an existing link');
    return login;
}

export function lordDrop(drop, root, lookup = currentAccount) {
    let raw;
    try {
        raw = fs.readFileSync(path.join(root, 'lord-accounts.json'), 'utf8');
    } catch (e) {
        // Other boards keep their existing behavior until their SysOp has
        // matched all existing characters to the correct accounts.
        if (e.code === 'ENOENT') return drop;
        throw e;
    }
    let config;
    try {
        config = JSON.parse(raw);
    } catch {
        throw Error('Cannot parse the private LORD account file');
    }
    const lines = drop.toString('latin1').split('\r\n');
    const id = Number(lines[25]);
    if (!Number.isSafeInteger(id) || id < 1 || String(id) !== lines[25] || !lines[35]) {
        throw Error('Missing LORD account number or handle in DOOR.SYS');
    }
    const account = lookup(id);
    if (!account || account.alias !== lines[35] || !validCreated(account.created)) {
        throw Error('Cannot verify LORD caller against the current BBS account');
    }
    lines[9] = loginFor(config, id, account.created);
    return Buffer.from(lines.join('\r\n'), 'latin1');
}
