// The start of the rules against the files of the game: node tools/check-start.mjs (needs the private working copy and saves, see hub #125).
import { existsSync, readFileSync } from "node:fs";
import { A, prepare, scenarioMemory, SIZE } from "../src/engine/start.ts";

const research = new URL("../../operation-europe-research/", import.meta.url);
const file = readFileSync(new URL("private/game-dos-working/scedata", research));
let bad = 0;
for (let n = 1; n <= 6; n++) {
  const m = scenarioMemory(JSON.parse(readFileSync(new URL(`../data/campaign-${n}.json`, import.meta.url), "utf8")));
  const real = new Uint8Array(0x10000);
  real.set(file.subarray(9600 + 8143 * n, 9600 + 8143 * (n + 1)), 0x42);
  // the file keeps numbers of battalions, the running game addresses
  for (let i = 0; i < 64 + 256; i++) {
    const p = i < 64 ? A.divisions + SIZE.division * i : A.battalions + SIZE.battalion * (i - 64), v = real[p] | real[p + 1] << 8;
    const q = v === 0xffff ? 0 : A.battalions + SIZE.battalion * v;
    real[p] = q & 0xff; real[p + 1] = q >> 8;
  }
  for (const s of [0, 1]) for (const p of [A.command + SIZE.command * s, ...[0x17, 0x1b, 0x1f].map((k) => A.sideRecord + SIZE.side * s + k)]) real[p] = real[p + 1] = 0;
  const unused = (a) => {                                       // left over by the authors in records the game does not read
    const d = (a - A.divisions) / SIZE.division | 0, t = (a - A.cities) / SIZE.city | 0;
    if (a >= A.divisions && a < A.cities) return !(real[A.divisions + SIZE.division * d + 0x15] & 0x44) || (real[A.divisions + SIZE.division * d + 0x15] & 0x40 && [2, 3].includes((a - A.divisions) % SIZE.division));
    return a >= A.cities && !real[A.cities + SIZE.city * t];
  };
  const wrong = [];
  for (let a = 0x42; a < 0x42 + 8142; a++) if (m[a] !== real[a] && !unused(a)) wrong.push(`${a.toString(16)}: ${m[a]} not ${real[a]}`);
  bad += wrong.length;
  console.log(n, wrong.length ? `${wrong.length} different: ${wrong.slice(0, 12).join(", ")}` : "equal");
}
process.exitCode = bad ? 1 : 0;

// After the preparation: the saves which the game itself made at 00:00 of the first day. Drawn by chance, so not compared: the abilities and posts of officers.
for (const [i, name] of ["france", "gazala", "kursk", "normandy", "ardennes", "berlin"].entries()) {
  const path = new URL(`artifacts/experiments/BATTLE-90-20261226/SAVEDATA.${name}`, research);
  if (!existsSync(path)) continue;
  const m = prepare(scenarioMemory(JSON.parse(readFileSync(new URL(`../data/campaign-${i + 1}.json`, import.meta.url), "utf8"))), { random: (n) => n >> 1 }, { human: ["Allies"], difficulty: 0 });
  const slot = readFileSync(path).subarray(0xf0), wrong = [], posts = [0, 1].map((s) => Array(8).fill(0));
  for (let a = A.map; a < A.map + 1600; a++) if (m[a] !== slot[a - 0x42]) wrong.push(a);
  for (const a of [A.campaign, A.year, A.month, A.day, A.hour, A.weather, A.scale, A.difficulty, 0x4c, 0x5a, 0x5c, 0x5e, 0x60]) if (m[a] !== slot[a - 0x42]) wrong.push(a);
  for (let k = 0; k < 40; k++) for (const [at, mask] of [[0x1c, 4], [0x1e, 7]]) posts[k / 20 | 0][at === 0x1c ? 0 : slot[A.officers + 31 * k + at - 0x42] & mask] += slot[A.officers + 31 * k + at - 0x42] & mask ? 1 : 0;
  bad += wrong.length;
  const mines = slot.subarray(A.map - 0x42, A.map - 0x42 + 1600).reduce((n, b) => n + (b & 0xc0 ? 1 : 0), 0);
  console.log(name, wrong.length ? wrong.map((a) => a.toString(16)).join(" ") : "equal", "posts of the sides:", posts.join(" | "), "mined cells:", mines);
}
process.exitCode = bad ? 1 : 0;
