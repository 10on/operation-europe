"""Situations for a series of automatic battles in one DOSBox-X session (battle_capture.py --series, hub #88, #90).

scenario_save(n): SAVEDATA whose slot 0 is campaign n (scedata record n + 1) just after the start of a new game.
cases(snapshot, campaign): name -> (DGROUP before the preparation 43ad:0766, pokes made after it).
"""
import random
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "tests")]
import savedata_record as sr

GAME = ROOT / "private/game-dos-working"
CAMPAIGNS = "France Gazala Kursk Normandy Ardennes Berlin".split()
STATE = 0xC6F4
word = lambda m, a: m[a] | m[a + 1] << 8


def scenario_save(n):
    base = sr.Savedata.parse((GAME / "SAVEDATA").read_bytes())
    old = base.slots[0]
    rec = (GAME / "scedata").read_bytes()[9600 + 8143 * (n + 1):][:8143]
    new = bytearray(old)
    new[:8143] = rec
    for a in (*range(0x4B, 0x76),):                            # settings chosen at the start, current side and officers
        new[a - 0x42] = old[a - 0x42]
    land = (GAME / "mapinf.dat").read_bytes()[1600 * (rec[1] & 127):][:1600]
    new[0x20B6 - 0x42:0x20B6 - 0x42 + 1600] = land
    for d in range(64):
        u = 0x14FC - 0x42 + 22 * d
        if new[u + 0x15] & 4 and new[u + 2] < 40 and new[u + 3] < 40:
            new[0x20B6 - 0x42 + new[u + 2] + 40 * new[u + 3]] |= 0x20 if d >= 32 else 0x10
    r = random.Random(n)                                       # a new game rolls the abilities and gives the posts
    for side in range(2):
        men = [p for p in range(0x29C - 0x42 + 0x26C * side, 0x29C - 0x42 + 0x26C * side + 20 * 31, 31) if new[p + 0x12] != 0xFF]
        for i, p in enumerate(men):
            new[p + 0x13:p + 0x1B] = bytes(r.randrange(25, 96) for _ in range(8))
            new[p + 0x1C] = 4 + i - 3 if 3 <= i < 7 else 0     # leaders of the groups 0..3
            new[p + 0x1E] = new[p + 0x1E] & 0x38 | (i + 1 if i < 3 else 0)
    cities = [i for i in range(21) if new[0x1A7C - 0x42 + 68 * i]]
    for s in range(2):
        struct.pack_into("<21H", new, 0x2052 - 0x42 + 42 * s, *(cities + [0xFFFF] * 21)[:21])
    return base.with_bytes(0, {i + 0x42: b for i, b in enumerate(new)}).build()


def place(m, attacker, x, y, spot):
    """Division `attacker` moved to `spot` beside the battle cell x, y."""
    a = 0x14FC + 22 * attacker
    if m[a + 2] < 40:
        m[0x20B6 + m[a + 2] + 40 * m[a + 3]] &= 0xCF
    m[a + 2:a + 4] = bytes(spot)
    m[0x20B6 + spot[0] + 40 * spot[1]] |= 0x20 if attacker >= 32 else 0x10
    m[0x2FA2:0x2FA6] = bytes((x, y, *spot))


def quiet(m):
    """No picture, message or question "who commands?" during the preparation; the settings return before the battle."""
    old = {0x4E: bytes(m[0x4E:0x50]), 0x5A: bytes(m[0x5A:0x62])}
    m[0x4E:0x50], m[0x5A:0x62] = bytes(2), bytes(8)
    return old


def natural(snapshot, r, side, city=False):
    """A campaign division attacks another one (or a city garrison) with the units exactly as the campaign has them."""
    m = bytearray(snapshot)
    units = [d for d in range(64) if m[0x14FC + 22 * d + 0x15] & 4 and word(m, 0x14FC + 22 * d) and m[0x14FC + 22 * d + 2] < 40]
    at = lambda d: (m[0x14FC + 22 * d + 2], m[0x14FC + 22 * d + 3])
    busy = {at(d) for d in units}
    if city:
        goals = [(m[c + 0x15], m[c + 0x16]) for c in range(0x1A7C, 0x1A7C + 21 * 68, 68)
                 if m[c] and m[c + 0x43] >> 4 & 1 != side and any(word(m, c + 0x26 + 5 * i) for i in range(6))]
    else:
        goals = [at(d) for d in units if d // 32 != side]
    r.shuffle(goals)
    for x, y in goals:
        ring = [(x + m[0x536C + d] - 1, y + m[0x5374 + d] - 1) for d in range(8)]
        ring = [c for c in ring if c not in busy and 0 <= c[0] < 40 and 0 <= c[1] < 40 and m[0x20B6 + c[0] + 40 * c[1]] & 15 not in (0, 1)]
        if ring:
            place(m, r.choice([d for d in units if d // 32 == side]), x, y, r.choice(ring))
            m[STATE:STATE + 4] = struct.pack("<I", r.getrandbits(32))
            return m
    return None


def cases(snapshot, campaign):
    from test_battle_sim import scramble
    out, r = {}, random.Random(1000 + campaign)
    for name, side, city in (("axis attack", 0, False), ("allied attack", 1, False), ("axis attack city", 0, True), ("allied attack city", 1, True)):
        m = natural(snapshot, r, side, city)
        if m:
            m[0x47], m[0x48] = r.choice((3, 12, 21)), r.choice((0, 1, 4, 5))
            out[name] = m, quiet(m)
    for k in range(10):                                        # edge values everywhere: tests/test_battle_sim.py
        m = bytearray(snapshot)
        scramble(m, random.Random(100 * campaign + k))
        out[f"edge {k}"] = m, {**quiet(m), 0x2FA8: bytes(m[0x2FA8:0x2FAC]), STATE: struct.pack("<I", r.getrandbits(32))}
    return out


def single_changes(snapshot, campaign):
    """hub #88: one battle repeated with one value changed each time; same generator state."""
    import battle_sim as bs
    r = random.Random(88)
    find = lambda x, y: next(a for a in range(0x14FC, 0x14FC + 64 * 22, 22) if base[a + 0x15] & 4 and (base[a + 2], base[a + 3]) == (x, y))
    while True:                                                # a battle with a good number of shots: at least 3 regiments a side
        base = natural(snapshot, r, 1)
        x, y, ax, ay = base[0x2FA2:0x2FA6]
        att, dfn = find(ax, ay), find(x, y)
        if all(sum(1 for _ in bs.Battle(base).chain(d)) >= 3 and word(base, d + 6) > 200 for d in (att, dfn)):
            break
    base[0x47], base[0x48] = 12, 0
    base[att + 0xE:att + 0x10] = base[dfn + 0xE:dfn + 0x10] = bytes((3, 200))
    seen = quiet(base)
    reg = word(base, att)
    group = (att - 0x14FC) // 22 // 8 % 4
    boss = next(p for p in range(0x508, 0x508 + 20 * 31, 31) if base[p + 0x12] != 0xFF and base[p + 0x1C] & 4 and base[p + 0x1C] & 3 == group)
    kind = 0x3332 + 13 * base[reg + 2]
    after = {**seen, 0x2FA8: bytes(4), STATE: struct.pack("<I", 0x12345678)}
    cell = 0x20B6 + x + 40 * y
    land = base[cell] & 0xF0
    out = {"base": (base, after)}
    changes = {"cover constant 20": {0x3E57: 20}, "cover constant 45": {0x3E57: 45}, "terrain hills": {cell: land | 3}, "terrain forest": {cell: land | 4}, "terrain town cell": {cell: land | 7},
               "weather 4 snow": {0x48: 4}, "weather 5 stormy": {0x48: 5}, "weather 3": {0x48: 3}, "night": {0x47: 2},
               "leader 99": {boss + 0x13: 99}, "leader 1": {boss + 0x13: 1}, "bravery 99": {boss + 0x15: 99}, "infantry skill 99": {boss + 0x18: 99},
               "experience 99": {boss + 0x1B: 99}, "gun attack x2": {kind + 5: min(255, 2 * base[kind + 5])},
               "armour piercing 99": {kind + 6: 99}, "defence 99": {0x3332 + 13 * base[word(base, dfn) + 2] + 7: 99},
               "range 4": {kind + 11: 4}, "other type": {reg + 2: base[word(base, reg) + 2] if word(base, reg) else 0}}
    for name, edit in changes.items():
        m = bytearray(base)
        for a, v in edit.items():
            m[a] = v
        if m != base:
            out[name] = m, after
    return out


def tactical(snapshot, campaign):
    """hub #105, #106: battles on the tactical map led by the computer; the first one again with one thing changed."""
    from test_battle_sim import scramble
    out, r = {}, random.Random(2000 + campaign)
    for name, side, city in (("axis attack", 0, False), ("allied attack", 1, False), ("axis attack city", 0, True), ("allied attack city", 1, True)):
        m = natural(snapshot, r, side, city)
        if m:
            m[0x47], m[0x48] = r.choice((8, 12, 21)), r.choice((0, 1, 4))
            out[name] = m, quiet(m)
    base, after = next(iter(out.values()))
    attacker = next(a for a in range(0x14FC, 0x14FC + 64 * 22, 22) if base[a + 0x15] & 4 and bytes(base[a + 2:a + 4]) == bytes(base[0x2FA4:0x2FA6]))
    tired, empty = bytearray(base), bytearray(base)
    q = word(base, attacker)
    while q:                                                   # low courage and experience, much fatigue: the division should leave
        tired[q + 9], tired[q + 10], tired[q + 11] = 5, 5, 95
        q = word(base, q)
    empty[attacker + 6:attacker + 8] = bytes(2)                # no ammunition
    joins = bytearray(base)
    joins[0x32F2:0x32F2 + 14] = bytes({5: 1, 8: 3, 7: 2, 9: 4, 3: 6}.get(v, v) for v in joins[0x32F2:0x32F2 + 14])     # other rounds in which divisions with another order join
    natural_ones = list(out.items())
    out = dict([natural_ones[0], ("attacker without ammo", (empty, after)), ("attacker tired", (tired, after)), ("rounds of joining changed", (joins, after)), *natural_ones[1:]])
    for k in range(1):
        m = bytearray(snapshot)
        scramble(m, random.Random(300 + 100 * campaign + k))
        out[f"edge {k}"] = m, {**quiet(m), STATE: struct.pack("<I", r.getrandbits(32))}
    return out


def fights(snapshot, campaign):
    """hub #138: eight more battles on the tactical map with the units of the campaign; sides, places, hours and weather are drawn."""
    out, r = {}, random.Random(7000 + campaign)
    for k in range(8):
        side, city = k % 2, k % 4 == 2
        m = natural(snapshot, r, side, city)
        if m:
            m[0x47], m[0x48] = r.choice((3, 8, 12, 21)), r.choice((0, 1, 2, 4))
            out[f"{k} {('axis', 'allied')[side]} attack{' city' if city else ''}"] = m, quiet(m)
    return out
