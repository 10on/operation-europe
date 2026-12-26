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
import importlib.util
import json
import os
import shutil
import socket
import subprocess
import threading
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / "private"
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
        timer = threading.Timer(a.seconds + 120, proc.terminate); timer.daemon = True; timer.start()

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

        def run_any(points):
            """Run until one of the breakpoints (set before) is reached; points: name -> (segment, offset)."""
            call("EXEC RUN")
            end = time.monotonic() + a.seconds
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
                call(f"EXEC SM {ds:04X}:{STATE:04X} " + " ".join(f"{b:02X}" for b in int(a.state, 16).to_bytes(4, "little")))
            for p in a.poke:
                off, data = p.split("=")
                call(f"EXEC SM {ds:04X}:{int(off, 16):04X} " + " ".join(f"{b:02X}" for b in bytes.fromhex(data)))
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
        if a.tactical:
            return tactical()
        run_to(base + SEG, OFF, "battle entry")
        r = regs()
        if r["DS"] != ds:
            raise RuntimeError(f"unexpected DS {r}")
        result["state_before"] = dump(ds, STATE, 4)[::-1].hex()
        if a.state:
            call(f"EXEC SM {ds:04X}:{STATE:04X} " + " ".join(f"{b:02X}" for b in int(a.state, 16).to_bytes(4, "little")))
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
        print(json.dumps({k: len(v) if k == "shots" else v for k, v in result.items()}))


if __name__ == "__main__":
    main()
