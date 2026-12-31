// The memory of the rules at the start of a campaign. The rules work on a copy of the data segment of the game, so every address here is DS:address
// (docs/SCEDATA_FORMAT.md, SAVEDATA_FORMAT.md, COMMANDERS.md of the research); this is the only place that knows both the JSON and the addresses.
import type { Campaign, Effect, Side, Unit } from "./types.ts";

export const SIDES: Side[] = ["Axis", "Allies"];
const NATIONS = ["GER", "ITY", "USA", "ENG", "FRN", "RUS"];
const EDGES = ["south-west", "south", "south-east", "west", "east", "north-west", "north", "north-east"];
const WEATHER = ["Clear", "Cloudy", "Rain", "Snow", "Fog", "Stormy"];

export const A = {
  campaign: 0x43, year: 0x44, month: 0x45, day: 0x46, hour: 0x47, weather: 0x48, scale: 0x49, difficulty: 0x4b, wait: 0x58, watched: 0x5a, human: 0x5e,
  side: 0x62, moveCost: 0x76, nextWeather: 0xae, nations: 0x13e, attacks: 0x140, command: 0x142, availability: 0x15c, edges: 0x1fa, sideRecord: 0x21a,
  officers: 0x29c, armies: 0x774, battalions: 0x7fc, divisions: 0x14fc, cities: 0x1a7c, turn: 0x2011, order: 0x2012, priorities: 0x2052, noWay: 0x20a6, map: 0x20b6,
  newTime: 0x2f8c, deputy: 0x5396, events: 0x7494,
};
export const SIZE = { command: 13, side: 65, officer: 31, army: 17, battalion: 13, division: 22, city: 68 };

export type Constant = { at: number; bytes: number[] };

/** The function of the game (its offset in segment 1e57) that does the effects of an event; an event without effects is only a message. */
export function eventCode(effects: Effect[]): number {
  if (!effects.length) return 0;
  const key = effects.map((e) => `${e.side} ${e.kind} ${e.kind === "requests" ? `${e.allow} ${e.what!.join("+")}` : e.sign ?? ""}`.trim()).join("; ");
  const code = EVENTS[key];
  if (!code) throw new Error(`No rule for the event "${key}".`);
  return code;
}
const EVENTS: Record<string, number> = {
  "Axis requests false regiment": 0x06, "Axis requests false supplies+battalion": 0x0e, "Axis requests false battalion+regiment": 0x18, "Axis requests true battalion+regiment": 0x22,
  "Axis morale 1": 0x2c, "Axis morale -1": 0x66, "Allies morale -1": 0x9c, "Axis morale -1; Axis requests false supplies+battalion": 0xd2,
  "Axis reinforcements": 0xdc, "Allies reinforcements": 0x10e, "Allies aircraft": 0x140,
};

/** What the game reads from its scenario file, before anything is drawn by chance. */
export function scenarioMemory(c: Campaign, constants: Constant[] = []): Uint8Array {
  const m = new Uint8Array(0x10000);
  for (const t of constants) m.set(t.bytes, t.at);
  const word = (a: number, v: number) => { m[a] = v & 0xff; m[a + 1] = v >> 8; };
  const words = (a: number, ...v: number[]) => v.forEach((n, i) => word(a + 2 * i, n));
  const text = (a: number, s: string) => { for (let i = 0; i < s.length; i++) m[a + i] = s.charCodeAt(i); };
  text(A.deputy, "Deputy Cmdr");                               // the name of an officer who takes the place of a fallen one
  const [year, month, day] = c.start.split("-").map(Number);

  m.set([69, c.id - 1, year - 1940, month, day, 0, WEATHER.indexOf(c.weather.start), c.map.scale, 5, 2], 0x42);
  m[0x4e] = m[0x50] = m[0x52] = 1;
  m[0x54] = m[A.side] = m[0x66] = m[0x6a] = 0xff;
  words(A.watched, 1, 1);
  c.map.firstMoveCost.forEach((row, i) => m.set(row, A.moveCost + 5 * i));
  Object.values(c.weather.nextPercent).forEach((season, i) => WEATHER.forEach((w, k) => m.set(season[w], A.nextWeather + 36 * i + 6 * k)));
  m.set(c.availability, A.availability);

  SIDES.forEach((name, s) => {
    const side = c.sides[name], hq = A.command + SIZE.command * s, r = A.sideRecord + SIZE.side * s;
    m[A.nations + s] = c.nations[name].reduce((mask, n) => mask | 1 << NATIONS.indexOf(n), 0);
    m[A.attacks + s] = c.attacker === name ? 1 : 0;
    m[hq + 3] = 0xff;                                          // a link to nothing is 0: the game turns 0xFFFF of the file into it (16db:00b4)
    words(hq + 5, side.headquartersAllows.supplies, side.headquartersAllows.battalion, side.headquartersAllows.regiment);
    m[hq + 11] = side.headquartersGenerosity.supplies; m[hq + 12] = side.headquartersGenerosity.units;
    EDGES.forEach((e, i) => word(A.edges + 16 * s + 2 * i, side.edges.includes(e) ? 1 : 0));
    words(r, side.store.ammunition, side.store.fuel, side.store.food, side.dailyIncomeDiv10.ammunition, side.dailyIncomeDiv10.fuel, side.dailyIncomeDiv10.food,
      side.air.combat, side.air.transport);
    word(r + 0x14, side.paratroops); m[r + 0x16] = side.air.percent;
    for (const i of [0x1a, 0x1e, 0x22, 0x3d, 0x3e, 0x3f, 0x40]) m[r + i] = 0xff;

    for (let i = 0; i < 20; i++) m[A.officers + SIZE.officer * (20 * s + i) + 0x12] = 0xff;
    c.officers.filter((o) => o.side === name).forEach((o, i) => {
      const p = A.officers + SIZE.officer * (20 * s + i);
      text(p, o.name);
      m.set([o.raw.b12, o.leader, o.charm, o.bravery, o.health, o.raw.b17, o.inf, o.arty, o.tanks, o.raw.b1b, o.raw.b1c, o.raw.b1d, o.raw.b1e], p + 0x12);
    });

    const divisions = c.divisions.filter((d) => d.side === name);
    for (let a = 0; a < 4; a++) {
      const p = A.armies + SIZE.army * (4 * s + a), own = divisions.filter((d) => d.army === a + 1);
      for (let i = 0; i < 4; i++) m[p + 4 * i + 2] = m[p + 4 * i + 3] = 0xff;
      m[p + 16] = (own.some((d) => !d.arrivesLater) ? 4 : own.length ? 1 : 0) | (a === 0 ? 2 : 0);
    }
  });

  for (let i = 0; i < 64; i++) {
    const p = A.divisions + SIZE.division * i;
    m.fill(0xff, p + 2, p + 6); m.fill(0xff, p + 0x0c, p + 0x14);
  }
  const free = [0, 128];                                        // battalions of a side take their records one after another
  for (const d of c.divisions) {
    const s = SIDES.indexOf(d.side), p = A.divisions + SIZE.division * (32 * s + 8 * (d.army - 1) + d.number - 1);
    let link = p;
    d.battalions.forEach((u, i) => {
      const n = free[s]++, q = A.battalions + SIZE.battalion * n;
      word(link, q); link = q;
      m[q + 2] = u.type; word(q + 3, u.number);
      m[q + 9] = u.morale!; m[q + 10] = u.experience!; m[q + 11] = u.fatigue!;
      m[q + 12] = (d.arrivesLater ? 0x20 : 4) | (i === 0 ? 1 : 0);
    });
    if (!d.arrivesLater) { m[p + 2] = d.x!; m[p + 3] = d.y!; }
    words(p + 6, d.stock.ammunition, d.stock.fuel, d.stock.food);
    m[p + 0x15] = (d.arrivesLater ? 0x42 : 6) | (d.headquarters ? 1 : 0);
  }

  c.cities.forEach((t, i) => {
    const p = A.cities + SIZE.city * i;
    text(p, t.name);
    m[p + 0x15] = t.x; m[p + 0x16] = t.y;
    for (const a of [0x17, 0x1d]) words(p + a, t.stock.ammunition, t.stock.fuel, t.stock.food);
    m.set(t.endurance, p + 0x23);
    for (let k = 0; k < 6; k++) {
      const u: Unit | undefined = t.garrison[k], q = p + 0x25 + 5 * k;
      m[q] = u ? u.type : 0xff;
      if (u) word(q + 1, u.number);
    }
    m[p + 0x43] = 0x20 | (t.owner === "Allies" ? 0x10 : 0) | t.size;
  });
  c.events.forEach(({ date, effects }, i) => {
    const p = A.events + 12 * i, [y, mo, d] = date.split("-").map(Number), code = eventCode(effects);
    m.fill(0, p, p + 12);
    m[p] = y - 1940 << 4 | mo; m[p + 1] = d;
    if (code) words(p + 6, code, 1);
  });
  m[A.events + 12 * c.events.length] = 0xff;
  c.map.rows.forEach((row, y) => { for (let x = 0; x < c.map.width; x++) m[A.map + x + 40 * y] = parseInt(row[x], 16); });
  SIDES.forEach((name, s) => { for (const [x, y] of c.map.mines[name]) m[A.map + x + 40 * y] |= 0x40 << s; });      // minefields laid before the first day
  return m;
}

export type Random = { random(n: number): number };
export type Setup = { human: Side[]; difficulty: number };      // difficulty 0..4

/** 16db:157a, 1e34, 1eea: abilities of the officers are drawn, posts are given, the order of the first hour is made. */
export function prepare(m: Uint8Array, rng: Random, setup: Setup): Uint8Array {
  m[A.difficulty] = setup.difficulty;
  m[0x4c] = 1;
  SIDES.forEach((name, s) => {
    const human = setup.human.includes(name) ? 1 : 0;
    m[A.watched + 2 * s] = human; m[A.human + 2 * s] = human;
    const people: number[] = [];
    for (let i = 0; i < 20; i++) {
      const p = A.officers + SIZE.officer * (20 * s + i);
      if (m[p + 0x12] === 0xff) break;
      for (const k of [0x13, 0x14, 0x15, 0x16, 0x18, 0x19, 0x1a]) {      // 16db:0c20
        const v = Math.min(m[p + k] + rng.random(41), 119);
        m[p + k] = rng.random(10) === 0 ? Math.min(v, 99) : v - 20;
      }
      m[p + 0x17] = m[p + 0x16];
      people.push(p);
    }
    // 16db:1e34: the best seven get the posts; a player's side starts with the same choice (in the game the player makes it)
    const score = (p: number) => [0x13, 0x14, 0x15, 0x16, 0x18, 0x19, 0x1a, 0x1b].reduce((sum, k) => sum + m[p + k], 0);
    const best = [...people].sort((a, b) => score(b) - score(a));
    for (let i = 0; i < 3; i++) m[best[i] + 0x1e] = m[best[i] + 0x1e] & 0xf8 | i + 1;
    for (let i = 0; i < 4; i++) m[best[3 + i] + 0x1c] = 4 | i;
  });
  for (let i = 0; i < 64; i++) {
    const p = A.divisions + SIZE.division * i;
    if (m[p + 0x15] & 4) { const cell = A.map + m[p + 2] + 40 * m[p + 3]; m[cell] = m[cell] & 0xcf | (i < 32 ? 0x10 : 0x20); }
    m[A.order + i] = i;
  }
  m.fill(0, A.priorities, A.map);
  m[A.newTime] = 7;
  return m;
}
