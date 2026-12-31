// Headquarters commands and the exchange windows of the running DOS game against the port (hub #144).
//   node tools/check-staff-live.mjs <folder of LIVE-144> [control]
// <name>.zip holds DGROUP at every division turn (turnNNNNN) and at the entry and return of Orgz, Rqst and the exchange window
// (cmdNNN-before/after); <name>.json the keys and the commands. The port plays from the first snapshot: the turns by itself,
// each command of the player as an object of commands.ts after Turn.openTurn(), compared before and after; then the turns go on.
// A snapshot that differs is listed and the port is set to the game's memory, so that the later turns are checked as well.
// The game's wait for a key (1541:0068) takes a random number every time round and seeds the generator with a 16-bit sum, so
// after a key the random number cannot be known: where keys were pressed DS:0xC6F4..0xC6F7 is taken from the game, and a command
// or turn that used random numbers after a key is searched for the one of the 65536 seeds that gives the game's bytes.
// Two places where the game's order differs from the port's are counted apart: the computer's ranking of cities (290a:0724,
// DS:0x2052..0x20A5) is done before the menu opens, the port does it in closeTurn(); the hours of an approved delivery
// (2270:047c) are drawn after the game has shown the picture, so only their range H..3H-1 (DS:0x7E4C) can be checked.
// Two runs: "port" leaves every exchange to the officers; "keys" shares out what the keys pressed in the game's window have moved
// (Orders.deal, Supply.transferBy). control: one byte is changed before the first command and one in the first snapshot.
import { readFileSync, existsSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { Turn } from "../src/engine/rules/turn.ts";
import { Staff } from "../src/engine/rules/staff.ts";
import { WEATHER } from "../src/engine/play.ts";
import { readRules } from "./simulate.mjs";

const EXTRA = Number(process.env.EXTRA ?? 0);                                         // so many random numbers may be drawn between the key and the command
const [folder, control] = process.argv.slice(2), rules = readRules();
const FILE = [0x2f6e, 0x2f6f];                                                       // number of an open DOS file: not a state of the game
const PARTS = [[0x42, 0x2f8e], [0xc6f4, 0xc6f8]], RNG = 0xc6f4;
const KINDS = { battalion: [0x7fc, 13, 256], division: [0x14fc, 22, 64], city: [0x1a7c, 68, 21], officer: [0x29c, 31, 40], army: [0x774, 17, 8], side: [0x21a, 65, 2], delivery: [0x142, 13, 2], map: [0x20b6, 40, 40] };
const name = (a) => { for (const [k, [at, size, n]] of Object.entries(KINDS)) if (a >= at && a < at + size * n) return `${k} ${(a - at) / size | 0} +${(a - at) % size} (0x${a.toString(16)})`; return `0x${a.toString(16)}`; };
const differ = (port, game) => PARTS.flatMap(([from, to]) => { const out = []; for (let a = from; a < to; a++) if (port[a] !== game[a] && !FILE.includes(a)) out.push([a, port[a], game[a]]); return out; });
const show = (d) => `${d.length} bytes: ${d.slice(0, 8).map(([a, p, g]) => `${name(a)} port ${p} game ${g}`).join("; ")}`;

function unzip(path) {
  const z = readFileSync(path), end = z.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const out = [];
  for (let k = 0, p = z.readUInt32LE(end + 16); k < z.readUInt16LE(end + 10); k++) {
    const method = z.readUInt16LE(p + 10), size = z.readUInt32LE(p + 20), length = z.readUInt16LE(p + 28), local = z.readUInt32LE(p + 42);
    const from = local + 30 + z.readUInt16LE(local + 26) + z.readUInt16LE(local + 28), data = z.subarray(from, from + size);
    out.push([z.toString("latin1", p + 46, p + 46 + length), method ? () => inflateRawSync(data) : () => data]);
    p += 46 + length + z.readUInt16LE(p + 30) + z.readUInt16LE(p + 32);
  }
  return out;
}

const CITY = (c) => 0x1a7c + 68 * c, DIVISION = (d) => 0x14fc + 22 * d;
const STEP = { 1: 1, 4: 10, 7: 100, 3: -1, 6: -10, 9: -100 };                        // 41f4:05a8 and 30b3:05b8
function press(staff, div, target, keys) {
  let row = 0;
  for (const k of keys) {
    if (k === "2") row = (row + 1) % 3;
    else if (k === "8" || k === "5") row = (row + 2) % 3;
    else staff.moveSupplies(div, target, row, STEP[k]);
  }
}

function apply(staff, c) {
  if (c.do === "ask supplies") return staff.requestSupplies(CITY(c.city));
  if (c.do === "ask battalion") return staff.requestBattalion(staff.battalionTypes()[c.typeIndex], CITY(c.city));
  if (c.do === "ask regiment") {
    const choices = staff.regimentChoices();
    return typeof choices === "string" ? choices : staff.requestRegiment(choices.divisions[c.divisionIndex], c.arm);
  }
  const target = "city" in c.with ? CITY(c.with.city) : DIVISION(c.with.division), div = DIVISION(c.division);
  const no = staff.reorganize(div, target, c.first, c.second, c.leaders);
  if (!no) press(staff, div, target, c.supplies);
  return no;
}

function run(game, mode) {
  const entries = unzip(`${folder}/${game}.zip`), log = JSON.parse(readFileSync(`${folder}/${game}.json`, "utf8")).events;
  const m = Uint8Array.from(entries[0][1]());
  let turn, keysNow = [];
  const human = [], fresh = () => {
    turn = new Turn(m);
    turn.attacks = () => false;                                                      // the game's question was answered "no"
    turn.costs = (kind) => Uint8Array.from(rules.tables.moveCost[WEATHER[kind]].flat());
    const transfer = turn.transfer.bind(turn);
    turn.transfer = (...a) => { if (!turn.dealtByHand(...[0, 0, 0].map((_, i) => a[i] ?? 0))) human.computer = (human.computer ?? 0) + 1; return transfer(...a); };
    turn.deal = ({ division, city, other }) => {                                     // only asked for a division led by a person
      human.push({ division: turn.number(division), from: city ? `city ${(city - 0x1a7c) / 68}` : `division ${turn.number(other)}`, keys: keysNow[0] ?? [] });
      if (mode === "port") return null;
      const copy = new Turn(Uint8Array.from(m)), stock = () => [6, 8, 10].map((i) => copy.w(division + i)), had = stock();
      press(new Staff(copy), division, city || other, keysNow.shift() ?? []);
      return stock().map((n, i) => n - had[i]);
    };
  };
  // An Enter of the recorder that reached an exchange window before the recorded keys accepted it: those keys moved nothing.
  log.forEach((e, i) => {
    if (e.kind !== "window keys") return;
    for (let j = i - 1; j >= 0 && log[j].kind !== "command window"; j--) if (log[j].kind === "key" && log[j].key === 0x1c0d) e.keys = [];
  });
  fresh();
  m[0x2fac] = m[0x2fa0] = 0;
  if (control) m[0x7fc + 9] ^= 1;
  const events = (kind, k) => log.filter((e) => e.kind === kind && e.turn === k);
  // An annotation counts only when the game's menu did open (the recorder also writes it down when its keys went elsewhere).
  const opened = new Set(log.filter((e) => e.kind === "command rqst" || e.kind === "command orgz").map((e) => e.id));
  const commands = new Map(log.filter((e) => e.kind === "annotation" && e.command.do !== "pass" && opened.has(e.id)).map((e) => [e.id, e.command]));
  // Written down wrong: the arrow of the menu was taken once less, the game made the record of division 35 (its flag 0x1813), not 37.
  if (game === "france-regiment" && commands.get(11)) commands.get(11).divisionIndex = 1;
  const result = { turns: 0, equal: 0, wrong: [], commands: [], human, windows: 0, reseeded: 0, searched: [], ranked: [], late: [] };
  const keyed = new Set(log.filter((e) => e.kind === "key").map((e) => e.turn));
  const others = (d) => d.filter(([a]) => a < RNG);
  // The first 16-bit seed with which `action`, repeated from the state `from`, gives the game's bytes (random number aside).
  const search = (from, action, game_, what) => {
    const save = Uint8Array.from(m), keys = keysNow.slice(), count = human.length, byComputer = human.computer;
    let found = -1, extra = 0;
    for (let k = 0; k < 0x10000 * (1 + EXTRA) && found < 0; k++) {
      const seed = k & 0xffff;
      m.set(from);
      m[RNG] = seed & 255; m[RNG + 1] = seed >> 8; m[RNG + 2] = m[RNG + 3] = 0;
      keysNow = keys.slice();
      fresh();
      for (let i = k >> 16; i > 0; i--) turn.rng.random(2);
      try { action(); turn.save(); } catch { continue; }
      if (differ(m, game_).every(([a]) => a >= RNG)) { found = seed; extra = k >> 16; }
    }
    if (found < 0) m.set(save);
    fresh();
    human.length = count; human.computer = byComputer;
    result.searched.push({ what, seed: found, extra });
    return found >= 0;
  };
  let k = 0, open = false, spoiled = false, again;
  const check = (game_, what, keys, again) => {
    let d = differ(m, game_);
    if (d.length && keys && again && others(d).length && search(again.from, again.action, game_, what)) d = differ(m, game_);
    if (what.endsWith("before") && others(d).length && others(d).every(([a]) => a >= 0x2052 && a < 0x20a6)) {
      result.ranked.push({ what, bytes: others(d).length });
      for (const [a] of d) m[a] = game_[a];
      fresh();
      return [];
    }
    const hours = (a) => a === 0x146 || a === 0x153;
    if (d.length && keys && others(d).length && others(d).every(([a, , g]) => hours(a) && g >= m[0x7e4c + m[a - 1]] && g < 3 * m[0x7e4c + m[a - 1]])) {
      result.late.push({ what, port: others(d).map((x) => x[1]), game: others(d).map((x) => x[2]) });
      for (const [a] of d) m[a] = game_[a];
      fresh();
      return [];
    }
    if (d.length && keys && !others(d).length) {
      result.reseeded++;
      for (const [a] of d) m[a] = game_[a];
      fresh();
      return [];
    }
    if (d.length) {
      result.wrong.push({ what, day: game_[0x46], hour: game_[0x47], bytes: d });
      for (const [from, to] of PARTS) m.set(game_.subarray(from, to), from);
      fresh();
    }
    return d;
  };
  const passes = () => { for (const e of events("annotation", k)) if (e.command.do === "pass") m[0x58 + 1] = e.command.hours; };
  for (let i = 1; i < entries.length; i++) {
    const [entry, read] = entries[i], cmd = /^cmd(\d+)-(before|after)$/.exec(entry);
    if (cmd) {
      const id = +cmd[1], command = commands.get(id);
      if (!command) { if (cmd[2] === "before") result.windows++; continue; }         // an exchange window: inside closeTurn
      const real = read();
      if (cmd[2] === "before") {
        if (!open) { turn.openTurn(); turn.save(); open = true; }
        const before = check(real, `${command.do} #${id}: before`, true);
        if (control && !spoiled) { m[0x7fc + 9 + 13] ^= 1; spoiled = true; }
        let refused;
        again = { from: Uint8Array.from(m), action: () => apply(new Staff(turn), command) };
        try { refused = apply(new Staff(turn), command); turn.save(); } catch (e) { refused = String(e); }
        result.commands.push({ id, command, refused, before: before.length, turn: k });
      } else {
        const d = check(real, `${command.do} #${id}: after`, true, again);
        result.commands.find((c) => c.id === id).after = d;
      }
      continue;
    }
    keysNow = events("window keys", k).map((e) => e.keys);
    let error = "";
    const from = Uint8Array.from(m), opened = open, keys = keysNow.slice(), step = () => {
      if (!opened) turn.openTurn();
      passes();
      turn.closeTurn();
    };
    try { step(); turn.save(); } catch (e) { error = e.stack; }
    open = false;
    const real = read();
    k++;
    result.turns++;
    if (error) result.wrong.push({ what: `turn ${k}: ${error}`, bytes: [] });
    // The seed search of a whole turn costs minutes and finds nothing when a message was closed inside the turn; env SEARCH=turns.
    const retry = process.env.SEARCH === "turns" ? { from, action: () => { keysNow = keys.slice(); step(); } } : null;
    if (!check(real, `turn ${k}`, keyed.has(k - 1), retry).length && !error) result.equal++;
    result.day = real[0x46];
    result.hour = real[0x47];
  }
  return result;
}

let bad = 0;
for (const game of process.env.ONLY?.split(",") ?? ["france-messages", "france-regiment", "france-delivery", "normandy", "normandy-hidden"]) {
  if (!existsSync(`${folder}/${game}.zip`)) continue;
  for (const mode of control ? ["keys"] : ["port", "keys"]) {
    const r = run(game, mode), done = r.commands.filter((c) => !c.refused && c.after && !c.after.length);
    console.log(`${game} [${mode}]: turns ${r.equal} of ${r.turns} equal, until day ${r.day} ${r.hour}:00; commands ${done.length} of ${r.commands.length} equal before and after; windows recorded ${r.windows}, transfers by hand ${r.human.length}, by the computer ${r.human.computer ?? 0}; random number taken from the game after a key ${r.reseeded} times`);
    for (const x of r.ranked) console.log(`  city ranking not yet done in the port at ${x.what}: ${x.bytes} bytes of 0x2052..0x20a5`);
    for (const x of r.late) console.log(`  delivery hours drawn after the picture at ${x.what}: port ${x.port} game ${x.game}`);
    for (const s of r.searched) console.log(`  seed for ${s.what}: ${s.seed < 0 ? "none of 65536" : s.seed}${s.extra ? ` and ${s.extra} numbers more` : ""}`);
    for (const c of r.commands) console.log(`  #${c.id} ${JSON.stringify(c.command)}: ${c.refused ? `refused ${c.refused}` : c.after?.length ? `after ${show(c.after)}` : c.before ? `before differs ${c.before} bytes, after equal` : "equal"}`);
    for (const h of r.human) console.log(`  by hand: division ${h.division} from ${h.from}, keys ${h.keys.join("") || "none"}`);
    for (const w of r.wrong.slice(0, 20)) console.log(`  differs at ${w.what} (day ${w.day} ${w.hour}:00): ${show(w.bytes)}`);
    if (mode === "keys" && r.wrong.length) bad++;
  }
}
process.exitCode = bad ? 1 : 0;
