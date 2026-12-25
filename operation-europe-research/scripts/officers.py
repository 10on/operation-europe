"""Officers (commanders) from SCEDATA: JSON table and scan for references from divisions and sides.

Static only: the file is read, JSON is written to artifacts. The game and the emulator are not run.
Record 0 is the Japanese variant of record 1 (names are Shift-JIS half-width katakana); records 1..6 are scenarios 1..6.
Officer layout: 31 bytes at record offset 0x25A + 31*i (DS = 0x29C + 31*i), 40 slots (20 per side; docs/COMMANDERS.md).
Field statuses follow docs/SCEDATA_FORMAT.md. Reference hypotheses are reported as inferred, never confirmed.
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from scedata_record import ARRAYS, HEADER_SIZE, RECORD_SIZE  # noqa: E402

OFF, SIZE, COUNT = ARRAYS["officers"]          # 0x25A, 31, 40
DIV_OFF, DIV_SIZE, DIV_COUNT = ARRAYS["divisions"]  # 0x14BA, 22, 64
SIDE_OFF, SIDE_SIZE, SIDE_COUNT = ARRAYS["sides"]   # 0x1D8, 65, 2
DS_RECORD = 0x42                               # record is loaded at DS:0x42
DS_OFFICERS = OFF + DS_RECORD                  # 0x29C
EMPTY_BYTE = 0xFF
EMPTY_WORD = 0xFFFF

# offset in the 31-byte officer -> (key, status, basis)
BYTE_FIELDS = {
    0x10: ("b10", "unknown", ""),
    0x11: ("b11", "unknown", ""),
    0x12: ("b12", "unknown", ""),
    0x13: ("leader", "confirmed", "правка сейва SAVE-222"),
    0x14: ("charm", "observed", "совпадает с экраном"),
    0x15: ("bravery", "observed", "совпадает с экраном"),
    0x16: ("health", "observed", "совпадает с экраном"),
    0x17: ("b17", "unknown", ""),
    0x18: ("inf", "observed", "совпадает с экраном"),
    0x19: ("arty", "observed", "совпадает с экраном"),
    0x1A: ("tanks", "confirmed", "правка сейва SAVE-222"),
    0x1B: ("b1b", "unknown", ""),
    0x1C: ("b1c", "unknown", ""),
    0x1D: ("b1d", "unknown", ""),
    0x1E: ("b1e", "unknown", ""),
}
PARAM_KEYS = [v[0] for k, v in sorted(BYTE_FIELDS.items()) if k >= 0x13]
NAME_STATUS = ("name", "observed", "байты и экран; в записи 0 — Shift-JIS")


def scenario_of(record_index):
    return record_index


def parse_officer(raw, record_index, slot):
    """raw: 31 bytes of one officer slot.

    empty      — empty name, +0x12 == 0xFF, all other bytes 0 (seen in records 1..6 and 0).
    occupied   — ASCII printable name (records 1..6); record 0 has a non-ASCII name block that does not
                 decode cleanly as cp932 (mixed bytes, 0x80/0xF8xx), so its name stays None (`name_encoding`
                 = unresolved) and the slot is classified by its structure only.
    unparsed   — slots 40..43 (bytes 0x732..0x7AD) start with a 00 00 FF FF pattern, not officers (inferred),
                 or any slot that is neither empty nor printable.
    """
    if len(raw) != SIZE:
        raise ValueError("officer slot must be 31 bytes")
    body = raw[0:16].split(b"\0", 1)[0]
    if slot >= 40:
        state, name, enc = "unparsed", None, None
    elif not body and raw[0x12] == 0xFF and not any(raw[:0x12] + raw[0x13:]):
        state, name, enc = "empty", None, None
    elif record_index == 0 and body and raw[0x12] != 0xFF:
        state, name, enc = "occupied", None, "unresolved"
    elif body and raw[0x12] != 0xFF and body.isascii() and body.decode("ascii").isprintable():
        state, name, enc = "occupied", body.decode("ascii"), "ascii"
    else:
        state, name, enc = "unparsed", None, None
    fields = {BYTE_FIELDS[k][0]: raw[k] for k in BYTE_FIELDS}
    status = {BYTE_FIELDS[k][0]: BYTE_FIELDS[k][1] for k in BYTE_FIELDS}
    status["name"] = NAME_STATUS[1] if enc == "ascii" else "unknown"
    return dict(scenario=scenario_of(record_index), slot=slot, slot_state=state,
                name=name, name_encoding=enc, raw_hex=raw.hex(), fields=fields, field_status=status)


def officer_rows(raw_file):
    rows = []
    for rec in range(7):
        base = HEADER_SIZE + rec * RECORD_SIZE
        for k in range(COUNT):
            rel = OFF + k * SIZE
            row = parse_officer(raw_file[base + rel: base + rel + SIZE], rec, k)
            row["file_offset"] = base + rel
            row["record_offset"] = rel
            row["ds"] = DS_OFFICERS + k * SIZE
            rows.append(row)
    return rows


def cross_reference(rows):
    """Same name in several scenarios 1..6: are the parameters equal?"""
    groups = {}
    for r in rows:
        if r["scenario"] == 0 or r["slot_state"] != "occupied":
            continue
        groups.setdefault(r["name"], []).append(r)
    repeated = []
    for name, items in groups.items():
        scen = sorted({i["scenario"] for i in items})
        if len(items) < 2:
            continue
        diff = sorted({k for k in PARAM_KEYS for i in items if i["fields"][k] != items[0]["fields"][k]})
        all_fields_diff = sorted({k for k in items[0]["fields"] for i in items if i["fields"][k] != items[0]["fields"][k]})
        repeated.append(dict(name=name, occurrences=[dict(scenario=i["scenario"], slot=i["slot"]) for i in items],
                             scenarios=scen, params_equal=not diff, differing_params=diff,
                             differing_any_byte=all_fields_diff))
    # record 0 (JP variant) vs record 1 by slot
    r0 = [r for r in rows if r["scenario"] == 0]
    r1 = [r for r in rows if r["scenario"] == 1]
    per_field = {}
    for k in r0[0]["fields"]:
        per_field[k] = sum(1 for a, b in zip(r0, r1) if a["fields"][k] != b["fields"][k])
    return dict(repeated_names=repeated, record0_vs_record1_slots_differing=per_field)


def u16(b, k):
    return int.from_bytes(b[k:k + 2], "little")


def _byte_stats(values):
    ns = [v for v in values if v != EMPTY_BYTE]
    if not ns:
        return dict(n=0)
    return dict(n=len(ns), distinct=len(set(ns)), in_range=round(sum(v < COUNT for v in ns) / len(ns), 3),
                max=max(ns))


def _ptr_stats(words):
    ns = [w for w in words if w != EMPTY_WORD]
    hits = [w for w in ns if w >= DS_OFFICERS and (w - DS_OFFICERS) % SIZE == 0 and (w - DS_OFFICERS) // SIZE < COUNT]
    if not ns:
        return dict(n=0)
    return dict(n=len(ns), distinct=len(set(ns)), officer_ptr_hits=len(hits),
                max=max(ns))


def scan_family(recs, base, esize, ecount, active):
    """recs: {scenario: record bytes}. Returns per-offset stats for byte and word readings."""
    out = {}
    for k in range(esize):
        byte_s, word_s = {}, {}
        for s, raw in recs.items():
            elems = [raw[base + i * esize: base + (i + 1) * esize] for i in range(ecount)]
            elems = [e for e in elems if active(e)]
            byte_s[s] = _byte_stats([e[k] for e in elems])
            if k + 1 < esize:
                word_s[s] = _ptr_stats([u16(e, k) for e in elems])
        out[k] = dict(byte=byte_s, word=word_s)
    return out


def index_candidates(stats):
    """Byte offsets whose non-empty values are all officer indices 0..43 in every scenario, with few repeats."""
    res = []
    for k, st in stats.items():
        ok = all(v.get("n", 0) >= 20 and v["in_range"] == 1.0 and v["distinct"] / v["n"] >= 0.8
                 for v in st["byte"].values())
        if ok:
            res.append(k)
    return res


def ptr_candidates(stats):
    res = []
    for k, st in stats.items():
        ok = all(v.get("n", 0) >= 20 and v["officer_ptr_hits"] == v["n"] for v in st["word"].values() if v)
        if ok and st["word"]:
            res.append(k)
    return res


def id_stats(recs, base, esize, ecount, active, rows_by_scen):
    """Share of values that equal an officer ID (+0x1D) of the same scenario, and their uniqueness."""
    out = {}
    for k in range(esize):
        per = {}
        for s, raw in recs.items():
            ids = {r["fields"]["b1d"] for r in rows_by_scen[s] if r["slot_state"] == "occupied"}
            elems = [raw[base + i * esize: base + (i + 1) * esize] for i in range(ecount)]
            vals = [e[k] for e in elems if active(e) and e[k] != EMPTY_BYTE]
            hit = [v for v in vals if v in ids]
            per[s] = dict(n=len(vals), id_hits=len(hit), distinct_hits=len(set(hit)))
        out[k] = per
    return out


def division_active(e):
    return u16(e, 0) != EMPTY_WORD


def side_active(e):
    return True


def reference_scan(recs, rows):
    """recs: {scenario: record bytes} for scenarios 1..6; rows: officer rows of all records."""
    by_scen = {s: [r for r in rows if r["scenario"] == s] for s in recs}
    div = scan_family(recs, DIV_OFF, DIV_SIZE, DIV_COUNT, division_active)
    side = scan_family(recs, SIDE_OFF, SIDE_SIZE, SIDE_COUNT, side_active)
    div_id = id_stats(recs, DIV_OFF, DIV_SIZE, DIV_COUNT, division_active, by_scen)
    return dict(divisions=div, sides=side, division_officer_id_hits=div_id,
                division_index_candidates=index_candidates(div),
                division_pointer_candidates=ptr_candidates(div),
                side_index_candidates=index_candidates(side),
                side_pointer_candidates=ptr_candidates(side))


def officer_blocks(rows):
    """Officer bytes by 20-slot block (slots 0..19, 20..39) and scenario; values only, no interpretation."""
    out = {}
    for r in rows:
        if r["slot_state"] != "occupied":
            continue
        key = f"scen{r['scenario']}_block{r['slot'] // 20}"
        d = out.setdefault(key, dict(count=0, values={}))
        d["count"] += 1
        for b in ("b10", "b11", "b12", "b17", "b1b", "b1c", "b1d", "b1e"):
            d["values"].setdefault(b, set()).add(r["fields"][b])
    for d in out.values():
        d["values"] = {b: sorted(v) for b, v in d["values"].items()}
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--scedata", type=Path, default=ROOT / "private/game-dos-working/scedata")
    ap.add_argument("--out", type=Path, default=ROOT / "artifacts/experiments/OFFICERS-72-20261225/officers.json")
    a = ap.parse_args(argv)
    raw = a.scedata.read_bytes()
    rows = officer_rows(raw)
    recs = {s: raw[HEADER_SIZE + s * RECORD_SIZE: HEADER_SIZE + (s + 1) * RECORD_SIZE] for s in range(1, 7)}
    refs = reference_scan(recs, rows)
    idx_cands = refs["division_index_candidates"]
    result = dict(
        sha256=hashlib.sha256(raw).hexdigest(),
        source=str(a.scedata.name),
        source_size=len(raw),
        layout=dict(officer_base=hex(OFF), officer_size=SIZE, officer_count=COUNT, ds_officers=hex(DS_OFFICERS),
                    division_base=hex(DIV_OFF), division_size=DIV_SIZE, division_count=DIV_COUNT,
                    side_base=hex(SIDE_OFF), side_size=SIDE_SIZE, side_count=SIDE_COUNT,
                    header_size=HEADER_SIZE, record_size=RECORD_SIZE),
        scope="Офицеры 0..43 в 7 записях; ссылки и байты офицера — гипотезы (inferred), не confirmed",
        officers=rows,
        cross_reference=cross_reference(rows),
        references=refs,
        officer_blocks=officer_blocks(rows),
    )
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    counts = {s: sum(1 for r in rows if r["scenario"] == s and r["slot_state"] == "occupied") for s in range(7)}
    print(json.dumps(dict(empty={s: sum(1 for r in rows if r["scenario"] == s and r["slot_state"] == "empty") for s in range(7)},
                          unparsed={s: sum(1 for r in rows if r["scenario"] == s and r["slot_state"] == "unparsed") for s in range(7)})))
    print(json.dumps(dict(out=str(a.out), occupied_by_scenario=counts,
                          division_index_candidates=idx_cands,
                          division_pointer_candidates=refs["division_pointer_candidates"],
                          side_index_candidates=refs["side_index_candidates"],
                          side_pointer_candidates=refs["side_pointer_candidates"])))


if __name__ == "__main__":
    main()
