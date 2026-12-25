"""Runs 3fe9:0588 of the game copy in Unicorn on random regiments and compares it with scripts/combat_model.py."""
import importlib.util
import random
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXE = ROOT / "private/game-dos-working/main.exe"


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / f"scripts/{name}.py")
    mod = sys.modules[name] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


cm, gr = load("combat_model"), load("game_rng")
CASES = 3000


@unittest.skipUnless(EXE.exists(), "no game copy")
class AgainstGameCode(unittest.TestCase):
    def test_losses(self):
        try:
            from unicorn import Uc, UC_ARCH_X86, UC_MODE_16
            from unicorn import x86_const as x
        except ImportError:
            self.skipTest("no unicorn")
        exe = EXE.read_bytes()
        nrel, hdr, table = (struct.unpack_from("<H", exe, o)[0] for o in (6, 8, 24))
        hdr *= 16
        base, stop = 0x1000, 0x500
        img = bytearray(exe[hdr:])
        for k in range(nrel):
            off, seg = struct.unpack_from("<HH", exe, table + 4 * k)
            at = seg * 16 + off
            struct.pack_into("<H", img, at, struct.unpack_from("<H", img, at)[0] + base & 0xFFFF)
        mu = Uc(UC_ARCH_X86, UC_MODE_16)
        mu.mem_map(0, 0x110000)
        mu.mem_write(base * 16, bytes(img))
        ds = base + 0x4712
        D = ds * 16
        types = 0x3332
        TA, TT = 1, 2                                   # two unit type records are overwritten per case
        RA, RT, DA, DT, POS = 0x7FC, 0x7FC + 13, 0x14FC, 0x14FC + 32 * 22, 0xF000
        r = random.Random(89)
        nonzero = 0

        def officer(addr, o, post, group):
            rec = bytearray(31)
            rec[0x12], rec[0x13], rec[0x15], rec[0x18:0x1C] = 1, o.leader, o.bravery, bytes((o.inf, o.arty, o.tanks, o.exp))
            rec[0x1C], rec[0x1E] = group, post
            mu.mem_write(D + addr, bytes(rec))

        def regiment(cat):
            o = cm.Officer(*(r.randrange(1, 100) for _ in range(5)), r.randrange(100))
            return cm.Regiment(cat, r.randrange(100), r.randrange(100), r.randrange(100), r.choice((0, 1, 2, 3, 5, 9)),
                               r.choice((0, 1, 4, 8, 12)), r.randrange(1, 1000 if cat == 0 else 100), r.randrange(100),
                               r.randrange(100), r.randrange(100), r.random() < .5, o, r.randrange(1, 100), r.random() < .5)

        for case in range(CASES):
            a, t = regiment(r.randrange(5)), regiment(r.randrange(8))
            weather, terrain, hour, diff = r.randrange(6), r.choice((0, 1, 3, 5, 10, 15, 20)), r.randrange(24), r.randrange(4)
            seed = r.getrandbits(32)
            mu.mem_write(D + 0x29C, b"\0" * 0x12 + b"\xff" + bytes(0x4D8 - 0x13))
            for i in range(40):
                mu.mem_write(D + 0x29C + i * 31 + 0x12, b"\xff")
            for side, (u, reg, div, ty) in enumerate(((a, RA, DA, TA), (t, RT, DT, TT))):
                block = 0x29C + side * 0x26C
                officer(block, cm.Officer(u.army_leader, 0, 0, 0, 0, 0), 1, 0)
                officer(block + 31, u.officer, 0, 4)              # commander of group 0
                rec = bytearray(mu.mem_read(D + types + ty * 13, 13))
                rec[4:8], rec[11], rec[12] = bytes((u.cat, u.at, u.ap, u.defence)), u.rng, u.flags
                mu.mem_write(D + types + ty * 13, bytes(rec))
                mu.mem_write(D + reg, struct.pack("<HBHHHBBBB", 0, ty, u.strength, 0, POS, u.b9, u.b10, u.fatigue,
                                                  (side << 7) | u.lead))
                mu.mem_write(D + div, struct.pack("<H", reg) + bytes(4) + struct.pack("<H", 5000) + bytes(14))
                mu.mem_write(D + 0x5E + side * 2, struct.pack("<H", u.human))
                mu.mem_write(D + 0x2FA8 + side * 2, struct.pack("<H", 0))
            mu.mem_write(D + 0x2FAE, struct.pack("<18H", DA, *[0] * 8, DT, *[0] * 8))
            mu.mem_write(D + 0x47, bytes((hour, weather)))
            mu.mem_write(D + 0x4B, bytes((diff,)))
            mu.mem_write(D + 0x3E57, bytes((terrain,)))
            mu.mem_write(D + gr.STATE_DS, struct.pack("<I", seed))
            sp = 0xFE00
            for reg_id, v in ((x.UC_X86_REG_DS, ds), (x.UC_X86_REG_SS, ds), (x.UC_X86_REG_ES, ds), (x.UC_X86_REG_SP, sp),
                              (x.UC_X86_REG_AX, RT), (x.UC_X86_REG_DX, 0), (x.UC_X86_REG_BX, RA)):
                mu.reg_write(reg_id, v)
            mu.mem_write(D + sp, struct.pack("<HH", stop, 0))
            cs = base + 0x2FE9
            mu.reg_write(x.UC_X86_REG_CS, cs)
            mu.emu_start(cs * 16 + 0x588, stop, count=200000)
            got = mu.reg_read(x.UC_X86_REG_AX)
            state = struct.unpack("<I", mu.mem_read(D + gr.STATE_DS, 4))[0]
            g = gr.GameRng(seed)
            want = cm.losses(t, a, g, weather, terrain, hour, diff)
            self.assertEqual((got, state), (want, g.state), (case, t, a, weather, terrain, hour, diff))
            nonzero += got > 0
        self.assertGreater(nonzero, CASES // 5)


if __name__ == "__main__":
    unittest.main()
