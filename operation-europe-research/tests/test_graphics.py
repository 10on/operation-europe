"""Decoders of pictures, tiles and palettes: synthetic cells and, with the game files, hashes of pictures that were equal to the screen (GRAPHICS-112-20261226)."""
import hashlib
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import graphics as g  # noqa: E402
import koei_pic as kp  # noqa: E402
import palettes  # noqa: E402

GAME = ROOT / "private/game-dos"
digest = lambda p: hashlib.sha256(b"".join(bytes(r) for r in p)).hexdigest()[:12]


class Synthetic(unittest.TestCase):
    def test_mixed_and_rows(self):
        # one row of 8 pixels, planes 0 and 2 set in the left pixel
        self.assertEqual(g.mixed(bytes([0x80, 0, 0x80, 0]), 8, 1, 4), [bytes([5, 0, 0, 0, 0, 0, 0, 0])])
        self.assertEqual(g.rows(bytes([0x01, 0, 0, 0x01]), 8, 1), [bytes([0, 0, 0, 0, 0, 0, 0, 9])])

    def test_silhouette_runs(self):
        self.assertEqual(g.silhouette(bytes([0, 2, 0x55, 0xFF, 0]), 5), (bytes([0, 0, 0, 0x55, 0xFF]), 5))

    def test_picture_copies(self):
        # row 1: literal 0x812 once, copied from the left; row 2: copied from the row above
        raw = struct.pack("<HH", 8, 2) + bytes([0x08, 0x12, 0x80, 0xC1])
        rows = [list(r) for r in kp.pixels(kp.SectorFile.parse(raw + bytes(512 - len(raw)), False).pictures[0][1])]
        self.assertEqual(rows[0][:4], rows[0][4:8])
        self.assertEqual(rows[0], rows[1])
        self.assertTrue(any(rows[0]))


@unittest.skipUnless((GAME / "event.dat").exists(), "no game files")
class Files(unittest.TestCase):
    def test_pictures_equal_to_the_screen(self):
        found = {s: digest(kp.pixels(p)) for s, p in kp.SectorFile.parse(g.load("event.dat"), False).pictures}
        self.assertEqual((found[0], found[231]), EVENTS)

    def test_tiles_and_faces(self):
        self.assertEqual(len(g.load("midmap.dat")), 6 * g.TILES * g.MID[2])
        self.assertEqual(len(g.load("bigmap.dat")), 6 * g.TILES * g.BIG[2])
        self.assertLess(max(g.load("mappno.dat")), g.TILES)
        self.assertEqual(len(g.load("face.dat")) // g.FACE_BYTES, g.FACES)

    def test_unit_groups(self):
        exe = g.load("main.exe")
        groups = {n: g.unit_group(n) for n in range(130)}
        self.assertEqual(set(groups.values()), set(range(11)))
        self.assertEqual(exe[g.DS_FILE + 0x3332 + 13 * 40 + 4] in (3, 4), groups[40] in (3, 4, 5, 6, 7))

    def test_palettes(self):
        exe = g.load("main.exe")
        self.assertEqual(palettes.palette(exe, "map-night")[9], (0, 1, 4))
        self.assertTrue(all(palettes.palette(exe, n)[:8] == palettes.palette(exe, "pictures")[:8] for n in ("map-day", "map-morning")))


EVENTS = ("226d3d460a0c", "9c2bd50e87a9")
