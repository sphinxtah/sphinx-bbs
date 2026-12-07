#!/usr/bin/env python3
"""
Generate The Sphinx BBS ANSI screens (CP437, 80 columns).

Original artwork in a Wildcat!-era style: blue title bars, double-line boxes,
bracketed hotkeys. Nothing here is copied from Wildcat! or any other board.

Usage:  python3 tools/art/make_art.py [output_dir]
Default output_dir: enigma/art/sphinx  (mounted read-only into the ENiGMA
container at /enigma-bbs/sphinx-art).
"""
import math
import os
import sys

ESC = "\x1b["
EOF = "\x1a"

# 16-colour palette indexes (IBM PC order)
BLACK, BLUE, GREEN, CYAN, RED, MAGENTA, BROWN, LGRAY = 0, 1, 2, 3, 4, 5, 6, 7
DGRAY, LBLUE, LGREEN, LCYAN, LRED, LMAGENTA, YELLOW, WHITE = 8, 9, 10, 11, 12, 13, 14, 15

# PC palette index -> ANSI SGR colour number (PC blue=1 is ANSI 4, etc.)
_PC_TO_ANSI = [0, 4, 2, 6, 1, 5, 3, 7]


def sgr(fg, bg):
    bold = 1 if fg >= 8 else 0
    return f"{ESC}0;{'1;' if bold else ''}{30 + _PC_TO_ANSI[fg & 7]};{40 + _PC_TO_ANSI[bg & 7]}m"


class Screen:
    """A width x height grid of (char, fg, bg) cells rendered to ANSI."""

    def __init__(self, width=80, height=22):
        self.w, self.h = width, height
        self.cells = [[(" ", LGRAY, BLACK) for _ in range(width)] for _ in range(height)]

    def put(self, x, y, text, fg=LGRAY, bg=BLACK):
        for i, ch in enumerate(text):
            if 0 <= x + i < self.w and 0 <= y < self.h:
                self.cells[y][x + i] = (ch, fg, bg)

    def center(self, y, text, fg=LGRAY, bg=BLACK):
        self.put((self.w - len(text)) // 2, y, text, fg, bg)

    def fill(self, x, y, w, h, ch=" ", fg=LGRAY, bg=BLACK):
        for yy in range(y, y + h):
            self.put(x, yy, ch * w, fg, bg)

    def rich(self, x, y, parts):
        """parts: list of (text, fg, bg)"""
        for text, fg, bg in parts:
            self.put(x, y, text, fg, bg)
            x += len(text)
        return x

    def box(self, x, y, w, h, fg=LCYAN, bg=BLACK, double=True, title=None, title_fg=YELLOW):
        tl, tr, bl, br, hz, vt = ("╔", "╗", "╚", "╝", "═", "║") if double else ("┌", "┐", "└", "┘", "─", "│")
        self.put(x, y, tl + hz * (w - 2) + tr, fg, bg)
        for yy in range(y + 1, y + h - 1):
            self.put(x, yy, vt, fg, bg)
            self.put(x + w - 1, yy, vt, fg, bg)
        self.put(x, y + h - 1, bl + hz * (w - 2) + br, fg, bg)
        if title:
            t = f" {title} "
            self.put(x + 2, y, t, title_fg, bg)

    def render(self, trailing_newline=True, clear=True):
        out = [f"{ESC}0m{ESC}2J{ESC}1;1H" if clear else f"{ESC}0m"]
        last = None
        for y, row in enumerate(self.cells):
            if clear:
                # Absolute row positioning: a row that fills all 80 columns
                # wraps immediately on some terminals and lazily on others, so
                # CR/LF after it is ambiguous. ESC[row;1H is not.
                out.append(f"{ESC}{y + 1};1H")
            # trim trailing default blanks for smaller files
            end = self.w
            while end > 0 and row[end - 1] == (" ", LGRAY, BLACK):
                end -= 1
            for ch, fg, bg in row[:end]:
                if ch == " " and last is not None and last[1] == bg:
                    out.append(" ")  # fg is irrelevant for a blank
                    continue
                if last != (fg, bg):
                    out.append(sgr(fg, bg))
                    last = (fg, bg)
                out.append(ch)
            out.append(f"{ESC}0m")
            last = None
            if clear:
                if y == self.h - 1 and trailing_newline:
                    out.append(f"{ESC}{self.h + 1};1H")
            elif y < self.h - 1 or trailing_newline:
                out.append("\r\n")
        return "".join(out)


def save(screen, path, trailing_newline=True):
    data = screen.render(trailing_newline).encode("cp437") + EOF.encode("ascii")
    with open(path, "wb") as fh:
        fh.write(data)
    print(f"wrote {path} ({len(data)} bytes)")


# --------------------------------------------------------------------------
# Half-block pixel canvas (2 pixels per text row)
# --------------------------------------------------------------------------
class Pixels:
    def __init__(self, w, h, bg=BLACK):
        self.w, self.h = w, h
        self.px = [[bg] * w for _ in range(h)]

    def set(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][x] = c

    def blit_to(self, screen, sx, sy):
        for ry in range(self.h // 2):
            for x in range(self.w):
                t, b = self.px[ry * 2][x], self.px[ry * 2 + 1][x]
                if t == b:
                    cell = (" ", LGRAY, t) if t < 8 else ("█", t, BLACK)
                elif b < 8:
                    cell = ("▀", t, b)
                elif t < 8:
                    cell = ("▄", b, t)
                else:  # both bright: darken the bottom pixel
                    cell = ("▀", t, b & 7)
                if 0 <= sx + x < screen.w and 0 <= sy + ry < screen.h:
                    screen.cells[sy + ry][sx + x] = cell


FONT5x7 = {
    "S": [".###.", "#...#", "#....", ".###.", "....#", "#...#", ".###."],
    "P": ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
    "H": ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    "I": [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
    "N": ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
    "X": ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
}


def big_word(word, colors):
    """Render a word in the 5x7 font, each pixel 2 columns wide. colors: per pixel row."""
    pw = len(word) * 12 - 2
    pix = Pixels(pw, 8)
    for i, ch in enumerate(word):
        glyph = FONT5x7[ch]
        for gy, line in enumerate(glyph):
            for gx, on in enumerate(line):
                if on == "#":
                    pix.set(i * 12 + gx * 2, gy, colors[gy])
                    pix.set(i * 12 + gx * 2 + 1, gy, colors[gy])
    return pix


# --------------------------------------------------------------------------
# Screens
# --------------------------------------------------------------------------
def desert_scene(w=80, h=16):
    """Night desert: stars, moon, three pyramids and a reclining sphinx."""
    p = Pixels(w, h, BLUE)
    # horizon gradient: lower sky black
    for y in range(h):
        for x in range(w):
            p.set(x, y, BLUE if y < 7 else BLACK)
    # stars (deterministic)
    for (x, y) in [(3, 1), (11, 4), (19, 0), (27, 3), (36, 1), (44, 5), (51, 2), (58, 0),
                   (66, 4), (72, 1), (77, 3), (8, 6), (31, 6), (62, 6)]:
        p.set(x, y, WHITE)
    # moon
    cx, cy, r = 68, 3, 2.6
    for y in range(h):
        for x in range(w):
            if (x - cx) ** 2 + ((y - cy) * 1.0) ** 2 <= r * r:
                p.set(x, y, YELLOW)
    # pyramids: (apex_x, base_y, half_width)
    ground = h - 3
    for ax, half in [(14, 9), (30, 6), (42, 4)]:
        top = ground - half
        for y in range(top, ground + 1):
            span = (y - top)
            for x in range(ax - span, ax + span + 1):
                p.set(x, y, YELLOW if x <= ax else BROWN)
    # sphinx: reclining body + head (right side)
    body = [(52, 74, ground - 2, ground)]  # x0, x1, y0, y1
    for x0, x1, y0, y1 in body:
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                p.set(x, y, BROWN)
    for y in range(ground - 6, ground - 1):  # head / nemes headdress
        for x in range(70, 75):
            p.set(x, y, BROWN)
    for x in range(69, 76):
        p.set(x, ground - 6, YELLOW)  # headdress highlight
    p.set(71, ground - 4, BLACK)  # eye
    for x in range(53, 70):
        p.set(x, ground - 3, YELLOW if x % 3 else BROWN)  # back ridge highlight
    for x in range(74, 79):  # forepaws
        p.set(x, ground, BROWN)
    # sand
    for y in range(ground + 1, h):
        for x in range(w):
            p.set(x, y, BROWN if (x + y) % 5 else YELLOW)
    return p


def connect_screen():
    s = Screen(80, 23)
    title = big_word("SPHINX", [YELLOW, YELLOW, YELLOW, YELLOW, BROWN, BROWN, BROWN, BLACK])
    title.blit_to(s, (80 - title.w) // 2, 0)
    s.center(4, "─────────────────────  B · B · S  ─────────────────────", LCYAN)
    desert_scene().blit_to(s, 0, 5)
    s.fill(0, 13, 80, 1, " ", WHITE, BLUE)
    s.center(13, "Ask the right question and the gate will open.", WHITE, BLUE)
    s.box(6, 15, 68, 6, LCYAN, BLACK, True, "WELCOME, TRAVELER", YELLOW)
    s.rich(9, 16, [("New here? ", LGRAY, BLACK), ("Type ", LGRAY, BLACK), ("NEW", YELLOW, BLACK),
                   (" as your user name to make an account.", LGRAY, BLACK)])
    s.rich(9, 17, [("Returning? ", LGRAY, BLACK), ("Enter your handle", YELLOW, BLACK),
                   (" and password.", LGRAY, BLACK)])
    s.rich(9, 18, [("Doors: ", LGRAY, BLACK), ("DoorParty", LCYAN, BLACK), (" · ", DGRAY, BLACK),
                   ("BBSLink", LCYAN, BLACK), (" · ", DGRAY, BLACK), ("local DOS classics", LCYAN, BLACK)])
    s.rich(9, 19, [("Powered by ", DGRAY, BLACK), ("ENiGMA½", LGRAY, BLACK),
                   ("  ·  best viewed in 80x25, CP437", DGRAY, BLACK)])
    s.center(22, "Connecting to The Sphinx...", DGRAY)
    return s


def title_bar(s, y, left, right):
    s.fill(0, y, 80, 1, " ", WHITE, BLUE)
    s.put(1, y, left, YELLOW, BLUE)
    s.put(79 - len(right), y, right, WHITE, BLUE)


def hotkey_line(s, x, y, key, label, key_w=5):
    s.rich(x, y, [("[", LBLUE, BLACK), (key, YELLOW, BLACK), ("]", LBLUE, BLACK)])
    s.put(x + key_w + 1, y, label, LGRAY, BLACK)


def main_menu():
    s = Screen(80, 21)
    title_bar(s, 0, "THE SPHINX BBS", "MAIN MENU")
    cols = [
        ("MESSAGES", 1, [("M", "Message Areas"), ("E", "Private Mail"), ("!", "Global New Scan"),
                         ("O", "Oneliners"), ("R", "Rumors"), ("K", "Feedback to SysOp"),
                         ("P", "Page the SysOp")]),
        ("FILES & GAMES", 27, [("D", "Doors & Games"), ("F", "File Areas"), ("BBS", "BBS List"),
                               ("MRC", "Multi-Relay Chat"), ("UA", "Achievements"),
                               ("MSG", "Node Message"), ("A", "ActivityPub")]),
        ("SYSTEM", 53, [("W", "Who's Online"), ("L", "Last Callers"), ("U", "User List"),
                        ("S", "System Stats"), ("Y", "Your Stats"), ("C", "Configure"),
                        ("T", "Set Status")]),
    ]
    for title, x, items in cols:
        s.box(x, 3, 26, len(items) + 2, CYAN, BLACK, False, title, LCYAN)
        for i, (k, label) in enumerate(items):
            hotkey_line(s, x + 2, 4 + i, k, label)
    s.box(1, 13, 78, 5, BLUE, BLACK, True)
    s.rich(3, 14, [("Security: ", DGRAY, BLACK), ("2FA", YELLOW, BLACK),
                   (" two-factor setup   ", LGRAY, BLACK), ("SSH", YELLOW, BLACK),
                   (" SSH keys   ", LGRAY, BLACK), ("G", YELLOW, BLACK), (" Goodbye (log off)", LGRAY, BLACK)])
    s.rich(3, 15, [("Type a command and press ", DGRAY, BLACK), ("ENTER", WHITE, BLACK),
                   (" to run it.", DGRAY, BLACK)])
    s.rich(3, 16, [("The Sphinx asks: ", BROWN, BLACK),
                   ("\"What walks on four legs, then two, then three?\"", YELLOW, BLACK)])
    s.center(19, "─" * 78, DGRAY)
    return s


def doors_menu():
    s = Screen(80, 21)
    title_bar(s, 0, "THE SPHINX BBS", "DOORS & GAMES")
    s.box(4, 3, 72, 13, CYAN, BLACK, True, "CHOOSE YOUR ADVENTURE", YELLOW)
    rows = [
        ("DP", "DoorParty!", "180+ registered classics: LORD, TW2002, BRE"),
        ("BL", "BBSLink", "Shared game server: LORD II, Planets, OOII"),
        ("L", "Local Doors", "DOS classics hosted in the Sphinx's vault"),
        ("", "", ""),
        ("Q", "Back", "Return to the main menu"),
        ("G", "Goodbye", "Log off"),
    ]
    y = 5
    for key, name, desc in rows:
        if key:
            hotkey_line(s, 7, y, key, "")
            s.put(13, y, name, WHITE, BLACK)
            s.put(27, y, desc, LGRAY, BLACK)
        y += 2 if key else 1
    s.rich(7, 17, [("Scores live with each door network. Play fair; the Sphinx watches.", DGRAY, BLACK)])
    s.center(19, "─" * 78, DGRAY)
    return s


def bbslink_menu():
    s = Screen(80, 21)
    title_bar(s, 0, "THE SPHINX BBS", "BBSLINK GAME SERVER")
    s.box(10, 3, 60, 12, CYAN, BLACK, True, "BBSLINK DOORS", YELLOW)
    rows = [("LORD", "Legend of the Red Dragon"), ("LORD2", "LORD II: New World"),
            ("TEOS", "Planets: The Exploration of Space"), ("OOII", "Operation: Overkill II"),
            ("TW", "Trade Wars 2002"), ("Q", "Back to Doors")]
    for i, (k, label) in enumerate(rows):
        hotkey_line(s, 14, 5 + i if i < 5 else 12, k, label, key_w=7)
    s.rich(12, 16, [("Hosted by bbslink.net. Your progress lives on their server.", DGRAY, BLACK)])
    s.center(19, "─" * 78, DGRAY)
    return s


def command_prompt():
    """Two-line prompt drawn under menus. %ET2 = command input view."""
    s = Screen(80, 2)
    s.put(0, 0, " " * 80, LGRAY, BLACK)
    s.rich(1, 1, [("The Sphinx", YELLOW, BLACK), (" » ", LBLUE, BLACK), ("Your command, traveler? ", LCYAN, BLACK)])
    out = s.render(trailing_newline=True, clear=False)
    # append the edit-text MCI right after the prompt text on line 2
    lines = out.split("\r\n")
    lines[1] = lines[1] + f"{ESC}0;1;37m%ET2"
    return "\r\n".join(lines)


def goodbye_screen():
    s = Screen(80, 12)
    title = big_word("SPHINX", [BROWN] * 7 + [BLACK])
    title.blit_to(s, (80 - title.w) // 2, 1)
    s.center(6, "The riddle rests until you return.", YELLOW)
    s.center(8, "Thanks for calling The Sphinx BBS.", LGRAY)
    s.center(9, "NO CARRIER", DGRAY)
    return s


def no_doors_screen():
    s = Screen(80, 12)
    title_bar(s, 0, "THE SPHINX BBS", "LOCAL DOORS")
    s.box(10, 3, 60, 5, CYAN, BLACK, True, "THE VAULT IS EMPTY", YELLOW)
    s.center(5, "No local doors are installed yet. Ask the SysOp!", LGRAY)
    s.rich(12, 9, [("[", LBLUE, BLACK), ("Q", YELLOW, BLACK), ("]", LBLUE, BLACK), (" Back to Doors", LGRAY, BLACK)])
    return s


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "..", "..", "enigma", "art", "sphinx")
    os.makedirs(out, exist_ok=True)
    save(connect_screen(), os.path.join(out, "CONNECT.ANS"))
    save(main_menu(), os.path.join(out, "MMENU.ANS"))
    save(doors_menu(), os.path.join(out, "DOORS.ANS"))
    save(bbslink_menu(), os.path.join(out, "BBSLINK.ANS"))
    save(goodbye_screen(), os.path.join(out, "GOODBYE.ANS"))
    save(no_doors_screen(), os.path.join(out, "NODOORS.ANS"))
    import make_login
    save(make_login.login_screen(), os.path.join(out, "LOGIN.ANS"), trailing_newline=False)
    prompt = command_prompt().encode("cp437") + EOF.encode("ascii")
    with open(os.path.join(out, "PROMPT.ANS"), "wb") as fh:
        fh.write(prompt)
    print(f"wrote {os.path.join(out, 'PROMPT.ANS')} ({len(prompt)} bytes)")


if __name__ == "__main__":
    main()
