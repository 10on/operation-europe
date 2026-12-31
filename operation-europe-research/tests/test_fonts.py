import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
try:
    import fonts
except ImportError:
    fonts = None


@unittest.skipUnless(fonts and (ROOT / "private/game-dos/main.exe").exists(), "no numpy/Pillow or no game files")
class Font(unittest.TestCase):
    def test_glyphs(self):
        f = fonts.glyphs()
        self.assertEqual(f.shape, (96, 16, 8))
        self.assertEqual([32 + i for i in range(96) if not f[i].any()], [32, 127])
        self.assertEqual(len({g.tobytes() for g in f}), 95)                       # only the two empty glyphs are equal
        self.assertEqual("".join("#" if v else "." for v in f[ord("A") - 32][1]), "...##...")

    def test_digits(self):
        self.assertEqual((fonts.digits().shape, fonts.digits(True).shape), ((10, 6, 8), (10, 5, 8)))
        self.assertEqual(len({g.tobytes() for g in fonts.digits()}), 10)

    def test_render(self):
        self.assertEqual(fonts.render("Lyon").shape, (16, 32))


if __name__ == "__main__":
    unittest.main()
