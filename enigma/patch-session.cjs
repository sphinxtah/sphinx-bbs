'use strict';

// Two small hooks in the pinned ENiGMA source. Keep the server's own socket
// set, pings and proxy checks, and keep single-use codes, lockouts and the
// normal login path in the engine. A resume must not record a second login.
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');

function patch(file, replacements) {
    const name = path.join(process.argv[2], file);
    let source = fs.readFileSync(name, 'utf8');
    for (const [before, after] of replacements) {
        if (source.split(before).length !== 2) {
            throw new Error(`Check the Sphinx reconnect hook in ${file}: ${before}`);
        }
        source = source.replace(before, after);
    }
    new Script(source, { filename: name });
    fs.writeFileSync(name, source);
}

patch('servers/login/websocket.js', [
    ['this.ws = ws;', `const { SessionSocket } = require('../../../mods/sphinx/session_socket.js');
                this.ws = new SessionSocket(ws);`],
    ['super(wsDuplex);', 'super(wsDuplex);\n        wsDuplex.ws.track(this);'],
]);

patch('user_2fa_otp.js', [
    [`function loginFactor2_OTP(client, token, cb) {
    const user = client.user;`,
    `function loginFactor2_OTP(client, token, cb) {
    return verifyFactor2_OTP(client, client.user, token, err =>
        err ? cb(err) : completeLogin(client, cb)
    );
}

exports.verifyFactor2_OTP = verifyFactor2_OTP;
function verifyFactor2_OTP(client, user, token, cb) {`],
    ['return completeLogin(client, cb);', 'return cb(null);'],
]);
