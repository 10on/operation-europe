"""Random number generator of main.exe (hub #89): reimplementation and the list of call sites.

Usage (from operation-europe-research/):
  python scripts/game_rng.py --out artifacts/experiments/RNG-89-20261225/rng_calls.json

Code (image offset = file offset - 0x6000; Ghidra segment = image segment + 0x1000):
  19f6:00a2  rand():      state = state * 0x41C64E6D + 0x3039 (mod 2^32); returns (state >> 16) & 0x7FFF
  19f6:00ca  srand(AX):   state = AX (high word cleared)
  19f6:00d4  random(AX):  AX == 0 -> 0 without a draw, else rand() % AX
State: dword at DS:0xC6F4 (outside the file image, zero before the first srand).
"""
import argparse
import hashlib
import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MULT, INC = 0x41C64E6D, 0x3039
STATE_DS = 0xC6F4
RAND, SRAND, RANDOM = 0xA002, 0xA02A, 0xA034   # image offsets


class GameRng:
    def __init__(self, state=0):
        self.state = state & 0xFFFFFFFF

    def srand(self, seed):
        self.state = seed & 0xFFFF

    def rand(self):
        self.state = (self.state * MULT + INC) & 0xFFFFFFFF
        return self.state >> 16 & 0x7FFF

    def random(self, n):
        n &= 0xFFFF
        return self.rand() % n if n else 0


def steps_between(a, b, limit=1_000_000):
    """Number of draws that turn state a into state b, or None if more than limit."""
    for n in range(limit + 1):
        if a == b:
            return n
        a = (a * MULT + INC) & 0xFFFFFFFF
    return None


def call_sites(exe: bytes):
    """Far calls (opcode 9A with a relocated segment) to the three functions."""
    nrel, hdr, table = (struct.unpack_from("<H", exe, o)[0] for o in (6, 8, 24))
    hdr *= 16
    img = exe[hdr:]
    names = {RAND: "rand", SRAND: "srand", RANDOM: "random"}
    out = []
    for k in range(nrel):
        off, seg = struct.unpack_from("<HH", exe, table + 4 * k)
        at = seg * 16 + off - 3
        if at < 0 or img[at] != 0x9A:
            continue
        t_off, t_seg = struct.unpack_from("<HH", img, at + 1)
        name = names.get(t_seg * 16 + t_off)
        if name:
            out.append({"callee": name, "file_offset": at + hdr, "ghidra": f"{seg + 0x1000:04x}:{off - 3:04x}",
                        "limit": immediate_limit(img, at) if name == "random" else None})
    return sorted(out, key=lambda c: c["file_offset"])


def immediate_limit(img, at):
    """N of `mov ax, N` right before the call; None when AX is computed."""
    return struct.unpack_from("<H", img, at - 2)[0] if img[at - 3] == 0xB8 else None


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--exe", type=Path, default=ROOT / "private/game-dos-working/main.exe")
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args(argv)
    exe = a.exe.read_bytes()
    calls = call_sites(exe)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps({"main_exe_sha256": hashlib.sha256(exe).hexdigest(), "calls": calls}, indent=1), encoding="utf-8")
    print({n: sum(c["callee"] == n for c in calls) for n in ("rand", "srand", "random")})


if __name__ == "__main__":
    main()
