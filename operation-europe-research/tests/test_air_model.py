"""scripts/air_model.py against the game's own code in Unicorn: random strikes, landings, air supply and agents' missions.
All of DGROUP below 0xF800 must come out equal. More cases: AIR_CASES=200 (per kind) python -m unittest tests.test_air_model"""
import os
import struct
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import test_supply_model as ts
import air_model as am
import game_rng as gr

CASES = int(os.environ.get("AIR_CASES", 60))
AIR = "strike_division", "strike_city", "airborne", "supply_division", "supply_city"
SPECIAL = tuple(f"special_{k}" for k in range(8))
# Screen, sound, delays and message windows. 412c:000c (text from a file) returns an empty string instead.
STUBS = ((0x1F43, 0xE0), (0x1F43, 0x1AC), (0x1A8E, 0xC), (0x1A8E, 0x4C), (0x1D65, 0xFE), (0x1D65, 0x32), (0x1D65, 0x60), (0x1D65, 0x1B0), (0x2389, 0x11A),
         (0x2707, 0x672), (0x2707, 0x3E4), (0x2707, 0x9B2), (0x2707, 0xB76), (0x2707, 0x2E2), (0x2707, 0x7EC), (0x2707, 0x91A), (0x2707, 0xB00), (0x27C4, 0x744), (0x27C4, 0x860), (0x25C4, 0xF7C), (0x25C4, 0x87E),
         (0x25C4, 0x1408), (0x1541, 0x11E))        # the scroll of the casualty window (same cell, no rule depends on it), a wait for a key
# With a side shown the game's scroll code (25c4:135e, 1270, 111e) runs and only what paints the screen is stubbed.
PAINT = (0x2707, 0x15A), (0x25C4, 0x10B2), (0x25C4, 0x43E), (0x25C4, 0xE04), (0x25C4, 0x1054), (0x1000, 0x3BC5), (0x25C4, 0x54A), (0x25C4, 0xFF8)
EMPTY_TEXT = 0x79B7
# the work area of the C library's sprintf (1480:0b9a), which formats the message texts
IGNORE = {*range(0x3EC8, 0x3EEC)}


def put(m, a, v):
    m[a:a + 2] = struct.pack("<H", v & 0xFFFF)


def free_division(a, r, side):
    """An empty slot of the side, prepared for a landing, and free battalion records marked for it."""
    m = a.m
    d = r.choice(a.side_divisions(side))
    if m[d + 0x15] & 4:
        a.unmark(d)
    used = {q for x in range(0x14FC, 0x14FC + 64 * 22, 22) if x != d for q in a.chain(x)}
    a.put(d, 0)
    m[d + 0x15] = 0x10
    pool = [q for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13) if q not in used]
    donors = [q for q in used if (q - 0x7FC) // 0x680 == side]
    for q in r.sample(pool, min(len(pool), r.randrange(1, 7))):
        a.put(q, 0)
        m[q + 2] = m[r.choice(donors) + 2]
        a.put(q + 3, r.choice((r.randrange(1, 12), r.randrange(1, 100), r.randrange(100, 900))))
        a.put(q + 5, r.randrange(20))
        m[q + 0xC] = 0x10 | r.randrange(2)
    army = 0x774 + 17 * (a.number(d) // 8)
    m[army + 0x10] = m[army + 0x10] & 0xFB | r.choice((0, 4, 4, 4, 4, 4))
    return d


def situation(machine, seed, what):
    m, r = ts.situation(machine, seed)
    a = am.Air(m)
    live = [d for _, d in a.divisions()]
    m[0x43] = r.randrange(6)
    m[0x47] = r.randrange(24)
    m[0x48] = r.choice((0,) * 9 + (1, 1, 1, 2, 3, 5))
    m[0x4B] = r.randrange(5)
    m[0x5A:0x62] = struct.pack("<4H", 0, 0, r.randrange(2), r.randrange(2))
    m[0x56], m[0x57] = 0x18, 0x18
    m[am.VIEW], m[am.VIEWER] = 0xFF, 0xFF
    for g in range(8):
        m[0x784 + 17 * g] = m[0x784 + 17 * g] & 0xF9 | (6 if g % 4 == 0 else 4)
    if what == "airborne" and r.random() < 0.6:
        m[0x48] = r.randrange(2)
    heads = {min(d for d in live if a.number(d) // 8 == g) for g in {a.number(d) // 8 for d in live}}
    for d in live:
        m[d + 0x15] = m[d + 0x15] & 0xFE | (d in heads)
        if r.random() < 0.6:
            m[d + 0x15] |= 0x20
        for q in a.chain(d):
            m[q + 12] = m[q + 12] & 0xFD | r.choice((0, 2))
    for p in range(0x29C, 0x29C + 40 * 31, 31):
        if m[p + 0x12] != 0xFF and r.random() < 0.5:           # able officers: the missions succeed more often
            for k in (0x13, 0x14, 0x15, 0x16, 0x1B):
                m[p + k] = r.randrange(70, 100)
    towns = [c for c in ts.CITIES if m[c] and m[c + 0x15] < 40 and m[c + 0x16] < 40]
    for c in towns:
        cell = am.bs.MAP + m[c + 0x15] + 40 * m[c + 0x16]
        m[cell] = m[cell] & 0xF0 | 1
        m[c + 0x23] = r.randrange(100)
        m[c + 0x43] = m[c + 0x43] & 0xEF | r.choice((0, 0x10))
        for q in range(c + 0x25, c + 0x43, 5):
            m[q] = r.randrange(60)
            a.put(q + 1, r.choice((0, 3, 60, 500)))
            a.put(q + 3, r.randrange(9))
        for i in range(3):
            a.put(c + 0x17 + 2 * i, r.choice((0, 100, 30000, 59000, 60000, r.randrange(60000))))

    def target(side, city):
        """A cell for the air force of `side`: a city, or a division (mostly of the other side)."""
        if city:
            return a.town(r.choice(towns))
        foes = [d for d in live if m[d + 0x15] & 4 and (a.number(d) // 32 != side) == (r.random() < 0.85)]
        return a.cell(r.choice(foes or live))

    main = r.randrange(2)
    for side in range(2):
        s = am.RECORD(side)
        for i in range(3):
            a.put(s + 2 * i, r.choice((0, 3000, 60000, r.randrange(60001))))
        for off in (0xC, 0xE, 0x10, 0x12):
            a.put(s + off, r.choice((0, 5, 100, 500)))
        a.put(s + 0x14, r.choice((0, 700, 5000)))
        m[s + 0x16] = r.randrange(100)
        a.put(s + 0x25, 0); a.put(s + 0x2D, 0); a.put(s + 0x39, 0)
        m[s + 0x3F] = 0xFF
    air = [side for side in range(2) if side == main or r.random() < 0.3]
    ys, aim = [], None
    for side in air if what in AIR else ():
        s = am.RECORD(side)
        kinds = {what} if side == main else set(r.sample(AIR, r.randrange(1, 4)))       # the other side: anything
        planes = lambda: r.choice((1, 2, 5, r.randrange(1, 40), r.randrange(10, 120), r.randrange(10, 120), r.randrange(100, 1000), r.randrange(100, 1000)))
        delay = lambda: (r.choice((1,) * 16 + (2, 0)), r.choice((0, 1, 2, 7, 7, 7)))
        if kinds & {"strike_division", "strike_city"}:
            x, y = target(side, "strike_city" in kinds)
            if r.random() < 0.05:                              # nobody there any more
                x, y = r.randrange(40), r.randrange(40)
            m[s + 0x23], m[s + 0x24] = x, y
            a.put(s + 0x25, planes())
            m[s + 0x27], m[s + 0x28] = delay()
            ys.append(y)
        if "airborne" in kinds:
            slot = free_division(a, r, side)
            if r.random() < 0.03:                              # no slot is marked (1f43:0c9c still says yes)
                m[slot + 0x15] = 0
            x, y = r.randrange(40), r.randrange(40)
            roll = r.random()
            if roll < 0.2:
                own = [c for c in towns if a.owner(c) == side]
                x, y = a.town(r.choice(own if own and r.random() < 0.7 else towns))
            elif roll < 0.4:
                x, y = target(side, False)
            elif roll < 0.55:                                  # a minefield
                m[am.bs.MAP + x + 40 * y] |= r.choice((0x40, 0x80, 0xC0))
            if roll >= 0.2 and r.random() < 0.9:               # fit for a landing
                cell = am.bs.MAP + x + 40 * y
                if m[cell] & 15 != 1:
                    m[cell] = m[cell] & 0xF0 | r.choice((2, 3, 4, 7, 9))
            if r.random() < 0.1:                               # nowhere to step aside
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        if (dx or dy) and 0 <= x + dx < 40 and 0 <= y + dy < 40:
                            m[am.bs.MAP + x + dx + 40 * (y + dy)] |= 0xC0
            m[s + 0x29], m[s + 0x2A] = x, y
            a.put(s + 0x2B, r.choice((100, 900, 6000)))
            a.put(s + 0x2D, planes())
            m[s + 0x2F], m[s + 0x30] = delay()
            ys.append(y)
        if kinds & {"supply_division", "supply_city"}:
            x, y = target(side, "supply_city" in kinds)
            if "supply_division" in kinds and r.random() < 0.8:
                own = [d for d in live if m[d + 0x15] & 4 and a.number(d) // 32 == side]
                x, y = a.cell(r.choice(own or live))
                d = a.division_at(x, y)
                for i, n in enumerate(a.need(d)):
                    a.put(d + 6 + 2 * i, r.choice((0, n // 2, n, min(n + 500, 0xFFFF), r.randrange(n + 1))))
            m[s + 0x31], m[s + 0x32] = x, y
            for i in range(3):
                a.put(s + 0x33 + 2 * i, r.choice((0, 3000, 15000, 30000, 60000, r.randrange(60001))))
            a.put(s + 0x39, planes())
            m[s + 0x3B], m[s + 0x3C] = delay()
            ys.append(y)
        if side == main:
            aim = ys[0 if what.startswith("strike") else -1]
    y = aim if aim is not None else r.choice(ys or [0])
    put(m, am.VIEW_X, r.randrange(-4, 30))
    put(m, am.VIEW_Y, y - r.choice((4, 5, 6, 7) * 8 + (2, 9, 10, 11, 12, 0, 20)))

    if what in ("special_4", "special_7"):                     # these missions reset the picture of the map
        m[am.VIEW], m[am.VIEWER] = r.choice((0, 1, 0xFF)), r.choice((0, 1, 0xFF))
    if what in SPECIAL:
        for side in range(2):
            p = am.RECORD(side) + 0x3D
            kind = int(what[-1]) if side == main else r.choice((0xFF, 0xFF, 0xFF, r.randrange(8)))
            if kind == 0xFF:
                continue
            foes = [d for d in live if m[d + 0x15] & 4 and a.number(d) // 32 != side]
            if kind in (0, 2, 3, 6):
                other = [c for c in towns if a.owner(c) != side]
                goal = r.choice(other if other and r.random() < 0.85 else towns)
            else:
                heads = [d for d in foes if m[d + 0x15] & 1]
                chief = a.army_division(1 - side)
                goal = r.choice(foes)
                if kind == 5:
                    goal = chief if chief and r.random() < 0.7 else r.choice(heads or foes) if r.random() < 0.95 else goal
                if r.random() < 0.85:
                    m[goal + 0x15] |= 0x20
                if r.random() < 0.05:
                    m[goal + 0x15] &= 0xFB
            a.put(p, goal)
            if r.random() < 0.02:
                kind = r.randrange(8, 255)                     # not a mission: struck out
            m[p + 2], m[p + 3] = kind, r.choice((1, 1, 1, 1, 1, 1, 1, 2, 6))
            officer = a.post(side, 2)
            if r.random() < (0.95 if what == "special_5" else 0.7):
                for k in (0x13, 0x14, 0x15, 0x16, 0x1B):
                    m[officer + k] = r.randrange(75, 100)
        if r.random() < (0.95 if what == "special_5" else 0.8):      # a low first roll: most missions succeed
            while True:
                state = r.getrandbits(32)
                if gr.GameRng(state).random(100) < 6:
                    break
            m[gr.STATE_DS:gr.STATE_DS + 4] = struct.pack("<I", state)
            a.rng.state = state
    return a, r


def observe(a, seen):
    """Notes what the model did: the content of a case."""
    def wrap(name, label):
        f = getattr(a, name)

        def g(*args):
            before = bytes(a.m[:0xC000])
            out = f(*args)
            tag = label(args, out) if a.m[:0xC000] != before else None
            if tag:
                seen.add(tag)
            return out
        setattr(a, name, g)

    wrap("casualties", lambda args, out: a.flying_tag and "strike_division")
    wrap("raid_city", lambda args, out: a.flying_tag and "strike_city")
    wrap("land_division", lambda args, out: "airborne_landed" if out else "airborne_lost")
    wrap("cancel_landing", lambda args, out: "airborne_prepared_gone")
    wrap("deliver_to", lambda args, out: "supply_city" if args[1] < 0x1FD0 and args[1] >= 0x1A7C else "supply_division")
    for k, name in enumerate(("raid_on_city", "raid_on_division", "sabotage_city", "cut_radio_of_city", "cut_radio_of_division",
                              "kill_commanders", "watch_city", "watch_division")):
        wrap(name, lambda args, out, k=k: f"special_{k}")
    bomb = a.bomb

    def bombing_run(*args):
        a.flying_tag = True
        bomb(*args)
        a.flying_tag = False
    a.bomb, a.flying_tag = bombing_run, False


def patch(machine, seg, off, code=b"\xcb"):
    machine.mu.mem_write((machine.base + seg - 0x1000) * 16 + off, code)


def compare(machine, seed, what, shown=False):
    a, r = situation(machine, seed, what)
    m = a.m
    if shown:
        m[0x5A:0x5E] = struct.pack("<2H", *r.choice(((1, 0), (0, 1), (1, 1))))
        put(m, am.VIEW_Y, r.randrange(-4, 30))
    machine.mu.mem_write(machine.D, bytes(m))
    for seg, off in STUBS:
        patch(machine, seg, off)
    for seg, off in PAINT if shown else ():
        patch(machine, seg, off)
    patch(machine, 0x412C, 0xC, b"\xb8" + struct.pack("<H", EMPTY_TEXT) + b"\xcb")
    before = bytes(m)
    machine.call(*((0x1E8E, 0xAE4) if what in SPECIAL else (0x1F43, 0x1452)))
    seen = set()
    observe(a, seen)
    a.special_hour() if what in SPECIAL else a.air_hour()
    got = machine.data()
    compare.changed = got[:0xC000] != before[:0xC000]
    compare.seen = seen
    # With a side shown a lost radio also resets the picture of the map (27c4:0d75, DS:0x2F90/91), which
    # movement_model.casualties leaves out; those two bytes are display state and are compared only when nothing is shown.
    skip = IGNORE | ({am.VIEW, am.VIEWER} if shown else set())
    return [hex(i) for i in range(0xF800) if got[i] != a.m[i] and i not in skip]


@unittest.skipUnless(t.DUMPS, "no memory dump")
class AirModel(unittest.TestCase):
    def run_kinds(self, kinds, cases, shown=False):
        machines = [t.Machine(p) for p in t.DUMPS]
        total = Counter()
        for what in kinds:
            for seed in range(cases):
                with self.subTest(what=what, seed=seed, shown=shown):
                    machine = machines[seed % len(machines)]
                    self.assertEqual(compare(machine, seed, what, shown)[:12], [])
                    total[what, "cases"] += 1
                    total[what, "changed"] += compare.changed
                    total.update((what, tag) for tag in compare.seen)
        if os.environ.get("AIR_STATS"):
            for key in sorted(total):
                print(*key, total[key], file=sys.stderr)
        return total

    def test_air_hour(self):
        self.run_kinds(AIR, CASES)

    def test_special_hour(self):
        self.run_kinds(SPECIAL, CASES)

    def test_shown_side(self):
        self.run_kinds(AIR + SPECIAL, max(CASES // 6, 1), shown=True)


if __name__ == "__main__":
    unittest.main()
