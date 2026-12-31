"""scripts/strategy_model.py against the game's own code in Unicorn: random hours, dates, owners of cities, officers, weather."""
import os
import random
import struct
import sys
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import test_supply_model as ts
import strategy_model as st

SCREEN = (0x2389, 0x0E), (0x2707, 0x20C), (0x2707, 0x672), (0x2707, 0x3E4), (0x1D92, 0x58), (0x1E57, 0x1F8), (0x25C4, 0x87E), (0x25C4, 0xF7C), (0x2707, 0xC8), \
    (0x412C, 0xC), (0x1D65, 0xFE), (0x1D65, 0x32), (0x1480, 0xB9A), (0x19CC, 0x1F6), (0x19CC, 0xF4)
WHAT = dict(next_turn=None, winner=(0x1977, 0x296), weather=(0x1F43, 0x0E), officers_heal=(0x21E5, 0x9C), cities_repair=(0x21E5, 0x1A4),
            storm=(0x208C, 0x402), noon=(0x1E47, 4), events=(0x1E57, 0x296))


def compare(machine, seed, what):
    m, r = ts.situation(machine, seed)
    s = st.Strategy(m)
    c = m[0x43] = r.randrange(6)
    m[0x48] = 5 if what == "storm" else r.randrange(6)
    y, mo, d, _ = st.END[c]
    m[0x44], m[0x45], m[0x46], m[0x47] = y, max(mo - r.randrange(2), 1), r.choice((d - 1, d, r.randrange(1, 32))), r.randrange(24)
    if what == "events":
        rows = [i for i in range(0x7494, 0x7494 + 12 * 200, 12) if i < 0x79A4]
        i = r.choice([i for i in rows if struct.unpack_from("<H", m, i + 8)[0]] + rows[:9])
        m[0x44], m[0x45], m[0x46] = m[i] >> 4, m[i] & 15, m[i + 1]
        for a in range(8):
            m[0x784 + 17 * a] = r.choice((4, 5, 1, 0))
    if what == "winner":
        m[0x5A], m[0x5C] = r.randrange(2), r.randrange(2)
        for n in range(21):
            m[st.CITY(n) + 0x43] = m[st.CITY(n) + 0x43] & 0xEF | r.choice((0, 0, 0x10))
        for a in range(8):
            m[0x784 + 17 * a] = r.choice((4, 0, 0))
    for p in range(0x29C, 0x29C + 40 * 31, 31):
        if what == "winner":
            m[p + 0x1E] = m[p + 0x1E] & 0x7F | r.choice((0, 0, 0, 0x80))
        elif what in ("officers_heal", "noon"):
            m[p + 0x1E] = m[p + 0x1E] & 0x3F | r.choice((0, 0x40, 0x40, 0xC0)); m[p + 0x1C] = m[p + 0x1C] & 7 | r.choice((0, 8, 40, 248))
            m[p + 0x17] = r.randrange(20, 100); m[p + 0x16] = r.randrange(1, r.choice((8, 99)))
    for n in range(21):
        k = st.CITY(n)
        if what == "cities_repair" and m[k]:
            m[k + 0x43] = m[k + 0x43] & 0x9F | r.choice((0, 0x20, 0x40, 0x60)); m[k + 0x23] = r.randrange(m[k + 0x24] + 1)
    if what == "next_turn":
        m[0x2F8C], m[0x2011] = 0, r.choice((62, 63, 63, 63)); m[0x47] = r.choice((23, 23, 11, 5)); m[0x46] = r.choice((28, 29, 30, 31))
        m[0x45], m[0x44], m[0x58], m[0x59] = r.randrange(1, 13), r.randrange(0, 6), r.randrange(3), r.randrange(3)
    machine.mu.mem_write(machine.D, bytes(m))
    for seg, off in SCREEN:
        machine.mu.mem_write((machine.base + seg - 0x1000) * 16 + off, b"\xcb")
    if what == "next_turn":                                    # a piece of 1977:03dc, not a function
        x, mu = machine.x, machine.mu
        for k, v in machine.regs.items():
            mu.reg_write(getattr(x, f"UC_X86_REG_{k}"), v)
        cs = machine.base + 0x977
        mu.reg_write(x.UC_X86_REG_CS, cs)
        mu.emu_start(cs * 16 + 0x438, cs * 16 + 0x4B0)
        s.next_turn()
    elif what == "winner":
        over, got = machine.call(*WHAT[what]), machine.data()
        return [] if (s.winner() or (255, 255)) == tuple(got[0x2F82:0x2F84]) and over == (got[0x2F82] != 255) else ["result", s.winner(), got[0x2F82:0x2F84]]
    else:
        machine.call(*WHAT[what]); getattr(s, what)()
    got = machine.data()
    return [hex(a) for a in range(0xF800) if got[a] != s.m[a] and not 0xE226 <= a < 0xE2E0 and not (what == "weather" and 0x76 <= a < 0xAD)]


@unittest.skipUnless(t.DUMPS, "no memory dump")
class StrategyModel(unittest.TestCase):
    def test_against_game_code(self):
        machine = t.Machine(t.DUMPS[0])
        for what in WHAT:
            for seed in range(int(os.environ.get("STRATEGY_CASES", 30))):
                with self.subTest(what=what, seed=seed):
                    self.assertEqual(compare(machine, seed, what), [])


if __name__ == "__main__":
    unittest.main()
