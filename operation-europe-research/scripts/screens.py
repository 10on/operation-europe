"""Intro, final slides, menu and interface pictures of the game (hub #115).

  python scripts/screens.py artifacts/experiments/<id>/png      PNG export; original artwork, not for git"""
import sys
from pathlib import Path

from graphics import load, mixed
from koei_pic import Picture, SectorFile, pixels
from palettes import palette

# msgrp.dat: offset, width, height; 4 planes mixed. 1f00 + 7800h / 2 = the end of the file
WINDOWS = {"calculator": (0x0000, 144, 96), "no-up": (0x1B00, 32, 16), "no-down": (0x1C00, 32, 16),
           "yes-up": (0x1D00, 32, 16), "yes-down": (0x1E00, 32, 16), "share": (0x1F00, 256, 120)}
MENU = {0: "menu-bar", 1: "map-frame", 7: "side-panel", 13: "date-france", 18: "date-gazala", 23: "date-kursk",
        28: "date-normandy", 33: "date-ardennes", 38: "date-berlin"}      # sector of mgamen.dat; dates: DS:0x4554[campaign]
# koeilogo.fnt: offset, width, height, 1 bit; "made-in-japan" is not read by any program
LOGO = {"koei": (0, 208, 112), "made-in-japan": (0xB60, 256, 104), "presents": (0x1860, 208, 24), "copyright": (0x1AD1, 320, 40)}
# mopengrp.dat, 1 bit: six masks of the explosion, then six of the tracer shells (open.exe DS:0x234, 0x2a6..0x2ca)
MASKS = [(4576 * i, 208, 176) for i in range(6)] + [(27456, 64, 40), (27776, 48, 16), (27872, 32, 16), (27936, 8, 8), (27944, 16, 8), (27960, 8, 8)]
PLANES = [(2048 * i, 256, 64) for i in range(8)]                          # mendgrp.dat, 1 bit: a flying plane
INTRO_PALETTES = 0x9FE4                                                   # file offset in open.exe, 48 bytes each
# picture of opengrp.npk -> palette; the ones in SEEN were found on the screen with it, the others follow the calls
SEEN = {3: 3, 4: 4, 5: 5, 6: 0x12, 8: 0x1E, 10: 4, 13: 0x21, 15: 0x21, 17: 0x25, 20: 0x26, 22: 0x2A, 24: 0x2F, 25: 0x2F, 27: 0x2F}
INTRO = {**{i: 2 for i in (0, 1, 2)}, 7: 0x12, 9: 3, 11: 0x1F, 12: 4, 14: 0x21, 16: 0x21, 18: 0x26, 19: 0x25, 21: 0x26, 23: 0x2A, 26: 0x2F, 28: 0x2F, 29: 0x2F, **SEEN}


def one_after_another(data):
    """[(offset, picture)] of opengrp.npk / endgrp.npk and the offset where the pictures end."""
    out, at = [], 0
    while at + 4 <= len(data):
        w, h = int.from_bytes(data[at:at + 2], "little"), int.from_bytes(data[at + 2:at + 4], "little")
        if not (1 <= w <= 640 and 1 <= h <= 1024):
            break
        pic = Picture.parse(data, at, True)
        out.append((at, pic))
        at += len(pic.build())
    return out, at


def intro_palette(n):
    b = load("open.exe")[INTRO_PALETTES + 48 * n:][:48]
    return [(b[3 * i + 1], b[3 * i + 2], b[3 * i]) for i in range(16)]


def everything():
    """name -> (rows, palette)."""
    exe = load("main.exe")
    day, mono = palette(exe, "map-day"), [(0, 0, 0)] + [(15, 15, 15)] * 15
    f, out = load("msgrp.dat"), {}
    for name, (at, w, h) in WINDOWS.items():
        out[f"msgrp-{name}"] = mixed(f[at:], w, h, 4), day
    for sector, pic in SectorFile.parse(load("mgamen.dat"), True).pictures:
        out[f"mgamen-{MENU[sector]}"] = pixels(pic), day
    for i, (_, pic) in enumerate(one_after_another(load("opengrp.npk"))[0]):
        out[f"opengrp-{i:02d}"] = pixels(pic), intro_palette(INTRO[i])
    for i, (at, pic) in enumerate(one_after_another(load("endgrp.npk"))[0]):
        out[f"endgrp-{i}"] = pixels(pic), palette(exe, "end-5096" if at >= 0x10C78 else "end-5066")
    for file, parts in (("koeilogo.fnt", LOGO), ("mopengrp.dat", dict(enumerate(MASKS))), ("mendgrp.dat", dict(enumerate(PLANES)))):
        f = load(file)
        for name, (at, w, h) in parts.items():
            out[f"{file[:-4]}-{name}"] = mixed(f[at:], w, h, 1), mono
    return out


if __name__ == "__main__":
    from picture_export import image
    target = Path(sys.argv[1])
    target.mkdir(parents=True, exist_ok=True)
    pictures = everything()
    for name, (rows, colours) in pictures.items():
        image(rows, colours).save(target / f"{name}.png")
    print(len(pictures), "pictures")
