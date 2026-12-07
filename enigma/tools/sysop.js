#!/usr/bin/env node
/*
    The Sphinx BBS — SysOp account tool (runs inside the enigma container)

      create USERNAME     create the SysOp: account #1, which ENiGMA makes
                          root and puts in the "sysops" group. Refuses if any
                          account already exists.
      password USERNAME   set a new password for any account

    The password is read without echo (or from SYSOP_PASSWORD for automation).
    Host wrapper: scripts/sysop.sh
*/
'use strict';

process.chdir('/enigma-bbs');

const readline = require('readline');
const { initConfigAndDatabases } = require('/enigma-bbs/core/oputil/oputil_common.js');
const configModule = require('/enigma-bbs/core/config.js');
const Config = () => configModule.get(); //  get is installed once the config loads
//  user.js binds to the user database when it is first required, so these
//  are loaded only after initConfigAndDatabases() has opened it
let User, UserProps, getISOTimestampString;

const [action, username] = process.argv.slice(2);

function die(msg) {
    console.error(`sysop: ${msg}`);
    process.exit(1);
}

function askHidden(prompt) {
    return new Promise(resolve => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl.stdoutMuted = true;
        rl._writeToOutput = s => {
            if (!rl.stdoutMuted || s.includes(prompt)) rl.output.write(s.includes(prompt) ? prompt : '');
        };
        rl.question(prompt, answer => {
            rl.close();
            process.stdout.write('\n');
            resolve(answer);
        });
    });
}

async function getPassword() {
    if (process.env.SYSOP_PASSWORD) {
        if (process.env.SYSOP_PASSWORD.length < Config().users.passwordMin) {
            die(`password must be at least ${Config().users.passwordMin} characters`);
        }
        return process.env.SYSOP_PASSWORD;
    }
    if (!process.stdin.isTTY) die('no TTY: run with "docker compose exec -it" or set SYSOP_PASSWORD');
    const min = Config().users.passwordMin;
    for (;;) {
        const a = await askHidden(`New password (min ${min} chars): `);
        if (a.length < min) {
            console.error(`  too short (minimum ${min})`);
            continue;
        }
        const b = await askHidden('Repeat password: ');
        if (a !== b) {
            console.error('  passwords do not match, try again');
            continue;
        }
        return a;
    }
}

const p = fn => new Promise((res, rej) => fn((err, ...v) => (err ? rej(err) : res(v.length > 1 ? v : v[0]))));

function defaultConfAndArea() {
    const confs = Config().messageConferences || {};
    const confTag = Object.keys(confs).find(t => confs[t].default) || Object.keys(confs)[0] || '';
    const areas = (confs[confTag] && confs[confTag].areas) || {};
    const areaTag = Object.keys(areas).find(t => areas[t].default) || Object.keys(areas)[0] || '';
    return { confTag, areaTag };
}

async function create() {
    const count = await p(cb => User.getUserCount(cb));
    if (count > 0) {
        die(`${count} account(s) already exist, so a new account would not be the SysOp. Use: sysop password <name>`);
    }
    const cfg = Config().users;
    if (username.length < cfg.usernameMin || username.length > cfg.usernameMax) {
        die(`username must be ${cfg.usernameMin}-${cfg.usernameMax} characters`);
    }
    if (!new RegExp(cfg.usernamePattern).test(username)) die('username has characters the board does not allow');
    if (cfg.badUserNames.map(n => n.toLowerCase()).includes(username.toLowerCase())) {
        die(`"${username}" is a reserved name on this board; pick another handle`);
    }

    const password = await getPassword();
    const { confTag, areaTag } = defaultConfAndArea();
    const user = new User();
    user.username = username;
    const now = getISOTimestampString();
    user.properties = {
        [UserProps.RealName]: '',
        [UserProps.Birthdate]: now,
        [UserProps.Sex]: '',
        [UserProps.Location]: '',
        [UserProps.Affiliations]: '',
        [UserProps.EmailAddress]: '',
        [UserProps.WebAddress]: '',
        [UserProps.AccountCreated]: now,
        [UserProps.NewScanMinTimestamp]: now,
        [UserProps.MessageConfTag]: confTag,
        [UserProps.MessageAreaTag]: areaTag,
        [UserProps.ThemeId]: Config().theme.default === '*' ? 'luciano_blocktronics' : Config().theme.default,
        [UserProps.TermWidth]: 80,
        [UserProps.TermHeight]: 25,
    };
    await p(cb => user.create({ password, sessionId: 'sysop-tool' }, cb));
    console.log(`created ${username} (user #${user.userId}${user.isSysOp() ? ', SysOp/root' : ''})`);
}

async function password() {
    const [userId] = await p(cb => User.getUserIdAndName(username, cb));
    const user = await p(cb => User.getUser(userId, cb));
    const pw = await getPassword();
    await p(cb => user.setNewAuthCredentials(pw, cb));
    console.log(`password updated for ${user.username} (user #${user.userId})`);
}

if (!['create', 'password'].includes(action) || !username) {
    die('usage: sysop.js create|password USERNAME');
}

initConfigAndDatabases(err => {
    if (err) die(`cannot open the BBS config/databases: ${err.message}`);
    User = require('/enigma-bbs/core/user.js');
    UserProps = require('/enigma-bbs/core/user_property.js');
    ({ getISOTimestampString } = require('/enigma-bbs/core/database.js'));
    (action === 'create' ? create() : password())
        .then(() => process.exit(0))
        .catch(e => die(e.message || String(e)));
});
