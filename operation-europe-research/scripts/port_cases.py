"""Cases which port/tools/check-rules.mjs replays: the Python models of the rules run on DGROUP images of the six campaigns.

    python scripts/port_cases.py cases 0 [--scale 1.0]     # one campaign 0..5: method calls -> cases-N.jsonl.gz, trace-N.json
    python scripts/port_cases.py chain 0 [--seconds 55]    # computer against computer, resumable: chain-N-KKK.jsonl.gz
Output: artifacts/experiments/PORT-RULES-20261230/ (not in git). Needs the local memory dumps and saves of BATTLE-87/90 and
Unicorn: the game's own 43ad:0204 builds the battle lists. Nothing is run in DOS.
"""
import argparse
import base64
import dataclasses
import gzip
import hashlib
import inspect
import json
import random
import struct
import sys
import zlib
from collections import Counter
from pathlib import Path

from unicorn import x86_const

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "tests")]
import battle_sim as bs
import combat_model as cm
import game_rng as gr
import movement_model as mm
import order_model as om
import savedata_record as sr
import strategic_ai as ai
import strategy_model as st
import supply_model as sm
import terrain_tables
import test_battle_sim as tb
import test_movement_model as tm
import test_strategic_ai as ta
import test_strategy_model as tt
import test_supply_model as ts

OUT = ROOT / "artifacts/experiments/PORT-RULES-20261230"
NAMES = "france gazala kursk normandy ardennes berlin".split()
COSTS = 0xF000                                                  # 6 x 55 bytes of march costs: given from outside, not game data of DGROUP
SAVED = range(0x42, 0x27BF)
CLASSES = [bs.Battle, sm.Supply, sm.Headquarters, sm.Reorganization, sm.Computer, st.Strategy, mm.Movement, mm.Incidents, ai.Commander, om.Orders]


def campaign_image(n):
    m = bytearray(tb.Machine(tb.DUMPS[0]).reset())
    slot = sr.Savedata.parse((ROOT / "artifacts/experiments/BATTLE-90-20261226" / f"SAVEDATA.{NAMES[n]}").read_bytes()).slots[0]
    slot = sr.restore_pointers(slot)
    m[0x42:0x42 + len(slot)] = slot
    exe = (ROOT / "private/game-dos-working/main.exe").read_bytes()
    m[COSTS:COSTS + 330] = exe[terrain_tables.WEATHER_FILE:terrain_tables.WEATHER_FILE + 330]
    assert m[0x43] & 0x7F == n, (NAMES[n], m[0x43])
    return m


def diff(a, b):
    """Runs of b which differ from a: u16 address, u16 length, bytes."""
    out = bytearray()
    for i in range(0, 0x10000, 128):
        x, y = a[i:i + 128], b[i:i + 128]
        if x == y:
            continue
        j = 0
        while j < 128:
            if x[j] == y[j]:
                j += 1
                continue
            k = j + 1
            while k < 128 and x[k] != y[k]:
                k += 1
            out += struct.pack("<HH", i + j, k - j) + y[j:k]
            j = k
    return base64.b64encode(bytes(out)).decode()


class Traced(bytearray):
    """Records reads outside the saved range of bytes which the call has not written before, and negative indices."""
    reads, negative = set(), set()

    def start(self):
        self.written = set()
        return self

    def span(self, i):
        if isinstance(i, slice):
            return range(*i.indices(len(self)))
        if i < 0:
            Traced.negative.add(i)
            i += 0x10000
        return (i,)

    def __getitem__(self, i):
        for a in self.span(i):
            if a not in self.written and a not in SAVED:
                Traced.reads.add(a)
        return bytearray.__getitem__(self, i)

    def __setitem__(self, i, v):
        bytearray.__setitem__(self, i, v)
        self.written.update(self.span(i))


class Runaway(Exception):
    pass


class Fn:
    """A function given as an argument, with the description by which the TypeScript side builds the same one."""

    def __init__(self, f, *tag):
        self.f, self.tag = f, list(tag)

    def __call__(self, *a):
        return self.f(*a)


def plain(v, obj=None):
    if obj is not None and v is obj:
        return "self"
    if isinstance(v, Fn):
        return v.tag
    if isinstance(v, gr.GameRng):
        return {"generator": v.state}
    if dataclasses.is_dataclass(v):
        return {camel(f.name): plain(getattr(v, f.name)) for f in dataclasses.fields(v)}
    if isinstance(v, dict):
        return [[k, plain(x)] for k, x in v.items()]
    if isinstance(v, (list, tuple, range)):
        return [plain(x) for x in v]
    return v


def camel(name):
    head, *rest = name.split("_")
    return head + "".join(w.capitalize() for w in rest)


def dist_list(d):
    return sorted([x, y, v] for (x, y), v in d.items())


class Recorder:
    on = False
    depth = 0
    budget = 0                                                  # guard against endless loops of the models on odd states

    def __init__(self, path, base):
        self.base = bytes(base)
        self.file = gzip.open(path, "wt", compresslevel=4)
        self.line({"base": base64.b64encode(zlib.compress(self.base)).decode()})
        self.count, self.skipped, self.states, self.pools = Counter(), Counter(), 0, {}
        self.limit = 10 ** 9

    def line(self, v):
        self.file.write(json.dumps(v, separators=(",", ":")) + "\n")

    def state(self, image, pool):
        self.states += 1
        self.line({"state": self.states, "d": diff(self.base, image)})
        self.pools.setdefault(pool, []).append((self.states, bytes(image)))

    def pure(self, cls, name, func, args):
        """A function of its arguments alone (combat formulas)."""
        a = plain(args)                                        # before the call: it draws from the generator among them
        ret = func(*args)
        out = {"c": cls, "m": name, "a": a, "ret": plain(ret)}
        for x in args:
            if isinstance(x, gr.GameRng):
                out["rng"] = x.state
        self.line(out)
        self.count[f"{cls}.{camel(name)}"] += 1

    def run(self, obj, cls, name, call, args, state=None, prop=False):
        key = f"{cls}.{camel(name)}"
        real = obj.m
        pre = bytes(real)
        out = {"c": cls, "m": name, "a": None if prop else plain(args), "r": obj.rng.state}
        if state:
            out["s"] = state
            out["d"] = diff(self.state_image[state], pre)
        else:
            out["d"] = diff(self.base, pre)
        if hasattr(obj, "dist"):
            out["dist0"] = dist_list(obj.dist)
        if obj.__dict__.get("costs"):
            out["costs"] = True
        shots, battle = len(obj.shots), obj.__dict__.get("battle")
        traced = Traced(real).start()
        obj.m = traced
        Recorder.budget = 4_000_000
        try:
            ret = call()
            if inspect.isgenerator(ret):
                ret = list(ret)
        except (Exception, Runaway) as e:
            self.skipped[f"{key}: {type(e).__name__}"] += 1
            raise
        finally:
            obj.m = real
            real[:] = bytes(traced)
        out["o"] = diff(pre, real)
        out["ret"] = plain(ret, obj)
        out["rng"] = obj.rng.state
        if obj.shots[shots:]:
            out["shots"] = plain(obj.shots[shots:])
        if hasattr(obj, "dist"):
            out["dist"] = dist_list(obj.dist)
        if obj.__dict__.get("battle") is not battle:
            out["battle"] = plain(obj.battle)
        self.line(out)
        self.count[key] += 1
        return ret

    state_image = {}


def install(rec_box):
    """Every method of the model classes records a case when the test code calls it (not when another method does)."""
    def wrap(cls, name, f, prop=False):
        sig = inspect.signature(f)

        def method(self, *a, **k):
            rec = rec_box[0]
            if not Recorder.on or Recorder.depth or rec is None or rec.count[f"{cls.__name__}.{camel(name)}"] >= rec.limit:
                Recorder.depth += 1
                try:
                    return f(self, *a, **k)
                finally:
                    Recorder.depth -= 1
            bound = sig.bind(self, *a, **k)
            bound.apply_defaults()
            args = []
            for p, v in list(bound.arguments.items())[1:]:
                if sig.parameters[p].kind == inspect.Parameter.VAR_KEYWORD:       # load(div, goal, source, city= | other=)
                    args += [v.get("city", 0), v.get("other", 0)]
                else:
                    args.append(v)
            state, Recorder.state_id = Recorder.state_id, None
            self.__dict__.pop("rank_cities", None)               # a test stubs it out; the case is the whole method

            def call():
                Recorder.depth += 1
                try:
                    r = f(self, *a, **k)
                    return list(r) if inspect.isgenerator(r) else r
                finally:
                    Recorder.depth -= 1
            if rec.sample and random.random() < rec.sample:
                rec.sampled.append((rec.flow, bytes(self.m)))
            ret = rec.run(self, cls.__name__, name, call, args, state=state, prop=prop)
            return iter(ret) if inspect.isgeneratorfunction(f) else ret
        return method
    for cls in CLASSES:
        for name, f in list(cls.__dict__.items()):
            if name.startswith("__") or name == "number":
                continue
            if isinstance(f, property):
                setattr(cls, name, property(wrap(cls, name, f.fget, True)))
            elif inspect.isfunction(f):
                setattr(cls, name, wrap(cls, name, f))
    guard(bs.Battle, "w", 1)
    guard(mm.Movement, "around_cell", 20)
    guard(gr.GameRng, "rand", 4)


def guard(cls, name, cost):
    f = cls.__dict__[name]

    def counted(*a):
        Recorder.budget -= cost
        if Recorder.budget < 0:
            Recorder.budget = 10 ** 9
            raise Runaway
        return f(*a)
    setattr(cls, name, counted)


Recorder.state_id = None
Recorder.sample = 0.0


class Fake:
    """Stands for the Unicorn machine of the tests: the state is built the same way, the game's code is not run.
    Recording starts when the test calls the game: what follows are the calls of the model."""

    def __init__(self, image, real=None):
        self.image, self.real, self.mem = bytes(image), real, None
        self.mu, self.D, self.base, self.regs = self, 0, 0, dict(SP=0xFFC6)
        self.x = x86_const                                      # the next turn is a piece of code, run through mu

    def reset(self):
        self.mem = bytearray(self.image)
        if self.real:
            self.real.reset()
            self.real.mu.mem_write(self.real.D, self.image)
        return bytearray(self.image)

    def mem_write(self, at, data):
        if at == self.D and len(data) == 0x10000:
            self.mem[:] = data
            if self.real:
                self.real.mu.mem_write(self.real.D, bytes(data))

    def call(self, seg, off, *a, **k):
        if self.real and (seg, off) == (0x43AD, 0x204):
            self.real.call(seg, off)
            self.mem[:] = self.real.data()
        else:
            Recorder.on = True
        return 0

    def reg_write(self, *a):
        pass

    def emu_start(self, *a, **k):
        Recorder.on = True

    def data(self):
        return bytearray(self.mem)


# ---------------------------------------------------------------- states of the tests

def flows(rec, n, image, scale, part, parts):
    fake = Fake(image)
    battle = Fake(image, tb.Machine(tb.DUMPS[0]))
    plan = []
    for what, count in (("upkeep", 100), ("day", 40), ("fuel", 40), ("can_move", 30), ("hours", 30), ("city", 50), ("other", 50), ("zones", 40),
                        ("requests", 130), ("scheduled", 100), ("who", 40), ("with_city", 110), ("with_unit", 110), ("reserves", 40), ("refill", 50), ("ask", 80)):
        plan.append((f"supply-{what}", count, lambda seed, w=what: ts.compare(fake, seed, w)))
    for what, count in (("march", 250), ("casualties", 110), ("partisans", 50), ("fleet", 40), ("rockets", 40)):
        plan.append((f"move-{what}", count, lambda seed, w=what: tm.compare(fake, seed, w)))
    for what in tt.WHAT:
        plan.append((f"strategy-{what}", 130 if what in ("events", "weather", "winner") else 50, lambda seed, w=what: tt.compare(fake, seed, w)))
    ta.WHAT["orders"] = (0, 0)
    for what in ta.WHAT:
        plan.append((f"ai-{what}", 320 if what == "execute" else 130 if what == "orders" else 60, lambda seed, w=what: ta.compare(fake, seed, w)))
    plan.append(("battle", 110, lambda seed: tb.compare(battle, seed)))
    for flow, count, run in plan:
        rec.flow = flow
        rec.sample = 0.25 if flow in ("ai-division_turn", "ai-orders", "ai-execute", "supply-with_unit", "supply-requests", "move-march") else 0.0
        for i in range(part, max(parts, int(count * scale)), parts):
            seed = n * 100_000 + i
            random.seed(f"{flow}/{seed}")                       # the sampling of states
            Recorder.on = False
            if flow == "strategy-weather":
                rec.costs = bool(i % 4)
            try:
                run(seed)
            except (Exception, Runaway) as e:                   # the situation can't be built in this campaign, or the model fails on it
                rec.skipped[f"flow {flow}: {type(e).__name__}: {str(e)[:40]}"] += 1
            Recorder.on = False


def odd(m, r):
    """Deliberately strange values in the records which the rules read."""
    for q in range(0x7FC, 0x7FC + 256 * 13, 13):
        if r.random() < 0.5:
            m[q + 9], m[q + 10], m[q + 11] = r.randrange(256), r.randrange(256), r.randrange(256)
            struct.pack_into("<HH", m, q + 3, r.choice((0, 1, 9, 10, r.randrange(2000), r.randrange(65536))), r.choice((0, 3, r.randrange(65536))))
    for p in range(0x29C, 0x29C + 40 * 31, 31):
        if m[p + 0x12] != 0xFF and r.random() < 0.5:
            for k in range(0x13, 0x1E):
                m[p + k] = r.randrange(256)
            m[p + 0x1E] = r.randrange(256)
    for d in range(0x14FC, 0x14FC + 64 * 22, 22):
        for f in (6, 8, 10):
            if r.random() < 0.5:
                struct.pack_into("<H", m, d + f, r.choice((0, 1, 7, r.randrange(65536))))
        if r.random() < 0.3:
            m[d + 0xF], m[d + 0x14] = r.choice((0, 1, 99, 100, 199, 200, 201, 254, 255)), r.randrange(100)
    for c in range(0x1A7C, 0x1A7C + 21 * 68, 68):
        if m[c] and r.random() < 0.5:
            for f in range(0x17, 0x23, 2):
                struct.pack_into("<H", m, c + f, r.choice((0, 99, r.randrange(65536))))
            m[c + 0x23], m[c + 0x24] = r.randrange(100), r.randrange(100)
    m[0x4B], m[0x47], m[0x48] = r.randrange(5), r.randrange(24), r.randrange(6)


# ---------------------------------------------------------------- every method, with plausible and odd arguments

class Ctx:
    def __init__(self, s, r):
        self.s, self.r, m = s, r, s.m
        self.divs = [d for d in range(0x14FC, 0x14FC + 64 * 22, 22) if m[d + 0x15] & 4 and s.w(d)]
        self.all = list(range(0x14FC, 0x14FC + 64 * 22, 22))
        self.towns = [c for c in range(0x1A7C, 0x1A7C + 21 * 68, 68) if m[c]]

    def div(self):
        return self.r.choice(self.divs if self.r.random() < 0.9 else self.all)

    def live(self):
        return self.r.choice(self.divs)

    def reg(self):
        q, p = [], self.s.w(self.live())
        while p and len(q) < 12:
            q.append(p)
            p = self.s.w(p)
        return self.r.choice(q)

    def fighter(self):
        """A division of the battle lists (or a live one outside a battle)."""
        d = [self.s.w(bs.LISTS + 2 * i) for i in range(18)]
        return self.r.choice([x for x in d if x] or self.divs)

    def fighting_reg(self):
        q, p = [], self.s.w(self.fighter())
        while p and len(q) < 12:
            q.append(p)
            p = self.s.w(p)
        return self.r.choice(q) if q else self.reg()

    def officer(self):
        return 0x29C + 31 * self.r.randrange(40)

    def town(self):
        return self.r.choice(self.towns)

    def cell(self):
        c = self.r.random()
        if c < 0.4:
            d = self.live()
            x, y = self.s.m[d + 2], self.s.m[d + 3]
        elif c < 0.6:
            t = self.town()
            x, y = self.s.m[t + 0x15], self.s.m[t + 0x16]
        else:
            x, y = self.r.randrange(40), self.r.randrange(40)
        if self.r.random() < 0.5:
            x, y = x + self.r.randrange(-1, 2), y + self.r.randrange(-1, 2)
        return (min(max(x, 0), 39), min(max(y, 0), 39))

    def address(self):
        return self.r.randrange(0x42, 0x2700)

    def word(self):
        return self.r.choice((0, 1, 99, 255, 256, 32767, 32768, 65535, self.r.randrange(65536)))

    def side(self):
        return self.r.randrange(2)


def predicates(s):
    return [Fn(lambda p: s.m[p + 0x1E] & 7 == 1, "post", 1), Fn(lambda p: s.m[p + 0x1C] & 4, "mask", 0x1C, 4),
            Fn(lambda p: s.m[p + 0x1E] & 0x80, "mask", 0x1E, 0x80), Fn(lambda p: False, "never")]


def officers(s):
    return (Fn(lambda p: bool(s.m[p + 0x1E] & 0xC0) or s.m[p + 0x16] < 30, "weak"), Fn(lambda p: bool(s.m[p + 0x1E] & 7 or s.m[p + 0x1C] & 4), "busy"))


def specs():
    """(class, method) -> (pool of states, args(ctx))."""
    none = lambda c: []
    B, S, H, R, P, T, M, I, A, O = CLASSES
    div, live, reg, side, cell = (lambda c: [c.div()]), (lambda c: [c.live()]), (lambda c: [c.reg()]), (lambda c: [c.side()]), (lambda c: list(c.cell()))
    goal = lambda c: c.r.choice((c.s.target(c.s.me), c.cell(), c.s.cell(c.s.me), c.cell()))
    me = lambda c: [c.s.me, goal(c)]
    out = {
        (B, "w"): ("plain", lambda c: [c.r.choice((c.address(), 65535, -1, -240))]), (B, "put"): ("plain", lambda c: [c.r.choice((c.address(), 65535)), c.word()]),
        (B, "less"): ("plain", lambda c: [c.address(), c.word()]), (B, "add_byte"): ("plain", lambda c: [c.address(), c.r.randrange(256), c.r.choice((99, 5, 255))]),
        (B, "less_byte"): ("plain", lambda c: [c.address(), c.r.randrange(256)]), (B, "add_capped"): ("plain", lambda c: [c.address(), c.word(), c.word()]),
        (B, "chain"): ("plain", lambda c: [c.div()]), (B, "slot"): ("battle", lambda c: [c.side(), c.r.randrange(9)]),
        (B, "type"): ("plain", reg), (B, "cat"): ("plain", reg), (B, "side_of"): ("plain", live), (B, "division_of"): ("battle", lambda c: [c.r.choice((c.fighting_reg(), c.reg()))]),
        (B, "group"): ("plain", lambda c: [c.r.choice((c.div(), bs.GARRISON, 0))]), (B, "officer"): ("plain", lambda c: [c.r.choice(predicates(c.s)), c.side()]),
        (B, "post"): ("plain", lambda c: [c.side(), c.r.randrange(1, 5)]), (B, "leader"): ("plain", lambda c: [c.side(), c.r.randrange(4)]),
        (B, "commander"): ("battle", lambda c: [c.fighting_reg()]), (B, "regiment"): ("battle", lambda c: [c.fighting_reg()]),
        (B, "neighbour"): ("battle", lambda c: [c.r.randrange(8)]), (B, "division_at"): ("plain", cell), (B, "city_at"): ("plain", cell),
        (B, "here"): ("battle", none), (B, "direction"): ("battle", lambda c: [c.r.choice((c.fighter(), c.div()))]),
        (B, "readiness"): ("battle", lambda c: [c.fighting_reg()]), (B, "prepare"): ("battle", none), (B, "count"): ("plain", div),
        (B, "city_damage"): ("battle", none), (B, "tire_commanders"): ("battle", none), (B, "over"): ("battle", none), (B, "run"): ("battle", none),
        (B, "tick"): ("prepared", none), (B, "arrived"): ("battle", lambda c: [c.fighter()]), (B, "act"): ("prepared", lambda c: [c.fighting_reg()]),
        (B, "choose"): ("prepared", lambda c: [c.fighting_reg()]), (B, "shoot"): ("prepared", lambda c: [c.fighting_reg(), c.fighting_reg()]),
        (B, "ammo_cost"): ("prepared", lambda c: [c.fighting_reg(), c.fighting_reg()]),
        (B, "lose_supplies"): ("prepared", lambda c: (lambda q: [q, min(65535, c.s.w(q + 3) + c.r.randrange(200))])(c.fighting_reg())),
        (B, "remove_destroyed"): ("prepared", lambda c: [c.fighting_reg()]), (B, "unlink"): ("prepared", lambda c: (lambda q: [q, c.s.division_of(q)])(c.fighting_reg())),
        (B, "leave"): ("battle", lambda c: [c.r.choice((c.fighter(), c.div()))]), (B, "new_leader"): ("plain", live), (B, "staff_hit"): ("battle", lambda c: [c.fighter()]),
        (B, "hit_officer"): ("plain", lambda c: (lambda s, n: [Fn(lambda: c.s.post(s, n), "post", s, n), s, bool(c.r.randrange(2))])(c.side(), c.r.randrange(1, 4))),
        (B, "replace_officer"): ("plain", lambda c: [c.officer()]), (B, "army_division"): ("battle", side),
        (B, "can_enter"): ("battle", lambda c: [*c.cell(), c.fighter()]), (B, "mines"): ("battle", lambda c: [*c.cell(), c.side()]),
        (B, "retreats"): ("prepared", none), (B, "retreat"): ("prepared", lambda c: [c.fighter()]),
        (B, "minefield"): ("prepared", lambda c: [c.cell(), c.fighter()]), (B, "finish"): ("prepared", none), (B, "garrison_back"): ("prepared", none),
        (B, "results"): ("prepared", none),

        (S, "skill_level"): ("odd", side), (S, "divisions"): ("odd", none), (S, "around"): ("odd", div), (S, "owner"): ("odd", lambda c: [c.town()]),
        (S, "side_at"): ("odd", cell), (S, "land"): ("odd", cell), (S, "mean"): ("odd", lambda c: [c.div(), c.r.choice((9, 10, 11))]),
        (S, "clear_orders"): ("odd", lambda c: [c.div(), c.r.randrange(4)]), (S, "drop_order"): ("ai", div),
        (S, "give_order"): ("ai", lambda c: [c.div(), c.r.randrange(14), *c.r.choice(((c.live(), None), (None, c.cell())))]),
        (S, "rest"): ("ai", lambda c: [c.div(), c.cell()]), (S, "upkeep"): ("odd", none), (S, "food_per_hour"): ("odd", div),
        (S, "life"): ("odd", lambda c: (lambda d: [d, c.s.w(d), c.r.randrange(5)])(c.live())),
        (S, "initiative"): ("ai", lambda c: (lambda d: (lambda n: [d, n // 32, n % 8, n // 8 % 4])(c.s.number(d)))(c.live())),
        (S, "seen"): ("ai", lambda c: [c.r.choice((c.live(), c.live(), 0))]), (S, "entry_cost"): ("ai", lambda c: [*c.cell(), c.div(), c.side()]),
        (S, "day_income"): ("odd", none), (S, "move_fuel"): ("odd", div), (S, "can_move"): ("odd", div), (S, "need"): ("odd", div),
        (S, "transfer_hours"): ("odd", div), (S, "side_percent"): ("odd", side), (S, "goal"): ("odd", lambda c: [c.live(), c.side(), c.r.choice((0, c.town()))]),
        (S, "transfer"): ("plain", lambda c: (lambda a, b: [a, *c.r.choice(((c.town(), 0), (0, b)))])(c.live(), c.live())), (S, "save"): ("odd", none),

        (H, "power"): ("odd", lambda c: [c.r.randrange(158), c.word()]), (H, "zones"): ("odd", none), (H, "zone"): ("ai", cell),
        (H, "entrances"): ("ai", side), (H, "entrance"): ("ai", side), (H, "requests"): ("ai", none), (H, "forget"): ("ai", side),
        (H, "deliver"): ("asked", lambda c: (lambda s: [s, 0x142 + 13 * s])(c.side())),
        (H, "recruits"): ("asked", lambda c: [c.side(), c.town(), c.r.randrange(60)]),
        (H, "appear"): ("odd", lambda c: [c.div(), c.cell()]), (H, "mark"): ("odd", div),
        (H, "join"): ("odd", lambda c: [c.r.choice((c.spare_reg(), c.spare_reg())), c.div()]),
        (H, "new_division"): ("asked", lambda c: [c.side(), c.r.randrange(32), c.cell()]), (H, "scheduled"): ("asked", none), (H, "army_arrives"): ("asked", side),

        (R, "kind"): ("plain", div), (R, "slots"): ("plain", div), (R, "in_touch"): ("odd", lambda c: [c.r.choice((c.div(), c.div(), 0))]),
        (R, "headquarters_of"): ("odd", lambda c: [c.side(), c.r.randrange(4)]), (R, "under_control"): ("odd", lambda c: [c.r.choice((c.div(), c.div(), c.div(), 0))]),
        (R, "partners"): ("odd", live), (R, "candidates"): ("odd", side),
        (R, "pool"): ("plain", lambda c: (lambda a: [a, *c.r.choice(((c.town(), 0), (0, c.live())))])(c.live())),

        (R, "reorganize"): ("plain", lambda c: split(c)),

        (P, "city_in_touch"): ("odd", lambda c: [c.town()]), (P, "own_cities"): ("ai", none), (P, "reserves"): ("ai", none), (P, "refill"): ("ai", none),
        (P, "ask"): ("ai", none), (P, "apply"): ("plain", lambda c: [0x231 + 65 * c.side(), c.town(), c.r.randrange(256), c.r.randrange(3)]),
        (P, "available"): ("plain", lambda c: [c.side(), c.r.randrange(8)]), (P, "shortage"): ("ai", side),
        (P, "ask_battalion"): ("ai", lambda c: (lambda s: [s, 0x231 + 65 * s])(c.side())),
        (P, "draw_battalion"): ("plain", lambda c: [c.spare_reg(), c.r.randrange(6), c.r.randrange(2)]),
        (P, "ask_regiment"): ("ai", lambda c: (lambda s: [s, 0x231 + 65 * s])(c.side())),

        (T, "campaign"): ("odd", none), (T, "month_days"): ("odd", lambda c: [c.r.choice((0, 4, 60, 160, c.r.randrange(256))), c.r.randrange(1, 13)]),
        (T, "shuffle"): ("plain", none), (T, "next_turn"): ("odd", none), (T, "winner"): ("odd", none), (T, "weather"): ("plain", none), (T, "level"): ("odd", side),
        (T, "officers_heal"): ("odd", none), (T, "cities_repair"): ("odd", none), (T, "storm"): ("storm", none), (T, "bridge_lost"): ("plain", cell),
        (T, "noon"): ("odd", none), (T, "morale"): ("odd", lambda c: [c.side(), c.r.choice((-1, 1))]), (T, "arrival"): ("odd", side),
        (T, "effect"): ("odd", lambda c: [c.r.choice((4, 6, 14, 24, 34, 44, 102, 156, 210, 220, 270, 320, 0, 999))]), (T, "events"): ("odd", lambda c: [0x7494]),

        (M, "speed"): ("ai", live), (M, "target"): ("ai", live), (M, "around_cell"): ("plain", cell),
        (M, "field"): ("ai", lambda c: (lambda d: [d, c.s.number(d) // 32, c.cell(), (c.s.m[d + 2], c.s.m[d + 3])])(c.live())),
        (M, "next_cell"): ("ai", lambda c: (lambda d: [(c.s.m[d + 2], c.s.m[d + 3]), c.way(d)])(c.live())),
        (M, "unmark"): ("plain", live), (M, "march"): ("ai", lambda c: [c.s.w(0x6C), c.r.randrange(2)]),
        (M, "contact"): ("ai", lambda c: [c.live(), c.side()]), (M, "mine"): ("ai", lambda c: (lambda d: [d, c.s.number(d) // 32, c.cell()])(c.live())),
        (M, "look"): ("ai", lambda c: (lambda d: [d, c.s.number(d) // 32])(c.live())),
        (M, "casualties"): ("ai", lambda c: [c.live(), c.r.choice((0, 10, 50, 100)), c.r.choice((1, 3, 10, 30)), c.r.choice((1, 10, 30, 300)), bool(c.r.randrange(2))]),
        (M, "percent"): ("plain", lambda c: [c.word(), c.word()]),
        (M, "battalion_lost"): ("ai", lambda c: (lambda d: (lambda n: [c.s.w(d), d, n // 32, n // 8, c.r.randrange(2), bool(c.r.randrange(2)), bool(c.r.randrange(2))])(c.s.number(d)))(c.live())),
        (M, "officer_hit"): ("odd", lambda c: (lambda s: [0x29C + 0x26C * s + 31 * c.r.randrange(20), s])(c.side())),

        (I, "weak"): ("odd", div), (I, "partisans"): ("odd", none), (I, "fleet"): ("fleet", none), (I, "rockets"): ("rockets", none),

        (A, "side"): ("ai", none), (A, "group"): ("ai", none), (A, "me"): ("ai", none), (A, "army"): ("ai", none), (A, "staff"): ("ai", none), (A, "hard"): ("ai", none),
        (A, "cell"): ("ai", div), (A, "town"): ("ai", lambda c: [c.town()]), (A, "priorities"): ("ai", none), (A, "army_divisions"): ("ai", lambda c: [c.r.randrange(4)]),
        (A, "side_divisions"): ("ai", side), (A, "alive"): ("ai", div), (A, "goals"): ("ai", lambda c: [c.r.randrange(4)]),
        (A, "give"): ("ai", lambda c: [c.div(), c.r.randrange(14), *c.r.choice(((c.live(), (0, 0)), (None, c.cell())))]),
        (A, "orders"): ("ai", none), (A, "headquarters_turn"): ("ai", none), (A, "rank_cities"): ("ai", none), (A, "signed"): ("ai", lambda c: [c.r.choice((0x26F6, c.address()))]),
        (A, "officers_posts"): ("ai", none), (A, "substitute"): ("ai", lambda c: [0x29C + 0x26C * c.s.side + 31 * c.r.randrange(20), *officers(c.s)]),
        (A, "name_headquarters"): ("ai", none), (A, "cells"): ("ai", cell), (A, "air"): ("ai", none), (A, "strike"): ("ai", none),
        (A, "strike_target"): ("ai", none), (A, "transports"): ("ai", none), (A, "airborne"): ("air", none), (A, "landing"): ("ai", lambda c: [c.s.staff, c.town()]),
        (A, "free_units"): ("ai", none), (A, "free_battalions"): ("ai", none), (A, "air_supply"): ("air", none), (A, "garrison_need"): ("odd", lambda c: [c.town()]),
        (A, "spies"): ("ai", none), (A, "army_turn"): ("ai", none), (A, "centre"): ("ai", lambda c: [c.r.randrange(4)]), (A, "men_for"): ("ai", lambda c: [c.town()]),
        (A, "able"): ("ai", lambda c: [c.r.randrange(4), c.town()]), (A, "choose_goals"): ("ai", none),
        (A, "hold_point"): ("ai", lambda c: [c.r.choice(c.s.goals(c.s.m[0x66]))]), (A, "division_turn"): ("ai", none), (A, "decide"): ("ai", none),
        (A, "spare"): ("ai", lambda c: [c.town()]), (A, "lacks"): ("ai", lambda c: [c.town()]),
        (A, "nearest_city"): ("ai", lambda c: [c.r.choice((Fn(c.s.spare, "spare"), Fn(c.s.lacks, "lacks")))]), (A, "is_goal"): ("ai", lambda c: [c.town()]),
        (A, "go_for_supplies"): ("ai", none), (A, "go_to_goal"): ("ai", none), (A, "attack"): ("ai", none), (A, "suppliers"): ("ai", none),
        (A, "poorer"): ("ai", lambda c: [c.div(), [c.r.choice((10, 100, 999)) for _ in range(3)]]), (A, "engineers"): ("ai", none),
        (A, "open_way"): ("ai", div), (A, "free_field"): ("way", None),

        (O, "execute"): ("ai", none), (O, "valid"): ("ai", div), (O, "count_down"): ("odd", lambda c: [c.r.randrange(-3, 300)]),
        (O, "count_up"): ("odd", lambda c: [c.r.randrange(-3, 300)]), (O, "beside"): ("ai", me), (O, "hours"): ("ai", lambda c: [c.r.randrange(12), c.r.randrange(8), c.r.choice((19, 24)), c.r.randrange(4)]),
        (O, "chief"): ("ai", none), (O, "battle_hours"): ("ai", lambda c: [c.r.choice((60, 65))]), (O, "machines"): ("odd", lambda c: [c.div(), c.r.randrange(8)]),
        (O, "work_hours"): ("ai", lambda c: [*c.r.choice(((8, 45, 96), (10, 35, 80), (5, 45, 0)))]),
        (O, "go"): ("ai", me), (O, "attack_city"): ("ai", lambda c: c.ordered(1)), (O, "known_target"): ("ai", lambda c: c.ordered(c.r.choice((2, 9, 0)))),
        (O, "attack_unit"): ("ai", lambda c: c.ordered(2)), (O, "start_battle"): ("ai", me), (O, "strength"): ("odd", div), (O, "arms_power"): ("odd", reg),
        (O, "defend"): ("ai", lambda c: c.ordered(3)),
        (O, "work"): ("ai", lambda c: [*me(c), c.r.choice(((8, 45, 96), (10, 35, 80), (5, 45, 0))), Fn(lambda a: c.s.m.__setitem__(a, c.s.m[a] | 0x80), "or80")]),
        (O, "lay_mines"): ("ai", lambda c: c.ordered(4)), (O, "sweep"): ("ai", lambda c: c.ordered(5)), (O, "build_bridge"): ("ai", lambda c: c.ordered(6)),
        (O, "blow_bridge"): ("ai", lambda c: c.ordered(7)), (O, "own_city"): ("ai", lambda c: c.ordered(8)), (O, "from_city"): ("ai", lambda c: c.ordered(8)),
        (O, "from_unit"): ("ai", lambda c: c.ordered(9)), (O, "load"): ("ai", lambda c: (lambda t, u: [*me(c), *c.r.choice(((0, 0, 0), (t, t, 0), (u, 0, u)))])(c.town(), c.live())),
        (O, "repair_city"): ("ai", lambda c: c.ordered(10)), (O, "repair_unit"): ("ai", lambda c: c.ordered(11)),
        (O, "repair"): ("ai", lambda c: (lambda t: [*me(c), t, range(t + 0x25, t + 0x43, 5), c.r.randrange(2)])(c.town())),
        (O, "follow"): ("ai", lambda c: c.ordered(12)), (O, "relax"): ("ai", lambda c: c.ordered(13)),
    }
    return out


def split(c):
    """Two units, or a unit and a garrison, and everything they have dealt out between them at random."""
    s, r = c.s, c.r
    div = c.live()
    kin = [d for d in c.divs if d != div and s.number(d) // 32 == s.number(div) // 32 and s.kind(d) == s.kind(div)]
    city, other = (c.town(), 0) if r.random() < 0.5 or not kin else (0, r.choice(kin))
    table = s.pool(div, city, other)[0]
    parts = [[], []]
    for kind, (n, *_) in table.items():
        k = r.choice((0, n, r.randrange(n + 1)))
        parts[0].append((kind, k)); parts[1].append((kind, n - k))
    for p in parts:
        p[:] = [b for b in p if b[1] or r.random() < 0.2]
        r.shuffle(p)
    return [div, parts[0][:6], parts[1][:6], city, other]


def spare_reg(c):
    side = c.r.randrange(2)
    return 0x7FC + 0x680 * side + 13 * c.r.randrange(128)


def way(c, d):
    """Distances of a real way search, so that next_cell has something to follow."""
    s = c.s
    goal = c.cell()
    s.field(d, s.number(d) // 32, goal, (s.m[d + 2], s.m[d + 3]))
    return goal


def ordered(c, kind):
    """The division whose turn it is gets an order of this kind to a target nearby: [division, target cell]."""
    s, r = c.s, c.r
    d = s.me
    ta.set_order(s, r, d, c.divs, c.towns)
    s.m[d + 0xE] = kind
    x, y = s.cell(d)
    near = r.choice([(x, y), *s.around_cell(x, y)])
    if kind in (2, 9, 11, 12):
        other = r.choice(c.divs)
        s.put(d + 0xC, other)
        if r.random() < 0.7:
            s.m[other + 2], s.m[other + 3] = near
            s.m[other + 0x15] |= 4
            s.mark(other)
    else:
        s.m[d + 0xC], s.m[d + 0xD] = near
        if kind in (1, 8, 10) and r.random() < 0.8:
            t = c.town()
            s.m[0x20B6 + near[0] + 40 * near[1]] = s.m[0x20B6 + near[0] + 40 * near[1]] & 0xF0 | 1
            s.m[t + 0x15], s.m[t + 0x16] = near
    return [d, s.target(d) if r.random() < 0.9 else c.cell()]


Ctx.spare_reg, Ctx.way, Ctx.ordered = spare_reg, way, ordered


def make_pools(rec, n, image, sampled, part):
    r = random.Random(f"pools{n}-{part}")
    fake = Fake(image)

    def build(seed):
        m, rr = ts.situation(fake, seed)
        return m, rr
    rec.state(image, "plain")
    for i in range(20):
        m, rr = build(n * 100_000 + 7000 + 100 * part + i)
        rec.state(m, "plain")
        odd(m, random.Random(i + 100 * n + 1000 * part))
        rec.state(m, "odd")
        a = sm.Computer(bytearray(m))
        ts.ask(a, rr, [d for _, d in a.divisions()])
        a.m[0x56], a.m[0x57] = r.choice((0x20, 0x3F)), r.choice((0x20, 0x3F))
        rec.state(a.m, "asked")
        w = bytearray(m)
        w[0x48] = 5
        if n == 3:
            w[0x45] = r.choice((6, 7, 9))
        rec.state(w, "storm")
        for name, weather in (("fleet", 1), ("rockets", 1)):
            v = bytearray(m)
            v[0x45], v[0x46], v[0x47], v[0x48] = r.choice((6, 7)), r.randrange(14, 28), r.choice((8, 12, 16)), r.randrange(weather + 1)
            for q in range(0x7FC, 0x7FC + 256 * 13, 13):
                v[q + 12] |= 2
            rec.state(v, name)
    ais = [m for flow, m in sampled if flow.startswith("ai-")]
    r.shuffle(ais)
    for i, m in enumerate(ais[:60]):
        m = bytearray(m)
        rec.state(m, "ai")
        for s in range(2):
            p = 0x21A + 65 * s
            struct.pack_into("<HH", m, p + 0xC, r.choice((5, 500)), r.choice((5, 60, 500)))
            struct.pack_into("<H", m, p + 0x14, r.choice((700, 5000)))
            m[p + 0x3F] = 0xFF
            m[0x56 + s] = 0x18
        m[0x47] = r.choice((8, 12, 16))
        if i % 2:
            odd(m, r)
        rec.state(m, "air")
    machine = Fake(image, tb.Machine(tb.DUMPS[0]))
    made = 0
    for i in range(200):
        m = machine.reset()
        try:
            tb.scramble(m, random.Random(n * 1000 + 250 * part + i))
        except Exception:
            continue
        machine.mem_write(0, bytes(m))
        machine.call(0x43AD, 0x204)
        start = machine.data()
        Recorder.on = False
        rec.state(start, "battle")
        b = bs.Battle(bytearray(start))
        b.rng.state = r.getrandbits(32)
        b.m[bs.gr.STATE_DS:bs.gr.STATE_DS + 4] = b.rng.state.to_bytes(4, "little")
        b.m[0x3E57] = r.choice((0, 20, 35, 45))
        if i % 3 == 0:
            odd(b.m, r)
            for k in (0x2FA8, 0x2FAA):
                b.put(k, r.randrange(2))
        rec.state(b.m, "battle")
        Recorder.budget = 10 ** 8
        try:
            b.prepare()
        except (Exception, Runaway):
            continue
        rec.state(b.m, "prepared")
        made += 1
        if made >= 40:
            break


def sweep(rec, n, per, part):
    table = specs()
    missing = [(c.__name__, k) for c in CLASSES for k, v in c.__dict__.items()
               if not k.startswith("__") and (inspect.isfunction(v) or isinstance(v, property)) and (c, k) not in table and k not in ("number",)]
    assert not missing, missing
    rec.state_image = {i: m for pool in rec.pools.values() for i, m in pool}
    for (cls, name), (pool, args) in table.items():
        r = random.Random(f"{n}-{part}/{cls.__name__}/{name}")
        done = tries = 0
        states = rec.pools.get(pool) or rec.pools.get("ai" if pool in ("way", "air") else "plain")
        while done < per and tries < per * 3:
            tries += 1
            Recorder.on = False
            sid, image = r.choice(states if pool != "way" else rec.pools["ai"])
            s = cls(bytearray(image))
            s.rng.state = r.getrandbits(32) if tries % 2 else s.rng.state
            Recorder.budget = 10 ** 8
            try:
                c = Ctx(s, r)
                if name == "weather" and r.random() < 0.8:
                    s.costs = lambda k: COSTS + 55 * k
                if pool == "way":                                 # free_field continues from its own goal
                    d, goal = c.live(), c.cell()
                    s.dist = {goal: 0}
                    a = [d, goal, (s.m[d + 2], s.m[d + 3])]
                else:
                    a = args(c)
                f = inspect.getattr_static(cls, name)
                Recorder.on = True
                if isinstance(f, property):
                    Recorder.state_id = sid
                    getattr(s, name)
                else:
                    Recorder.state_id = sid
                    ret = s.load(*a[:3], city=a[3], other=a[4]) if name == "load" else getattr(s, name)(*a)
                    if inspect.isgenerator(ret):
                        list(ret)
                done += 1
            except (Exception, Runaway) as e:
                rec.skipped[f"sweep {cls.__name__}.{camel(name)}: {type(e).__name__}"] += 1
            finally:
                Recorder.on, Recorder.state_id, Recorder.depth = False, None, 0
    for i in range(per):                                          # the static method
        r = random.Random(100 * part + i)
        d = r.choice((0, 0x14FC + 22 * r.randrange(64), bs.GARRISON, r.randrange(65536)))
        sid, image = rec.pools["plain"][0]
        rec.line({"c": "Battle", "m": "number", "a": [d], "s": sid, "d": "", "r": 0, "o": "", "ret": bs.Battle.number(d), "rng": 0})
        rec.count["Battle.number"] += 1


def pure(rec, n, per, part):
    r = random.Random(500 + n + 10 * part)
    byte = lambda: r.choice((0, 1, 30, 50, 99, 100, 255, r.randrange(256)))

    def regiment():
        o = cm.Officer(*(byte() for _ in range(6)))
        return cm.Regiment(r.randrange(8), byte(), byte(), byte(), r.randrange(8), byte(), r.choice((1, 99, 1000, r.randrange(65536))), byte(), byte(), byte(),
                           bool(r.randrange(2)), o, byte(), bool(r.randrange(2)))
    for i in range(per * 3):
        t, a, rng = regiment(), regiment(), gr.GameRng(r.getrandbits(32))
        if i % 3 == 0:                                           # a close pair: every comparison can go both ways
            t = dataclasses.replace(a, cat=r.randrange(8), strength=byte())
        weather, terrain, hour, difficulty = r.randrange(6), r.choice((0, 15, 20, 45, 255)), r.randrange(24), r.randrange(5)
        reach, distance = r.choice((None, None, 0, 1, 3, 7)), r.randrange(1, 8)
        for name, args in (("is_night", [hour]), ("hit_chance", [t, a, weather, terrain, bool(r.randrange(2)), reach]), ("fire", [t, a, reach]),
                           ("defence", [t, rng, difficulty]), ("effective", [a]), ("bombard", [a]),
                           ("losses", [r.choice((t, t, t, None)), a, rng, weather, terrain, hour, difficulty]),
                           ("losses_tactical", [r.choice((t, t, t, None)), a, rng, weather, terrain, hour, difficulty, distance, r.random() < 0.1]),
                           ("apply_ratio", [t, a, rng, r.choice((0, 9, 100, r.randrange(65536))), weather, terrain, hour])):
            rec.pure("combat", name, getattr(cm, name), args)
        for name in ("skill", "quality"):
            rec.line({"c": "combat", "m": name, "a": plain([a]), "ret": getattr(a, name)})
            rec.count[f"combat.{name}"] += 1
        g = gr.GameRng(r.getrandbits(32))
        state = g.state
        name = r.choice(("srand", "rand", "random", "random"))
        arg = [] if name == "rand" else [r.choice((0, 1, 2, 100, 65535, 65536, -1, r.randrange(70000)))]
        ret = getattr(g, name)(*arg)
        rec.line({"c": "rng", "m": name, "a": arg, "r": state, "ret": ret, "rng": g.state})
        rec.count[f"rng.{name}"] += 1


def cases(n, scale, part, parts):
    OUT.mkdir(parents=True, exist_ok=True)
    image = campaign_image(n)
    box = [None]
    install(box)
    rec = box[0] = Recorder(OUT / f"cases-{n}-{part}.jsonl.gz", image)
    rec.sampled, rec.flow, rec.costs = [], "", False
    weather = st.Strategy.weather

    def with_costs(self):
        if rec.costs:
            self.costs = lambda k: COSTS + 55 * k
        return weather(self)
    st.Strategy.weather = with_costs
    flows(rec, n, image, scale, part, parts)
    rec.costs = False
    make_pools(rec, n, image, rec.sampled, part)
    per = max(3, int(60 * scale / parts))
    sweep(rec, n, per, part)
    pure(rec, n, per, part)
    rec.file.close()
    (OUT / f"trace-{n}-{part}.json").write_text(json.dumps(dict(reads=sorted(Traced.reads), negative=sorted(Traced.negative), skipped=rec.skipped, count=rec.count)))
    print(n, "cases", sum(rec.count.values()), "methods", len(rec.count), "skipped", sum(rec.skipped.values()), "states", rec.states)


# ---------------------------------------------------------------- whole turns, computer against computer

def chain_step(s, machine, turn, trace):
    """One turn: the next division, on a new hour the hourly functions of 2389:0ba8 (docs/STRATEGY.md), its orders, their execution,
    a battle. The order of the hourly calls is this driver's own; check-rules.mjs repeats it."""
    s.next_turn()
    m = s.m
    if m[0x2F8C] & 4:
        if m[0x2F8C] & 2:
            if m[0x47] == 0:
                s.day_income()
            else:
                s.noon()
                s.events()
        for name in ("weather", "partisans", "fleet", "rockets", "officers_heal", "cities_repair", "storm", "zones", "requests", "scheduled", "upkeep"):
            getattr(s, name)()
        m[0x2F8C] = 0
    win = s.winner()
    info = {"win": plain(win)}
    if s.alive(s.me) and s.orders():
        s.execute()
        if s.battle:
            s.save()
            before = bytes(m)
            poke = machine_lists(machine, before, turn)
            apply_diff(m, poke)
            info["lists"] = poke
            b = bs.Battle(m)
            b.run()
            s.rng.state = b.rng.state
            info["battle"] = plain(s.battle)
            info["shots"] = len(b.shots)
            s.battle = None
            s.put(0x2F8E, 0)
    s.save()
    return info


def machine_lists(machine, image, turn):
    """The battle lists, built by the game's own 43ad:0204; who commands is drawn here (the game asks in 43ad:0434)."""
    machine.reset()
    machine.mu.mem_write(machine.D, image)
    machine.call(0x43AD, 0x204)
    got = machine.data()
    top = machine.regs["SP"] - 0x400
    got[top:] = image[top:]
    r = random.Random(turn)
    for a in (0x2FA8, 0x2FAA):
        got[a], got[a + 1] = r.randrange(2), 0
    got[0x3E57] = 20
    return diff(image, got)


def apply_diff(m, text):
    d = base64.b64decode(text)
    i = 0
    while i < len(d):
        a, n = struct.unpack_from("<HH", d, i)
        m[a:a + n] = d[i + 4:i + 4 + n]
        i += 4 + n


def chain(n, seconds, turns):
    import pickle
    import time
    OUT.mkdir(parents=True, exist_ok=True)
    saved = OUT / f"chain-{n}.state"
    if saved.exists():
        state = pickle.loads(saved.read_bytes())
    else:
        m = campaign_image(n)
        m[0x5A:0x62] = bytes(8)                                  # nobody is a player
        state = dict(m=bytes(m), turn=0, part=0, reads=set(), done=False, battles=0)
    if state["done"] or state["turn"] >= turns:
        print(n, "chain finished at turn", state["turn"], "battles", state["battles"], state.get("end"))
        return
    s = om.Orders(Traced(state["m"]).start())
    s.costs = lambda k: COSTS + 55 * k
    machine = tb.Machine(tb.DUMPS[0])
    part = state["part"]
    out = gzip.open(OUT / f"chain-{n}-{part:03d}.jsonl.gz", "wt", compresslevel=4)
    out.write(json.dumps(dict(campaign=n, turn=state["turn"], rng=s.rng.state, image=base64.b64encode(zlib.compress(bytes(s.m))).decode())) + "\n")
    Traced.reads = state["reads"]
    start = time.monotonic()
    while time.monotonic() - start < seconds and state["turn"] < turns:
        s.m.written = set()
        real = s.m
        try:
            info = chain_step(s, machine, state["turn"], None)
        except Exception as e:
            import traceback
            state["done"], state["end"] = True, f"model error at turn {state['turn'] + 1}: {type(e).__name__} {e} {traceback.format_exc()[-300:]}"
            break
        state["turn"] += 1
        state["battles"] += "battle" in info
        info.update(t=state["turn"], h=hashlib.sha1(bytes(real)).hexdigest()[:16], rng=s.rng.state)
        out.write(json.dumps(info, separators=(",", ":")) + "\n")
        if info["win"]:
            state["done"], state["end"] = True, f"winner {info['win']} on {1940 + s.m[0x44]}-{s.m[0x45]}-{s.m[0x46]}"
            break
    out.close()
    state.update(m=bytes(s.m), part=part + 1, reads=Traced.reads)
    saved.write_bytes(pickle.dumps(state))
    print(n, "turn", state["turn"], "battles", state["battles"], "date", 1940 + s.m[0x44], s.m[0x45], s.m[0x46], s.m[0x47], state.get("end", ""))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=("cases", "chain"))
    ap.add_argument("campaign", type=int, nargs="?")
    ap.add_argument("--scale", type=float, default=1.0)
    ap.add_argument("--seconds", type=float, default=55)
    ap.add_argument("--part", type=int, default=0, help="cases: one of --parts independent pieces of the campaign")
    ap.add_argument("--parts", type=int, default=1)
    ap.add_argument("--turns", type=int, default=20000)
    a = ap.parse_args(argv)
    if a.what == "cases":
        cases(a.campaign, a.scale, a.part, a.parts)
    elif a.what == "chain":
        chain(a.campaign, a.seconds, a.turns)


if __name__ == "__main__":
    main()
