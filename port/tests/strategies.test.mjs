import assert from "node:assert/strict";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { readCampaign, readRules } from "../tools/simulate.mjs";
import { collection, defects, names, play, replay } from "../tools/strategies.mjs";

test("impossible states are found", () => {
  const c = readCampaign(1), fresh = () => Play.start(c, readRules(), { seed: 1 }).state(), on = (s) => s.divisions.filter((d) => d.x !== undefined);
  assert.deepEqual(defects(c, fresh()), []);
  for (const [spoil, what] of [
    [(s) => { on(s)[0].x = 77; }, /off the map/], [(s) => { const [a, b] = on(s); b.x = a.x; b.y = a.y; }, /are both at/], [(s) => { on(s)[0].battalions = []; }, /is empty/],
    [(s) => { on(s)[0].battalions[0].number = -1; }, /"number":-1/], [(s) => { on(s)[0].battalions[0].morale = 100; }, /"morale":100/], [(s) => { on(s)[0].stock.food = -5; }, /food -5/], [(s) => { s.cities[0].stock.fuel = 70000; }, /fuel 70000/],
  ]) { const s = fresh(); spoil(s); assert.match(defects(c, s).join("\n"), what); }
});

test("a strategy plays the same game twice, and its orders alone repeat it", () => {
  const a = play(1, "Axis", "average", 2), b = play(1, "Axis", "average", 2);
  assert.deepEqual(a, b);
  assert.equal(a.outcome.winner, "Axis");
});

test("the collection: names, files and a short recorded game", () => {
  const all = collection(), short = all.reduce((x, e) => e.hours < x.hours ? e : x);
  assert.ok(all.every((e) => e.name === `${e.campaign}-${e.side}-${e.class}`.toLowerCase() && [...names, "outstanding"].includes(e.class)));
  assert.deepEqual(replay(short.name), short.result);
});
