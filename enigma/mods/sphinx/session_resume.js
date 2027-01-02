'use strict';

const { SessionSocket } = require('./session_socket.js');

function webLink(client) {
    const raw = client.socket?.rawSocket;
    const link = raw?.ws;
    if (client.clientEnded || client.session.serverName !== 'WebSocket' ||
        !client.viaProxy || !client.isSecure || raw?.destroyed || raw?.writableEnded ||
        !(link instanceof SessionSocket) || link.readyState !== 1) {
        return null;
    }
    return link;
}

// Only invoked on ENiGMA's AlreadyLoggedIn result, after factor one.
// The temporary node must stay anonymous while waiting, including on an
// abrupt disconnect. Otherwise ENiGMA emits a spurious UserLogoff for it.
exports.offerResume = function (login, { User, P, clients, verifyOTP }, done) {
    const claim = Object.assign(new User(), login.user);
    login.user.reset();
    const id = claim.userId;
    const created = claim.getProperty(P.AccountCreated);
    const otp = claim.getProperty(P.AuthFactor2OTP);
    const incoming = webLink(login);
    const matches = clients.filter(c => c !== login && c.user.userId === id);
    const original = matches[0];
    const link = original && webLink(original);

    if (!Number.isSafeInteger(id) || id <= 0 || !created ||
        claim.authFactor !== User.AuthFactors.Factor1 ||
        (!otp && !claim.isAuthenticated()) || (otp && !verifyOTP) ||
        !incoming || !link || matches.length !== 1 || incoming === link) {
        return false;
    }

    // A node number can be reused. Pin the objects and both physical
    // connections too, so an earlier offer cannot win a later race.
    const oldWire = link.ws;
    const newWire = incoming.ws;
    const sessionId = original.session.uniqueId;
    const stillHere = () =>
        clients.includes(login) && clients.includes(original) &&
        webLink(login) === incoming && incoming.ws === newWire &&
        webLink(original) === link && link.ws === oldWire && link.screen &&
        original.session.uniqueId === sessionId && original.user.sessionId === sessionId &&
        original.user.userId === id && original.user.isAuthenticated() &&
        original.user.getProperty(P.AccountCreated) === created &&
        original.term.outputEncoding === login.term.outputEncoding &&
        original.term.termWidth === login.term.termWidth &&
        original.term.termHeight === login.term.termHeight;

    if (!stillHere()) return false;

    let finished = false;
    let timer;
    let phase;
    let token = '';
    const finish = message => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        login.releaseInput(capture);
        if (message && !login.clientEnded) login.term.write('\r\n' + message + '\r\n');
        // On success the wire is already detached from this temporary node.
        if (!login.clientEnded) login.emit('end');
        done(null);
    };
    const refuse = () => finish('Cannot resume this session. Please sign in again.');
    const cancel = () => finish('Resume cancelled. Your other session was left alone.');

    // Re-read the account just before verifying an OTP and just before moving.
    // A suspension, password reset or change of second factor voids the offer.
    function checkAccount(next) {
        phase = 'checking';
        User.getUser(id, (err, user) => {
            if (finished) return;
            if (err || !stillHere() || !user?.username || user.username !== claim.username ||
                !user.properties || !user.isValid() || User.accountStatusError(user.properties) ||
                !Array.isArray(user.groups) || !Array.isArray(original.user.groups) ||
                user.groups.length !== original.user.groups.length ||
                !user.groups.every(g => original.user.groups.includes(g)) ||
                [P.AccountCreated, P.PassPbkdf2Salt, P.PassPbkdf2Dk, P.PassHashParams,
                    P.AuthFactor2OTP, P.AuthFactor2OTPSecret].some(
                    p => user.getProperty(p) !== claim.getProperty(p)
                )) {
                return refuse();
            }
            claim.properties = user.properties; // includes current unused backup codes
            next();
        });
    }

    function ask() {
        if (finished) return;
        if (!claim.isAuthenticated() ||
            (otp && claim.authFactor !== User.AuthFactors.Factor2) || !stillHere()) {
            return refuse();
        }
        phase = 'confirm';
        clearTimeout(timer);
        timer = setTimeout(cancel, 30000);
        login.term.write('\x1b[0m\x1b[2J\x1b[H\x1b[1;36mAlready online\x1b[0m\r\n\r\n' +
            'Resume your session here and disconnect the other window? [y/N] ');
    }

    function move() {
        // No asynchronous work between the last checks and switching wires.
        link.takeOver(incoming, original, login);
        original.log.info({ nodeId: original.node, fromNode: login.node },
            'Resumed existing web session');
        finish();
    }

    function onKey(ch, key) {
        if (phase === 'checking') return;
        if (phase === 'confirm') {
            return /^[yY]$/.test(ch || '') ? checkAccount(move) : cancel();
        }
        if (key?.name === 'escape') return cancel();
        if (key?.name === 'return') {
            if (!token) return cancel();
            return checkAccount(() => {
                verifyOTP(login, claim, token, err => err ? refuse() : ask());
                token = '';
            });
        }
        if (key?.name === 'backspace' || key?.name === 'delete') {
            token = token.slice(0, -1);
        } else if (token.length < 64 && /^[a-zA-Z0-9-]$/.test(ch || '')) {
            token += ch; // never echo or log the code
        }
    }

    const capture = login.captureInput(onKey, {
        onMenuChange: 'drop',
        onDrop: () => {
            if (!finished) {
                finished = true;
                clearTimeout(timer);
                done(null);
            }
        },
    });
    if (otp) {
        phase = 'otp';
        timer = setTimeout(cancel, 60000);
        login.term.write('\x1b[0m\x1b[2J\x1b[HEnter your two-factor or backup code (hidden), then ENTER. ');
    } else {
        ask();
    }
    return true;
};
