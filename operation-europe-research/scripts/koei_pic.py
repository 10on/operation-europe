"""Koei 16-colour picture stream (decoder 1000:30a6 in main.exe) and sector-aligned picture files.

Only framing is decoded here: header, optional colour table and the command stream length.
Pixel decoding is left for the graphics milestone. See docs/PICTURE_FILES_FORMAT.md.
"""
from __future__ import annotations

from dataclasses import dataclass
import argparse
import hashlib
import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SECTOR = 512
# File -> colour-table flag. The 1a04:01ce path (1000:3490) reads the table, 1a04:01a0 (1000:34a4) does not.
FILES = {'scesel.dat': True, 'event.dat': False, 'sceend.dat': False}


def _u16(data: bytes, off: int) -> int:
    if off < 0 or off + 2 > len(data):
        raise ValueError("truncated")
    return struct.unpack_from("<H", data, off)[0]


def stream_length(data: bytes, offset: int, table: bool) -> int:
    """Bytes one picture occupies at offset: header, table, then h rows of commands."""
    w = _u16(data, offset)
    h = _u16(data, offset + 2)
    if not (1 <= w <= 640 and 1 <= h <= 400):
        raise ValueError("invalid header")
    pos = offset + 4 + (16 if table else 0)
    cells_per_row = (w + 3) >> 2
    for _ in range(h):
        remaining = cells_per_row
        while remaining > 0:
            if pos >= len(data):
                raise ValueError("truncated")
            b = data[pos]
            pos += 1
            if b >= 0x80:  # copy from the left (bit 6 = 0) or from rows above (bit 6 = 1)
                count, extra = (b & 0x0F) + 1, 0
            elif not table:  # literal 1000:3320: 12-bit pattern from low nibble + next byte
                count, extra = ((b >> 4) & 7) + 1, 1
            else:  # literal 1000:334e: zero / table entry / 2-byte pattern / 1-byte pattern
                count = (b & 7) + 1
                t = b & 0x78
                extra = 0 if t == 0 or t & 0x40 else 2 if t == 0x38 else 1
            if pos + extra > len(data):
                raise ValueError("truncated")
            pos += extra
            remaining -= count
    return pos - offset


@dataclass(frozen=True)
class Picture:
    width: int
    height: int
    table: tuple | None
    stream: bytes

    @classmethod
    def parse(cls, data: bytes, offset: int, table: bool) -> "Picture":
        n = stream_length(data, offset, table)
        pos = offset + 4
        tbl = None
        if table:
            tbl = struct.unpack_from("<8H", data, pos)
            pos += 16
        return cls(_u16(data, offset), _u16(data, offset + 2), tbl, data[pos:offset + n])

    def build(self) -> bytes:
        out = struct.pack("<HH", self.width, self.height)
        if self.table is not None:
            out += struct.pack("<8H", *self.table)
        return out + self.stream


@dataclass(frozen=True)
class SectorFile:
    """Pictures each starting at a 512-byte sector; the game seeks to sector*512 (1a04:016c)."""
    pictures: tuple
    pads: tuple
    size: int
    tail: bytes = b''  # sectors after the last picture that do not start with a valid header

    @classmethod
    def parse(cls, data: bytes, table: bool) -> "SectorFile":
        pics, pads, off = [], [], 0
        while off < len(data):
            w, h = _u16(data, off), _u16(data, off + 2)
            if pics and not (1 <= w <= 640 and 1 <= h <= 400):
                return cls(tuple(pics), tuple(pads), len(data), data[off:])
            pic = Picture.parse(data, off, table)
            end = off + len(pic.build())
            nxt = -(-end // SECTOR) * SECTOR
            if nxt > len(data):
                raise ValueError("truncated")
            pics.append((off // SECTOR, pic))
            pads.append(data[end:nxt])
            off = nxt
        return cls(tuple(pics), tuple(pads), len(data))

    def build(self) -> bytes:
        out = bytearray()
        for (sector, pic), pad in zip(self.pictures, self.pads, strict=True):
            if sector * SECTOR != len(out):
                raise ValueError("invalid sector")
            out += pic.build() + pad
            if len(out) % SECTOR:
                raise ValueError("invalid padding")
        out += self.tail
        if len(out) != self.size:
            raise ValueError("invalid size")
        return bytes(out)


def pixels(pic: Picture):
    """Rows of colour numbers 0..15. A cell is 4 pixels as a word: nibble n = plane n, the left pixel in the high bit (1000:33e2..346a)."""
    data, pos = pic.stream, 0
    across = (pic.width + 3) >> 2
    rows = []
    for _ in range(pic.height):
        row = []
        rows.append(row)
        while len(row) < across:
            b = data[pos]
            pos += 1
            if b & 0x80:                                       # copy, cell by cell: the source may overlap the target
                back = ((b >> 4) & 3) + 1
                for _ in range((b & 15) + 1):
                    row.append(rows[-1 - back][len(row)] if b & 0x40 else row[-back])
                continue
            count = (b & 7) + 1
            kind = b & 0x78
            if pic.table is None:                              # 1000:3320
                count, word = ((b >> 4) & 7) + 1, (b & 15) << 8 | data[pos]
                pos += 1
            elif kind == 0:                                    # 1000:334e
                word = 0
            elif kind & 0x40:
                word = pic.table[(b >> 3) & 7]
            elif kind == 0x38:
                word = data[pos] << 8 | data[pos + 1]
                pos += 2
            else:                                              # two planes, table 1000:3342
                low, high = {0x08: (0, 1), 0x10: (0, 2), 0x18: (0, 3), 0x20: (1, 2), 0x28: (1, 3), 0x30: (2, 3)}[kind]
                word = (data[pos] & 15) << 4 * low | (data[pos] >> 4) << 4 * high
                pos += 1
            row += [word] * count
    return [bytes(sum((w >> (4 * p + 3 - x) & 1) << p for p in range(4)) for w in row for x in range(4))[:pic.width] for row in rows]


def verify(game: Path, out: Path):
    result = {}
    for name, table in FILES.items():
        raw = (game / name).read_bytes()
        f = SectorFile.parse(raw, table)
        assert f.build() == raw
        result[name] = dict(sha256=hashlib.sha256(raw).hexdigest(), size=len(raw), round_trip_equal=True,
            tail_bytes=len(f.tail),
            pictures=[dict(sector=s, width=p.width, height=p.height, bytes=len(p.build()),
                           pad_nonzero=any(pad)) for (s, p), pad in zip(f.pictures, f.pads)])
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({k: len(v['pictures']) for k, v in result.items()}))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--game', type=Path, default=ROOT / 'private/game-dos-working')
    ap.add_argument('--out', type=Path, default=ROOT / 'artifacts/experiments/PICFILES-20261103/pictures.json')
    a = ap.parse_args()
    verify(a.game, a.out)
