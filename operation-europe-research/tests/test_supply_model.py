"""scripts/supply_model.py against the game's own code in Unicorn (hub #91): random divisions, stocks, orders, fatigue."""
import os
import random
import struct
import sys
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import supply_model as sm

CITIES = range(0x1A7C, 0x1A7C + 21 * 0x44, 0x44)
# Drawing, sound and delay functions reached by a transfer: they return at once.
SCREEN = (0x1D65, 0x1B0), (0x1A8E, 0x5C), (0x2389, 0x0E), (0x15A8, 0x1B4), (0x1D92, 0x88), (0x1D92, 0x78), (0x25C4, 0xF7C), (0x30B3, 0x96E), (0x30B3, 0x9E6)
SCRATCH = {*range(0xCED0, 0xCEFA), 0x2F9C, 0x3EEA, 0x3EEB, *range(0xCA60, 0xCC20), *range(0xE846, 0xE946), *range(0xCFC6, 0xD046), *range(0xC756, 0xC76A), *range(0xD9C6, 0xE006)}  # window of the transfer, screen flags


def situation(machine, seed):
    r = random.Random(seed)
    m = machine.reset()
    t.scramble(m, r)
    m[0x5A:0x62] = bytes(8) if seed % 2 else bytes(4) + struct.pack("<HH", 1, 0)
    for n in range(64):
        u = 0x14FC + 22 * n
        if m[u + 0x15] & 4 and m[u + 2] > 39:                  # scramble took it off the map
            while True:
                x, y = r.randrange(40), r.randrange(40)
                if not m[0x20B6 + x + 40 * y] & 0x30:
                    break
            m[u + 2], m[u + 3] = x, y
            m[0x20B6 + x + 40 * y] |= 0x20 if n >= 32 else 0x10
        m[u + 0x15] = m[u + 0x15] & 0xDD | r.choice((0, 2, 0x20, 0x22))
        m[u + 0xE], m[u + 0xF] = r.choice((0xFF, 0, 1, 3, 13)), r.choice((0, 5, 99, 100, 200, 255))
        m[u + 0x12], m[u + 0x13] = r.choice((0xFF, 0, 13)), r.randrange(256)
        for f in (6, 8, 10):
            struct.pack_into("<H", m, u + f, r.choice((0, 1, 60, 5000)))
    for q in range(0x7FC, 0x7FC + 256 * 13, 13):
        m[q + 9], m[q + 10], m[q + 11] = r.randrange(100), r.randrange(100), r.choice((0, 50, 79, 85, 99, r.randrange(100)))
    for g in range(8):
        m[0x784 + 17 * g] = m[0x784 + 17 * g] & 0xF7 | r.choice((0, 8))
    m[0x4B] = r.randrange(5)
    return m, r


def ask(s, r, live):
    """Requests of both kinds on the way and in the queue, divisions waiting for formation or for their date."""
    m = s.m
    m[0x5A:0x62], m[0x48] = bytes(4) + struct.pack("<HH", *r.choice(((0, 0), (1, 0), (0, 1)))), r.randrange(6)
    s.zones()
    m[0x1FA:0x21A] = b"".join(struct.pack("<H", r.random() < 0.4) for _ in range(16))
    towns = [c for c in CITIES if m[c]]
    record = lambda kind: struct.pack("<HBB", r.choice(towns), r.randrange(60) if kind < 2 else r.randrange(6), kind)
    for side in range(2):
        now = 0x142 + 13 * side
        m[now:now + 13] = record(r.choice((0, 1, 2, 0xFF))) + bytes([r.choice((1, 1, 2, 9))]) + struct.pack(
            "<HHHBB", r.choice((0, 1, 1)), r.choice((0, 1, 1)), r.choice((0, 1, 1)), r.randrange(80), r.randrange(80))
        for i in range(3):
            m[0x231 + 65 * side + 4 * i:0x235 + 65 * side + 4 * i] = record(r.choice((0, 1, 2, 0xFF)))
        m[0x56 + side] = r.choice((0, 0x20))
        own = [d for d in live if s.number(d) // 32 == side]
        for d, flag in zip(r.sample(own, 3), (8, 0x40, 0x40)):
            m[d + 0x15] = flag
            for q in list(s.chain(d)):
                m[q + 12] = flag if flag == 8 else 0x20
            if flag == 8:
                s.put(d, 0)
        for g in range(4 * side, 4 * side + 4):
            m[0x784 + 17 * g] = m[0x784 + 17 * g] & 0xFB | r.choice((0, 4, 4))
    for c in towns:
        for q in range(c + 0x25, c + 0x43, 5):
            m[q], n = r.randrange(60), r.choice((0, 5, 60, 99))
            s.put(q + 1, n)


def deal(s, r, div, live, what):
    """Two units (or a unit and a garrison) beside each other and a random split of everything they have."""
    m, side = s.m, s.number(div) // 32
    m[0x62] = side
    for d in live:
        for i in range(3):
            s.put(d + 6 + 2 * i, r.choice((0, r.randrange(60001), r.randrange(3000))))
    if what == "who":
        for g in range(8):
            m[0x784 + 17 * g] = 6 if g % 4 == 0 else 4
        for d in live:
            m[d + 0x15] = m[d + 0x15] & 0xFE | (s.number(d) % 8 == 0) | 2 * (r.random() < 0.7)
        return None
    kin = [d for d in live if s.number(d) // 32 == side and d != div and s.kind(d) == s.kind(div)]
    city, other = (r.choice([c for c in CITIES if m[c]]), 0) if what == "with_city" else (0, r.choice(kin))
    for q in range(city + 0x25, city + 0x43, 5) if city else ():
        c = r.randrange(60)
        m[q] = c
        s.put(q + 1, r.choice((0, 1, r.randrange(3 * s.w(0x3130 + 2 * m[0x3336 + 13 * c]) + 1))))
        s.put(q + 3, r.randrange(9))
    if city:
        for i in range(3):
            s.put(city + 0x17 + 2 * i, r.choice((0, 60000, r.randrange(60000))))
    table, rest = s.pool(div, city, other)
    room = 6 - len(rest) if city else 6
    while True:
        parts = [[], []]
        for kind, (n, *_) in table.items():
            k = r.choice((0, n, r.randrange(n + 1)))
            parts[0].append((kind, k)); parts[1].append((kind, n - k))
        parts = [[b for b in p if b[1] or r.random() < 0.2] for p in parts]
        if len(parts[0]) <= 6 and len(parts[1]) <= room and any(b[1] for b in parts[0]) and (city or any(b[1] for b in parts[1])):
            break
        if len(table) > 9 or r.random() < 0.02:                # too many kinds for two units
            return None
    for p in parts:
        r.shuffle(p)
    return city, other, *parts


def compare(machine, seed, what):
    m, r = situation(machine, seed)
    s = sm.Computer(m)
    live = [d for _, d in s.divisions()]
    div = r.choice(live)
    s.put(0x6C, div)
    if what in ("city", "other"):
        side = s.number(div) // 32
        m[0x5A:0x62], m[0x62] = bytes(8), side
        for d in live:
            for i, n in enumerate(s.need(d)):
                s.put(d + 6 + 2 * i, r.choice((0, n, r.randrange(n + 1))) if n < 60000 else 0)
        for c in CITIES:
            for i in range(3):
                s.put(c + 0x17 + 2 * i, r.choice((0, 60000, r.randrange(60000), r.randrange(3000))))
                s.put(c + 0x1D + 2 * i, r.choice((0, 1000, r.randrange(6000))))
        pool = [c for c in CITIES if m[c]] if what == "city" else [d for d in live if s.number(d) // 32 == side and d != div]
        give = r.choice(pool)
    elif what in ("with_city", "with_unit", "who"):
        plan = deal(s, r, div, live, what)
    elif what in ("reserves", "refill", "ask"):
        ask(s, r, live)
        side = m[0x62] = r.randrange(2)
        s.put(0x64, 0x21A + 65 * side)
        for g in range(8):
            m[0x784 + 17 * g] = 6 if g % 4 == 0 else r.choice((0, 4))
        for d in live:
            m[d + 0x15] = 4 | (s.number(d) % 8 == 0) | 2 * (r.random() < 0.8)
        for c in CITIES:
            if m[c] and r.random() < 0.5:                      # a unit beside the city, of its garrison's types
                m[c + 0x43] = r.randrange(5) | 0x10 * side | r.choice((0, 0x20))
                d = r.choice([d for d in live if s.number(d) // 32 == side])
                m[0x20B6 + m[d + 2] + 40 * m[d + 3]] &= 0xCF
                m[d + 2], m[d + 3] = max(m[c + 0x15] - 1, 0), m[c + 0x16]
                s.mark(d)
                for q, g in zip(s.chain(d), range(c + 0x25, c + 0x43, 5)):
                    m[g] = m[q + 2]
                    s.put(q + 3, r.randrange(s.w(0x3130 + 2 * s.cat(q)) + 1))
    elif what in ("requests", "scheduled"):
        ask(s, r, live)
    machine.mu.mem_write(machine.D, bytes(m))
    for seg, off in SCREEN:
        machine.mu.mem_write((machine.base + seg - 0x1000) * 16 + off, b"\xcb")
    if what == "upkeep":
        machine.call(0x21E5, 0x606); s.upkeep()
    elif what == "day":
        machine.call(0x1E47, 0x3A); s.day_income()
    elif what == "fuel":
        machine.call(0x42E6, 0x2E4); s.move_fuel(div)
    elif what == "can_move":
        return [] if bool(machine.call(0x42E6, 0x288)) == s.can_move(div) else ["result"]
    elif what == "hours":
        return [] if machine.call(0x41F4, 0xC76) & 255 == s.transfer_hours(div) else ["result"]
    elif what == "zones":
        machine.call(0x2270, 0xD8E); s.zones()
    elif what == "requests":
        machine.call(0x2270, 0x8E0); s.requests()
    elif what == "scheduled":
        machine.call(0x2270, 0xC32); s.scheduled()
    elif what in ("reserves", "refill", "ask"):
        machine.call(0x2AC2, dict(reserves=0x93C, refill=0x1494, ask=0x13CA)[what]); getattr(s, what)()
    elif what == "who":
        n = machine.call(0x30B3, 0xBD2, AX=m[0x62], BX=0xCFC6) & 255
        a = [struct.unpack_from("<H", machine.data(), 0xCFC6 + 2 * i)[0] for i in range(n)]
        n = machine.call(0x30B3, 0xCAE, AX=0xCFC6, BX=div) & 255
        b = [struct.unpack_from("<H", machine.data(), 0xCFC6 + 2 * i)[0] for i in range(n)]
        return [] if (a, b) == (s.candidates(m[0x62]), s.partners(div)) else ["result", a, b, s.candidates(m[0x62]), s.partners(div)]
    elif what in ("with_city", "with_unit"):
        if not plan:
            return []
        city, other, first, second = plan
        machine.call(0x30B3, 0xD5C)
        n = machine.call(0x30B3, 0x14E6, AX=city, BX=div) if city else machine.call(0x30B3, 0x156C, AX=other, BX=div)
        kinds = list(s.pool(div, city, other)[0])
        for i, (kind, k) in enumerate([*first, *second]):      # the player's choice, as 30b3:1616 writes it
            machine.mu.mem_write(machine.D + 0xCBDE + 5 * i, struct.pack("<BHH", kind, k, 0))
        machine.call(0x30B3, 0x1B4E, stack=(n & 255,), AX=len(first), DX=len(second) if other else 0, BX=len(second) if city else 0)
        s.reorganize(div, first, second, city, other)
        if n & 255 != len(kinds):
            return ["kinds"]
    elif what == "city":
        machine.call(0x41F4, 0xBDA, AX=give, BX=div); s.transfer(div, city=give)
    else:
        machine.call(0x41F4, 0xB22, AX=give, BX=div); s.transfer(div, other=give)
    got = machine.data()
    return [hex(a) for a in range(0xF800) if got[a] != s.m[a] and a not in SCRATCH]


@unittest.skipUnless(t.DUMPS, "no memory dump")
class SupplyModel(unittest.TestCase):
    def test_against_game_code(self):
        machine = t.Machine(t.DUMPS[0])
        for what in ("upkeep", "day", "fuel", "can_move", "hours", "city", "other", "zones", "requests", "scheduled", "who", "with_city", "with_unit", "reserves", "refill", "ask"):
            for seed in range(int(os.environ.get("SUPPLY_CASES", 30))):
                with self.subTest(what=what, seed=seed):
                    self.assertEqual(compare(machine, seed, what), [])


if __name__ == "__main__":
    unittest.main()
