import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import officers as of  # noqa: E402

SCEDATA = ROOT / "private/game-dos-working/scedata"


def slot_bytes(name=b"", **params):
    """Synthetic 31-byte officer slot (no game data)."""
    raw = bytearray(31)
    raw[0:len(name)] = name
    offsets = {"leader": 0x13, "charm": 0x14, "bravery": 0x15, "health": 0x16,
               "inf": 0x18, "arty": 0x19, "tanks": 0x1A}
    for k, v in params.items():
        raw[offsets[k]] = v
    return bytes(raw)


class SyntheticParseTests(unittest.TestCase):
    def test_occupied_slot_fields(self):
        raw = slot_bytes(b"Test", leader=7, charm=8, bravery=9, health=10, inf=11, arty=12, tanks=13)
        r = of.parse_officer(raw, 1, 3)
        self.assertEqual(r["slot_state"], "occupied")
        self.assertEqual(r["name"], "Test")
        self.assertEqual(r["name_encoding"], "ascii")
        self.assertEqual((r["fields"]["leader"], r["fields"]["charm"], r["fields"]["bravery"]), (7, 8, 9))
        self.assertEqual((r["fields"]["health"], r["fields"]["inf"], r["fields"]["arty"], r["fields"]["tanks"]), (10, 11, 12, 13))
        self.assertEqual(r["field_status"]["tanks"], "confirmed")
        self.assertEqual(r["field_status"]["charm"], "observed")
        self.assertEqual(r["field_status"]["b17"], "unknown")
        self.assertEqual(len(r["raw_hex"]), 62)

    def test_empty_slot_is_distinguished(self):
        raw = bytearray(31)
        raw[0x12] = 0xFF
        r = of.parse_officer(bytes(raw), 1, 10)
        self.assertEqual(r["slot_state"], "empty")
        self.assertIsNone(r["name"])

    def test_zero_slot_without_marker_is_not_empty(self):
        r = of.parse_officer(bytes(31), 1, 0)
        self.assertNotEqual(r["slot_state"], "occupied")
        self.assertNotEqual(r["slot_state"], "empty")

    def test_slots_40_and_up_are_unparsed(self):
        raw = slot_bytes(b"Test")
        self.assertEqual(of.parse_officer(raw, 1, 40)["slot_state"], "unparsed")

    def test_record0_name_not_decoded(self):
        raw = slot_bytes(b"\xaa\x54")
        r = of.parse_officer(raw, 0, 0)
        self.assertEqual(r["slot_state"], "occupied")
        self.assertIsNone(r["name"])
        self.assertEqual(r["name_encoding"], "unresolved")

    def test_rejects_wrong_size(self):
        with self.assertRaises(ValueError):
            of.parse_officer(bytes(30), 1, 0)

    def test_layout_constants(self):
        self.assertEqual((of.OFF, of.SIZE, of.COUNT), (0x25A, 31, 40))
        self.assertEqual(of.DS_OFFICERS, 0x29C)
        self.assertEqual(of.OFF + of.SIZE * of.COUNT, 0x732)


@unittest.skipUnless(SCEDATA.exists(), "working copy not present (private/, not in git)")
class RealFileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = SCEDATA.read_bytes()
        cls.rows = of.officer_rows(cls.raw)

    def count(self, scenario, state):
        return sum(1 for r in self.rows if r["scenario"] == scenario and r["slot_state"] == state)

    def test_row_count(self):
        self.assertEqual(len(self.rows), 7 * 40)

    def test_occupied_counts_by_scenario(self):
        # Slots 0..19 and 20..39 are the two sides (docs/COMMANDERS.md).
        expected = {1: 20, 2: 24, 3: 24, 4: 24, 5: 24, 6: 21}
        for s, n in expected.items():
            self.assertEqual(self.count(s, "occupied"), n, s)

    def test_no_empty_slot_has_name_or_nonzero_params(self):
        for r in self.rows:
            if r["slot_state"] == "empty":
                self.assertIsNone(r["name"])
                self.assertEqual(r["fields"]["b12"], 0xFF)

    def test_offset_of_first_slot_in_file(self):
        r = next(x for x in self.rows if x["scenario"] == 1 and x["slot"] == 0)
        self.assertEqual(r["file_offset"], 9600 + 8143 + 0x25A)


if __name__ == "__main__":
    unittest.main()
