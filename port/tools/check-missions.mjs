// The player's orders of the air force and the special forces (rules/missions.ts) against the code of the game in Unicorn
// (operation-europe-research/scripts/missions_cases.py, which needs the local memory dumps).
//   node tools/check-missions.mjs --bases DIR   writes the memory of the campaigns, on which the cases are built
//   node tools/check-missions.mjs DIR           replays DIR/missions-*.jsonl.gz
import { createReadStream, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createGunzip } from "node:zlib";
import { Play } from "../src/engine/play.ts";
import { Missions } from "../src/engine/rules/missions.ts";
import { Turn } from "../src/engine/rules/turn.ts";
import { readCampaign, readRules } from "./simulate.mjs";

/** Working bytes of the game's menus and lists, which the port has no use for; 0xF800 and above is the stack. */
export const SCRATCH = [[0x3ec8, 0x3eec], [0x58b8, 0x591a], [0xccb8, 0xccbe], [0xccc0, 0xccc8], [0xcfc6, 0xd006], [0xe2f4, 0xe2f5], [0xe846, 0xe946], [0xf800, 0x10000]];

export const base = (campaign, hours = 0, rules = readRules()) => {
  const play = Play.start(readCampaign(campaign), rules, { seed: 1, difficulty: 2 });
  for (let i = 0; i < 64 * hours; i++) play.step();
  return play.memory;
};

const KINDS = ["recon", "cut", "sabotage", "raid", "assassinate"];
const fail = (text) => { throw new Error(text); };

/** Gives Missions the answers that the player gave in the game. log: [question, answer...] in the order of the game. */
function drive(x, c) {
  const r = x.r, log = [...c.log];
  const next = (question) => {
    const e = log.shift();
    if (!e) return null;
    return e[0] === question ? e.slice(1) : fail(`the game asked ${e[0]}, the port ${question}`);
  };
  const yes = () => !!next("yes")?.[0];
  const cell = () => { const e = next("cell"); return e && e.length ? e : null; };
  const refused = (result) => result.refusal;
  const input = (most) => {
    const e = next("input") ?? fail("the game asked for no number");
    if (most !== null && e[1] !== most) fail(`the limit is ${e[1]}, not ${most}`);
    return e[0];
  };

  if (c.cmd === "strike") {
    if (x.strike().order) { if (!yes()) return "kept"; x.cancelStrike(); }
    if (!x.strike().bombers) return refused(x.planStrike(0, 0, 0));
    const at = cell();
    if (!at) return "left";
    const scale = next("menu")[0];
    if (scale === -1 || !yes()) return "left";
    const plan = x.planStrike(at[0], at[1], scale - 1);
    if (plan.refusal) return plan.refusal;
    if (!yes()) return "declined";
    plan.confirm();
    return "ordered";
  }

  if (c.cmd === "drop") {
    if (x.drop().order) {
      const probe = x.muster().refusal;                                              // "ordered", or no paratroopers at all
      if (probe !== "ordered") return probe;
      if (!yes()) return "kept";
      if (x.cancelDrop()) fail("cannot cancel");
    }
    const muster = x.muster();
    if (muster.refusal) return muster.refusal;
    const pick = next("slot")?.[0];
    if (pick === undefined || pick === null) { x.disband(); return "left"; }
    const unit = muster.divisions.find((d) => d.division === pick) ?? fail(`division ${pick} is not offered`);
    const men = Array.from({ length: unit.most }, () => 0);
    while (log[0]?.[0] === "troops") {
      const [, i, value, most] = log.shift();
      const others = men.reduce((s, v) => s + v, 0) - men[i];
      const limit = Math.min(x.transports() * 30 - others & 0xffff, muster.men, 999);
      if (limit !== most) fail(`battalion ${i}: the limit is ${most}, not ${limit}`);
      if (value >= 0) men[i] = value;
    }
    const filled = men.map((v, i) => v ? i : -1).filter((i) => i >= 0);
    const post = filled.length ? next("post")[0] : null;                             // the list of the troops has no way to call the drop off
    const bad = x.compose(unit.division, men, post === null ? -1 : filled[post]);
    if (bad) return bad === "no-troops" ? "left" : bad;
    for (;;) {
      const at = cell();
      if (!at) return "left";
      if (x.landing(...at)) continue;
      const hours = input(null);
      if (hours === -1 || !yes()) return "left";
      const plan = x.planDrop(at[0], at[1], hours);
      if (plan.refusal) return plan.refusal;
      if (!yes()) return "declined";
      plan.confirm();
      return "ordered";
    }
  }

  if (c.cmd === "airlift") {
    if (x.airlift().order) { if (!yes()) return "kept"; x.cancelAirlift(); }
    if (!x.transports()) return refused(x.planAirlift(0, 0, 0, 0, 0, 1));
    const cargo = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      cargo[i] = input(x.cargoLimits(...cargo).most[i]);
      if (cargo[i] === -1) return "left";
    }
    if (!(cargo[0] + cargo[1] + cargo[2] & 0xffff)) return refused(x.planAirlift(...cargo, 0, 0, 1));
    for (;;) {
      const at = cell();
      if (!at) return "left";
      if (x.landing(...at)) continue;
      const hours = input(null);
      if (hours === -1 || !yes()) return "left";
      const plan = x.planAirlift(...cargo, at[0], at[1], hours);
      if (plan.refusal) return plan.refusal;
      if (!yes()) return "declined";
      plan.confirm();
      return "ordered";
    }
  }

  // SpFc, 34d5:0b26
  let cancelled = false;
  for (;;) {
    if (x.mission()) {
      if (!yes()) return "kept";
      x.cancelMission();
      cancelled = true;
    }
    const item = next("menu")?.[0] ?? -1;
    if (item === -1) return cancelled ? "cancelled" : "left";
    const kind = KINDS[item - 1];
    search: for (;;) {
      const at = cell();
      if (!at) break;
      for (const target of x.targetsAt(kind, ...at)) {
        if (!yes()) continue;
        const plan = x.planMission(kind, target.at);
        if (plan.refusal) return plan.refusal;
        if (!yes()) continue search;
        plan.confirm();
        return `ordered ${kind}`;
      }
    }
  }
}

/** null, or what differs from the game. image: the memory before the case, changed in place. */
export function replay(c, image, outcomes = null) {
  const before = Uint8Array.from(image), want = Uint8Array.from(image);
  for (const [a, hex] of c.out) want.set(Buffer.from(hex, "hex"), a);
  const turn = new Turn(image);
  try {
    const outcome = drive(new Missions(turn), c);
    outcomes?.set(`${c.cmd}: ${outcome}`, (outcomes.get(`${c.cmd}: ${outcome}`) ?? 0) + 1);
  } catch (e) {
    return `threw ${e.message}`;
  }
  for (const [from, to] of SCRATCH) for (const m of [image, want]) m.set(before.subarray(from, to), from);
  const a = image.findIndex((v, i) => v !== want[i]);
  if (a >= 0) return `0x${a.toString(16)}: the game has ${want[a]}, the port ${image[a]} (before ${before[a]})`;
  if (turn.rng.state !== c.rng) return `generator: the game has ${c.rng}, the port ${turn.rng.state}`;
  return null;
}

/** The memory of a case: the base of its campaign with its differences. */
export function imageOf(c, memory) {
  const image = Uint8Array.from(memory);
  for (const [a, hex] of c.d) image.set(Buffer.from(hex, "hex"), a);
  return image;
}

async function main() {
  const [first, second] = process.argv.slice(2);
  if (first === "--bases") {
    mkdirSync(second, { recursive: true });
    for (let c = 1; c <= 6; c++) for (const hours of [0, 48]) writeFileSync(join(second, `base-${c}-${hours}.bin`), base(c, hours));
    return;
  }
  if (!first) fail("usage: node tools/check-missions.mjs [--bases] DIR");
  const bases = new Map(), outcomes = new Map(), total = new Map(), rules = readRules();
  let different = 0;
  for (const file of readdirSync(first).filter((f) => /^missions-.*\.jsonl\.gz$/.test(f)).sort()) {
    let n = 0;
    for await (const line of createInterface({ input: createReadStream(join(first, file)).pipe(createGunzip()), crlfDelay: Infinity })) {
      const c = JSON.parse(line), key = `${c.c}-${c.h}`;
      n++;
      if (!bases.has(key)) bases.set(key, base(c.c, c.h, rules));
      const image = imageOf(c, bases.get(key));
      image.set([10, 11, 5, 6, 1, 5], 0xa0de);                                       // planes of a strike: not in data/rules.json
      const difference = replay(c, image, outcomes);
      total.set(c.cmd, (total.get(c.cmd) ?? 0) + 1);
      if (difference && different++ < 12) console.log(`${file}:${n} ${c.cmd} ${difference} ${JSON.stringify(c.log).slice(0, 300)}`);
    }
  }
  for (const [name, count] of [...outcomes].sort()) console.log(`${name.padEnd(36)} ${count}`);
  console.log(`cases ${JSON.stringify(Object.fromEntries(total))}, different: ${different}`);
  process.exitCode = different || !total.size ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
