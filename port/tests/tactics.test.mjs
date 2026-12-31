import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { CELL_X, CELL_Y, GARRISON, LISTS, ROUND, WINNER } from "../src/engine/rules/battle.ts";
import { ATTACK, EXIT, FORTS, GRID, LAND, LEAVE, MARCH, STAND } from "../src/engine/rules/tactics.ts";
import { readCampaign, readRules } from "../tools/simulate.mjs";

// Structural rules of the battle on the tactical map (docs/COMBAT.md, BATTLE_AI.md). The battles are the first ones of the
// campaigns with the seeds of SEED; a test may change bytes of its own copy of the memory.
const rules = (n) => ({ ...readRules(), fields: JSON.parse(readFileSync(new URL(`../data/fields-${n}.json`, import.meta.url), "utf8")) });

function attack(p) {
  const s = p.state(p.asks), foes = s.divisions.filter((d) => d.side !== p.asks && d.x !== undefined);
  for (const d of s.divisions.filter((t) => t.side === p.asks && t.x !== undefined && !t.order)) {
    const near = (a, b) => Math.hypot(a.x - d.x, a.y - d.y) - Math.hypot(b.x - d.x, b.y - d.y);
    const [foe] = foes.sort(near), [city] = s.cities.filter((c) => c.owner !== p.asks).sort(near);
    if (foe) p.order({ division: d.id, kind: "attack unit", target: foe.id });
    else if (city) p.order({ division: d.id, kind: "attack city", x: city.x, y: city.y });
  }
}
const SEED = { 1: 8, 2: 3, 4: 3 };                                                // in campaign 1 the tests need a battle for a city with a garrison
const waiting = new Map();
/** A fresh game that waits before the first battle of the campaign. */
function atBattle(n) {
  if (!waiting.has(n)) {
    const p = Play.start(readCampaign(n), rules(n), { human: ["Axis", "Allies"], seed: SEED[n], watched: true });
    while (!p.offers.length && !p.result) {
      if (p.asks) attack(p);
      p.advance();
    }
    assert.equal(p.offers.length, 2, `campaign ${n} has a battle both sides may lead`);
    waiting.set(n, { campaign: p.campaign, saved: JSON.stringify(p.save()) });
  }
  const { campaign, saved } = waiting.get(n);
  return Play.load(campaign, rules(n), JSON.parse(saved));
}
/** side of the lists: 0 the attackers, 1 the defenders; who leads: "both", "attacker", "defender". */
function field(n, led = "both", fight = true) {
  const p = atBattle(n);
  const m = p.memory, at = (a) => m[a] | m[a + 1] << 8, sideOfList = (k) => ["Axis", "Allies"][m[at(at(LISTS + 18 * k)) + 12] >> 7];
  const sides = led === "both" ? p.offers : [sideOfList(led === "attacker" ? 0 : 1)];
  p.lead(sides);
  if (fight) p.battle.fight();
  return { p, b: p.battle, r: p.battle.rules };
}
const divisions = (r) => [...r.fighting()];
const regiments = (r, d) => d ? [...r.chain(d)] : divisions(r).flatMap((t) => [...r.chain(t)]);
const listOf = (r, k) => Array.from({ length: 9 }, (_, i) => r.slot(k, i)).filter((d) => d);
const cells = Array.from({ length: 196 }, (_, i) => [i % 14, Math.floor(i / 14)]);
const onEdge = ([x, y]) => x === 0 || x === 13 || y === 0 || y === 13;
const free = (r, q) => cells.find(([x, y]) => !r.busy(x, y) && r.passable(x, y, q));
const zones = (r, ways) => [...new Set(ways.map(([x, y]) => r.zone(x, y)))];

test("deployment: a division from a neighbouring cell stands in the zone of that side, one in the cell of the battle in the centre", () => {
  const used = new Set();
  for (const n of [1, 2, 4]) {
    const { b, r } = field(n, "both", false);
    b.placeRest();
    const taken = new Set();
    for (const d of divisions(r)) {
      const from = r.direction(d), zone = from === 9 ? 9 : from + 1;
      used.add(zone === 9 ? "centre" : "side");
      for (const q of r.chain(d)) {
        const [x, y] = r.at(q);
        assert.equal(r.zone(x, y), zone, `campaign ${n}, regiment ${q.toString(16)} at ${x},${y}`);
        assert.ok(r.passable(x, y, q));
        assert.equal(r.m[GRID + x + 14 * y] & 3, r.side(q) + 1);
        assert.equal(r.order(q), STAND);
        taken.add(`${x},${y}`);
      }
    }
    assert.equal(taken.size, regiments(r).length, "one regiment in a cell");
  }
  assert.deepEqual([...used].sort(), ["centre", "side"]);
});

test("deployment: the attacker first; an attacking player puts his battalions down inside the zone only and sees nothing of the defender yet", () => {
  const { b, r } = field(1, "attacker", false);
  const own = listOf(r, 0), theirs = listOf(r, 1);
  const beside = (rules, list) => list.flatMap((d) => regiments(rules, d)).every((q) => rules.at(q)[0] === 0xff);
  assert.ok(beside(r, own) && beside(r, theirs));
  const defends = field(2, "defender", false).r;
  assert.ok(beside(defends, listOf(defends, 1)));
  assert.ok(listOf(defends, 0).flatMap((d) => regiments(defends, d)).every((q) => defends.at(q)[0] < 14));
  const q = regiments(r, own[0])[0], zone = r.direction(own[0]) + 1;
  const places = b.places(q);
  assert.ok(places.length && places.every((c) => r.zone(c.x, c.y) === zone));
  const [x, y] = cells.find(([i, j]) => r.zone(i, j) !== zone);
  assert.equal(b.place(q, x, y), "The battalion cannot stand there.");
  b.fight();
  assert.ok(!beside(r, own) && !beside(r, theirs));
});

test("a tick: the lists of divisions in turn, attackers first, the regiments of each in the order of its chain; only those on the field", () => {
  const { r } = field(1);
  assert.notEqual(r.sideOf(r.slot(0, 0)), r.sideOf(r.slot(1, 0)));
  const all = [...listOf(r, 0), ...listOf(r, 1)].flatMap((d) => regiments(r, d)), gone = all[1];
  r.m[r.rec(gone)] |= 0x80;
  const acted = [];
  r.actTactical = (q) => acted.push(q);
  assert.equal(r.tacticalTick(), true);
  assert.deepEqual(acted, all.filter((q) => q !== gone));
});

test("a battle lasts 10 rounds of 50 ticks, then nobody has won", () => {
  const { b, r } = field(1);
  r.beginBattle();
  let acted = 0, calls = 1;
  r.actTactical = () => acted++;
  const rounds = [], begin = r.beginRound.bind(r);
  r.beginRound = () => { rounds.push(calls); return begin(); };
  while (r.advance()) calls++;
  assert.equal(calls, 10 * 50);
  assert.deepEqual(rounds, Array.from({ length: 10 }, (_, i) => 50 * i + 1));
  assert.equal(acted, 500 * regiments(r).length);
  assert.equal(r.m[ROUND], 10);
  assert.equal(r.m[WINNER], 0xff);
  assert.equal(b.state(true).round, 10);
});

test("go() stops at the end of a round, where orders may be given; the computer has given its own by then", () => {
  const { b, r } = field(1, "attacker"), orders = r.orders.bind(r);
  let given = 0;
  r.orders = () => { given++; orders(); };
  r.actTactical = () => {};
  assert.equal(b.go(1000), true);
  assert.deepEqual([r.m[ROUND], r.ticks, given], [1, 0, 1]);
});

test("the computer gives its orders at the start of each round, to its own arrived divisions only", () => {
  const { r } = field(1, "attacker");
  r.beginBattle();
  const told = [], command = r.command.bind(r);
  r.command = (q) => { told.push(q); command(q); };
  const act = r.actTactical;
  r.actTactical = () => {};
  const own = listOf(r, 0).flatMap((d) => regiments(r, d)), record = (q) => [5, 6, 7].map((i) => r.m[r.rec(q) + i]);
  const before = own.map(record);
  for (let round = 0; round < 6; round++) {
    told.length = 0;
    const expected = [...listOf(r, 0), ...listOf(r, 1)].filter((d) => !r.byPlayer(d) && r.arrived(d)).flatMap((d) => regiments(r, d).filter((q) => r.alive(q)));
    r.advance();
    assert.deepEqual(told, expected, `round ${round}`);
    told.length = 0;
    for (let i = 1; i < 50; i++) r.advance();
    assert.deepEqual(told, [], "no orders in the middle of a round without a reason");
  }
  assert.ok(listOf(r, 1).every((d) => r.arrived(d)), "every division has arrived by the sixth round");
  assert.deepEqual(own.map(record), before, "the player's regiments are not touched");
  r.actTactical = act;

  const both = field(1).r;
  both.orders = () => assert.fail("nobody is led by the computer");
  assert.equal(both.beginRound(), true);
});

/** A battle in which both sides are led and everybody has arrived, with a regiment of the attackers and an enemy it sees. */
function ordering() {
  const { b, r } = field(1);
  r.m[ROUND] = 9;
  const [mate, own] = regiments(r, listOf(r, 0)[0]);                              // the second one is not shut in by its neighbours
  const foe = listOf(r, 1).flatMap((d) => regiments(r, d)).find((q) => { const [x, y] = r.at(q); return (r.m[LAND + x + 14 * y] & 0x3f) !== 1; });
  r.m[foe + 12] |= 2;
  const given = (q = own) => b.state(true).battalions.find((t) => t.id === q).order;
  return { b, r, own, mate, foe, given };
}

test("the five orders of a player", () => {
  const { b, r, own, foe, given } = ordering();
  const [x, y] = free(r, own), target = r.at(foe);
  for (const [kind, cell, code, aimed] of [["move", [x, y], 0, null], ["attack", target, ATTACK, foe], ["blitz", target, MARCH, foe], ["blitz", [x, y], MARCH, null], ["defend", r.at(own), STAND, null]]) {
    r.m[r.rec(own) + 8] = 33;
    assert.equal(b.order(own, kind, ...cell), null, kind);
    assert.equal(r.order(own), code);
    assert.equal(r.aimed(own), aimed ? 1 : 0);
    assert.deepEqual(given(), { kind, x: cell[0], y: cell[1], target: aimed });
    assert.equal(r.m[r.rec(own) + 8], 0, "the count of the regiment starts again");
  }
  const [way] = b.waysOut(own);
  assert.equal(b.order(own, "withdraw", way.x, way.y), null);
  assert.equal(r.order(own), LEAVE);
  assert.deepEqual(given(), { kind: "withdraw", ...way, target: null });
});

test("blitz at an own regiment in sight marches to its cell", () => {
  const { b, r, own, mate } = ordering();
  r.m[mate + 12] |= 2;
  assert.equal(b.order(own, "blitz", ...r.at(mate)), null);
  assert.deepEqual([r.order(own), r.aimed(own), r.goal(own)], [MARCH, 0, r.at(mate)]);
});

test("every refusal leaves the order and the count as they were", () => {
  const { b, r, own, mate, foe } = ordering();
  assert.equal(b.order(own, "defend"), null);
  r.m[r.rec(own) + 8] = 7;
  const record = () => Array.from(r.m.slice(r.rec(own), r.rec(own) + 10)), before = record();
  const refused = (kind, cell, text) => {
    assert.equal(b.order(own, kind, ...cell), text, `${kind} ${cell}`);
    assert.deepEqual(record(), before, kind);
  };
  const cannot = "The battalion cannot go there.", noTarget = "This is not an enemy.", nobody = "No enemy is seen there.";
  const empty = free(r, own);
  refused("move", r.at(mate), cannot);
  refused("move", r.at(foe), cannot);
  r.m[mate + 12] &= ~2;
  refused("attack", r.at(mate), noTarget);
  refused("blitz", r.at(mate), noTarget);
  refused("attack", empty, nobody);
  r.m[foe + 12] &= ~2;
  refused("attack", r.at(foe), nobody);
  const cost = 0x3dfe + 8 * r.land(...empty) + r.cat(own), old = r.m[cost];
  r.m[cost] = 0xff;
  refused("move", empty, cannot);
  refused("blitz", empty, cannot);
  r.m[cost] = old;
  refused("withdraw", [7, 7], "The battalion cannot leave there.");
  for (const [x, y] of cells.filter(onEdge)) r.m[GRID + x + 14 * y] |= 3;
  refused("withdraw", [0, 0], "There is no way out for this division.");
});

test("a bunker may be ordered attacked by the side that attacks the city only", () => {
  const { b, r, own, foe } = ordering();
  const bunker = b.state(true).bunkers.find((c) => !r.busy(c.x, c.y));
  assert.equal(b.order(own, "attack", bunker.x, bunker.y), null);
  assert.deepEqual([r.order(own), r.aimed(own), r.goal(own)], [ATTACK, 0, [bunker.x, bunker.y]]);
  assert.equal(b.order(foe, "attack", bunker.x, bunker.y), "No enemy is seen there.");
});

test("a division that came from a neighbouring cell leaves through its own side only", () => {
  const { b, r, own } = ordering();
  const from = r.direction(r.divisionOf(own)), ways = r.waysOut(own);
  assert.ok(from !== 9 && ways.length);
  assert.ok(ways.every(onEdge));
  assert.deepEqual(zones(r, ways), [from + 1]);
  const other = cells.find(([x, y]) => onEdge([x, y]) && r.zone(x, y) && r.zone(x, y) !== from + 1 && !r.busy(x, y) && r.passable(x, y, own));
  assert.equal(b.order(own, "withdraw", ...other), "The battalion cannot leave there.");
  assert.equal(r.leaveOrder(own), true);                                            // the computer chooses the same side
  assert.deepEqual(zones(r, [r.goal(own)]), [from + 1]);
});

test("a division in the cell of the battle leaves by one side, the one of its first order", () => {
  const { b, r } = ordering();
  const div = divisions(r).find((d) => d !== GARRISON && r.direction(d) === 9);
  const [first, second] = regiments(r, div);
  const open = zones(r, r.waysOut(first));
  assert.ok(open.length > 1, "several sides are open");
  const [x, y] = r.waysOut(first).at(-1), side = r.zone(x, y);
  assert.equal(b.order(first, "withdraw", x, y), null);
  assert.equal(r.m[EXIT], side - 1);
  assert.deepEqual(zones(r, r.waysOut(second)), [side]);
  assert.equal(b.order(first, "defend"), null);
  assert.equal(r.m[EXIT], 0xff);
  assert.ok(zones(r, r.waysOut(second)).length > 1);
});

test("a regiment that reaches the edge it was sent to leaves the field", () => {
  const { b, r, own } = ordering();
  const [way] = b.waysOut(own);
  assert.equal(b.order(own, "withdraw", way.x, way.y), null);
  const act = r.actTactical.bind(r);
  r.actTactical = (q) => { if (q === own) act(q); };
  r.m[ROUND] = 6;
  for (let i = 0; i < 200 && r.alive(own); i++) r.advance();
  assert.equal(r.alive(own), false);
  assert.ok(!b.state(true).battalions.some((t) => t.id === own));
});

test("a division arrives in the round its order on the map tells: 6 - v, v from the order", () => {
  const { r } = field(1);
  const d = listOf(r, 0)[0], first = () => {
    for (let round = 0; round < 10; round++) { r.m[ROUND] = round; if (r.arrived(d)) return round; }
    return null;
  };
  const table = (i) => 6 - Math.min(r.m[0x32f2 + i], 6);
  for (const [order, hours, round] of [[0xff, 0, 5], [0, 7, 4], [3, 1, 4], [0, 0, table(0)], [1, 0, table(1)], [2, 0, table(2)], [3, 0, table(3)], [1, 200, table(0)]]) {
    r.m[d + 0x0e] = order; r.m[d + 0x0f] = hours;
    assert.equal(first(), round, `order ${order}, hours ${hours}`);
  }
});

test("before it arrives a division takes no orders and does not fire", () => {
  const { b, r } = field(1);
  const d = listOf(r, 0)[0], [q] = regiments(r, d);
  r.m[d + 0x0e] = 0xff;
  r.m[ROUND] = 4;
  assert.equal(b.order(q, "defend"), "The division has not arrived yet.");
  assert.equal(b.state().battalions.find((t) => t.id === q).obeys, false);
  r.bestTarget = () => assert.fail("it must not look for a target");
  r.stay(q);
  r.m[ROUND] = 5;
  assert.equal(b.order(q, "defend"), null);
});

test("the walls of the city are shared by the bunkers, the rest goes to the first of them", () => {
  const { b, r } = field(1, "both", false);
  const city = r.cityAt(r.m[CELL_X], r.m[CELL_Y]);
  const towns = cells.filter(([x, y]) => r.m[LAND + x + 14 * y] === 1);
  assert.ok(city && towns.length > 1);
  assert.equal(b.state(true).bunkers.reduce((s, c) => s + c.strength, 0), r.m[city + 0x23]);
  const walls = 3 * towns.length + 2;
  r.m[city + 0x23] = walls;
  r.bunkers();
  assert.deepEqual(b.state(true).bunkers, towns.map(([x, y], i) => ({ x, y, strength: i < 2 ? 4 : 3 })));
});

test("a shot at a bunker that still stands hurts the city and not the regiment in it; an empty one protects nobody", () => {
  const { r, own, foe } = ordering();
  const bunker = r.m[FORTS] + 14 * r.m[FORTS + 1], [x, y] = [bunker % 14, Math.floor(bunker / 14)];
  if (!r.busy(x, y)) r.move(foe, x, y);
  const target = r.regimentAt(x, y), city = r.cityAt(r.m[CELL_X], r.m[CELL_Y]);
  const beside = cells.find(([i, j]) => r.distance([i, j], [x, y]) === 1 && !r.busy(i, j));
  const gun = r.side(target) === r.side(own) ? foe : own;
  r.move(gun, ...beside);
  r.m[r.type(gun) + 11] = 2;                                                        // no flashes are drawn for a gun
  r.put(gun + 3, 999); r.put(r.divisionOf(gun) + 6, 9000);
  r.m[FORTS + 2] = 50; r.m[city + 0x23] = 90;
  const men = r.w(target + 3), state = r.rng.state;
  r.shot(gun, target);
  const [, , n] = r.shots.at(-1);
  assert.ok(n > 0);
  assert.deepEqual([r.w(target + 3), r.m[FORTS + 2], r.m[city + 0x23], r.rng.state], [men, Math.max(50 - n, 0), Math.max(90 - n, 0), state]);
  r.m[FORTS + 2] = 0;
  const walls = r.m[city + 0x23];
  r.shot(gun, target);
  assert.notEqual(r.rng.state, state, "the shot at the regiment is drawn");
  assert.deepEqual([r.m[FORTS + 2], r.m[city + 0x23]], [0, walls]);
});

const sideOfList = (r, k) => r.sideOf(r.slot(k, 0));
function destroy(r, k) {
  for (const q of listOf(r, k).flatMap((d) => regiments(r, d))) r.wipeOut(q);
}

test("no defenders left and no reserve in the city: the attackers win and take it", () => {
  const { r } = field(1);
  const city = r.cityAt(r.m[CELL_X], r.m[CELL_Y]), owner = r.m[city + 0x43] >> 4 & 1, attacker = sideOfList(r, 0);
  assert.equal(r.over(), 0);
  destroy(r, 1);
  for (let i = 0; i < 6; i++) r.put(city + 0x26 + 5 * i, 0);
  assert.equal(r.over(), 1);
  assert.equal(r.advance(), false);
  assert.equal(r.m[WINNER], attacker);
  assert.equal(r.m[city + 0x43] >> 4 & 1, owner ^ 1);
});

test("no defenders left on the field but a reserve in the city: nobody wins and the city stays", () => {
  const { r } = field(1);
  const city = r.cityAt(r.m[CELL_X], r.m[CELL_Y]), owner = r.m[city + 0x43];
  assert.ok([0, 1, 2, 3, 4, 5].some((i) => r.w(city + 0x26 + 5 * i)), "the garrison did not send everybody out");
  destroy(r, 1);
  assert.equal(r.advance(), false);
  assert.equal(r.m[WINNER], 0xff);
  assert.equal(r.m[city + 0x43], owner);
});

test("no attackers left: the defenders win and keep the city", () => {
  const { r } = field(1);
  const city = r.cityAt(r.m[CELL_X], r.m[CELL_Y]), owner = r.m[city + 0x43], defender = sideOfList(r, 1);
  destroy(r, 0);
  assert.equal(r.over(), 2);
  assert.equal(r.advance(), false);
  assert.equal(r.m[WINNER], defender);
  assert.equal(r.m[city + 0x43], owner);
});

test("the battle ends in the tick in which a side is gone, the others do not act any more", () => {
  const { r } = field(1);
  let acted = 0;
  r.actTactical = () => { acted++; destroy(r, 1); };
  assert.equal(r.advance(), false);
  assert.equal(acted, 1);
  assert.equal(r.m[ROUND], 0);
});

/** A division with three regiments or more, its leader, and the others with strengths that make the second one the strongest. */
function headless(r, div) {
  const regs = regiments(r, div), leader = regs.find((q) => r.m[q + 12] & 1), rest = regs.filter((q) => q !== leader);
  assert.ok(leader && rest.length >= 2);
  rest.forEach((q, i) => {
    const men = i === 1 ? 90 : 50;
    r.put(q + 3, r.cat(q) === 0 ? 10 * men : men);                                  // infantry counts for a tenth
    r.m[q + 9] = 50;
  });
  return { leader, rest };
}
const leaders = (r, div) => regiments(r, div).filter((q) => r.m[q + 12] & 1);

test("the leading regiment falls: the computer takes the strongest, the others lose 2 to 4 of their morale", () => {
  const { r } = field(1, "attacker");
  const div = listOf(r, 1).find((d) => d !== GARRISON && regiments(r, d).length >= 3), { leader, rest } = headless(r, div);
  r.wipeOut(leader);
  assert.deepEqual(leaders(r, div), [rest[1]]);
  assert.ok(rest.every((q) => r.m[q + 9] >= 46 && r.m[q + 9] <= 48), rest.map((q) => r.m[q + 9]).join());
});

test("the leading regiment of a player falls: he names the next one", () => {
  const { r } = field(1, "attacker");
  const div = listOf(r, 0).find((d) => regiments(r, d).length >= 3), { leader, rest } = headless(r, div);
  r.chooseLeader = (d) => { assert.equal(d, div); return rest[0]; };
  r.wipeOut(leader);
  assert.deepEqual(leaders(r, div), [rest[0]]);
});

test("a battle saved in the middle of a round goes on the same", () => {
  const p = atBattle(1);
  p.lead(p.offers);
  p.battle.fight();
  assert.equal(p.battle.go(17), true);
  const b = p.battle, q = b.state(true).battalions.find((t) => t.obeys);
  if (q) b.order(q.id, "defend");
  const saved = JSON.parse(JSON.stringify(p.save()));
  assert.equal(saved.battle.field.ticks, 17);
  const copy = Play.load(p.campaign, rules(1), saved);
  const differ = () => [...p.memory.keys()].filter((i) => p.memory[i] !== copy.memory[i] && i !== 0xc756);      // 0xC756: written before every use
  assert.deepEqual(differ(), []);
  let on = true;
  while (on) {
    on = p.battle.go(23);
    assert.equal(copy.battle.go(23), on);
    assert.deepEqual(copy.battle.shots, p.battle.shots);
    assert.deepEqual([differ(), copy.battle.rules.ticks, copy.battle.rules.rng.state], [[], p.battle.rules.ticks, p.battle.rules.rng.state]);
  }
  assert.deepEqual(copy.leaveBattle(), p.leaveBattle());
  assert.deepEqual(copy.state(), p.state());
});

test("supply in a battle: a shot spends ammunition of the division, without ammunition nobody fires, losses take supplies along", () => {
  const { r, own, foe } = ordering(), div = r.divisionOf(own);
  r.m[r.type(own) + 11] = 2;                                                        // no flashes are drawn for a gun
  r.put(div + 6, 9000);
  const cost = Math.trunc(r.shellCost(foe, own) / 3);
  assert.ok(cost > 0);
  const theirs = r.divisionOf(foe), before = [6, 8, 10].map((f) => r.w(theirs + f)), men = r.w(foe + 3);
  let shots = 0;
  while (r.w(foe + 3) === men && r.w(foe + 3)) { r.shot(own, foe); shots++; assert.ok(shots < 40, "no shot hits"); }
  assert.equal(r.w(div + 6), 9000 - shots * cost);
  const after = [6, 8, 10].map((f) => r.w(theirs + f));
  assert.ok(after.every((v, i) => v <= before[i]) && after.some((v, i) => v < before[i]), `${before} -> ${after}`);
  // a battle in which the attackers have no ammunition: they do not fire
  const dry = field(1), silent = listOf(dry.r, 0);
  for (const d of silent) dry.r.put(d + 6, 0);
  const guns = new Set(silent.flatMap((d) => regiments(dry.r, d)));
  while (dry.b.phase === "fighting") dry.b.go();
  assert.ok(dry.r.shots.every(([q]) => !guns.has(q)));
});

test("a garrison that is driven out: the city loses a part of its supplies and the garrison", () => {
  const { r } = field(1), city = r.cityAt(r.m[CELL_X], r.m[CELL_Y]);
  for (const f of [0x17, 0x19, 0x1b]) r.put(city + f, 10000);
  r.rng.srand(5);
  const same = new (r.rng.constructor)(); same.srand(5);
  const part = same.random(41);                                                     // no regiment of the garrison has left its place: 0 .. 40 %
  for (const q of regiments(r, GARRISON)) r.m[r.rec(q)] &= 0x7f;
  r.off(GARRISON);
  assert.deepEqual([0x17, 0x19, 0x1b].map((f) => r.w(city + f)), Array(3).fill(10000 - part * 100));
  assert.ok([0, 1, 2, 3, 4, 5].every((i) => !r.w(city + 0x26 + 5 * i)));
});
