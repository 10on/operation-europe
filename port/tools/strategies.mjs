// Players of different strength for the tool and the tests. A strategy looks only at what its side knows (Play.state(side)) and gives the orders of the game.
//   node tools/strategies.mjs play <campaign> <Axis|Allies> <strategy> <seed> [file]     plays to the end, writes the orders as a plan for simulate.mjs
//   node tools/strategies.mjs search <campaign> <side> <seed> <tries> [start]                 looks for goals of the armies that win; seed 0: tries seeds 1..40 too
//   node tools/strategies.mjs record <campaign> <side> <class> <seed> <strategy or goals> [idea]   plays and puts the orders into the collection
//   node tools/strategies.mjs classes [campaigns, 1,4] [seed]            records every named strategy for both sides
//   node tools/strategies.mjs replay [part of a name]                  plays the recorded orders with simulate.mjs and compares the results with the index
//   node tools/strategies.mjs table <seeds> [campaigns, 1,4] [strategies, average,strong]   results on seeds 1..n
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parentPort, Worker, workerData } from "node:worker_threads";
import { Play } from "../src/engine/play.ts";
import { readCampaign, readRules, simulate } from "./simulate.mjs";

const far = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), men = (d) => d.battalions.reduce((sum, b) => sum + (b.arm === "Infnty" ? b.number : 10 * b.number), 0);
const nearest = (list, p) => list.reduce((best, c) => !best || far(c, p) < far(best, p) ? c : best, undefined);
const least = (s) => Math.min(s.ammunition, s.fuel, s.food);

/** The position as a player sees it. */
class Desk {
  constructor(play, side) {
    this.play = play; this.side = side; this.s = play.state(side); this.log = [];
    this.own = this.s.divisions.filter((d) => d.side === side && d.x !== undefined);
    this.foes = this.s.divisions.filter((d) => d.side !== side && d.x !== undefined);
    this.head = this.s.sides[side].headquarters;
    const { places } = play.campaign.victory, at = (i) => this.s.cities[i];
    this.attacker = places.winner === side;
    this.places = places;
    // the attacker needs every city of one list, the defender keeps one city of every list
    const lists = places.anyOf.map((l) => l.map(at)), lost = (l) => l.filter((c) => c.owner !== side), centre = this.own.length ? { x: this.own.reduce((n, d) => n + d.x, 0) / this.own.length, y: this.own.reduce((n, d) => n + d.y, 0) / this.own.length } : { x: 0, y: 0 };
    const cost = (l) => lost(l).reduce((n, c) => n + 10 + far(c, centre), 0);
    this.goals = this.attacker ? [...lists.sort((a, b) => cost(a) - cost(b))[0], ...this.three(at)] : [...new Set(lists.flat())];
    this.cities = this.s.cities.filter((c) => c.owner === side);
  }

  three(at) {
    const all = (this.places.threeOf ?? []).map(at), mine = all.filter((c) => c.owner === this.side);
    return [...mine, ...all.filter((c) => c.owner !== this.side)].slice(0, 3);
  }

  order(d, kind, rest = {}) {
    const o = { division: d.id, kind, ...rest }, now = d.order;
    if (now && now.kind === kind && now.x === rest.x && now.y === rest.y && now.target === rest.target) return true;
    if (this.play.order(o)) return false;
    this.log.push(o);
    return true;
  }

  to(d, city) { return city.owner === this.side ? this.order(d, "defend", { x: city.x, y: city.y }) : this.order(d, "attack city", { x: city.x, y: city.y }); }

  /** A hungry division goes to the nearest city of its side. */
  refill(d, limit) {
    if (least(d.supplied) >= limit) return false;
    const city = nearest(this.cities.filter((c) => least(c.stock) > 500), d);
    return !!city && far(city, d) < 15 && this.order(d, "load in city", { x: city.x, y: city.y });
  }

  /** The work of the headquarters: one command that takes an hour. Bombers at the enemy next to a goal, then new regiments, battalions and supplies. */
  staff(memory) {
    const desk = this.play.desk, give = (c) => { const why = this.play.command(c); if (this.play.asks !== this.side || why === null) this.log.push(c); return why === null || this.play.asks !== this.side; };
    if (!desk) return;
    const city = (r) => this.s.cities[r.city], places = this.goals, foe = places.length && this.foes.filter((f) => places.some((g) => far(f, g) <= 4)).sort((a, b) => men(b) - men(a))[0];
    if (foe && desk.strike.bombers >= 30 && !desk.strike.order && (memory.struck ?? -99) + 12 <= memory.think) { memory.struck = memory.think; if (give({ do: "air strike", x: foe.x, y: foe.y, how: "carpet bombing" })) return; }
    const asked = new Set(desk.requests.map((r) => r.what));
    if (desk.delivery) return;
    if (desk.regiments.length && !asked.has("regiment") && give({ do: "ask regiment", division: desk.regiments[0], arm: "tank" })) return;
    const poor = desk.reserves.map((r) => ({ r, c: city(r) })).filter(({ c }) => c).sort((a, b) => least(a.c.stock) - least(b.c.stock))[0];
    if (poor && !asked.has("supplies") && give({ do: "ask supplies", city: poor.r.city })) return;
    const near = desk.reserves.map((r) => ({ r, c: city(r) })).filter(({ c }) => c && places.length).sort((a, b) => far(a.c, nearest(places, a.c)) - far(b.c, nearest(places, b.c)))[0];
    if (near && desk.battalions.length && !asked.has("battalion")) give({ do: "ask battalion", city: near.r.city, type: desk.battalions.at(-1) });
  }

  /** Holds cities with the regiments of these armies: the strongest one near a city stands in it, the next ones around it, the rest strikes at the enemy near it. */
  hold(cities, armies, ring) {
    const free = new Set(this.own.filter((d) => armies.includes(d.army - 1) && !this.busy(d) && !this.refill(d, 25)));
    const take = (near, better) => { const d = [...free].sort((a, b) => better(a, near) - better(b, near))[0]; if (d) free.delete(d); return d; };
    const cells = cities.map((c) => this.s.cities[c]), sign = (n) => Math.sign(n);
    const there = (d, c) => free.has(d) && d.x === c.x && d.y === c.y;
    for (const c of cells) {
      const stays = this.own.find((d) => there(d, c) && men(d) > 150);
      if (stays) free.delete(stays);
      const d = stays ?? take(c, (a, n) => far(a, n) * 60 - men(a));
      if (d) this.to(d, c);
    }
    for (let i = 0; i < ring; i++) for (const c of cells) {
      const foe = nearest(this.foes, c), side = foe ? [sign(foe.x - c.x), sign(foe.y - c.y)] : [0, 1], turn = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, -1]][i];
      const at = i ? { x: c.x + turn[0], y: c.y + turn[1] } : { x: c.x + side[0], y: c.y + side[1] };
      if (!this.s.terrain[at.y]?.[at.x] || this.foes.some((f) => f.x === at.x && f.y === at.y)) continue;
      const d = this.own.find((o) => there(o, at)) ?? take(at, far);
      if (d) { free.delete(d); this.order(d, "defend", at); }
    }
    for (const d of free) {
      const foe = nearest(this.foes.filter((f) => cells.some((c) => far(f, c) <= 4)), d);
      if (foe) this.order(d, "attack unit", { target: foe.id }); else { const c = nearest(cells, d); if (c && far(c, d) > 3) this.order(d, "go", { x: c.x, y: c.y }); }
    }
  }

  /** Engineers clear the known mines on the way to the goals: the nearest ones that nobody clears yet. */
  sweep() {
    const engineers = this.own.filter((d) => (d.id & 7) === 6 && !this.busy(d) && !this.refill(d, 15)), taken = new Set();
    for (const d of engineers) {
      if (d.order?.kind === "sweep mines") { taken.add(`${d.order.x},${d.order.y}`); continue; }
      const mines = this.s.mines.filter((m) => !taken.has(`${m.x},${m.y}`) && far(m, d) < 15 && !this.foes.some((f) => far(f, m) < 1)).sort((a, b) => far(a, d) - far(b, d));
      for (const m of mines.slice(0, 5)) if (this.order(d, "sweep mines", { x: m.x, y: m.y })) { taken.add(`${m.x},${m.y}`); break; }
    }
  }

  busy(d) { return !!d.order && ["load in city", "load from unit"].includes(d.order.kind) && least(d.supplied) < 60; }
}

/** The army of a division, its army's goals and its own aim. */
const strategies = {
  /** Loses on purpose: the headquarters first, everybody at the nearest enemy, no supplies. */
  suicidal: { hours: 6, idea: "Everybody, the Army Commander first, goes for the nearest enemy; nobody ever loads supplies.", think(k) {
    for (const d of k.own) {
      const foe = nearest(k.foes, d), city = nearest(k.s.cities.filter((c) => c.owner !== k.side), d);
      if (foe && (!city || far(foe, d) <= far(city, d))) k.order(d, "attack unit", { target: foe.id });
      else if (city) k.to(d, city);
    }
  } },
  /** Leaves its goals and runs out of supplies: everybody goes to the farthest own corner. */
  starving: { hours: 12, idea: "Everybody marches back and forth between two far cities and never loads supplies.", think(k, memory) {
    memory.turn = (memory.turn ?? 0) + 1;
    const ends = [...k.cities].sort((a, b) => a.x + a.y - b.x - b.y), c = memory.turn % 4 < 2 ? ends[0] : ends.at(-1);
    if (c) for (const d of k.own) k.order(d, "go", { x: Math.min(Math.max(c.x + d.id % 5 - 2, 0), 39), y: Math.min(Math.max(c.y + (d.id >> 2) % 5 - 2, 0), 39) });
  } },
  weak: { hours: 24, idea: "Nobody moves; every regiment defends the place where it stands.", think(k) { for (const d of k.own) if (!d.order) k.order(d, "defend", { x: d.x, y: d.y }); } },
  average: { hours: 12, idea: "Every army acts on its own, with the cities of the victory as its goals.", think(k, memory) {
    for (const a of k.s.sides[k.side].armies) {
      if (!a.free) { if (!k.play.letGo(a.army, true)) k.log.push({ army: a.army, free: true }); }
      const goals = [...k.goals.slice(a.army % Math.max(k.goals.length, 1)), ...k.goals].slice(0, Math.min(k.goals.length, 2));
      const wanted = JSON.stringify(goals.map((g) => g.name));
      if (memory[a.army] === wanted) continue;
      let ok = true;
      goals.forEach((g, slot) => { const o = { army: a.army, slot, x: g.x, y: g.y }; if (k.play.goal(a.army, slot, g)) ok = false; else k.log.push(o); });
      if (ok) memory[a.army] = wanted;
    }
  } },
  /** The commander is killed: his regiment goes alone at the nearest enemy, everybody else marches away from it. */
  beheaded: { hours: 3, idea: "The regiment of the Army Commander attacks the nearest enemy alone and never rests; the others go away.", think(k) {
    const chief = k.own.find((d) => d.id === k.head), foe = chief && nearest(k.foes, chief), city = chief && nearest(k.s.cities.filter((c) => c.owner !== k.side), chief);
    if (!chief) return;
    if (foe) k.order(chief, "attack unit", { target: foe.id }); else if (city) k.to(chief, city);
    const home = [...k.cities].sort((a, b) => far(b, chief) - far(a, chief))[0];
    if (home) for (const d of k.own) if (d !== chief && !d.order) k.order(d, "go", { x: Math.min(Math.max(home.x + d.id % 5 - 2, 0), 39), y: Math.min(Math.max(home.y + (d.id >> 2) % 5 - 2, 0), 39) });
  } },
  strong: { hours: 3, idea: "All armies act on their own with the same goals, the cities of the victory; the headquarters asks for regiments, battalions and supplies and sends bombers.", think(k, memory) {
    memory.goals ??= Object.fromEntries([0, 1, 2, 3].map((a) => [a, k.goals.slice(0, 3).map((g) => k.s.cities.indexOf(g))]));
    general({ ...memory.goals, staff: true }).think(k, memory);
  } },
};

/** Armies that act on their own with goals chosen beforehand: { "0": [city, ...], ..., staff: true }; an army that is not named stands and defends,
 *  or keeps the cities of `hold` with `ring` regiments around each of them. */
const general = (goals) => ({ hours: goals.staff || goals.hold || goals.sweep ? 3 : 12, idea: "Every army gets its own goals, found by trying many of them.", think(k, memory) {
  memory.think = (memory.think ?? -1) + 1;
  for (const a of k.s.sides[k.side].armies) {
    if (memory[a.army]) continue;
    const list = goals[a.army];
    if (!list && goals.hold) continue;
    if (!list) { for (const d of k.own) if (d.army - 1 === a.army && !d.order) k.order(d, "defend", { x: d.x, y: d.y }); continue; }
    if (k.play.letGo(a.army, true)) continue;
    k.log.push({ army: a.army, free: true });
    memory[a.army] = true;
    list.forEach((c, slot) => { const { x, y } = k.s.cities[c]; if (!k.play.goal(a.army, slot, { x, y })) k.log.push({ army: a.army, slot, x, y }); });
  }
  if (goals.hold) k.hold(goals.hold, [0, 1, 2, 3].filter((a) => !goals[a]), goals.ring ?? 2);
  if (goals.sweep) k.sweep();
  if (goals.staff) k.staff(memory);
} });

export const names = Object.keys(strategies), idea = (name) => strategies[name].idea;

/** What can never be in a game: units off the map or in the sea, two in one cell, numbers out of their range. */
export function defects(c, s) {
  const found = [], taken = new Map(), bad = (n, top) => !Number.isInteger(n) || n < 0 || n > top;
  for (const d of s.divisions.filter((t) => t.x !== undefined)) {
    const cell = `${d.x},${d.y}`;
    if (!c.map.rows[d.y]?.[d.x]) found.push(`division ${d.id} is off the map: ${cell}`);
    if (taken.has(cell)) found.push(`divisions ${taken.get(cell)} and ${d.id} are both at ${cell}`);
    taken.set(cell, d.id);
    if (!d.battalions.length) found.push(`division ${d.id} is empty`);
    for (const b of d.battalions) if (bad(b.number, 999) || !b.number || bad(b.morale, 99) || bad(b.fatigue, 99)) found.push(`division ${d.id}: ${JSON.stringify(b)}`);
    for (const [k, v] of Object.entries(d.stock)) if (bad(v, 65535)) found.push(`division ${d.id}: ${k} ${v}`);
  }
  for (const t of s.cities) for (const [k, v] of Object.entries(t.stock)) if (bad(v, 60000)) found.push(`${t.name}: ${k} ${v}`);
  return found;
}

/** Plays a campaign with a strategy; the plan it returns repeats the game in simulate.mjs. */
export function play(campaign, side, name, seed, options = {}) {
  const s = typeof name === "string" ? strategies[name] : general(name), c = readCampaign(campaign), p = Play.start(c, readRules(), { human: [side], seed, watched: true }), steps = [], memory = {};
  const begin = p.state();
  const wrong = new Set(), goals = new Set([...c.victory.places.anyOf.flat(), ...(c.victory.places.threeOf ?? [])]);
  const have = () => { const own = p.state().cities.map((t) => t.owner === side); return 10 * own.filter((o, i) => o && goals.has(i)).length + own.filter(Boolean).length; };
  let most = 0;                                                  // the best day: cities of the victory count ten times
  let hour = 0, count = 0;
  while (!p.result) {
    if (p.asks) {
      const k = new Desk(p, side);
      s.think(k, memory);
      const waits = !!p.asks;                                       // a command of the headquarters may have taken the hour
      if (waits) p.wait(s.hours);
      steps.push({ hour, orders: k.log, ...waits ? { wait: s.hours } : {} });
    }
    p.step();
    if (p.exchange) p.trade(null);
    if (++count % 64 !== 0) continue;
    hour++;
    if (options.search && hour % 24 === 0) most = Math.max(most, have());
    if (options.checked && hour % 6 === 0) for (const text of defects(c, p.state())) if (wrong.size < 5) wrong.add(`${hour}: ${text}`);
  }
  const end = p.state(), left = (who) => end.divisions.filter((d) => d.side === who && d.x !== undefined).length;
  return { plan: { campaign, human: [side], seed, watched: true, steps }, outcome: { ...p.result, date: end.date, hours: hour, held: new Set([...c.victory.places.anyOf.flat(), ...(c.victory.places.threeOf ?? [])].filter((i) => end.cities[i].owner === side)).size, own: left(side), enemy: left(side === "Axis" ? "Allies" : "Axis"), from: begin.date, ...options.search ? { most } : {}, ...options.checked ? { wrong: [...wrong] } : {} } };
}

const worth = (o, side, attacker) => o.winner === side ? 1e6 - o.hours : attacker ? 100 * o.most + 10 * (o.own - o.enemy) : 10 * o.hours + o.own - o.enemy;

/** Tries goals at random, then changes the best ones a little; stops after the first generation with a victory. */
export async function search(campaign, side, seed, tries, start = 1) {
  let r = start;
  const dice = (n) => { r = Math.imul(r ^ r >>> 15, 0x2C1B3C6D) + 0x9E3779B9 | 0; return ((r ^ r >>> 13) >>> 0) % n; };
  const c = readCampaign(campaign), n = c.cities.length, main = [...new Set([...c.victory.places.anyOf.flat(), ...(c.victory.places.threeOf ?? [])])], attacker = c.victory.places.winner === side;
  const list = () => Array.from({ length: 1 + dice(3) }, () => dice(3) ? main[dice(main.length)] : dice(n)).filter((x, i, l) => l.indexOf(x) === i);
  const mined = c.map.mines[side === "Axis" ? "Allies" : "Axis"].length > 0;
  let best = null;
  for (let t = 0; t < tries; t += 12) {
    const jobs = Array.from({ length: 12 }, (_, i) => {
      const fresh = !best || i < 4 || t < tries / 4, g = fresh ? { ...Object.fromEntries([0, 1, 2, 3].filter(() => dice(4)).map((a) => [a, list()])), staff: dice(3) > 0, ...mined ? { sweep: true } : {} } : { ...best.goals, [dice(4)]: dice(3) || !best.goals.hold ? list() : undefined, ...dice(4) ? {} : { staff: !best.goals.staff } };
      if (fresh ? dice(2) : !dice(3)) { g.hold = Array.from({ length: 1 + dice(3) }, () => main[dice(main.length)]).filter((x, i, l) => l.indexOf(x) === i); g.ring = dice(6); }
      return { campaign, side, strategy: g, seed: seed || (best && dice(2) ? best.seed : 1 + dice(40)), options: { search: true } };
    });
    for (const [i, outcome] of (await games(jobs)).entries()) {
      const value = worth(outcome, side, attacker);
      if (!best || value > best.value) { best = { value, seed: jobs[i].seed, goals: jobs[i].strategy, outcome }; console.log(campaign, side, best.seed, t + i, JSON.stringify(best)); }
    }
    if (best.outcome.winner === side) break;
  }
  return best;
}

// the collection: orders of whole games and an index with the expected results
export const HOME = new URL("../../operation-europe-research/strategies/", import.meta.url), INDEX = new URL("index.json", HOME);
export const collection = () => existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, "utf8")) : [];
const orders = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, HOME), "utf8"));

/** Plays a recorded game by its file of orders alone. */
export function replay(name, chronicle = false) {
  let last;
  const news = [], left = (side) => last.divisions.filter((d) => d.side === side && d.x !== undefined).length;
  simulate({ ...orders(name), every: 1e6 }, (state, n) => { last = state; if (chronicle) news.push(...n); });
  return { ...last.result, date: last.date, Axis: left("Axis"), Allies: left("Allies"), ...chronicle ? { news } : {} };
}

/** Plays the jobs { campaign, side, kind, seed, strategy, idea }, writes the orders and checks that they alone repeat the game. */
async function record(jobs) {
  const played = await games(jobs.map((j) => ({ ...j, full: true }))), named = jobs.map((j) => `${j.campaign}-${j.side}-${j.kind}`.toLowerCase());
  for (const [i, { plan: file }] of played.entries()) writeFileSync(new URL(`${named[i]}.json`, HOME), `{${Object.entries(file).map(([k, v]) => k === "steps" ? `"steps":[\n${v.map((s) => JSON.stringify(s)).join(",\n")}\n]` : `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",")}}\n`);
  const repeated = await games(named.map((name) => ({ name }))), all = collection().filter((e) => !named.includes(e.name));
  for (const [i, { campaign, side, kind, seed, strategy, idea }] of jobs.entries()) {
    const { outcome } = played[i], result = repeated[i];
    if (result.winner !== outcome.winner || result.date !== outcome.date || result[side] !== outcome.own) throw new Error(`${named[i]}: the orders do not repeat the game: ${JSON.stringify([outcome, result])}`);
    all.push({ name: named[i], campaign, side, class: kind, seed, strategy, idea: idea ?? strategies[strategy]?.idea ?? general(strategy).idea, won: outcome.winner === side, hours: outcome.hours, result });
    console.log(named[i], JSON.stringify(outcome));
  }
  all.sort((a, b) => a.name < b.name ? -1 : 1);
  writeFileSync(INDEX, `[\n${all.map((e) => JSON.stringify(e)).join(",\n")}\n]\n`);
}

/** Plays the jobs { campaign, side, strategy, seed, options } in three threads; the answers stand in the order of the jobs. */
export async function games(jobs, tell = () => {}) {
  const out = [];
  let next = 0;
  await Promise.all([0, 1, 2].map(() => new Promise((done, fail) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: "strategies" });
    let i = -1;
    const more = () => { i = next++; if (i < jobs.length) w.postMessage(jobs[i]); else w.terminate().then(done); };
    w.on("message", (r) => { out[i] = r; tell(jobs[i], r); more(); });
    w.on("error", fail);
    more();
  })));
  return out;
}

if (parentPort && workerData === "strategies") parentPort.on("message", ({ campaign, side, strategy, seed, options, name, chronicle, full }) => {
  if (name) { parentPort.postMessage(replay(name, chronicle)); return; }
  const game = play(campaign, side, strategy, seed, options);
  parentPort.postMessage(full ? game : game.outcome);
});
else if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, ...a] = process.argv.slice(2);
  if (command === "play" && names.includes(a[2])) {
    const { plan: orders, outcome } = play(Number(a[0]), a[1], a[2], Number(a[3] ?? 1));
    if (a[4]) writeFileSync(a[4], JSON.stringify(orders) + "\n");
    console.log(JSON.stringify(outcome));
  } else if (command === "search") await search(Number(a[0]), a[1], Number(a[2]), Number(a[3]), Number(a[4] ?? 1));
  else if (command === "record") await record([{ campaign: Number(a[0]), side: a[1], kind: a[2], seed: Number(a[3]), strategy: a[4].startsWith("{") ? JSON.parse(a[4]) : a[4], idea: a[5] }]);
  else if (command === "classes") await record((a[0] ?? "1,2,3,4,5,6").split(",").flatMap((c) => ["Axis", "Allies"].flatMap((side) => names.map((kind) => ({ campaign: Number(c), side, kind, seed: Number(a[1] ?? 1), strategy: kind })))));
  else if (command === "replay") {
    let wrong = 0;
    await games(collection().filter((e) => e.name.includes(a[0] ?? "")), (e, r) => {
      const same = JSON.stringify(r) === JSON.stringify(e.result);
      if (!same) wrong++;
      console.log([e.name, same ? "as recorded" : `DIFFERS from ${JSON.stringify(e.result)}`, `${r.winner} win: ${r.reason}`, r.date].join("\t"));
    });
    process.exitCode = wrong ? 1 : 0;
  } else if (command === "table") {
    const campaigns = (a[1] ?? "1,2,3,4,5,6").split(",").map(Number), chosen = a[2]?.split(",") ?? names, seeds = Array.from({ length: Number(a[0]) }, (_, i) => i + 1);
    const jobs = campaigns.flatMap((campaign) => ["Axis", "Allies"].flatMap((side) => chosen.flatMap((strategy) => seeds.map((seed) => ({ campaign, side, strategy, seed })))));
    await games(jobs, (j, o) => console.log([j.campaign, j.side, j.strategy, j.seed, o.winner === j.side ? "WIN" : "loss", o.reason ?? "", o.date, `${o.hours} h`, `${o.own}:${o.enemy}`].join("\t")));
  } else { console.log(`strategies: ${names.join(", ")}`); process.exitCode = 2; }
}
