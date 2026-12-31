"""Menus Air (33b2:05b0, 0b28, 0e20) and SpFc (34d5:0b26) in Unicorn on random positions; the interface is replaced by
stubs which answer at random. The positions are the port's campaigns with random changes, so a case holds only differences.

    node ../port/tools/check-missions.mjs --bases private/missions
    python scripts/missions_cases.py private/missions [cases per command] [--sample FILE]
    node ../port/tools/check-missions.mjs private/missions

--sample: instead of the full set, write FILE with a few cases of the campaigns' starts (port/tests/missions.json).
"""
import gzip
import json
import random
import struct
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tests"), str(ROOT / "scripts")]
from unicorn import UC_HOOK_CODE, x86_const as X  # noqa: E402

import test_battle_sim as t  # noqa: E402

COMMANDS = ("strike", "drop", "airlift", "agents")
SCRATCH = ((0x3EC8, 0x3EEC), (0x58B8, 0x591A), (0xCCB8, 0xCCBE), (0xCCC0, 0xCCC8), (0xCFC6, 0xD006), (0xE2F4, 0xE2F5),
           (0xE846, 0xE946), (0xF800, 0x10000))
KEPT = ((0x42, 0x2F96), (0xC6F4, 0xC6F8))            # what the port's memory holds of the game, besides the tables of rules.json
RETF = [(0x2707, o) for o in (0x2E2, 0x3AA, 0x4D4, 0x652, 0x672)] + [(0x1480, o) for o in (0x808, 0x844, 0x86A, 0xB9A, 0xBB8)] \
    + [(0x2389, 0xE), (0x412C, 0xC), (0x1A04, 0x2A0)]
OWN = {(0x2707, 0x726): b"\xca\x02\x00", (0x2707, 0x3E4): b"\xca\x04\x00", (0x33B2, 6): b"\xca\x06\x00",
       (0x2707, 0x76C): b"\xcb", (0x27C4, 0x274): b"\xcb", (0x1A8E, 0xBC0): b"\xcb"}


def s16(v):
    return v - 0x10000 if v & 0x8000 else v


class Game:
    def __init__(self):
        self.mc = t.Machine(t.DUMPS[0])
        self.dump = bytes(self.mc.reset())
        mu = self.mc.mu
        for name, code in [(n, b"\xcb") for n in RETF] + list(OWN.items()):
            a = self.lin(*name)
            mu.mem_write(a, code)
            mu.hook_add(UC_HOOK_CODE, self.hook, name, a, a)
        self.patched = [(self.lin(*n), bytes(mu.mem_read(self.lin(*n), len(c)))) for n, c in [(n, b"\xcb") for n in RETF] + list(OWN.items())]

    def lin(self, seg, off):
        return (self.mc.base + seg - 0x1000) * 16 + off

    # ---- the player
    def ask(self, name, *value):
        self.log.append([name, *value])

    def tired(self):
        return len(self.log) > 40

    def yes(self):
        v = 0 if self.tired() else int(self.r.random() < 0.85)
        self.ask("yes", v)
        return v

    def cell(self):
        r = self.r
        if self.tired() or r.random() < 0.06:
            self.ask("cell")
            return None
        x, y = r.choice(self.spots) if r.random() < 0.85 else (r.randrange(40), r.randrange(40))
        self.ask("cell", x, y)
        return x, y

    def number(self, least, most):
        r, p = self.r, self.r.random()
        if self.tired() or p < 0.03:
            v = -1
        elif (least, most) in ((6, 24), (1, 24)):
            v = r.randrange(least, most + 1) if p < 0.7 else r.randrange(least, min(least + 6, most) + 1)
        else:
            v = 0 if p < 0.12 else most if p < 0.45 else r.randrange(least, max(most, least) + 1)
        return v

    def hook(self, mu, addr, size, name):
        ds = mu.reg_read(X.UC_X86_REG_DS) * 16
        ax, dx, bx = (mu.reg_read(q) for q in (X.UC_X86_REG_AX, X.UC_X86_REG_DX, X.UC_X86_REG_BX))
        word = lambda a: struct.unpack("<H", mu.mem_read(ds + a, 2))[0]

        def put(v):
            mu.reg_write(X.UC_X86_REG_AX, v & 0xFFFF)

        if name == (0x27C4, 0x274):
            at = self.cell()
            if at:
                mu.mem_write(ds + bx, bytes([at[0]]))
                mu.mem_write(ds + ax, bytes([at[1]]))
            put(1 if at else 0)
        elif name == (0x2707, 0x76C):
            put(self.yes())
        elif name == (0x2707, 0x726):
            most = ax                                         # 3 scales of a strike, 5 missions; items are counted from 1
            if self.cmd == "strike":
                v = -1 if self.tired() or self.r.random() < 0.04 else self.r.randrange(1, 4)
            else:
                v = -1 if self.tired() or self.r.random() < 0.08 else self.r.randrange(1, 6)
            self.ask("menu", v)
            put(v)
        elif name == (0x33B2, 6):
            v = self.number(ax, dx)
            if self.item is None:
                self.ask("input", v, dx)
            else:
                self.ask("troops", self.item, v, dx)
            put(v)
        elif name == (0x412C, 0xC):
            put(0x8000)
        elif name == (0x1A8E, 0xBC0):
            self.menu(mu, bx, word, put)
        else:
            put(0)

    def menu(self, mu, table, word, put):
        """A list whose items call back: the callback is run by returning into it with the stub as its return address."""
        r = self.r
        ds = mu.reg_read(X.UC_X86_REG_DS) * 16
        count, callback = mu.mem_read(ds + (0x58B8 if table == 0x58AE else 0x5910), 1)[0] - 1, word(0x58BD if table == 0x58AE else 0x5915)
        if self.state is None:
            if callback == 0x6DE:
                self.state = [callback, [r.randrange(count) if r.random() < 0.25 else i % count for i in range(r.randrange(count + 3))] if count else []]
            else:
                pick = None if r.random() < 0.05 or not count else r.randrange(count)
                if pick is None:
                    if callback == 0x6CA:
                        self.ask("slot", None)
                    else:
                        self.ask("post", None)
                    put(0)
                    return
                if callback == 0x6CA:
                    self.ask("slot", word(0xCFC6 + 2 * pick))
                else:
                    self.ask("post", pick)
                self.state = [callback, [pick]]
        if self.state[1]:
            i = self.state[1].pop(0)
            self.item = i if callback == 0x6DE else None
            mu.mem_write(ds + 0xE2F4, bytes([i]))
            cs = mu.reg_read(X.UC_X86_REG_CS)
            sp = (mu.reg_read(X.UC_X86_REG_SP) - 4) & 0xFFFF
            mu.reg_write(X.UC_X86_REG_SP, sp)
            stub = self.lin(0x1A8E, 0xBC0)
            mu.mem_write(mu.reg_read(X.UC_X86_REG_SS) * 16 + sp, struct.pack("<2H", stub - cs * 16 & 0xFFFF, cs) if 0 <= stub - cs * 16 < 0x10000
                         else struct.pack("<2H", stub & 0xF, stub >> 4))
            seg = self.mc.base + 0x33B2 - 0x1000
            mu.reg_write(X.UC_X86_REG_CS, seg)
            mu.reg_write(X.UC_X86_REG_IP, callback)
            return
        kind, self.state, self.item = self.state[0], None, None
        put(r.randrange(2) if kind == 0x6DE else 1)          # the game does not look at the answer of the list of troops

    # ---- a position
    def position(self, base, rules, seed, cmd):
        """base: the port's memory. Returns the game's image and the differences from the base."""
        r = random.Random(seed)
        p = bytearray(base)

        def w(a, v):
            struct.pack_into("<H", p, a, v & 0xFFFF)

        side = r.randrange(2)
        rec = 0x21A + 65 * side
        p[0x62] = side
        p[0x4B] = r.randrange(5)
        p[0x47] = r.randrange(24)
        w(0x64, rec)
        w(rec + 0xC, r.choice((0, 1, 3, 9, 15, 45, r.randrange(120), 300)))
        w(rec + 0xE, r.choice((0, 1, 5, 25, 70, r.randrange(200))))
        w(rec + 0x14, r.choice((0, 1, 500, 5000, r.randrange(3000), 60000)))
        p[rec + 0x16] = r.choice((0, 5, 10, 11, 30, 31, 50, 51, 99, r.randrange(100)))
        for i in range(3):
            w(rec + 2 * i, r.choice((0, 100, 2999, 3000, 9001, 60000, r.randrange(60000))))
        # orders under way
        for part, planes in ((0x23, 0x25), (0x29, 0x2D), (0x31, 0x39)):
            w(rec + planes, 0)
            if r.random() < {"strike": part == 0x23, "drop": part == 0x29, "airlift": part == 0x31}.get(cmd, 0) * 0.25 + 0.05:
                p[rec + part:rec + part + 2] = bytes((r.randrange(40), r.randrange(40)))
                w(rec + planes, r.randrange(1, 30))
        # officers of the three posts
        first = 0x29C + 0x26C * side
        officers = [first + 31 * i for i in range(20) if p[first + 31 * i + 0x12] != 0xFF]
        level = r.choice((0, 0, 0, 30, 60))
        for n, o in enumerate(r.sample(officers, 3), 1):
            for other in officers:
                if p[other + 0x1E] & 7 == n:
                    p[other + 0x1E] &= 0xF8
            p[o + 0x1E] = p[o + 0x1E] & 0xF8 | n
            for f in (0x13, 0x14, 0x15, 0x1B):
                p[o + f] = r.randrange(level, 100)
            w(0x6E + 2 * (n - 1), o)
        live = [d for d in range(0x14FC + 704 * side, 0x14FC + 704 * (side + 1), 22) if p[d + 0x15] & 4]
        w(0x6C, live[0] if live else 0x14FC + 704 * side)
        enemies = [d for d in range(0x14FC + 704 * (1 - side), 0x14FC + 704 * (2 - side), 22) if p[d + 0x15] & 4]
        for d in enemies:
            p[d + 0x15] = p[d + 0x15] & 0xDF | (0x20 if r.random() < 0.5 else 0)
        towns = [c for c in range(0x1A7C, 0x1A7C + 21 * 0x44, 0x44) if p[c]]
        for c in r.sample(towns, len(towns) // 4):
            p[c + 0x43] ^= 0x10
        # places the player points at; terrain around them
        spots = [(p[c + 0x15], p[c + 0x16]) for c in towns] + [(p[d + 2], p[d + 3]) for d in enemies + live[:4] if p[d + 2] < 40 and p[d + 3] < 40]
        for _ in range(12):
            x, y = r.randrange(40), r.randrange(40)
            a = 0x20B6 + x + 40 * y
            if p[a] & 15 != 1:
                p[a] = p[a] & 0xF0 | r.choice((0, 5, 6, 8, 10, 2, 3))
            spots.append((x, y))
        for _ in range(10):
            w(0x26F6 + 2 * r.randrange(100), r.choice((0, 5, -5)))
        if cmd == "drop":
            for army in range(4):
                if r.random() < 0.1:
                    p[0x784 + 17 * (4 * side + army) + 0x10 - 0x10] &= 0xFB
            if r.random() < 0.08:                             # no free division
                for d in range(0x14FC + 704 * side, 0x14FC + 704 * (side + 1), 22):
                    p[d + 0x15] |= 8
            else:
                for d in r.sample(range(32), r.randrange(10)):
                    p[0x14FC + 704 * side + 22 * d + 0x15] = r.choice((0, 0x10, 0x20, 2))
            q0 = 0x7FC + 0x680 * side
            if r.random() < 0.06:                             # no free battalion
                for q in range(q0, q0 + 0x680, 13):
                    p[q + 0xC] |= 4
            else:
                for q in r.sample(range(128), r.randrange(8)):
                    p[q0 + 13 * q + 0xC] = r.choice((0x10, 0x11, 0, 0x14))
        if cmd == "agents":
            p[rec + 0x3F] = 0xFF
            if r.random() < 0.2:
                p[rec + 0x3D:rec + 0x41] = struct.pack("<HBB", r.choice(towns), r.choice((0, 1, 2, 3, 4, 5, 6, 7)), r.randrange(13))
        state = r.getrandbits(32)
        p[0xC6F4:0xC6F8] = struct.pack("<I", state)
        m = bytearray(self.dump)
        for a, b in KEPT:
            m[a:b] = p[a:b]
        for table in rules:
            m[table["at"]:table["at"] + len(table["bytes"])] = p[table["at"]:table["at"] + len(table["bytes"])]
        return r, m, differences(base, p, KEPT), spots

    def run(self, cmd, base, rules, seed):
        r, m, d, spots = self.position(base, rules, seed, cmd)
        mc, mu = self.mc, self.mc.mu
        mu.mem_write(0, mc.image)
        for a, code in self.patched:
            mu.mem_write(a, code)
        mu.mem_write(mc.D, bytes(m))
        self.r, self.cmd, self.spots, self.log, self.state, self.item = r, cmd, spots, [], None, None
        if cmd != "agents":
            mc.call(0x33B2, 0x106E)
        entry = {"strike": (0x33B2, 0x5B0), "drop": (0x33B2, 0xB28), "airlift": (0x33B2, 0xE20), "agents": (0x34D5, 0xB26)}[cmd]
        try:
            mc.call(*entry, count=3_000_000)
        except Exception as e:
            cs, ip = mu.reg_read(X.UC_X86_REG_CS), mu.reg_read(X.UC_X86_REG_IP)
            raise RuntimeError(f"{cmd} seed {seed}: {e} at {cs - mc.base + 0x1000:04x}:{ip:04x}, log {self.log}")
        after = mc.data()
        clean = bytearray(after)
        for a, b in SCRATCH:
            clean[a:b] = m[a:b]
        return {"cmd": cmd, "d": d, "log": self.log, "out": differences(m, clean, ((0, 0x10000),)),
                "rng": struct.unpack_from("<I", after, 0xC6F4)[0]}


def differences(old, new, ranges):
    out = []
    for a, b in ranges:
        i = a
        while i < b:
            if old[i] == new[i]:
                i += 1
                continue
            j = i
            while j < b and (old[j] != new[j] or (j + 2 < b and old[j + 2] != new[j + 2])):
                j += 1
            out.append([i, bytes(new[i:j]).hex()])
            i = j
    return out


def main():
    args = sys.argv[1:]
    sample = None
    if "--sample" in args:
        i = args.index("--sample")
        sample = Path(args[i + 1])
        del args[i:i + 2]
    folder, count = Path(args[0]), int(args[1]) if len(args) > 1 else 1500
    rules = json.loads((ROOT.parent / "port/data/rules.json").read_text(encoding="utf-8"))["tables"]
    bases = {(c, h): (folder / f"base-{c}-{h}.bin").read_bytes() for c in range(1, 7) for h in ((0,) if sample else (0, 48))}
    keys = sorted(bases)
    game = Game()
    if sample:
        # few cases of every outcome: run many, keep the first of each kind of end
        chosen, size, per = [], 0, Counter()
        for cmd in COMMANDS:
            seen = Counter()
            for seed in range(600):
                c, h = keys[seed % len(keys)]
                case = game.run(cmd, bases[c, h], rules, seed)
                log = case["log"]                              # one or two of every course of the questions and of every end
                kind = (tuple(dict.fromkeys(e[0] for e in log)), tuple(e[1] for e in log if e[0] in ("yes", "menu")), bool(case["out"]))
                line = json.dumps({"c": c, "h": h, **case}, separators=(",", ":"))
                if seen[kind] >= 2 or per[cmd] >= 45 or size + len(line) > 195_000 or len(line) > 4000:
                    continue
                seen[kind] += 1
                per[cmd] += 1
                size += len(line) + 2
                chosen.append(line)
        sample.write_text("[\n" + ",\n".join(chosen) + "\n]\n", encoding="utf-8", newline="\n")
        print("sample", dict(per), sample.stat().st_size, "bytes")
        return
    for cmd in COMMANDS:
        with gzip.open(folder / f"missions-{cmd}.jsonl.gz", "wt", compresslevel=4) as out:
            for seed in range(count):
                c, h = keys[seed % len(keys)]
                out.write(json.dumps({"c": c, "h": h, **game.run(cmd, bases[c, h], rules, seed)}, separators=(",", ":")) + "\n")
        print(cmd, count, flush=True)


if __name__ == "__main__":
    main()
