'use strict';
//  node --test enigma/test/
const test = require('node:test');
const assert = require('node:assert');
const { AnsiScreen } = require('../mods/sphinx/ansi_screen.js');

const draw = (text, w = 20, h = 5) => {
    const s = new AnsiScreen(w, h);
    s.write(text);
    return s;
};
const state = s => ({ rows: s.rows, x: s.x, y: s.y, sgr: s.sgr, saved: s.saved, top: s.top, bottom: s.bottom });

test('text, cursor movement and erase', () => {
    const s = draw('hello\r\nworld\x1b[1;1HJ\x1b[2;3H\x1b[K\x1b[4;5Hx');
    assert.deepStrictEqual(s.toText().map(r => r.trimEnd()), ['Jello', 'wo', '', '    x', '']);
});

test('the last column wraps at once, and the bottom right corner scrolls', () => {
    assert.deepStrictEqual(draw('1234567890\r\nab', 10, 3).toText().map(r => r.trimEnd()), ['1234567890', '', 'ab']);
    assert.deepStrictEqual(draw('top\x1b[3;1H1234567890', 10, 3).toText().map(r => r.trimEnd()), ['', '1234567890', '']);
    assert.deepStrictEqual(draw('1234567890ab', 10, 3).toText().map(r => r.trimEnd()), ['1234567890', 'ab', '']);
});

test('scrolls at the bottom, and only inside a scroll region', () => {
    assert.deepStrictEqual(draw('1\r\n2\r\n3\r\n4', 5, 3).toText().map(r => r.trimEnd()), ['2', '3', '4']);
    assert.deepStrictEqual(
        draw('top\r\na\r\nb\r\nend\x1b[2;3r\x1b[3;1H\nc', 5, 4).toText().map(r => r.trimEnd()),
        ['top', 'b', 'c', 'end']
    );
});

test('sequences split across writes, music and private modes', () => {
    const s = new AnsiScreen(20, 3);
    for (const part of ['a\x1b', '[1;3', '3mb\x1b[MFT120L8CDE', 'FG\x0ec\x1b[?7h\x1b[0;40 Dd']) s.write(part);
    assert.strictEqual(s.toText()[0].trimEnd(), 'abcd');
});

test('render() reproduces the screen it was made from', () => {
    const samples = [
        '\x1b[1;33;44mTitle\x1b[0m\r\n\x1b[5;31mblink\x1b[0m \x1b[7minv\x1b[0;42m\x1b[K',
        '\x1b[5;20H#', //  scrolls
        '\x1b[44m\x1b[2Jblue to the corner', //  the corner has a background only
        '12345678901234567890',
        'x\x1b[s\x1b[3;3Hy\x1b[2;4r\x1b[4;2H\x1b[1;36mz',
        '\x1b[38;5;208morange\x1b[48;2;1;2;3mrgb',
    ];
    for (const text of samples) {
        const a = draw(text);
        assert.deepStrictEqual(state(draw(a.render())), state(a), JSON.stringify(text));
    }
});
