// Plays the catalogue of test situations (operation-europe-research/test-situations/) and checks each one.
//   node tools/situations.mjs [part of an id]        plays the orders files in two threads, prints a table; exit code 1 on a failure
//   node tools/situations.mjs steps <id>             the orders of a situation in words, to repeat them in the game
// A situation is data only: index.json names a file of orders for simulate.mjs, the hour and the checks (see README.md there).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { Turn } from "../src/engine/rules/turn.ts";
import { A } from "../src/engine/start.ts";
import { readCampaign, simulate } from "./simulate.mjs";

export const HOME = fileURLToPath(new URL("../../operation-europe-research/test-situations/", import.meta.url));
const json = (folder, file) => JSON.parse(readFileSync(resolve(folder, file), "utf8"));
export const readIndex = (folder = HOME) => json(folder, "index.json");

/** The hours whose states the checks of the situations look at. */
const hoursOf = (s) => [s.hour, ...s.checks.flatMap((c) => [c.at, c.from])].filter((h) => h !== undefined);

/** Plays one file of orders as far as its situations need; answers what the checks may look at. */
export function record(folder, file, situations) {
  const plan = json(folder, file), wanted = new Set(situations.flatMap(hoursOf)), last = Math.max(...wanted);
  const found = { states: {}, news: [], log: [], rounds: [], units: [] };
  let done = 0;
  simulate({ ...plan, every: 1, hours: last }, (state, news, play, hour) => {
    done = hour;
    found.news.push(...news.map((n) => ({ ...n, hour, city: state.cities.find((c) => c.x === n.x && c.y === n.y)?.name ?? null })));
    if (!wanted.has(hour)) return;
    const turn = new Turn(play.memory.slice());
    found.states[hour] = {
      ...state,
      // every mined cell and who knows of it: bit 0x40 the Axis, 0x80 the Allies
      mines: state.mines.map(({ x, y }) => ({ x, y, Axis: !!(play.memory[A.map + x + 40 * y] & 0x40), Allies: !!(play.memory[A.map + x + 40 * y] & 0x80) })),
      divisions: state.divisions.map((d) => ({ ...d, men: d.battalions.reduce((sum, b) => sum + b.number, 0) })),
      cities: state.cities.map((c) => ({ ...c, men: c.garrison.reduce((sum, g) => sum + g.number, 0) })),
      sides: Object.entries(state.sides).map(([side, s]) => ({ side, ...s })),
      planned: Object.entries(state.sides).flatMap(([side, s]) => s.planned.map((p) => ({ side, ...p }))),
      entrances: ["Axis", "Allies"].map((side, i) => ({ side, cells: turn.entrances(i).length })),
    };
  }, (state, lines, round, battle) => {
    const men = (side) => state.battalions.filter((q) => q.side === side).reduce((sum, q) => sum + q.number, 0);
    found.rounds.push({ hour: done + 1, battle, round, phase: state.phase, attacker: state.attacker, led: state.led, Axis: men("Axis"), Allies: men("Allies") });
    found.units.push(...state.battalions.map((q) => ({ hour: done + 1, battle, round, ...q })));
    found.log.push(...lines.map((l) => ({ hour: done + 1, battle, ...l })));
  });
  return found;
}

const at = (thing, path) => path.split(".").reduce((v, key) => v?.[key], thing);
const OPERATORS = { eq: (a, b) => a === b, ne: (a, b) => a !== b, lt: (a, b) => a < b, le: (a, b) => a <= b, gt: (a, b) => a > b, ge: (a, b) => a >= b,
  has: (a, b) => !!a?.includes(b), in: (a, b) => b.includes(a) };
const fits = (thing, where = {}) => Object.entries(where).every(([path, want]) => {
  const value = at(thing, path);
  if (want === null || typeof want !== "object") return value === want;
  return Object.entries(want).every(([op, arg]) => {
    if (!OPERATORS[op]) throw new Error(`There is no operator ${op}.`);
    return OPERATORS[op](value, arg);
  });
});

/** The things of a collection at an hour; news, log, rounds and units are all up to that hour. */
function things(found, name, hour) {
  if (["news", "log", "rounds", "units"].includes(name)) return found[name].filter((n) => n.hour <= hour);
  const state = found.states[hour];
  if (!state) return null;
  if (name === "state") return [state];
  if (!Array.isArray(state[name])) throw new Error(`There is no collection ${name}.`);
  return state[name];
}

const CHANGES = { differs: (a, b) => JSON.stringify(a) !== JSON.stringify(b), same: (a, b) => JSON.stringify(a) === JSON.stringify(b), more: (a, b) => b > a, less: (a, b) => b < a };

/** Why the check fails, or null. `hour` is the hour of the situation. */
export function failure(check, found, hour) {
  const now = check.at ?? hour;
  if (check.changed) {
    const value = (h) => { const list = things(found, check.changed, h)?.filter((t) => fits(t, check.where)); return list?.length === 1 ? { is: at(list[0], check.field) } : null; };
    const before = value(check.from), after = value(now);
    if (!before || !after) return `no single ${check.changed} ${JSON.stringify(check.where)} at hour ${before ? now : check.from}`;
    if (before.is === undefined || after.is === undefined || !CHANGES[check.is]) return `cannot compare ${check.field} (${check.is})`;
    return CHANGES[check.is](before.is, after.is) ? null : `${check.field} of ${JSON.stringify(check.where)}: ${JSON.stringify(before.is)} at ${check.from}, ${JSON.stringify(after.is)} at ${now}, wanted "${check.is}"`;
  }
  const list = things(found, check.in, now);
  if (!list) return `the game has not reached hour ${now}`;
  const n = list.filter((t) => fits(t, check.where)).length, { min = 1, max = Infinity } = check.count ?? {};
  return n >= min && n <= max ? null : `${check.in} ${JSON.stringify(check.where)} at hour ${now}: ${n} found, wanted ${min}..${max}`;
}

export const judge = (situation, found) => situation.checks.map((c) => failure(c, found, situation.hour)).filter(Boolean);

/** Plays every orders file once, in `threads` threads; answers { file: record or { error } }. */
export async function records(folder, situations, threads = 2) {
  const jobs = Map.groupBy(situations, (s) => s.orders), out = {};
  const queue = [...jobs].sort((a, b) => Math.max(...b[1].map((s) => s.hour)) - Math.max(...a[1].map((s) => s.hour)));     // the longest games first
  await Promise.all(Array.from({ length: threads }, () => new Promise((done, fail) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { situations: true } });
    let job;
    const more = () => { job = queue.shift(); if (job) w.postMessage({ folder, file: job[0], situations: job[1] }); else w.terminate().then(done); };
    w.on("message", (r) => { out[job[0]] = r; more(); });
    w.on("error", fail);
    more();
  })));
  return out;
}

// the words of the menus of the game (PLAYER_COMMANDS.md of the research): an army is a "Division" on the screen, a division a "Regiment"
const MENU = { go: "Move", "attack city": "Occupy", "attack unit": "Attack", defend: "Defend", "lay mines": "Mine", "sweep mines": "Mine", "build bridge": "Bridge", "blow bridge": "Destroy",
  "load in city": "Supply → City", "load from unit": "Supply → Regiment", "repair in city": "Repair → City", "repair from unit": "Repair → Regiment", follow: "Pursue", rest: "Rest" };

/** The orders of a situation in words (Russian): what to give in which hour. */
export function steps(folder, situation) {
  const plan = json(folder, situation.orders), c = readCampaign(plan.campaign), units = json(fileURLToPath(new URL("../data/", import.meta.url)), "tables.json").units;
  const city = (n) => c.cities[n].name, unit = (n) => `${n < 32 ? "Axis" : "Allies"} Division ${(n >> 3 & 3) + 1}, Regiment ${(n & 7) + 1}`;
  const cell = (o) => `(${o.x * c.map.scale},${o.y * c.map.scale})`;
  const lots = (list) => list.filter(([, n]) => n).map(([type, n]) => `${units[type].name} ${n}`).join(", ");
  const words = (o) => {
    if (o.do === "ask supplies") return `Rqst → Supplies, город ${city(o.city)}`;
    if (o.do === "ask battalion") return `Rqst → Battalion: ${units[o.type].name}, город ${city(o.city)}`;
    if (o.do === "ask regiment") return `Rqst → Regiment (${o.arm ?? "infantry"}), на место: ${unit(o.division)}`;
    if (o.do === "air strike") return `Air → ${o.how}, цель ${cell(o)}`;
    if (o.do === "reorganize") {
      const partner = o.with.city !== undefined ? `гарнизоном города ${city(o.with.city)}` : unit(o.with.division);
      return `Orgz: ${unit(o.division)} вместе с ${partner}; в первой оставить [${lots(o.first)}], во второй [${lots(o.second)}]`;
    }
    if (o.do) return `${o.do}: ${JSON.stringify(o)}`;
    if (o.army !== undefined) return "free" in o ? `Ofcr: Division ${o.army} ${o.free ? "действует самостоятельно" : "под управлением"}`
      : o.slot !== undefined ? `Tact: Division ${o.army}, цель ${o.slot + 1} — клетка ${cell(o)}` : `Tact: всей Division ${o.army} — ${MENU[o.kind]}`;
    return `Tact: ${unit(o.division)} — ${MENU[o.kind]}${o.target !== undefined ? ` → ${unit(o.target)}` : o.x !== undefined ? ` → ${cell(o)}` : ""}`;
  };
  const lines = (plan.steps ?? []).filter((s) => s.hour < situation.hour && s.orders?.length).map((s) => `час ${s.hour}: ${s.orders.map(words).join("; ")}`);
  if (plan.battles) {
    const found = record(folder, situation.orders, [situation]);
    for (const [n, b] of Object.entries(plan.battles)) {
      const field = found.units.filter((u) => u.battle === Number(n) && u.round === 0);
      const name = (id) => { const u = field.find((q) => q.id === id); return u ? `${u.name} (${u.number}, клетка поля ${u.x},${u.y})` : `батальон ${id}`; };
      lines.push(`бой № ${n} (час ${found.rounds.find((r) => r.battle === Number(n))?.hour}): командовать самому за ${b.lead.join(", ")}; расстановку, кроме названной, отдать компьютеру`);
      for (const p of b.place ?? []) lines.push(`  расстановка: ${name(p.battalion)} поставить на (${p.x},${p.y})`);
      for (const [round, orders] of Object.entries(b.rounds ?? {})) lines.push(`  раунд ${round}: ${orders.map((o) => `${name(o.battalion)} — ${o.kind}${o.x !== undefined ? ` (${o.x},${o.y})` : ""}`).join("; ")}`);
    }
  }
  return [`Кампания ${plan.campaign} (${c.title}), ${plan.human.length ? `игрок за ${plan.human.join(" и ")}` : "обе стороны ведёт компьютер"}, сложность ${plan.difficulty ?? 2}, зерно порта ${plan.seed ?? 1}, до часа ${situation.hour}.`,
    ...plan.human.length ? ["Где приказов нет — в меню командующего выбирать Pass."] : [], ...lines.length ? lines : ["Приказов нет."]];
}

if (!isMainThread && workerData?.situations) parentPort.on("message", ({ folder, file, situations }) => {
  try { parentPort.postMessage(record(folder, file, situations)); } catch (e) { parentPort.postMessage({ error: e.message }); }
});
else if (isMainThread && import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2), folderAt = args.indexOf("--folder"), folder = folderAt < 0 ? HOME : resolve(args.splice(folderAt, 2)[1]);
  const { situations } = readIndex(folder);
  if (args[0] === "steps") {
    const s = situations.find((x) => x.id === args[1]);
    console.log(s ? steps(folder, s).join("\n") : `There is no situation ${args[1]}.`);
    process.exitCode = s ? 0 : 2;
  } else {
    const chosen = situations.filter((s) => s.id.includes(args[0] ?? "")), started = Date.now(), found = await records(folder, chosen);
    let failed = 0;
    for (const s of chosen) {
      const r = found[s.orders], wrong = r.error ? [r.error] : judge(s, r);
      if (wrong.length) failed++;
      console.log([wrong.length ? "FAIL" : "ok  ", s.id.padEnd(30), `campaign ${s.campaign}`, (s.side ?? "-").padEnd(6), `seed ${s.seed}`.padEnd(7), `hour ${s.hour}`.padEnd(9), s.title].join("  "));
      for (const w of wrong) console.log(`        ${w}`);
    }
    console.log(`${chosen.length - failed} of ${chosen.length} situations hold, ${((Date.now() - started) / 1000).toFixed(0)} s`);
    process.exitCode = failed || !chosen.length ? 1 : 0;
  }
}
