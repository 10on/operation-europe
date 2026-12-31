"""scripts/movement_model.py against the game's own code in Unicorn (hub #83): random divisions, orders, points, weather, mines."""
import os
import struct
import sys
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import test_supply_model as ts
import test_strategy_model as tt
import movement_model as mm

SCREEN = (*tt.SCREEN, *ts.SCREEN, (0x25C4, 0x808), (0x25C4, 0x1408), (0x2707, 0x7EC), (0x2707, 0x91A), (0x2707, 0xB00), (0x27C4, 0x744), (0x27C4, 0x860), (0x1541, 0x11E), (0x1A8E, 0x4C), (0x1B73, 0x234), (0x208C, 0xA1E), (0x412C, 0xC), (0x1480, 0xB9A), (0x1D65, 0x1B0))
SCREEN = tuple(x for x in SCREEN if x not in ((0x19CC, 0x1D0), (0x19CC, 0x1F6)))
HOURLY = dict(partisans=(0x208C, 0x6BA), fleet=(0x208C, 0x838), rockets=(0x208C, 0xAB6))
IGNORE = {*range(0xE226, 0xE2E0), *range(0x2F90, 0x2F92), 0x2F9C}


def compare(machine, seed, what):
    m, r = ts.situation(machine, seed)
    s = mm.Incidents(m)
    live = [d for _, d in s.divisions()]
    div = r.choice(live)
    n = s.number(div)
    side = n // 32
    m[0x5A:0x62] = struct.pack("<4H", r.randrange(2), r.randrange(2), r.randrange(2), r.randrange(2))
    m[0x62], m[0x66], m[0x6A] = side, n // 8 % 4, n % 8
    s.put(0x6C, div); s.put(0x74, s.leader(side, n // 8 % 4)); s.put(0x68, 0x774 + 17 * (n // 8)); s.put(0x64, 0x21A + 65 * side)
    m[0x4C] = r.randrange(2)
    for g in range(8):
        m[0x784 + 17 * g] = m[0x784 + 17 * g] & 0xF8 | (6 if g % 4 == 0 else 4)
    for d in live:
        m[d + 0x15] = m[d + 0x15] & 0xFE | (s.number(d) % 8 == 0)
        for q in s.chain(d):
            m[q + 12] = m[q + 12] & 0xFD | r.choice((0, 2))
            s.put(q + 5, r.randrange(30))
    mines = r.choice((0.05, 0.4))
    for a in range(0x20B6, 0x20B6 + 1600):
        m[a] = m[a] & 0x3F | (r.choice((0x40, 0x80, 0xC0)) if r.random() < mines else 0)
    if what in HOURLY:
        m[0x43], m[0x44], m[0x45], m[0x46], m[0x47], m[0x48] = r.choice((3, 3, 3, 2, 1, 4)), 4, r.choice((6, 7)), r.randrange(8, 20), r.choice((8, 12, 16, 17)), r.choice((0, 1, 1, 2))
        for q in range(0x7FC, 0x7FC + 256 * 13, 13):
            if r.random() < 0.4:
                m[q + 9], m[q + 11] = r.randrange(40), r.randrange(30, 99)
        for d in live:
            if r.random() < 0.4:
                m[d + 3] = r.randrange(12)
        machine.mu.mem_write(machine.D, bytes(m))
    elif what == "march":
        kind = r.choice((0, 0, 0, 1, 2))
        m[div + 0xE], m[div + 0xF] = kind, 200
        if kind == 2:
            s.put(div + 0xC, r.choice([d for d in live if d != div]))
        else:
            m[div + 0xC], m[div + 0xD] = r.randrange(40), r.randrange(40)
        if r.random() < 0.6:
            m[div + 0xC], m[div + 0xD] = (min(39, max(0, m[div + k] + r.randrange(-4, 5))) for k in (2, 3)) if kind != 2 else (m[div + 0xC], m[div + 0xD])
        m[div + 4], m[div + 5] = (0xFF, 0xFF) if r.random() < 0.6 else (r.randrange(40), r.randrange(40))
        m[div + 0x14] = r.choice((0, 10, 40, 90))
        s.put(div + 8, r.choice((0, 50, 5000, 5000, 5000)))
        for q in range(0x7FC, 0x7FC + 256 * 13, 13):
            m[q + 11] = r.randrange(r.choice((20, 100)))
        for i in range(8):
            s.put(mm.QUEUE + 2 * i, r.choice((0, live[0])))
        into = r.randrange(2)
        machine.mu.mem_write(machine.D, bytes(m))
    else:
        for q in s.chain(div):
            if r.random() < 0.5:
                s.put(q + 3, r.randrange(1, 12))
        if r.random() < 0.3:                                   # alone in the army
            for d in live:
                if d != div and s.number(d) // 8 == n // 8:
                    s.unmark(d)
            m[div + 0x15] |= 1
        args = r.choice((10, 50, 100)), r.choice((1, 3, 10, 20)), r.choice((10, 15, 30)), r.randrange(2)
        machine.mu.mem_write(machine.D, bytes(m))
    for seg, off in SCREEN:
        machine.mu.mem_write((machine.base + seg - 0x1000) * 16 + off, b"\xca\x02\x00" if (seg, off) == (0x27C4, 0x1346) else b"\xcb")
    if what in HOURLY:
        machine.call(*HOURLY[what])
        getattr(s, what)()
    elif what == "march":
        machine.call(0x42E6, 0x732, AX=into)
        s.march(div, into)
    else:
        machine.call(0x27C4, 0xB1C, stack=(1, args[3], args[2]), AX=args[0], DX=args[1], BX=div)
        s.casualties(div, *args[:3], bool(args[3]))
    got = machine.data()
    return [hex(a) for a in range(0xF800) if got[a] != s.m[a] and a not in IGNORE]


@unittest.skipUnless(t.DUMPS, "no memory dump")
class MovementModel(unittest.TestCase):
    def test_against_game_code(self):
        machine = t.Machine(t.DUMPS[0])
        for what in ("march", "casualties", *HOURLY):
            for seed in range(int(os.environ.get("MOVEMENT_CASES", 30))):
                with self.subTest(what=what, seed=seed):
                    self.assertEqual(compare(machine, seed, what), [])


if __name__ == "__main__":
    unittest.main()
