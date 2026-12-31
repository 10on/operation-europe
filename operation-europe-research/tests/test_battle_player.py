"""scripts/battle_player.py against the game's own code in Unicorn (hub #132): the field of a battle, regiments put down by a player, the menu of orders.
More cases: PLAYER_CASES=2000 python -m unittest tests.test_battle_player"""
import os
import random
import struct
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "scripts")]
import test_battle_sim as t
import test_tactical_battle as tt
import battle_player as bp

GAME = t.ROOT / "private/game-dos-working"
FIRST, CASES = int(os.environ.get("PLAYER_FIRST", 0)), int(os.environ.get("PLAYER_CASES", 24))
KINDS = {"move": 1, "attack": 2, "blitz": 3, "defend": 4, "withdraw": 5}
QUIET = """1977:000e 1541:00ba 1000:009b 1000:0043 1000:0032 1a04:0884 3a96:023a 3a96:02a2 39f5:0362 39f5:006c 39f5:0030 3864:06d6 3864:109a 1480:00a4 1480:0838 1480:0808 1480:0484 3af1:0438""".split()
ANSWER, MENU = 0xEFF0, 0xEFF2                                  # the click on the map and the choice in the menu, each given once
IGNORE = tt.IGNORE | {ANSWER, ANSWER + 1, MENU, MENU + 1, 0xE702, 0xE703, 0xE618, 0xE840, 0xE841, 0x3C9D, 0xB54A, 0xE2F4, *range(0xE846, 0xE880), *range(0xBBA4, 0xBC00)}


class Machine(tt.Machine):
    def __init__(self, path):
        super().__init__(path)
        import capstone
        md, image = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_16), bytearray(self.image)

        def put(f, code):
            seg, off = (int(v, 16) for v in f.split(":"))
            at = (self.base + seg - 0x1000) * 16 + off
            end = next(i for i in md.disasm(bytes(image[at:at + 0x3000]), 0) if i.mnemonic in ("ret", "retf"))
            code += bytes(end.bytes)
            image[at:at + len(code)] = code
        for f in QUIET:
            if image[(self.base + int(f[:4], 16) - 0x1000) * 16 + int(f[5:], 16)] != 0x31:      # not silenced yet
                put(f, b"\x31\xc0")
        once = lambda a, then: b"\xA1" + struct.pack("<H", a) + b"\xC7\x06" + struct.pack("<2H", a, then)
        put("3ec8:08a2", once(ANSWER, 0))
        put("3af1:0490", once(ANSWER, 0))
        put("1541:0436", once(MENU, 0xFFFF))
        put("1a8e:0bc0", b"\xB8\1\0")                          # the list of battalions: the first one; "yes"
        put("1541:0664", b"\xB8\1\0")
        self.image = bytes(image)


def compare(machine, seed, blocks):
    """The differences in memory step by step; names of what has been tried."""
    m = bytearray(tt.situation(machine, seed, [bytes(196)]))
    r, tried = random.Random(seed ^ 0x77), Counter()
    human = r.choice(((1, 0), (0, 1), (1, 1)))
    m[0x5E:0x62] = struct.pack("<2H", *human)
    m[0x2FA8:0x2FAC] = struct.pack("<2H", *(h and r.random() < 0.9 for h in human))
    block = r.choice(blocks)
    m[0xE840:0xE842] = struct.pack("<H", machine.D // 16)
    f = bp.Field(bytearray(m))
    m[bp.LAND:bp.LAND + 196] = block                           # as if read from the file
    machine.mu.mem_write(machine.D, bytes(m))
    machine.call(0x3673, 0x1860)
    machine.call(0x3A96, 0x592)
    f.prepare_field(block)
    bad = differ(machine, f)
    if bad:
        return "field", bad, tried
    f.m[0x3D9E] = r.randrange(6)
    machine.mu.mem_write(machine.D + 0x3D9E, bytes(f.m[0x3D9E:0x3D9F]))
    for i in range(18):                                        # deployment: some regiments twice
        div = f.w(bp.LISTS + 2 * i)
        for q in list(f.chain(div)) * r.choice((1, 1, 2)) if div else ():
            side = f.side(q)
            f.m[0x3C9A] = side
            cells = [(x, y) for x in range(14) for y in range(14) if f.may_stand(x, y, q)]
            x, y = r.choice(cells) if cells and r.random() < 0.9 else (r.randrange(14), r.randrange(14))
            lifted = f.m[f.rec(q)] != 0xFF
            write(machine, {0x3C9A: bytes([side]), 0xBACC: bytes((x, y)), ANSWER: b"\1\0"})
            f.m[0xBACC:0xBACE] = bytes((x, y))
            if lifted:
                machine.call(0x3AF1, 0x324, BX=q)
            machine.call(0x3AF1, 0x4AA, BX=q)
            tried["placed" if f.position(q, x, y) is None else "not placed"] += 1
            bad = differ(machine, f)
            if bad:
                return f"position {q:x} {x},{y}", bad, tried
    everyone = [q for i in range(18) if f.w(bp.LISTS + 2 * i) for q in f.chain(f.w(bp.LISTS + 2 * i)) if f.alive(q)]
    for q in everyone:                                         # some are hidden
        f.m[q + 0xC] = f.m[q + 0xC] & 0xFD | 2 * (r.random() < 0.7)
    machine.mu.mem_write(machine.D, bytes(f.m[:0xE000]))
    write(machine, {0xE61A: bytes(f.m[0xE61A:0xE668])})        # the garrison
    for _ in range(40):
        q, kind = r.choice(everyone), r.choice(("move", "attack", "blitz", "defend", "withdraw", "withdraw"))
        x, y = r.randrange(14), r.randrange(14)
        if kind in ("attack", "blitz") and r.random() < 0.7:
            x, y = f.at(r.choice(everyone))
        if kind == "attack" and r.random() < 0.3 and f.m[bp.FORTS] != 0xFF:
            x, y = f.m[bp.FORTS], f.m[bp.FORTS + 1]
        if kind == "withdraw" and r.random() < 0.7 and f.ways_out(q):
            x, y = r.choice(f.ways_out(q))
        f.m[0x3C9A] = f.side(q)
        write(machine, {0x3C9A: bytes([f.side(q)]), ANSWER: b"\1\0", MENU: bytes((KINDS[kind], 0))})
        # the menu first points at the present goal, then the player clicks: the click is set when the map is asked
        code = (machine.base + 0x3EC8 - 0x1000) * 16 + 0x8A2
        hook = machine.mu.hook_add(4, lambda mu, *a: mu.mem_write(machine.D + 0xBACC, bytes((x, y))), begin=code, end=code)
        machine.call(0x3EC8, 0xE08, BX=q)
        machine.mu.hook_del(hook)
        why = f.tell(q, kind, x, y)
        tried[f"{kind}: {why}".replace("\n", " ")] += 1
        bad = [a for a in differ(machine, f) if a not in ("0xbacc", "0xbacd")]
        if bad:
            return f"{kind} {q:x} {x},{y} {why}", bad, tried
    return None, [], tried


def led(machine, seed, blocks):
    """A whole battle in which a player leads a side: orders before the first round, then none (3673:1676, 15e4)."""
    m, r = bytearray(tt.situation(machine, seed, [bytes(196)])), random.Random(seed ^ 0x99)
    block = r.choice(blocks)
    f = bp.Field(m)
    f.prepare_field(block)
    f.choose_leader = f.w                                      # the first of the list, as in the machine
    f.m[0x3D9E] = 0
    f.deploy()
    human = r.choice(((1, 0), (0, 1), (1, 1)))
    f.m[0x5E:0x62] = f.m[0x2FA8:0x2FAC] = struct.pack("<2H", *human)
    mine = [q for i in range(18) if f.w(bp.LISTS + 2 * i) for q in f.chain(f.w(bp.LISTS + 2 * i)) if f.obeys(q)]
    theirs = [q for i in range(18) if f.w(bp.LISTS + 2 * i) for q in f.chain(f.w(bp.LISTS + 2 * i)) if f.alive(q)]
    given = 0
    for q in mine:
        kind = r.choice(("move", "attack", "blitz", "defend", "withdraw"))
        x, y = f.at(r.choice(theirs)) if kind in ("attack", "blitz") else r.choice(f.ways_out(q) or [(0, 0)]) if kind == "withdraw" else (r.randrange(14), r.randrange(14))
        given += f.tell(q, kind, x, y) is None
    f.save()
    machine.mu.mem_write(machine.D, bytes(f.m[:machine.regs["SP"] - 0x400]))
    try:
        f.fight()
    except RuntimeError:
        return None, given, f
    machine.call(0x3673, 0x1676, count=1_500_000_000)
    machine.call(0x3673, 0x15E4, count=1_500_000_000)
    return differ(machine, f), given, f


def write(machine, what):
    for a, b in what.items():
        machine.mu.mem_write(machine.D + a, b)


def differ(machine, f):
    got, top = machine.data(), machine.regs["SP"] - 0x400
    return [hex(a) for a in range(top) if got[a] != f.m[a] and a not in IGNORE]


@unittest.skipUnless(all(Path(f"{d}-entry.bin").exists() for d in t.DUMPS) and (GAME / "hexmap.dat").exists(), "the game and its dumps are local")
class BattlePlayer(unittest.TestCase):
    def test_against_game_code(self):
        data, seen = (GAME / "hexmap.dat").read_bytes(), Counter()
        blocks = [data[i:i + 196] for i in range(0, len(data), 196)]
        for k, path in enumerate(t.DUMPS):
            machine = Machine(path)
            for seed in range(FIRST + k, FIRST + CASES, 2):
                with self.subTest(seed=seed):
                    where, bad, tried = compare(machine, seed, blocks)
                    seen += tried
                    self.assertEqual((where, bad[:20]), (None, []))
                with self.subTest(battle=seed):
                    bad, given, f = led(machine, seed, blocks)
                    seen["battle hangs" if bad is None else f"battle, round {f.m[0x3D9E]}"] += 1
                    seen["orders in battles"] += given
                    self.assertIn(bad, ([], None))
        self.assertGreaterEqual(len(seen), 12, seen)
        if "PLAYER_CASES" in os.environ:
            print(dict(seen))


if __name__ == "__main__":
    unittest.main()
