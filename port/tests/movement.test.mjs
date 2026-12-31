// One test for every rule of movement: docs/MOVEMENT.md and TERRAIN.md of the research. Expected values come from the documents, not from the program.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { A, SIZE } from "../src/engine/start.ts";
import { Turn } from "../src/engine/rules/turn.ts";
import { readCampaign, readRules } from "../tools/simulate.mjs";

const rules = readRules(), france = readCampaign(1);
const DIV = (n) => A.divisions + SIZE.division * n, MAP = A.map, WASTE = 7, ME = 0, FOE = 32;
const CLASS = [0, 1, 2, 3, 4, 3, 1, 1];                       // Infnty, Mech, Armor, Tanks, Arty, Enginr, Repair, Supply -> move class
// TERRAIN.md: City, Road, Plains, Swamp, Wasteland, Forest, Hill by move class
const ROWS = [1, 2, 3, 6, 7, 8, 9], DOC = {
  Clear: ["6 1 1 2 4", "6 1 1 2 4", "6 2 3 4 5", "10 14 12 12 16", "8 4 4 5 7", "7 4 5 7 7", "8 3 4 5 8"],
  Rain: ["7 1 2 2 5", "7 1 2 2 5", "7 3 4 4 6", "12 20 17 16 21", "10 8 7 7 11", "8 6 7 8 9", "9 4 5 6 10"],
  Snow: ["8 3 5 7 11", "8 4 6 8 11", "9 6 7 8 12", "14 21 18 18 22", "12 10 9 9 13", "10 7 8 10 11", "10 12 11 13 14"],
  Stormy: ["13 6 6 5 16", "14 7 7 6 16", "14 9 8 7 17", "25 30 28 27 32", "17 18 17 16 22", "14 10 10 12 18", "16 12 11 10 21"],
};
DOC.Cloudy = DOC.Clear;

const chain = (t, d) => { const q = []; for (let a = t.w(d); a; a = t.w(a)) q.push(a); return q; };
const category = (t, q) => t.m[0x3332 + 13 * t.m[q + 2] + 4];
const kindOf = (t, cat) => Array.from({ length: 158 }, (_, i) => i).find((i) => t.m[0x3332 + 13 * i + 4] === cat && (cat > 0) === t.m[0x3332 + 13 * i + 9] > 0);
const officer = (t, side, army) => Array.from({ length: 20 }, (_, i) => A.officers + SIZE.officer * (20 * side + i)).find((p) => t.m[p + 0x1c] === (4 | army));
const at = (t, d) => [t.m[d + 2], t.m[d + 3]];
const cell = (t, x, y, v) => { t.m[MAP + x + 40 * y] = v; };

/** Puts division n on a cell; chief: the headquarters of the front army with a radio, so always in touch. */
function place(t, n, x, y) {
  const d = DIV(n), army = A.armies + SIZE.army * (n >> 3) + 16;
  t.m[d + 2] = x; t.m[d + 3] = y; t.m[d + 0x15] = 7;
  for (let a = 0; a < 4; a++) t.m[A.armies + SIZE.army * (4 * (n >> 5) + a) + 16] &= 0xfd;
  t.m[army] |= 6;
  t.mark(d);
  return d;
}
/** A map of one ground with no city and one division of the Axis, played by hand, the battalions all infantry. */
function arena({ x = 10, y = 20, land = WASTE, cost = 1, speed = 9 } = {}) {
  const p = Play.start(france, rules, { human: ["Axis"] }), t = new Turn(Uint8Array.from(p.memory));
  for (let n = 0; n < 64; n++) t.m[DIV(n) + 0x15] &= 0xfb;
  for (let i = 0; i < 21; i++) t.m[A.cities + SIZE.city * i] = 0;
  t.m.fill(land, MAP, MAP + 1600);
  if (cost) t.m.fill(cost, 0x76 + 5 * land, 0x76 + 5 * land + 5);
  const d = place(t, ME, x, y);
  t.put(d + 8, 60000);
  for (const q of chain(t, d)) { t.m[q + 2] = kindOf(t, 0); t.put(q + 3, 500); }
  setSpeed(t, d, speed);
  return { t, d };
}
/** Leadership, experience and morale of s*s with no fatigue: the square root of (3 s*s) / 3 - 0. */
function setSpeed(t, d, s) {
  t.m[officer(t, 0, 0) + 0x13] = s * s;
  for (const q of chain(t, d)) t.m.set([s * s, s * s, 0], q + 9);
}
const send = (t, d, x, y, kind = 0) => { t.aim(d, kind, 0, [x, y]); t.m[d + 4] = 0xff; t.m[d + 0x14] = 0; };
/** Marches hour by hour and returns every cell the division stood on. */
function walk(t, d, hours = 30, into = 1) {
  const seen = [at(t, d).join()];
  for (let h = 0; h < hours && at(t, d).join() !== t.target(d).join(); h++) { t.march(d, into); const c = at(t, d).join(); if (c !== seen.at(-1)) seen.push(c); }
  return seen;
}

test("speed: root of (leadership + experience + morale) / 3 - fatigue, the computer adds the difficulty", () => {
  const { t, d } = arena();
  for (const [lead, morale, exp, tired, difficulty] of [[60, 70, 80, 0, 0], [99, 99, 99, 50, 2], [10, 20, 30, 90, 4], [45, 81, 33, 7, 3]]) {
    t.m[officer(t, 0, 0) + 0x13] = lead; t.m[A.difficulty] = difficulty;
    for (const q of chain(t, d)) t.m.set([morale, exp, tired], q + 9);
    const base = Math.floor(Math.sqrt(Math.max(Math.floor((lead + exp + morale) / 3) - tired, 0)));
    t.put(A.human, 1); assert.equal(t.speed(d), base);
    t.put(A.human, 0); assert.equal(t.speed(d), base + difficulty);
  }
});

test("the cost of a cell is that of the slowest battalion, times the scale, by the weather table", () => {
  const { t, d } = arena(), [first, second] = chain(t, d);
  assert.ok(second);
  for (const [weather, rows] of Object.entries(DOC)) {
    t.m.set(rules.tables.moveCost[weather].flat(), A.moveCost);
    for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) {
      chain(t, d).forEach((q, i) => { t.m[q + 2] = kindOf(t, i ? b : a); });
      ROWS.forEach((land, i) => {
        const row = rows[i].split(" ").map(Number);
        cell(t, 0, 0, land);
        assert.equal(t.entryCost(0, 0, d, 0), Math.max(row[CLASS[category(t, first)]], row[CLASS[category(t, second)]]) * t.m[A.scale], `${weather} ${land} ${a} ${b}`);
      });
    }
  }
});

test("255 is closed: vehicles cross no river in any weather, infantry pays 13..30, a wall is gone round", () => {
  for (const [name, table] of Object.entries(rules.tables.moveCost)) {
    assert.ok(table[5].slice(1).every((v) => v === 255), name);
    assert.ok(table[5][0] >= 13 && table[5][0] <= 30, name);
    assert.ok(table[0].every((v) => v === 255), name);
  }
  const { t, d } = arena();
  for (let y = 17; y <= 23; y++) cell(t, 12, y, 0);
  assert.equal(t.entryCost(12, 20, d, 0), 255);
  send(t, d, 16, 20);
  const way = walk(t, d);
  assert.equal(way.at(-1), "16,20");
  assert.ok(way.every((c) => { const [x, y] = c.split(",").map(Number); return x !== 12 || y < 17 || y > 23; }));
});

test("the waypoint lies ten cells ahead; while it is three cells away or more the way leads to it only", () => {
  const { t, d } = arena({ x: 2 });
  send(t, d, 35, 20);
  t.march(d);
  assert.equal(t.m[d + 4], 12);
  for (const [wx, wy, toWaypoint] of [[10, 23, true], [10, 22, false]]) {
    const { t, d } = arena({ x: 10, y: 20, cost: 4, speed: 8 });     // one step a turn
    send(t, d, 30, 20);
    t.m.set([wx, wy], d + 4);
    t.march(d);
    assert.equal(t.m[d + 3] > 20, toWaypoint, `waypoint ${wx},${wy}`);
  }
});

test("points are kept up to 99 while no neighbour can be paid", () => {
  const { t, d } = arena({ cost: 100 });
  send(t, d, 30, 20);
  for (let h = 1; h <= 14; h++) { t.march(d); assert.equal(t.m[d + 0x14], Math.min(9 * h, 99)); }
  assert.deepEqual(at(t, d), [10, 20]);
});

test("steps go on while the points pay; after a step no more than speed - cost is left", () => {
  for (const [cost, start, cells, left] of [[1, 0, 4, 1], [2, 0, 2, 1], [2, 80, 2, 1], [10, 80, 1, 0], [3, 3, 1, 3], [6, 0, 0, 9]]) {
    const { t, d } = arena({ cost });                        // speed 9, scale 2: a step costs 2 * cost
    send(t, d, 30, 20);
    t.m[d + 0x14] = start;
    t.march(d);
    assert.deepEqual([t.m[d + 2] - 10, t.m[d + 0x14]], [cells, left], `cost ${cost} start ${start}`);
  }
});

test("fuel is paid for every cell and its lack stops the division and takes its points", () => {
  const { t, d } = arena();
  for (const q of chain(t, d)) t.m[q + 2] = kindOf(t, 2);
  const way = 1000 * t.m[A.scale], cost = chain(t, d).reduce((n, q) => n + Math.max(Math.floor(Math.floor(way / Math.min(t.m[0x3332 + 13 * t.m[q + 2] + 9],
    way)) * t.w(q + 3) / 100), 1), 0);
  send(t, d, 30, 20);
  t.march(d);
  assert.equal(t.m[d + 2], 14);
  assert.equal(t.w(d + 8), 60000 - 4 * cost);
  t.put(d + 8, 0);
  t.march(d);
  assert.deepEqual([t.m[d + 2], t.m[d + 0x14]], [14, 0]);
});

test("an own division is gone round; on the target it stops the march beside", () => {
  const { t, d } = arena();
  place(t, 1, 12, 20);
  t.m[d + 0x15] = 7;
  assert.equal(t.entryCost(12, 20, d, 0), 255);
  send(t, d, 16, 20);
  const way = walk(t, d);
  assert.equal(way.at(-1), "16,20");
  assert.ok(!way.includes("12,20"));
  send(t, d, 12, 20);
  walk(t, d);
  assert.equal(Math.max(Math.abs(t.m[d + 2] - 12), Math.abs(t.m[d + 3] - 20)), 1);
});

test("one division to a cell, and a city may hold one of its own", () => {
  const { t, d } = arena(), c = A.cities;
  t.m[c] = 65; t.m.set([12, 20], c + 0x15); t.m[c + 0x43] = 0; cell(t, 12, 20, 1); t.m.fill(1, 0x76 + 5, 0x76 + 10);
  send(t, d, 12, 20);
  walk(t, d);
  assert.deepEqual(at(t, d), [12, 20]);
  assert.equal(t.cityAt(12, 20), c);
  assert.equal(t.divisionAt(12, 20), d);
});

test("a city and a division of the enemy are not entered: the next cell is taken", () => {
  for (const what of ["city", "division"]) {
    const { t, d } = arena();
    if (what === "city") { const c = A.cities; t.m[c] = 65; t.m.set([12, 20], c + 0x15); t.m[c + 0x43] = 0x10; cell(t, 12, 20, 1); t.m.fill(1, 0x76 + 5, 0x76 + 10); }
    else place(t, FOE, 12, 20);
    send(t, d, 16, 20);
    let way = walk(t, d);
    if (what === "division") for (const q of chain(t, DIV(FOE))) t.m[q + 12] &= 0xfd;          // if it was noticed, the march stopped there
    assert.ok(!way.includes("12,20"), what);
    if (what === "city") assert.equal(way.at(-1), "16,20");
  }
});

test("known mines are gone round", () => {
  const { t, d } = arena();
  cell(t, 12, 20, WASTE | 0x40);
  assert.equal(t.entryCost(12, 20, d, 0), 255);
  send(t, d, 16, 20);
  const way = walk(t, d);
  assert.equal(way.at(-1), "16,20");
  assert.ok(!way.includes("12,20"));
});

test("unknown mines: back to the old cell, 3 + 0..14 lost in every battalion, no points, the mines are known", () => {
  const lost = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const { t, d } = arena({ cost: 1 });
    t.rng.srand(seed);
    for (let y = 0; y < 40; y++) cell(t, 11, y, WASTE | 0x80);
    send(t, d, 16, 20);
    t.march(d);
    assert.deepEqual([...at(t, d), t.m[d + 0x14]], [10, 20, 0]);
    for (const q of chain(t, d)) lost.add(500 - t.w(q + 3));
    assert.equal([19, 20, 21].filter((y) => t.mines(11, y, 0)).length, 1);
  }
  assert.deepEqual([Math.min(...lost), Math.max(...lost)], [3, 17]);
});

test("engineers (number 7) lose nothing on mines", () => {
  const { t } = arena(), d = place(t, 6, 10, 5);
  setSpeed(t, d, 9);
  t.put(d + 8, 60000);
  const before = chain(t, d).map((q) => t.w(q + 3));
  for (let y = 0; y < 40; y++) cell(t, 11, y, WASTE | 0x80);
  send(t, d, 16, 5);
  for (let h = 0; h < 9 && !t.mines(11, 4, 0) && !t.mines(11, 5, 0) && !t.mines(11, 6, 0); h++) t.march(d);
  assert.deepEqual(at(t, d), [10, 5]);
  assert.deepEqual(chain(t, d).map((q) => t.w(q + 3)), before);
});

test("no way: the division joins the queue of its army, one place, engineers come first", () => {
  const { t, d } = arena();
  for (let x = 29; x <= 31; x++) for (let y = 19; y <= 21; y++) if (x !== 30 || y !== 20) cell(t, x, y, 0);
  const second = place(t, 1, 10, 25), engineers = place(t, 6, 10, 30), queue = () => t.w(0x20a6);
  t.put(0x20a6, 0);
  for (const [who, want] of [[d, d], [second, d], [engineers, engineers], [second, engineers]]) { setSpeed(t, who, 9); send(t, who, 30, 20); t.march(who);
    assert.equal(queue(), want); }
  assert.deepEqual(at(t, d), [10, 20]);
});

test("the march ends on the target for go, defend and rest, beside it for every other order", () => {
  for (let kind = 0; kind < 14; kind++) {
    const { t, d } = arena();
    const into = t.w(0xc100 + 2 * kind);
    assert.equal(into, [0, 3, 13].includes(kind) ? 1 : 0, `kind ${kind}`);
    send(t, d, 16, 20);
    walk(t, d, 10, into);
    assert.equal(Math.max(Math.abs(t.m[d + 2] - 16), Math.abs(t.m[d + 3] - 20)), 1 - into);
  }
});

const order = (kind = 0) => { const a = arena({ cost: 1 }); a.t.aim(a.d, kind, 0, [30, 20]); a.t.now(ME); return a; };
test("byte +0xF: 1..99 hours of preparation left are counted down, then the division is on the way (200)", () => {
  const { t, d } = order();
  t.m[d + 0xf] = 3;
  for (const [f, x] of [[2, 10], [1, 10], [200, 14], [200, 18]]) { t.execute(); assert.deepEqual([t.m[d + 0xf], t.m[d + 2]], [f, x]); }
});

// 42e6:0c3e turns 255 into 0 at once, so the hours of gathering by morale, 42e6:0c00, never begin for a new order.
test("a new order: the division leaves at once, whatever its morale", () => {
  for (const morale of [99, 50, 0]) {
    const { t, d } = order();
    for (const q of chain(t, d)) t.m[q + 9] = morale;
    t.execute();
    assert.notEqual(t.m[d + 2], 10);
  }
});

const night = (hour) => hour >= 20 || hour < 5;
/** How often a battalion of the enemy at distance away is noticed, and our own by it. */
function look(weather, hour, away, trials = 600) {
  const { t, d } = arena(), e = place(t, FOE, 10 + away, 20);
  t.m[A.weather] = weather; t.m[A.hour] = hour;
  let theirs = 0, ours = 0, n = 0, m = 0;
  for (let i = 0; i < trials; i++) {
    for (const q of [...chain(t, d), ...chain(t, e)]) t.m[q + 12] &= 0xfd;
    t.look(d, 0);
    for (const q of chain(t, e)) { n++; theirs += t.m[q + 12] >> 1 & 1; }
    for (const q of chain(t, d)) { m++; ours += t.m[q + 12] >> 1 & 1; }
  }
  return [theirs / n, ours / m];
}
test("sight: 6 cells clear and cloudy, 5 rain and storm, 4 snow, 2 fog, half from 20:00 to 4:59; chance (sight - d) / sight both ways", () => {
  for (const [weather, range] of [6, 6, 5, 4, 2, 5].entries()) for (const hour of [4, 5, 19, 20]) {
    const sight = night(hour) ? Math.floor(range / 2) : range;
    for (let away = 1; away <= 7; away++) for (const [i, got] of look(weather, hour, away).entries()) {
      const want = Math.max(sight - away, 0) / sight;
      if (want === 0) assert.equal(got, 0, `${weather} ${hour} ${away} ${i}`);
      else assert.ok(Math.abs(got - want) < 0.06, `${weather} ${hour} ${away} ${i}: ${got} for ${want}`);
    }
  }
});

test("a seen enemy beside stops the march", () => {
  const { t, d } = arena();
  const e = place(t, FOE, 13, 21);
  t.m[e + 0x15] |= 0x20;
  send(t, d, 30, 20);
  t.march(d);
  assert.equal(Math.max(Math.abs(t.m[d + 2] - 13), Math.abs(t.m[d + 3] - 21)), 1);
  assert.ok(t.m[d + 2] < 14);
});

// losses outside battles
function hurt(chance, least, spread, foot, cat, seed, setup) {
  const { t, d } = arena();
  t.rng.srand(seed);
  for (const q of chain(t, d)) { t.m[q + 2] = kindOf(t, cat); t.put(q + 3, 500); t.put(q + 5, 0); t.m.set([99, 50, 10], q + 9); }
  setup?.(t, d);
  t.casualties(d, chance, least, spread, foot);
  return { t, d, lost: chain(t, d).map((q) => 500 - t.w(q + 3)) };
}
test("losses: least + 0..spread-1 with the chance, else 0..spread/2-1; foot troops lose 6..15 times more to partisans", () => {
  const range = (chance, foot, cat) => { const all = []; for (let s = 1; s <= 120; s++) all.push(...hurt(chance, 20, 5, foot, cat, s).lost); return [Math.min(...all),
    Math.max(...all)]; };
  assert.deepEqual(range(100, false, 0), [20, 24]);
  assert.deepEqual(range(0, false, 0), [0, 1]);
  assert.deepEqual(range(100, true, 0), [20 * 6, 24 * 15]);
  assert.deepEqual(range(100, true, 2), [20, 24]);
});

test("losses: fatigue + 2 root(least), morale - (fatigue / 20 + 1) root(lost) - 0..4, up to a third broken, points gone", () => {
  for (const cat of [0, 2]) for (let seed = 1; seed <= 100; seed++) {
    const { t, d, lost } = hurt(100, 30, 40, false, cat, seed);
    chain(t, d).forEach((q, i) => {
      const fatigue = 10 + 2 * Math.floor(Math.sqrt(30)), base = (Math.floor(fatigue / 20) + 1) * Math.floor(Math.sqrt(cat ? lost[i] : Math.floor(lost[i] / 10)));
      assert.equal(t.m[q + 11], fatigue);
      const fell = 99 - t.m[q + 9];
      assert.ok(fell >= base && fell <= base + 4, `${fell} for ${base}`);
      assert.ok(cat ? t.w(q + 5) < Math.floor(lost[i] / 3) + 1 : t.w(q + 5) === 0);
    });
    assert.equal(t.m[d + 0x14], 0);
  }
});

test("losses: stocks keep their share of the need", () => {
  const { t, d } = hurt(100, 100, 5, false, 2, 3, (t, d) => t.need(d).forEach((n, i) => t.put(d + 6 + 2 * i, Math.floor(n / 2))));
  const before = hurt(0, 0, 0, false, 2, 3).t.need(d);
  t.need(d).forEach((n, i) => {
    const share = Math.floor(Math.floor(before[i] / 2) * 100 / before[i]);
    assert.ok(n < before[i]);
    assert.equal(t.w(d + 6 + 2 * i), Math.floor(n * share / 100));
  });
});

test("losses: a battalion with nothing left is gone, an empty division leaves the map, the headquarters passes on", () => {
  const { t } = arena(), d = DIV(ME), second = place(t, 1, 20, 20);
  t.m[second + 0x15] = 6; t.m[d + 0x15] = 7;
  t.casualties(d, 100, 600, 1);
  assert.equal(chain(t, d).length, 0);
  assert.equal(t.m[d + 0x15] & 4, 0);
  assert.equal(t.sideAt(10, 20), 0xff);
  assert.equal(t.m[second + 0x15] & 1, 1);
});

test("losses of the leading battalion: the army commander is hurt 1/20 or killed 1/40, a staff officer 1/30 and 1/50, the radio breaks 1/100", () => {
  const { t, d } = arena(), trials = 20000;
  for (const [post, rank, hurtAt, deadAt] of [[4, 0, 20, 40], [0, 2, 30, 50]]) {
    const p = officer(t, 0, 0);
    let wounded = 0, dead = 0;
    t.replaceOfficer = () => { dead++; };
    t.put(0x5a, 0);
    for (let i = 0; i < trials; i++) { t.m[p + 0x1c] = post; t.m[p + 0x1e] = rank; t.officerHit(p, 0); wounded += t.m[p + 0x1e] >> 6 & 1; }
    assert.ok(Math.abs(wounded / trials - 1 / hurtAt) < 0.01, `hurt ${wounded / trials}`);
    assert.ok(Math.abs(dead / trials - (1 - 1 / hurtAt) / deadAt) < 0.007, `dead ${dead / trials}`);
  }
  let broken = 0;
  for (let s = 0; s < 3000; s++) {
    for (const q of chain(t, d)) t.put(q + 3, 500);
    t.m[d + 0x15] = 7;
    t.officerHit = () => {};
    t.casualties(d, 100, 1, 1);
    broken += t.m[d + 0x15] & 2 ? 0 : 1;
  }
  assert.ok(broken > 10 && broken < 55, `radio ${broken}`);
});

test("a division marches only while it is in touch with the headquarters", () => {
  for (const radio of [true, false]) {
    const p = Play.start(france, rules, { human: ["Axis"], seed: 3 });
    if (!p.asks) p.advance();
    const own = p.state("Axis").divisions.find((d) => d.side === "Axis" && d.x !== undefined && !d.headquarters && d.inTouch && p.hours(d.id).size > 20);
    const [x, y] = [...p.hours(own.id)].find(([, h]) => h > 4 && h < 8)[0].split(",").map(Number);
    assert.equal(p.order({ division: own.id, kind: "go", x, y }), null);
    if (!radio) for (let n = 0; n < 32; n++) if (n === own.id) p.memory[DIV(n) + 0x15] &= 0xfd;
    if (!radio) for (let i = 0; i < 21; i++) p.memory[A.cities + SIZE.city * i + 0x43] &= 0xdf;
    if (!radio) for (let n = 0; n < 32; n++) if (p.memory[DIV(n) + 2] !== 0xff && Math.max(Math.abs(p.memory[DIV(n) + 2] - own.x),
      Math.abs(p.memory[DIV(n) + 3] - own.y)) === 1) p.memory[DIV(n) + 0x15] &= 0xfd;
    for (let i = 0; i < 64; i++) p.step();
    const now = p.state().divisions.find((d) => d.id === own.id);
    assert.equal(now.x !== own.x || now.y !== own.y, radio, `radio ${radio}`);
  }
});

/** Hours to every cell by Bellman-Ford: the enemy's cities and seen divisions may be reached but not passed. */
function shortest(p, id) {
  const t = new Turn(Uint8Array.from(p.memory)), m = t.m, d = DIV(id), side = id >> 5, classes = chain(t, d).map((q) => CLASS[category(t, q)]);
  const step = Array.from({ length: 1600 }, (_, i) => {
    const v = m[MAP + i], cost = Math.max(...classes.map((c) => m[0x76 + 5 * (v & 15) + c]));
    return !(v & 15) || cost === 255 || v & (side ? 0x80 : 0x40) || v & (side ? 0x20 : 0x10) ? Infinity : cost * m[A.scale];
  });
  const closed = (x, y) => {
    const c = t.cityAt(x, y), other = t.divisionAt(x, y);
    return c && (m[c + 0x43] >> 4 & 1) !== side || other && (other >= DIV(32) ? 1 : 0) !== side && t.seen(other);
  };
  const stop = Array.from({ length: 1600 }, (_, i) => closed(i % 40, i / 40 | 0)), best = new Array(1600).fill(Infinity), start = m[d + 2] + 40 * m[d + 3];
  best[start] = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < 1600; i++) {
      if (best[i] === Infinity || i !== start && stop[i]) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = i % 40 + dx, y = (i / 40 | 0) + dy, k = x + 40 * y;
        if (x >= 0 && x < 40 && y >= 0 && y < 40 && best[i] + step[k] < best[k]) { best[k] = best[i] + step[k]; changed = true; }
      }
    }
  }
  const speed = t.speed(d);
  return new Map(best.flatMap((v, i) => v === Infinity ? [] : [[`${i % 40},${i / 40 | 0}`, v / speed]]));
}
test("hours of the march are the shortest way by cost / speed", () => {
  for (const c of [1, 3, 4]) {
    const p = Play.start(readCampaign(c), rules, { seed: 5 });
    for (let i = 0; i < 64 * 12; i++) p.step();
    const some = p.state().divisions.filter((d) => d.x !== undefined && p.hours(d.id).size).filter((_, i) => i % 9 === 0);
    assert.ok(some.length > 2);
    for (const d of some) assert.deepEqual([...p.hours(d.id)].sort(), [...shortest(p, d.id)].sort(), `campaign ${c}, division ${d.id}`);
  }
});

test("orders off the map and to a place nobody can reach are refused with the reason", () => {
  const p = Play.start(france, rules, { human: ["Axis"] });
  if (!p.asks) p.advance();
  const d = p.state("Axis").divisions.find((d) => d.side === "Axis" && d.x !== undefined && d.inTouch && d.number < 7);
  for (const [x, y] of [[-1, 0], [0, -1], [40, 0], [0, 40], [1.5, 2]]) assert.match(p.order({ division: d.id, kind: "go", x, y }), /outside the map/);
  p.memory[MAP + 3 + 40 * 3] = 0;
  assert.match(p.order({ division: d.id, kind: "go", x: 3, y: 3 }), /Nobody can go there/);
});
