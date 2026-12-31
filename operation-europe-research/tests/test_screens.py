import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import screens as s  # noqa: E402
from graphics import load  # noqa: E402


@unittest.skipUnless((ROOT / "private/game-dos/main.exe").exists(), "no game files")
class Screens(unittest.TestCase):
    def test_intro_file_is_pictures_to_the_last_byte(self):
        pictures, end = s.one_after_another(load("opengrp.npk"))
        self.assertEqual((len(pictures), end), (30, len(load("opengrp.npk"))))

    def test_final_slides(self):
        pictures, end = s.one_after_another(load("endgrp.npk"))
        self.assertEqual(([at for at, _ in pictures], end), ([0, 0x3D20, 0xB4B1, 0xD03B, 0xF2BC, 0x10C78, 0x13829], 0x145F5))

    def test_raw_files_are_covered_without_gaps(self):
        for name, parts, bits in (("msgrp.dat", s.WINDOWS.values(), 4), ("mopengrp.dat", s.MASKS, 1), ("mendgrp.dat", s.PLANES, 1)):
            at = 0
            for start, w, h in sorted(parts):
                self.assertEqual(start, at, name)
                at += w * h * bits // 8
            self.assertGreaterEqual(at + 8, len(load(name)), name)

    def test_menu(self):
        sizes = {sector: (p.width, p.height) for sector, p in s.SectorFile.parse(load("mgamen.dat"), True).pictures}
        self.assertEqual(set(sizes), set(s.MENU))
        self.assertEqual((sizes[0], sizes[1], sizes[7], sizes[13]), ((640, 24), (352, 344), (288, 376), (352, 32)))


if __name__ == "__main__":
    unittest.main()
