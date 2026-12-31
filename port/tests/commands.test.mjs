// The commands of the headquarters through Play and tools/simulate.mjs. The rules under them have their own tests (staff, missions, supply).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { COMMANDS } from "../src/engine/commands.ts";
import { Play } from "../src/engine/play.ts";
import { difference, readCampaign, readRules, simulate } from "../tools/simulate.mjs";

const start = (campaign, side, seed = 1) => { const p = Play.start(readCampaign(campaign), readRules(), { human: [side], seed }); while (!p.asks) p.step(); return p; };
const men = (lots) => { const all = {}; for (const [k, n] of lots) if (n) all[k] = (all[k] ?? 0) + n; return all; };

test("a refused command changes nothing and says why", () => {
  const p = start(1, "Allies"), enemy = p.state().divisions.find((d) => d.side === "Axis").id;
  p.desk;                                                       // the menus empty the unused records, as the game does
  const before = JSON.stringify(p.save());
  for (const [c, why] of [
    [{ do: "dance" }, /There is no command/], [{ do: "ask supplies", city: 99 }, /no such city/], [{ do: "withdraw", what: "supplies" }, /no request/], [{ do: "withdraw", what: "airlift" }, /Nothing/],
    [{ do: "reserve", city: 0, ammunition: -1, fuel: 0, food: 0 }, /out of range/], [{ do: "appoint", officer: 0, place: "operations" }, /not free/], [{ do: "move headquarters", division: enemy }, /no connection/],
    [{ do: "reorganize", division: enemy, with: { city: 0 }, first: [], second: [] }, /nobody to reorganize/], [{ do: "airdrop", division: 34, men: [100], x: 1, y: 1, hours: 9 }, /no paratroopers/],
    [{ do: "special mission", kind: "recon", city: 0 }, /no such target/],
  ]) assert.match(p.command(c), why, c.do);
  assert.equal(JSON.stringify(p.save()), before);
  const later = Play.start(readCampaign(1), readRules(), { human: [] });
  assert.match(later.command({ do: "ask supplies", city: 0 }), /not the time/);
  assert.equal(COMMANDS.length, 13);
});

for (const [campaign, side] of [[1, "Allies"], [4, "Axis"]]) test(`campaign ${campaign}: supply, reorganization and requests by a file of orders`, () => {
  const p = start(campaign, side), desk = p.desk, pair = desk.reorganize.find((o) => o.cities.length && Array.isArray(p.reorganization(o.division, { city: o.cities[0] }).first)), city = pair.cities[0];
  const plan = p.reorganization(pair.division, { city }), { first, second } = plan;
  // as many as possible of the first kind go from the garrison to the regiment
  const kind = second[0][0], into = first.findIndex(([k]) => k === kind), from = [...second.map((l) => [...l])], to = first.map((l) => [...l]);
  const n = Math.min(from[0][1], into < 0 ? 0 : plan.limits[plan.pool.findIndex((k) => k.kind === kind)][0] - to[into][1]);
  if (into >= 0) { to[into][1] += n; from[0][1] -= n; }
  const orders = { campaign, human: [side], seed: 1, hours: 40, steps: [
    { hour: 0, orders: [{ do: "reserve", city, ammunition: 100, fuel: 200, food: 300 }, { do: "reorganize", division: pair.division, with: { city }, first: to, second: from, supplies: { food: 500 } }] },
    { hour: 2, orders: [{ do: "ask supplies", city }] },
    { hour: 4, orders: [{ division: pair.division, kind: "load in city", x: p.state().cities[city].x, y: p.state().cities[city].y }, { do: "ask battalion", city, type: desk.battalions[0] }] },
  ] };
  const run = () => { const all = []; simulate(orders, (state, news) => all.push({ state, news })); return all; }, all = run(), said = all.flatMap((x) => x.news).filter((x) => x.kind === "refused");
  assert.deepEqual(said, []);
  const c = (i) => all[i].state.cities[city], d = (i) => all[i].state.divisions.find((x) => x.id === pair.division), planned = (i) => all[i].state.sides[side].planned;
  assert.deepEqual(c(0).reserve, { ammunition: 100, fuel: 200, food: 300 });
  assert.deepEqual(men(d(0).battalions.map((b) => [b.type, b.number])), men(to));
  assert.deepEqual(men(c(0).garrison.filter((g) => men(from)[g.type]).map((g) => [g.type, g.number])), men(from));
  assert.ok(all.some((_, i) => planned(i).some((q) => q.what === "supplies" && q.city === city)), "the request is not in the state");
  assert.ok(all.some((_, i) => planned(i).some((q) => q.what === "battalion")));
  assert.ok(all.some((_, i) => d(i)?.order?.kind === "load in city"));
  const loaded = (i) => d(i) ? d(i).supplied.ammunition + d(i).supplied.fuel + d(i).supplied.food : 0;
  assert.ok(Math.max(...all.map((_, i) => loaded(i))) > loaded(3), "the regiment has loaded nothing");
  assert.deepEqual(run().map((x) => x.state), all.map((x) => x.state), "the same orders give another game");
  assert.ok(difference(all[0].state, all[1].state).some(([path]) => /supplied|stock/.test(path)), "supplies are not in the difference");
});

test("flights and missions: the staff answers first, a confirmed order is in the state and can be withdrawn", () => {
  const p = start(1, "Allies"), side = "Allies", city = p.state().cities.findIndex((c) => c.owner === side), { x, y } = p.state().cities[city];
  const a = p.consider({ do: "airlift", x, y, hours: 24, ammunition: 3000 });
  assert.equal(a.refusal, null);
  assert.equal(a.planes, 1);
  assert.deepEqual(p.state().sides[side].planned, []);
  assert.equal(a.confirm(), null);
  assert.deepEqual(p.state().sides[side].planned, [{ what: "airlift", x, y, planes: 1, hours: a.hours }]);
  let q = p;
  while (!q.asks) q.step();
  assert.equal(q.command({ do: "withdraw", what: "airlift" }), null);
  assert.deepEqual(q.state().sides[side].planned, []);
  let sent = 0;
  for (let seed = 1; seed < 30 && !sent; seed++) {
    const g = start(1, "Axis", seed), t = g.commands.specialTargets("recon")[0], { x: _x, y: _y, ...target } = t;
    if (g.command({ do: "special mission", kind: "recon", ...target })) continue;
    sent = seed;
    const m = g.state().sides.Axis.planned[0];
    assert.equal(m.what, "special mission"); assert.equal(m.kind, "recon"); assert.equal(m.city, target.city);
  }
  assert.ok(sent, "nobody went on the mission");
});

test("the examples of SIMULATION.md: every command is there, and the game understands each", () => {
  const text = readFileSync(new URL("../SIMULATION.md", import.meta.url), "utf8"), part = text.slice(text.indexOf("## Команды штаба"));
  const [file, list] = [...part.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
  const kinds = new Set([...list, ...file.steps.flatMap((s) => s.orders)].map((o) => o.do).filter(Boolean));
  assert.deepEqual([...kinds].sort(), [...COMMANDS].sort());
  const refused = [];
  simulate(file, (_, news) => refused.push(...news.filter((n) => n.kind === "refused")));
  assert.deepEqual(refused, []);
  const said = {};
  for (const c of list) {
    const p = start(4, "Allies", 3);
    if (c.do === "withdraw") { assert.equal(p.command({ do: "ask supplies", city: 5 }), null); while (!p.asks) p.step(); }
    said[c.do] = p.command(c);
  }
  // the staff and the lieutenant answer by chance; with this seed they agree to everything
  assert.deepEqual(Object.entries(said).filter(([, why]) => why), []);
});

for (const free of [false, true]) test(`a player shares the supplies out by hand${free ? ", but not for an army that acts on its own" : ""}`, () => {
  const p = start(1, "Allies"), pair = p.desk.reorganize.find((o) => o.cities.length), city = pair.cities[0], { x, y } = p.state().cities[city];
  const own = () => p.state().divisions.find((d) => d.id === pair.division).stock, theirs = () => p.state().cities[city].stock;
  assert.equal(p.order({ division: pair.division, kind: "load in city", x, y }), null);
  if (free) p.memory[p.turnRules.armyOf(0x14fc + 22 * pair.division) + 0x10] |= 8;
  p.wait(24);
  for (let i = 0; i < 64 * 12 && !p.exchange && p.state().divisions.find((d) => d.id === pair.division).order; i++) p.step();
  if (free) { assert.equal(p.exchange, null); return; }
  const e = p.exchange, before = own(), there = theirs();
  assert.equal(e.division, pair.division); assert.equal(e.city, city); assert.equal(p.asks, null);
  assert.deepEqual(e.have, before); assert.deepEqual(e.theirs, there);
  assert.throws(() => p.step(), /shared out/);
  assert.throws(() => p.trade({ food: 0.5 }), /whole/);
  // a loaded game comes to the same question; the officers move what was promised
  const other = Play.load(readCampaign(1), readRules(), p.save());
  other.step(); assert.deepEqual(other.exchange, e); other.trade(null);
  for (const k of ["ammunition", "fuel", "food"]) assert.equal(other.state().divisions.find((d) => d.id === pair.division).stock[k], before[k] + e.share[k], k);
  p.trade({ ammunition: -7, fuel: 1e6, food: 0 });
  assert.deepEqual(own(), { ammunition: before.ammunition - Math.min(7, -e.least.ammunition), fuel: before.fuel + e.most.fuel, food: before.food });
  assert.equal(theirs().ammunition, there.ammunition + Math.min(7, -e.least.ammunition)); assert.equal(theirs().fuel, there.fuel - e.most.fuel);
  assert.equal(p.state().divisions.find((d) => d.id === pair.division).order, null);
});

test("a wait can be broken off, and an order of a file says how much to load", () => {
  const p = start(1, "Allies");
  p.wait(24); p.step(); p.interrupt("Allies");
  let turns = 0; while (!p.asks) { p.step(); turns++; }
  assert.ok(turns < 128, "within the next hour: every hour the regiments have another order");
  const pair = p.desk.reorganize.find((o) => o.cities.length), { x, y } = p.state().cities[pair.cities[0]], stock = (load) => {
    let least = null;
    simulate({ campaign: 1, human: ["Allies"], seed: 1, hours: 12, steps: [{ hour: 1, orders: [{ division: pair.division, kind: "load in city", x, y, ...load ? { load } : {} }], wait: 11 }] }, (s) => { least = s.divisions.find((d) => d.id === pair.division).stock; });
    return least; };
  assert.ok(stock({ food: -500 }).food < stock({}).food);
});
