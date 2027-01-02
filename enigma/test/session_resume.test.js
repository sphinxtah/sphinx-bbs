'use strict';
// node --test enigma/test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { StringDecoder } = require('node:string_decoder');
const { SessionSocket } = require('../mods/sphinx/session_socket.js');
const { offerResume } = require('../mods/sphinx/session_resume.js');

const P = Object.fromEntries(['AccountCreated', 'PassPbkdf2Salt', 'PassPbkdf2Dk', 'PassHashParams',
    'AuthFactor2OTP', 'AuthFactor2OTPSecret'].map(p => [p, p]));

function fixture() {
    const clients = [];
    const properties = { AccountCreated: 'day1', PassPbkdf2Dk: 'current' };
    class User {
        static AuthFactors = { Factor1: 1, Factor2: 2 };
        static getUser(id, cb) { cb(null, new User(id)); }
        static accountStatusError(props) { return props.locked; }
        constructor(id) {
            this.userId = id;
            this.username = 'caller' + id;
            this.groups = ['users'];
            this.properties = { ...properties };
            this.authenticated = true;
            this.authFactor = 1;
        }
        isAuthenticated() { return this.authenticated; }
        isValid() { return this.userId > 0; }
        getProperty(key) { return this.properties[key]; }
        reset() { this.userId = 0; this.authenticated = false; this.properties = {}; }
    }

    function connect(id, online = false) {
        const wire = Object.assign(new EventEmitter(), {
            readyState: 1,
            close() { this.readyState = 2; },
            send(data, opts, cb) { this.writeDone = cb; },
        });
        const link = new SessionSocket(wire);
        const node = clients.length + 1;
        const user = new User(id);
        if (online) user.sessionId = 's' + node;
        const client = {
            user, node, isSecure: true, viaProxy: true, link, wire,
            session: { serverName: 'WebSocket', uniqueId: 's' + node },
            socket: { rawSocket: { ws: link }, write() {} },
            term: {
                termWidth: 80, termHeight: 25, outputEncoding: 'utf8', text: '',
                write(data) { this.text += data; },
                writeDoorOutput(data) { this.write(data); },
            },
            log: { info() {} },
            captureInput(handler, options) { this.key = handler; this.drop = options.onDrop; },
            releaseInput() { this.key = null; },
            explicitActivityTimeUpdate() { this.active = true; },
            emit(event) {
                assert.equal(event, 'end');
                this.clientEnded = true;
                this.link.close();
                clients.splice(clients.indexOf(this), 1);
            },
        };
        clients.push(client);
        link.track(client, { getDecoder: encoding => new StringDecoder(encoding) });
        client.socket.write(Buffer.from(online ? 'Game ' + id : 'Login form'));
        return client;
    }

    const original = connect(2, true);
    const other = connect(3, true);
    const login = connect(2);
    const offer = (c = login, overrides) => offerResume(c,
        { User, P, clients, ...overrides }, () => { c.done = (c.done || 0) + 1; });
    return { original, other, login, clients, connect, offer, properties };
}

test('only the authenticated owner moves and late events cannot kill the restored node', () => {
    const { original, other, login, offer, clients } = fixture();
    assert.equal(login.link.screen, undefined);
    let events = [];
    for (const event of ['message', 'error', 'close']) {
        original.link.on(event, data => events.push([event, data]));
    }
    let writeError = 'pending';
    original.link.send('before', {}, err => { writeError = err; });
    assert(offer());
    assert.equal(login.user.userId, 0);
    assert.equal(original.wire.readyState, 1);
    login.key('Y');
    assert.equal(login.done, 1);
    assert.equal(original.active, true);
    assert.equal(original.link.ws, login.wire);
    assert.equal(original.wire.readyState, 2);
    assert.equal(login.wire.readyState, 1);
    assert.match(original.term.text, /Game 2/);
    assert.doesNotMatch(original.term.text, /Game 3|Login form/);
    assert.deepEqual(clients, [original, other]);
    original.wire.writeDone(new Error('late'));
    assert.equal(writeError, undefined);
    original.wire.emit('message', 'stale');
    original.wire.emit('error', new Error('late'));
    original.wire.emit('close', 1000);
    login.wire.emit('message', 'new');
    login.wire.emit('close', 1000);
    assert.deepEqual(events, [['message', 'new'], ['close', 1000]]);
    assert.equal(other.wire.readyState, 1);
});

test('Enter, no, expiry and an abandoned prompt leave the old window connected', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    for (const action of ['enter', 'n', 'timeout', 'hangup']) {
        const { original, login, offer } = fixture();
        assert(offer());
        if (action === 'timeout') t.mock.timers.tick(30000);
        else if (action === 'hangup') login.drop();
        else if (action === 'enter') login.key(undefined, { name: 'return' });
        else login.key('n');
        t.mock.timers.tick(60000);
        assert.equal(login.done, 1);
        assert.equal(original.link.ws, original.wire);
        assert.equal(original.wire.readyState, 1);
    }
});

test('decline unverified, incompatible or ambiguous sessions before showing a prompt', () => {
    for (const change of [
        f => { f.login.user.authenticated = false; },
        f => { f.login.user.authFactor = 0; },
        f => { f.login.user.properties.AuthFactor2OTP = 'required'; },
        f => { f.login.user.userId = 42; },
        f => { f.original.user.authenticated = false; },
        f => { f.original.user.properties.AccountCreated = 'other'; },
        f => { f.login.isSecure = false; },
        f => { f.original.viaProxy = false; },
        f => { f.original.session.serverName = 'Telnet'; },
        f => { f.original.term.termWidth = 132; },
        f => { f.original.wire.readyState = 2; },
        f => { f.connect(2, true); },
    ]) {
        const f = fixture();
        change(f);
        assert.equal(f.offer(), false);
        assert.equal(f.login.key, undefined);
        assert.equal(f.login.user.userId, 0);
        assert.equal(f.original.link.ws, f.original.wire);
    }
});

test('revalidate the live session and account at the moment of confirmation', () => {
    for (const change of [
        f => { f.properties.locked = true; },
        f => { f.properties.PassPbkdf2Dk = 'changed'; },
        f => { f.properties.AuthFactor2OTP = 'enabled'; },
        f => { f.original.user.groups.push('sysops'); },
        f => { f.original.user.userId = 3; },
        f => { f.original.session.uniqueId = 'recycled'; },
        f => { f.original.clientEnded = true; },
        f => { f.clients.splice(0, 1); },
        f => { f.login.wire.readyState = 2; },
    ]) {
        const f = fixture();
        assert(f.offer());
        change(f);
        f.login.key('y');
        assert.equal(f.login.done, 1);
        assert.equal(f.original.link.ws, f.original.wire);
        assert.equal(f.original.wire.readyState, 1);
    }
});

test('two simultaneous confirmations can only move the original session once', () => {
    const { original, login, connect, offer } = fixture();
    assert(offer());
    const second = connect(2);
    assert(offer(second));
    second.key('y');
    login.key('y');
    assert.equal(original.link.ws, second.wire);
    assert.equal(second.wire.readyState, 1);
    assert.equal(login.wire.readyState, 2);
});

test('screen model bounds untrusted terminal dimensions without breaking output', () => {
    const { original } = fixture();
    original.term.termHeight = 65535;
    original.socket.write(Buffer.from('data'));
    assert.equal(original.link.screen, null);
});
