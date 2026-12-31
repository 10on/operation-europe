// The start of a campaign as a file of 64 KB, for comparisons with the code of the game: node tools/dump-start.mjs <campaign> <seed> <file> [difficulty] [human sides]
import { readFileSync, writeFileSync } from "node:fs";
import { prepare, scenarioMemory } from "../src/engine/start.ts";
const [n, seed, file, difficulty = "2", human = ""] = process.argv.slice(2);
let state = Number(seed);
const random = (k) => { state = (Math.imul(state, 0x41c64e6d) + 0x3039) >>> 0; return k ? (state >>> 16 & 0x7fff) % k : 0; };
const m = prepare(scenarioMemory(JSON.parse(readFileSync(new URL(`../data/campaign-${n}.json`, import.meta.url), "utf8"))), { random }, { human: human.split(",").filter(Boolean), difficulty: Number(difficulty) });
new DataView(m.buffer).setUint32(0xc6f4, state, true);
writeFileSync(file, m);
