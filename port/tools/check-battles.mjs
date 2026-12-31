// Battles recorded in the running game, round by round, against the rules of the port:
//   node tools/check-battles.mjs DIR REPORT     DIR: cases.json and <n>-<deploy|orders0..|exit>.bin, made by scripts/port_live_battles.py of the research
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Tactics } from "../src/engine/rules/tactics.ts";

const [dir, out] = process.argv.slice(2), cases = JSON.parse(readFileSync(join(dir, "cases.json"), "utf8")), hex = (n, w) => n.toString(16).padStart(w, "0");
// officers, armies, divisions, battalions, cities; map; battle lists; field; bunkers; the random number; battle records
const AREAS = [[0x29c, 0x2010], [0x20b6, 0x26f6], [0x2fa2, 0x2fd2], [0x3ca2, 0x3dae], [0x3dbe, 0x3ddc], [0xc6f4, 0xc6f8], [0xd0f8, 0xd530]];
const differ = (a, b) => { const found = []; for (const [x, y] of AREAS) for (let i = x; i < y; i++) if (a[i] !== b[i]) found.push(hex(i, 4)); return found; };
/** Strength of every regiment by its address: the losses are compared in units. */
const strengths = (m) => { const s = {}; for (let k = 0; k < 18; k++) for (let d = m[0x2fae + 2 * k] | m[0x2faf + 2 * k] << 8, q = d && (m[d] | m[d + 1] << 8); q; q = m[q] | m[q + 1] << 8) s[hex(q, 4)] = m[q + 3] | m[q + 4] << 8; return s; };

const report = cases.map(({ n, campaign, name, rounds, shots }) => {
  const read = (what) => new Uint8Array(readFileSync(join(dir, `${n}-${what}.bin`)));
  const t = new Tactics(read("deploy")), row = { campaign, name, seed: hex(t.rng.state, 8), rounds: [], shots: shots.length };
  t.deploy().beginBattle();
  let on = true;
  while (on) {
    if (t.ticks < 0) {
      if (!t.over()) {
        const k = row.rounds.length, game = k < rounds ? read(`orders${k}`) : null;
        t.save();
        row.rounds.push({ round: k + 1, differs: game ? differ(game, t.m) : "the game has no such round", strengths: strengths(t.m) });
      }
    }
    on = t.advance();
  }
  const end = read("exit");
  row.shotsEqual = t.shots.filter(([q, target], i) => shots[i] && shots[i][0] === q && shots[i][1] === target).length;
  row.end = { differs: differ(end, t.m), winner: end[0x2fa7] === 0xff ? null : end[0x2fa7], strengths: strengths(end) };
  row.equal = row.rounds.length === rounds && row.rounds.every((r) => !r.differs.length) && !row.end.differs.length && row.shotsEqual === shots.length && t.shots.length === shots.length;
  return row;
});
writeFileSync(out, JSON.stringify(report, null, 1) + "\n");
for (const r of report) if (!r.equal) console.log(r.campaign, r.name, r.rounds.map((x) => x.differs.length), r.end.differs.slice(0, 12), `${r.shotsEqual}/${r.shots}`);
const sum = (f) => report.reduce((s, r) => s + f(r), 0);
console.log(`${sum((r) => +r.equal)} of ${report.length} battles equal, ${sum((r) => r.rounds.length)} rounds, ${sum((r) => r.shots)} shots`);
process.exitCode = report.every((r) => r.equal) ? 0 : 1;
