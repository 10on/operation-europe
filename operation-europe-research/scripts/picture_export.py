"""PNG export of the Koei picture files (hub #224). Output is original artwork: keep it under artifacts/ or private/ (not in git).

  python scripts/picture_export.py artifacts/experiments/<id>/png"""
import sys
from pathlib import Path

from PIL import Image

from koei_pic import FILES, SectorFile, pixels
from palettes import ROOT, palette, rgb

USE = {"scesel.dat": "pictures", "event.dat": "map-day", "sceend.dat": "screen-52d6"}


def image(rows, colours):
    im = Image.frombytes("P", (len(rows[0]), len(rows)), b"".join(rows))
    im.putpalette(sum(rgb(colours), ()))
    return im


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    exe = (ROOT / "private/game-dos/main.exe").read_bytes()
    for name, table in FILES.items():
        for sector, pic in SectorFile.parse((ROOT / "private/game-dos" / name).read_bytes(), table).pictures:
            image(pixels(pic), palette(exe, USE[name])).save(out / f"{name[:-4]}-{sector:03d}.png")
    print(len(list(out.glob("*.png"))), "pictures")
