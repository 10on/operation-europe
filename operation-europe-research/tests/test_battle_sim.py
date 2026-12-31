"""scripts/battle_sim.py against the game's own code: random battles run in Unicorn from a memory dump of a real game
(local, artifacts/ is not in git). The battle lists are built by the game (43ad:0204); all of DGROUP except the stack
must come out equal. More cases: BATTLE_CASES=2000 python -m unittest tests.test_battle_sim"""
import json
import os
import random
import struct
import sys
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import battle_sim as bs
import game_rng as gr

DUMPS = [ROOT / "artifacts/experiments/BATTLE-87-20261225B" / n for n in ("run2", "kursk1")]
CASES = int(os.environ.get("BATTLE_CASES", 60))
STOP = 0x500


def scramble(m, r):
    """One random situation in a DGROUP image: a defender (or an empty city), its neighbours, all values that matter."""
    word = lambda a, v: m.__setitem__(slice(a, a + 2), struct.pack("<H", v))
    get = lambda a: struct.unpack_from("<H", m, a)[0]
    m[0x47], m[0x48], m[0x4B] = r.randrange(24), r.randrange(6), r.randrange(4)
    for s in range(2):
        word(0x5E + 2 * s, r.randrange(2)); word(0x2FA8 + 2 * s, r.random() < .3)
    for i in range(40):
        p = 0x29C + 31 * i
        if m[p + 0x12] != 0xFF:
            for k in (*range(0x13, 0x1C),):
                m[p + k] = r.randrange(1, 100)
            m[p + 0x1E] = m[p + 0x1E] & 0x37 | r.choice((0, 0, 0, 8, 0x80))
    live = [d for d in range(0x14FC, 0x14FC + 64 * 22, 22) if m[d + 0x15] & 4 and get(d) and m[d + 2] < 40]
    for a in range(0x20B6, 0x20B6 + 1600):
        m[a] = m[a] & 0x0F | r.choice((0, 0, 0, 0, 0x40, 0x80, 0xC0))
    cities = [c for c in range(0x1A7C, 0x1A7C + 21 * 0x44, 0x44) if m[c] and m[c + 0x15] in range(1, 39) and m[c + 0x16] in range(1, 39)]
    city = r.choice(cities) if r.random() < .5 else None
    x, y = (m[city + 0x15], m[city + 0x16]) if city else (r.randrange(0, 40), r.randrange(0, 40))
    if city:
        for i in range(6):
            word(city + 0x26 + 5 * i, r.choice((0, 0, 5, 60, 300)) if m[city + 0x25 + 5 * i] != 0xFF else 0); word(city + 0x28 + 5 * i, 0)
        for f in (0x17, 0x19, 0x1B):
            word(city + f, r.choice((0, 50, 3000, 30000)))
        m[city + 0x23] = r.randrange(0, m[city + 0x24] + 1) if m[city + 0x24] else 0
    owner = m[city + 0x43] >> 4 & 1 if city else r.randrange(2)
    ring = [(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if (dx or dy) and 0 <= x + dx < 40 and 0 <= y + dy < 40]
    # only the six cells the game calls neighbours
    ring = [c for c in ring if c in {(x + m[0x536C + d] - 1, y + m[0x5374 + d] - 1) for d in range(8)}]
    r.shuffle(ring); r.shuffle(live)
    side = lambda d: (d - 0x14FC) // 22 // 32
    mine, other = [d for d in live if side(d) != owner], [d for d in live if side(d) == owner]
    used = {}
    if not city or r.random() < .5 or not any(get(city + 0x26 + 5 * i) for i in range(6)):
        used[other.pop()] = (x, y)
    attacker = mine.pop(); used[attacker] = ring.pop()
    for _ in range(r.choice((0, 0, 1, 2, 3))):
        pool = r.choice((mine, other))
        if ring and pool:
            used[pool.pop()] = ring.pop()
    for d in live:
        m[d + 2], m[d + 3] = used.get(d, (255, 255))
        if d in used:
            m[0x20B6 + m[d + 2] + 40 * m[d + 3]] |= 0x20 if side(d) else 0x10
            m[d + 0xE], m[d + 0xF] = r.choice((0xFF, 0, 3, 5)), r.choice((0, 0, 200, 7))
            m[d + 0x15] = m[d + 0x15] & 0xFE | (r.random() < .5)
            m[0x784 + 17 * ((d - 0x14FC) // 22 // 8)] |= r.choice((0, 6))
            for f in (6, 8, 10):
                word(d + f, r.choice((0, 40, 900, 20000)) if r.random() < .5 else r.randrange(5000))
            q = get(d)
            while q:
                cat = m[0x3332 + 13 * m[q + 2] + 4]
                word(q + 3, r.choice((1, 3, r.randrange(1, 100), 99)) * (10 if cat == 0 else 1)); word(q + 5, r.randrange(20))
                m[q + 0xC] = m[q + 0xC] & 0xFE | (r.random() < .4)
                m[q + 9], m[q + 10], m[q + 11] = r.randrange(100), r.randrange(100), r.randrange(100)
                q = get(q)
    m[0x2FA2], m[0x2FA3], m[0x2FA4], m[0x2FA5] = x, y, m[attacker + 2], m[attacker + 3]
    m[gr.STATE_DS:gr.STATE_DS + 4] = struct.pack("<I", r.getrandbits(32))


class Machine:
    def __init__(self, path):
        from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, x86_const as x
        self.x, info = x, json.loads(path.with_suffix(".json").read_text())
        self.regs, self.base = info["registers"], info["load_base"]
        self.image = Path(f"{path}-entry.bin").read_bytes()
        self.D = self.regs["DS"] * 16
        self.mu = Uc(UC_ARCH_X86, UC_MODE_16)
        self.mu.mem_map(0, 0x110000)

    def reset(self):
        self.mu.mem_write(0, self.image)
        return bytearray(self.image[self.D:self.D + 0x10000])

    def call(self, seg, off, count=40_000_000, stack=(), **regs):
        """Far call of a Ghidra address with the registers of the dump."""
        x, mu = self.x, self.mu
        for k, v in {**self.regs, **regs}.items():
            mu.reg_write(getattr(x, f"UC_X86_REG_{k}"), v)
        mu.mem_write(self.regs["SS"] * 16 + self.regs["SP"], struct.pack(f"<{2 + len(stack)}H", STOP, 0, *stack))
        cs = self.base + seg - 0x1000
        mu.reg_write(x.UC_X86_REG_CS, cs)
        mu.emu_start(cs * 16 + off, STOP, count=count)
        if mu.reg_read(x.UC_X86_REG_CS) * 16 + mu.reg_read(x.UC_X86_REG_IP) != STOP:
            raise RuntimeError("did not return")
        return mu.reg_read(x.UC_X86_REG_AX)

    def data(self):
        return bytearray(self.mu.mem_read(self.D, 0x10000))


def compare(machine, seed):
    m = machine.reset()
    scramble(m, random.Random(seed))
    machine.mu.mem_write(machine.D, bytes(m))
    machine.call(0x43AD, 0x204)
    start = machine.data()
    machine.call(0x3FE9, 0x1420)
    game, sim = machine.data(), bs.Battle(bytearray(start))
    sim.run()
    top = machine.regs["SP"] - 0x400
    return sim, [a for a in range(top) if game[a] != sim.m[a]], start


@unittest.skipUnless(all(Path(f"{d}-entry.bin").exists() for d in DUMPS), "memory dumps are local")
class BattleSim(unittest.TestCase):
    def test_random_battles(self):
        seen = Counter()
        for k, path in enumerate(DUMPS):
            machine = Machine(path)
            for seed in range(CASES // len(DUMPS)):
                sim, diff, start = compare(machine, seed * 2 + k)
                self.assertEqual(diff, [], f"{path.name} seed {seed * 2 + k}: {[hex(a) for a in diff[:12]]}")
                seen[f"winner {sim.m[bs.WINNER]}"] += 1
        self.assertGreaterEqual(len(seen), 3, seen)


if __name__ == "__main__":
    unittest.main()
