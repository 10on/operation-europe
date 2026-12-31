// Replays the cases of operation-europe-research/scripts/staff_cases.py (the menus of the game run in Unicorn) on rules/staff.ts: every list and
// refusal must be the same, and after the case every byte of the save slot, the working memory and the generator that the game changed.
//   node tools/check-staff.mjs DIR
import { createReadStream, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { Staff } from "../src/engine/rules/staff.ts";
import { Turn } from "../src/engine/rules/turn.ts";

export const REGIONS = [[0x42, 0x2F90], [0xC6F4, 0xC6F8]];

/** What a step answers, in the form of the case. */
function answer(staff, method, args, expected) {
  if (method === "cap") {                                       // [type, in the garrison, what is left]: the most the window of the game takes
    const [kind, garrison, left] = args;
    return Math.min(left, staff.orgLimit(kind, garrison));
  }
  const got = staff[method](...structuredClone(args));
  if (typeof got === "string") return got;
  if (method === "regimentChoices") return got.divisions;
  if (method === "orgTargets") return { nCities: got.cities.length, partners: got.partners };
  if (method === "orgPlan") {
    if (Object.keys(expected).length === 1) return { short: got.short };
    return { short: got.short, slots: got.slots, pool: got.pool.map((k) => [k.kind, k.count, k.broken, k.morale, k.experience, k.fatigue]), rest: got.rest };
  }
  return got;
}

/** Runs a case on `memory` (64 KB, without the changes of the case); returns the differences as text. */
export function replay(memory, c) {
  for (const [a, v] of c.set) memory[a] = v;
  const want = Uint8Array.from(memory);
  for (const [a, v] of c.changed) want[a] = v;
  const staff = new Staff(new Turn(memory)), bad = [];
  for (const [i, [method, args, expected]] of c.steps.entries()) {
    const before = typeof expected === "string" && Uint8Array.from(memory);
    let got;
    try { got = answer(staff, method, args, expected); }
    catch (e) { return [`step ${i} ${method}: ${e.stack}`]; }
    if (!isDeepStrictEqual(got ?? null, expected)) return [`step ${i} ${method}(${JSON.stringify(args)}): ${JSON.stringify(got)} instead of ${JSON.stringify(expected)}`];
    // a refused command changes nothing (the menus of regiments and of reorganization wipe unused records when they open)
    if (before && !/Choices|Regiment|org|reorg/.test(method) && REGIONS.some(([lo, hi]) => memory.slice(lo, hi).some((v, k) => v !== before[lo + k]))) bad.push(`step ${i} ${method}: refused but changed`);
  }
  for (const [lo, hi] of REGIONS) {
    for (let a = lo; a < hi; a++) if (memory[a] !== want[a]) bad.push(`${a.toString(16)}: ${memory[a]} instead of ${want[a]}`);
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir] = process.argv.slice(2);
  if (!dir) throw new Error("usage: node tools/check-staff.mjs DIR");
  const bases = new Map(), count = {};
  let failed = 0;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort()) {
    for await (const line of createInterface({ input: createReadStream(join(dir, file)) })) {
      const c = JSON.parse(line), tally = count[c.command] ??= { cases: 0, commands: 0, refusals: 0, bytes: 0 };
      if (!bases.has(c.base)) bases.set(c.base, readFileSync(join(dir, `${c.base}.bin`)));
      const bad = replay(Uint8Array.from(bases.get(c.base)), c);
      tally.cases++;
      tally.bytes += c.changed.length;
      for (const [method, , expected] of c.steps) {
        if (typeof expected === "string") tally.refusals++;
        else if (/^(setReserve|transfer|appoint|rest|toggleAutonomy|cancelRequest|request\w+|reorganize|moveSupplies)$/.test(method)) tally.commands++;
      }
      if (bad.length && failed++ < 8) console.log(c.command, c.seed, bad.slice(0, 6));
    }
  }
  console.log(JSON.stringify(count));
  console.log(failed ? `FAILED ${failed}` : "all equal");
  process.exit(failed ? 1 : 0);
}
