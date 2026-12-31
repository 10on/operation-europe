"""Is the strategic AI of main.exe the same for both sides (hub #99)? The game's own code decides in Unicorn on a random situation and
on the same situation with the sides exchanged; the second result, exchanged back, must equal the first.

  python tests/mirror_sides.py 300"""
import sys
from collections import Counter

import test_strategic_ai as ts
from test_strategic_ai import ai, om, t

DIVS, REGS, MEN = 0x14FC, 0x7FC, 0x29C
W = lambda m, a: m[a] | m[a + 1] << 8


def other(p):
    """The same pointer on the other side: divisions, regiments, officers, records of the side, armies."""
    for base, half in ((DIVS, 32 * 22), (REGS, 128 * 13), (MEN, 20 * 31), (0x21A, 65), (0x774, 4 * 17)):
        if base <= p < base + 2 * half:
            return p + half if p < base + half else p - half
    return p


def mirror(m):
    n = bytearray(m)

    def swap(a, size):
        n[a:a + size], n[a + size:a + 2 * size] = m[a + size:a + 2 * size], m[a:a + size]

    def point(a):
        n[a:a + 2] = other(W(n, a)).to_bytes(2, "little")
    for a, size in ((DIVS, 32 * 22), (REGS, 128 * 13), (MEN, 20 * 31), (0x21A, 65), (0x774, 4 * 17), (0x5A, 2), (0x5E, 2), (0x56, 1), (0x140, 1), (0x13E, 1), (0x2052, 42), (0x1FA, 16),
                    (0x142, 13), (0x20A6, 8), (0x5392, 2)):
        swap(a, size)
    for d in range(DIVS, DIVS + 64 * 22, 22):
        point(d)
        if n[d + 0xE] in (2, 9, 11, 12):
            point(d + 0xC)
    for q in range(REGS, REGS + 256 * 13, 13):
        point(q)
        n[q + 12] ^= 0x80
    for a in (*range(0x20A6, 0x20B6, 2), 0x64, 0x68, *range(0x6C, 0x6E, 2), *range(0x6E, 0x76, 2)):
        point(a)
    for a in (0x21A + 0x3D, 0x21A + 65 + 0x3D):                # whom the agents are sent to: a city or a division
        if DIVS <= W(n, a) < DIVS + 64 * 22:
            point(a)
    n[0x62] ^= 1
    for c in ai.CITIES:
        n[c + 0x43] ^= 0x10
    for a in range(0x20B6, 0x20B6 + 1600):
        v = m[a]
        n[a] = v & 0x0F | (v & 0x50) << 1 | (v & 0xA0) >> 1
    for a in range(0x26F6, 0x26F6 + 200, 2):
        n[a:a + 2] = (-W(m, a) & 0xFFFF).to_bytes(2, "little")
    return n


def main(cases):
    machine = t.Machine(t.DUMPS[0])
    for what in ("rank_cities", "army_turn", "division_turn", "headquarters", "execute"):
        same, places, odd = Counter(), Counter(), []
        for seed in range(cases):
            state, call = [], machine.call
            machine.call = lambda *a, **k: (state.append(machine.data()), call(*a, **k))[1]
            try:
                ts.compare(machine, seed, what)
            except RuntimeError:
                machine.call = call
                continue
            machine.call = call
            first = machine.data()
            assert mirror(mirror(state[0])) == state[0]
            machine.mu.mem_write(machine.D, bytes(mirror(state[0])))
            try:
                machine.call(*ts.WHAT[what])
            except RuntimeError:
                continue
            back = mirror(machine.data())
            for q in range(REGS, REGS + 256 * 13, 13):         # bit 7 is the side in the current battle, it means nothing here
                first[q + 12] &= 0x7F
                back[q + 12] &= 0x7F
            free = {d + k for d in range(DIVS, DIVS + 64 * 22, 22) if first[d + 0xE] == back[d + 0xE] == 0xFF for k in (0xC, 0xD)}     # the rest of a cancelled order
            bad = [a for a in range(0xC000) if back[a] != first[a] and a not in ts.IGNORE and a not in free]
            same[not bad] += 1
            if bad:
                odd.append((seed, len(bad), [hex(a) for a in bad[:6]]))
                places[hex(bad[0] & ~0xF)] += 1
        print(what, "same", same[True], "different", same[False], places.most_common(6), odd[:4])


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 100)
