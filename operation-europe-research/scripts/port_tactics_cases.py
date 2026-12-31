"""Cases of the tactical battle for port/tools/check-tactics.mjs: the situations of tests/test_tactical_battle.py (the game's own
43ad:0204, 3673:1860, 3a96:04e0, 3a96:03ba in Unicorn prepare them), run by scripts/tactical_battle.py.

    python scripts/port_tactics_cases.py deploy|orders|battle FIRST END   # seeds FIRST..END-1 -> cases-<what>-FIRST.jsonl.gz
Output: artifacts/experiments/PORT-TACTICS-20261230/. Needs the local memory dumps and the maps of BATTLE-87 and Unicorn.
"""
import base64
import gzip
import json
import sys
import zlib
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "tests")]
import port_cases as pc
import test_tactical_battle as tt

OUT = pc.ROOT / "artifacts/experiments/PORT-TACTICS-20261230"


def main(what, first, end):
    OUT.mkdir(parents=True, exist_ok=True)
    pool = tt.lands()
    machines = [tt.Machine(p) for p in tt.t.DUMPS]
    bases = [bytes(m.reset()) for m in machines]
    hung = shots = 0
    with gzip.open(OUT / f"cases-{what}-{first:04d}.jsonl.gz", "wt", compresslevel=4) as out:
        for b in bases:
            out.write(json.dumps(dict(base=base64.b64encode(zlib.compress(b)).decode())) + "\n")
        for seed in range(first, end):
            k = seed % len(machines)
            b = tt.tb.Tactics(bytearray(tt.situation(machines[k], seed, pool)))
            b.m[0x3D9E] = 0
            before = bytes(b.m)
            case = dict(seed=seed, k=k, what=what, d=pc.diff(bases[k], before))
            try:
                b.deploy()
                if what == "orders":
                    b.orders()
                elif what == "battle":
                    b.fight()
                b.save()
                case.update(o=pc.diff(before, b.m), rng=b.rng.state, shots=b.shots)
                shots += len(b.shots)
            except RuntimeError:
                case["hang"] = True
                hung += 1
            out.write(json.dumps(case, separators=(",", ":")) + "\n")
    print(what, first, end, "cases", end - first, "hung", hung, "shots", shots)


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]))
