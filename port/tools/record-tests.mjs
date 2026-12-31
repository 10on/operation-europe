// Short tests out of recordings of the running game (hub #145, #146): node tools/record-tests.mjs <turns folder> <battles folder> > tests/recorded.json
//   turns folder: <campaign name>-<case>.bin, 64 KB of DGROUP per turn (unpack.py of AI-DUP-102; the short ones of SITU-149, sums of every turn); battles folder: made by scripts/port_live_battles.py
// The file keeps no memory of the game: only where its first state differs from the start of the port's campaign, and checksums of the states that followed.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { Play } from "../src/engine/play.ts";
import { readCampaign, readRules } from "./simulate.mjs";

export const TURN = [[0x42, 0x2f6e], [0x2f70, 0x2f84], [0x2f88, 0x2f8e], [0xc6f4, 0xc6f8]];   // without the number of an open DOS file and what the screen has to redraw
export const BATTLE = [[0x29c, 0x2010], [0x20b6, 0x26f6], [0x2fa2, 0x2fd2], [0x3ca2, 0x3dae], [0x3dbe, 0x3ddc], [0xc6f4, 0xc6f8], [0xd0f8, 0xd530]];
export const sum = (m, areas) => crc32(Buffer.concat(areas.map(([a, b]) => m.subarray(a, b))));
export const first = (campaign) => Play.start(readCampaign(campaign), readRules(), { seed: 1 }).memory;
export const STEP = 20;                                                                // turns between two checksums

const patch = (campaign, real, areas) => {
  const m = first(campaign), out = [];
  for (const [a, b] of areas) for (let i = a; i < b; i++) if (m[i] !== real[i]) {
    const last = out.at(-1);
    if (last && i - last[0] - last[1].length < 4) for (let k = last[0] + last[1].length; k <= i; k++) last[1].push(real[k]); else out.push([i, [real[i]]]);
  }
  return out.map(([at, bytes]) => [at, Buffer.from(bytes).toString("hex")]);
};

if (process.argv[2]) {
  const [turns, battles] = process.argv.slice(2), NAMES = ["france", "gazala", "kursk", "normandy", "ardennes", "berlin"], SIZE = 0x10000;
  const games = readdirSync(turns).filter((f) => f.endsWith(".bin")).map((f) => {
    const file = readFileSync(join(turns, f)), at = (k) => file.subarray(k * SIZE, (k + 1) * SIZE), count = Math.min(file.length / SIZE - 1, 320), campaign = NAMES.indexOf(f.split("-")[0]) + 1, sums = [], step = count < STEP ? 1 : STEP;
    for (let k = step; k <= count; k += step) sums.push(sum(at(k), TURN));
    return { name: f.slice(0, -4), campaign, step, patch: patch(campaign, at(0), [[0x42, 0x2f96], [0xc6f4, 0xc6f8]]), sums };
  });
  const fights = JSON.parse(readFileSync(join(battles, "cases.json"), "utf8")).map(({ n, campaign, name, rounds, shots }) => {
    const read = (what) => readFileSync(join(battles, `${n}-${what}.bin`));
    return { name, campaign, shots: shots.length, patch: patch(campaign, read("deploy"), [[0x42, 0x3ddc], [0xc6f4, 0xc6f8], [0xcf00, 0xd530], [0xe600, 0xe970]]), sums: [...Array(rounds).keys()].map((k) => sum(read(`orders${k}`), BATTLE)), end: sum(read("exit"), BATTLE) };
  });
  console.log(`{"turns":[\n${games.map((g) => JSON.stringify(g)).join(",\n")}\n],"battles":[\n${fights.map((g) => JSON.stringify(g)).join(",\n")}\n]}`);
}
