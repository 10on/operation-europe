"""Capture an automatic battle in DOSBox-X: stop at the entry of 3fe9:1420, set the generator state, dump memory,
stop at the return address, dump DGROUP again (hub #89, #87).

  python -I scripts/battle_capture.py --save SAVEDATA_FILE --experiment ID --name run1 --state 12345678 [--port 58994]

- SAVE: prepared SAVEDATA (slot 0) where a battle starts within one passed hour. The game runs from its own copy of the
  working directory (private/battle-<name>), so private/game-dos-working is not touched.
- Output in artifacts/experiments/<ID>/: <name>-entry.bin (linear 0..0x9FFFF at the entry, after the state is written),
  <name>-exit.bin (DGROUP, 64 KB), <name>.json (registers, states). The EXE runs only inside DOSBox-X.
- --tactical: the same battle on the tactical map, both sides led by the computer (DS:0x2FA0 = 1, 0x2FA8 = 0 0 set after
  the preparation 43ad:0766). Every shot is stopped before and after 3db6:0548; <name>-shots.zip holds DGROUP before each
  shot, <name>.json the results. Check: scripts/battle_replay.py --tactical.
"""
import argparse
import hashlib
import importlib
import importlib.util
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / "private"
sys.path.insert(0, str(ROOT / "scripts"))
EXE_SHA = "0b33be2fd37b965e5b92d1881f34226c1608eff6d0358787a7cb5049f218e9df"
spec = importlib.util.spec_from_file_location("native_probe", ROOT / "artifacts/experiments/TASK-008/probe_debugger.py")
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)
KEYS = "space down enter enter enter enter 1 enter enter enter esc"    # menu, load slot 0, pass 1 hour, no command
STATE = 0xC6F4
SEG, OFF = 0x3FE9 - 0x1000, 0x1420
REGS = "CS IP DS SS ES SP BP AX BX CX DX SI DI".split()


def window_image(pid):
    """Picture of the emulator window only (PrintWindow, works when covered)."""
    import ctypes
    from ctypes import wintypes as w
    from PIL import Image
    u, g = ctypes.windll.user32, ctypes.windll.gdi32
    u.SetProcessDPIAware()                                     # else a scaled desktop gives a cropped picture
    for f, res, args in ((u.GetWindowDC, w.HDC, [w.HWND]), (g.CreateCompatibleDC, w.HDC, [w.HDC]), (g.SelectObject, w.HGDIOBJ, [w.HDC, w.HGDIOBJ]),
                         (g.CreateCompatibleBitmap, w.HBITMAP, [w.HDC, ctypes.c_int, ctypes.c_int]), (g.DeleteObject, w.BOOL, [w.HGDIOBJ]),
                         (g.GetBitmapBits, w.LONG, [w.HBITMAP, w.LONG, ctypes.c_void_p]), (g.DeleteDC, w.BOOL, [w.HDC]),
                         (u.PrintWindow, w.BOOL, [w.HWND, w.HDC, w.UINT]), (u.ReleaseDC, ctypes.c_int, [w.HWND, w.HDC])):
        f.restype, f.argtypes = res, args
    found = []

    @ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def each(h, _):
        p, r = w.DWORD(), w.RECT()
        u.GetWindowThreadProcessId(w.HWND(h), ctypes.byref(p)); u.GetWindowRect(w.HWND(h), ctypes.byref(r))
        title = ctypes.create_unicode_buffer(200); u.GetWindowTextW(w.HWND(h), title, 200)
        if p.value == pid and u.IsWindowVisible(w.HWND(h)) and "Debugger" not in title.value:
            found.append(((r.right - r.left) * (r.bottom - r.top), h, r.right - r.left, r.bottom - r.top))
        return True
    u.EnumWindows(each, 0)
    _, h, cx, cy = max(found)
    dc = u.GetWindowDC(h); mem = g.CreateCompatibleDC(dc); bmp = g.CreateCompatibleBitmap(dc, cx, cy)
    old = g.SelectObject(mem, bmp); u.PrintWindow(h, mem, 2)
    buf = ctypes.create_string_buffer(cx * cy * 4); g.GetBitmapBits(bmp, len(buf), buf)
    g.SelectObject(mem, old); g.DeleteObject(bmp); g.DeleteDC(mem); u.ReleaseDC(h, dc)
    return Image.frombuffer("RGB", (cx, cy), buf, "raw", "BGRX", 0, 1)


def plan(rnd, g):
    """Random allotment for the open Organize screen: moves (slot, index of the kind, number); [] = nothing chosen (cancel)."""
    w = lambda x: int.from_bytes(g[x:x + 2], "little")
    n1, slots, kinds = g[0xCA88], g[0x983C] - 1, g[0x97BE] - 1
    garrison = w(0xCBBE) != 0
    top = [w(0x3130 + 2 * g[0x3336 + 13 * g[0xCAE0 + k]]) for k in range(kinds)]
    for _ in range(5000):
        free, moves = (list(range(n1)), list(range(n1, slots))), []
        try:
            for k in range(kinds):
                n = w(0xCA8A + 2 * k)
                mine = rnd.choice((0, n, rnd.randrange(n + 1)))
                for part, limit, left in ((0, top[k], mine), (1, top[k] * (3 if garrison else 1), n - mine)):
                    while left:
                        c = min(left, limit)
                        moves.append((free[part].pop(rnd.randrange(len(free[part]))), k, c)); left -= c
        except ValueError:                                     # no free slot
            continue
        if any(s < n1 for s, *_ in moves) and (garrison or any(s >= n1 for s, *_ in moves)):
            return moves
    return []


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--save", type=Path, required=True)
    ap.add_argument("--experiment", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--state", help="generator state, hex; omit to keep the game's own")
    ap.add_argument("--command", nargs=2, type=int, help="DS:0x2FA8/0x2FAA: 1 if the Army Commander leads side 0 / side 1; "
                    "the game draws it before the battle (43ad:0434)")
    ap.add_argument("--tactical", action="store_true", help="tactical map, computer against computer, stop at every shot")
    ap.add_argument("--shots", type=int, help="with --tactical: stop after this many shots")
    ap.add_argument("--poke", nargs="*", default=[], metavar="OFF=HEX", help="with --tactical: DGROUP bytes set before the map is "
                    "prepared, e.g. 47=0C (hour) 48=03 (weather) 4B=02 (difficulty)")
    ap.add_argument("--series", help="FUNCTION:CAMPAIGN of battle_cases.py: many battles in one session, <name>-series.zip")
    ap.add_argument("--watch", nargs="*", metavar="NAME=SEG:OFF[:LIMIT]", help="computer against computer from the save: DGROUP before "
                    "and after every call of these functions (Ghidra addresses), <name>-watch.zip")
    ap.add_argument("--organize", type=int, help="with --watch and no hooks: this many reorganizations; the menu Organize (30b3:1f4e) is "
                    "entered instead of the computer's turn, its menus and questions are answered at random by the debugger")
    ap.add_argument("--invoke", help="MODULE:FUNCTION:CAMPAIGN: functions of the game called on prepared states between two turns "
                    "(1977:04b0); <name>-invoke.zip holds DGROUP before and after, <name>-<case>.png the final screens")
    ap.add_argument("--thin", type=int, help="with --watch: ammo, fuel and food of every division divided by this number at the start")
    ap.add_argument("--port", type=int, default=58994)
    ap.add_argument("--keys", default=KEYS)
    ap.add_argument("--wait", type=int, default=10)
    ap.add_argument("--pause", type=int, default=4)
    ap.add_argument("--seconds", type=int, default=200)
    ap.add_argument("--frames", action="store_true", help="save a picture of the emulator window every --pause seconds")
    a = ap.parse_args()
    out = ROOT / "artifacts/experiments" / a.experiment
    out.mkdir(parents=True, exist_ok=True)
    game = PRIVATE / f"battle-{a.name}"
    shutil.copytree(PRIVATE / "game-dos-working", game)        # fails if it exists: nothing is overwritten
    shutil.copyfile(a.save, game / "SAVEDATA")
    if hashlib.sha256((game / "main.exe").read_bytes()).hexdigest() != EXE_SHA:
        raise SystemExit("main.exe differs from the expected version")
    cfg = PRIVATE / f"dosboxx-battle-{a.name}.conf"
    text = (ROOT / "artifacts/experiments/TASK-008/dosboxx-task008.conf").read_text(encoding="utf-8")
    text = text.replace("TASK-008", a.name).replace("58991", str(a.port)).replace("mount c game-dos-working", f"mount c {game.name}")
    cfg.write_text(text.replace("DEBUGBOX MAIN", f"AUTOTYPE -w {a.wait} -p {a.pause} {a.keys}\nDEBUGBOX MAIN"), encoding="utf-8")
    result = dict(name=a.name, keys=a.keys, save_sha256=hashlib.sha256(a.save.read_bytes()).hexdigest(), main_exe_sha256=EXE_SHA)
    proc, state, count = None, {}, 0
    server = socket.socket()
    try:
        server.bind(("127.0.0.1", a.port)); server.listen(1); server.settimeout(30)
        si = subprocess.STARTUPINFO(); si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 4                                     # visible, not activated: a minimized window breaks AUTOTYPE
        proc = subprocess.Popen([r"C:\DOSBox-X\dosbox-x.exe", "-conf", cfg.name, "-fastlaunch", "-nopromptfolder"], cwd=PRIVATE,
                                startupinfo=si, creationflags=subprocess.CREATE_NEW_CONSOLE)
        timer = threading.Timer(a.seconds + (900 if a.tactical and a.series else 120), proc.terminate); timer.daemon = True; timer.start()

        def connect():
            conn, peer = server.accept()
            if peer[0] != "127.0.0.1":
                raise RuntimeError("non-loopback peer")
            state["conn"], state["ctl"] = conn, native.Control(conn)

        def call(cmd):
            r = state["ctl"].call(cmd, timeout=10)
            if r["status"] != "OK":
                raise RuntimeError(f"debugger rejected {cmd}: {r}")
            return r["lines"]

        def regs(names=REGS):
            v = []
            for i in range(0, len(names), 6):
                v += call("EXEC EV " + " ".join(names[i:i + 6]))[-1].split()
            return dict(zip(names, (int(x, 16) for x in v)))

        def dump(seg, off, size):
            nonlocal count
            count += 1
            f = PRIVATE / f"BC{a.port % 100:02d}{count:04d}.bin"
            call(f"EXEC MEMDUMPBIN {seg:04X}:{off:04X} {size:04X} {f.name}")
            raw = f.read_bytes(); f.unlink()
            if len(raw) != size:
                raise RuntimeError(f"short dump {len(raw)} of {size}")
            return raw

        def run_to(seg, off, what):
            call(f"EXEC BP {seg:04X}:{off:04X}")
            call("EXEC RUN")
            end = time.monotonic() + a.seconds
            while time.monotonic() < end:
                time.sleep(1)
                r = regs(["CS", "IP"])
                if (r["CS"], r["IP"]) == (seg, off):
                    return
            raise TimeoutError(f"{what} not reached; last {r['CS'] - base + 0x1000:04x}:{r['IP']:04x}")

        def run_any(points, wait=None):
            """Run until one of the breakpoints (set before) is reached; points: name -> (segment, offset)."""
            call("EXEC RUN")
            end = time.monotonic() + (wait or a.seconds)
            while time.monotonic() < end:
                time.sleep(0.03)
                r = regs(["CS", "IP", "AX", "BX"])
                for name, at in points.items():
                    if (r["CS"], r["IP"]) == at:
                        return name, r
            raise TimeoutError(f"no breakpoint; last {r['CS'] - base + 0x1000:04x}:{r['IP']:04x}")

        def tactical():
            run_to(base + 0x977, 0x41F, "battle preparation")
            call(f"EXEC SM {ds:04X}:2FA0 01 00"); call(f"EXEC SM {ds:04X}:2FA8 00 00 00 00")
            if a.state:
                call(f"EXEC SM {ds:04X}:{STATE:04X} " + " ".join(f"{b:03X}" for b in int(a.state, 16).to_bytes(4, "little")))
            for p in a.poke:
                off, data = p.split("=")
                call(f"EXEC SM {ds:04X}:{int(off, 16):04X} " + " ".join(f"{b:03X}" for b in bytes.fromhex(data)))
            result["poke"] = a.poke
            points = dict(start=(base + 0x2673, 0x15E4), shot=(base + 0x2DB6, 0xD12), done=(base + 0x2DB6, 0xD16), end=(base + 0x977, 0x433))
            for seg, off in points.values():
                call(f"EXEC BP {seg:04X}:{off:04X}")
            grab = lambda: dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000)
            shots = result["shots"] = []
            result["load_base"] = base
            with zipfile.ZipFile(out / f"{a.name}-shots.zip", "w", zipfile.ZIP_DEFLATED) as z:
                while True:
                    name, r = run_any(points)
                    if name == "shot":
                        z.writestr(f"{len(shots):04d}", grab())
                        shots.append(dict(target=r["AX"], attacker=r["BX"]))
                    elif name == "done":
                        shots[-1].update(losses=r["AX"], state=dump(ds, STATE, 4)[::-1].hex())
                        if a.shots and len(shots) >= a.shots:
                            result["stopped_after"] = a.shots
                            return
                    else:
                        z.writestr(name, grab())
                        if name == "end":
                            result["finished"] = True
                            return

        def series():
            """Every case: DGROUP restored and changed by memory writes, then the game's own code runs from 1977:041a (preparation)
            and 1977:042e (automatic battle); DGROUP is saved before the battle and after it."""
            import battle_cases
            name, campaign = a.series.split(":")
            code = base + 0x977                                # bytes for SM have three digits: AC and other names of flags are not read as numbers
            grab = lambda: dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000)

            def write(now, want):
                i = 0
                while i < len(want):
                    if now[i] != want[i]:
                        call(f"EXEC SM {ds:04X}:{i:04X} " + " ".join(f"{b:03X}" for b in want[i:i + 16]))
                        i += 16
                    else:
                        i += 1
            run_to(code, 0x40E, "strategy loop")
            now = snapshot = grab()
            call(f"EXEC BPDEL *")
            points = dict(entry=(code, 0x42E), tactical=(code, 0x426), end=(code, 0x433))
            for seg, off in points.values():
                call(f"EXEC BP {seg:04X}:{off:04X}")
            result["load_base"], done = base, result.setdefault("cases", {})
            sp = regs()["SP"]
            with zipfile.ZipFile(out / f"{a.name}-series.zip", "w", zipfile.ZIP_DEFLATED) as z:
                for case, (image, after) in getattr(battle_cases, name)(snapshot, int(campaign)).items():
                    write(now[:sp - 0x800], image[:sp - 0x800])
                    call("EXEC SR IP 41A")
                    where, _ = run_any(points)
                    if where != "entry":
                        raise RuntimeError(f"{case}: stopped at {where}")
                    for off, data in after.items():
                        call(f"EXEC SM {ds:04X}:{off:04X} " + " ".join(f"{b:03X}" for b in data))
                    z.writestr(f"{case}/entry", grab())
                    began = time.monotonic()
                    if run_any(points)[0] != "end":
                        raise RuntimeError(f"{case}: battle did not return")
                    now = grab()
                    z.writestr(f"{case}/exit", now)
                    done[case] = round(time.monotonic() - began, 1)
            result["finished"] = True

        def tactical_series():
            """The same on the tactical map, the computer leads both sides: DGROUP before the deployment (3af1:0fa0), at the orders of every
            round (3c49:15de) and after the battle; of every shot (3db6:0d12) the regiments and the state of the generator."""
            import battle_cases
            name, campaign = a.series.split(":")
            code = base + 0x977
            grab = lambda: dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000)
            poke = lambda off, data: call(f"EXEC SM {ds:04X}:{off:04X} " + " ".join(f"{b:03X}" for b in data))
            run_to(code, 0x40E, "strategy loop")
            now = snapshot = grab()
            call("EXEC BPDEL *")
            points = dict(ready=(code, 0x41F), deploy=(base + 0x2AF1, 0xFA0), orders=(base + 0x2C49, 0x15DE), shot=(base + 0x2DB6, 0xD12), end=(code, 0x433))
            for seg, off in points.values():
                call(f"EXEC BP {seg:04X}:{off:04X}")
            result["load_base"], done = base, result.setdefault("cases", {})
            sp = regs()["SP"]
            with zipfile.ZipFile(out / f"{a.name}-series.zip", "w", zipfile.ZIP_DEFLATED) as z:
                for case, (image, after) in getattr(battle_cases, name)(snapshot, int(campaign)).items():
                    want = image[:sp - 0x800]
                    for i in range(0, len(want), 16):
                        if now[i:i + 16] != want[i:i + 16]:
                            poke(i, want[i:i + 16])
                    call("EXEC SR IP 41A")
                    if run_any(points)[0] != "ready":
                        raise RuntimeError(f"{case}: no preparation")
                    for off, data in {**after, 0x4A: bytes(1), 0x5A: bytes(8), 0x2FA0: b"\1\0", 0x2FA8: bytes(4)}.items():
                        poke(off, data)
                    began, shots, rounds = time.monotonic(), [], 0
                    while True:
                        try:
                            where, r = run_any(points, 25)
                        except TimeoutError:                   # where the game waits: far return addresses on its stack
                            r = regs()
                            st = dump(r["SS"], r["SP"], 0x200)
                            word = lambda k: int.from_bytes(st[k:k + 2], "little")
                            result.update(case=case, shots=shots, registers=r, stack=[f"{word(k + 2) - base + 0x1000:04x}:{word(k):04x}" for k in range(0, 0x1FC, 2)
                                                                                     if base <= word(k + 2) < base + 0x4000])
                            z.writestr("stuck", grab())
                            raise
                        print(round(time.monotonic() - began, 1), case, where, len(shots), rounds, file=sys.stderr, flush=True)
                        if where == "shot":
                            shots.append((r["BX"], r["AX"], dump(ds, STATE, 4)[::-1].hex()))
                        elif where == "deploy":
                            z.writestr(f"{case}/deploy", grab())
                        elif where == "orders":
                            if dump(ds, 0x3DA0, 2) == bytes(2):
                                z.writestr(f"{case}/orders{rounds}", grab())
                                rounds += 1
                        else:
                            break
                    now = grab()
                    z.writestr(f"{case}/exit", now)
                    done[case] = dict(seconds=round(time.monotonic() - began, 1), rounds=rounds, shots=shots)
            result["finished"] = True

        def watch():
            """The game plays itself; every call of the watched functions is saved as NNNN-name/entry, /exit and its registers."""
            run_to(base + 0x977, 0x40E, "strategy loop")
            call("EXEC BPDEL *")
            for off in (0x5A, 0x5C, 0x5E, 0x60):               # both sides: no messages, led by the computer
                call(f"EXEC SM {ds:04X}:{off:04X} 00 00")
            for p in a.poke:
                off, data = p.split("=")
                call(f"EXEC SM {ds:04X}:{int(off, 16):04X} " + " ".join(f"{b:03X}" for b in bytes.fromhex(data)))
            if a.thin:
                for div in range(0x14FC, 0x14FC + 64 * 22, 22):
                    v = [int.from_bytes(dump(ds, div + 6 + i, 2), "little") // a.thin for i in (0, 2, 4)]
                    call(f"EXEC SM {ds:04X}:{div + 6:04X} " + " ".join(f"{b:03X}" for x in v for b in x.to_bytes(2, "little")))
            points, left = {}, {}
            for w in a.watch:
                name, at = w.split("=")
                seg, off, *limit = at.split(":")
                points[name] = (base + int(seg, 16) - 0x1000, int(off, 16))
                left[name] = int(limit[0]) if limit else 1 << 30
            result.update(load_base=base, poke=a.poke, thin=a.thin, watch=a.watch)
            log, began = result.setdefault("calls", []), time.monotonic()

            def arm(at):
                call("EXEC BPDEL *")
                for seg, off in at:
                    call(f"EXEC BP {seg:04X}:{off:04X}")
            def go(at, z):
                try:
                    return run_any(at, 45)
                except TimeoutError:                           # where the game waits: far return addresses on its stack
                    r = regs()
                    st = dump(r["SS"], r["SP"], 0x200)
                    z.writestr("stuck", dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000))
                    word = lambda k: int.from_bytes(st[k:k + 2], "little")
                    result.update(registers=r, stack=[f"{word(k + 2) - base + 0x1000:04x}:{word(k):04x}" for k in range(0, 0x1FC, 2)
                                                      if base <= word(k + 2) < base + 0x4000])
                    raise
            if a.organize:
                organize(arm, lambda: dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000), log)
                result["finished"] = True
                return
            with zipfile.ZipFile(out / f"{a.name}-watch.zip", "w", zipfile.ZIP_DEFLATED) as z:
                while points and time.monotonic() - began < a.seconds:
                    arm(points.values())
                    name, _ = go(points, z)
                    r = regs()
                    stack = dump(r["SS"], r["SP"], 4)
                    key = f"{len(log):04d}-{name}"
                    z.writestr(f"{key}/entry", dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000))
                    back = int.from_bytes(stack[2:], "little"), int.from_bytes(stack[:2], "little")
                    arm([back])
                    go(dict(back=back), z)
                    z.writestr(f"{key}/exit", dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000))
                    log.append(dict(name=name, AX=r["AX"], BX=r["BX"], DX=r["DX"], AX_out=regs(["AX"])["AX"]))
                    left[name] -= 1
                    if not left[name]:
                        del points[name]
            result["finished"] = True

        def invoke():
            module, name, campaign = a.invoke.split(":")
            cases = getattr(importlib.import_module(module), name)
            code = base + 0x977
            grab = lambda: dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000)
            run_to(code, 0x4B0, "between two turns")
            now = snapshot = grab()
            r = regs(); sp = r["SP"]
            call("EXEC BPDEL *")
            points = dict(back=(code, 0x4B4), turn=(code, 0x4B0), key=(base + 0xA8E, 0x4C))
            if module == "picture_cases":
                points["shown"] = (base, 0x2674)                       # the event picture is about to be taken off
            for seg, off in points.values():
                call(f"EXEC BP {seg:04X}:{off:04X}")
            result["load_base"], done = base, result.setdefault("cases", {})
            word = lambda v: f"{v & 255:03X} {v >> 8:03X}"
            def photo(case):                                          # waits in code put into the text buffer of the messages
                call(f"EXEC SM {ds:04X}:E226 0B9 040 000 0FB 0F4 0E2 0FD 090")     # mov cx, 64; sti; wait: hlt; loop wait; nop
                call(f"EXEC SR CS {ds:X}"); call("EXEC SR IP E226"); call("EXEC BPDEL *"); call(f"EXEC BP {ds:04X}:E22D")
                run_any(dict(waited=(ds, 0xE22D)), 20)
                window_image(proc.pid).save(out / f"{a.name}-{case}.png")

            with zipfile.ZipFile(out / f"{a.name}-invoke.zip", "w", zipfile.ZIP_DEFLATED) as z:
                for case, image, target, show in cases(bytes(snapshot), int(campaign) if campaign.isdigit() else campaign):
                    top = sp - 0x800
                    if show in ("picture", "after") and done:           # keep the heap of the game as it is
                        image = bytes(b if b != c else n for b, c, n in zip(image, snapshot, now))
                    for i in range(0, top, 16):
                        if now[i:i + 16] != image[i:i + 16] and i + 16 <= top:
                            call(f"EXEC SM {ds:04X}:{i:04X} " + " ".join(f"{b:03X}" for b in image[i:i + 16]))
                    for k in ("SS", "BP", "SI", "DI"):
                        call(f"EXEC SR {k} {r[k]:X}")
                    call(f"EXEC SR DS {ds:X}")
                    if target:
                        call(f"EXEC SM {r['SS']:04X}:{sp - 4:04X} {word(0x4B4)} {word(code)}")
                        stack = target[3] if len(target) > 3 else ()   # words the function takes from the stack and removes
                        if stack:
                            call(f"EXEC SM {r['SS']:04X}:{sp - 4 - 2 * len(stack):04X} {word(0x4B4)} {word(code)} " + " ".join(map(word, stack)))
                        call(f"EXEC SR SP {sp - 4 - 2 * len(stack):X}"); call(f"EXEC SR CS {base + target[0] - 0x1000:X}"); call(f"EXEC SR IP {target[1]:X}")
                        for k, v in (target[2] if len(target) > 2 else {}).items():
                            call(f"EXEC SR {k} {v:X}")
                    else:
                        call(f"EXEC SR SP {sp:X}"); call(f"EXEC SR CS {code:X}"); call("EXEC SR IP 438")
                    z.writestr(f"{case}/entry", grab())
                    while True:
                        where, q = run_any(points, 40)
                        if where == "shown":                           # let the window show it, then go on
                            keep = regs()
                            photo(case)
                            call("EXEC BPDEL *")
                            for k in ("AX", "BX", "CX", "DX", "SI", "DI", "BP", "SP", "DS", "ES", "CS", "IP"):
                                if k in keep:
                                    call(f"EXEC SR {k} {keep[k]:X}")
                            for n, (seg, off) in points.items():
                                if n != "shown":
                                    call(f"EXEC BP {seg:04X}:{off:04X}")
                            where, q = run_any({n: v for n, v in points.items() if n != "shown"}, 40)
                            call(f"EXEC BP {base:04X}:2674")
                        if where != "key":
                            break
                        call("EXEC SR AX 0"); call(f"EXEC SR CS {base + 0x20B3:X}"); call("EXEC SR IP 10CA")      # do not wait for a key
                    now = grab()
                    if show == "after":
                        photo(case)
                        call("EXEC BPDEL *")
                        for seg, off in points.values():
                            call(f"EXEC BP {seg:04X}:{off:04X}")
                    z.writestr(f"{case}/exit", now)
                    done[case] = dict(target=target and f"{target[0]:04x}:{target[1]:04x}", AX=q["AX"])
                    if target and len(target) > 2:
                        done[case]["registers"] = target[2]
                    if show is True and q["AX"]:                       # 1977:04bb -> 190d:06a8, the final picture
                        where, _ = run_any(dict(key=points["key"]), 40)
                        call("EXEC BPDEL *"); call("EXEC RUN"); time.sleep(0.6)
                        window_image(proc.pid).save(out / f"{a.name}-{case}.png")
                        done[case]["screen"] = True
                        poll = (r["CS"] - 0x977 + 0xA8E, 0x20C) if dump(ds, 0x4502, 1)[0] else (base, 0x4066)
                        call(f"EXEC BP {poll[0]:04X}:{poll[1]:04X}")        # the key loop of the final screen
                        for _ in range(200):
                            time.sleep(0.03)
                            q = regs(["CS", "IP"])
                            if (q["CS"], q["IP"]) == poll:
                                break
                        else:
                            raise TimeoutError("final screen: no key loop")
                        call("EXEC BPDEL *")
                        for seg, off in points.values():
                            call(f"EXEC BP {seg:04X}:{off:04X}")
                        now = grab()
            result["finished"] = True

        def organize(arm, grab, log):
            """30b3:1f4e of the game with random choices: DGROUP before 30b3:1b4e and after the choice of headquarters."""
            import random
            import supply_model as sm
            rnd = random.Random(a.name)
            at = lambda seg, off: (base + seg - 0x1000, off)
            points = dict(turn=at(0x2389, 0x9EC), menu=at(0x1A8E, 0xBC0), ask=at(0x2707, 0x75A), number=at(0x30B3, 0xDA),
                          share=at(0x30B3, 0x5B8), entry=at(0x30B3, 0x1B4E))
            arm(points.values())

            def jump(to, ax=None, pick=None):
                if pick is not None:
                    call(f"EXEC SM {ds:04X}:E2F4 {pick:02X}")
                if ax is not None:
                    call(f"EXEC SR AX {ax:X}")
                seg, off = at(0x30B3, to)
                call(f"EXEC SR CS {seg:04X}"); call(f"EXEC SR IP {off:04X}")
            OUT, OUT4, PICK_HQ = 0x10CA, 0x103, 0x10B8
            with zipfile.ZipFile(out / f"{a.name}-watch.zip", "w", zipfile.ZIP_DEFLATED) as z:
                moves, item, done, open_case, turns, tries = [], None, 0, None, 0, 0
                while True:
                    name, r = run_any(points, 60)
                    if name == "turn":
                        turns += 1; in_turn = 0
                        if turns > 40:
                            return
                        jump(0x1F4E)
                    elif name == "menu":
                        back = int.from_bytes(dump(regs()["SS"], regs()["SP"], 2), "little")
                        if r["BX"] == 0x5906:
                            pick = rnd.randrange(dump(ds, 0x5910, 1)[0] - 1)
                            open_case["hq"].append(pick)
                            jump(PICK_HQ, pick=pick)
                        elif back == 0x1FC3:                   # which unit
                            if open_case:
                                z.writestr(f"{done:04d}/exit", grab())
                                log.append(open_case); open_case = None; done += 1
                                if done == a.organize:
                                    return
                            g = grab(); n = g[0x5852] - 1; side = g[0x62]
                            units = [int.from_bytes(g[0xCFC6 + 2 * i:0xCFC8 + 2 * i], "little") for i in range(n)]
                            s = sm.Reorganization(bytearray(g))
                            tries += 1
                            if in_turn == 4 or tries > 12 * a.organize:
                                jump(OUT, 0); continue
                            in_turn += 1
                            pick = rnd.randrange(n)
                            case = dict(side=side, candidates=units, candidates_equal=units == s.candidates(side), div=units[pick])
                            jump(OUT, 1, pick)
                        elif r["BX"] == 0x5848:                # with which unit
                            g = grab(); n = g[0x5852] - 1
                            units = [int.from_bytes(g[0xCFC6 + 2 * i:0xCFC8 + 2 * i], "little") for i in range(n)]
                            case.update(partners=units, partners_equal=units == sm.Reorganization(bytearray(g)).partners(case["div"]))
                            jump(OUT, 1, rnd.randrange(n))
                        elif r["BX"] == 0x9832:                # slot
                            if moves is None:
                                moves = plan(rnd, grab())
                            if moves:
                                item = moves.pop()
                                jump(OUT, 1, item[0])
                            else:
                                jump(OUT, 0)
                        elif r["BX"] == 0x97B4:                # kind of arms
                            jump(OUT, 1, item[1])
                        else:
                            raise RuntimeError(f"unknown menu {r['BX']:04x} from {back:04x}")
                    elif name == "ask":
                        if 0x9A00 <= r["BX"] < 0x9B00:
                            jump(OUT, 1)
                        else:                                  # "Organize the force in <city>?"
                            jump(OUT, int(rnd.random() < 0.6))
                        moves = None if r["BX"] != 0x9A94 else moves
                    elif name == "number":
                        jump(OUT4, item[2])
                    elif name == "share":
                        jump(OUT, 1)
                    else:
                        open_case = dict(case, hq=[], first=r["AX"] & 255, second=regs(["DX"])["DX"] & 255, garrison=r["BX"] & 255)
                        z.writestr(f"{done:04d}/entry", grab())

        connect()
        for _ in range(8):                                     # the link is re-opened when DEBUGBOX MAIN starts
            time.sleep(3)
            try:
                entry = regs(); break
            except (TimeoutError, ConnectionError, OSError):
                state["conn"].close(); connect()
        if entry["IP"] != 0x409C:
            raise RuntimeError(f"not at the MZ entry: {entry}")
        base = entry["CS"]; ds = base + 0x4712
        if a.frames:
            began = time.monotonic()

            def frames():
                while proc.poll() is None and "registers" not in result and time.monotonic() - began < a.seconds:
                    try:
                        window_image(proc.pid).resize((480, 330)).save(out / f"{a.name}-frame-{int(time.monotonic() - began):03d}.png")
                    except Exception as e:
                        result["frames_error"] = str(e)
                    time.sleep(a.pause)
            threading.Thread(target=frames, daemon=True).start()
        if a.invoke:
            return invoke()
        if a.watch is not None:
            return watch()
        if a.series:
            return tactical_series() if a.tactical else series()
        if a.tactical:
            return tactical()
        run_to(base + SEG, OFF, "battle entry")
        r = regs()
        if r["DS"] != ds:
            raise RuntimeError(f"unexpected DS {r}")
        result["state_before"] = dump(ds, STATE, 4)[::-1].hex()
        if a.state:
            call(f"EXEC SM {ds:04X}:{STATE:04X} " + " ".join(f"{b:03X}" for b in int(a.state, 16).to_bytes(4, "little")))
        result["command_before"] = dump(ds, 0x2FA8, 4).hex()
        if a.command:
            call(f"EXEC SM {ds:04X}:2FA8 {a.command[0]:02X} 00 {a.command[1]:02X} 00")
        result["command_at_entry"] = dump(ds, 0x2FA8, 4).hex()
        result["state_at_entry"] = dump(ds, STATE, 4)[::-1].hex()
        mem = b"".join(dump(s, 0, 0x8000) for s in range(0, 0xA000, 0x800))
        (out / f"{a.name}-entry.bin").write_bytes(mem)
        ret = int.from_bytes(mem[r["SS"] * 16 + r["SP"]:][:2], "little"), int.from_bytes(mem[r["SS"] * 16 + r["SP"] + 2:][:2], "little")
        result.update(load_base=base, registers=r, return_to=dict(ip=ret[0], cs=ret[1]))
        run_to(ret[1], ret[0], "battle return")
        exit_mem = dump(ds, 0, 0x8000) + dump(ds, 0x8000, 0x8000)
        (out / f"{a.name}-exit.bin").write_bytes(exit_mem)
        result.update(state_at_exit=exit_mem[STATE:STATE + 4][::-1].hex(), exit_registers=regs(), finished=True)
    except Exception as e:
        result["error"] = f"{type(e).__name__}: {e}"
    finally:
        if proc:
            timer.cancel()
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill(); proc.wait(timeout=5)
        server.close()
        shutil.rmtree(game)                                    # our own copy, made above
        cfg.unlink(missing_ok=True)
        (out / f"{a.name}.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
        print(json.dumps({k: len(v) if k in ("shots", "calls") else v for k, v in result.items()}))


if __name__ == "__main__":
    main()
