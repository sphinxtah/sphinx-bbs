#!/usr/bin/env python3
"""Render a CP437 .ANS file to PNG using a PSF bitmap font (preview tool).

Usage: python3 ans2png.py FONT.psf IN.ANS OUT.png [rows]
Handles SGR colours, ESC[2J, ESC[row;colH, ESC[nC and CR/LF; enough for
previewing the screens make_art.py writes.
"""
import re
import struct
import sys

from PIL import Image

# IBM PC (CGA/VGA text) palette, in PC index order
PALETTE = [
    (0, 0, 0), (0, 0, 170), (0, 170, 0), (0, 170, 170), (170, 0, 0), (170, 0, 170), (170, 85, 0), (170, 170, 170),
    (85, 85, 85), (85, 85, 255), (85, 255, 85), (85, 255, 255), (255, 85, 85), (255, 85, 255), (255, 255, 85), (255, 255, 255),
]


def load_psf(path):
    data = open(path, "rb").read()
    if data[:2] == b"\x36\x04":  # PSF1
        mode, charsize = data[2], data[3]
        n = 512 if mode & 1 else 256
        glyphs = [data[4 + i * charsize: 4 + (i + 1) * charsize] for i in range(n)]
        return glyphs, 8, charsize
    magic, ver, hsize, flags, n, charsize, h, w = struct.unpack("<8I", data[:32])
    bpr = (w + 7) // 8
    glyphs = [data[hsize + i * charsize: hsize + (i + 1) * charsize] for i in range(n)]
    return glyphs, w, h


def main():
    font, src, dst = sys.argv[1:4]
    rows = int(sys.argv[4]) if len(sys.argv) > 4 else 25
    glyphs, fw, fh = load_psf(font)
    raw = open(src, "rb").read().split(b"\x1a")[0]
    text = raw.decode("cp437")
    cols = 80
    grid = [[(" ", 7, 0) for _ in range(cols)] for _ in range(rows)]
    x = y = 0
    fg, bg, bold = 7, 0, False
    i = 0
    while i < len(text):
        ch = text[i]
        if ch == "\x1b" and i + 1 < len(text) and text[i + 1] == "[":
            m = re.match(r"\x1b\[([0-9;]*)([A-Za-z])", text[i:])
            params = [int(p) if p else 0 for p in m.group(1).split(";")] if m.group(1) else [0]
            cmd = m.group(2)
            if cmd == "m":
                for p in params:
                    if p == 0:
                        fg, bg, bold = 7, 0, False
                    elif p == 1:
                        bold = True
                    elif 30 <= p <= 37:
                        fg = [0, 4, 2, 6, 1, 5, 3, 7][p - 30]
                    elif 40 <= p <= 47:
                        bg = [0, 4, 2, 6, 1, 5, 3, 7][p - 40]
            elif cmd in "Hf":
                y = (params[0] or 1) - 1
                x = (params[1] if len(params) > 1 and params[1] else 1) - 1
            elif cmd == "C":
                x += params[0] or 1
            elif cmd == "J":
                grid = [[(" ", 7, 0) for _ in range(cols)] for _ in range(rows)]
            i += len(m.group(0))
            continue
        if ch == "\r":
            x = 0
        elif ch == "\n":
            y += 1
        else:
            if 0 <= y < rows and 0 <= x < cols:
                grid[y][x] = (ch, fg + (8 if bold else 0), bg)
            x += 1
            if x >= cols:
                x = 0
                y += 1
        i += 1
    img = Image.new("RGB", (cols * fw, rows * fh))
    pix = img.load()
    bpr = (fw + 7) // 8
    for gy in range(rows):
        for gx in range(cols):
            ch, f, b = grid[gy][gx]
            code = ch.encode("cp437", "replace")[0]
            g = glyphs[code]
            for py in range(fh):
                rowbits = int.from_bytes(g[py * bpr:(py + 1) * bpr], "big")
                for px in range(fw):
                    on = rowbits & (1 << (bpr * 8 - 1 - px))
                    pix[gx * fw + px, gy * fh + py] = PALETTE[f] if on else PALETTE[b]
    img.save(dst)


if __name__ == "__main__":
    main()
