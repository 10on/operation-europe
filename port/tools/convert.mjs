// knowledge/scenarios/campaign_N.json of the analysis -> data/campaign-N.json of the port (docs: DESIGN.md).
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const here = new URL("..", import.meta.url);
const source = new URL("../operation-europe-research/knowledge/scenarios/", here);

const requests = (allow, ...what) => ({ kind: "requests", side: "Axis", allow, what });
const morale = (side, sign) => ({ kind: "morale", side, sign });
// functions of segment 1e57 of main.exe, see STRATEGY_EVENTS.md
const EFFECTS = {
  "1e57:0004": [],
  "1e57:0006": [requests(false, "regiment")],
  "1e57:000e": [requests(false, "supplies", "battalion")],
  "1e57:0018": [requests(false, "battalion", "regiment")],
  "1e57:0022": [requests(true, "battalion", "regiment")],
  "1e57:002c": [morale("Axis", 1)],
  "1e57:0066": [morale("Axis", -1)],
  "1e57:009c": [morale("Allies", -1)],
  "1e57:00d2": [morale("Axis", -1), requests(false, "supplies", "battalion")],
  "1e57:00dc": [{ kind: "reinforcements", side: "Axis" }],
  "1e57:010e": [{ kind: "reinforcements", side: "Allies" }],
  "1e57:0140": [{ kind: "aircraft", side: "Allies" }],
};

const two = (n) => String(n).padStart(2, "0");
const stock = ({ fuel, ammunition, food }) => ({ fuel, ammunition, food });
const side = (s) => ({
  store: stock(s.store), dailyIncomeDiv10: stock(s.daily_income_div_10), edges: s.edges,
  air: s.air, paratroops: s.paratroops,
  headquartersAllows: s.headquarters_allows, headquartersGenerosity: s.headquarters_generosity,
});
const places = (p) => ({
  winner: p.winner, anyOf: p.any_of.map((l) => l.map((c) => c.index)),
  ...(p.three_of ? { threeOf: p.three_of.map((c) => c.index) } : {}),
});

export function convert(c) {
  c.cities.forEach((city, i) => { if (city.index !== i) throw new Error(`city ${i} has index ${city.index}`); });
  return {
    format: 1, id: c.campaign, title: c.title, start: c.start, lastDay: c.last_day,
    map: { width: c.map.size[0], height: c.map.size[1], scale: c.scale, firstMoveCost: c.first_move_cost, rows: c.map.rows, mines: c.map.mines },
    nations: { Axis: c.nations[0], Allies: c.nations[1] }, attacker: c.attacker, availability: c.availability,
    sides: { Axis: side(c.sides.Axis), Allies: side(c.sides.Allies) },
    weather: { start: c.weather.start, nextPercent: c.weather.next_percent },
    cities: c.cities.map(({ name, x, y, owner, size, endurance, garrison, ...s }) => ({ name, x, y, owner, size, stock: stock(s), endurance, garrison })),
    divisions: c.divisions.map(({ arrives_later, stock: s, ...d }) => ({ ...d, arrivesLater: arrives_later, stock: stock(s) })),
    officers: c.officers.map((o) => {
      const raw = Object.fromEntries(Object.entries(o).filter(([k]) => /^b[0-9a-f]{2}$/.test(k)));      // bytes without a confirmed name
      return { ...Object.fromEntries(Object.entries(o).filter(([k]) => !(k in raw))), raw };
    }),
    events: c.events.map((e) => {
      const effects = e.function === null ? [] : EFFECTS[e.function];
      if (!effects) throw new Error(`event function ${e.function}`);
      return { date: `${e.year}-${two(e.month)}-${two(e.day)}`, effects };
    }),
    victory: { places: places(c.victory.places), time: { winner: c.victory.time.winner } },
  };
}

export const convertTables = (t) => ({
  format: 1,
  terrain: t.terrain,
  ground: ["Road", "Plain", "Desert", "River", "Swamp", "Rough", "Forest", "Hills", "Bridge", "Building", "Bunker"],      // DS:0x3DE8, the classes of the field of a battle
  units: t.unit_types.map((u) => ({ name: u.name, arm: u.category, nations: u.nations, at: u.at, ap: u.ap, defense: u.defense, speed: u.speed, moveRange: u.m_rng, gunRange: u.g_rng })),
  moveClass: t.class_of_category, moveCost: t.move_cost,
});

export const readTables = () => JSON.parse(readFileSync(new URL("../tables.json", source), "utf8"));
export const readSource = (n) => JSON.parse(readFileSync(new URL(`campaign_${n}.json`, source), "utf8"));
export const text = (value) => JSON.stringify(value, null, 1) + "\n";

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = [];
  for (let n = 1; n <= 6; n++) {
    const c = convert(readSource(n));
    writeFileSync(new URL(`data/campaign-${n}.json`, here), text(c));
    index.push({ id: n, title: c.title, start: c.start, lastDay: c.lastDay, file: `campaign-${n}.json` });
  }
  writeFileSync(new URL("data/index.json", here), text(index));
  writeFileSync(new URL("data/tables.json", here), text(convertTables(readTables())));
  console.log("6 campaigns and the tables written");
}
