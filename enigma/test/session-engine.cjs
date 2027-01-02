'use strict';

// Run from the engine root via stdin. All accounts are synthetic, the database
// is in memory, and the test sockets only use an ephemeral loopback port.
// docker compose exec -T enigma node - < enigma/test/session-engine.cjs
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { PassThrough } = require('node:stream');
const { setTimeout: delay } = require('node:timers/promises');
const WebSocket = require('ws');
const Database = require('better-sqlite3');

require('./test/setup.js');
const config = require('./core/config_default.js')();
const users = require('hjson').parse(require('node:fs').readFileSync('config/config.hjson', 'utf8')).users;
config.users.idleLogoutSeconds = users.idleLogoutSeconds;
config.users.preAuthIdleLogoutSeconds = users.preAuthIdleLogoutSeconds;
config.loginServers.webSocket.proxied = true;
config.trustedProxies = ['127.0.0.1/32'];
config.debug = { assertsEnabled: false };
require('./core/config.js')._pushTestConfig(config);

const db = new Database(':memory:');
require('./core/database.js').dbs.user = db;
db.exec('CREATE TABLE user (id INTEGER PRIMARY KEY, user_name TEXT UNIQUE);' +
    'CREATE TABLE user_property (user_id INTEGER, prop_name TEXT, prop_value TEXT,' +
    ' UNIQUE(user_id, prop_name));' +
    'CREATE TABLE user_group_member (group_name TEXT, user_id INTEGER);');
const User = require('./core/user.js');
const P = require('./core/user_property.js');
const connections = require('./core/client_connections.js');
const { WebSocketClient, getModule: Server, moduleInfo } = require('./core/servers/login/websocket.js');
const login = require('./mods/sphinx/sphinx_login.js');
const engine = new Server();
const server = new WebSocket.Server({ host: '127.0.0.1', port: 0 });
const clients = connections.clientConnections;
const password = 'test-only-example';

// Advance just the clock used by the engine's one-minute idle check.
function checkIdle(authenticated, seconds) {
    let now = 0;
    let tick;
    const events = [];
    const monitor = {
        user: { isAuthenticated: () => authenticated, incrementProperty: () => 1 },
        startTimeMonitor() {},
        emit: (...args) => events.push(args),
    };
    const interval = global.setInterval;
    const clock = Date.now;
    try {
        global.setInterval = fn => { tick = fn; };
        Date.now = () => now;
        require('./core/client.js').Client.prototype.startIdleMonitor.call(monitor);
        now = seconds * 1000 - 1;
        tick();
        assert.deepEqual(events, []);
        ++now;
        tick();
        assert.deepEqual(events, [['idle timeout', seconds]]);
    } finally {
        global.setInterval = interval;
        Date.now = clock;
    }
}

function setProperty(id, name, value) {
    db.prepare('REPLACE INTO user_property VALUES(?,?,?)').run(id, name, String(value));
}

async function until(predicate, message) {
    for (let i = 0; i < 500; i++) {
        if (predicate()) return;
        await delay(20);
    }
    assert.fail(message);
}

async function connect(address) {
    const opened = once(server, 'connection');
    const browser = new WebSocket('ws://127.0.0.1:' + server.address().port, {
        headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': address },
    });
    let screen = '';
    browser.on('message', data => { screen += data.toString('latin1'); });
    const [wire, req] = await opened;
    const client = new WebSocketClient(wire, req, 'insecure');
    clearTimeout(client.termTypeTimer); // drive the form directly, skip the welcome art
    client.term.termWidth = 80;
    client.term.termHeight = 25;
    engine.handleNewClient(client, client.socket, moduleInfo);
    await until(() => browser.readyState === WebSocket.OPEN, 'socket did not open');
    return { browser, client, screen: () => screen };
}

async function main() {
    await once(server, 'listening');
    checkIdle(true, 3600);
    checkIdle(false, 180);
    console.log('PASS  Idle thresholds at 3600 seconds signed in and 180 seconds before login');
    const info = await promisify(User.generatePasswordDerivedKeyAndSalt.bind(User))(password);
    for (const id of [2, 3]) {
        db.prepare('INSERT INTO user VALUES(?,?)').run(id, 'TestCaller' + id);
        setProperty(id, P.AccountStatus, User.AccountStatus.active);
        setProperty(id, P.PassPbkdf2Salt, info.salt);
        setProperty(id, P.PassPbkdf2Dk, info.dk);
        setProperty(id, P.PassHashParams, JSON.stringify(User.PBKDF2));
        setProperty(id, P.AccountCreated, '2020-01-01T00:00:00Z');
    }
    async function online(id) {
        const session = await connect('192.0.2.1');
        const { client } = session;
        await promisify(client.user.authenticateFactor1.bind(client.user))({
            username: 'TestCaller' + id, password, type: User.AuthFactor1Types.Password,
        });
        client.user.sessionId = client.session.uniqueId;
        client.term.write('\x1b[2JGame in progress ' + id);
        await until(() => session.screen().includes('Game in progress'), 'initial draw');
        return session;
    }
    const original = await online(2);
    const other = await online(3);
    const { client } = original;
    const node = client.node;
    const door = new PassThrough();
    let keys = '';
    door.on('data', data => { keys += data; });
    client.term.output.pipe(door); // the same input path as ENiGMA's socket doors
    const submit = ({ client }, pass) => new Promise(resolve => {
        login.submit({ client, menuConfig: { config: {} } },
            { value: { username: 'TestCaller2', password: pass } }, {}, resolve);
    });

    const replacement = await connect('192.0.2.2');
    await submit(replacement, 'deliberately-incorrect');
    assert.equal(replacement.client.hasInputCapture(), false);
    assert.equal(original.browser.readyState, WebSocket.OPEN);
    const done = submit(replacement, password);
    await until(() => replacement.screen().includes('[y/N]'), 'no resume prompt');
    assert.equal(replacement.client.user.userId, 0);
    replacement.browser.send(Buffer.from('y'));
    await done;
    await until(() => replacement.screen().includes('Game in progress 2'), 'no restored screen');
    await until(() => original.browser.readyState === WebSocket.CLOSED, 'old wire remains');
    assert.equal(client.node, node);
    assert.equal(client.remoteAddress, '192.0.2.2');
    assert.deepEqual(clients, [client, other.client]);
    assert.equal(other.browser.readyState, WebSocket.OPEN);
    assert(!replacement.screen().includes('Game in progress 3'));
    const key = once(client, 'key press');
    replacement.browser.send(Buffer.from('k'));
    assert.equal((await key)[0], 'k');
    await until(() => keys === 'k', 'door input was lost or included the confirmation');
    console.log('PASS  Password check, screen redraw, same node, door input, other caller');

    setProperty(2, P.AuthFactor2OTP, 'googleAuth');
    const otp = require('./core/user_2fa_otp.js').otpFromType('googleAuth');
    const secret = otp.generateSecret();
    setProperty(2, P.AuthFactor2OTPSecret, secret);
    setProperty(2, P.AuthFactor2OTPBackupCodes, JSON.stringify(['test-code']));
    let current = replacement;
    for (const [token, accept] of [['incorrect', false], ['test-code', true],
        ['test-code', false], [null, true]]) {
        const next = await connect('192.0.2.3');
        const finished = submit(next, password);
        await until(() => next.screen().includes('two-factor'), 'no OTP request');
        assert(!next.screen().includes('[y/N]'));
        const code = token || otp.generate(secret);
        next.browser.send(Buffer.from(code + '\r'));
        if (accept) {
            await until(() => next.screen().includes('[y/N]'), 'no offer after OTP');
            next.browser.send(Buffer.from('Y'));
            await finished;
            await until(() => next.screen().includes('Game in progress 2'), 'second redraw');
            await until(() => current.browser.readyState === WebSocket.CLOSED, 'old socket');
            current = next;
        } else {
            await finished;
            await until(() => next.browser.readyState === WebSocket.CLOSED, 'bad code accepted');
            assert(!next.screen().includes('[y/N]'));
        }
        assert(!next.screen().includes(code));
        assert.deepEqual(clients, [client, other.client]);
    }
    console.log('PASS  Invalid OTP refused, backup code accepted once, valid authenticator accepted');
    client.end();
    await until(() => clients.length === 1, 'logoff did not release one node');
    assert.equal(clients[0], other.client);
    assert.equal(other.browser.readyState, WebSocket.OPEN);
    console.log('PASS  Logoff after reconnect leaves the other player online');
}

setTimeout(() => { console.error('Session test timed out'); process.exit(1); }, 45000);
main().then(() => process.exit(0), error => {
    console.error(error.message, error.stack.split('\n').slice(-6).join('\n'));
    process.exit(1);
});
