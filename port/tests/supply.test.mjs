// Supply and deliveries as they run inside the turn (rules/supply.ts through Turn): the rules of docs/SUPPLY.md and REINFORCEMENT.md on the
// starts of the campaigns. The exact agreement with the game is checked elsewhere (tools/check-rules.mjs); here each rule has its own case.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { Turn } from "../src/engine/rules/turn.ts";
import { readCampaign, readRules } from "../tools/simulate.mjs";

const rules = readRules(), starts = new Map();
const start = (n = 1) => {
  if (!starts.has(n)) starts.set(n, Play.start(readCampaign(n), rules).memory);
  return new Turn(Uint8Array.from(starts.get(n)));
};
const CITIES = Array.from({ length: 21 }, (_, i) => 0x1A7C + 0x44 * i), UNIT = 0x14FC;
const arm = (r, q) => r.m[0x3332 + 13 * r.m[q + 2] + 4];
const cityOf = (r, side) => CITIES.find((c) => r.m[c] && (r.m[c + 0x43] >> 4 & 1) === side);
const motors = (r, q) => r.m[0x3332 + 13 * r.m[q + 2] + 9];
/** One battalion as the only one of the first division: tables of the tests speak of it. */
function single(r) {
  const q = r.w(UNIT);
  r.put(q, 0);
  return [UNIT, q];
}

test("the full load is the number of each battalion times the norm of its arm; fuel by the type", () => {
  const r = start();
  const need = [0, 0, 0];
  for (const q of r.chain(UNIT)) {
    const n = r.w(q + 3), a = arm(r, q);
    need[0] += n * [10, 50, 50, 50, 50, 30, 30, 150][a];
    need[1] += n * r.m[0x3332 + 13 * r.m[q + 2] + 10];
    need[2] += n * [10, 50, 30, 30, 30, 30, 30, 150][a];
  }
  assert.deepEqual(r.need(UNIT), need.map((v) => v & 0xFFFF));
});

test("food goes every hour, one unit at the least for each of the eight arms", () => {
  const r = start(), [d, q] = single(r);
  r.put(q + 3, 0);
  assert.equal(r.foodPerHour(d), 8);
  r.put(q + 3, 300);
  assert.equal(r.foodPerHour(d), 7 + Math.floor(300 / r.w(0x7E18 + 2 * arm(r, q))));
  r.put(d + 10, 1000);
  const before = r.w(d + 10);
  r.upkeep();
  assert.ok(before - r.w(d + 10) >= 8);
});

test("fuel goes with every cell, by the range of the type and the size of the cells; without fuel motors stand", () => {
  const r = start(), m = r.m;
  const d = [...Array(64).keys()].map((n) => UNIT + 22 * n).find((u) => m[u + 0x15] & 4 && [...r.chain(u)].some((q) => motors(r, q)));
  r.put(d + 8, 5000);
  let cost = 0;
  for (const q of r.chain(d)) {
    const way = 1000 * m[0x49], reach = motors(r, q);
    if (reach) cost += Math.max(Math.floor(Math.floor(way / Math.min(reach, way)) * r.w(q + 3) / 100), 1);
  }
  r.moveFuel(d);
  assert.equal(r.w(d + 8), 5000 - cost);
  assert.ok(r.canMove(d));
  r.put(d + 8, 0);
  assert.ok(!r.canMove(d));
});

test("without food the men tire and lose heart; fed, they recover, faster at rest", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = start(), [d, q] = single(r), m = r.m;
    r.rng.srand(seed);
    const run = (food, order) => {
      m[q + 9] = m[q + 11] = 50;
      m[d + 0xE] = order;
      m[d + 0xF] = 0;
      r.put(d + 10, food); r.put(d + 8, 100); r.put(d + 6, 100);
      r.life(d, q, 2);
      return [m[q + 9] - 50, m[q + 11] - 50];
    };
    const [hungry, weary] = run(0, 0xFF);
    assert.ok(hungry < 0 && weary >= -3 && weary <= -1);
    const [heart, rest] = run(100, 13);
    assert.ok(rest >= -13 && rest <= -8 && heart >= -1 && heart <= 3, "morale above fatigue grows");
    const [better, marched] = run(100, 0);
    assert.ok(marched === 2 && better < 0, "morale below fatigue falls");
    r.put(d + 6, 0);
    m[q + 9] = 50; m[q + 11] = 90; m[d + 0xE] = 0;
    r.life(d, q, 2);
    assert.ok(m[q + 9] < 49, "no ammunition takes morale too");
  }
});

test("a tired unit of the computer gives up its order and rests", () => {
  const r = start(), [d, q] = single(r), m = r.m;
  m[0x784] |= 8;
  m[q + 11] = 99;
  m[d + 0xE] = 0; m[d + 0x12] = 0xFF;
  r.initiative(d, 0, 0, 0);
  assert.equal(m[d + 0xE], 13);
});

test("at midnight the store of a side grows by ten times its income, to 60000 at the most", () => {
  const r = start(), p = 0x21A;
  r.put(p, 100); r.put(p + 6, 50); r.put(p + 2, 59990); r.put(p + 8, 9);
  r.dayIncome();
  assert.deepEqual([r.w(p), r.w(p + 2)], [600, 60000]);
});

test("handing over supplies takes 4 hours, more for the tired, less for the experienced", () => {
  const r = start(), [d, q] = single(r);
  r.m[q + 11] = 48; r.m[q + 10] = 32;
  assert.equal(r.transferHours(d), 5);
});

test("a city keeps the full load of its garrison and gives the rest, in lots of a hundred", () => {
  const r = start(), m = r.m, d = UNIT, city = CITIES[0];
  m[city + 0x43] &= 0xEF;
  m[0x62] = 0;
  m.fill(0, city + 0x25, city + 0x43);
  for (let i = 0; i < 3; i++) { r.put(city + 0x17 + 2 * i, 60000); r.put(city + 0x1D + 2 * i, 0); r.put(d + 6 + 2 * i, 0); }
  const want = r.goal(d, 0, city), full = r.need(d);
  r.transfer(d, city);
  for (let i = 0; i < 3; i++) {
    const got = r.w(d + 6 + 2 * i);
    assert.ok(got >= want[i] && got < want[i] + 100 && got <= full[i], `${i}: ${got} want ${want[i]} of ${full[i]}`);
    assert.equal(r.w(city + 0x17 + 2 * i), 60000 - got);
    r.put(city + 0x1D + 2 * i, 60000);                            // all of it is now held back
    r.put(d + 6 + 2 * i, 0);
  }
  r.transfer(d, city);
  assert.deepEqual([0, 1, 2].map((i) => r.w(d + 6 + 2 * i)), [0, 0, 0]);
});

/** A delivery due this hour; every edge of the side is open or closed. */
function delivery(r, kind, type, city, open = true) {
  for (let i = 0; i < 8; i++) r.put(0x1FA + 2 * i, open ? 1 : 0);
  r.zones();
  r.put(0x142, city);
  r.m[0x144] = type; r.m[0x145] = kind; r.m[0x146] = 1;
  for (let k = 0; k < 3; k++) r.m[0x231 + 4 * k + 3] = 0xFF;
}
/** A city of side 0 and a campaign where the side has a way in. */
function supplied() {
  for (let n = 1; n <= 6; n++) {
    const r = start(n);
    for (let i = 0; i < 8; i++) r.put(0x1FA + 2 * i, 1);
    r.zones();
    if (cityOf(r, 0) && r.entrances(0).length) return r;
  }
  throw new Error("no campaign with an entrance");
}

test("supplies of the supreme command come to a city only while the side has a way in from its edge", () => {
  for (const open of [true, false]) {
    const r = supplied(), city = cityOf(r, 0);
    for (let i = 0; i < 3; i++) r.put(city + 0x17 + 2 * i, 0);
    delivery(r, 0, 0xFF, city, open);
    r.requests();
    assert.equal(r.m[0x145], 0xFF, "the delivery is over either way");
    for (let i = 0; i < 3; i++) assert.ok(open ? r.w(city + 0x17 + 2 * i) >= 10000 && r.w(city + 0x17 + 2 * i) <= 40000 : r.w(city + 0x17 + 2 * i) === 0);
  }
});

test("a battalion of the supreme command joins the garrison, fewer of the stronger arms", () => {
  const r = supplied(), m = r.m, city = cityOf(r, 0), type = m[r.w(UNIT) + 2], top = r.w(0x3130 + 2 * m[0x3332 + 13 * type + 4]);
  m.fill(0, city + 0x25, city + 0x43);
  r.put(0x5E, 0);
  delivery(r, 1, type, city);
  r.requests();
  const base = Math.floor(top / (Math.floor(Math.max(m[0x3332 + 13 * type + 5], m[0x3332 + 13 * type + 6]) / 20) + 1)) + 18, n = r.w(city + 0x26);
  assert.equal(m[city + 0x25], type);
  assert.ok(n >= Math.min(base >> 1, top) && n <= Math.min((base >> 1) + Math.floor(base / 3), top), `${n} of base ${base}`);
});

test("the supreme command: a request is refused when the kind is not allowed, and always granted at a chance of 256", () => {
  for (const [allowed, expected] of [[0, 0xFF], [1, 0]]) {
    const r = start(), m = r.m;
    m[0x145] = 0xFF;
    m[0x142 + 11] = 30;                                           // chance 300 of 1000: the game looks only at the low byte of random(1000)
    r.put(0x147, allowed);
    let looked = false;
    for (let hour = 0; hour < 100 && !looked; hour++) {
      r.put(0x231, CITIES[0]); m[0x233] = 0xFF; if (hour === 0) m[0x234] = 0;
      r.requests();
      looked = m[0x234] === 0xFF;
    }
    assert.ok(looked);
    assert.equal(m[0x145], expected);
    if (allowed) assert.ok(m[0x146] >= 3 && m[0x146] < 9, "3..8 hours");
  }
});

test("a new division appears on an edge with 30..79 % of its full load", () => {
  const r = supplied(), m = r.m;
  const n = [...Array(32).keys()].find((k) => !(m[UNIT + 22 * k + 0x15] & 4) && m[0x784 + 17 * (k >> 3)] & 4), d = UNIT + 22 * n;
  m[d + 0x15] = 8;
  const q = 0x7FC + 13 * 127;
  m.fill(0, q, q + 13);
  m[q + 2] = m[r.w(UNIT) + 2]; r.put(q + 3, 100); m[q + 12] = 8;
  delivery(r, 2, 0, 0);
  r.requests();
  assert.ok(m[d + 0x15] & 4);
  assert.ok(r.entrances(0).every(([y, x]) => x !== m[d + 2] || y !== m[d + 3]), "the cell is taken now");
  r.need(d).forEach((need, i) => assert.ok(r.w(d + 6 + 2 * i) >= Math.floor(need * 30 / 100) && r.w(d + 6 + 2 * i) <= Math.floor(need * 79 / 100)));
});

test("divisions of the scenario wait for good weather in Normandy", () => {
  const waiting = (r) => [...Array(32).keys()].filter((k) => r.m[UNIT + 22 * (32 + k) + 0x15] & 0x40).length;
  for (const [weather, comes] of [[0, true], [2, false]]) {
    const r = start(4);
    for (let i = 0; i < 16; i++) r.put(0x1FA + 2 * i, 1);
    r.zones();
    r.m[0x57] |= 0x20;
    r.m[0x48] = weather;
    const before = waiting(r);
    r.scheduled();
    assert.equal(waiting(r) < before, comes);
  }
});

test("the computer: keeps the reserve of its cities, fills units from garrisons and sends up to three requests", () => {
  const r = start(), m = r.m, side = 1, city = cityOf(r, side), d = UNIT + 22 * 32;
  m[0x62] = side;
  for (let u = 0; u < 64; u++) if (m[UNIT + 22 * u + 0x15] & 4) m[UNIT + 22 * u + 0x15] |= 2;
  m[city + 0x43] |= 0x20;
  const q = r.w(d), type = m[q + 2], a = arm(r, q), top = r.w(0x3130 + 2 * a);
  m.fill(0, city + 0x25, city + 0x43);
  m[city + 0x25] = type; r.put(city + 0x26, 500);
  r.reserves();
  assert.equal(r.w(city + 0x1D), Math.min(r.w(0x3140 + 2 * a) * 500 & 0xFFFF, 60000));
  m[d + 2] = m[city + 0x15]; m[d + 3] = m[city + 0x16];
  m[0x20B6 + m[d + 2] + 40 * m[d + 3]] = 1 | 0x20;
  r.put(q + 3, 1);
  r.refill();
  assert.equal(r.w(q + 3), Math.min(top, 501));
  assert.equal(r.w(city + 0x26), 501 - r.w(q + 3));
  m[0x142 + 13 * side + 3] = 0xFF;
  for (let k = 0; k < 3; k++) m[0x231 + 65 * side + 4 * k + 3] = 0xFF;
  for (let i = 0; i < 3; i++) r.put(city + 0x17 + 2 * i, 0);
  r.ask();
  assert.equal(m[0x231 + 65 * side + 3], 0, "supplies are asked for a city short of them");
});
