"""Battles recorded in the running game (battle_capture.py --tactical --series, #104) as files for port/tools/check-battles.mjs.

  python scripts/port_live_battles.py artifacts/experiments/BATTLE-104-20261226 DIR [prefix of the files, "fights-" for BATTLE-138]
DIR gets memory of the game: keep it out of git."""
import json
import sys
import zipfile
from pathlib import Path

CAMPAIGNS = "france gazala kursk normandy ardennes berlin".split()
source, out = map(Path, sys.argv[1:3])
prefix = sys.argv[3] if len(sys.argv) > 3 else ""
out.mkdir(parents=True, exist_ok=True)
cases = []
for number, campaign in enumerate(CAMPAIGNS, 1):
    if not (source / f"{prefix}{campaign}.json").exists():
        continue
    info = json.loads((source / f"{prefix}{campaign}.json").read_text())["cases"]
    with zipfile.ZipFile(source / f"{prefix}{campaign}-series.zip") as z:
        for name, c in info.items():
            n = len(cases)
            for what in ["deploy", *(f"orders{k}" for k in range(c["rounds"])), "exit"]:
                (out / f"{n}-{what}.bin").write_bytes(z.read(f"{name}/{what}"))
            cases.append(dict(n=n, campaign=number, name=name, rounds=c["rounds"], shots=c["shots"]))
(out / "cases.json").write_text(json.dumps(cases))
print(len(cases), "battles")
