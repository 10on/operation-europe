"""knowledge/tables.json: unit types and movement costs, read from main.exe for the browser port (port/tools/convert.mjs).

Field meanings: docs/UNIT_TYPES.md, docs/TERRAIN.md. The game file is only read.
    python scripts/tables_export.py [--exe private/game-dos-working/main.exe] [--out knowledge/tables.json]"""
import argparse
import hashlib
import json
from pathlib import Path

import terrain_tables
import unit_types

ROOT = Path(__file__).resolve().parents[1]


def export(exe):
    keep = ("type", "name", "nations", "category", "at", "ap", "defense", "speed", "m_rng", "g_rng")
    t = terrain_tables.tables(exe)
    return dict(sha256={"main.exe": hashlib.sha256(exe).hexdigest()}, unit_types=[{k: r[k] for k in keep} for r in unit_types.records(exe)],
                terrain=[x["name"] for x in t["terrain"]],
                class_of_category=t["class_of_category"], move_cost={k: list(v["rows"].values()) for k, v in t["weather_tables"].items()})


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--exe", type=Path, default=ROOT / "private/game-dos-working/main.exe")
    ap.add_argument("--out", type=Path, default=ROOT / "knowledge/tables.json")
    a = ap.parse_args()
    a.out.write_text(json.dumps(export(a.exe.read_bytes()), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
