"""Checksums of whole games of scripts/turn_model.py for the tests of the port (hub #125): python scripts/port_trace.py > ../port/tests/turns.json
The model itself is checked against the code of the game by scripts/turn_cases.py. A checksum covers DS:0x42..0x2F8D and the random generator
after every hour (64 turns). No memory goes into the file."""
import json
import subprocess
import sys
import tempfile
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tests"), str(ROOT / "scripts")]
import turn_model as tm

EXE = (ROOT / "private/game-dos-working/main.exe").read_bytes()
HOURS = 48


def run(case):
    campaign, seed, difficulty = case
    m = bytearray(EXE[0x4D120:0x4D120 + 0x10000].ljust(0x10000, b"\0"))
    with tempfile.TemporaryDirectory() as d:
        file = Path(d) / "start.bin"
        subprocess.run(["node", "tools/dump-start.mjs", str(campaign), str(seed), str(file), str(difficulty)], cwd=ROOT.parent / "port", check=True)
        start = file.read_bytes()
    m[0x42:0x2F96] = start[0x42:0x2F96]
    m[0xC6F4:0xC6F8] = start[0xC6F4:0xC6F8]
    g, sums, battles = tm.Game(m, EXE[0x40640:0x40640 + 330]), [], 0
    for _ in range(HOURS):
        for _ in range(64):
            g.turn()
            battles += bool(g.w(tm.BATTLE))
        g.save()
        sums.append(zlib.crc32(bytes(g.m[0x42:0x2F8E]) + bytes(g.m[0xC6F4:0xC6F8])))
    return dict(campaign=campaign, seed=seed, difficulty=difficulty, battles=battles, hours=sums)


if __name__ == "__main__":
    with ProcessPoolExecutor(3) as pool:
        cases = list(pool.map(run, [(c, 40 + c, c % 5) for c in range(1, 7)]))
    print(json.dumps(cases))
