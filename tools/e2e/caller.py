#!/usr/bin/env python3
"""End-to-end caller: gate pass -> portal /ws -> ENiGMA -> (doors).

Renders the 80x25 screen with pyte, answers cursor-position queries like a
real terminal, and runs a script of (wait-for-regex, send) steps.

usage: caller.py URL COOKIE SCRIPT.json [--dump DIR]
SCRIPT: [["regex to wait for", "keys to send", timeout_s], ...] or
        {"auto": [["regex", "keys"], ...], "steps": [...]} where "auto"
        entries answer recurring pauses whenever they appear on screen.
        keys may use \\r, \\x1b etc. A step with regex "" just sends.
"""
import asyncio, json, os, re, sys, time
import pyte, websockets

IAC, DONT, DO, WONT, WILL, SB, SE = 255, 254, 253, 252, 251, 250, 240

class TolerantScreen(pyte.Screen):
    """pyte with forgiving CSI handling (BBSes send CTerm/SyncTERM extras)."""
    def __getattribute__(self, name):
        attr = super().__getattribute__(name)
        if callable(attr) and not name.startswith('_') and name not in ('display',):
            def safe(*a, **k):
                try:
                    return attr(*a, **k)
                except TypeError:
                    try:
                        return attr(*a[:1])
                    except Exception:
                        return None
            return safe
        return attr


class Telnet:
    def __init__(self): self.buf = b''
    def feed(self, data):
        out, replies, i = bytearray(), bytearray(), 0
        data = self.buf + data; self.buf = b''
        while i < len(data):
            b = data[i]
            if b != IAC: out.append(b); i += 1; continue
            if i + 1 >= len(data): self.buf = data[i:]; break
            cmd = data[i + 1]
            if cmd == IAC: out.append(IAC); i += 2; continue
            if cmd in (DO, DONT, WILL, WONT):
                if i + 2 >= len(data): self.buf = data[i:]; break
                opt = data[i + 2]
                if cmd == DO and opt == 24: replies += bytes([IAC, WILL, 24])        # TTYPE
                elif cmd == DO and opt == 31: replies += bytes([IAC, WILL, 31, IAC, SB, 31, 0, 80, 0, 25, IAC, SE])  # NAWS 80x25
                elif cmd == DO: replies += bytes([IAC, WONT, opt])
                elif cmd == WILL and opt in (1, 3, 0): replies += bytes([IAC, DO, opt])  # echo, SGA, binary
                i += 3; continue
            if cmd == SB:
                j = data.find(bytes([IAC, SE]), i)
                if j < 0: self.buf = data[i:]; break
                sub = data[i + 2:j]
                if sub[:2] == bytes([24, 1]):  # TTYPE SEND
                    replies += bytes([IAC, SB, 24, 0]) + b'ansi-bbs' + bytes([IAC, SE])
                i = j + 2; continue
            i += 2
        return bytes(out), bytes(replies)

async def main():
    url, cookie, script = sys.argv[1], sys.argv[2], json.load(open(sys.argv[3]))
    autos = []
    if isinstance(script, dict):
        autos, script = script.get('auto', []), script['steps']
    last_auto = {'screen': None}
    dump = sys.argv[sys.argv.index('--dump') + 1] if '--dump' in sys.argv else None
    screen = TolerantScreen(80, 25); stream = pyte.Stream(screen)
    tn = Telnet(); log = []
    ws_url = url.replace('http', 'ws', 1) + '/ws'
    async with websockets.connect(ws_url, subprotocols=['telnet'], origin=url,
                                  additional_headers={'Cookie': cookie}, max_size=None) as ws:
        t0 = time.time()
        async def pump(seconds):
            end = time.time() + seconds
            while time.time() < end:
                try: msg = await asyncio.wait_for(ws.recv(), timeout=max(0.05, end - time.time()))
                except asyncio.TimeoutError: return
                data, replies = tn.feed(msg if isinstance(msg, bytes) else msg.encode('latin1'))
                if replies: await ws.send(replies)
                # answer cursor position reports like a terminal does
                for _ in re.finditer(rb'\x1b\[6n', data):
                    pass
                stream.feed(data.decode('cp437'))
                if b'\x1b[6n' in data:
                    await ws.send(f'\x1b[{screen.cursor.y + 1};{screen.cursor.x + 1}R'.encode())
        def text(): return '\n'.join(screen.display)
        for n, step in enumerate(script):
            pat, keys, tmo = step[0], step[1], (step[2] if len(step) > 2 else 20)
            if pat:
                deadline = time.time() + tmo; ok = False
                while time.time() < deadline:
                    await pump(0.4)
                    if re.search(pat, text(), re.S | re.I): ok = True; break
                    snap = text()
                    for apat, akeys in autos:
                        if snap != last_auto['screen'] and re.search(apat, snap, re.S | re.I):
                            last_auto['screen'] = snap
                            log.append(f'{time.time()-t0:6.1f}s auto /{apat}/')
                            await ws.send(akeys.encode('latin1').decode('unicode_escape').encode('latin1'))
                            break
                log.append(f'{time.time()-t0:6.1f}s step {n}: wait /{pat}/ -> {"OK" if ok else "TIMEOUT"}')
                if dump: open(os.path.join(dump, f'screen-{n:02d}.txt'), 'w').write(text())
                if not ok:
                    print('\n'.join(log)); print('---- screen ----'); print(text()); sys.exit(1)
            if keys:
                await ws.send(keys.encode('latin1').decode('unicode_escape').encode('latin1'))
                await pump(0.3)
        await pump(1.0)
        print('\n'.join(log)); print('---- final screen ----'); print(text())

asyncio.run(main())
