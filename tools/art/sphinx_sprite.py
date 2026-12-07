"""Pixel art for the login screen (make_login.py), in half-block pixels.

Each character is one pixel (two pixels per text row); '.' is transparent.

SPHINX: the hand-drawn Sphinx (LEGEND colours).
LOGO:   the SPHINX lettering, traced once from the concept image's gold
        letters (coverage >= 30% per pixel) and kept here, so building the
        art needs no image files.
"""

LEGEND = {
    'K': 0,   # black
    'b': 1,   # blue (dark stripe)
    'o': 6,   # brown (gold in shadow)
    'g': 7,   # light grey (stone, highlight)
    'd': 8,   # dark grey (deep shadow, stone)
    'L': 9,   # light blue (stripe highlight)
    'r': 4,   # red (flame core)
    'R': 12,  # light red (flame)
    'Y': 14,  # yellow (lit gold)
    'W': 15,  # white
    'm': 5,   # magenta (dusk shadow on sand)
}

# 36 px wide, 38 px tall (19 text rows). Head is frontal, the body recedes to
# the right and the forepaws reach left toward the viewer, as at Giza.
SPHINX = [
    "......................oYYYYo........",
    "...................ooYYYYYYYYoo.....",
    ".................oYYYYYYYYYYYYYYo...",
    "................oYbbbbbbYbbbbbbbYo..",
    "...............oYYYYYYYYWYYYYYYYYYo.",
    "...............obbbbbbbbYbbbbbbbbbo.",
    "..............oYYYYYYYYYYYYYYYYYYYYo",
    "..............obbbbboooooooooobbbbbo",
    "..............oYYYYoYYYYYYYYYoYYYYYo",
    "..............obbbboYYYYYYYYYYobbbbo",
    "..............oYYYoYYYYYYYYYYYoYYYYo",
    "..............obbboYKKKYYYKKKYobbbbo",
    "..............oYYYoYYYYYYYYYYoYYYYYo",
    "..............obbboYYYYYoYYYYobbbbbo",
    "..............oYYYoYYYYYooYYYoYYYYYo",
    "..............obbbodYYYYYYYYYdobbbbo",
    "..............oYYYYodYYKKKYYdoYYYYYo",
    "..............obbbbodYYYYYYdoobbbbbo",
    "..............oYYYYoodooYoodooYYYYYo",
    "..............obbbbboodoYodoobbbbbbo",
    "..............oYYYYYoooYYYoooYYYYYYo..",
    ".............obbbbbbooooYoooobbbbbbbo..",
    ".............oYYYYYYYooYYYooYYYYYYYYo..",
    "............oobbbbbbbooYYYoobbbbbbboo..",
    "............oYYYYYYYYoooYoooYYYYYYYYYo.",
    "..RY........ooooooooooooooooooooooooo..",
    ".RYYR.......oYYYYYYYYYYYYYYYYYYYYYYYYYo",
    ".rRWr.......oYYYYoooYYYYYYYYYYYooooYYYo",
    "oYYYYo......ooooYYYoooooooooooYYYYoooYo",
    ".oYYo.....oYYYYYYYYYYYYYYYoYYYYYYYYYYoo",
    "..od.....oYYYYYYYYYYYYYYYYoYYYYYYYYYYYo",
    "..od....oooooooooooooooooooooooooooooo.",
    "..od....oYYYYYYYYYYYYYYYoooYYYYYYYYYYYo",
    ".oddo...oKoKoKoYYYYYYYYYoooKoKoKoYYYYYo",
    "dgdgdddddddddddddddddddddddddddddddddd",
    "gggggggggggggggggggggggggggggggggggggg",
    "ddddddoooooooooooooooooooooooooooddddd",
    "oooooooYYYYYYYYYYYYYYYYYYYYYYYYYoooooo",
]


LOGO = [
    ".##.................................",
    ".##.##.####...#.##.##.#...####..##..",
    "##...#.##..#.##.##.##.##..#..##.#...",
    "###....##..#.##.##.##.###.#..###....",
    ".####..#####.#####.##.#.###...##....",
    "..####.##....##.##.##.#..##...###...",
    "....##.##....##.##.##.#..##..#.##...",
    "#...#####....##.##.##.#...#.#..###..",
    "##..##.....................##...##..",
    "######..........................###.",
    "####............................####",
]


def sprite(rows=SPHINX, legend=LEGEND):
    """-> (width, height, pixels) with pixels[y][x] = palette index or None."""
    w = max(len(r) for r in rows)
    px = [[legend.get(ch) if ch != '.' else None for ch in r.ljust(w, '.')] for r in rows]
    return w, len(rows), px
