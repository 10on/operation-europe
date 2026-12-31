import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Play } from "../src/engine/play.ts";
import { A } from "../src/engine/start.ts";
import { difference, readCampaign, readRules, simulate } from "../tools/simulate.mjs";

const rules = readRules(), campaign = (n) => readCampaign(n);
const steps = (p, n) => { for (let i = 0; i < n; i++) p.step(); return p; };

test("the same seed gives the same game, another seed another one", () => {
  const play = (seed) => steps(Play.start(campaign(4), rules, { seed }), 64 * 36).state();
  assert.deepEqual(play(5), play(5));
  assert.ok(difference(play(5), play(6)).length > 0);
});

test("a saved game goes on exactly as the one that was not saved", () => {
  for (const human of [[], ["Axis"]]) {
    const a = steps(Play.start(campaign(1), rules, { seed: 9, human }), 700), saved = JSON.parse(JSON.stringify(a.save())), b = Play.load(campaign(1), rules, saved);
    assert.deepEqual(b.state(), a.state());
    assert.deepEqual(steps(b, 1500).state(), steps(a, 1500).state());
  }
  const saved = Play.start(campaign(1), rules).save();
  assert.throws(() => Play.load(campaign(2), rules, saved), /not a saved game/);
  assert.throws(() => Play.load(campaign(1), rules, { ...saved, memory: "zz" + saved.memory.slice(2) }), /not a saved game/);
});

test("a player is asked once an hour and may wait", () => {
  const p = Play.start(campaign(1), rules, { human: ["Allies"] });
  if (!p.asks) p.advance();
  assert.equal(p.asks, "Allies");
  for (let hour = p.state().hour; hour < 5; hour++) { assert.equal(p.state().hour, hour); p.advance(); }
  const from = p.state().hour;
  assert.throws(() => p.wait(25), /1 to 24/);
  p.wait(6); p.advance();
  assert.equal(p.state().hour, from + 6);
});

test("orders: taken, carried out, refused with a reason", () => {
  const p = Play.start(campaign(1), rules, { human: ["Axis"] });
  if (!p.asks) p.advance();
  const own = p.state().divisions.filter((d) => d.side === "Axis" && d.x !== undefined), enemy = p.state().divisions.find((d) => d.side === "Allies" && d.x !== undefined);
  const d = own.find((t) => p.hours(t.id).size > 20), hours = p.hours(d.id);
  const [goal] = [...hours].filter(([, h]) => h > 2 && h < 6).map(([c]) => c.split(",").map(Number)), [x, y] = goal;
  assert.equal(p.order({ division: d.id, kind: "go", x, y }), null);
  assert.deepEqual(p.state().divisions.find((t) => t.id === d.id).order, { kind: "go", x, y, hours: 255 });
  for (let i = 0; i < 40 && p.state().divisions.find((t) => t.id === d.id).order; i++) p.advance();
  const there = p.state().divisions.find((t) => t.id === d.id);
  assert.deepEqual([there.x, there.y], goal);
  for (const [order, why] of [
    [{ division: enemy.id, kind: "rest" }, /not your division/], [{ division: 99, kind: "rest" }, /not your division/], [{ division: d.id, kind: "dance" }, /no order dance/],
    [{ division: d.id, kind: "go", x: 40, y: 1 }, /outside the map/], [{ division: d.id, kind: "attack city", x: d.x, y: d.y }, /no city/],
    [{ division: d.id, kind: "attack unit", target: own.find((t) => t !== d).id }, /ours/], [{ division: d.id, kind: "follow", target: d.id }, /itself/],
    [{ division: d.id, kind: "attack unit", target: -1 }, /no such division/],
  ]) assert.match(p.order(order), why, JSON.stringify(order));
  const watch = Play.start(campaign(1), rules);
  assert.match(watch.order({ division: 0, kind: "rest" }), /not the time/);
});

test("orders by the kind of a division, to a whole army, and an army on its own", () => {
  const p = Play.start(campaign(1), rules, { human: ["Axis"] });
  if (!p.asks) p.advance();
  const s = () => p.state(), of = (army) => s().divisions.filter((d) => d.side === "Axis" && d.army === army && d.x !== undefined);
  assert.match(p.order({ division: 0, kind: "build bridge", x: 1, y: 1 }), /cannot do that/);
  const engineers = s().divisions.find((d) => d.side === "Axis" && d.number === 7 && d.inTouch), river = [], plain = [];
  s().terrain.forEach((row, y) => [...row].forEach((t, x) => { if (t === "5") river.push({ x, y }); if (t === "3") plain.push({ x, y }); }));
  assert.equal(p.order({ division: engineers.id, kind: "build bridge", ...river[0] }), null);
  assert.match(p.order({ division: engineers.id, kind: "build bridge", ...plain[0] }), /over a river/);
  assert.equal(p.order({ division: engineers.id, kind: "lay mines", ...plain[0] }), null);
  assert.match(p.order({ division: engineers.id, kind: "sweep mines", ...plain[0] }), /no mines/);
  assert.equal(p.orderArmy(1, { kind: "rest" }), null);
  for (const d of of(1).filter((d) => d.inTouch)) assert.deepEqual([d.order.kind, d.order.x, d.order.y], ["rest", d.x, d.y]);
  assert.match(p.orderArmy(1, { kind: "attack city", x: 0, y: 0 }), /whole army cannot/);
  const town = s().cities.find((c) => c.owner === "Allies");
  assert.match(p.goal(1, 0, town), /does not act on its own/);
  assert.equal(p.letGo(1, true), null);
  assert.equal(p.goal(1, 0, town), null);
  assert.deepEqual(s().sides.Axis.armies[0], { army: 1, free: true, goals: [{ kind: "occupy", x: town.x, y: town.y }, null, null, null] });
  assert.match(p.order({ division: 0, kind: "rest" }), /acts on its own/);
  for (let i = 0; i < 24; i++) p.advance();
  assert.ok(of(1).some((d) => d.order));
  assert.equal(p.goal(1, 0), null);
  assert.equal(s().sides.Axis.armies[0].goals[0], null);
});

test("a side sees its own things and what it has found of the enemy", () => {
  const p = steps(Play.start(campaign(5), rules, { seed: 2 }), 64 * 30), all = p.state(), axis = p.state("Axis");
  assert.deepEqual(axis.divisions.filter((d) => d.side === "Axis"), all.divisions.filter((d) => d.side === "Axis"));
  assert.deepEqual(axis.divisions.filter((d) => d.side === "Allies").map((d) => d.id), all.divisions.filter((d) => d.side === "Allies" && d.seen).map((d) => d.id));
  assert.ok(axis.divisions.every((d) => d.side === "Axis" || d.order === null && d.stock.fuel === 0 && !d.headquarters));
  assert.ok(all.divisions.some((d) => d.side === "Allies" && d.seen && d.headquarters), "a headquarters of the enemy is seen, but not known as one");
});

test("the minefields of the scenario are there from the first day, only their side knows them", () => {
  for (const [n, count] of [[1, 0], [2, 42], [3, 96], [4, 0], [5, 0], [6, 0]]) {
    const p = Play.start(campaign(n), rules, { human: ["Axis"] });
    assert.deepEqual([p.state("Allies").mines.length, p.state("Axis").mines.length], [count, 0], `campaign ${n}`);
  }
});

test("simulation: a plan runs, repeats itself, names refused orders and unknown keys", () => {
  const plan = { campaign: 1, human: ["Axis"], seed: 4, weather: "Clear", hours: 24, every: 6, steps: [{ hour: 0, orders: [{ division: 0, kind: "go", x: 99, y: 0 }] }, { hour: 3, wait: 10 }] };
  const run = () => { const seen = []; simulate(plan, (state, news) => seen.push([state, news])); return seen; };
  const a = run();
  assert.equal(a.length, 4);
  assert.deepEqual(a, run());
  assert.ok(a.every(([s]) => s.weather === "Clear"));
  assert.match(a[0][1][0].text, /Refused.*outside the map/);
  assert.equal(a[3][0].date, "1940-05-11");
  assert.throws(() => simulate({ campaign: 1, sede: 1 }), /unknown key "sede"/);
});

test("difference names every differing field", () => {
  const s = Play.start(campaign(2), rules).state(), t = structuredClone(s);
  assert.deepEqual(difference(s, t), []);
  t.cities[3].stock.fuel++; t.divisions.pop(); t.hour = 5;
  assert.deepEqual(difference(s, t).map(([p]) => p).sort(), [`/cities/${s.cities[3].name}/stock/fuel`, `/divisions/${s.divisions.at(-1).id}`, "/hour"].sort());
});

test("an hour: every division has one turn, in an order that changes; the calendar with its leap year", () => {
  const p = Play.start(campaign(4), rules, { seed: 3 }), order = () => [...p.memory.subarray(A.order, A.order + 64)], sorted = (l) => [...l].sort((a, b) => a - b);
  const seen = [];
  for (let hour = 0; hour < 3; hour++) { seen.push(order()); assert.deepEqual(sorted(seen[hour]), [...Array(64).keys()]); steps(p, 64); }
  assert.notDeepEqual(seen[0], seen[1]);
  assert.notDeepEqual(seen[1], seen[2]);
  for (const [from, to] of [[[1940, 5, 10], "1940-05-11"], [[1940, 2, 28], "1940-02-29"], [[1941, 2, 28], "1941-03-01"], [[1944, 2, 29], "1944-03-01"], [[1943, 6, 30], "1943-07-01"], [[1944, 12, 31], "1945-01-01"]]) {
    const q = Play.start(campaign(5), rules), [y, m, d] = from;                     // Ardennes: its last day is in 1945-01-21, compared part by part
    q.memory.set([y - 1940, m, d, 23], A.year);
    steps(q, 64);
    assert.deepEqual([q.state().date, q.state().hour], [to, 0]);
  }
});

test("nothing happens after the end", () => {
  const p = Play.start(campaign(1), rules), c = campaign(1), [y, m, d] = c.lastDay.split("-").map(Number);
  p.memory.set([y - 1940, m, d], A.year);
  const before = p.save();
  assert.deepEqual(p.step(), []);
  assert.deepEqual(p.save(), before);
  assert.equal(p.asks, null);
});

test("the tool from the command line: run writes the states, end.json goes on, diff reports", () => {
  const dir = mkdtempSync(join(tmpdir(), "oe-sim-")), file = (n, v) => { writeFileSync(join(dir, n), JSON.stringify(v)); return join(dir, n); };
  const tool = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../tools/simulate.mjs", import.meta.url)), ...args], { encoding: "utf8" });
  try {
    const whole = tool("run", file("a.json", { campaign: 6, seed: 8, hours: 8, every: 4 }), join(dir, "a"));
    assert.equal(whole.status, 0, whole.stderr);
    assert.match(whole.stdout, /1945-04-16 04:00 .*Axis \d+ divisions/);
    tool("run", file("b.json", { campaign: 6, seed: 8, hours: 4 }), join(dir, "b"));
    tool("run", file("c.json", { campaign: 6, start: JSON.parse(readFileSync(join(dir, "b/end.json"), "utf8")), hours: 4 }), join(dir, "c"));
    const same = tool("diff", join(dir, "a/state-00008.json"), join(dir, "c/state-00004.json")), other = tool("diff", join(dir, "a/state-00004.json"), join(dir, "a/state-00008.json"));
    assert.deepEqual([same.status, same.stdout.trim()], [0, "the states are equal"]);
    assert.equal(other.status, 1);
    assert.match(other.stdout, /\/hour: 4 \| 8[^]*fields differ/);
    assert.equal(tool().status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("watched: raids of two computers find their targets; with a player it changes nothing; it is saved", () => {
  const crc = (o) => { const p = Play.start(campaign(4), rules, { seed: 5, ...o }); steps(p, 64 * 72); return [p.save().memory, p]; };
  const [plain] = crc({}), [seen, p] = crc({ watched: true });
  assert.notEqual(plain, seen);
  assert.equal(Play.load(campaign(4), rules, p.save()).save().watched, true);
  const quiet = (watched) => { const q = Play.start(campaign(4), rules, { seed: 5, human: ["Axis"], watched }); q.wait(24); steps(q, 64 * 20); return q.save().memory; };
  assert.equal(quiet(true), quiet(false));
});

test("scenes come to a player's Army Commander in a city and are told (208c:0f3e, 02c2)", () => {
  const p = Play.start(campaign(1), rules, { seed: 5, human: ["Allies"] }), told = [];
  for (let k = 0; k < 64 * 42; k++) told.push(...(p.offers.length ? p.lead([]) : p.asks ? (p.wait(24), p.step()) : p.step()).filter((n) => n.kind === "scene"));
  assert.equal(told.length, 1);
  assert.equal(told[0].side, "Allies");
  assert.match(told[0].text, /party/);
});
