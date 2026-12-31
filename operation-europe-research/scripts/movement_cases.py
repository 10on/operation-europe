"""Cases for battle_capture.py --invoke movement_cases:cases:N: turns of march 42e6:0732 and hourly incidents on changed states (hub #83, #103)."""
import random
import struct

import battle_sim as bs
import movement_model as mm

MARCH, HOURLY = (0x42E6, 0x732), dict(partisans=(0x208C, 0x6BA), fleet=(0x208C, 0x838), rockets=(0x208C, 0xAB6))


def run(image, target):
    s = mm.Incidents(bytearray(image))
    if target[:2] == MARCH:
        s.march(s.w(0x6C), target[2]["AX"])
    else:
        getattr(s, next(k for k, v in HOURLY.items() if v == target[:2]))()
    return s


def order(image, div, goal, points=60, into=1):
    """The division is the one whose turn it is, with an attack order (kind 0) to the cell."""
    m = bytearray(image)
    s = mm.Incidents(m)
    n = s.number(div)
    side, group = n // 32, n // 8 % 4
    m[0x5A:0x62] = bytes(8)
    m[0x62], m[0x66], m[0x6A] = side, group, n % 8
    for at, v in ((0x64, 0x21A + 65 * side), (0x68, 0x774 + 17 * (n // 8)), (0x6C, div), (0x74, s.leader(side, group))):
        s.put(at, v)
    m[div + 0xE], m[div + 0xF] = 0, 200
    m[div + 0xC], m[div + 0xD] = goal
    m[div + 4] = m[div + 5] = 0xFF
    m[div + 0x14] = points
    s.put(div + 8, max(s.w(div + 8), 3000))
    return m, (*MARCH, dict(AX=into, BX=div))


def cases(image, campaign):
    r = random.Random(campaign)
    base = bytearray(image)
    s = mm.Incidents(base)
    where = lambda m, d: (m[d + 2], m[d + 3])
    live = [d for _, d in s.divisions() if s.w(d) and base[d + 2] < 40]
    r.shuffle(live)
    lands, count = set(), 0
    for div in live:
        x, y = where(base, div)
        side = s.number(div) // 32
        for goal in r.sample([(a, b) for a in range(max(0, x - 5), min(40, x + 6)) for b in range(max(0, y - 5), min(40, y + 6))], 40):
            m, t = order(image, div, goal)
            after = run(m, t).m
            to = where(after, div)
            if to == (x, y) or after[div + 0x14] == 60:
                continue
            name = f"{campaign}-{s.number(div):02d}"
            land = s.land(*to)
            if land in lands:
                continue
            lands.add(land)
            yield f"{name}-land{land}", m, t, False
            for label, change in variants(m, div, side, to):
                yield f"{name}-land{land}-{label}", change, t, False
            count += 1
            break
        if count == 4:
            break
    # an incident happens in one case and not in another: only the state of the generator differs
    for what, target in HOURLY.items():
        m = bytearray(image)
        m[0x5A:0x62] = bytes(8)
        if what == "partisans" and campaign not in (2, 3, 4) or what != "partisans" and campaign != 3:
            continue
        if what != "partisans":
            m[0x45], m[0x46], m[0x47], m[0x48] = 6, 20, 12, 0
            for d in live:
                for q in s.chain(d):
                    m[q + 0xC] |= 2
        hits = {}
        for _ in range(500):
            m[bs.gr.STATE_DS:bs.gr.STATE_DS + 4] = r.randbytes(4)
            s2 = run(m, target)
            hit = any(s2.w(q + 3) != int.from_bytes(m[q + 3:q + 5], "little") for d in live for q in s.chain(d))
            hits.setdefault(hit, bytes(m))
            if len(hits) == 2:
                break
        for hit, image2 in hits.items():
            yield f"{what}-{'hit' if hit else 'quiet'}", image2, target, False
        if what != "partisans" and True in hits:
            rain = bytearray(hits[True]); rain[0x48] = 2
            yield f"{what}-same-in-weather-2", rain, target, False


def variants(m, div, side, to):
    s = mm.Incidents(bytearray(m))
    cell = to[0] + 40 * to[1]
    c = bytearray(m); c[div + 0x14] = 0
    yield "no-points", c
    c = bytearray(m); c[0x76:0xAD] = bytes(min(2 * v, 99) if v != 255 else 255 for v in c[0x76:0xAD])
    yield "costs-doubled", c
    c = bytearray(m)
    for q in s.chain(div):
        c[q + 11] = 90
    c[div + 0x14] = 10
    yield "tired", c
    c = bytearray(m)
    for q in s.chain(div):
        c[q + 11], c[q + 9], c[q + 10] = 0, 99, 99
    c[div + 0x14] = 10
    yield "fresh", c
    c = bytearray(m); c[div + 8] = c[div + 9] = 0
    yield "no-fuel", c
    c = bytearray(m); c[bs.MAP + cell] = c[bs.MAP + cell] & 0x3F | (0x40 if side else 0x80)
    yield "enemy-mines", c
    c = bytearray(m); c[bs.MAP + cell] = c[bs.MAP + cell] & 0x3F | (0x80 if side else 0x40)
    yield "own-mines", c
    for label, other in (("friend-in-the-way", side), ("seen-enemy-in-the-way", 1 - side)):
        c = bytearray(m)
        d = next((d for n, d in s.divisions() if n // 32 == other and d != div and s.w(d)), None)
        if d and not c[bs.MAP + cell] & 0x30:
            t = mm.Incidents(c)
            t.unmark(d)
            c[d + 2], c[d + 3] = to
            t.mark(d)
            for q in t.chain(d):
                c[q + 12] |= 2
            yield label, c


def expect(m, target):
    m[:] = run(m, target).m
