import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
try:
    import fm_driver as fm
except ImportError:
    fm = None


@unittest.skipUnless(fm and (ROOT / "private/game-dos/fmdrv.com").exists(), "no Unicorn or no game files")
class Sound(unittest.TestCase):
    def test_short_tune_and_effect(self):
        writes, ticks, loop, rate = fm.play("tune", 9, 20)
        self.assertEqual((round(rate, 1), round(ticks / rate, 2), len(writes)), (291.3, 7.23, 1809))
        played = fm.notes(writes, ticks)
        self.assertEqual(len(played), 141)
        self.assertEqual(fm.midi(played, rate)[:4], b"MThd")
        self.assertEqual(len(fm.play("sound", 3, 5)[0]), 119)

    def test_music_is_not_spoiled(self):
        """The driver chains every 16th tick to the old INT 8; without a handler there the data were overwritten and tune 2 never ended."""
        writes, ticks, loop, rate = fm.play("tune", 2, 200)
        self.assertEqual((round(ticks / rate, 2), len(writes)), (138.68, 6850))


if __name__ == "__main__":
    unittest.main()
