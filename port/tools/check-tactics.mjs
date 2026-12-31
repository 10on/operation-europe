// Replays the cases of operation-europe-research/scripts/port_tactics_cases.py on rules/tactics.ts: the whole 64 KB image, the generator and
// the shots must equal those of the Python model.
//   node tools/check-tactics.mjs DIR               all cases-*.jsonl.gz
//   node tools/check-tactics.mjs DIR --resume N    N battles again, step by step, going on from a copy of the image in the middle
import { createReadStream, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { createGunzip, inflateSync } from "node:zlib";
import { Tactics } from "../src/engine/rules/tactics.ts";

const { values: opt, positionals: [dir] } = parseArgs({ allowPositionals: true, options: { resume: { type: "string" } } });
if (!dir) throw new Error("usage: node tools/check-tactics.mjs DIR [--resume N]");

function patch(image, text) {
  const d = Buffer.from(text, "base64");
  for (let i = 0; i < d.length; i += 4 + d.readUInt16LE(i + 2)) image.set(d.subarray(i + 4, i + 4 + d.readUInt16LE(i + 2)), d.readUInt16LE(i));
  return image;
}

async function* cases(what) {
  for (const file of readdirSync(dir).filter((f) => f.startsWith(`cases-${what}`) && f.endsWith(".jsonl.gz")).sort()) {
    const bases = [];
    for await (const line of createInterface({ input: createReadStream(join(dir, file)).pipe(createGunzip()), crlfDelay: Infinity })) {
      const c = JSON.parse(line);
      if (c.base) bases.push(new Uint8Array(inflateSync(Buffer.from(c.base, "base64"))));
      else yield { ...c, before: patch(Uint8Array.from(bases[c.k]), c.d) };
    }
  }
}

function difference(b, c, shots) {
  const want = patch(Uint8Array.from(c.before), c.o);
  const a = b.m.findIndex((v, i) => v !== want[i]);
  if (a >= 0) return `0x${a.toString(16)}: expected ${want[a]}, got ${b.m[a]}`;
  if (b.rng.state !== c.rng) return `generator: expected ${c.rng}, got ${b.rng.state}`;
  if (!isDeepStrictEqual(shots, c.shots)) return `shots: ${c.shots.length} expected, ${shots.length} got, or they differ`;
  return null;
}

function run(c) {
  const b = new Tactics(Uint8Array.from(c.before));
  try {
    b.deploy();
    if (c.what === "orders") b.orders();
    if (c.what === "battle") b.fight();
    b.save();
  } catch (e) {
    return c.hang && /the game/.test(e.message) ? null : `threw ${e.message}`;
  }
  return c.hang ? "the model hangs here, the port does not" : difference(b, c, b.shots);
}

/** Steps of a battle; after `stop` of them (0: before the first) a new object goes on from a copy of the memory and `ticks`. */
function resumed(c, stop) {
  let b = new Tactics(Uint8Array.from(c.before)), steps = 0;
  b.deploy().beginBattle();
  let shots = [];
  for (let on = true; on; steps++) {
    if (steps === stop) {
      shots = b.shots;
      const copy = new Tactics(Uint8Array.from(b.m));
      copy.ticks = b.ticks;
      b = copy;
    }
    on = b.advance();
  }
  return { difference: difference(b, c, stop < steps ? [...shots, ...b.shots] : b.shots), steps };
}

let failed = 0;
if (opt.resume) {
  let battles = 0, breaks = 0, equal = 0, middle = 0;
  for await (const c of cases("battle")) {
    if (battles === Number(opt.resume)) break;
    if (c.hang) continue;
    battles++;
    const { steps } = resumed(c, Infinity);
    for (const stop of [1, (c.seed * 37 + 11) % steps, steps >> 1, Math.min(50, steps - 1)]) {
      const r = resumed(c, stop);
      breaks++;
      if (stop % 50) middle++;
      if (r.difference) console.log(`battle ${c.seed}, stopped after ${stop} of ${steps} ticks: ${r.difference}`);
      else equal++;
    }
  }
  console.log(`resume: ${battles} battles, ${breaks} breaks (${middle} inside a round), ${equal} equal`);
  failed = breaks - equal;
} else {
  const count = {};
  for await (const c of cases("")) {
    const row = count[c.what] ??= { cases: 0, equal: 0, hang: 0 };
    row.cases++;
    if (c.hang) row.hang++;
    const bad = run(c);
    if (bad) { failed++; if (failed < 6) console.log(`${c.what} ${c.seed}: ${bad}`); } else row.equal++;
  }
  console.log(JSON.stringify(count));
}
process.exitCode = failed ? 1 : 0;
