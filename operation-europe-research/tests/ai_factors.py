"""What do the decisions of the computer in main.exe depend on (hub #99, #100, #107, #108)? The game's own code decides in Unicorn twice:
on a random situation and on the same one with a single value changed. Counts the situations with another decision.

  python tests/ai_factors.py strategy 100 [out.json]
  python tests/ai_factors.py battle 100 [out.json]      # also the exchange of the sides"""
import json
import random
import struct
import sys

import mirror_sides as ms
import test_strategic_ai as ts
import test_tactical_battle as tt
from test_strategic_ai import t

W = ms.W
FACTORS = {"nothing (control)": {}, "campaign DS:0x43": {0x43: lambda v: (v + 1) % 6}, "year DS:0x44": {0x44: lambda v: 5 - v % 5}, "month DS:0x45": {0x45: lambda v: v % 12 + 1},
           "day DS:0x46": {0x46: lambda v: v % 28 + 1}, "hour DS:0x47 (12 -> 22)": {0x47: lambda v: 12}, "weather DS:0x48": {0x48: lambda v: (v + 2) % 6},
           "difficulty DS:0x4B": {0x4B: lambda v: 0 if v > 2 else 4}, "generator DS:0xC6F4": {0xC6F4: lambda v: v ^ 0x5A}}


def put(m, a, v):
    m[a:a + 2] = struct.pack("<H", v & 0xFFFF)


def each(first, count, size, at, change):
    def run(m):
        for a in range(first, first + count * size, size):
            change(m, a + at)
    return run


def strength(m, a):
    if a < 0x7FC + 128 * 13:                                   # the Axis only
        put(m, a, W(m, a) // 4)


def own(m):                                                    # the first city of the list of the side changes hands
    c = W(m, 0x2052 + 42 * m[0x62])
    if c:
        m[c + 0x43] ^= 0x10


def commander(m):
    for p in range(0x29C + 0x26C * m[0x62], 0x29C + 0x26C * m[0x62] + 620, 31):
        if m[p + 0x1E] & 7 == 1:
            m[p + 0x1E] |= 0x80


def headquarters(m):
    d = W(m, 0x6C)
    m[d + 0x15] &= 0xFB


SITUATIONS = {
    "stance DS:0x140 (attack - defence)": lambda m: m.__setitem__(slice(0x140, 0x142), bytes(1 - v for v in m[0x140:0x142])),
    "skills of all officers": each(0x29C, 40, 31, 0x13, lambda m, a: m.__setitem__(slice(a, a + 4), bytes(5 if v > 50 else 95 for v in m[a:a + 4]))),
    "strength of the Axis / 4": each(0x7FC, 256, 13, 3, strength), "morale of all regiments": each(0x7FC, 256, 13, 9, lambda m, a: m.__setitem__(a, 5 if m[a] > 50 else 95)),
    "fatigue 95 everywhere": each(0x7FC, 256, 13, 11, lambda m, a: m.__setitem__(a, 95)), "stocks of divisions = 0": each(0x14FC, 64, 22, 6, lambda m, a: m.__setitem__(slice(a, a + 6), bytes(6))),
    "last day of the campaign (hour 12)": lambda m: m.__setitem__(slice(0x44, 0x48), {0: b"\0\6\x16\x0C", 1: b"\2\7\5\x0C"}.get(m[0x43], b"\5\5\7\x0C")),
    "balance of power DS:0x26F6 reversed": lambda m: [put(m, a, -W(m, a)) for a in range(0x26F6, 0x26F6 + 200, 2)],
    "the first city of the list changes hands": own, "the front commander falls ill": commander, "the division on turn is destroyed": headquarters,
    "all commanders of armies are gone": lambda m: [m.__setitem__(p + 0x1E, 0x80) for p in range(0x29C, 0x29C + 40 * 31, 31) if m[p + 0x1E] & 6]}
FACTORS.update(SITUATIONS)


def strategy(cases):
    machine, out = t.Machine(t.DUMPS[0]), {}
    for what in ("rank_cities", "army_turn", "division_turn", "headquarters", "execute"):
        row = out[what] = {f: 0 for f in FACTORS}
        for seed in range(cases):
            state, call = [], machine.call
            machine.call = lambda *a, **k: (state.append(machine.data()), call(*a, **k))[1]
            try:
                ts.compare(machine, seed, what)
            except RuntimeError:
                continue
            finally:
                machine.call = call
            for f, change in FACTORS.items():
                results = []
                for turned in (False, True):
                    m = bytearray(state[0])
                    m[0x47] = 12
                    if f.startswith("hour"):
                        m[0x47] = 22 if turned else 12
                    elif turned and callable(change):
                        change(m)
                    elif turned:
                        for a, v in change.items():
                            m[a] = v(m[a])
                    machine.mu.mem_write(machine.D, bytes(m))
                    try:
                        machine.call(*ts.WHAT[what])
                    except RuntimeError:
                        break
                    results.append((m, machine.data()))
                if len(results) == 2:
                    # decisions only: what differed before the call is skipped
                    skip = {*ts.IGNORE, *range(0x43, 0x4C), *range(0xC6F4, 0xC6F8), *(a for a in range(0xC000) if results[0][0][a] != results[1][0][a])}
                    row[f] += any(results[0][1][a] != results[1][1][a] and a not in skip for a in range(0xC000))
    return out


def battle_mirror(m):
    n = ms.mirror(m)
    for a in (*range(0x2FAE, 0x2FD2, 2), *range(0x3D7A, 0x3DA2, 2)):
        n[a:a + 2] = ms.other(W(n, a)).to_bytes(2, "little")
    n[0x2FA8:0x2FAC] = m[0x2FAA:0x2FAC] + m[0x2FA8:0x2FAA]
    for a in range(0x3CA2, 0x3CA2 + 196):
        n[a] = m[a] & 0xFC | (0, 2, 1, 3)[m[a] & 3]
    for r in range(0xD0F8, 0xD0F8 + 1080, 10):
        if m[r + 7] & 0x80 and m[r + 7] != 0xFF:
            n[r + 5:r + 7] = ms.other(W(m, r + 5)).to_bytes(2, "little")
    q = 0xE946
    while W(m, q) and q:                                       # the garrison is the same list for both, its regiments lie outside the tables
        q = W(m, q)
        if not ms.REGS <= q < ms.REGS + 256 * 13:
            n[q + 12] ^= 0x80
    return n


def battle(cases):
    machine, pool = tt.Machine(t.DUMPS[0]), tt.lands()
    more = {"round DS:0x3D9E (0 -> 6)": {0x3D9E: lambda v: 6}, "kinds of land DS:0xCF00": None, "bravery of all officers": None, "morale of all regiments": None, "strength x2 of the attacker": None,
            "the sides exchanged": None}
    out = {"deployment": {}, "orders": {}, "one round (50 ticks)": {}}
    for f in {**{k: v for k, v in FACTORS.items() if k not in SITUATIONS}, **more}:
        for k in out:
            out[k][f] = 0
    done = 0
    for seed in range(cases):
        start = bytes(tt.situation(machine, seed, pool))
        b = tt.tb.Tactics(bytearray(start))
        try:
            b.deploy()
        except RuntimeError:
            continue
        done += 1

        def play(m, stage):
            machine.reset()
            machine.mu.mem_write(machine.D, bytes(m))
            if stage == "deployment":
                machine.call(0x3AF1, 0xFA0, count=10 ** 9)
            elif stage == "orders":
                machine.call(0x3C49, 0x15DE, count=10 ** 9)
            else:
                machine.call(0x3673, 0xF44, count=10 ** 9)
            return machine.data()
        base = bytearray(start)
        base[0x3D9E] = 0
        for stage in out:
            normal = play(base, stage)
            skip = {*tt.IGNORE, *range(0x43, 0x4C), *range(0xC6F4, 0xC6F8), 0x3D9E, 0x3C9A, 0x3C9B}
            where = [a for r in ((0x3CA2, 0x3DB0), (0xD0F8, 0xD0F8 + 1080), (0x7FC, 0x1A7C)) for a in range(*r) if a not in skip]
            for f in out[stage]:
                m = bytearray(base)
                back = lambda v: v
                if f == "the sides exchanged":
                    m, back = battle_mirror(base), battle_mirror
                elif f.startswith("kinds of land"):
                    m[tt.tb.LAND:tt.tb.LAND + 196] = random.Random(seed).choice(pool)
                elif f.startswith("bravery"):
                    for p in range(0x29C, 0x29C + 40 * 31, 31):
                        m[p + 0x15] = 5 if m[p + 0x15] > 50 else 95
                elif f.startswith("morale"):
                    for q in range(0x7FC, 0x7FC + 256 * 13, 13):
                        m[q + 9] = 5 if m[q + 9] > 50 else 95
                elif f.startswith("strength"):
                    q = W(m, W(m, 0x2FAE))
                    while q:
                        m[q + 3:q + 5] = struct.pack("<H", 2 * W(m, q + 3)); q = W(m, q)
                elif "hour" in f:
                    m[0x47] = 22 if 5 <= m[0x47] < 20 else 12
                else:
                    for a, v in (FACTORS.get(f) or more.get(f) or {}).items():
                        m[a] = v(m[a])
                changed = {a for a in where if m[a] != base[a]} if f != "the sides exchanged" else set()
                got = back(play(m, stage))
                # what was changed by hand is no decision; bit 7 of a regiment is its side
                out[stage][f] += any(got[a] != normal[a] for a in where if a not in changed)
            base = bytearray(normal)
            base[0x3D9E] = 0
    return {"situations": done, **out}


if __name__ == "__main__":
    result = dict(strategy=strategy, battle=battle)[sys.argv[1]](int(sys.argv[2]))
    for k, v in result.items():
        print(k, v)
    if len(sys.argv) > 3:
        json.dump(dict(cases=int(sys.argv[2]), changed=result), open(sys.argv[3], "w"), indent=1)
