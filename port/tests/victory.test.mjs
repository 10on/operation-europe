import assert from "node:assert/strict";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { A, SIDES, SIZE } from "../src/engine/start.ts";
import { readCampaign, readRules } from "../tools/simulate.mjs";

const rules = readRules(), campaigns = [1, 2, 3, 4, 5, 6].map(readCampaign), start = (c, human = []) => Play.start(c, rules, { human });
const hold = (p, i, side) => { const a = A.cities + SIZE.city * i + 0x43; p.memory[a] = p.memory[a] & 0xef | (side === "Allies" ? 0x10 : 0); };
const other = (side) => side === "Axis" ? "Allies" : "Axis";

for (const c of campaigns) {
  const { places, time } = c.victory, last = c.lastDay.split("-").map(Number);
  /** Nothing is held by the side that wins by places. */
  const empty = () => { const p = start(c); c.cities.forEach((_, i) => hold(p, i, other(places.winner))); return p; };

  test(`${c.title}: nobody has won at the start`, () => assert.equal(start(c).result, null));

  test(`${c.title}: cities, every list and every list without one of its cities`, () => {
    const three = places.threeOf ?? [], sets = three.length ? three.flatMap((a, i) => three.slice(i + 1).flatMap((b, j) => three.slice(i + j + 2).map((d) => [a, b, d]))) : [[]];
    for (const list of places.anyOf) for (const more of sets) {
      const p = empty();
      [...list, ...more].forEach((i) => hold(p, i, places.winner));
      assert.deepEqual(p.result, { winner: places.winner, reason: "the cities are taken" });
    }
    for (const list of places.anyOf) for (const gone of list) {
      const p = empty();
      [...list, ...sets[0]].filter((i) => i !== gone).forEach((i) => hold(p, i, places.winner));
      assert.equal(p.result, null);
    }
    if (three.length) { const p = empty(); [...places.anyOf[0], ...three.slice(0, 2)].forEach((i) => hold(p, i, places.winner)); assert.equal(p.result, null); }
  });

  test(`${c.title}: the last day, not the day before`, () => {
    const p = start(c), on = ([y, m, d]) => p.memory.set([y - 1940, m, d], A.year);
    on(last);
    assert.deepEqual(p.result, { winner: time.winner, reason: "the last day has come" });
    if (last[2] > 1) { on([last[0], last[1], last[2] - 1]); assert.equal(p.result, null); }
  });
}

test("a side without armies loses", () => SIDES.forEach((side, s) => {
  const p = start(campaigns[0]);
  for (let a = 0; a < 4; a++) p.memory[A.armies + SIZE.army * (4 * s + a) + 16] &= 0xfb;
  assert.deepEqual(p.result, { winner: other(side), reason: "no army is left" });
}));

test("a player loses with the Army Commander, the computer does not", () => SIDES.forEach((side, s) => {
  for (const human of [[side], []]) {
    const p = start(campaigns[0], human);
    for (let i = 0; i < 20; i++) { const a = A.officers + SIZE.officer * (20 * s + i) + 0x1e; if ((p.memory[a] & 7) === 1) p.memory[a] |= 0x80; }
    assert.deepEqual(p.result, human.length ? { winner: other(side), reason: "the commander has fallen" } : null);
  }
}));

test("two conditions at once: the date beats the cities, the cities beat the armies, the armies beat the commander", () => {
  const c = campaigns[0], { places, time } = c.victory, p = start(c, ["Axis"]);      // France: cities - the Axis, the date - the Allies
  for (let i = 0; i < 20; i++) { const a = A.officers + SIZE.officer * i + 0x1e; if ((p.memory[a] & 7) === 1) p.memory[a] |= 0x80; }
  assert.equal(p.result.reason, "the commander has fallen");
  for (let a = 0; a < 8; a++) p.memory[A.armies + SIZE.army * a + 16] &= 0xfb;
  assert.deepEqual(p.result, { winner: "Axis", reason: "no army is left" });        // both sides without armies: the second one is looked at last
  places.anyOf[0].forEach((i) => hold(p, i, places.winner));
  assert.deepEqual(p.result, { winner: places.winner, reason: "the cities are taken" });
  const [y, m, d] = c.lastDay.split("-").map(Number);
  p.memory.set([y - 1940, m, d], A.year);
  assert.deepEqual(p.result, { winner: time.winner, reason: "the last day has come" });
});
