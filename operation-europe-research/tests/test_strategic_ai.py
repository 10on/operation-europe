"""scripts/strategic_ai.py against the game's own code in Unicorn (hub #95-#101): the decisions on random situations."""
import os
import struct
import sys
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import test_supply_model as ts
import test_movement_model as tm
import strategic_ai as ai
import order_model as om

WHAT = dict(army_turn=(0x2389, 0xB0E), division_turn=(0x2389, 0xB4C), rank_cities=(0x290A, 0x724), headquarters=(0x2AC2, 0x15F4), air=(0x2AC2, 0x8F8), spies=(0x2AC2, 0xA5A),
            officers_posts=(0x2AC2, 0xC3C), execute=(0x42DC, 6))
IGNORE = {*range(0xCFC6, 0xD046), *range(0xE846, 0xE946), *range(0xCA60, 0xCC20), *range(0x3EC8, 0x3EEC), *range(0xCED0, 0xCEFA), 0x2F9C}


def set_order(a, r, div, live, towns):
    """An order of any kind; the target is mostly near, so that preparation and work happen."""
    m, side = a.m, a.side
    kind = r.randrange(14)
    m[0x2F90] = m[0x2F91] = 0xFF
    m[0x5E:0x62] = struct.pack("<2H", *(r.random() < 0.2 for _ in range(2)))
    if a.w(0x5E + 2 * side):
        m[a.army + 0x10] |= 8                                  # led by hand the game asks the player
    m[div + 0xF] = r.choice((0, 0, 1, 1, 1, 2, 5, 199, 200, 201, 255, 255))
    m[div + 0x10:div + 0x14] = r.choice((b"\xff" * 4, bytes((r.randrange(40), r.randrange(40), 0, 255))))
    x, y = a.cell(div)
    near = r.choice([(x, y), *a.around_cell(x, y), *a.around_cell(x, y)] if r.random() < 0.8 else [(r.randrange(40), r.randrange(40))])
    if kind in (2, 9, 11, 12):
        other = r.choice([d for d in live if d != div and (a.number(d) // 32 == side) != (kind == 2)] or live)
        a.put(div + 0xC, other)
        if r.random() < 0.8 and a.side_at(*near) == 0xFF:
            a.unmark(other)
            m[other + 2], m[other + 3] = near
            m[other + 0x15] |= 4
            a.mark(other)
        if r.random() < 0.4:
            m[other + 0xE], m[other + 0xF] = 3, r.choice((0, 0, 1))
    else:
        m[div + 0xC], m[div + 0xD] = near
        cell = ai.bs.MAP + near[0] + 40 * near[1]
        if kind in (1, 8, 10) and r.random() < 0.9:
            c = r.choice(towns)
            m[cell] = m[cell] & 0xF0 | 1
            m[c + 0x15], m[c + 0x16] = near
            if r.random() < 0.8:
                m[c + 0x43] = m[c + 0x43] & 0xEF | (0x10 if (side == 0) == (kind == 1) else 0)
            if r.random() < 0.4:
                for i in range(6):
                    a.put(c + 0x26 + 5 * i, 0)
        elif kind == 5 and r.random() < 0.8:
            m[cell] |= 0x80 if side else 0x40
        elif kind in (6, 7) and r.random() < 0.8:
            m[cell] = m[cell] & 0xF0 | (5 if kind == 6 else 10)
    m[div + 0xE] = kind
    for d in {div, a.w(div + 0xC) if kind == 11 else div}:
        for q in a.chain(d):
            a.put(q + 5, r.choice((0, r.randrange(100))))
    if kind > 9:
        q = a.chain(div)[0] if isinstance(a.chain(div), list) else next(iter(a.chain(div)))
        m[q + 2] = r.choice([t for t in range(0x9E) if m[0x3336 + 13 * t] == 6] + [m[q + 2]])
    for g in (6, 8, 10):
        if r.random() < 0.1:
            a.put(div + g, 0)


def compare(machine, seed, what):
    m, r = ts.situation(machine, seed)
    a = om.Orders(m)
    live = [d for _, d in a.divisions()]
    side, group = r.randrange(2), r.randrange(4)
    m[0x43] = r.randrange(6)
    m[0x5A:0x62] = struct.pack("<4H", 0, 0, 0, 0) if r.random() < 0.8 else struct.pack("<4H", 0, 0, 1, 1)
    m[0x140], m[0x141] = r.randrange(2), r.randrange(2)
    if what == "army_turn" or what == "division_turn" and r.random() < 0.8:
        m[0x5E:0x62] = bytes(4)
    for g in range(8):
        m[0x784 + 17 * g] = m[0x784 + 17 * g] & 0xE0 | (4 if r.random() < 0.9 else 0) | 2 * (g % 4 == 0) | r.choice((0, 8, 8, 8)) | r.choice((0, 0x10))
    for d in live:
        m[d + 0x15] = m[d + 0x15] & 0xFC | (a.number(d) % 8 == 0) | 2 * (r.random() < 0.9)
        for q in a.chain(d):
            m[q + 12] = m[q + 12] & 0xFD | r.choice((0, 0, 2))
        kind = r.choice((0xFF, 0xFF, 0xFF, 0, 1, 2, 5, 8, 9, 12, 13))
        m[d + 0xE], m[d + 0xF] = kind, 0xFF
        if kind in (2, 9, 12):
            a.put(d + 0xC, r.choice(live))
        else:
            m[d + 0xC], m[d + 0xD] = r.randrange(40), r.randrange(40)
            c = r.choice([c for c in ai.CITIES if m[c]])
            if r.random() < 0.6:
                m[d + 0xC], m[d + 0xD] = a.town(c)
        full = r.random() < 0.6
        for i, n in enumerate(a.need(d)):
            a.put(d + 6 + 2 * i, n if full else r.randrange(n + 1))
    for q in range(0x7FC, 0x7FC + 256 * 13, 13):
        m[q + 11] = r.randrange(70)
        m[q + 12] &= 0x7 | 0x80
    towns = [c for c in ai.CITIES if m[c]]
    for c in towns:
        m[c + 0x43] = m[c + 0x43] & 0xDF | r.choice((0, 0x20, 0x20)) ^ r.choice((0, 0, 0, 0x10))
        for i in range(3):
            a.put(c + 0x1D + 2 * i, r.choice((0, 100, 3000)))
            a.put(c + 0x17 + 2 * i, r.choice((0, 100, 3000, 50000)))
    for x in range(0x20B6, 0x20B6 + 1600):
        m[x] = m[x] & 0x3F | (r.choice((0x40, 0x80, 0xC0)) if r.random() < 0.05 else 0)
    for s in range(2):
        p = 0x21A + 65 * s
        for i in range(3):
            a.put(p + 2 * i, r.randrange(60001))
        a.put(p + 0xC, r.choice((0, 5, 500))); a.put(p + 0xE, r.choice((0, 5, 60, 500))); a.put(p + 0x14, r.choice((0, 700, 5000)))
        a.put(p + 0x2D, r.choice((0, 3, 40))); a.put(p + 0x39, r.choice((0, 3, 40)))
        m[p + 0x3F] = 0xFF
        m[0x56 + s] = r.choice((0x18, 0x10, 8))
    m[0x47], m[0x4B] = r.choice((8, 12, 16, 17)), r.randrange(5)
    a.zones()
    for s in range(2):
        m[0x62] = s
        a.rank_cities()
        if r.random() < 0.3:
            order = a.priorities(); r.shuffle(order)
            for i, c in enumerate(order):
                a.put(0x2052 + 2 * (21 * s + i), c)
    m[0x62], m[0x66], m[0x68:0x6A] = side, group, struct.pack("<H", 0x774 + 17 * (4 * side + group))
    a.put(0x64, 0x21A + 65 * side)
    units = [d for d in a.army_divisions(group) if a.alive(d)] or [d for d in live if a.number(d) // 32 == side]
    div = r.choice(units)
    group = a.number(div) // 8 % 4
    m[0x66] = group; a.put(0x68, 0x774 + 17 * (4 * side + group)); a.put(0x6C, div); m[0x6A] = a.number(div) % 8
    for g in range(4):
        for i, goal in enumerate(a.goals(g)):
            c = r.choice(towns)
            m[goal:goal + 3] = bytes((*a.town(c), r.choice((0xFF, a.owner(c) == side, a.owner(c) == side, r.randrange(2)))))
            if r.random() < 0.1:
                m[goal:goal + 3] = bytes((r.randrange(40), r.randrange(40), 2))
    if what == "division_turn" and r.random() < 0.9:           # most of the divisions which decide are free to do it
        m[div + 0xE] = 0xFF
        m[0x5E:0x62] = bytes(4)
        m[0x784 + 17 * (4 * side + group)] |= 0xC
        for d in live:
            m[d + 0x15] |= 2
    for i in range(3):
        a.put(0x6E + 2 * i, a.post(side, i + 1))
    a.put(0x74, a.leader(side, group))
    if what == "execute":
        set_order(a, r, div, live, towns)
    for i in range(8):
        a.put(ai.mm.QUEUE + 2 * i, r.choice((0, r.choice(live))))
    for p in range(0x29C, 0x29C + 40 * 31, 31):
        if m[p + 0x12] != 0xFF:
            m[p + 0x1E] = m[p + 0x1E] & 7 | r.choice((0, 0, 0, 0x40))
            m[p + 0x1C] = m[p + 0x1C] & 7 | r.choice((0, 0, 0, 8))
            m[p + 0x16] = r.randrange(1, 99)
    machine.mu.mem_write(machine.D, bytes(m))
    for seg, off in ((0, 0x4052), (0xD65, 0x1B0), (0xA8E, 0x5C)):         # no sound and pauses: the driver behind INT 66h does not run here
        machine.mu.mem_write((machine.base + seg) * 16 + off, b"\xcb")
    machine.mu.mem_write(machine.base * 16 + 0x4066, b"\x31\xc0\xcb")              # no key pressed
    before = bytes(m)
    machine.call(*WHAT[what])
    if what == "headquarters":
        a.rank_cities = lambda: None
        m[0x5E + 2 * side] = 0
        a.headquarters_turn()
        m[0x5E:0x62] = before[0x5E:0x62]
    else:
        getattr(a, what)()
    a.save()
    got = machine.data()
    compare.m = m
    compare.changed = sum(got[i] != before[i] for i in range(0xC000))
    return [hex(i) for i in range(0xF800) if got[i] != m[i] and i not in IGNORE]


@unittest.skipUnless(t.DUMPS, "no memory dump")
class StrategicAI(unittest.TestCase):
    def test_against_game_code(self):
        machine = t.Machine(t.DUMPS[0])
        for what in WHAT:
            for seed in range(int(os.environ.get("AI_CASES", 25))):
                with self.subTest(what=what, seed=seed):
                    self.assertEqual(compare(machine, seed, what), [])


if __name__ == "__main__":
    unittest.main()
