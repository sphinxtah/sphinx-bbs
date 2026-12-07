//  Landing page: show whether the board is open and how many callers are on.
const statusEl = document.getElementById('status');
const enter = document.getElementById('enter');
const note = document.getElementById('closed-note');

try {
    const r = await fetch('/api/status', { cache: 'no-store' });
    const s = await r.json();
    const n = s.callersOnline;
    statusEl.innerHTML = '';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.textContent = '■ ';
    statusEl.append(dot, `${n} caller${n === 1 ? '' : 's'} online`);
    if (!s.open) {
        enter.setAttribute('aria-disabled', 'true');
        note.hidden = false;
        note.textContent =
            s.mode === 'closed'
                ? 'The board is closed for maintenance. Check back soon.'
                : 'The Sphinx is not open to the public yet. Check back soon.';
    }
} catch {
    statusEl.textContent = '■ line status unknown';
}
