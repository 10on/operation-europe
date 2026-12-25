import importlib.util
import struct
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("game_rng", ROOT / "scripts/game_rng.py")
rng = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rng)
EXE = ROOT / "private/game-dos-working/main.exe"


class Model(unittest.TestCase):
    def test_zero_limit_does_not_draw(self):
        g = rng.GameRng(5)
        self.assertEqual(g.random(0), 0)
        self.assertEqual(g.state, 5)

    def test_steps_between(self):
        g = rng.GameRng(1)
        for _ in range(37):
            g.rand()
        self.assertEqual(rng.steps_between(1, g.state), 37)
        self.assertIsNone(rng.steps_between(1, g.state, 10))


@unittest.skipUnless(EXE.exists(), "no game copy")
class RealCode(unittest.TestCase):
    """Runs the game's own srand/random in Unicorn and compares with the model."""

    def test_against_unicorn(self):
        try:
            from unicorn import Uc, UC_ARCH_X86, UC_MODE_16
            from unicorn import x86_const as x
        except ImportError:
            self.skipTest("no unicorn")
        exe = EXE.read_bytes()
        hdr = struct.unpack_from("<H", exe, 8)[0] * 16
        base, ds, stop = 0x1000, 0x7000, 0x500
        mu = Uc(UC_ARCH_X86, UC_MODE_16)
        mu.mem_map(0, 0x100000)
        mu.mem_write(base * 16, exe[hdr:hdr + 0x10000])
        for k in range(struct.unpack_from("<H", exe, 6)[0]):   # MZ relocations inside the loaded part
            off, seg = struct.unpack_from("<HH", exe, struct.unpack_from("<H", exe, 24)[0] + 4 * k)
            at = seg * 16 + off
            if at < 0xFFFE:
                v = struct.unpack_from("<H", exe, hdr + at)[0]
                mu.mem_write(base * 16 + at, struct.pack("<H", (v + base) & 0xFFFF))

        def call(image_offset, ax):
            cs = base + 0x9F6
            mu.reg_write(x.UC_X86_REG_DS, ds)
            mu.reg_write(x.UC_X86_REG_SS, 0x8000)
            mu.reg_write(x.UC_X86_REG_SP, 0x1000)
            mu.mem_write(0x81000, struct.pack("<HH", stop, 0))
            mu.reg_write(x.UC_X86_REG_AX, ax)
            mu.reg_write(x.UC_X86_REG_CS, cs)
            mu.emu_start(base * 16 + image_offset, stop, count=200)
            return mu.reg_read(x.UC_X86_REG_AX)

        def state():
            return struct.unpack("<I", mu.mem_read(ds * 16 + rng.STATE_DS, 4))[0]

        for seed in (0, 1, 0x1234, 0xFFFF):
            g = rng.GameRng(0xDEADBEEF)
            mu.mem_write(ds * 16 + rng.STATE_DS, struct.pack("<I", 0xDEADBEEF))
            call(rng.SRAND, seed)
            g.srand(seed)
            self.assertEqual(state(), g.state)
            for i in range(300):
                n = (0, 1, 2, 3, 10, 100, 101, 1000, 0x7FFF, 0xFFFF)[i % 10]
                self.assertEqual(call(rng.RANDOM, n), g.random(n), (seed, i, n))
                self.assertEqual(state(), g.state)

    def test_call_sites(self):
        calls = rng.call_sites(EXE.read_bytes())
        count = lambda n: sum(c["callee"] == n for c in calls)
        self.assertEqual((count("rand"), count("srand"), count("random")), (1, 2, 345))


if __name__ == "__main__":
    unittest.main()
