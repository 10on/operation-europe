"""scripts/tactical_battle.py against the game's own code in Unicorn (hub #104-#109): deployment, orders and whole battles led by the
computer on both sides. Situations: tests/test_battle_sim.py scramble(), the kinds of land from real battles (local dumps).
More cases: BATTLE_AI_CASES=300 python -m unittest tests.test_tactical_battle"""
import os
import random
import struct
import sys
import unittest
import zipfile
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import tactical_battle as tb

SHOTS = [t.ROOT / "artifacts/experiments/BATTLE-87-20261225T" / f"{n}-shots.zip" for n in ("kcity", "kcity3", "rough", "t1")]
# pictures, texts, sounds and pauses: they return at once
QUIET = """1000:37e4 1000:3882 1000:3b1e 1000:3a04 1000:34b8 1000:354f 1000:3f26 1000:2aac 1000:4052 1000:4066 1000:4320 1480:0484 1480:0bb8 1480:0808 1480:0b9a
1480:0838 1a8e:004c 1a04:02a0 1a04:0602 1a04:065a 1a04:0720 1d65:02bc 1d65:00fe 1d65:0060 1d65:01b0 1d65:011e 39f5:0334 39f5:006c 39f5:0008 39f5:01fa
39f5:00b2 39f5:00f8 39f5:014c 39f5:019c 3864:02c8 3864:0634 3864:00c4 3864:121e 3864:0ab2 3ec8:11ea 15a8:0170 15a8:01b4""".split()
IGNORE = {0xB436, 0x3EAA, 0x3EAB, *range(0xE700, 0xE704), *range(0xCCC8, 0xCEFA), *range(0xE95E, 0xEA22), *range(0xEA52, 0xEBDA)}      # the picture of a unit, the search for a way


def lands():
    return [zipfile.ZipFile(p).open("0000").read()[tb.LAND:tb.LAND + 196] for p in SHOTS if p.exists()]


class Machine(t.Machine):
    def __init__(self, path):
        import capstone
        super().__init__(path)
        md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_16)
        image = bytearray(self.image)
        for f in QUIET:
            seg, off = (int(v, 16) for v in f.split(":"))
            at = (self.base + seg - 0x1000) * 16 + off
            end = next(i for i in md.disasm(bytes(image[at:at + 0x3000]), 0) if i.mnemonic in ("ret", "retf"))
            image[at:at + 2 + end.size] = b"\x31\xc0" + bytes(end.bytes)
        self.image = bytes(image)


def situation(machine, seed, pool):
    r = random.Random(seed)
    m = machine.reset()
    t.scramble(m, r)
    r = random.Random(seed ^ 0x5A5A)
    m[0x5E:0x62] = m[0x2FA8:0x2FAC] = bytes(4)                 # nobody is led by hand
    m[0x5A:0x5E] = struct.pack("<2H", r.randrange(2), r.randrange(2))
    m[0x2FA0:0x2FA2] = b"\1\0"
    if r.random() < 0.5:                                       # troops in good heart: they attack
        for q in range(0x7FC, 0x7FC + 256 * 13, 13):
            m[q + 9], m[q + 10], m[q + 11] = r.randrange(40, 100), r.randrange(30, 100), r.randrange(40)
        for d in range(tb.bs.DIVISIONS, tb.bs.DIVISIONS + 64 * 22, 22):
            m[d + 6:d + 12] = struct.pack("<3H", *(r.choice((3000, 9000)) for _ in range(3)))
    m[tb.LAND:tb.LAND + 196] = r.choice(pool)
    for _ in range(r.choice((0, 0, 20))):
        m[tb.LAND + r.randrange(196)] = r.randrange(0x2B)
    machine.mu.mem_write(machine.D, bytes(m))
    machine.call(0x43AD, 0x204)
    machine.call(0x3673, 0x1860)
    machine.call(0x3A96, 0x4E0)
    machine.call(0x3A96, 0x3BA)
    return machine.data()


def compare(machine, seed, pool, what):
    """The differing addresses after the deployment, the first orders or the whole battle; None if the game would hang."""
    b = tb.Tactics(bytearray(situation(machine, seed, pool)))
    b.m[0x3D9E] = 0
    try:
        b.deploy()
        if what == "orders":
            b.orders()
        elif what == "battle":
            b.fight()
    except RuntimeError:
        return b, None
    b.save()
    limit = 1_500_000_000
    machine.call(0x3AF1, 0xFA0, count=limit)
    if what == "orders":
        machine.mu.mem_write(machine.D + 0x3D9E, b"\0")
        machine.call(0x3C49, 0x15DE, count=limit)
    elif what == "battle":
        machine.call(0x3673, 0x1676, count=limit)
        machine.call(0x3673, 0x15E4, count=limit)
    got, top = machine.data(), machine.regs["SP"] - 0x400
    return b, [hex(i) for i in range(top) if got[i] != b.m[i] and i not in IGNORE]


@unittest.skipUnless(all(Path(f"{d}-entry.bin").exists() for d in t.DUMPS) and any(p.exists() for p in SHOTS), "memory dumps are local")
class TacticalBattle(unittest.TestCase):
    def test_against_game_code(self):
        cases, pool = int(os.environ.get("BATTLE_AI_CASES", 24)), lands()
        for k, path in enumerate(t.DUMPS):
            machine = Machine(path)
            for what in ("deploy", "orders", "battle"):
                hung = 0
                for seed in range(k, cases, 2):
                    with self.subTest(what=what, seed=seed):
                        _, bad = compare(machine, seed, pool, what)
                        hung += bad is None
                        self.assertIn(bad, ([], None))
                self.assertLess(hung, max(cases // 4, 2))


if __name__ == "__main__":
    unittest.main()
