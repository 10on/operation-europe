import copy, hashlib, json, random, struct, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from emu import *
mu = machine()
exe_sha = hashlib.sha256(exe).hexdigest()
initial = bytes(mu.mem_read(D, 0x10000))
TYPES, RA, RT, DA, DT, POS = 0x3332, 0x7FC, 0x7FC + 13, 0x14FC, 0x14FC + 32 * 22, 0xF000
KEYS = "cat at ap defence rng flags strength b9 b10 fatigue lead armyLeader human".split()

def run(c):
    mu.mem_write(D, initial)
    mu.mem_write(D + 0x29C, b"\0" * 0x4D8)
    for i in range(40):
        mu.mem_write(D + 0x29C + i * 31 + 0x12, b"\xff")
    def officer(addr, o, post, group):
        rec = bytearray(31)
        rec[0x12], rec[0x13], rec[0x15] = 1, o["leader"], o["bravery"]
        rec[0x18:0x1C] = bytes((o["inf"], o["arty"], o["tanks"], o["exp"]))
        rec[0x1C], rec[0x1E] = group, post
        mu.mem_write(D + addr, bytes(rec))
    for side, (u, sup, reg, div, ty) in enumerate(((c["attacker"], c["supply"]["attacker"], RA, DA, 1), (c["target"], c["supply"]["target"], RT, DT, 2))):
        block = 0x29C + side * 0x26C
        officer(block, dict(leader=u["armyLeader"], bravery=0, inf=0, arty=0, tanks=0, exp=0), 1, 0)
        officer(block + 31, u["officer"], 0, 4)
        rec = bytearray(mu.mem_read(D + TYPES + ty * 13, 13))
        rec[4:8], rec[11], rec[12] = bytes((u["cat"], u["at"], u["ap"], u["defence"])), u["rng"], u["flags"]
        mu.mem_write(D + TYPES + ty * 13, bytes(rec))
        mu.mem_write(D + reg, struct.pack("<HBHHHBBBB", 0, ty, u["strength"], 0, POS, u["b9"], u["b10"], u["fatigue"], side << 7 | u["lead"]))
        mu.mem_write(D + div, struct.pack("<H3H", reg, 0, 0, 0)[:2] + bytes(4) + struct.pack("<3H", sup["ammunition"], sup["fuel"], sup["food"]) + bytes(10))
        mu.mem_write(D + 0x5E + side * 2, struct.pack("<H", u["human"]))
        mu.mem_write(D + 0x2FA8 + side * 2, b"\0\0")
    mu.mem_write(D + 0x2FAE, struct.pack("<18H", DA, *[0] * 8, DT, *[0] * 8))
    mu.mem_write(D + 0x47, bytes((c["hour"], c["weather"])))
    mu.mem_write(D + 0x4B, bytes((c["difficulty"],)))
    mu.mem_write(D + 0xC6F4, struct.pack("<I", c["seed"]))
    if c["kind"] == "auto":
        mu.mem_write(D + 0x3E57, bytes((c["terrain"],)))
        got = call(mu, 0x3FE9, 0x588, AX=RT, DX=0xF100, BX=RA)
    else:
        ax, ay, tx, ty = 2, 2, 2 + c["distance"], 2
        mu.mem_write(D + POS, bytes((ax, ay))); mu.mem_write(D + POS + 16, bytes((tx, ty)))
        mu.mem_write(D + RT + 7, struct.pack("<H", POS + 16))
        mu.mem_write(D + 0xCF00 + tx + 14 * ty, bytes((c["cellCode"],)))
        # the game looks the terrain up itself: DS:0x3E56[DS:0xB31A[code]]
        c["terrain"] = mu.mem_read(D + 0x3E56 + mu.mem_read(D + 0xB31A + c["cellCode"], 1)[0], 1)[0]
        mu.mem_write(D + 0x3DBE, b"\xff" * 30)
        got = call(mu, 0x3DB6, 0x548, AX=RT, DX=0xF100, BX=RA)
        assert struct.unpack("<H", mu.mem_read(D + 0xF100, 2))[0] == 0
    return got, struct.unpack("<I", mu.mem_read(D + 0xC6F4, 4))[0]

r = random.Random(133)
def officer():
    return dict(leader=r.randrange(30, 70), bravery=r.randrange(30, 70), inf=r.randrange(30, 70), arty=r.randrange(30, 70), tanks=r.randrange(30, 70), exp=r.randrange(10, 60))
def unit(cat):
    return dict(cat=cat, at=r.randrange(20, 90), ap=r.randrange(20, 90), defence=r.randrange(10, 60), rng=r.choice((2, 3, 5)), flags=0,
                strength=r.randrange(400, 900) if cat == 0 else r.randrange(40, 99), b9=r.randrange(20, 80), b10=r.randrange(20, 80),
                fatigue=r.randrange(40), lead=False, officer=officer(), armyLeader=r.randrange(1, 99), human=True)
def supply():
    return dict(ammunition=r.randrange(2000, 9000), fuel=r.randrange(2000, 9000), food=r.randrange(2000, 9000))

# cell codes of different terrain values, read from the game's own tables
codes = {}
for code in range(0x21):
    v = mu.mem_read(D + 0x3E56 + mu.mem_read(D + 0xB31A + code, 1)[0], 1)[0]
    codes.setdefault(v, code)
codes = [codes[v] for v in sorted(codes)]

def base(kind):
    cat_a, cat_t = r.choice((0, 3, 4)), r.choice((0, 1, 3))
    c = dict(kind=kind, attacker=unit(cat_a), target=unit(cat_t), weather=r.choice((0, 1)), hour=12, difficulty=2,
             terrain=1, supply=dict(attacker=supply(), target=supply()), seed=r.getrandbits(32))
    if kind == "tactical":
        c.update(distance=1, cellCode=codes[1])
    return c

def vary(c, factor, n):
    v = copy.deepcopy(c)
    if factor == "terrain":
        if c["kind"] == "auto":
            v["terrain"] = (20, 45)[n]
        else:
            v["cellCode"] = codes[-1] if n == 0 else codes[-3]
    elif factor == "weather":
        v["weather"] = (3, 5)[n]
    elif factor == "commander":                      # the commander's leadership, bravery and experience
        o = v["attacker" if n == 0 else "target"]["officer"]
        o.update(leader=99, bravery=99, exp=99)
    elif factor == "skill":
        u = v["attacker" if n == 0 else "target"]
        u["officer"][{0: "inf", 1: "inf", 2: "inf", 3: "tanks", 4: "arty"}[u["cat"]]] = 99
    elif factor == "supply":
        v["supply"]["attacker" if n == 0 else "target"] = dict(ammunition=(1, 30000)[n], fuel=0, food=0)
    elif factor == "vehicle":                        # only the category of one unit type changes
        u = v["attacker" if n == 0 else "target"]
        u["cat"] = 3 if u["cat"] == 0 and n == 0 else 0 if n == 0 else 6 if u["cat"] != 6 else 0
    return v

cases = []
for kind in ("auto", "tactical"):
    for factor in ("terrain", "weather", "commander", "skill", "supply", "vehicle"):
        for n in range(2):
            for _ in range(5000):
                a = base(kind); b = vary(a, factor, n)
                if a == b:
                    continue
                ra, rb = run(a), run(b)
                if ra[0] and (factor == "supply" or ra[0] != rb[0] and rb[0]):
                    break
            else:
                raise SystemExit(f"no pair for {kind} {factor} {n}")
            if factor == "supply":
                assert ra == rb, "supply changes the losses"
            for tag, c, res in (("a", a, ra), ("b", b, rb)):
                c.update(pair=f"{kind} {factor} {n + 1}", factor=factor, variant=tag, losses=res[0], state=res[1])
                cases.append(c)
# the edge of the hit chance, found on the game's code alone: the highest roll that hits and the lowest that misses
def first_draw(seed):
    mu.mem_write(D + 0xC6F4, struct.pack("<I", seed))
    roll = call(mu, 0x19F6, 0xD4, AX=100)
    return roll, struct.unpack("<I", mu.mem_read(D + 0xC6F4, 4))[0]
seed_of = {}
for seed in range(1, 5000):
    seed_of.setdefault(first_draw(seed)[0], seed)
assert len(seed_of) == 100
for kind in ("auto", "tactical"):
    n = 0
    while n < 3:
        c = base(kind)
        def hit(roll):
            c["seed"] = seed_of[roll]
            return run(c)[1] != first_draw(seed_of[roll])[1]
        chance = next(k for k in range(100) if not hit(k))
        a = dict(copy.deepcopy(c), seed=seed_of[chance - 1]); b = dict(copy.deepcopy(c), seed=seed_of[chance])
        ra, rb = run(a), run(b)
        if not ra[0] or rb[0]:
            continue
        n += 1
        for tag, c2, res in (("a", a, ra), ("b", b, rb)):
            c2.update(pair=f"{kind} hit edge {n} (chance {chance})", factor="edge", variant=tag, losses=res[0], state=res[1])
            cases.append(c2)
src = ("main.exe (SHA-256 %s) executed in Unicorn: automatic battle 3fe9:0588, tactical map 3db6:0548 (AX target, BX attacker); regiments, "
       "unit types 1 and 2, officers and divisions are synthetic records written into DGROUP, all other tables are those of the file; "
       "losses = AX, state = generator dword DS:0xC6F4 after the call. 'edge' pairs: seeds chosen by the game's random(100) so that the roll is the highest that hits and the lowest that misses. Terrain of the tactical map was read back from the game's "
       "tables DS:0xB31A and DS:0x3E56 for the cell code. Not produced by the port or by the Python model.") % exe_sha
text = '{\n  "source": %s,\n  "cases": [\n%s\n  ]\n}\n' % (json.dumps(src), ",\n".join("    " + json.dumps(c, separators=(",", ":")) for c in cases))
Path(sys.argv[1]).write_text(text, encoding="utf-8", newline="\n")
print(len(cases), "cases;", {c["pair"]: [] for c in cases} and "ok")
for i in range(0, len(cases), 2):
    print(cases[i]["pair"], cases[i]["losses"], cases[i + 1]["losses"], end="; ")
