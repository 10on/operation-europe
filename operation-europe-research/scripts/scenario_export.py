"""knowledge/scenarios/campaign_1.json .. campaign_6.json: map, placement, reinforcements, events and victory conditions of each campaign (hub #74-#79).

Everything is read from the original scedata, mapinf.dat and main.exe; `status` of the file says how each field is known.
    python scripts/scenario_export.py [--game private/game-dos-working] [--out knowledge/scenarios]"""
import argparse
import hashlib
import json
import struct
from pathlib import Path

import officers
import scedata_record
import strategy_model as st
import supply_model as sm
import battle_sim as bs
import terrain_tables
import unit_types

ROOT = Path(__file__).resolve().parents[1]
DS_FILE = 0x4D120
TITLES = ("Invasion of France", "North Africa (Gazala)", "Kursk", "Normandy", "Ardennes", "Berlin")
EDGES = ("south-west", "south", "south-east", "west", "east", "north-west", "north", "north-east")
SIDES = ("Axis", "Allies")
EFFECTS = {0x04: "nothing", 0x06: "Axis may not ask for new regiments", 0x0E: "Axis may not ask for supplies and battalions",
           0x18: "Axis may not ask for battalions and new regiments", 0x22: "Axis may ask for battalions and new regiments",
           0x2C: "morale of every Axis battalion +30..49", 0x66: "morale of every Axis battalion -30..49", 0x9C: "morale of every Allied battalion -30..49",
           0xD2: "morale of every Axis battalion -30..49; Axis may not ask for supplies and battalions", 0xDC: "scheduled Axis divisions may enter",
           0x10E: "scheduled Allied divisions may enter", 0x140: "+500 Allied combat aircraft (DS:0x267), not above 3000; that these are aircraft is inferred from the air missions, segment 1f43"}
PLACES = {0: ("Axis", [[9, 0], [9, 1]], "all cities of one list"), 1: ("Axis", [[10], [12, 13]], "all cities of one list"), 2: ("Axis", [[8, 5], [8, 10]], "all cities of one list"),
          3: ("Axis", [[16, 6, 0]], "all cities of the list and 3 of 4: 5, 10, 12, 14"), 4: ("Axis", [[0]], "all cities of one list"), 5: ("Allies", [[6, 0]], "all cities of one list")}
STATUS = {
    "date, map, cities, edges, stocks, income": "confirmed: read by the game code repeated in Unicorn and in the running game (SUPPLY-91, REINF-93, STRAT-86)",
    "divisions, battalions, officers": "confirmed: record layout, docs/SCEDATA_FORMAT.md, COMMANDERS.md; the names of the officers' abilities are observed",
    "map codes": "confirmed: docs/TERRAIN.md",
    "nations, attacker, availability, air, paratroops": "confirmed: read by the code repeated in scripts/strategic_ai.py and supply_model.py (DS:0x13E, 0x140, 0x15C, side record +0xC..+0x16)",
    "scale, first_move_cost": "confirmed: docs/TERRAIN.md (DS:0x49, DS:0x76)",
    "events": "confirmed: table DS:0x7494 and 1e57:0296, effects repeated in the running game (STRAT-86)",
    "victory": "confirmed: 1977:0296 on forced states in the running game, the answer and the final screens (STRAT-86)",
    "briefing": "observed: text blocks of scedata, compared by reading",
}
BRIEFING = {1: "The briefing names Sidi Rezegh and Bir el Hormat; the code tests Sidi Rezegh and Belhamed.",
            5: "The briefing gives the Axis two conditions, one is enough; the code agrees: the Allies need both cities."}


def events(exe):
    d, i = exe[DS_FILE:], 0x7494
    base = int.from_bytes(exe[8:10], "little") * 16
    while d[i] != 0xFF:
        text, seg, fn, fseg = struct.unpack_from("<4H", d, i + 2)
        yield dict(year=1940 + (d[i] >> 4), month=d[i] & 15, day=d[i + 1], record=f"DS:{i:04X}", text_file_offset=base + seg * 16 + text,
                   function=f"1e57:{fn:04x}" if fseg else None, effect=EFFECTS[fn] if fseg else "message only")
        i += 12


def campaign(n, scedata, exe):
    m = bytearray(0x10000)
    m[:0x10000] = exe[DS_FILE:DS_FILE + 0x10000].ljust(0x10000, b"\0")
    raw = scedata.records[n + 1].build()
    m[0x42:0x42 + len(raw)] = raw
    s = st.Strategy(m)
    w = s.w
    types = {t["type"]: t for t in unit_types.records(exe)}
    arm = lambda k: dict(type=k, name=types[k]["name"], arm=types[k]["category"])
    cities = []
    for i in range(21):
        c = st.CITY(i)
        if m[c]:
            cities.append(dict(index=i, name=m[c:c + 20].split(b"\0")[0].decode("latin1"), x=m[c + 0x15], y=m[c + 0x16], owner=SIDES[m[c + 0x43] >> 4 & 1], size=m[c + 0x43] & 15,
                               ammunition=w(c + 0x17), fuel=w(c + 0x19), food=w(c + 0x1B), endurance=[m[c + 0x23], m[c + 0x24]],
                               garrison=[dict(arm(m[q]), number=w(q + 1)) for q in range(c + 0x25, c + 0x43, 5) if w(q + 1)]))
    divisions = []
    for k in range(64):
        d = bs.DIVISIONS + bs.DIV * k
        flags = m[d + 0x15]
        if not flags & 0x44:
            continue
        chain, q = [], int.from_bytes(m[d:d + 2], "little")
        while q != 0xFFFF:
            p = 0x7FC + 13 * q
            chain.append(dict(arm(m[p + 2]), number=w(p + 3), morale=m[p + 9], experience=m[p + 10], fatigue=m[p + 11]))
            q = w(p)
        divisions.append(dict(side=SIDES[k >> 5], army=(k >> 3 & 3) + 1, number=(k & 7) + 1, headquarters=bool(flags & 1),
                              arrives_later=bool(flags & 0x40), **({} if flags & 0x40 else dict(x=m[d + 2], y=m[d + 3])), stock=dict(ammunition=w(d + 6), fuel=w(d + 8), food=w(d + 10)), battalions=chain))
    people = []
    for i, r in enumerate(scedata.records[n + 1].array("officers")):
        o = officers.parse_officer(r, n + 1, i)
        if o["slot_state"] == "occupied":
            people.append(dict(side=SIDES[i // 20], name=o["name"], **o["fields"]))
    y, mo, d, last = st.END[n]
    side, lists, rule = PLACES[n]
    start, end = (1940 + m[0x44], m[0x45], m[0x46]), (1940 + y, mo, d)
    name = lambda i: next(c["name"] for c in cities if c["index"] == i)
    sides = {}
    for k in range(2):
        a = 0x21A + 65 * k
        sides[SIDES[k]] = dict(store=dict(ammunition=w(a), fuel=w(a + 2), food=w(a + 4)), air=dict(combat=w(a + 0xC), transport=w(a + 0xE), percent=m[a + 0x16]), paratroops=w(a + 0x14), daily_income_div_10=dict(ammunition=w(a + 6), fuel=w(a + 8), food=w(a + 10)),
                               edges=[EDGES[e] for e in range(8) if w(0x1FA + 16 * k + 2 * e)], headquarters_allows=dict(supplies=w(0x142 + 13 * k + 5), battalion=w(0x142 + 13 * k + 7), regiment=w(0x142 + 13 * k + 9)),
                               headquarters_generosity=dict(supplies=m[0x142 + 13 * k + 11], units=m[0x142 + 13 * k + 12]))
    return dict(
        campaign=n + 1, title=TITLES[n], start="%d-%02d-%02d" % start, last_day="%d-%02d-%02d" % end, status=STATUS,
        source=dict(scedata=dict(record=n + 1, file_offset=9600 + 8143 * (n + 1)), map=dict(file="mapinf.dat", region=n, file_offset=1600 * n)),
        victory=dict(
            places=dict(winner=side, any_of=[[dict(index=i, name=name(i)) for i in x] for x in lists], rule=rule,
                        **({"three_of": [dict(index=i, name=name(i)) for i in (5, 10, 12, 14)]} if n == 3 else {}), moment="at once, checked after every turn of a division"),
            time=dict(winner=SIDES[last], moment="00:00 of the last day, before any division moves on it; stronger than places"),
            commander="a side loses when its Army Commander dies, only if a player leads the side", armies="a side loses when it has no army on the map",
            briefing=BRIEFING.get(n, "The briefing agrees with the code.")),
        sides=sides, weather=dict(start=terrain_tables.WEATHERS[m[0x48]], next_percent={season: {terrain_tables.WEATHERS[a]: list(m[0xAE + 36 * j + 6 * a:0xAE + 36 * j + 6 * a + 6]) for a in range(6)}
                                                                                          for j, season in enumerate(("March-May", "June-August", "September-November", "December-February"))}),
        nations=[[k for i, k in enumerate(unit_types.NATIONS) if m[0x13E + s] >> i & 1] for s in range(2)], attacker=SIDES[m[0x140] != 1],
        availability=list(m[0x15C:0x15C + 158]), scale=m[0x49], first_move_cost=[list(m[0x76 + 5 * t:0x7B + 5 * t]) for t in range(11)],      # until the first change of the weather
        cities=cities, divisions=divisions, officers=people,
        events=[e for e in events(exe) if start <= (e["year"], e["month"], e["day"]) < end])      # the last day is not played


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--game", type=Path, default=ROOT / "private/game-dos-working")
    ap.add_argument("--out", type=Path, default=ROOT / "knowledge/scenarios")
    a = ap.parse_args()
    exe, sce, maps = ((a.game / f).read_bytes() for f in ("main.exe", "scedata", "mapinf.dat"))
    a.out.mkdir(parents=True, exist_ok=True)
    scedata = scedata_record.Scedata.parse(sce)
    names = list(terrain_tables.tables(exe)["terrain"])
    for n in range(6):
        c = campaign(n, scedata, exe)
        c["source"].update(sha256={"main.exe": hashlib.sha256(exe).hexdigest(), "scedata": hashlib.sha256(sce).hexdigest(), "mapinf.dat": hashlib.sha256(maps).hexdigest()})
        c["map"] = dict(size=[40, 40], codes={f"{t['type']:x}": t["name"] for t in names}, rows=["".join(f"{b & 15:x}" for b in maps[1600 * n + 40 * y:1600 * n + 40 * y + 40]) for y in range(40)],
                        mines={side: [[i % 40, i // 40] for i, b in enumerate(maps[1600 * n:1600 * n + 1600]) if b & bit] for side, bit in (("Axis", 0x40), ("Allies", 0x80))})
        (a.out / f"campaign_{n + 1}.json").write_text(json.dumps(c, indent=1, ensure_ascii=False), encoding="utf-8")
        print(n + 1, c["title"], c["start"], c["last_day"], len(c["cities"]), "cities", len(c["divisions"]), "divisions", sum(d["arrives_later"] for d in c["divisions"]), "later",
              sum(len(d["battalions"]) for d in c["divisions"]), "battalions", len(c["officers"]), "officers", len(c["events"]), "events")


if __name__ == "__main__":
    main()
