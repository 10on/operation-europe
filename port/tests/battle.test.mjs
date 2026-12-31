import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { difference, readCampaign, readRules, simulate } from "../tools/simulate.mjs";

const fields = (n) => JSON.parse(readFileSync(new URL(`../data/fields-${n}.json`, import.meta.url), "utf8"));
const rules = (n) => ({ ...readRules(), fields: fields(n) });
const begin = (n, human, seed) => Play.start(readCampaign(n), rules(n), { human, seed, watched: true });
/** Every division of the side that has its orders to give goes for the nearest enemy it knows. */
function attack(p) {
  const s = p.state(p.asks), foes = s.divisions.filter((d) => d.side !== p.asks && d.x !== undefined);
  for (const d of s.divisions.filter((t) => t.side === p.asks && t.x !== undefined && !t.order)) {
    const [foe] = foes.sort((a, b) => Math.hypot(a.x - d.x, a.y - d.y) - Math.hypot(b.x - d.x, b.y - d.y));
    const [city] = s.cities.filter((c) => c.owner !== p.asks).sort((a, b) => Math.hypot(a.x - d.x, a.y - d.y) - Math.hypot(b.x - d.x, b.y - d.y));
    if (foe) p.order({ division: d.id, kind: "attack unit", target: foe.id });
    else if (city) p.order({ division: d.id, kind: "attack city", x: city.x, y: city.y });
  }
}
/** On to the next battle a player may lead. */
const toBattle = (p) => {
  while (!p.offers.length && !p.result) {
    if (p.asks) attack(p);
    p.advance();
  } return p.offers.length > 0; };
/** Addresses where two games differ; DS:0xC756 is written before every use (rules/air.ts). */
const differ = (a, b) => [...a.memory.keys()].filter((i) => a.memory[i] !== b.memory[i] && i !== 0xc756).map((i) => i.toString(16));
const crowd = (b) => b.state(true).battalions.filter((q) => q.x !== null);

/** The player's battalions attack what they see, else go to the middle; every refusal is counted. */
function orders(p, said) {
  const s = p.battle.state(), foes = s.battalions.filter((q) => !s.led.includes(q.side));
  for (const q of s.battalions.filter((t) => t.obeys)) {
    const foe = foes.sort((a, b) => Math.hypot(a.x - q.x, a.y - q.y) - Math.hypot(b.x - q.x, b.y - q.y))[0];
    const kinds = p.battle.kinds(q.id);
    assert.ok(kinds.includes("defend") && (!foe || kinds.includes("attack")));
    if (q.id % 5 === 0 && kinds.includes("withdraw")) { const [out] = p.battle.waysOut(q.id); assert.equal(p.battle.order(q.id, "withdraw", out.x, out.y), null); continue; }
    const why = foe ? p.battle.order(q.id, "attack", foe.x, foe.y) : p.battle.order(q.id, "move", 6 + q.id % 3, 7);
    said.set(why, (said.get(why) ?? 0) + 1);
  }
}

for (const [n, human] of [[1, ["Axis"]], [1, ["Allies"]], [4, ["Axis"]], [4, ["Allies"]], [2, ["Axis", "Allies"]]]) test(`campaign ${n}: the ${human.join(" and the ")} lead battles, a save in the middle goes on the same`, () => {
  const p = begin(n, human, 3), said = new Map();
  let battles = 0, shots = 0;
  while (battles < 3 && toBattle(p)) {
    battles++;
    assert.equal(p.asks, null);
    assert.throws(() => p.step(), /waits for its commander/);
    const waiting = Play.load(p.campaign, rules(n), JSON.parse(JSON.stringify(p.save())));
    assert.deepEqual(waiting.offers, p.offers);
    p.lead(p.offers); waiting.lead(waiting.offers);
    assert.deepEqual(differ(waiting, p), []);
    const shown = p.battle.state().battalions, own = shown.filter((q) => p.battle.led.includes(q.side)), first = own.find((q) => p.battle.places(q.id).length);
    assert.ok(shown.every((q) => p.battle.led.includes(q.side) || q.seen && !q.order), "only the known enemies are shown, without their orders");
    if (first) {
      const [at] = p.battle.places(first.id);
      assert.equal(p.battle.place(first.id, at.x, at.y), null);
      assert.equal(p.battle.place(first.id, 99, 0), "The battalion cannot stand there.");
      const now = p.battle.state().battalions.find((q) => q.id === first.id);
      assert.deepEqual([now.x, now.y], [at.x, at.y]);
    }
    assert.match(p.battle.order(own[0].id, "defend"), /not begun/);
    p.battle.fight();
    const all = crowd(p.battle);
    assert.equal(new Set(all.map((q) => `${q.x},${q.y}`)).size, all.length, "two battalions in a cell");
    let copy = null, on = true;
    while (on) {
      orders(copy ?? p, new Map());
      if (copy) orders(p, said);
      on = p.battle.go(17);
      shots += p.battle.shots.length;
      if (copy) { copy.battle.go(17); assert.deepEqual(differ(copy, p), []); }
      copy = Play.load(p.campaign, rules(n), JSON.parse(JSON.stringify(p.save())));
      assert.deepEqual(copy.battle.state(true), p.battle.state(true));
    }
    assert.deepEqual(copy.battle.log, p.battle.log);
    assert.match(p.battle.log.at(-1).text, /^The battle ends/);
    const news = p.leaveBattle(), same = copy.leaveBattle();
    assert.deepEqual(same, news);
    assert.equal(news.filter((x) => x.kind === "battle").length, 1);
    assert.deepEqual(copy.state(), p.state());
    assert.equal(p.battle, null);
  }
  assert.ok(battles > 0 && shots > 0, `${battles} battles, ${shots} shots`);
  assert.ok(said.get(null) > 0);
});

test("a battle nobody leads is automatic and the same as without fields", () => {
  const c = readCampaign(1), a = begin(1, ["Axis"], 5), b = Play.start(c, readRules(), { human: ["Axis"], seed: 5, watched: true });
  for (let i = 0; i < 64 * 72 && !a.result; i++) {
    a.step(); b.step();
    if (a.offers.length) a.lead([]);
  }
  assert.deepEqual(a.state(), b.state());
});

test("the simulator fights a battle by a file of orders, the same every time", () => {
  const run = (battles, more = {}) => { const rounds = [], news = []; const play = simulate({ campaign: 1, human: ["Allies"], seed: 3, watched: true, lastBattle: 1, battles, ...more }, (_, n) => news.push(...n), (state, log, k) => rounds.push({ k, state, log })); return { rounds, news, end: play.save() }; };
  const plain = run({ 1: {} }), men = plain.rounds[0].state.battalions.filter((q) => q.side === "Allies").map((q) => q.id);
  assert.deepEqual(plain.rounds.map((r) => r.k), Array.from({ length: plain.rounds.length }, (_, k) => k));
  assert.match(plain.rounds.at(-1).log.at(-1).text, /^The battle ends/);
  const plan = { 1: { lead: ["Allies"], rounds: { 1: [...men.map((battalion, i) => ({ battalion, kind: "move", x: 1 + i, y: 1 })), { battalion: 1, kind: "defend" }], 2: men.map((battalion) => ({ battalion, kind: "defend" })) } } };
  const a = run(plan), b = run(plan);
  assert.deepEqual(a, b);
  assert.ok(difference(a.rounds[1].state, plain.rounds[1].state).length > 0, `the orders change the battle: ${a.news.map((n) => n.text).join(" / ")}`);
  assert.equal(difference(a.rounds[0].state, plain.rounds[0].state).length, 0);
  assert.ok(a.news.some((n) => n.kind === "refused" && /not your battalion/.test(n.text)));
  assert.equal(a.news.filter((n) => n.kind === "battle").length > 0, true);
  assert.throws(() => run({ 1: { round: {} } }), /unknown key "round"/);
  const officers = run({ 2: {} });
  assert.equal(officers.rounds.length, 0);
});

test("the simulator goes on from a save made in a battle", () => {
  const p = begin(1, ["Allies"], 3);
  toBattle(p); p.lead(p.offers); p.battle.fight(); p.battle.go(17);
  const start = JSON.parse(JSON.stringify(p.save())), rounds = [];
  const end = simulate({ campaign: 1, start, lastBattle: 1 }, () => {}, (state, _, k) => rounds.push([k, state]));
  while (p.battle.go());
  p.leaveBattle();
  assert.equal(rounds[0][0], 1);
  assert.deepEqual(differ(end, p), []);
});

test("battles nobody leads go on the map when the menu of a new game says so; a save goes on the same", () => {
  const play = (mapBattles) => Play.start(readCampaign(1), rules(1), { human: ["Allies"], seed: 3, watched: true, mapBattles });
  const run = (p, hours) => { for (let i = 0; i < 64 * hours; i++) { if (p.offers.length) p.lead([]); else { if (p.asks) p.wait(24); p.step(); } } return JSON.stringify(p.save()); };
  const a = play(true), first = run(a, 20), b = Play.load(readCampaign(1), rules(1), JSON.parse(first));
  assert.equal(JSON.stringify(b.save()), first);
  assert.equal(run(a, 20), run(b, 20));
  const c = play(false); run(c, 40);
  assert.notEqual(c.save().memory, a.save().memory, "the rules of the map give other losses");
  assert.throws(() => Play.start(readCampaign(1), readRules(), { mapBattles: true }), /fields/);
});
