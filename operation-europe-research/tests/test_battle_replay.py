"""Real battles captured in DOSBox-X (scripts/battle_capture.py; local artifacts, not in git) replayed in Unicorn."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "artifacts/experiments/BATTLE-87-20261225B"
NAMES = ("run1", "run2", "other", "france3", "kursk1")


@unittest.skipUnless(all((DATA / f"{n}-exit.bin").exists() for n in NAMES), "no captured battles")
class RealBattles(unittest.TestCase):
    def test_model_equals_game(self):
        sys.path.insert(0, str(ROOT / "scripts"))
        try:
            from battle_replay import replay
        except ImportError:
            self.skipTest("no unicorn")
        for n in NAMES:
            r = replay(DATA, n)
            self.assertTrue(r["reached_return"] and r["regiments_equal"] and r["state_equal"] and r["generator_sequence_equal"], n)
            self.assertGreater(r["shots"], 100, n)
            self.assertEqual(r["shots_equal"], r["shots"], (n, r["first_bad"]))


if __name__ == "__main__":
    unittest.main()
