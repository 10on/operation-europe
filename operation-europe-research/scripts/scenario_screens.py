"""Screens of the new game for every campaign (hub #81): starts the working copy in DOSBox-X, chooses New Game and the campaign, saves every new still picture.

  python scripts/scenario_screens.py SCREENS-81-20261226 [campaign 0..5 ...] [--map] [--hour=H]

--map loads the saved start of the campaign instead (BATTLE-90-20261226/SAVEDATA.<name>) and shows the map.
"""
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from battle_capture import EXE_SHA, PRIVATE, ROOT, window_image
from savedata_record import Savedata  # noqa: E402
import hashlib

NAMES = ("france", "gazala", "kursk", "normandy", "ardennes", "berlin")


def run(out, number, saved=False, seconds=60, hour=None):
    name = NAMES[number] + ("-map" if saved else "") + (f"-{hour:02d}h" if hour is not None else "")
    game = PRIVATE / f"screens-{name}"
    shutil.copytree(PRIVATE / "game-dos-working", game, dirs_exist_ok=True)
    assert hashlib.sha256((game / "main.exe").read_bytes()).hexdigest() == EXE_SHA
    if saved:
        shutil.copyfile(ROOT / "artifacts/experiments/BATTLE-90-20261226" / f"SAVEDATA.{NAMES[number]}", game / "SAVEDATA")
        if hour is not None:
            save = Savedata.parse((game / "SAVEDATA").read_bytes())
            (game / "SAVEDATA").write_bytes(save.with_bytes(0, {0x47: hour}).build())
    cfg = PRIVATE / f"dosboxx-screens-{name}.conf"
    text = (ROOT / "artifacts/experiments/TASK-008/dosboxx-task008.conf").read_text(encoding="utf-8")
    text = text.replace("mount c game-dos-working", f"mount c {game.name}")
    keys = " ".join(["space", "enter"] + ["down"] * number + ["enter"] * 4)
    if saved:
        keys = "space down enter enter enter enter 1 enter enter enter"
    text = "\n".join(line for line in text.split("\n") if "58991" not in line).replace("DEBUGBOX MAIN", f"AUTOTYPE -w 9 -p 2.5 {keys}\nMAIN")
    cfg.write_text(text, encoding="utf-8")
    si = subprocess.STARTUPINFO(); si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 4                                         # visible, not activated
    proc = subprocess.Popen([r"C:\DOSBox-X\dosbox-x.exe", "-conf", cfg.name, "-fastlaunch", "-nopromptfolder"], cwd=PRIVATE, startupinfo=si)
    last, kept, began = None, [], time.monotonic()
    try:
        while time.monotonic() - began < seconds:
            time.sleep(0.8)
            try:
                im = window_image(proc.pid).convert("RGB")
            except ValueError:                                 # no window yet
                continue
            a = np.asarray(im.resize((160, 110))).astype(int)
            still = last is not None and last.shape == a.shape and abs(a - last).mean() < 0.5
            if still and a.mean() > 5 and all(abs(a - k).mean() > 1.5 for k in kept):
                kept.append(a)
                im.save(out / f"{name}-{len(kept):02d}.png")
            last = a
    finally:
        proc.terminate(); proc.wait(timeout=10)
        shutil.rmtree(game); cfg.unlink()
    print(name, len(kept), flush=True)


if __name__ == "__main__":
    folder = ROOT / "artifacts/experiments" / sys.argv[1]
    folder.mkdir(parents=True, exist_ok=True)
    rest = sys.argv[2:]
    hours = [int(a[7:]) for a in rest if a.startswith("--hour=")]
    for n in [int(a) for a in rest if not a.startswith("--")] or range(6):
        for h in hours or [None]:
            run(folder, n, "--map" in rest, hour=h)
