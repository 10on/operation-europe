"""Palettes of main.exe (hub #112): 16 colours of the VGA registers, 4 bits per channel, stored as blue, red, green (1000:23d5).

  python scripts/palettes.py [out.json]"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DS_FILE = 0x4D120
# name: ((offset in DS, first colour, colours), ...), loader
PALETTES = {
    "map-morning": ((0x522E, 0, 8), (0x5246, 8, 8)), "map-day": ((0x522E, 0, 8), (0x525E, 8, 8)),
    "map-evening": ((0x522E, 0, 8), (0x5276, 8, 8)), "map-night": ((0x522E, 0, 8), (0x528E, 8, 8)),
    "pictures": ((0x52A6, 0, 16),), "screen-52d6": ((0x52D6, 0, 16),), "end-5066": ((0x5066, 0, 16),), "end-5096": ((0x5096, 0, 16),)}


def palette(exe, name):
    """16 triples red, green, blue as 0..15; the VGA register gets the number times 4."""
    out = [None] * 16
    for at, first, count in PALETTES[name]:
        for i in range(count):
            b, r, g = exe[DS_FILE + at + 3 * i:][:3]
            out[first + i] = (r, g, b)
    return out


def rgb(colours):
    """8-bit colours as the VGA shows them: 6 bits = number * 4, widened."""
    return [tuple((c * 4) * 255 // 63 for c in three) for three in colours]


if __name__ == "__main__":
    exe = (ROOT / "private/game-dos/main.exe").read_bytes()
    table = {n: palette(exe, n) for n in PALETTES}
    text = json.dumps(table, indent=1)
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(text + "\n")
    for n, p in table.items():
        print(n, " ".join("%X%X%X" % c for c in p))
