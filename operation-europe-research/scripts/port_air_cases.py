"""Cases of the air force and the agents for port/tools/check-rules.mjs: the situations of tests/test_air_model.py run by
scripts/air_model.py, without and with a shown side.

    python scripts/port_air_cases.py SHOWN PART [cases]   # PART 0..3 of the kinds -> artifacts/experiments/PORT-RULES-20261230/cases-9-*.jsonl.gz
"""
import json
import struct
import sys
from collections import Counter
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1] / "tests")]
import port_cases as pc
import test_air_model as ta

KINDS = ta.AIR + ta.SPECIAL


def main(shown, part, count=200):
    machines = [ta.t.Machine(p) for p in ta.t.DUMPS]
    pc.OUT.mkdir(parents=True, exist_ok=True)
    rec = pc.Recorder(pc.OUT / f"cases-9-{shown}-{part}.jsonl.gz", machines[0].reset())
    changed = Counter()
    for what in KINDS[part::4]:
        for seed in range(count):
            a, r = ta.situation(machines[seed % len(machines)], seed, what)
            if shown:                                        # as compare() of the test does
                a.m[0x5A:0x5E] = struct.pack("<2H", *r.choice(((1, 0), (0, 1), (1, 1))))
                ta.put(a.m, ta.am.VIEW_Y, r.randrange(-4, 30))
            before = bytes(a.m[:0xC000])
            name = "special_hour" if what in ta.SPECIAL else "air_hour"
            rec.run(a, "Air", name, getattr(a, name), [])
            changed[what] += bytes(a.m[:0xC000]) != before
    rec.file.close()
    print("shown" if shown else "plain", dict(rec.count), "skipped", dict(rec.skipped), "changed", dict(changed))
    rules = json.loads((pc.ROOT.parent / "port/data/rules.json").read_text(encoding="utf-8"))["tables"]
    listed = {a for t in rules for a in range(t["at"], t["at"] + len(t["bytes"]))}
    print("traced outside rules.json:", [hex(a) for a in sorted(pc.Traced.reads - listed)])


if __name__ == "__main__":
    main(*map(int, sys.argv[1:]))
