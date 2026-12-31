import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GAME = ROOT / "private/game-dos"
sys.path.insert(0, str(ROOT / "scripts"))
READY = ((GAME / "main.exe").exists() and (ROOT / "private/decomp/index.json").exists()
         and importlib.util.find_spec("capstone") is not None)


@unittest.skipUnless(READY, "needs private/game-dos/main.exe, private/decomp and capstone")
class TextsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import texts
        cls.m = texts
        cls.result = texts.export(GAME)
        cls.rows = cls.result["texts"]
        cls.files = {name: (GAME / name).read_bytes() for name in cls.result["sha256"]}

    def test_ids_are_unique(self):
        self.assertEqual(len({t["id"] for t in self.rows}), len(self.rows))

    def test_every_row_matches_the_file(self):
        for t in self.rows:
            data, start, end = self.files[t["file"]], t["file_offset"], t["file_offset"] + t["length"]
            self.assertEqual(data[start:end].decode(t["encoding"], "backslashreplace"), t["text"], t["id"])
            self.assertEqual(t["max_length"], t["capacity"] - 1, t["id"])
            if t["file"] == "main.exe":
                self.assertEqual(data[end], 0, t["id"])
                self.assertGreaterEqual(t["capacity"], t["length"] + 1, t["id"])
                self.assertEqual(data[end:start + min(t["capacity"], t["length"] + 1)], b"\0", t["id"])

    def test_messages(self):
        rows = [t for t in self.rows if t["source"] == "message"]
        self.assertEqual(sorted(i for t in rows for i in t["message_ids"]), list(range(125)))
        self.assertEqual([t["message_ids"][0] for t in rows if not t["used_by"]], [21])
        self.assertEqual(rows[0]["file_offset"] >> 12, 0x42)

    def test_events_and_scedata(self):
        self.assertEqual(sum(len(t["events"]) for t in self.rows if "events" in t), 108)
        self.assertEqual(sum(t["source"] == "scedata_text" for t in self.rows), 18)

    def test_dgroup_address(self):
        for t in self.rows:
            if t["source"] == "dgroup":
                self.assertEqual(t["file_offset"], 0x4D120 + int(t["address"][3:], 16), t["id"])

    def test_codes(self):
        self.assertEqual(self.m.codes("\x1bC%c\x1bB0 %-10.10s\n\x1bS"),
                         ["ESC C %c", "ESC B 0", "%-10.10s", "LF", "ESC S"])


if __name__ == "__main__":
    unittest.main()
