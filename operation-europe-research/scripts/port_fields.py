"""The tactical fields of the port: for each campaign which field lies on each cell of the map, and the class of land of each cell of a field.

    python scripts/port_fields.py          # -> ../port/data/fields-1.json ... fields-6.json

Reads private/game-dos-working: hexdisp.dat (6 maps of 40 x 40, the number of the field from 1), hexmap.dat (fields of 14 x 14 codes) and the
tables of main.exe (DS:0xB4AA first field of a campaign, DS:0xB4B6 code in the file -> code in memory, DS:0xB31A code -> class, 3a96:00de).
No codes of pictures are written, only the classes 0..a (data/tables.json "ground").
"""
import json
import struct
from pathlib import Path

ROOT = Path(__file__).parents[1]
GAME, OUT = ROOT / "private/game-dos-working", ROOT.parent / "port/data"
DGROUP = 0x4D120                                               # DS:0 in main.exe


def main():
    exe, maps, blocks = ((GAME / n).read_bytes() for n in ("main.exe", "hexdisp.dat", "hexmap.dat"))
    ds = exe[DGROUP:DGROUP + 0x10000]
    first = list(struct.unpack_from("<6H", ds, 0xB4AA)) + [len(blocks) // 196]
    ground = bytes(ds[0xB31A + ds[0xB4B6 + (b & 0x3F if b & 0x3F <= 0x2A else 0)]] for b in blocks)
    assert max(ground) <= 10 and len(maps) == 6 * 1600, "not the expected files"
    for n in range(6):
        cells = maps[1600 * n:1600 * (n + 1)]
        count = first[n + 1] - first[n]
        assert 1 <= min(cells) and max(cells) == count, (n, min(cells), max(cells), count)
        rows = ["[" + ",".join(str(v - 1) for v in cells[y:y + 40]) + "]" for y in range(0, 1600, 40)]
        fields = []
        for k in range(first[n], first[n + 1]):
            block = ground[196 * k:196 * (k + 1)]
            fields.append(json.dumps(["".join(f"{c:x}" for c in block[y:y + 14]) for y in range(0, 196, 14)], separators=(",", ":")))
        text = f'{{"format":1,"campaign":{n + 1},\n"map":[\n' + ",\n".join(rows) + '\n],\n"fields":[\n' + ",\n".join(fields) + "\n]}\n"
        (OUT / f"fields-{n + 1}.json").write_text(text, encoding="utf-8", newline="\n")
        print(n + 1, "fields", count, "bytes", len(text))


if __name__ == "__main__":
    main()
