"""The font of the game (hub #116): 96 glyphs 8x16, 1 bit per pixel, characters 0x20..0x7F, at DS:0x3EEC of main.exe;
small digits of the maps 6x6 at DS:0x3BB0 and 8x5, turned to the left, at DS:0x3BF2.

  python scripts/fonts.py OUT          sheet font.png (white on black) and font.json with the table
  python scripts/fonts.py --check PNG  the window of the emulator after `battle_capture.py --invoke picture_cases:font:0` against the glyphs

1480:0890 prints a glyph: x in bytes (8 pixels), y in pixels; 1480:0944 is the character output with the escape codes (docs/TEXTS.md)."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DGROUP, FONT, FIRST, COUNT, HEIGHT = 0x4D120, 0x3EEC, 0x20, 96, 16
BUFFER, X, Y = 0xE28A, 4, 80                        # sample printed by the game


def glyphs(exe=ROOT / "private/game-dos/main.exe"):
    """uint8[96, 16, 8], 1 = the pixel is drawn."""
    with open(exe, "rb") as f:
        f.seek(DGROUP + FONT)
        data = np.frombuffer(f.read(COUNT * HEIGHT), np.uint8)
    return np.unpackbits(data).reshape(COUNT, HEIGHT, 8)


SMALL, TURNED = (404, 100), (400, 150)              # where picture_cases.font prints the digits, pixels
DIGITS, TURNED_DIGITS = 0x3BB0, 0x3BF2


def digits(turned=False, exe=ROOT / "private/game-dos/main.exe"):
    """uint8[10, rows, 8]: digits 6x6 (DS:0x3BB0), or the 8x5 ones turned to the left (DS:0x3BF2). A filled box to erase follows each set."""
    at, h = (TURNED_DIGITS, 5) if turned else (DIGITS, 6)
    with open(exe, "rb") as f:
        f.seek(DGROUP + at)
        return np.unpackbits(np.frombuffer(f.read(10 * h), np.uint8)).reshape(10, h, 8)


def render(text, font=None):
    """Bitmap of one line of text."""
    font = glyphs() if font is None else font
    return np.concatenate([font[ord(c) - FIRST] for c in text], axis=1)


def sheet(font=None):
    font = glyphs() if font is None else font
    return np.concatenate([np.concatenate(list(font[i:i + 16]), axis=1) for i in range(0, COUNT, 16)])


LINES = ["".join(map(chr, range(c, c + 16))) for c in range(FIRST, FIRST + COUNT, 16)]


def sample():
    """All glyphs opaque in colour 7 on 1, then colour 10 in mode 4 (transparent) and colour 12 on background 3."""
    block = "\n".join(LINES)
    return block + "\n\x1bC:\x1bM4" + LINES[2] + "\n\x1bC<\x1bB3" + LINES[3] + "\n"


def check(png):
    """(equal glyphs, all glyphs) of the opaque block."""
    s = np.asarray(Image.open(png).convert("RGB").crop((11, 115, 651, 515))).astype(int)
    out = {}
    for n, line in enumerate(LINES + [LINES[2], LINES[3]]):
        for i, c in enumerate(line):
            cell = s[Y + 16 * n:Y + 16 * n + 16, 8 * (X + i):8 * (X + i) + 8]
            want = glyphs()[ord(c) - FIRST].astype(bool)
            fore, back = {tuple(p) for p in cell[want]}, {tuple(p) for p in cell[~want]}
            out[f"{n}:{ord(c):02x}"] = len(fore) <= 1 and len(back) == 1 and not fore & back
    return out


def check_digits(png, value, x, y, turned=False):
    """A number printed by 25c4:012a (units at x, y, next digit 6 to the left) or 25c4:0224 (units at y, next digit 5 lower)."""
    s = np.asarray(Image.open(png).convert("RGB").crop((11, 115, 651, 515))).astype(int).sum(2) > 0
    font, out = digits(turned), []
    for i, c in enumerate(reversed(str(value))):
        w = 8 if turned else 6
        px, py = (x, y + 5 * i) if turned else (x - 6 * i, y)
        out.append(bool((s[py:py + font.shape[1], px:px + w] == font[int(c)][:, :w].astype(bool)).all()))
    return out


def read_screen(png):
    """{y: text} of everything printed with this font on a picture of the emulator window: one colour of ink per cell."""
    s = np.asarray(Image.open(png).convert("RGB").crop((11, 115, 651, 515))).astype(int)
    v, out = s[..., 0] << 16 | s[..., 1] << 8 | s[..., 2], {}
    known = {np.packbits(g).tobytes(): chr(FIRST + i) for i, g in enumerate(glyphs()) if g.any()}
    colours = np.unique(v)
    for colour in colours if len(colours) <= 32 else ():        # more: a scaled picture, nothing to read exactly
        bits = np.packbits((v == colour).reshape(400, 80, 8), axis=2)[..., 0]
        for x in np.flatnonzero(bits.any(0)):
            column = bits[:, x].tobytes()
            for y in range(385):
                c = known.get(column[y:y + 16])
                if c:
                    out.setdefault(y, [" "] * 80)[x] = c
    return {y: "".join(t).rstrip() for y, t in sorted(out.items())}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    if a.check:
        r = check(a.out)
        print(sum(r.values()), "of", len(r), [k for k, v in r.items() if not v])
        for i, n in enumerate((12345, 6789, 6780)):
            r[f"small {n}"] = all(check_digits(a.out.with_name(f"font-small-{i}.png"), n, SMALL[0], SMALL[1] + 10 * i))
        for i, n in enumerate((1234, 5678, 9870)):
            r[f"turned {n}"] = all(check_digits(a.out.with_name(f"font-turned-{i}.png"), n, TURNED[0] + 20 * i, TURNED[1], True))
        print({k: v for k, v in r.items() if " " in k})
        a.out.with_name("font-compare.json").write_text(json.dumps(r, indent=1))
    else:
        a.out.mkdir(parents=True, exist_ok=True)
        f = glyphs()
        Image.fromarray(sheet(f) * 255).resize((512, 384), 0).save(a.out / "font.png")
        Image.fromarray(np.vstack([np.hstack(list(digits())), np.hstack(list(digits(True)))]) * 255).resize((640, 88), 0).save(a.out / "digits.png")
        table = [dict(code=FIRST + i, char=chr(FIRST + i), ds=FONT + 16 * i, file=DGROUP + FONT + 16 * i, empty=not g.any(),
                      sha256=hashlib.sha256(np.packbits(g).tobytes()).hexdigest()[:16]) for i, g in enumerate(f)]
        (a.out / "font.json").write_text(json.dumps(table, indent=1))
        print(COUNT, "glyphs, empty:", [t["code"] for t in table if t["empty"]])
