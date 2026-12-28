/* jslint node: true */
'use strict';

//
//  The Sphinx BBS: a small ANSI-BBS screen model.
//
//  Follows what a DOS door draws, so that the caller's screen can be put back
//  after something else has used it (SysOp chat; see sphinx_door.js). It only
//  has to know what doors send: text, cursor movement, clears, colours and
//  scrolling. Anything else is skipped, never guessed at.
//
//  Line wrap is the web terminal's (enig-term 0.3.1, measured), which is that
//  of ANSI.SYS: a character in the last column moves the cursor to the next
//  line at once, and one in the bottom right corner scrolls the screen.
//
//    const screen = new AnsiScreen(80, 25);
//    screen.write(text);         //  the door's output, already decoded
//    screen.render();            //  -> ANSI that redraws it on a clear screen
//

const PLAIN = '0';
const MUSIC_START = /[FBNLSTOP0-9A-G<>]/i;

const freshAttr = () => ({
    bold: false,
    dim: false,
    underline: false,
    blink: false,
    inverse: false,
    conceal: false,
    fg: '',
    bg: '',
});

const attrToSgr = a => {
    const p = [PLAIN];
    if (a.bold) p.push('1');
    if (a.dim) p.push('2');
    if (a.underline) p.push('4');
    if (a.blink) p.push('5');
    if (a.inverse) p.push('7');
    if (a.conceal) p.push('8');
    if (a.fg) p.push(a.fg);
    if (a.bg) p.push(a.bg);
    return p.join(';');
};

exports.AnsiScreen = class AnsiScreen {
    constructor(width, height) {
        this.width = Math.max(1, width || 80);
        this.height = Math.max(1, height || 25);
        this.reset();
    }

    reset() {
        this.attr = freshAttr();
        this.sgr = PLAIN;
        this.x = 0;
        this.y = 0;
        this.saved = null;
        this.top = 0;
        this.bottom = this.height - 1;
        this.state = 'text';
        this.params = '';
        this.rows = [];
        for (let y = 0; y < this.height; ++y) {
            this.rows.push(this._blankRow());
        }
    }

    //  An erased cell takes the current background, as ANSI terminals do
    _blank() {
        const sgr = this.attr.bg ? `${PLAIN};${this.attr.bg}` : PLAIN;
        return { ch: ' ', sgr };
    }

    _blankRow() {
        const cell = this._blank();
        return Array.from({ length: this.width }, () => cell);
    }

    write(text) {
        for (const ch of text) {
            this._feed(ch);
        }
    }

    _feed(ch) {
        switch (this.state) {
            case 'esc':
                return this._escape(ch);

            case 'csi':
                if (ch >= '@' && ch <= '~') {
                    this.state = 'text';
                    return this._csi(ch, this.params);
                }
                if (ch < ' ' || this.params.length > 64) {
                    this.state = 'text'; //  not a sequence after all
                    return;
                }
                this.params += ch;
                return;

            //  ESC [ M is "delete line", and also how ANSI music starts
            case 'maybeMusic':
                this.state = 'text';
                if (MUSIC_START.test(ch)) {
                    this.state = 'music';
                    return;
                }
                this._deleteLines(1);
                return this._feed(ch);

            case 'music':
                if (ch === '\x0e' || ch === '\r' || ch === '\n') {
                    this.state = 'text';
                } else if (ch === '\x1b') {
                    this.state = 'esc';
                }
                return;

            default:
                return this._text(ch);
        }
    }

    _text(ch) {
        switch (ch) {
            case '\x1b':
                this.state = 'esc';
                return;
            case '\0':
            case '\x07':
                return;
            case '\r':
                this.x = 0;
                return;
            case '\n':
                return this._lineFeed();
            case '\b':
                this.x = Math.max(0, this.x - 1);
                return;
            case '\t':
                this.x = Math.min(this.width - 1, (this.x + 8) & ~7);
                return;
            case '\f':
                return this._clearAll();
        }

        this.rows[this.y][this.x] = { ch, sgr: this.sgr };
        if (++this.x >= this.width) {
            this.x = 0;
            this._lineFeed();
        }
    }

    _escape(ch) {
        this.state = 'text';
        switch (ch) {
            case '[':
                this.state = 'csi';
                this.params = '';
                return;
            case '7':
                return this._saveCursor();
            case '8':
                return this._restoreCursor();
            case 'c':
                return this.reset();
            case 'D':
                return this._lineFeed();
            case 'E':
                this.x = 0;
                return this._lineFeed();
            case 'M':
                if (this.y === this.top) {
                    return this._scrollDown(1);
                }
                this.y = Math.max(0, this.y - 1);
                return;
        }
    }

    _csi(final, raw) {
        //  private modes, SyncTERM fonts and the like draw nothing
        if (/[^0-9;]/.test(raw)) {
            return;
        }

        const p = raw.split(';').map(v => (v === '' ? NaN : parseInt(v, 10)));
        const num = (i, dflt) => (Number.isFinite(p[i]) ? p[i] : dflt);
        const n = Math.max(1, num(0, 1));
        const clampX = v => Math.min(this.width - 1, Math.max(0, v));
        const clampY = v => Math.min(this.height - 1, Math.max(0, v));

        switch (final) {
            case 'A':
                this.y = clampY(this.y - n);
                return;
            case 'B':
                this.y = clampY(this.y + n);
                return;
            case 'C':
                this.x = clampX(this.x + n);
                return;
            case 'D':
                this.x = clampX(this.x - n);
                return;
            case 'E':
                this.x = 0;
                this.y = clampY(this.y + n);
                return;
            case 'F':
                this.x = 0;
                this.y = clampY(this.y - n);
                return;
            case 'G':
                this.x = clampX(n - 1);
                return;
            case 'd':
                this.y = clampY(n - 1);
                return;
            case 'H':
            case 'f':
                this.y = clampY(Math.max(1, num(0, 1)) - 1);
                this.x = clampX(Math.max(1, num(1, 1)) - 1);
                return;
            case 'J':
                return this._eraseDisplay(num(0, 0));
            case 'K':
                return this._eraseLine(num(0, 0));
            case 'L':
                return this._insertLines(n);
            case 'M':
                if (raw === '') {
                    this.state = 'maybeMusic';
                    return;
                }
                return this._deleteLines(n);
            case 'N':
            case '|':
                this.state = 'music';
                return;
            case '@':
                return this._shiftCells(n);
            case 'P':
                return this._shiftCells(-n);
            case 'X':
                for (let x = this.x; x < Math.min(this.width, this.x + n); ++x) {
                    this.rows[this.y][x] = this._blank();
                }
                return;
            case 'S':
                return this._scrollUp(n);
            case 'T':
                return this._scrollDown(n);
            case 'm':
                return this._sgr(p);
            case 's':
                return this._saveCursor();
            case 'u':
                return this._restoreCursor();
            case 'r': {
                const top = Math.max(1, num(0, 1)) - 1;
                const bottom = Math.min(this.height, num(1, this.height)) - 1;
                if (top < bottom) {
                    this.top = top;
                    this.bottom = bottom;
                    this.x = this.y = 0;
                }
                return;
            }
        }
    }

    _sgr(p) {
        const a = this.attr;
        for (let i = 0; i < p.length; ++i) {
            const v = Number.isFinite(p[i]) ? p[i] : 0;
            if (v === 0) Object.assign(a, freshAttr());
            else if (v === 1) a.bold = true;
            else if (v === 2) a.dim = true;
            else if (v === 4) a.underline = true;
            else if (v === 5 || v === 6) a.blink = true;
            else if (v === 7) a.inverse = true;
            else if (v === 8) a.conceal = true;
            else if (v === 22) a.bold = a.dim = false;
            else if (v === 24) a.underline = false;
            else if (v === 25) a.blink = false;
            else if (v === 27) a.inverse = false;
            else if (v === 28) a.conceal = false;
            else if (v === 39) a.fg = '';
            else if (v === 49) a.bg = '';
            else if ((v >= 30 && v <= 37) || (v >= 90 && v <= 97)) a.fg = String(v);
            else if ((v >= 40 && v <= 47) || (v >= 100 && v <= 107)) a.bg = String(v);
            else if (v === 38 || v === 48) {
                const len = p[i + 1] === 5 ? 3 : p[i + 1] === 2 ? 5 : 0;
                if (!len) break;
                const spec = p.slice(i, i + len).map(x => (Number.isFinite(x) ? x : 0));
                a[v === 38 ? 'fg' : 'bg'] = spec.join(';');
                i += len - 1;
            }
        }
        this.sgr = attrToSgr(a);
    }

    _saveCursor() {
        this.saved = { x: this.x, y: this.y };
    }

    _restoreCursor() {
        if (this.saved) {
            this.x = this.saved.x;
            this.y = this.saved.y;
        }
    }

    _lineFeed() {
        if (this.y === this.bottom) {
            return this._scrollUp(1);
        }
        this.y = Math.min(this.height - 1, this.y + 1);
    }

    _scrollUp(n) {
        for (let i = 0; i < Math.min(n, this.height); ++i) {
            this.rows.splice(this.top, 1);
            this.rows.splice(this.bottom, 0, this._blankRow());
        }
    }

    _scrollDown(n) {
        for (let i = 0; i < Math.min(n, this.height); ++i) {
            this.rows.splice(this.bottom, 1);
            this.rows.splice(this.top, 0, this._blankRow());
        }
    }

    _insertLines(n) {
        for (let i = 0; i < Math.min(n, this.height); ++i) {
            this.rows.splice(this.bottom, 1);
            this.rows.splice(this.y, 0, this._blankRow());
        }
    }

    _deleteLines(n) {
        for (let i = 0; i < Math.min(n, this.height); ++i) {
            this.rows.splice(this.y, 1);
            this.rows.splice(this.bottom, 0, this._blankRow());
        }
    }

    _shiftCells(n) {
        const row = this.rows[this.y];
        for (let i = 0; i < Math.min(Math.abs(n), this.width); ++i) {
            if (n > 0) {
                row.splice(this.x, 0, this._blank());
                row.pop();
            } else {
                row.splice(this.x, 1);
                row.push(this._blank());
            }
        }
    }

    //  ED 2 also homes the cursor on ANSI.SYS and the BBS terminals after it
    _clearAll() {
        for (let y = 0; y < this.height; ++y) {
            this.rows[y] = this._blankRow();
        }
        this.x = this.y = 0;
    }

    _eraseDisplay(mode) {
        if (mode === 2) {
            return this._clearAll();
        }
        if (mode === 0) {
            this._eraseLine(0);
            for (let y = this.y + 1; y < this.height; ++y) this.rows[y] = this._blankRow();
        } else if (mode === 1) {
            this._eraseLine(1);
            for (let y = 0; y < this.y; ++y) this.rows[y] = this._blankRow();
        }
    }

    _eraseLine(mode) {
        const from = mode === 0 ? this.x : 0;
        const to = mode === 1 ? this.x : this.width - 1;
        for (let x = from; x <= to; ++x) {
            this.rows[this.y][x] = this._blank();
        }
    }

    //
    //  ANSI that draws this screen on a cleared one and leaves the cursor,
    //  colour, saved cursor and scroll region as the door had them.
    //
    render() {
        const goto = (y, x) => `\x1b[${y + 1};${x + 1}H`;
        let out = '\x1b[r\x1b[0m\x1b[2J';
        let sgr = PLAIN;

        this.rows.forEach((row, y) => {
            let last = this.width - 1;
            while (last >= 0 && row[last].ch === ' ' && row[last].sgr === PLAIN) --last;

            if (last < 0) return;

            out += goto(y, 0);
            for (let x = 0; x <= last; ++x) {
                if (row[x].sgr !== sgr) {
                    sgr = row[x].sgr;
                    out += `\x1b[${sgr}m`;
                }
                //  A character in the bottom right corner would scroll the
                //  screen; erasing it gives it its background and does not.
                const corner = y === this.height - 1 && x === this.width - 1;
                out += corner ? '\x1b[K' : row[x].ch;
            }
        });

        if (this.top !== 0 || this.bottom !== this.height - 1) {
            out += `\x1b[${this.top + 1};${this.bottom + 1}r`;
        }
        if (this.saved) {
            out += `${goto(this.saved.y, this.saved.x)}\x1b[s`;
        }
        return `${out}${goto(this.y, this.x)}\x1b[${this.sgr}m`;
    }

    //  The text alone, one string per row (tests, logs)
    toText() {
        return this.rows.map(row => row.map(c => c.ch).join(''));
    }
};
