"""Cases of the tactical field and of a player's deployment and orders for port/tools/check-field.mjs: what compare() and led() of
tests/test_battle_player.py do to scripts/battle_player.py, each call with the whole difference of DGROUP.

    python scripts/port_field_cases.py FIRST END      # seeds -> artifacts/experiments/PORT-TACTICS-20261230/cases-field-FIRST.jsonl.gz
"""
import base64
import gzip
import json
import random
import struct
import sys
import zlib
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "tests")]
import port_cases as pc
import test_battle_player as tp

OUT = pc.ROOT / "artifacts/experiments/PORT-TACTICS-20261230"
bp = tp.bp


class Record:
    """Calls of the model: what the test has written since the last call (pre), the result and what the call has written (o)."""

    def __init__(self, f):
        self.f, self.last, self.steps = f, bytes(f.m), []

    def __call__(self, name, *args):
        before = bytes(self.f.m)
        ret = getattr(self.f, name)(*args)
        self.f.save()
        a = [base64.b64encode(x).decode() if isinstance(x, (bytes, bytearray)) else x for x in args]
        self.steps.append(dict(pre=pc.diff(self.last, before), m=name, a=a, ret=None if ret is self.f else ret, o=pc.diff(before, self.f.m),
                               rng=self.f.rng.state))
        self.last = bytes(self.f.m)
        return ret


def everyone(f, test):
    return [q for i in range(18) if f.w(bp.LISTS + 2 * i) for q in f.chain(f.w(bp.LISTS + 2 * i)) if test(q)]


def compare(f, call, r, block):
    call("prepare_field", block)
    f.m[0x3D9E] = r.randrange(6)
    for i in range(18):                                        # deployment: some regiments twice
        div = f.w(bp.LISTS + 2 * i)
        for q in list(f.chain(div)) * r.choice((1, 1, 2)) if div else ():
            f.m[0x3C9A] = f.side(q)
            cells = [(x, y) for x in range(14) for y in range(14) if f.may_stand(x, y, q)]
            x, y = r.choice(cells) if cells and r.random() < 0.9 else (r.randrange(14), r.randrange(14))
            f.m[0xBACC:0xBACE] = bytes((x, y))
            call("position", q, x, y)
    units = everyone(f, f.alive)
    for q in units:                                            # some are hidden
        f.m[q + 0xC] = f.m[q + 0xC] & 0xFD | 2 * (r.random() < 0.7)
    for _ in range(40):
        q, kind = r.choice(units), r.choice(("move", "attack", "blitz", "defend", "withdraw", "withdraw"))
        x, y = r.randrange(14), r.randrange(14)
        if kind in ("attack", "blitz") and r.random() < 0.7:
            x, y = f.at(r.choice(units))
        if kind == "attack" and r.random() < 0.3 and f.m[bp.FORTS] != 0xFF:
            x, y = f.m[bp.FORTS], f.m[bp.FORTS + 1]
        if kind == "withdraw" and r.random() < 0.7:
            out = call("ways_out", q)
            if out:
                x, y = r.choice(out)
        f.m[0x3C9A] = f.side(q)
        call("tell", q, kind, x, y)


def led(f, call, r, block):
    call("prepare_field", block)
    f.choose_leader = f.w                                      # the first of the list, as in the machine
    f.m[0x3D9E] = 0
    call("deploy")
    human = r.choice(((1, 0), (0, 1), (1, 1)))
    f.m[0x5E:0x62] = f.m[0x2FA8:0x2FAC] = struct.pack("<2H", *human)
    theirs = everyone(f, f.alive)
    for q in everyone(f, f.obeys):
        kind = r.choice(("move", "attack", "blitz", "defend", "withdraw"))
        x, y = f.at(r.choice(theirs)) if kind in ("attack", "blitz") else r.choice(f.ways_out(q) or [(0, 0)]) if kind == "withdraw" \
            else (r.randrange(14), r.randrange(14))
        call("tell", q, kind, x, y)
    call("fight")


def main(first, end):
    OUT.mkdir(parents=True, exist_ok=True)
    data = (tp.GAME / "hexmap.dat").read_bytes()
    blocks = [data[i:i + 196] for i in range(0, len(data), 196)]
    machines = [tp.Machine(p) for p in tp.t.DUMPS]
    bases = [bytes(m.reset()) for m in machines]
    count = dict(compare=0, led=0, hang=0, steps=0)
    with gzip.open(OUT / f"cases-field-{first:04d}.jsonl.gz", "wt", compresslevel=4) as out:
        for b in bases:
            out.write(json.dumps(dict(base=base64.b64encode(zlib.compress(b)).decode())) + "\n")
        for seed in range(first, end):
            for what in (compare, led):
                k = seed % len(machines)
                m = bytearray(tp.tt.situation(machines[k], seed, [bytes(196)]))
                r = random.Random(seed ^ (0x77 if what is compare else 0x99))
                if what is compare:
                    human = r.choice(((1, 0), (0, 1), (1, 1)))
                    m[0x5E:0x62] = struct.pack("<2H", *human)
                    m[0x2FA8:0x2FAC] = struct.pack("<2H", *(h and r.random() < 0.9 for h in human))
                block = r.choice(blocks)
                m[0xE840:0xE842] = struct.pack("<H", machines[k].D // 16)
                f = bp.Field(m)
                case = dict(seed=seed, k=k, what=what.__name__, d=pc.diff(bases[k], bytes(m)), rng=f.rng.state)
                call = Record(f)
                try:
                    what(f, call, r, block)
                except RuntimeError:
                    case["hang"] = True
                    count["hang"] += 1
                case["steps"] = call.steps
                count[what.__name__] += 1
                count["steps"] += len(call.steps)
                out.write(json.dumps(case, separators=(",", ":")) + "\n")
    print(first, end, count)


if __name__ == "__main__":
    main(int(sys.argv[1]), int(sys.argv[2]))
