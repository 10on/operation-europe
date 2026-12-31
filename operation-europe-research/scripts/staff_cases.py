"""Cases for port/src/engine/rules/staff.ts from the CODE OF THE GAME: the menus City, Tsfr, Ofcr, Rqst and Orgz of main.exe run in
Unicorn on random positions, their windows replaced by stubs with random answers. Every case records the answers (as calls of Staff),
the lists the game showed and the bytes of DGROUP it changed; port/tools/check-staff.mjs repeats them.

  python scripts/staff_cases.py OUT_DIR [--count 300] [--commands city,tsfr,ofcr,rqst,orgz] [--seed 0]
      positions scrambled from the memory dumps (large files, for one check)
  python scripts/staff_cases.py OUT_FILE --sample 6 --port ../port
      a small sample on positions of the port's campaigns (port/tests/staff.json); needs node
"""
import argparse, base64, collections, json, random, struct, subprocess, sys
from pathlib import Path

R = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(R / "tests"), str(R / "scripts")]
import test_battle_sim as tb, test_supply_model as ts, supply_model as sm      # noqa: E402
from unicorn import UC_HOOK_CODE, x86_const as X                                # noqa: E402

REGIONS = ((0x42, 0x2F90), (0xC6F4, 0xC6F8))                                    # save slot, working memory of the menus, generator
SIDES = ("Allies", "Axis")
CITIES = [0x1A7C + 0x44 * i for i in range(21)]
TOWN_BASE = 0x1A7C

w = lambda m, a: struct.unpack_from("<H", m, a)[0]
def put(m, a, v): struct.pack_into("<H", m, a, v & 0xFFFF)
def diff(before, after): return [[a, after[a]] for lo, hi in REGIONS for a in range(lo, hi) if before[a] != after[a]]


class Game:
    """main.exe in Unicorn with the windows of the menus replaced by `self.ui`."""
    # (segment, offset): bytes of arguments the function takes off the stack
    STUBS = {(0x2707, 0x672): 0, (0x2707, 0x2E2): 0, (0x2707, 0x3AA): 0, (0x2707, 0x38E): 0, (0x2707, 0x76C): 0, (0x2707, 0x79E): 0,
             (0x2707, 0x726): 2, (0x2707, 0x6E4): 6, (0x2707, 0x3E4): 4, (0x25C4, 0x64A): 0, (0x25C4, 0x60E): 0, (0x25C4, 0x692): 0,
             (0x25C4, 0x13D8): 0, (0x25C4, 0x1408): 0, (0x2389, 0xE): 0, (0x27C4, 0x274): 0, (0x1480, 0x808): 0, (0x1480, 0xBB8): 0,
             (0x1480, 0xB9A): 0, (0x1480, 0x484): 0, (0x1000, 0x2B0E): 0, (0x15A8, 0x1B4): 0, (0x1B73, 0x188): 0, (0x1A8E, 0x140): 4,
             (0x30B3, 0x106): 0, (0x30B3, 0x7A): 0, (0x30B3, 0x452): 0, (0x30B3, 0x332): 0, (0x30B3, 0x1908): 0, (0x30B3, 0x1982): 0,
             (0x30B3, 0x15B8): 0, (0x30B3, 0xC): 0, (0x30B3, 0x256): 0, (0x30B3, 0xDA): 4, (0x30B3, 0x1642): 2}
    WATCH = ((0x32F9, 0xE), (0x32F9, 0x72), (0x30B3, 0x14E6), (0x30B3, 0x156C), (0x30B3, 0x1B4E))   # only observed

    def __init__(self, dump):
        self.mc = tb.Machine(dump)
        image = bytearray(self.mc.image)
        for (s, o), n in self.STUBS.items():
            code = b"\xcb" if not n else b"\xca" + struct.pack("<H", n)
            image[self.lin(s, o):self.lin(s, o) + len(code)] = code
        # 1a8e:0bc0, the list menu: returns, or first runs the callback of the list (cmp flag; je ret; jmp far [ptr]; ret)
        at = self.lin(0x1A8E, 0xBC0)
        self.flag = 0xBC0 + 0x20
        image[at:at + 14] = b"\x2e\x80\x3e" + struct.pack("<H", self.flag) + b"\x00\x74\x05\x2e\xff\x2e" + struct.pack("<H", self.flag + 1) + b"\xcb"
        self.mc.image = bytes(image)
        self.mc.reset()
        self.ui = None
        for seg, off in (*self.STUBS, (0x1A8E, 0xBC0), *self.WATCH):
            a = self.lin(seg, off)
            self.mc.mu.hook_add(UC_HOOK_CODE, self.hook, (seg, off), a, a)

    def lin(self, seg, off): return (self.mc.base + seg - 0x1000) * 16 + off

    def reg(self, name): return self.mc.mu.reg_read(getattr(X, f"UC_X86_REG_{name}"))

    def set(self, name, v): self.mc.mu.reg_write(getattr(X, f"UC_X86_REG_{name}"), v & 0xFFFF)

    def byte(self, a): return self.mc.mu.mem_read(self.mc.D + a, 1)[0]

    def word(self, a): return struct.unpack("<H", self.mc.mu.mem_read(self.mc.D + a, 2))[0]

    def words(self, a, n): return [self.word(a + 2 * i) for i in range(n)]

    def poke(self, a, v): self.mc.mu.mem_write(self.mc.D + a, bytes([v]))

    def hook(self, mu, address, size, key):
        ui = self.ui
        if key == (0x1A8E, 0xBC0):
            menu = self.reg("BX")
            index, callback = ui.menu(menu)
            seg = self.mc.base + 0x1A8E - 0x1000
            mu.mem_write(seg * 16 + self.flag, bytes([callback is not None]))
            if callback is not None:
                mu.mem_write(seg * 16 + self.flag + 1, struct.pack("<HH", callback[1], self.mc.base + callback[0] - 0x1000))
            if index is None:
                self.set("AX", 0)
            else:
                self.poke(0xE2F4, index)
                self.set("AX", 1)
        elif key == (0x2707, 0x672): ui.say(self.reg("BX"))
        elif key in ((0x2707, 0x76C), (0x2707, 0x79E), (0x30B3, 0x106)): self.set("AX", int(ui.yes(key, self.reg("BX"))))
        elif key == (0x2707, 0x726): self.set("AX", ui.choice(self.reg("AX")))
        elif key == (0x2707, 0x6E4): self.set("AX", ui.number(self.reg("AX"), self.reg("DX")))
        elif key == (0x30B3, 0xDA): self.set("AX", ui.number(self.reg("AX"), self.reg("DX")))
        elif key == (0x30B3, 0x256): self.set("AX", ui.key())
        elif key == (0x27C4, 0x274):
            cell = ui.target()
            if cell:
                ds = self.reg("DS") * 16
                mu.mem_write(ds + self.reg("BX"), bytes([cell[0]]))
                mu.mem_write(ds + self.reg("AX"), bytes([cell[1]]))
            self.set("AX", int(bool(cell)))
        elif key in self.WATCH or key == (0x30B3, 0x1642): ui.watch(key, self.reg("AX"), self.reg("BX"))
        else: self.set("AX", 0)

    def start(self, m):
        self.mc.reset()
        self.mc.mu.mem_write(self.mc.D, bytes(m))

    def call(self, seg, off, ui=None, **regs):
        self.ui = ui
        return self.mc.call(seg, off, **regs)


class UI:
    """Default answers of the windows; a command overrides what it needs."""
    def __init__(self, g, r, m):
        self.g, self.r, self.m, self.steps, self.limit = g, r, m, [], 0

    def step(self, method, args, expected=None): self.steps.append([method, args, expected])

    def guard(self):
        self.limit += 1
        if self.limit > 400:
            raise RuntimeError("the menu does not end")

    def menu(self, at): raise RuntimeError(f"unexpected menu {at:#x}")
    def say(self, message): self.guard()
    def yes(self, key, message): raise RuntimeError("unexpected question")
    def choice(self, most): raise RuntimeError("unexpected choice")
    def number(self, low, high): raise RuntimeError("unexpected number")
    def target(self): raise RuntimeError("unexpected map")
    def key(self): raise RuntimeError("unexpected key")
    def watch(self, key, ax, bx): pass


# ---------------------------------------------------------------- positions
def shake(m, r, war):
    """The things the menus look at, at random; `war` is True for a scrambled dump, False for a campaign of the port."""
    side = r.randrange(2)
    human = [int(s == side) for s in range(2)]
    put(m, 0x5A, human[0]), put(m, 0x5C, human[1]), put(m, 0x5E, human[0]), put(m, 0x60, human[1])
    m[0x4B] = r.randrange(5)
    for s in range(2):
        alive = [g for g in range(4) if any(m[0x14FC + 22 * (32 * s + 8 * g + d) + 0x15] & 4 for d in range(8))]
        front = r.choice(alive) if alive else 0
        for g in range(4):
            a = 0x784 + 17 * (4 * s + g)
            m[a] = m[a] & 0xF1 | (4 if g in alive else 0) | (2 if g == front else 0) | r.choice((0, 8))
            base = 0x14FC + 22 * (32 * s + 8 * g)
            living = [base + 22 * d for d in range(8) if m[base + 22 * d + 0x15] & 4]
            boss = r.choice(living) if living else 0
            for d in living:
                m[d + 0x15] = m[d + 0x15] & 0xFC | (d == boss) | r.choice((2, 2, 2, 2, 0))
    towns = [c for c in CITIES if m[c]]
    for c in towns:
        m[c + 0x43] = m[c + 0x43] & 0xCF | r.choice((0, 0x10)) | r.choice((0, 0x20, 0x20))
        for i in range(3):
            put(m, c + 0x17 + 2 * i, r.choice((0, 100, 3000, 59990, r.randrange(60001))))
    kinds = [k for k in range(0x9E) if m[0x3332 + 13 * k + 4] < 8]
    for c in towns:                                                             # garrisons, some of them damaged
        if war or r.random() < 0.6:
            m[c + 0x23], m[c + 0x24] = r.randrange(1, 100), r.choice((100, 120, 200))
            m[c + 0x23] = min(m[c + 0x23], m[c + 0x24])
            common = r.sample(kinds, 4)
            for i in range(6):
                q = c + 0x25 + 5 * i
                m[q] = r.choice(common + [r.choice(kinds)])
                put(m, q + 1, r.choice((0, 0, r.randrange(1, 40), r.randrange(1, 700))))
                put(m, q + 3, r.choice((0, 0, r.randrange(20))))
    for s in range(2):
        for i in range(20):
            p = 0x29C + 0x26C * s + 31 * i
            m[p + 0x1C] = r.choice((0, 0, 0, 0, r.randrange(4) | 4, r.randrange(1, 11) << 3))
            m[p + 0x1E] = m[p + 0x1E] & 0x78 | r.choice((0, 0, 0, 0, 0, 1, 2, 3, 0x80))
            if r.random() < 0.15:
                m[p + 0x12] = 0xFF
    for s in range(2):                                                          # a chief of staff and, mostly, the other posts
        p = 0x29C + 0x26C * s + 31 * r.randrange(20)
        m[p + 0x1E], m[p + 0x1C] = m[p + 0x1E] & 0x78 | 1, 0
        if m[p + 0x12] == 0xFF:
            m[p + 0x12] = 0
    now = sm.Reorganization(m)
    chief = now.army_division(side)
    if not chief:
        return None
    n = (chief - 0x14FC) // 22
    m[0x62], m[0x66], m[0x6A] = side, n >> 3 & 3, n & 7
    put(m, 0x64, 0x21A + 65 * side), put(m, 0x68, 0x774 + 17 * (n >> 3)), put(m, 0x6C, chief)
    for i in range(3):
        put(m, 0x6E + 2 * i, now.post(side, i + 1))
    put(m, 0x74, now.leader(side, n >> 3 & 3))
    m[0x58 + side] = 0
    put(m, 0xC6F4, r.randrange(0x10000)), put(m, 0xC6F6, r.randrange(0x10000))
    return side


def gather(m, r, side):
    """Divisions of the side near own cities and each other, so that Orgz has something to offer."""
    towns = [c for c in CITIES if m[c] and m[c + 0x43] >> 4 & 1 == side]
    live = [0x14FC + 22 * n for n in range(32 * side, 32 * side + 32) if m[0x14FC + 22 * n + 0x15] & 4]
    r.shuffle(live)
    for k, d in enumerate(live[:14]):
        anchor = r.choice(towns) if towns and k % 2 == 0 else None
        x0, y0 = (m[anchor + 0x15], m[anchor + 0x16]) if anchor else (m[live[0] + 2], m[live[0] + 3])
        x, y = x0 + r.randrange(-1, 2), y0 + r.randrange(-1, 2)
        if not (0 <= x < 40 and 0 <= y < 40) or m[0x20B6 + x + 40 * y] & 0x30 or not (m[d + 2] < 40 and m[d + 3] < 40):
            continue
        m[0x20B6 + m[d + 2] + 40 * m[d + 3]] &= 0xCF
        m[d + 2], m[d + 3] = x, y
        m[0x20B6 + x + 40 * y] |= 0x20 if side else 0x10
    for d in live:                                                              # some damaged arms
        q = w(m, d)
        while q:
            put(m, q + 5, r.choice((0, 0, 0, r.randrange(30))))
            q = w(m, q)
    if r.random() < 0.2:                                                        # few free records: "You cannot add any more battalions"
        for i in range(128):
            q = 0x7FC + 0x680 * side + 13 * i
            if not m[q + 12] & 0x3C:
                m[q + 12] |= 8


# ---------------------------------------------------------------- City
class City(UI):
    def __init__(self, *a):
        super().__init__(*a)
        self.rounds, self.cur, self.values = self.r.randrange(1, 4), None, []

    def listed(self):
        got = self.g.words(0xD350, self.g.byte(0x5A82) - 1)
        if ["cities", [], got] not in self.steps:
            self.step("cities", [], got)
        return got

    def commit(self, accepted):
        if self.cur is not None and accepted and len(self.values) == 3:
            fuel, ammo, food = self.values
            self.step("setReserve", [self.cur, ammo, fuel, food])
        self.cur, self.values = None, []

    def menu(self, at):
        self.guard()
        self.commit(False)
        got = self.listed()
        if not self.rounds:
            return None, None
        self.rounds -= 1
        i = self.r.randrange(len(got))
        self.cur = got[i]
        enemy = [c for c in CITIES if self.m[c] and c not in got]
        if enemy and self.r.random() < 0.3:
            self.step("setReserve", [self.r.choice(enemy), 1, 2, 3], "not-own-city")
        if self.r.random() < 0.3:
            bad = [1, 2, 3]
            bad[self.r.randrange(3)] = self.r.choice((-1, 60001, 65535))
            self.step("setReserve", [self.cur, *bad], "out-of-range")
        return i, None

    def number(self, low, high):
        assert (low, high) == (0, 60000)
        v = self.r.choice((0, 60000, self.r.randrange(60001), self.r.randrange(2000)))
        if self.r.random() < 0.08:
            return 0xFFFF
        self.values.append(v)
        return v

    def yes(self, key, message):
        ok = self.r.random() < 0.75
        self.commit(ok)
        return ok


def city(g, r, m):
    ui = City(g, r, m)
    g.start(m)
    g.call(0x2D1E, 0x1C2, ui)
    ui.commit(False)
    if not ui.steps:
        ui.step("cities", [], [])
    return ui.steps


# ---------------------------------------------------------------- Tsfr
def tsfr(g, r, m):
    side = m[0x62]
    steps = []
    allowed = lambda off, i: (g.poke(0xE2F4, i), g.call(0x2D42, off) & 0xFF)[1]
    g.start(m)
    armies = [a for a in range(4) if allowed(0x9A, a)]
    steps.append(["transferArmies", [], armies])
    if not armies:
        steps.append(["transfer", [r.randrange(4), 0x14FC, 0x7FC], "no-army"])
        return steps
    a = r.choice(armies)
    others = [k for k in range(4) if k not in armies]
    if others and r.random() < 0.5:
        steps.append(["transfer", [r.choice(others), 0x14FC, 0x7FC], "no-army"])
    base = 0x14FC + 22 * (32 * side + 8 * a)
    g.poke(0xC86B, a)
    divisions = [base + 22 * i for i in range(8) if allowed(0xD4, i)]
    steps.append(["transferDivisions", [a], divisions])
    if not divisions:
        steps.append(["transfer", [a, base, 0x7FC], "no-division"])
        return steps
    d = r.choice(divisions)
    no = [base + 22 * i for i in range(8) if base + 22 * i not in divisions]
    if no and r.random() < 0.3:
        steps.append(["transfer", [a, r.choice(no), 0x7FC], "no-division"])
    i = (d - base) // 22
    g.poke(0xC86A, i)
    n = g.call(0x2D42, 0x176) & 0xFF
    chain = g.words(0xE846, n)
    battalions = [q for j, q in enumerate(chain) if allowed(0x110, j)]
    steps.append(["transferBattalions", [d], battalions])
    kept = [q for q in chain if q not in battalions]
    if kept and r.random() < 0.7:
        steps.append(["transfer", [a, d, kept[0]], "no-battalion"])
    if not battalions:
        return steps
    q = r.choice(battalions)

    class Tsfr(UI):
        seen, sure, done = set(), r.random() < 0.85, False

        def menu(self, at):                                                     # each list is answered once, then cancelled
            self.guard()
            level = {0x5700: 0, 0x5848: 1, 0x5906: 2}[at]
            if level in self.seen:
                return None, None
            self.seen.add(level)
            return (a, i, chain.index(q))[level], None

        def yes(self, key, message):
            self.done = self.sure
            return self.sure

    ui = Tsfr(g, r, m)
    g.start(m)
    g.call(0x2D42, 0x1D2, ui)
    after = g.mc.data()
    if ui.done:
        steps.append(["transferHours", [d], after[0x58 + side]])
        steps.append(["transfer", [a, d, q], None])
    return steps


# ---------------------------------------------------------------- Ofcr
class Ofcr(UI):
    def __init__(self, *a):
        super().__init__(*a)
        self.rounds, self.officer = self.r.randrange(1, 4), None

    def listed(self):
        got = self.g.words(0xEA2A, self.g.byte(0x5994) - 1)
        self.step("candidates", [], got)
        return got

    def menu(self, at):
        assert at == 0x598A
        self.guard()
        got = self.listed()
        if not self.rounds:
            return None, None
        self.rounds -= 1
        i = self.r.randrange(len(got))
        self.officer = got[i]
        rest = [0x29C + 0x26C * self.m[0x62] + 31 * k for k in range(20)]
        busy = [p for p in rest if p not in got]
        if busy and self.r.random() < 0.3:
            self.step(*self.r.choice((("appoint", [self.r.choice(busy), self.r.randrange(6)], "no-officer"), ("rest", [self.r.choice(busy), 3], "no-officer"))))
        return i, None


class Appoint(Ofcr):
    def choice(self, most):
        assert most == 6
        self.guard()
        if self.r.random() < 0.1:
            return 0xFFFF
        v = self.r.randrange(1, 7)
        if v <= 4 and not self.g.byte(0x784 + 17 * (4 * self.m[0x62] + v - 1)) & 4:
            self.step("appoint", [self.officer, v - 1], "no-army")
        else:
            if self.r.random() < 0.15:
                self.step("appoint", [self.officer, self.r.choice((-1, 6, 7))], "no-place")
            self.step("appoint", [self.officer, v - 1])
        return v


class Rest(Ofcr):
    def choice(self, most):
        assert most == 10
        self.guard()
        if self.r.random() < 0.15:
            return 0xFFFF
        v = self.r.randrange(1, 11)
        if self.r.random() < 0.2:
            self.step("rest", [self.officer, self.r.choice((0, 11, -3))], "out-of-range")
        self.step("rest", [self.officer, v])
        return v


def ofcr(g, r, m):
    what = r.choice(("appoint", "appoint", "rest", "autonomy"))
    g.start(m)
    if what == "autonomy":
        ui, side = UI(g, r, m), m[0x62]
        for _ in range(r.randrange(1, 6)):
            a = r.randrange(4)
            before = g.byte(0x784 + 17 * (4 * side + a))
            g.poke(0xE2F4, a)
            g.call(0x2D82, 0x3C, ui)
            ui.step("toggleAutonomy", [a], None if g.byte(0x784 + 17 * (4 * side + a)) != before else "no-army")
        return ui.steps
    ui = (Appoint if what == "appoint" else Rest)(g, r, m)
    g.call(0x2D82, 0x10E if what == "appoint" else 0x412, ui)
    if not ui.steps:
        ui.step("candidates", [], [])
    return ui.steps


# ---------------------------------------------------------------- Rqst
class Rqst(UI):
    def __init__(self, *a):
        super().__init__(*a)
        self.rounds, self.kind, self.stage, self.cell_city, self.type, self.div, self.arm, self.spent = self.r.randrange(1, 4), None, None, 0, 0, 0, 0, False

    def own(self, c): return self.m[c] and self.m[c + 0x43] >> 4 & 1 == self.m[0x62]

    def refused(self, code):
        k = self.kind
        call = [("cancelRequest", [k]), [("requestSupplies", [TOWN_BASE]), ("requestBattalion", [0, TOWN_BASE]), ("requestRegiment", [0x14FC])][k]]
        self.step(*self.r.choice(call), code)

    def choice(self, most):
        self.guard()
        if most == 4:                                                           # the arm of a line regiment
            if self.r.random() < 0.1:
                return 0xFFFF
            self.arm = self.r.randrange(4)
            return self.arm + 1
        assert most == 3
        self.stage = None
        if not self.rounds:
            return 0xFFFF
        self.rounds -= 1
        self.kind = self.r.randrange(3)
        self.arm = 0
        return self.kind + 1

    def say(self, message):
        self.guard()
        if message == 0x9FB1:
            self.refused("in-transit")
        elif message == 0x9FF0:
            self.refused("no-city")

    def watch(self, key, ax, bx):
        if key == (0x32F9, 0x72):                                               # "your request has been sent, cancel it?"
            self.stage = "pending"
            k = self.kind
            self.step(*[("requestSupplies", [TOWN_BASE]), ("requestBattalion", [0, TOWN_BASE]), ("requestRegiment", [0x14FC])][k], "pending")
        elif key == (0x32F9, 0xE):
            self.step("regimentChoices", [], "no-room")

    def yes(self, key, message):
        self.guard()
        if self.stage == "pending":
            ok = self.r.random() < 0.7
            self.stage = None
            if ok:
                self.step("cancelRequest", [self.kind])
            return ok
        ok = self.r.random() < 0.85
        if ok:
            if self.kind == 0:
                self.step("requestSupplies", [self.cell_city])
            elif self.kind == 1:
                self.step("requestBattalion", [self.type, self.cell_city])
            else:
                self.step("requestRegiment", [self.div, self.arm])
        return ok

    def target(self):
        self.guard()
        if self.r.random() < 0.1:
            return None
        towns = [c for c in CITIES if self.m[c]]
        own = [c for c in towns if self.own(c)]
        c = self.r.choice(own if own and self.r.random() < 0.8 else towns)
        if not self.own(c):
            self.step(*(("requestSupplies", [c]) if self.kind == 0 else ("requestBattalion", [self.type, c])), "not-own-city")
        self.cell_city = c
        return self.m[c + 0x15], self.m[c + 0x16]

    def menu(self, at):
        self.guard()
        if at == 0x9C0A:
            got = list(self.g.mc.mu.mem_read(self.g.mc.D + 0xCC1A, self.g.byte(0x9C14) - 1))
            self.step("battalionTypes", [], got)
            no = [k for k in range(0x9E) if k not in got]
            if no and self.r.random() < 0.3:
                self.step("requestBattalion", [self.r.choice(no), TOWN_BASE], "no-type")
            if self.r.random() < 0.08 or not got:
                return None, None
            i = self.r.randrange(len(got))
            self.type = got[i]
            return i, None
        assert at == 0x9CF2
        got = self.g.words(0xCFC6, self.g.byte(0x9CFC) - 1)
        self.step("regimentChoices", [], got)
        if self.r.random() < 0.1:
            self.step("requestRegiment", [0x14FC + 22 * 70], "no-room")
        if self.r.random() < 0.08:
            return None, None
        i = self.r.randrange(len(got))
        self.div = got[i]
        if ((self.div - 0x14FC) // 22 & 7) < 6 and self.r.random() < 0.15:
            self.step("requestRegiment", [self.div, self.r.choice((-1, 4, 5))], "no-arm")
        return i, None


def rqst(g, r, m):
    side = m[0x62]
    for k in range(3):
        a = 0x231 + 65 * side + 4 * k
        if r.random() < 0.25:
            put(m, a, r.choice(CITIES)), m.__setitem__(a + 2, r.randrange(6)), m.__setitem__(a + 3, k)
        else:
            m[a + 3] = 0xFF
    m[0x142 + 13 * side + 3] = r.choice((0, 1, 2, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF))
    if r.random() < 0.1:                                                        # no city of one's own
        for c in CITIES:
            if m[c]:
                m[c + 0x43] = m[c + 0x43] & 0xEF | (1 - side) << 4
    if r.random() < 0.6:                                                        # free divisions of the living armies
        for n in range(32 * side, 32 * side + 32):
            d = 0x14FC + 22 * n
            if not m[d + 0x15] & 4 and r.random() < 0.5:
                m[d + 0x15] = r.choice((0, 0, 8))
    if r.random() < 0.08:
        for i in range(128):
            q = 0x7FC + 0x680 * side + 13 * i
            if not m[q + 12] & 0x3C:
                m[q + 12] |= 0x10
    elif r.random() < 0.5:                                                      # few free records
        keep = r.randrange(1, 6)
        for i in range(128):
            q = 0x7FC + 0x680 * side + 13 * i
            if not m[q + 12] & 0x34:
                if keep:
                    keep -= 1
                else:
                    m[q + 12] |= 0x10
    ui = Rqst(g, r, m)
    g.start(m)
    g.call(0x32F9, 0x970, ui)
    return ui.steps


# ---------------------------------------------------------------- Orgz
class Orgz(UI):
    def __init__(self, *a):
        super().__init__(*a)
        self.rounds = self.r.choice((1, 1, 1, 2, 3))
        self.reset()

    def reset(self):
        self.div = self.target_ = 0
        self.asked, self.short, self.partner, self.moves, self.after = 0, False, False, [], []

    def cancelled(self):
        self.reset()

    def say(self, message):
        self.guard()
        if message == 0x9A0D:                                                   # no city taken and no adjoining unit
            self.step("orgTargets", [self.div], {"nCities": self.asked, "partners": []})
            self.step("orgPlan", [self.div, 0x14FC + 22 * 70], "no-target")
            self.reset()

    def yes(self, key, message):
        self.guard()
        if key == (0x30B3, 0x106):
            if message == 0x977E:
                return True
            if message == 0x9A94:
                ok = self.r.random() < 0.9
                if ok:
                    self.confirmed = True
                return ok
            assert message == 0x9ADA
            ok = self.r.random() < 0.8
            if ok:
                self.cancelled()
            return ok
        if message == 0x9A5C:
            self.short = True
            ok = self.r.random() < 0.8
            if not ok:
                self.step("orgPlan", [self.div, self.target_], {"short": True})
                self.cancelled()
            return ok
        self.asked += 1                                                         # "Organize the force in <city>?"
        return self.r.random() < 0.5

    def watch(self, key, ax, bx):
        if key in ((0x30B3, 0x14E6), (0x30B3, 0x156C)):
            self.target_ = ax
        elif key == (0x30B3, 0x1642):
            self.plan()
        elif key == (0x30B3, 0x1B4E):
            self.deal()

    def plan(self):
        """What the game is about to show: slots, pool, arms of the garrison it cannot use; then how we shall deal it out."""
        g, r = self.g, self.r
        first = g.byte(0xCA88)
        self.slots = [first, g.byte(0x983C) - 1 - first]
        n = g.byte(0x97BE) - 1
        self.kinds = [g.byte(0xCAE0 + i) for i in range(n)]
        pool = [[k, g.word(0xCA8A + 2 * i), g.word(0xCAEE + 2 * i), g.byte(0xCBA2 + i), g.byte(0xCB96 + i), g.byte(0xCBAE + i)] for i, k in enumerate(self.kinds)]
        rest = [[g.byte(0xCBC0 + 5 * i), g.word(0xCBC1 + 5 * i)] for i in range(g.byte(0xCAEC))] if self.target_ >= TOWN_BASE else []
        self.step("orgPlan", [self.div, self.target_], {"short": self.short, "slots": self.slots, "pool": pool, "rest": rest})
        self.city = self.target_ >= TOWN_BASE
        cap = lambda k, slot: w(self.m, 0x3130 + 2 * self.m[0x3332 + 13 * k + 4]) * (3 if self.city and slot >= first else 1) & 0xFFFF
        left = {i: p[1] for i, p in enumerate(pool)}
        order = list(range(sum(self.slots)))
        r.shuffle(order)
        must = [s for s in (r.randrange(first) if first else None, first + r.randrange(self.slots[1]) if self.slots[1] and not self.city else None) if s is not None]
        order = must + [s for s in order if s not in must]
        self.moves = []
        for at, slot in enumerate(order):
            rest_kinds = [i for i in left if left[i]]
            if not rest_kinds:
                break
            i = max(rest_kinds, key=lambda i: left[i] / max(cap(self.kinds[i], slot), 1) + r.random())
            most = min(left[i], cap(self.kinds[i], slot))
            if at < len(must):
                most_now = most if left[i] > 1 or len(rest_kinds) > 1 else 1
                amount = r.randrange(1, most_now + 1) if r.random() < 0.3 else most_now
            else:
                amount = most if r.random() < 0.85 else r.randrange(1, most + 1)
            self.moves.append((slot, i, amount))
            left[i] -= amount
        if self.moves and r.random() < 0.15:                                    # change one's mind: a slot is taken again
            slot, i, amount = r.choice(self.moves)
            self.moves += [(slot, i, amount)]
        self.lots_rest = rest
        self.confirmed = False

    def menu(self, at):
        self.guard()
        g, r = self.g, self.r
        if at == 0x5848:
            got = g.words(0xCFC6, g.byte(0x5852) - 1)
            if self.partner:                                                    # the list of partners
                self.step("orgTargets", [self.div], {"nCities": self.asked, "partners": got})
                if r.random() < 0.05:
                    self.cancelled()
                    return None, None
                return r.randrange(len(got)), None
            self.reset()
            self.step("orgUnits", [], got)
            if not self.rounds:
                return None, None
            self.rounds -= 1
            i = r.randrange(len(got))
            self.div, self.partner = got[i], True
            no = [0x14FC + 22 * n for n in range(32 * self.m[0x62], 32 * self.m[0x62] + 32) if 0x14FC + 22 * n not in got]
            if no and r.random() < 0.2:
                self.step("orgPlan", [r.choice(no), TOWN_BASE], "no-unit")
            return i, None
        if at == 0x9832:
            if not self.moves:
                return None, None
            return self.moves[0][0], (0x30B3, 0xED8)
        if at == 0x97B4:
            return self.moves[0][1], None
        assert at == 0x5906
        n = g.byte(0x5910) - 1
        i = r.randrange(n)
        self.leaders.append(i)
        return i, (0x30B3, 0x10B8)

    def number(self, low, high):
        self.guard()
        assert low == 1
        slot, i, amount = self.moves[0]
        remaining = self.g.word(0xCA8A + 2 * i)
        self.step("cap", [self.kinds[i], self.city and slot >= self.slots[0], remaining], high)
        if self.r.random() < 0.08:
            return 0xFFFF                                                       # back to the list of kinds
        self.moves.pop(0)
        return min(amount, high) if high else 0

    def deal(self):
        """Confirmed: the lots are in the slots."""
        g = self.g
        lots = [[g.byte(0xCBDE + 5 * s), g.word(0xCBDF + 5 * s)] for s in range(sum(self.slots))]
        lots = [l if l[1] else [0, 0] for l in lots]
        self.first, self.second = lots[:self.slots[0]], lots[self.slots[0]:]
        self.leaders, self.window, self.row, self.pressed = [], [], 0, self.r.randrange(0, 12)

    def key(self):
        self.guard()
        if not self.pressed:
            return 0xD
        self.pressed -= 1
        k = self.r.choice((0x31, 0x33, 0x34, 0x36, 0x37, 0x39, 0x32, 0x38))
        if k == 0x32:
            self.row = (self.row + 1) % 3
        elif k == 0x38:
            self.row = (self.row - 1) % 3
        else:
            amount = {0x31: 1, 0x34: 10, 0x37: 100, 0x33: -1, 0x36: -10, 0x39: -100}[k]
            self.window.append(["moveSupplies", [self.div, self.target_, self.row, amount], None])
        return k

    def finish(self):
        """The leaders are chosen after the window of supplies: the whole order of the player."""
        first, second = self.first, self.second
        leaders = (self.leaders + [0, 0])[:2]
        r, args = self.r, [self.div, self.target_, first, second, leaders]
        if r.random() < 0.5:                                                    # orders the game's windows cannot give: refused, nothing changes
            bad = r.choice(("too-many", "not-all", "wrong-kind", "empty-unit", "no-leader", "over-limit"))
            a, b, c = [list(l) for l in first], [list(l) for l in second], list(leaders)
            full = [l for l in a + b if l[1]]
            if bad == "too-many":
                a = a + [[0, 0]]
            elif bad == "not-all" and full:
                full[0][1] -= 1
            elif bad == "wrong-kind" and full:
                full[0][0] = next(k for k in range(0x9E) if k not in self.kinds)
            elif bad == "over-limit" and full:
                full[0][1] = 60000
            elif bad == "empty-unit":
                # everything to the other side: allowed only when it has room for all, so ask for a unit without anything
                if len(b) >= len(full):
                    a, b = [[0, 0]] * len(a), full + [[0, 0]] * (len(b) - len(full))
                    if any(l[1] > w(self.m, 0x3130 + 2 * self.m[0x3332 + 13 * l[0] + 4]) * (3 if self.city else 1) for l in full):
                        bad = "over-limit"
                else:
                    bad = None
            elif bad == "no-leader":
                c[0] = 9
            if bad and not (bad != "too-many" and bad != "no-leader" and not full):
                self.step("reorganize", [self.div, self.target_, a, b, c], bad)
        self.step("reorganize", args)
        self.steps.extend(self.window)
        self.reset()


class OrgzMenus(Orgz):
    """The end of one reorganization is seen when the list of units comes again (or the menu is left)."""
    def menu(self, at):
        if at == 0x5848 and getattr(self, "confirmed", False):
            self.confirmed = False
            self.finish()
        return super().menu(at)


def orgz(g, r, m):
    ui = OrgzMenus(g, r, m)
    ui.confirmed = False
    g.start(m)
    g.call(0x30B3, 0x1F4E, ui)
    if ui.confirmed:                                                            # no unit left to reorganize
        ui.confirmed = False
        ui.finish()
    if not ui.steps:
        ui.step("orgUnits", [], [])
    return ui.steps


COMMANDS = {"city": city, "tsfr": tsfr, "ofcr": ofcr, "rqst": rqst, "orgz": orgz}


def case(g, command, seed, base=None):
    """One case: (memory before, steps, changed bytes). base: the memory of a campaign; else a scrambled dump."""
    r = random.Random(f"{command} {seed}")
    if base is None:
        m, _ = ts.situation(g.mc, seed)
    else:
        m = g.mc.reset()
        for lo, hi in REGIONS:
            m[lo:hi] = base[lo:hi]
    if shake(m, r, base is None) is None:
        return None
    if command == "orgz":
        gather(m, r, m[0x62])
    steps = COMMANDS[command](g, r, m)                                          # rqst sets its requests in m first
    return m, steps, diff(m, g.mc.data())


def campaigns(port):
    """The memory of the start of each campaign as the port builds it from its JSON files: {campaign: 64 KB}."""
    script = ("import {Play} from './src/engine/play.ts';import {readCampaign,readRules} from './tools/simulate.mjs';const rules=readRules();"
              "console.log(JSON.stringify([1,2,3,4,5,6].map(n=>Buffer.from(Play.start(readCampaign(n),rules,{human:[]}).memory).toString('base64'))))")
    out = subprocess.run(["node", "--input-type=module", "-e", script, "-"], cwd=port, capture_output=True, text=True, check=True).stdout
    return {n: base64.b64decode(t) for n, t in enumerate(json.loads(out), 1)}


def features(command, m, steps, changed):
    """What a case shows, to choose a small sample that shows everything."""
    out = set()
    for method, args, expected in steps:
        out.add((command, method, expected if isinstance(expected, str) else "ok"))
        if method in ("reorganize", "orgPlan") and expected is None:
            kind = (args[0] - 0x14FC) // 22 & 7
            out.add((command, "city" if args[1] >= TOWN_BASE else "partner", "line" if kind < 6 else "repair" if kind == 6 else "supply"))
        if method == "orgPlan" and isinstance(expected, dict):
            out.update([(command, "short")] if expected.get("short") else [])
            out.update([(command, "rest")] if expected.get("rest") else [])
            out.update((command, "damaged") for row in expected.get("pool", []) if row[2])
            out.update((command, "slots", n) for n in expected.get("slots", []))
        if method == "cap" and expected == args[2]:
            out.add((command, "all that is left", args[1]))
        if method == "cap" and expected < args[2]:
            out.add((command, "limit", args[1]))
        if method == "requestRegiment" and expected is None:
            out.add((command, "arm", args[1]))
    return out


def sample(games, a):
    """A few cases on campaign positions that together show every feature, at most a.sample more per command."""
    bases = campaigns(a.port)
    chosen = []
    for command in a.commands.split(","):
        pool = []
        for seed in range(a.count):
            n = 1 + seed % 6
            g = games[seed % len(games)]
            got = case(g, command, 100000 + seed, bases[n])
            if got:
                before, steps, changed = got
                pool.append(({"command": command, "campaign": n, "seed": 100000 + seed, "set": [[i, v] for i, v in diff(bases[n], before)],
                              "steps": steps, "changed": changed}, features(command, before, steps, changed)))
        seen, picked = set(), []
        for _ in range(len(pool)):
            best = max(pool, key=lambda c: (len(c[1] - seen), -len(json.dumps(c[0]))))
            if not best[1] - seen:
                break
            picked.append(best)
            pool.remove(best)
            seen |= best[1]
        small = sorted(pool, key=lambda c: len(json.dumps(c[0])))
        for n in range(1, 7):                                                   # and every campaign for every command
            if len(picked) < a.sample and not any(c[0]["campaign"] == n for c in picked):
                c = next(c for c in small if c[0]["campaign"] == n and any(s[2] is None for s in c[0]["steps"]))
                picked.append(c)
        chosen += [c[0] for c in picked]
        print(command, len(picked), "cases,", len(seen), "features", sorted(str(f[1:]) for f in seen))
    text = '{"format":1,"cases":[\n' + ",\n".join(json.dumps(c, separators=(",", ":")) for c in chosen) + "\n]}\n"
    Path(a.out).write_text(text, newline="\n")
    print(len(chosen), "cases,", len(text), "bytes")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("out")
    p.add_argument("--count", type=int, default=300)
    p.add_argument("--commands", default=",".join(COMMANDS))
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--sample", type=int, default=0)
    p.add_argument("--port")
    a = p.parse_args()
    games = [Game(d) for d in tb.DUMPS]
    if a.sample:
        return sample(games, a)
    stats = collections.Counter()
    for command in a.commands.split(","):
        out = Path(a.out)
        out.mkdir(parents=True, exist_ok=True)
        with open(out / f"{command}-{a.seed}.jsonl", "w") as f:
            done = k = 0
            while done < a.count:
                seed = a.seed + k
                k += 1
                g = games[seed % len(games)]
                got = case(g, command, seed)
                if got is None:
                    continue
                before, steps, changed = got
                name = f"dump{seed % len(games)}"
                base = out / f"{name}.bin"
                if not base.exists():
                    base.write_bytes(bytes(g.mc.reset()))
                clean = g.mc.reset()
                f.write(json.dumps({"command": command, "seed": seed, "base": name, "set": [[i, v] for i, v in enumerate(before) if clean[i] != v],
                                    "steps": steps, "changed": changed}) + "\n")
                done += 1
                stats.update(f"{command} {s[0]} {s[2]}" if isinstance(s[2], str) else f"{command} {s[0]}" for s in steps)
                stats[f"{command} cases"] += 1
    print(json.dumps(dict(sorted(stats.items()))))


if __name__ == "__main__":
    main()
