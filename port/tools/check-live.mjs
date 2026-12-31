// Turns of the running DOS game against the port: node tools/check-live.mjs <folder> [control]    (scripts/port_live_turns.py makes the folder, hub #130)
// From the first snapshot the port plays on its own; after every turn the whole state of the campaign and the random number must be the same.
// control: one byte of the first snapshot is changed (the morale of the first battalion on the map), the check has to notice it.
import { readFileSync } from "node:fs";
import { Turn } from "../src/engine/rules/turn.ts";
import { WEATHER } from "../src/engine/play.ts";
import { ORDERS, Play } from "../src/engine/play.ts";
import { difference, readCampaign, readRules, simulate } from "./simulate.mjs";

const [folder, control] = process.argv.slice(2), rules = readRules(), SIZE = 0x10000;
const FILE = [0x2f6e, 0x2f6f];                                                       // number of an open DOS file: not a state of the game
const parts = [[0x42, 0x2f8e], [0xc6f4, 0xc6f8]];
const kinds = { battalion: [0x7fc, 13, 256], division: [0x14fc, 22, 64], city: [0x1a7c, 68, 21], officer: [0x29c, 31, 40], army: [0x774, 17, 8], side: [0x21a, 65, 2], map: [0x20b6, 40, 40] };
const name = (a) => { for (const [k, [at, size, n]] of Object.entries(kinds)) if (a >= at && a < at + size * n) return `${k} ${(a - at) / size | 0} +${(a - at) % size}`; return `0x${a.toString(16)}`; };
let bad = 0;
for (const [game, answer] of [["france", true], ["normandy", true], ["normandy-refused", false]]) {
  const file = readFileSync(`${folder}/${game}.bin`), count = file.length / SIZE, at = (k) => file.subarray(k * SIZE, (k + 1) * SIZE);
  const m = Uint8Array.from(at(0)), turn = new Turn(m);
  turn.attacks = () => answer;
  turn.costs = (kind) => Uint8Array.from(rules.tables.moveCost[WEATHER[kind]].flat());
  m[0x2fac] = m[0x2fa0] = 0;
  if (control) m[0x7fc + 9] ^= 1;
  let equal = 0, battles = 0, wrong = [];
  for (let k = 1; k < count; k++) {
    let error = "";
    try { if (turn.turn().battle) battles++; turn.save(); } catch (e) { error = String(e); }
    const real = at(k);
    wrong = parts.flatMap(([from, to]) => { const l = []; for (let a = from; a < to; a++) if (m[a] !== real[a] && !FILE.includes(a)) l.push(`${name(a)}: ${m[a]} not ${real[a]}`); return l; });
    if (error) wrong.unshift(error);
    if (wrong.length) break;
    equal++;
  }
  if (equal < count - 1) bad++;
  const last = at(count - 1);
  console.log(`${game}: ${equal} of ${count - 1} turns equal, ${battles} battles, until day ${last[0x46]} ${last[0x47]}:00${wrong.length ? `; turn ${equal}: ${wrong.length} different: ${wrong.slice(0, 6).join(", ")}` : ""}`);
}

// The same games through the simulation tool: the first snapshot as a saved game, the states after every hour. It always answers "attack" itself.
for (const [game, campaign] of [["france", 1], ["normandy", 4]]) {
  const file = readFileSync(`${folder}/${game}.bin`), at = (k) => Uint8Array.from(file.subarray(k * SIZE, (k + 1) * SIZE)), c = readCampaign(campaign);
  const real = (k) => new Play(c, rules, at(k)), first = real(0), hours = Math.floor((file.length / SIZE - 1) / 64), wrong = [];
  // the orders given by the port are the bytes the game had in its memory
  for (const o of JSON.parse(readFileSync(new URL("../../operation-europe-research/artifacts/experiments/LIVE-130-20261230/orders.json", import.meta.url), "utf8"))[game]) {
    const d = 0x14fc + 22 * o.division, p = real(0), [x, y] = o.cell ?? [], want = first.memory.slice(d + 2, d + 22);
    p.memory.fill(0, d + 12, d + 14); p.memory.set([255, 0], d + 14);   // no current order; the postponed one is already empty (255)
    p.give(o.division, { kind: ORDERS[o.kind], x, y, target: o.goal_division }); p.turnRules.save();
    const got = p.memory.slice(d + 2, d + 22);
    if (got.some((v, i) => v !== want[i])) wrong.push(`order ${ORDERS[o.kind]} of ${o.division}: ${Buffer.from(got).toString("hex")} not ${Buffer.from(want).toString("hex")}`);
  }
  if (control) first.memory[0x7fc + 9] ^= 1;
  let battles = 0;
  simulate({ campaign, start: first.save(), hours }, (state, news, _, hour) => {
    battles += news.filter((n) => n.kind === "battle").length;
    wrong.push(...difference(state, real(64 * hour).state()).map(([path, a, b]) => `hour ${hour} ${path}: ${a} not ${b}`));
  });
  if (wrong.length) bad++;
  console.log(`${game}, simulate.mjs: ${hours} hours, ${battles} battles, ${wrong.length} differences${wrong.length ? `: ${wrong.slice(0, 5).join("; ")}` : ""}`);
}
process.exitCode = bad ? 1 : 0;
