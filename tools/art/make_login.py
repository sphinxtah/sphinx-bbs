#!/usr/bin/env python3
"""
Build LOGIN.ANS, The Sphinx BBS login screen, after the SysOp's concept
image (night desert, moon, pyramids, the Sphinx, a welcome box and a
"Enter Your User Name:" prompt).

    python3 tools/art/make_login.py [output_dir]      (make_art.py calls it too)

The scene is drawn in half-block pixels (78 x 38, two per text row):
night sky, stars, moon and clouds, pyramids, dunes, the SPHINX lettering
traced from the concept, and the hand-drawn Sphinx (sphinx_sprite.py). On
top go crisp text layers: the frame, the welcome box and the login prompt.

The prompt rows carry ENiGMA MCI codes: %ET1 (handle), %ET2 (password) and
%TL3 (hint / error line). The sphinxLogin menu in sphinx-login.hjson
configures them; the widths here must match it.
"""
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_art import (BLACK, BLUE, BROWN, CYAN, DGRAY, LBLUE, LCYAN, LGRAY,  # noqa: E402
                      LMAGENTA, MAGENTA, WHITE, YELLOW, EOF, Screen)
from sphinx_sprite import LOGO, sprite  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))

W, H = 80, 24
SCENE_COL, SCENE_ROW = 1, 1               # scene occupies cols 1..78, rows 1..19
SCENE_COLS, SCENE_ROWS = 78, 19
PX_H = SCENE_ROWS * 2
SPRITE_COL = 41                           # Sphinx sprite's left edge (screen col)

FIELD_USER = (28, 21, 20)                 # col, row, width of %ET1
FIELD_PASS = (60, 21, 14)                 # col, row, width of %ET2
STATUS = (10, 22, 60)                     # col, row, width of %TL3

DARKER = {8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 6, 15: 7}

GLYPHS_4 = {  # 3 x 4 pixel letters
    'T': ['###', '.#.', '.#.', '.#.'],
    'h': ['#..', '##.', '#.#', '#.#'],
    'e': ['.#.', '###', '#..', '.##'],
}
GLYPHS_5 = {  # 4 x 5 pixel letters
    'B': ['###.', '#..#', '###.', '#..#', '###.'],
    'S': ['.###', '#...', '.##.', '...#', '###.'],
}

ANKH = ['..##..', '.#..#.', '.#..#.', '.#..#.', '..##..', '######',
        '..##..', '..##..', '..##..', '..##..', '..##..', '.####.']

STARS = [(3, 1), (13, 6), (19, 4), (36, 2), (40, 8), (2, 19), (44, 1), (57, 1),
         (56, 12), (37, 13), (74, 2), (77, 9), (31, 11), (60, 15), (47, 17)]


# --------------------------------------------------------------------------
# pixel layer helpers

def _glyphs(lay, text, font, x, y, colors):
    for ch in text:
        g = font[ch]
        for gy, line in enumerate(g):
            for gx, on in enumerate(line):
                if on == '#':
                    lay[y + gy, x + gx] = colors[gy]
        x += len(g[0]) + 1


def _set(lay, x, y, c):
    if 0 <= y < lay.shape[0] and 0 <= x < lay.shape[1]:
        lay[y, x] = c


# --------------------------------------------------------------------------
# scene

def sky(lay):
    lay[:, :] = BLACK
    # a band of twilight on the horizon, dithered into the dark above it
    for y in range(23, 31):
        for x in range(SCENE_COLS):
            if y >= 26 or (x + y) % 2 == 0:
                lay[y, x] = BLUE
    for x, y in STARS:
        _set(lay, x, y, WHITE)


def moon(lay):
    cx, cy, r = 48.5, 7.0, 5.6
    for y in range(0, 16):
        for x in range(42, 56):
            d = math.hypot(x + .5 - cx, y + .5 - cy)
            if d <= r:
                lit = (cx - (x + .5)) + (cy - (y + .5))
                c = WHITE if lit > 2.5 else LGRAY
                if d > r - 1.2 and lit < -1:
                    c = LBLUE
                lay[y, x] = c
    for x, y in [(47, 5), (50, 8), (46, 9), (49, 11), (51, 4), (52, 6)]:
        lay[y, x] = DGRAY
    # purple clouds drifting across the moon's foot
    for y, xa, xb in [(11, 52, 58), (12, 40, 47), (13, 44, 53), (15, 50, 57), (17, 38, 44)]:
        lay[y, xa:xb] = MAGENTA


def pyramid(lay, peak_x, peak_y, base_y, slope=0.9):
    """Lit west face (gold, with courses), shadowed east face (blue)."""
    for y in range(peak_y, base_y + 1):
        half = int(round((y - peak_y) * slope))
        for x in range(peak_x - half, peak_x + half + 1):
            course = (y - peak_y) % 4 == 3
            if x < peak_x:
                c = BROWN if not course else DGRAY
                if x == peak_x - half:
                    c = YELLOW
            elif x == peak_x:
                c = YELLOW if y < peak_y + 3 else BROWN
            else:
                c = BLUE if not course else BLACK
            _set(lay, x, y, c)


def dunes(lay):
    for x in range(SCENE_COLS):
        h = 31.5 + 1.6 * math.sin(x / 6.5) + 0.9 * math.sin(x / 2.7 + 1)
        top = int(round(h))
        for y in range(top, PX_H):
            if y == top:
                c = YELLOW
            elif (y - top) % 3 == 2 and math.sin(x / 6.5) < 0:
                c = MAGENTA                  # shadow in the troughs
            else:
                c = BROWN
            lay[y, x] = c


def logo(lay):
    lay[0:20, 0:42] = BLACK                   # clean night behind the lettering
    for x, y in STARS:
        if x < 42 and y < 20:
            _set(lay, x, y, WHITE)

    # the arch over the logo
    for x in range(17, 34):
        t = (x - 25) / 8.5
        _set(lay, x, int(round(1 + 2.2 * t * t)), MAGENTA)

    # SPHINX (traced from the concept): gold above, amber below
    x0, y0 = 7, 4
    split = y0 + len(LOGO) * 0.55
    for gy, line in enumerate(LOGO):
        for gx, on in enumerate(line):
            if on == '#':
                lay[y0 + gy, x0 + gx] = YELLOW if y0 + gy < split else BROWN

    for gy, line in enumerate(ANKH):
        for gx, on in enumerate(line):
            if on == '#':
                lay[5 + gy, 0 + gx] = YELLOW if gy < 6 else BROWN

    # BBS between two pairs of stripes, "The" above the S
    for y in (16, 18):
        lay[y, 8:16] = MAGENTA
        lay[y, 33:41] = MAGENTA
    lay[15:20, 17:32] = np.where(lay[15:20, 17:32] == MAGENTA, MAGENTA, BLACK)
    _glyphs(lay, 'BBS', GLYPHS_5, 18, 15, [WHITE, WHITE, LGRAY, LGRAY, LGRAY])
    _glyphs(lay, 'The', GLYPHS_4, 6, 0, [WHITE, WHITE, LGRAY, LGRAY])


def scene_pixels():
    lay = np.zeros((PX_H, SCENE_COLS), dtype=int)
    sky(lay)
    moon(lay)
    pyramid(lay, 42, 22, 34)
    pyramid(lay, 48, 15, 34)
    dunes(lay)
    logo(lay)
    sw, sh, spx = sprite()
    for sy in range(min(sh, PX_H)):
        for sx in range(sw):
            x = SPRITE_COL + sx - SCENE_COL
            if spx[sy][sx] is not None and 0 <= x < SCENE_COLS:
                lay[sy, x] = spx[sy][sx]
    return lay


def pair_to_cell(t, b):
    if t == b:
        return (' ', LGRAY, t) if t < 8 else ('█', t, BLACK)
    if b < 8:
        return ('▀', t, b)
    if t < 8:
        return ('▄', b, t)
    return ('▀', t, DARKER[b])            # both bright: dim the lower pixel


def compose_scene(s):
    lay = scene_pixels()
    for ty in range(SCENE_ROWS):
        for x in range(SCENE_COLS):
            s.cells[SCENE_ROW + ty][SCENE_COL + x] = pair_to_cell(int(lay[2 * ty, x]), int(lay[2 * ty + 1, x]))


# --------------------------------------------------------------------------
# text layers

def frame(s):
    hz, edge = MAGENTA, LMAGENTA
    s.put(0, 0, '■' + '═' * 78 + '■', hz)
    s.put(0, H - 1, '■' + '═' * 78 + '■', hz)
    for x, y in [(0, 0), (79, 0), (0, H - 1), (79, H - 1)]:
        s.put(x, y, '■', edge)
    for y in range(1, H - 1):
        s.put(0, y, '║', hz)
        s.put(79, y, '║', hz)
    s.put(0, 20, '╟' + '─' * 78 + '╢', hz)


def welcome_box(s):
    x, y, w = 2, 11, 39
    s.fill(x, y, w, 8, ' ', LGRAY, BLACK)
    s.box(x, y, w, 8, LMAGENTA, BLACK, True)
    s.put(x, y + 2, '╟' + '─' * (w - 2) + '╢', MAGENTA)
    s.put(x, y + 2, '╟', LMAGENTA)
    s.put(x + w - 1, y + 2, '╢', LMAGENTA)
    title = 'Welcome to The Sphinx BBS'
    s.put(x + (w - len(title)) // 2, y + 1, title, WHITE)
    left = ['Message Boards', 'File Libraries', 'Door Games', 'Door Networks']
    right = ['Private Mail', 'Page the SysOp', 'Achievements', 'And More...']
    for i, (a, b) in enumerate(zip(left, right)):
        s.rich(x + 2, y + 3 + i, [('»', YELLOW, BLACK), (' ' + a, LGRAY, BLACK)])
        s.put(x + 20, y + 3 + i, '│', MAGENTA)
        s.rich(x + 22, y + 3 + i, [('»', YELLOW, BLACK), (' ' + b, LGRAY, BLACK)])


def prompt(s):
    row = FIELD_USER[1]
    s.fill(1, row, 78, 2, ' ', LGRAY, BLACK)
    s.put(1, row, '═' * 4, MAGENTA)
    s.put(6, row, 'Enter Your User Name:', LCYAN)
    ucol, _, uw = FIELD_USER
    s.put(ucol, row, '%ET1' + ' ' * (uw - 4), YELLOW)
    pcol, _, pw = FIELD_PASS
    s.put(pcol - 11, row, 'Password:', LCYAN)
    s.put(pcol, row, '%ET2' + ' ' * (pw - 4), YELLOW)
    s.put(pcol + pw + 1, row, '═' * (78 - pcol - pw), MAGENTA)
    scol, srow, sw = STATUS
    s.put(scol, srow, '%TL3' + ' ' * (sw - 4), CYAN)


def login_screen():
    s = Screen(W, H)
    compose_scene(s)
    welcome_box(s)
    frame(s)
    prompt(s)
    return s


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', '..', 'enigma', 'art', 'sphinx')
    os.makedirs(out, exist_ok=True)
    s = login_screen()
    # no trailing newline: the cursor must not scroll the 24th row away
    data = s.render(trailing_newline=False).encode('cp437') + EOF.encode('ascii')
    path = os.path.join(out, 'LOGIN.ANS')
    with open(path, 'wb') as fh:
        fh.write(data)
    print(f'wrote {path} ({len(data)} bytes)')


if __name__ == '__main__':
    main()
