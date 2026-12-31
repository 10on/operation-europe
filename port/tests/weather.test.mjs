// One test for every rule of weather, reinforcements, requests and dated events: docs/STRATEGY.md, STRATEGY_EVENTS.md and REINFORCEMENT.md
// of the research. Expected values come from the documents and the campaign files, not from the program.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Play, WEATHER } from "../src/engine/play.ts";
import { A, SIDES, SIZE } from "../src/engine/start.ts";
import { Turn } from "../src/engine/rules/turn.ts";
import { readCampaign, readRules } from "../tools/simulate.mjs";

const rules = readRules(), campaigns = [1, 2, 3, 4, 5, 6].map(readCampaign), [france, , kursk, normandy] = campaigns;
const DIV = (n) => A.divisions + SIZE.division * n, MAP = A.map;
const SEASONS = ["March-May", "June-August", "September-November", "December-February"], season = (month) => Math.floor((month + 9) % 12 / 3);
const costs = (kind) => Uint8Array.from(rules.tables.moveCost[WEATHER[kind]].flat());
function turn(c = france, options = {}) {
  const p = Play.start(c, rules, options), t = new Turn(Uint8Array.from(p.memory));
  t.costs = costs;
  return t;
}
const chain = (t, d) => { const q = []; for (let a = t.w(d); a; a = t.w(a)) q.push(a); return q; };
const date = (t, when) => { const [y, m, d] = when.split("-").map(Number); t.m.set([y - 1940, m, d], A.year); };
const days = function* (from, to) { for (let d = new Date(from); d <= new Date(to); d.setUTCDate(d.getUTCDate() + 1)) yield d.toISOString().slice(0, 10); };

test("weather changes with 1 chance of 4 by the percents of the campaign, season and weather; 0 % never comes", () => {
  const trials = 1200;
  for (const c of campaigns) {
    const t = turn(c);
    for (const month of [1, 3, 4, 7, 10, 12]) WEATHER.forEach((now, kind) => {
      const percent = c.weather.nextPercent[SEASONS[season(month)]][now], got = WEATHER.map(() => 0);
      for (let i = 0; i < trials; i++) { t.m[A.month] = month; t.m[A.weather] = kind; t.weather(); got[t.m[A.weather]]++; }
      WEATHER.forEach((next, k) => {
        if (k === kind) return;
        const want = percent[k] / 400, where = `${c.id} month ${month} ${now} -> ${next}: ${got[k] / trials} for ${want}`;
        if (!want) assert.equal(got[k], 0, where);
        else assert.ok(Math.abs(got[k] / trials - want) < 5 * Math.sqrt(want / trials), where);
      });
    });
  }
});

test("a new weather brings its table of march costs", () => {
  const t = turn(), seen = new Set(), wasteland = { Clear: [8, 4, 4, 5, 7], Cloudy: [8, 4, 4, 5, 7], Rain: [10, 8, 7, 7, 11], Snow: [12, 10, 9, 9, 13], Stormy: [17, 18,
    17, 16, 22] };
  t.m[A.month] = 1;
  for (let i = 0; i < 20000; i++) {
    const was = t.m[A.weather];
    t.weather();
    if (t.m[A.weather] === was) continue;                                    // the table of the start is that of the scenario until the first change
    const now = WEATHER[t.m[A.weather]];
    seen.add(now);
    if (wasteland[now]) assert.deepEqual([...t.m.slice(A.moveCost + 35, A.moveCost + 40)], wasteland[now], now);
  }
  assert.ok(seen.size >= 5);
});

test("the option weather keeps one weather and its costs to the end", () => {
  const p = Play.start(france, rules, { weather: "Snow", seed: 3 });
  for (let i = 0; i < 64 * 12; i++) { p.step(); assert.equal(p.memory[A.weather], 3); }
  assert.deepEqual([...p.memory.slice(A.moveCost, A.moveCost + 55)], [...costs(3)]);
});

/** Runs the storm many times on a map of bridges and reports the share of bridges and cities it hit, and what the cities lost. */
function storm(c, weather, month, times = 150) {
  const t = turn(c), towns = Array.from({ length: 21 }, (_, i) => A.cities + SIZE.city * i).filter((a) => t.m[a]), lost = [];
  t.m[A.weather] = weather; t.m[A.month] = month;
  let bridges = 0;
  for (let i = 0; i < times; i++) {
    t.m.fill(10, MAP, MAP + 1600);
    t.m.fill(0x1a, MAP, MAP + 40);                                          // forty bridges with somebody on them
    for (const a of towns) t.m[a + 0x23] = 99;
    t.storm();
    assert.ok(t.m.slice(MAP, MAP + 40).every((v) => v === 0x1a));
    bridges += t.m.slice(MAP + 40, MAP + 1600).reduce((n, v) => n + (v === 5), 0);
    for (const a of towns) if (t.m[a + 0x23] < 99) lost.push(99 - t.m[a + 0x23]);
  }
  return { bridges: bridges / (1560 * times), cities: lost.length / (towns.length * times), lost: [Math.min(...lost), Math.max(...lost)] };
}
test("a storm takes empty bridges 1/100 and walls of cities 1/80 by 3..12; in Normandy July to September 1/70, 1/50, 5..14", () => {
  for (const [c, month, bridge, city, lost] of [[france, 7, 100, 80, [3, 12]], [normandy, 6, 100, 80, [3, 12]], [normandy, 7, 70, 50, [5, 14]], [normandy, 9, 70, 50,
    [5, 14]],
    [normandy, 10, 100, 80, [3, 12]], [kursk, 8, 100, 80, [3, 12]]]) {
    const got = storm(c, 5, month);
    assert.ok(Math.abs(got.bridges - 1 / bridge) < 0.0012, `${c.id}/${month} bridges ${got.bridges}`);
    assert.ok(Math.abs(got.cities - 1 / city) < 0.007, `${c.id}/${month} cities ${got.cities}`);
    assert.deepEqual(got.lost, lost, `${c.id}/${month}`);
  }
  for (const calm of [0, 1, 2, 3, 4]) assert.equal(storm(france, calm, 7, 3).bridges, 0);
});

test("ships and V-1 strike in Normandy only when it is clear or cloudy", () => {
  for (const weather of [0, 1, 2, 3, 4, 5]) {
    const t = turn(normandy);
    let ships = 0, rockets = 0;
    t.casualties = (d) => { if (d < DIV(32)) ships++; else rockets++; };
    t.seen = () => true;
    for (let n = 0; n < 64; n++) { t.m[DIV(n) + 0x15] |= 4; t.m[DIV(n) + 3] = 5; }
    date(t, "1944-06-20"); t.m[A.hour] = 12; t.m[A.weather] = weather;
    for (let i = 0; i < 100; i++) t.fleet().rockets();
    assert.equal(ships > 0, weather < 2, `ships ${weather}`);
    assert.equal(rockets > 0, weather < 2, `rockets ${weather}`);
  }
});

// reinforcements of the scenario: REINFORCEMENT.md, the table of who comes when
const PLAN = [
  [3, "Axis", 4, [1, 2, 3, 4, 5, 7, 8], "1943-07-08", ["south"]], [3, "Allies", 4, [1, 2, 3, 4, 5, 6, 7, 8], "1943-07-09", ["west", "east", "north-west", "north",
    "north-east"]],
  [4, "Allies", 3, [1, 2, 3, 4, 7, 8], "1944-06-07", ["north"]], [4, "Allies", 4, [1, 2, 3, 5, 6, 7, 8], "1944-06-08", ["north"]],
  [4, "Axis", 3, [1, 2, 3, 4, 5, 6, 7, 8], "1944-06-08", ["south-west", "south", "south-east"]], [4, "Axis", 4, [1, 2, 3, 4, 5, 6, 7, 8], "1944-06-22", ["south-west",
    "south", "south-east"]],
  [5, "Axis", 4, [1, 2, 5, 7, 8], "1944-12-22", ["east", "north-east"]], [5, "Allies", 4, [1, 2, 3, 4, 5, 6, 7, 8], "1944-12-23", ["south-west", "south", "west",
    "north-west"]],
  [6, "Allies", 4, [1, 2, 3, 4, 5, 7, 8], "1945-04-20", ["east", "north-east"]],
];
const id = (side, army, number) => 32 * SIDES.indexOf(side) + 8 * (army - 1) + number - 1;
/** The first real cell of every row or column seen from an edge; north is row 0. */
function edge(t, side, names) {
  const all = [...Array(40).keys()], low = all.slice(0, 20), high = all.slice(20), back = [...all].reverse(), found = new Set();
  const rows = (ys, xs) => ys.map((y) => xs.map((x) => [x, y])), cols = (xs, ys) => xs.map((x) => ys.map((y) => [x, y]));
  const lines = {
    "south-west": () => [...rows(high, all), ...cols(low, back)], south: () => cols(all, back), "south-east": () => [...rows(high, back), ...cols(high, back)],
    west: () => rows(all, all), east: () => rows(all, back), "north-west": () => [...rows(low, all), ...cols(low, all)], north: () => cols(all, all),
    "north-east": () => [...cols(high, all), ...rows(low, back)],
  };
  for (const name of names) for (const line of lines[name]()) {
    const c = line.find(([x, y]) => t.land(x, y) !== 0);
    if (c && ![1, 5].includes(t.land(...c)) && t.sideAt(...c) === 0xff && !(t.m[MAP + c[0] + 40 * c[1]] & 0xc0) && t.zone(...c) === SIDES.indexOf(side)) found.add(c.join());
  }
  return found;
}

test("the campaign files have the reinforcements of the table and their edges", () => {
  for (const c of campaigns) {
    const late = c.divisions.filter((d) => d.arrivesLater).map((d) => id(d.side, d.army, d.number)).sort((a, b) => a - b);
    const plan = PLAN.filter((r) => r[0] === c.id).flatMap(([, side, army, numbers]) => numbers.map((n) => id(side, army, n))).sort((a, b) => a - b);
    assert.deepEqual(late, plan, c.title);
    for (const [, side, , , day, edges] of PLAN.filter((r) => r[0] === c.id)) {
      assert.deepEqual([...c.sides[side].edges].sort(), [...edges].sort(), `${c.title} ${side}`);
      assert.ok(c.events.some((e) => e.date === day && e.effects.some((f) => f.kind === "reinforcements" && f.side === side)), `${c.title} ${day}`);
    }
  }
});

test("every late division arrives on the day of its event at noon, not before, on a free entrance of its side", () => {
  for (const c of [3, 4, 5, 6].map((n) => campaigns[n - 1])) {
    const t = turn(c), arrived = new Map(), late = PLAN.filter((r) => r[0] === c.id);
    t.zones();
    for (const day of days(c.start, c.lastDay)) {
      date(t, day);
      for (let hour = 0; hour < 24; hour++) {
        t.m[A.hour] = hour; t.m[A.weather] = 0;
        if (hour === 12) t.noon().events();
        const free = SIDES.map((side) => edge(t, side, c.sides[side].edges));
        t.scheduled();
        for (let n = 0; n < 64; n++) if (t.m[DIV(n) + 0x15] & 4 && !arrived.has(n) && c.divisions.some((d) => d.arrivesLater && id(d.side, d.army, d.number) === n)) {
          const at = [t.m[DIV(n) + 2], t.m[DIV(n) + 3]].join();
          assert.ok(free[n >> 5].has(at), `${c.title}: division ${n} at ${at}`);
          assert.ok(![...arrived.values()].some((v) => v.at === at && v.day === day));
          arrived.set(n, { day, hour, at });
        }
      }
    }
    for (const [, side, army, numbers, day] of late) for (const n of numbers) assert.deepEqual([arrived.get(id(side, army, n))?.day, arrived.get(id(side, army,
      n))?.hour], [day, 12], `${c.title} ${side} ${army}/${n}`);
  }
});

test("in a game of Kursk the late divisions are not on the map before noon of their day", () => {
  const p = Play.start(kursk, rules, { seed: 4 });
  const late = PLAN.filter((r) => r[0] === 3).flatMap(([, side, army, numbers, day]) => numbers.map((n) => [id(side, army, n), day]));
  const waiting = (n) => (p.memory[DIV(n) + 0x15] & 0x44) === 0x40;
  for (let hours = 0; hours < 4 * 24 + 13; hours++) {
    const now = p.state(), stamp = `${now.date} ${String(now.hour).padStart(2, "0")}`;
    for (const [n, day] of late) if (stamp < `${day} 12`) assert.ok(waiting(n), `${n} at ${stamp}`);
    for (let i = 0; i < 64; i++) p.step();
  }
  for (const [n] of late) assert.ok(!waiting(n), `${n} has not arrived`);
});

/** Normandy or Kursk with the permission of a side given. */
function permitted(c, side) {
  const t = turn(c);
  t.zones();
  t.m[0x56 + side] |= 0x20;
  return t;
}
const waiting = (t, side) => Array.from({ length: 32 }, (_, n) => 32 * side + n).filter((n) => t.m[DIV(n) + 0x15] & 0x40);
test("one army an hour, all its waiting divisions at once", () => {
  const t = permitted(normandy, 1);
  t.scheduled();
  assert.deepEqual(waiting(t, 1), PLAN[3][3].map((n) => id("Allies", 4, n)));
  t.scheduled();
  assert.equal(waiting(t, 1).length, 7);                                     // the permission was used up
  t.m[0x57] |= 0x20; t.scheduled();
  assert.equal(waiting(t, 1).length, 0);
});

test("the Allies land in Normandy only in clear or cloudy weather; elsewhere and for the Axis any weather will do", () => {
  for (let weather = 0; weather < 6; weather++) for (const [c, side, lands] of [[normandy, 1, weather < 2], [normandy, 0, true], [kursk, 1, true]]) {
    const t = permitted(c, side), before = waiting(t, side).length;
    t.m[A.weather] = weather;
    t.scheduled();
    assert.equal(waiting(t, side).length < before, lands, `campaign ${c.id} side ${side} weather ${weather}`);
    assert.equal(!(t.m[0x56 + side] & 0x20), lands);
  }
});

test("with no entrance they wait and keep the permission: mines, the enemy around, somebody on the cells", () => {
  for (const block of [(t, a) => { t.m[a] |= 0x40; }, (t, a) => { t.m[a] |= 0x10; }, "zone"]) {
    const t = permitted(kursk, 0), before = waiting(t, 0).length, map = t.m.slice(MAP, MAP + 1600);
    if (block === "zone") for (let i = 0; i < 100; i++) t.put(0x26f6 + 2 * i, 0xffff);
    else for (let i = 0; i < 1600; i++) block(t, MAP + i);
    assert.equal(t.entrances(0).length, 0);
    t.scheduled();
    assert.equal(waiting(t, 0).length, before);
    assert.ok(t.m[0x56] & 0x20);
    t.m.set(map, MAP); t.zones(); t.scheduled();
    assert.equal(waiting(t, 0).length, 0);
  }
});

// requests to the supreme command
const APPROVED = (side) => A.command + SIZE.command * side, SLOT = (side, kind) => 0x231 + 65 * side + 4 * kind;
function request(t, kind, type, generosity) {
  const city = Array.from({ length: 21 }, (_, i) => A.cities + SIZE.city * i).find((c) => t.m[c]);
  t.m[city + 0x43] &= 0xef;                                                  // ours
  t.put(SLOT(0, kind), city); t.m[SLOT(0, kind) + 2] = type; t.m[SLOT(0, kind) + 3] = kind;
  t.put(APPROVED(0) + 5 + 2 * kind, 1); t.m[APPROVED(0) + 3] = 0xff;
  t.m[APPROVED(0) + 11] = t.m[APPROVED(0) + 12] = generosity;
  return city;
}
/** Waits until the request has been looked at; the hours it took and whether it was approved. */
function decide(t, kind) {
  let calls = 0;
  while (t.m[SLOT(0, kind) + 3] !== 0xff) { t.requests(); calls++; }
  return [calls, t.m[APPROVED(0) + 3] === kind];
}

test("a request is looked at with 1 chance of 6 an hour and approved when the low byte of random(1000) is under the chance", () => {
  const t = turn(), trials = 4000;
  t.m[0x15c] = 10;                                                           // rarity of type 0
  for (const [kind, generosity, chance] of [[0, 10, 100], [0, 30, 300], [1, 100, 100], [2, 50, 3 * 50 * 100 / 100]]) {
    let hours = 0, yes = 0;
    for (let i = 0; i < trials; i++) { request(t, kind, 0, generosity); const [calls, ok] = decide(t, kind); hours += calls; yes += ok; }
    const low = Array.from({ length: 1000 }, (_, v) => (v & 255) < chance).filter(Boolean).length / 1000;
    assert.ok(Math.abs(yes / trials - low) < 0.03, `kind ${kind} chance ${chance}: ${yes / trials} for ${low}`);
    assert.ok(Math.abs(hours / trials - 6) < 0.4, `${hours / trials} hours`);
  }
});

test("one request an hour; a forbidden kind or a second delivery is refused and the request is gone", () => {
  const t = turn();
  for (const k of [0, 1, 2]) request(t, k, 0, 100);
  for (let i = 0; i < 200; i++) {
    const before = [0, 1, 2].map((k) => t.m[SLOT(0, k) + 3]);
    t.requests();
    assert.ok([0, 1, 2].filter((k) => t.m[SLOT(0, k) + 3] !== before[k]).length <= 1);
    t.m[APPROVED(0) + 3] = 0xff;
  }
  for (const spoil of [() => t.put(APPROVED(0) + 5, 0), () => { t.m[APPROVED(0) + 3] = 1; t.m[APPROVED(0) + 4] = 200; }]) {
    for (let i = 0; i < 50; i++) { request(t, 0, 0, 100); spoil(); assert.equal(decide(t, 0)[1], false); }
  }
});

test("the delivery comes after its hours: 3..8 supplies, 8..23 a battalion, 16..47 a regiment", () => {
  const t = turn();
  t.m[0x15c] = 100;
  let delivered = 0;
  t.deliver = () => { delivered++; };
  for (const [kind, from, to] of [[0, 3, 8], [1, 8, 23], [2, 16, 47]]) {
    const all = new Set();
    for (let i = 0; i < 900; i++) {
      request(t, kind, 0, 100);
      if (!decide(t, kind)[1]) continue;
      const hours = t.m[APPROVED(0) + 4];
      all.add(hours);
      delivered = 0;
      for (let h = 1; h <= hours; h++) { t.requests(); assert.equal(delivered, h === hours ? 1 : 0); }
      assert.equal(t.m[APPROVED(0) + 3], 0xff);
    }
    assert.deepEqual([Math.min(...all), Math.max(...all)], [from, to], `kind ${kind}`);
  }
});

function order(t, city, kind, type = 0) {
  t.put(APPROVED(0), city); t.m[APPROVED(0) + 2] = type; t.m[APPROVED(0) + 3] = kind; t.m[APPROVED(0) + 4] = 1;
  for (const k of [0, 1, 2]) t.m[SLOT(0, k) + 3] = 0xff;
  t.requests();
}
const ownCity = (t) => request(t, 0, 0, 0);
test("supplies: 10000..40000 of each to the city, up to 60000; lost when the city is not ours or there is no entrance", () => {
  const t = turn();
  t.zones();
  const city = ownCity(t), stock = () => [0, 1, 2].map((i) => t.w(city + 0x17 + 2 * i)), all = [];
  for (let i = 0; i < 400; i++) { for (const k of [0, 1, 2]) t.put(city + 0x17 + 2 * k, 100); order(t, city, 0); all.push(...stock().map((v) => v - 100)); }
  assert.ok(Math.min(...all) >= 10000 && Math.min(...all) < 10500 && Math.max(...all) <= 40000 && Math.max(...all) > 39500);
  for (const k of [0, 1, 2]) t.put(city + 0x17 + 2 * k, 55000);
  order(t, city, 0);
  assert.deepEqual(stock(), [60000, 60000, 60000]);
  for (const k of [0, 1, 2]) t.put(city + 0x17 + 2 * k, 0);
  t.m[city + 0x43] |= 0x10; order(t, city, 0); assert.deepEqual(stock(), [0, 0, 0]);
  t.m[city + 0x43] &= 0xef; for (let i = 0; i < 100; i++) t.put(0x26f6 + 2 * i, 0xffff); order(t, city, 0); assert.deepEqual(stock(), [0, 0, 0]);
});

test("a battalion for a garrison: base / 2 + random(base / 3), base = top / (power / 20 + 1) + (5 - difficulty) * 6, the computer 18", () => {
  for (const [human, difficulty, add] of [[1, 0, 30], [1, 4, 6], [0, 0, 18]]) {
    const t = turn();
    t.zones();
    const city = ownCity(t), type = 0, at = 0x3332, top = t.w(0x3130 + 2 * t.m[at + 4]), base = Math.floor(top / (Math.floor(Math.max(t.m[at + 5],
      t.m[at + 6]) / 20) + 1)) + add;
    t.put(A.human, human); t.m[A.difficulty] = difficulty;
    const all = [];
    for (let i = 0; i < 1500; i++) { t.m.fill(0, city + 0x25, city + 0x43); order(t, city, 1, type); all.push(t.w(city + 0x26)); }
    assert.equal(t.m[city + 0x25], type);
    assert.deepEqual([Math.min(...all), Math.max(...all)], [Math.min(Math.floor(base / 2), top), Math.min(Math.floor(base / 2) + Math.floor(base / 3) - 1, top)],
      `add ${add}`);
  }
});

test("a new regiment comes to an entrance with 30..79 % of its full load", () => {
  const share = [];
  for (let seed = 1; seed <= 60; seed++) {
    const t = turn();
    t.zones(); t.rng.srand(seed);
    const d = Array.from({ length: 32 }, (_, n) => n).find((n) => !(t.m[DIV(n) + 0x15] & 0x44) && t.m[A.armies + SIZE.army * (n >> 3) + 16] & 4), div = DIV(d),
      q = 0x7fc + 13 * 127;
    t.m[div + 0x15] = 8; t.m[q + 2] = 0; t.put(q + 3, 100); t.m[q + 12] = 8;
    const free = new Set(t.entrances(0).map(([y, x]) => `${x},${y}`));
    order(t, ownCity(t), 2);
    assert.ok(t.m[div + 0x15] & 4);
    assert.ok(free.has(`${t.m[div + 2]},${t.m[div + 3]}`));
    t.need(div).forEach((n, i) => { if (n) share.push(t.w(div + 6 + 2 * i) / n); });
  }
  assert.ok(Math.min(...share) >= 0.29 && Math.max(...share) <= 0.79 && Math.max(...share) - Math.min(...share) > 0.4);
});

// dated events
test("events change morale by 30..49, the right to ask and the number of aircraft, on their date only", () => {
  const WHAT = { supplies: 0x147, battalion: 0x149, regiment: 0x14b }, air = A.sideRecord + SIZE.side + 0x0c, seen = new Set();
  for (const c of campaigns) for (const day of new Set(c.events.filter((e) => e.effects.length).map((e) => e.date))) {
    const effects = c.events.filter((e) => e.date === day).flatMap((e) => e.effects).filter((e) => e.kind !== "reinforcements");
    if (!effects.length) continue;
    const t = turn(c), battalions = SIDES.map((_, s) => Array.from({ length: 32 }, (_, n) => chain(t, DIV(32 * s + n))).flat());
    for (const list of battalions) for (const q of list) t.m[q + 9] = 50;
    for (const a of Object.values(WHAT)) t.put(a, effects.some((e) => e.kind === "requests" && e.allow) ? 0 : 1);
    t.put(air, 100);
    const before = [...Object.values(WHAT).map((a) => t.w(a)), t.w(air)];
    date(t, day); t.m[A.year]++; t.events();
    assert.deepEqual([...Object.values(WHAT).map((a) => t.w(a)), t.w(air)], before, `a year after ${day}`);
    assert.ok(battalions.flat().every((q) => t.m[q + 9] === 50));
    date(t, day); t.events();
    for (const [s, side] of SIDES.entries()) {
      const sign = effects.filter((e) => e.kind === "morale" && e.side === side).reduce((n, e) => n + e.sign, 0);
      for (const q of battalions[s]) {
        const moved = (t.m[q + 9] - 50) * sign;
        if (sign) assert.ok(moved >= 30 && moved <= 49, `${day} ${side} ${t.m[q + 9]}`); else assert.equal(t.m[q + 9], 50);
      }
    }
    for (const [name, a] of Object.entries(WHAT)) {
      const e = effects.find((e) => e.kind === "requests" && e.what.includes(name));
      assert.equal(t.w(a), e ? Number(e.allow) : before[Object.keys(WHAT).indexOf(name)], `${day} ${name}`);
    }
    assert.equal(t.w(air), effects.some((e) => e.kind === "aircraft") ? 600 : 100, `${day} aircraft`);
    effects.forEach((e) => seen.add(e.kind));
    if (effects.some((e) => e.kind === "aircraft")) { t.put(air, 2900); t.events(); assert.equal(t.w(air), 3000); }
  }
  assert.deepEqual([...seen].sort(), ["aircraft", "morale", "requests"]);
});

test("events are carried out in the first turn at 12:00, not at midnight", () => {
  for (const [hour, done] of [[0, false], [12, true]]) {
    const t = turn(kursk);
    date(t, "1943-07-08"); t.m[A.hour] = hour; t.m[A.newTime] = 2;
    t.openTurn();
    assert.equal(!!(t.m[0x56] & 0x20), done);
  }
});

test("a battalion needs a free place or its own unfinished one; a new regiment needs its army", () => {
  const t = turn();
  t.zones();
  const city = ownCity(t);
  t.m.fill(0, city + 0x25, city + 0x43);
  for (let k = 0; k < 6; k++) { t.m[city + 0x25 + 5 * k] = 1; t.put(city + 0x26 + 5 * k, 5); }
  const full = [...t.m.slice(city + 0x25, city + 0x43)];
  order(t, city, 1, 0);
  assert.deepEqual([...t.m.slice(city + 0x25, city + 0x43)], full);
  const div = DIV(31);
  t.m[A.armies + SIZE.army * 3 + 16] &= 0xfb; t.m[div + 0x15] = 8;
  order(t, city, 2);
  assert.equal(t.m[div + 0x15] & 4, 0);
});

test("the zone of influence: forces (+5 + +6 + +7) / 30 * (+8 / 10) * (number / 10), weighed (5 - d) / 5 over squares of 4 x 4 cells", () => {
  const t = turn(), at = 0x3332;
  for (let n = 0; n < 64; n++) t.m[DIV(n) + 0x15] &= 0xfb;
  for (let i = 0; i < 21; i++) t.m[A.cities + SIZE.city * i] = 0;
  const d = DIV(0), q = chain(t, d)[0];
  t.put(q, 0); t.m.set([9, 9], d + 2); t.m[d + 0x15] |= 4; t.m[q + 2] = 0;
  t.m.set([100, 100, 100, 50], at + 5); t.put(q + 3, 100);
  t.zones();
  const force = Math.floor(300 / 30) * 5 * 10;
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    const far = Math.max(Math.abs(x - 2), Math.abs(y - 2)), want = Math.floor(Math.max(5 - far, 0) * force / 5);
    assert.equal(t.w(0x26f6 + 20 * y + 2 * x), want, `${x},${y}`);
    assert.equal(t.zone(4 * x, 4 * y), want ? 0 : 0xff);
  }
});

test("the computer's divisions beside their city take men of the same type from the garrison up to the full strength", () => {
  const t = turn(), city = ownCity(t), d = DIV(0), q = chain(t, d)[0], top = t.w(0x3130 + 2 * t.m[0x3332 + 13 * t.m[q + 2] + 4]);
  t.cityInTouch = () => true;
  t.m[A.side] = 0;
  t.m.set([t.m[city + 0x15], t.m[city + 0x16]], d + 2); t.mark(d);
  t.m.fill(0, city + 0x25, city + 0x43); t.m[city + 0x25] = t.m[q + 2];
  for (const [have, stored] of [[top - 30, 100], [top - 30, 10]]) {
    t.put(q + 3, have); t.put(city + 0x26, stored);
    const was = [...t.m.slice(q + 9, q + 12)];
    t.refill();
    assert.deepEqual([t.w(q + 3), t.w(city + 0x26)], [have + Math.min(30, stored), stored - Math.min(30, stored)]);
    assert.deepEqual([...t.m.slice(q + 9, q + 12)], was);
  }
});

test("the computer asks only when no delivery is near, and supplies only for a city with less than 50000 of something", () => {
  for (const [hours, stock, asks] of [[null, 49999, true], [null, 50000, false], [5, 100, true], [6, 100, false]]) {
    const t = turn(), city = ownCity(t);
    t.m[A.side] = 0; t.m[SLOT(0, 0) + 3] = 0xff;
    for (const c of Array.from({ length: 21 }, (_, i) => A.cities + SIZE.city * i)) for (const k of [0, 1, 2]) t.put(c + 0x17 + 2 * k, 60000);
    t.put(city + 0x19, stock);
    t.m[APPROVED(0) + 3] = hours === null ? 0xff : 1; t.m[APPROVED(0) + 4] = hours ?? 0;
    t.ask();
    assert.equal(t.m[SLOT(0, 0) + 3] === 0, asks, `${hours} ${stock}`);
    if (asks) assert.equal(t.w(SLOT(0, 0)), city);
  }
});

test("partisans: campaigns 3..5, divisions of the Axis, Supply or weakened, 1 chance of 100", () => {
  for (const c of campaigns) {
    const t = turn(c), hit = [];
    t.casualties = (d, ...how) => { assert.deepEqual(how, [10, 10, 5, true]); hit.push((d - A.divisions) / SIZE.division); };
    for (let n = 0; n < 64; n++) t.m[DIV(n) + 0x15] |= 4;
    t.weak = () => false;
    for (let i = 0; i < 2000; i++) t.partisans();
    if (![3, 4, 5].includes(c.id)) { assert.equal(hit.length, 0, c.title); continue; }
    assert.ok(hit.every((n) => n < 32 && n % 8 === 7), c.title);
    assert.ok(Math.abs(hit.length / (4 * 2000) - 0.01) < 0.004, `${hit.length}`);
  }
});
