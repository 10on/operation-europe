"""Replay a captured battle (scripts/battle_capture.py) in Unicorn from the memory dump and compare:
1) the end of the battle with the DOSBox-X run (regiments DS:0x7FC, generator state DS:0xC6F4);
2) every shot 3fe9:0588 inside it with scripts/combat_model.py (losses and generator state).

  python scripts/battle_replay.py artifacts/experiments/ID NAME [NAME ...]
  python scripts/battle_replay.py --tactical artifacts/experiments/ID NAME [NAME ...]   (every shot 3db6:0548)"""
import json
import struct
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import combat_model as cm
import game_rng as gr
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_INTR
from unicorn import x86_const as x

REG = 0x7FC, 256 * 13


def reader(b):
    """Regiment by address -> combat_model.Regiment; b(offset, n) reads DGROUP."""
    w = lambda off: struct.unpack("<H", b(off, 2))[0]

    def officer(rec):
        return cm.Officer(rec[0x13], rec[0x15], rec[0x18], rec[0x19], rec[0x1A], rec[0x1B])

    def division_of(reg):                              # walk the regiment chains of the two battle lists DS:0x2FAE
        for i in range(18):
            div = w(0x2FAE + 2 * i)
            if div:
                q = w(div)
                while q:
                    if q == reg:
                        return div
                    q = w(q)
        return None

    def commander(div, side):                          # rule of 3808:0064 (battle only)
        """DS:0x2FA8[side] != 0: Army Commander; the city garrison 0xE946: the same; otherwise the leader of the division group."""
        men = [b(0x29C + 31 * i, 31) for i in range(side * 20, side * 20 + 20)]
        men = [m for m in men if m[0x12] != 0xFF]
        post = lambda n: next(m for m in men if m[0x1E] & 7 == n)
        if w(0x2FA8 + 2 * side):
            return post(1), post(1)
        if div == 0xE946:
            return post(1), post(1)
        return next(m for m in men if m[0x1C] & 4 and m[0x1C] & 3 == (div - 0x14FC) // 22 // 8 % 4), post(1)

    def regiment(ptr):
        rec = b(ptr, 13)
        t = b(0x3332 + 13 * rec[2], 13)
        side = rec[12] >> 7
        man, army = commander(division_of(ptr), side)
        return cm.Regiment(t[4], t[5], t[6], t[7], t[11], t[12], struct.unpack_from("<H", rec, 3)[0], rec[9], rec[10], rec[11],
                           bool(rec[12] & 1), officer(man), army[0x13], w(0x5E + 2 * side) != 0)
    return regiment


def tactical(folder, name):
    """Every shot of a captured tactical battle (battle_capture.py --tactical) against combat_model.losses_tactical."""
    info = json.loads((folder / f"{name}.json").read_text())
    shots, seen = [], []
    with zipfile.ZipFile(folder / f"{name}-shots.zip") as z:
        for i, s in enumerate(info["shots"]):
            mem = z.read(f"{i:04d}")
            b = lambda off, n=1: mem[off:off + n]
            if "losses" not in s:
                continue
            regiment, hexrec = reader(b), lambda p: struct.unpack_from("<H", mem, p + 7)[0]
            a = regiment(s["attacker"])
            ax, ay = mem[hexrec(s["attacker"])], mem[hexrec(s["attacker"]) + 1]
            at = hexrec(s["target"]) if s["target"] else hexrec(s["attacker"]) + 5
            tx, ty = mem[at], mem[at + 1]
            fort = any(mem[p] == tx and mem[p + 1] == ty and mem[p + 2] for p in range(0x3DBE, 0x3DBE + 30, 3) if mem[p] != 0xFF)
            terrain = mem[0x3E56 + mem[0xB31A + (mem[0xCF00 + tx + 14 * ty] & 0x3F)]]
            distance = max(abs(ax - tx), abs(ay - ty))
            g = gr.GameRng(struct.unpack_from("<I", mem, gr.STATE_DS)[0])
            t = regiment(s["target"]) if s["target"] else None
            n = cm.losses_tactical(t, a, g, mem[0x48], terrain, mem[0x47], mem[0x4B], distance, fort)
            row = dict(shot=i, round=mem[0x3D9E], cats=(a.cat, t.cat if t else None), distance=distance, terrain=terrain, fort=fort,
                       model=n, game=s["losses"], equal=(n, f"{g.state:08x}") == (s["losses"], s["state"]))
            shots.append(row)
            seen.append((mem[0x48], mem[0x47], mem[0x4B]))
    count = lambda k: {str(v): sum(q[k] == v for q in shots) for v in sorted({q[k] for q in shots}, key=str)}
    return dict(name=name, finished=info.get("finished", False), shots=len(shots), shots_equal=sum(q["equal"] for q in shots),
                hits=sum(q["game"] > 0 for q in shots), rounds=max((q["round"] for q in shots), default=0) + 1, distance=count("distance"),
                terrain=count("terrain"), fort=count("fort"), cats=count("cats"), weather_hour_difficulty=sorted(set(seen)),
                bad=[q for q in shots if not q["equal"]][:5])


def replay(folder, name):
    info = json.loads((folder / f"{name}.json").read_text())
    mem = (folder / f"{name}-entry.bin").read_bytes()
    end = (folder / f"{name}-exit.bin").read_bytes()
    r, base, ret = info["registers"], info["load_base"], info["return_to"]
    D = r["DS"] * 16
    mu = Uc(UC_ARCH_X86, UC_MODE_16)
    mu.mem_map(0, 0x110000)
    mu.mem_write(0, mem)
    for k, v in r.items():
        mu.reg_write(getattr(x, f"UC_X86_REG_{k}"), v)
    b = lambda off, n=1: bytes(mu.mem_read(D + off, n))
    w = lambda off: struct.unpack("<H", b(off, 2))[0]
    state = lambda: struct.unpack("<I", b(gr.STATE_DS, 4))[0]
    shots, open_shots, ints, sites, sequence = [], [], [], {}, []

    regiment = reader(b)
    entry = (base + 0x2FE9) * 16 + 0x588

    draw = (base + 0x9F6) * 16 + 0xD4                  # random(AX), Ghidra 19f6:00d4

    def on_code(uc, addr, size, _):
        if addr == draw:
            ip, cs = struct.unpack("<HH", b(uc.reg_read(x.UC_X86_REG_SP), 4))
            n = uc.reg_read(x.UC_X86_REG_AX)
            site = sites.setdefault(f"{cs - base + 0x1000:04x}:{ip - 5:04x}", dict(calls=0, limits=set()))
            site["calls"] += 1; site["limits"].add(n); sequence.append((n, state()))
        if addr == entry:
            ax, bx = uc.reg_read(x.UC_X86_REG_AX), uc.reg_read(x.UC_X86_REG_BX)
            sp = uc.reg_read(x.UC_X86_REG_SP)
            back = struct.unpack("<HH", b(sp, 4))
            shot = dict(target=ax, attacker=bx, state=state(), back=back[1] * 16 + back[0])
            try:
                t = regiment(ax) if ax else None
                a = regiment(bx)
                g = gr.GameRng(shot["state"])
                shot["model"] = cm.losses(t, a, g, b(0x48)[0], b(0x3E57)[0], b(0x47)[0], b(0x4B)[0])
                shot["model_state"] = g.state
                shot["cats"] = (a.cat, t.cat if t else None)
            except Exception as e:
                shot["model_error"] = f"{type(e).__name__}: {e}"
            open_shots.append(shot)
        elif open_shots and addr == open_shots[-1]["back"]:
            s = open_shots.pop()
            s["game"], s["game_state"] = uc.reg_read(x.UC_X86_REG_AX), state()
            shots.append(s)

    def on_int(uc, no, _):
        ints.append((no, f"{uc.reg_read(x.UC_X86_REG_CS) - base + 0x1000:04x}:{uc.reg_read(x.UC_X86_REG_IP):04x}"))
        uc.emu_stop()

    mu.hook_add(UC_HOOK_CODE, on_code)
    mu.hook_add(UC_HOOK_INTR, on_int)
    stop = ret["cs"] * 16 + ret["ip"]
    mu.emu_start(r["CS"] * 16 + r["IP"], stop, count=50_000_000)
    at = mu.reg_read(x.UC_X86_REG_CS) * 16 + mu.reg_read(x.UC_X86_REG_IP)
    now = b(*REG)
    g, linked = gr.GameRng(int(info["state_at_entry"], 16)), True
    for n, st in sequence:                             # the reimplemented generator against every draw of the battle
        linked &= g.state == st
        g.random(n)
    bad = [s for s in shots if "model" not in s or (s["model"], s["model_state"]) != (s["game"], s["game_state"])]
    changed = {i: [struct.unpack_from("<H", mem, D + REG[0] + 13 * i + 3)[0], struct.unpack_from("<H", end, REG[0] + 13 * i + 3)[0]]
               for i in range(256) if mem[D + REG[0] + 13 * i:][:13] != end[REG[0] + 13 * i:][:13]}
    steps = gr.steps_between(int(info["state_at_entry"], 16), int(info["state_at_exit"], 16), 200000)
    return dict(name=name, state_at_entry=info["state_at_entry"], reached_return=at == stop, interrupts=ints[:5],
                regiments_equal=now == end[REG[0]:REG[0] + REG[1]], state_equal=f"{state():08x}" == info["state_at_exit"], draws=steps,
                dgroup_bytes_different=sum(p != q for p, q in zip(b(0, 0x10000), end)),
                weather=mem[D + 0x48], hour=mem[D + 0x47], difficulty=mem[D + 0x4B], terrain=mem[D + 0x3E57],
                shots=len(shots), hits=sum(s["game"] > 0 for s in shots), shots_equal=len(shots) - len(bad), first_bad=bad[:3],
                random_sites={k: dict(calls=v["calls"], limits=sorted(v["limits"])[:12]) for k, v in sites.items()},
                generator_sequence_equal=linked and f"{g.state:08x}" == info["state_at_exit"], command=info.get("command_at_entry") or mem[D + 0x2FA8:][:4].hex(),
                categories=sorted({str(s.get("cats")) for s in shots}), strengths=changed)


if __name__ == "__main__":
    args = [v for v in sys.argv[1:] if v != "--tactical"]
    one, file = (tactical, "tactical.json") if "--tactical" in sys.argv else (replay, "replay.json")
    folder = Path(args[0])
    res = [one(folder, n) for n in args[1:]]
    (folder / file).write_text(json.dumps(res, indent=1), encoding="utf-8")
    for q in res:
        print(json.dumps({k: v for k, v in q.items() if k != "strengths"}))
