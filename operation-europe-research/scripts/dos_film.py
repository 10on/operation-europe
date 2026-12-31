"""Film of a DOS program of the game in DOSBox-X without the debugger: pictures of the emulator window, only when the screen changed (hub #115).

  python scripts/dos_film.py --run open --experiment ID --name intro [--seconds 60] [--every 0.4] [--copy endgrp.npk=FILE]

Runs from its own copy of the working directory (private/film-<name>), which is removed at the end."""
import argparse
import hashlib
import json
import shutil
import subprocess
import time
from pathlib import Path

from battle_capture import PRIVATE, ROOT, window_image

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--run", required=True, help="DOS commands, separated by ;")
    ap.add_argument("--experiment", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--seconds", type=float, default=60)
    ap.add_argument("--every", type=float, default=0.4)
    ap.add_argument("--keys", help="AUTOTYPE arguments, e.g. '-w 8 -p 1 space enter'")
    ap.add_argument("--copy", nargs="*", default=[], metavar="NAME=FILE", help="changed files for the copy of the game")
    a = ap.parse_args()
    out = ROOT / "artifacts/experiments" / a.experiment / f"film-{a.name}"
    out.mkdir(parents=True)
    game, cfg = PRIVATE / f"film-{a.name}", PRIVATE / f"dosboxx-film-{a.name}.conf"
    shutil.copytree(PRIVATE / "game-dos-working", game)
    proc, shots = None, []
    try:
        for pair in a.copy:
            name, file = pair.split("=", 1)
            shutil.copyfile(file, game / name)
        text = (ROOT / "artifacts/experiments/TASK-008/dosboxx-task008.conf").read_text(encoding="utf-8")
        text = "\n".join(line for line in text.splitlines() if "mcp_server" not in line)
        commands = ([f"AUTOTYPE {a.keys}"] if a.keys else []) + a.run.split(";")
        text = text.replace("TASK-008", f"film {a.name}").replace("mount c game-dos-working", f"mount c {game.name}").replace("DEBUGBOX MAIN", "\n".join(commands))
        cfg.write_text(text + "\n", encoding="utf-8")
        si = subprocess.STARTUPINFO(); si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 4                                     # visible, not activated
        proc = subprocess.Popen([r"C:\DOSBox-X\dosbox-x.exe", "-conf", cfg.name, "-fastlaunch", "-nopromptfolder"], cwd=PRIVATE, startupinfo=si,
                                creationflags=subprocess.CREATE_NEW_CONSOLE)
        start, last = time.time(), None
        while time.time() - start < a.seconds and proc.poll() is None:
            t = time.time()
            try:
                im = window_image(proc.pid)
            except ValueError:                                 # no window yet
                time.sleep(a.every); continue
            digest = hashlib.sha256(im.tobytes()).hexdigest()
            if digest != last:
                file = f"{t - start:06.1f}.png"
                im.save(out / file)
                shots.append(dict(second=round(t - start, 1), file=file, size=im.size)); last = digest
            time.sleep(max(0, a.every - (time.time() - t)))
    finally:
        if proc and proc.poll() is None:
            proc.terminate(); proc.wait(10)
        cfg.unlink(missing_ok=True)
        shutil.rmtree(game)
    (out / "film.json").write_text(json.dumps(dict(run=a.run, keys=a.keys, copy=a.copy, shots=shots), indent=1))
    print(a.name, len(shots), "different screens")
