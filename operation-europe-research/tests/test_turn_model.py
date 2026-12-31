"""scripts/turn_model.py against the main loop of the game in Unicorn: whole turns, all of DGROUP. Longer: python scripts/turn_cases.py <campaign> <seed> <turns>"""
import shutil
import sys
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import turn_cases as tc


@unittest.skipUnless(t.DUMPS and shutil.which("node"), "no memory dump or no Node")
class TurnModel(unittest.TestCase):
    def test_whole_turns(self):
        for campaign, hour in ((1, 0), (4, 11), (6, 23)):      # the start, the hour before noon with events, the last hour of a day
            with self.subTest(campaign=campaign):
                pair = tc.Pair(campaign, 50 + campaign)
                pair.game.m[0x47] = hour
                pair.machine.mu.mem_write(pair.machine.D + 0x47, bytes([hour]))
                for k in range(140):
                    self.assertEqual([hex(a) for a in pair.turn()[:12]], [], f"turn {k}")


if __name__ == "__main__":
    unittest.main()
