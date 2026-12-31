// Plays a campaign without a browser and compares states. Examples: SIMULATION.md.
//   node tools/simulate.mjs run <orders.json> [folder]
//   node tools/simulate.mjs diff <state.json> <state.json>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Script } from "../src/engine/plan.ts";
import { Play } from "../src/engine/play.ts";

const data = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8"));
export const readRules = () => ({ tables: data("tables.json"), constants: data("rules.json").tables });
export const readCampaign = (n) => data(`campaign-${n}.json`);

const KNOWN = ["campaign", "human", "difficulty", "seed", "weather", "watched", "mapBattles", "start", "hours", "every", "steps", "battles", "lastBattle"];

const FOUGHT = ["lead", "place", "rounds"];
/** The battle of the plan: places, the orders of its rounds; `round(state, lines, number)` gets the field before the battle (0) and after every round. */
function fight(play, plan, news, round) {
  const b = play.battle, refused = (o, why) => { if (why) news.push({ kind: "refused", text: `Refused: ${JSON.stringify(o)}: ${why}` }); };
  let told = b.log.length;
  if (b.phase === "placing") {
    for (const o of plan.place ?? []) refused(o, b.place(o.battalion, o.x, o.y));
    b.fight();
    round(b.state(true), [], 0);
  }
  while (b.phase === "fighting") {
    const now = b.state().round;
    if (b.rules.ticks <= 0) for (const o of plan.rounds?.[now] ?? []) refused(o, b.order(o.battalion, o.kind, o.x, o.y));
    b.go();
    round(b.state(true), b.log.slice(told), now);
    told = b.log.length;
  }
  news.push(...play.leaveBattle());
}

/** Runs a plan; `each(state, news, play)` gets the state after every period of `every` hours, `round(state, lines, number, battle)` the field of a led battle. Returns the game. */
export function simulate(plan, each = () => {}, round = () => {}) {
  for (const key of Object.keys(plan)) if (!KNOWN.includes(key)) throw new Error(`The orders file has an unknown key "${key}"; it may have ${KNOWN.join(", ")}.`);
  const c = readCampaign(plan.campaign), rules = { ...readRules(), ...plan.battles || plan.mapBattles || plan.start?.battle || plan.start?.mapBattles ? { fields: data(`fields-${plan.campaign}.json`) } : {} }, { every = 1, hours = Infinity } = plan;
  const play = plan.start ? Play.load(c, rules, plan.start) : Play.start(c, rules, plan);
  const script = new Script(play, plan.steps ?? []);
  for (const [n, b] of Object.entries(plan.battles ?? {})) for (const key of Object.keys(b)) if (!FOUGHT.includes(key)) throw new Error(`Battle ${n} has an unknown key "${key}"; it may have ${FOUGHT.join(", ")}.`);
  let news = [], battles = 0;
  /** A battle a player may lead: the plan says by its number who does; one that is not in the plan is left to the officers. */
  const battle = () => {
    const n = ++battles, b = plan.battles?.[n] ?? {};
    if (!play.battle) news.push(...play.lead(b.lead ?? (plan.battles?.[n] ? play.offers : [])));
    if (play.battle) fight(play, b, news, (state, lines, k) => round(state, lines, k, n));
  };
  if (play.battle || play.offers.length) battle();
  for (let hour = 0; hour < hours && !play.result && !(battles >= plan.lastBattle); hour++) {
    // a player gives orders when the game asks, that is in the turn of the Army Commander; an hour without a step passes without orders
    for (let left = 64; left > 0 && !play.result && !(battles >= plan.lastBattle); left--) {
      news.push(...script.step());
      if (play.offers.length) battle();
    }
    if ((hour + 1) % every === 0 || play.result || battles >= plan.lastBattle) { each(play.state(), news, play, hour + 1); news = []; }
  }
  return play;
}

/** Every differing field of two states: [path, first, second]. Lists of things with a name or an id are compared by it. */
export function difference(a, b, path = "") {
  if (Object.is(a, b)) return [];
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return [[path || "/", a, b]];
  const key = (list) => list.length && list.every((x) => x && typeof x === "object") ? ["id", "name"].find((k) => list.every((x) => k in x) && new Set(list.map((x) => x[k])).size === list.length) : undefined;
  if (Array.isArray(a)) {
    const k = key([...a]) && key([...a]) === key([...b]) ? key([...a]) : undefined;
    if (k) { a = Object.fromEntries(a.map((x) => [x[k], x])); b = Object.fromEntries(b.map((x) => [x[k], x])); }
  }
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => difference(a[k], b[k], `${path}/${k}`));
}

export function summary(s) {
  const side = (name) => {
    const d = s.divisions.filter((x) => x.side === name && x.status === "on the map");
    return `${name} ${d.length} divisions, ${s.cities.filter((c) => c.owner === name).length} cities`;
  };
  return `${s.date} ${String(s.hour).padStart(2, "0")}:00 ${s.weather}; ${side("Axis")}; ${side("Allies")}${s.result ? `; the ${s.result.winner} win: ${s.result.reason}` : ""}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, first, second] = process.argv.slice(2), read = (f) => JSON.parse(readFileSync(f, "utf8"));
  if (command === "run" && first) {
    const lines = [];
    if (second) mkdirSync(second, { recursive: true });
    const play = simulate(read(first), (state, news, _, hour) => {
      lines.push(summary(state), ...news.map((n) => `  ${n.text}`));
      if (second) writeFileSync(join(second, `state-${String(hour).padStart(5, "0")}.json`), JSON.stringify(state, null, 1) + "\n");
    }, (state, log, round, n) => {
      const two = (k) => String(k).padStart(2, "0"), men = (side) => state.battalions.filter((q) => q.side === side).reduce((sum, q) => sum + q.number, 0);
      lines.push(`battle ${n}, ${round ? `round ${round}` : "the places"}: Axis ${men("Axis")}, Allies ${men("Allies")}`, ...log.map((l) => `  ${l.round}:${two(l.tick)} ${l.text}`));
      if (second) writeFileSync(join(second, `battle-${two(n)}-round-${two(round)}.json`), JSON.stringify(state, null, 1) + "\n");
    });
    if (second) { writeFileSync(join(second, "summary.txt"), lines.join("\n") + "\n"); writeFileSync(join(second, "end.json"), JSON.stringify(play.save()) + "\n"); }
    console.log(lines.join("\n"));
  } else if (command === "diff" && first && second) {
    const found = difference(read(first), read(second));
    for (const [path, a, b] of found) console.log(`${path}: ${JSON.stringify(a)} | ${JSON.stringify(b)}`);
    console.log(found.length ? `${found.length} fields differ` : "the states are equal");
    process.exitCode = found.length ? 1 : 0;
  } else {
    console.log("node tools/simulate.mjs run <orders.json> [folder]\nnode tools/simulate.mjs diff <state.json> <state.json>");
    process.exitCode = 2;
  }
}
