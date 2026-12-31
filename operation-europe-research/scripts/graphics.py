"""Uncompressed and RLE graphics of the game (hub #113, #114): portraits, map tiles, silhouettes, battle map tiles.

Layouts, all with the left pixel in the high bit:
  mixed(b, w, h, planes)  - for every 8 pixels one byte of each plane in turn: face.dat, bigmap.dat, midmap.dat, msgrp.dat
  rows(b, w, h)           - every row: plane 0, 1, 2, 3 whole: hexfont.dat, hexfonts.dat, hexunit.dat
  silhouette(b, n)        - arms.sil: bytes 00 and FF are followed by a repeat count, 1 bit per pixel (1a04:0066)

  python scripts/graphics.py artifacts/experiments/<id>/png      PNG export; original artwork, not for git"""
import struct
import sys
from pathlib import Path

from palettes import DS_FILE, ROOT, palette, rgb

FACES, FACE_BYTES = 120, 1920          # 64 x 80, 3 planes (colours 0..7)
TILES = 96                             # map tiles per campaign
BIG = (8, 8, 32)                       # width, height, bytes: aerial map
MID = (24, 24, 288)                    # field map
SILHOUETTES = 130                      # by unit type; start = word DS:0x2FEA[type] * 4
HEX_TILES = 95                         # 40 x 26, 4 planes (520 bytes) + mask (130 bytes)


def mixed(b, w, h, planes):
    n = w // 8
    return [bytes(sum((b[(y * n + (x >> 3)) * planes + p] >> (7 - (x & 7)) & 1) << p for p in range(planes)) for x in range(w)) for y in range(h)]


def rows(b, w, h, planes=4):
    n = w // 8
    return [bytes(sum((b[(y * planes + p) * n + (x >> 3)] >> (7 - (x & 7)) & 1) << p for p in range(planes)) for x in range(w)) for y in range(h)]


def silhouette(b, size=1920):
    """(unpacked bytes, bytes read)."""
    out, i = bytearray(), 0
    while len(out) < size:
        v, count = b[i], 1
        i += 1
        if v in (0, 0xFF):
            count += b[i]
            i += 1
        out += bytes([v]) * count
    return bytes(out[:size]), i


def load(name):
    return (ROOT / "private/game-dos" / name).read_bytes()


def faces():
    f = load("face.dat")
    return [mixed(f[i * FACE_BYTES:], 64, 80, 3) for i in range(FACES)]


def map_tiles(campaign, big=False):
    w, h, size = BIG if big else MID
    f = load("bigmap.dat" if big else "midmap.dat")
    return [mixed(f[(campaign * TILES + i) * size:], w, h, 4) for i in range(TILES)]


def silhouettes():
    f, exe = load("arms.sil"), load("main.exe")
    return [mixed(silhouette(f[4 * at:])[0], 192, 80, 1) for at in struct.unpack_from(f"<{SILHOUETTES}H", exe, DS_FILE + 0x2FEA)]


def hex_tiles(name="hexfont.dat"):
    """(pixels, mask) of every battle map tile."""
    f = load(name)
    return [(rows(f[i * 650:], 40, 26), rows(f[i * 650 + 520:], 40, 26, 1)) for i in range(HEX_TILES)]


OTHER_SIDE = bytes((c & 12) | (c & 1) << 1 | (c >> 1) & 1 for c in range(256))    # 3864:0e5e: planes 0 and 1 change places


def unit_group(kind):
    """Group of four symbols (by direction) of a unit type, 3864:0cc0."""
    exe = load("main.exe")
    category, flags = exe[DS_FILE + 0x3332 + 13 * kind + 4], exe[DS_FILE + 0x3332 + 13 * kind + 12]
    if category == 3:
        return 3 if flags & 0x10 else 5 if flags & 4 else 4
    if category == 4:
        return 7 if flags & 8 else 6
    return (0, 1, 2, None, None, 8, 9, 10)[category]


def unit_symbols(side=1):
    """(pixels, mask) of the 52 symbols: group * 4 + direction."""
    f = load("hexunit.dat")
    out = [(rows(f[i * 650:], 40, 26), rows(f[i * 650 + 520:], 40, 26, 1)) for i in range(52)]
    return out if side else [([r.translate(OTHER_SIDE) for r in p], m) for p, m in out]


if __name__ == "__main__":
    from picture_export import image
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    exe = load("main.exe")
    day, mono = palette(exe, "map-day"), [(15, 15, 15), (0, 0, 0)] + [(0, 0, 0)] * 14
    sets = {"face": (faces(), day), "arms": (silhouettes(), mono), "hexfont": ([t for t, _ in hex_tiles()], day), "hexfonts": ([t for t, _ in hex_tiles("hexfonts.dat")], day)}
    sets |= {f"hexunit-side{n}": ([p for p, _ in unit_symbols(n)], palette(exe, "pictures")) for n in (0, 1)}
    for c in range(6):
        sets[f"bigmap{c + 1}"] = (map_tiles(c, True), day)
        sets[f"midmap{c + 1}"] = (map_tiles(c), day)
    for name, (pictures, colours) in sets.items():
        for i, p in enumerate(pictures):
            image(p, colours).save(out / f"{name}-{i:03d}.png")
        print(name, len(pictures))
