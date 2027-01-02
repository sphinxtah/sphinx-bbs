'use strict';

const { EventEmitter } = require('node:events');
const { AnsiScreen } = require('./ansi_screen.js');

// WebSocketDuplex owns this socket for the lifetime of a node. Only its
// underlying WebSocket changes. ENiGMA's server still owns both real sockets,
// including each one's heartbeat and removal from the server's client set.
class SessionSocket extends EventEmitter {
    constructor(ws) {
        super();
        this.message = data => this.emit('message', data);
        this.closed = code => this.emit('close', code);
        this.failed = err => this.emit('error', err);
        this.attach(ws);
    }

    attach(ws) {
        this.ws = ws;
        ws.on('message', this.message);
        ws.on('close', this.closed);
        ws.on('error', this.failed);
    }

    detach() {
        const ws = this.ws;
        ws.off('message', this.message);
        ws.off('close', this.closed);
        ws.off('error', this.failed);
        this.ws = null;
        return ws;
    }

    get readyState() {
        return this.ws?.readyState ?? 3; // CLOSED on the retired login node
    }

    send(data, options, cb) {
        const ws = this.ws;
        if (!ws) return process.nextTick(cb);
        // A write queued on the displaced socket can fail after the move.
        // That error belongs to the old connection, never to the live node.
        ws.send(data, options, err => cb(this.ws === ws ? err : undefined));
    }

    close(...args) {
        this.ws?.close(...args);
    }

    terminate() {
        this.ws?.terminate();
    }

    // Observe terminal output before Telnet escapes it. Keep just the visible
    // ANSI cells in memory. Never collect keystrokes or the login dialogue.
    track(client, codec = require('iconv-lite')) {
        const { term, socket } = client;
        const write = socket.write;
        const link = this;
        socket.write = function (data, ...args) {
            if (client.user.isAuthenticated() && client.user.sessionId && !link.redrawing) {
                try {
                    link.record(term, data, codec);
                } catch {
                    link.screen = null;
                }
            }
            return write.call(this, data, ...args);
        };
    }

    record(term, data, codec) {
        const w = Number(term.termWidth) || 80;
        const h = Number(term.termHeight) || 25;
        // NAWS dimensions are supplied by the terminal.
        if (!Number.isInteger(w) || !Number.isInteger(h) ||
            w < 1 || h < 1 || w > 240 || h > 100) {
            this.screen = null;
            return;
        }
        if (!this.screen || this.screen.width !== w || this.screen.height !== h) {
            this.screen = new AnsiScreen(w, h);
        }
        if (this.encoding !== term.outputEncoding || !this.decoder) {
            this.decoder = codec.getDecoder(term.outputEncoding);
            this.encoding = term.outputEncoding;
        }
        this.screen.write(typeof data === 'string' ? data : this.decoder.write(data));
    }

    // Both links were rechecked synchronously by the login prompt. Unhook
    // the old wire before closing it so its final messages cannot log out
    // the game. Closing the temporary login node now has no wire to close.
    takeOver(incoming, client, login) {
        const picture = this.screen.render();
        const old = this.detach();
        this.attach(incoming.detach());
        client.remoteAddress = login.remoteAddress;
        client.socket.remoteAddress = login.remoteAddress;
        client.socket.rawSocket.resolvedRemoteAddress = login.remoteAddress;
        client.explicitActivityTimeUpdate();
        old.on('error', () => {});
        try {
            old.close(1000, 'Session resumed elsewhere');
        } catch {
            old.terminate();
        }
        this.redrawing = true;
        try {
            client.term.writeDoorOutput('\x1b[?25h' + picture, false);
        } finally {
            this.redrawing = false;
        }
    }
}

exports.SessionSocket = SessionSocket;
