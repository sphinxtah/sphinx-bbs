//  Terminal page: proof-of-work gate -> gate pass cookie -> enig-term -> /ws
import { mount } from '/term/enig-term.js';

const $ = id => document.getElementById(id);
const gate = $('gate');
const title = $('gate-title');
const text = $('gate-text');
const detail = $('gate-detail');
const retry = $('retry');
const statusEl = $('status');
const widget = $('altcha');

const secure = location.protocol === 'https:';
const endpoint = `${secure ? 'wss' : 'ws'}://${location.host}/ws`;
let term = null;
let connectedAt = 0;

function setStatus(label) {
    statusEl.innerHTML = '';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.textContent = '■ ';
    statusEl.append(dot, label);
}

function showGate(heading, body, { canRetry = false, showWidget = false } = {}) {
    title.textContent = heading;
    text.textContent = body;
    detail.textContent = '';
    retry.hidden = !canRetry;
    widget.hidden = !showWidget;
    gate.hidden = false;
}

async function getPass(payload) {
    const r = await fetch('/api/pass', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ altcha: payload }),
    });
    if (r.status === 204) return;
    let msg = `The gate refused (${r.status}).`;
    try {
        msg = (await r.json()).error || msg;
    } catch {
        /* not JSON */
    }
    throw new Error(msg);
}

async function ensureTerminal() {
    if (term) return term;
    term = await mount($('term'), {
        endpoint,
        lockEndpoint: true,
        autoConnect: false,
        autoReconnect: false, //  every call needs a fresh gate pass
        allowInsecure: !secure, //  plain ws:// only on a LAN during setup
        title: 'The Sphinx BBS',
        persist: true,
        fill: true,
    });
    term.on('state', e => {
        if (e.state === 'connecting') setStatus('dialing...');
        if (e.state === 'connected') {
            connectedAt = Date.now();
            setStatus('connected');
            gate.hidden = true;
            term.focus();
        }
        if (e.state === 'closed' || e.state === 'error') {
            setStatus('offline');
            const quick = connectedAt === 0 || Date.now() - connectedAt < 3000;
            showGate(
                'NO CARRIER',
                quick
                    ? 'The line dropped before the board answered. The board may be busy or down; try again in a moment.'
                    : 'You have been disconnected. Thanks for calling!',
                { canRetry: true }
            );
            connectedAt = 0;
        }
    });
    return term;
}

widget.addEventListener('statechange', async ev => {
    const { state, payload } = ev.detail || {};
    if (state === 'verifying') {
        detail.textContent = 'Solving the riddle...';
    } else if (state === 'error') {
        detail.textContent = 'The puzzle could not be loaded. Is the board open?';
        retry.hidden = false;
    } else if (state === 'verified' && payload) {
        detail.textContent = 'Riddle answered. Dialing...';
        try {
            await getPass(payload);
            const t = await ensureTerminal();
            t.connect(endpoint);
        } catch (e) {
            showGate('THE GATE IS SHUT', e.message, { canRetry: true });
        }
    }
});

retry.addEventListener('click', () => {
    showGate('ANSWER THE SPHINX', 'Proving you are a person, not a bot...', { showWidget: true });
    widget.reset?.();
    widget.verify?.();
});

//  Is the board open to this visitor at all?
try {
    const s = await (await fetch('/api/status', { cache: 'no-store' })).json();
    if (!s.open) {
        showGate(
            'THE GATE IS SHUT',
            s.mode === 'closed' ? 'The board is closed for maintenance.' : 'The Sphinx is not open to the public yet.'
        );
        widget.hidden = true;
    }
} catch {
    /* the widget will report its own error */
}
