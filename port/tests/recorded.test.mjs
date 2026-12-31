// The running game, recorded in DOSBox-X (AI-DUP-102: computers on both sides, key events, changed values; SITU-149: scenes for a player), against the rules of the port. recorded.json is written by tools/record-tests.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { WEATHER } from "../src/engine/play.ts";
import { Tactics } from "../src/engine/rules/tactics.ts";
import { Turn } from "../src/engine/rules/turn.ts";
import { BATTLE, first, sum, TURN } from "../tools/record-tests.mjs";
import { readRules } from "../tools/simulate.mjs";

const { turns, battles } = JSON.parse(readFileSync(new URL("recorded.json", import.meta.url), "utf8")), cost = readRules().tables.moveCost;
const state = ({ campaign, patch }) => { const m = Uint8Array.from(first(campaign)); for (const [at, hex] of patch) m.set(Buffer.from(hex, "hex"), at); return m; };

/** How many checksums are equal before the first that is not. */
function turnsEqual(game, m = state(game)) {
  const turn = new Turn(m);
  turn.attacks = () => true;
  turn.costs = (kind) => Uint8Array.from(cost[WEATHER[kind]].flat());
  for (const [i, want] of game.sums.entries()) {
    for (let k = 0; k < game.step; k++) turn.turn();
    turn.save();
    if (sum(m, TURN) !== want) return i;
  }
  return game.sums.length;
}

function battleEqual(fight, m = state(fight)) {
  const t = new Tactics(m), sums = [];
  t.deploy().beginBattle();
  for (let on = true; on; on = t.advance()) if (t.ticks < 0 && !t.over()) { t.save(); sums.push(sum(t.m, BATTLE)); }
  return { sums, end: sum(t.m, BATTLE), shots: t.shots.length };
}

for (const g of turns) test(`strategy, ${g.name}: ${g.sums.length * g.step} turns as in the game`, () => assert.equal(turnsEqual(g), g.sums.length));
for (const f of battles) test(`battle, campaign ${f.campaign}, ${f.name}: ${f.sums.length} rounds, ${f.shots} shots as in the game`, () => assert.deepEqual(battleEqual(f), { sums: f.sums, end: f.end, shots: f.shots }));

test("control: a changed byte is noticed", () => {
  const g = turns.find((x) => x.name === "kursk-base"), m = state(g), f = battles.find((b) => b.shots > 10), n = state(f);
  let d = 0x14fc;
  while (!(m[d + 0x15] & 4 && (m[d] | m[d + 1]))) d += 22;
  m[(m[d] | m[d + 1] << 8) + 9] ^= 1;
  assert.notEqual(turnsEqual(g, m), g.sums.length);
  n[0xc6f5] ^= 1;
  assert.notEqual(battleEqual(f, n).end, f.end);
});
