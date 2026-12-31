import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GameRng } from "../src/engine/rules/rng.ts";

// The reference sequences were produced by the game's own code, see "source" in the file.
const data = JSON.parse(readFileSync(new URL("./rng.json", import.meta.url), "utf8"));
const seeded = (seed) => { const g = new GameRng(0xdeadbeef); g.srand(seed); return g; };
const twenty = (draw) => Array.from({ length: 20 }, draw);

test("the reference covers enough seeds and limits", () => {
  assert.match(data.source, /Unicorn/);
  assert.ok(new Set(data.rand.map((c) => c.seed)).size >= 5);
  assert.ok(new Set(data.random.map((c) => c.seed)).size >= 5 && new Set(data.random.map((c) => c.n)).size >= 5);
  assert.ok([...data.rand, ...data.random].every((c) => c.values.length === 20));
});

for (const c of data.rand) test(`srand(${c.seed}) then 20 numbers of rand()`, () => {
  const g = seeded(c.seed);
  assert.equal(g.state, c.seeded);
  assert.deepEqual(twenty(() => g.rand()), c.values);
  assert.equal(g.state, c.state);
});

for (const c of data.random) test(`srand(${c.seed}) then 20 numbers of random(${c.n})`, () => {
  const g = seeded(c.seed);
  assert.deepEqual(twenty(() => g.random(c.n)), c.values);
  assert.equal(g.state, c.state);
});
