import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isNight, losses, lossesTactical } from "../src/engine/rules/combat.ts";
import { GameRng } from "../src/engine/rules/rng.ts";

// The expected losses were produced by the game's own code, see "source" in the file.
const data = JSON.parse(readFileSync(new URL("./combat.json", import.meta.url), "utf8"));
const FACTORS = ["terrain", "weather", "commander", "skill", "supply", "vehicle"];

function shot(c) {
  const g = new GameRng(c.seed), t = structuredClone(c.target), a = structuredClone(c.attacker);
  const lost = c.kind === "auto" ? losses(t, a, g, c.weather, c.terrain, c.hour, c.difficulty)
    : lossesTactical(t, a, g, c.weather, c.terrain, c.hour, c.difficulty, c.distance);
  return { losses: lost, state: g.state };
}
/** Paths of the inputs in which two cases differ. */
function differences(a, b, path = []) {
  if (typeof a !== "object") return a === b ? [] : [path.join(".")];
  return Object.keys(a).flatMap((k) => differences(a[k], b[k], [...path, k]));
}
const input = ({ pair, factor, variant, losses: _l, state: _s, ...rest }) => rest;
const ALLOWED = {
  terrain: /^(terrain|cellCode)$/, weather: /^weather$/, commander: /^(attacker|target)\.officer\.(leader|bravery|exp)$/,
  skill: /^(attacker|target)\.officer\.(inf|arty|tanks)$/, supply: /^supply\./, vehicle: /^(attacker|target)\.cat$/, edge: /^seed$/,
};

test("the reference has 40 cases or more and two pairs of every factor in both battles", () => {
  assert.match(data.source, /Unicorn/);
  assert.ok(data.cases.length >= 40);
  for (const kind of ["auto", "tactical"]) for (const f of FACTORS)
    assert.equal(data.cases.filter((c) => c.kind === kind && c.factor === f).length, 4, `${kind} ${f}`);
  assert.ok(data.cases.every((c) => !isNight(c.hour)));
  assert.equal(data.cases.filter((c) => c.factor === "edge").length, 12, "three rolls at the edge of the hit chance in each battle");
});

for (const c of data.cases) test(`${c.pair} ${c.variant}: ${c.losses} lost`, () => {
  assert.deepEqual(shot(c), { losses: c.losses, state: c.state });
});

for (let i = 0; i < data.cases.length; i += 2) {
  const a = data.cases[i], b = data.cases[i + 1];
  test(`${a.pair}: the pair differs only in the ${a.factor}`, () => {
    assert.equal(a.pair, b.pair);
    const changed = differences(input(a), input(b));
    assert.ok(changed.length && changed.every((p) => ALLOWED[a.factor].test(p)), changed.join());
    // the stocks of a division are no term of a shot: the game gives the same losses with any of them
    if (a.factor === "supply") assert.equal(shot(a).losses, shot(b).losses);
    else assert.notEqual(shot(a).losses, shot(b).losses);
  });
}
