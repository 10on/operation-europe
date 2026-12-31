// A game in progress: the rules (rules/turn.ts) on their memory, the commands of a player and the state as plain objects.
// The page and the tools use only this file. Nothing here is guessed: what the rules of the game do not cover yet is listed in DESIGN.md.
import { GameRng } from "./rules/rng.ts";
import { Turn, type Report } from "./rules/turn.ts";
import { Battlefield, type SavedBattle } from "./battlefield.ts";
import { Commands, type Answer, type Command, type Desk, type Planned, type Reorganization } from "./commands.ts";
import { A, SIDES, SIZE, prepare, scenarioMemory, type Constant } from "./start.ts";
import type { Campaign, Fields, Side, Stock, Tables } from "./types.ts";

export const WEATHER = ["Clear", "Cloudy", "Rain", "Snow", "Fog", "Stormy"];
export const ORDERS = ["go", "attack city", "attack unit", "defend", "lay mines", "sweep mines", "build bridge", "blow bridge", "load in city", "load from unit",
  "repair in city", "repair from unit", "follow", "rest"];
export const REASONS = ["the commander has fallen", "no army is left", "the cities are taken", "the last day has come"];

export type Rules = { tables: Tables; constants: Constant[]; fields?: Fields };      // fields: the grounds of the battles; without them every battle is automatic
export type Options = { human?: Side[]; difficulty?: number; seed?: number; weather?: string; watched?: boolean; mapBattles?: boolean };     // weather: stays so to the end, for checks; watched: see rules/air.ts; mapBattles: see Turn.onMap
export type Order = { division: number; kind: string; x?: number; y?: number; target?: number };

export type UnitState = { type: number; name: string; arm: string; number: number; broken: number; morale: number; experience: number; fatigue: number };
export type DivisionState = {
  id: number; side: Side; army: number; number: number; headquarters: boolean; status: "on the map" | "arrives later" | "in the air"; x?: number; y?: number;
  stock: Stock; supplied: Stock; order: { kind: string; x?: number; y?: number; target?: number; hours: number } | null; seen: boolean; inTouch: boolean; battalions: UnitState[];
};
export type CityState = { name: string; x: number; y: number; owner: Side; size: number; stock: Stock; reserve: Stock; endurance: [number, number]; garrison: { type: number; name: string; arm: string; number: number }[] };
export type ArmyState = { army: number; free: boolean; goals: ({ kind: string; x: number; y: number } | null)[] };
export type State = {
  campaign: number; date: string; hour: number; weather: string; terrain: string[]; mines: { x: number; y: number }[]; cities: CityState[]; divisions: DivisionState[];
  sides: Record<Side, { store: Stock; aircraft: number; transports: number; paratroops: number; armies: ArmyState[]; commander: string; headquarters: number | null; waits: number; planned: Planned[] }>;
  result: { winner: Side; reason: string } | null;
};
export type News = { when: string; kind: "arrived" | "lost" | "city" | "battle" | "weather" | "result" | "refused" | "scene"; text: string; side?: Side; division?: number; x?: number; y?: number };
export type Saved = { format: 1; campaign: number; weather: string | null; begun: boolean; watched?: boolean; mapBattles?: { contact: boolean }; memory: string; battle?: { before: Look; field: SavedBattle | null; memory: string } };
/** The window of the exchange of supplies: `most` can be loaded, `least` (0 or less) given away; `share` is what the officers would move. */
export type Exchange = { division: number; city?: number; partner?: number; have: Stock; theirs: Stock; full: Stock; least: Stock; most: Stock; share: Stock };
type Look = { divisions: number[]; cities: number[]; weather: number };

const KEPT: [number, number][] = [[0x42, 0x2f96], [0xc6f4, 0xc6f8]];     // 0x2F90..0x2F95: the window of the map, bombs and landings depend on it
const KEPT_IN_BATTLE: [number, number][] = [[0x2f96, 0x2fd2], [0x3c90, 0x3ddc], [0xcf00, 0xd380], [0xe600, 0xe970]];     // lists, grid, bunkers, field, records, garrison
const AT_DIVISION = [2, 9, 11, 12], REST = 13;
// what the menu of the game offers, by the place of a division in its army: 0..5, 6 engineers, 7 supply, and to a whole army (PLAYER_COMMANDS.md)
const FIGHT = [0, 1, 2, 3, 7, 8, 9, 12, 13], ENGINEERS = [0, 4, 5, 6, 7, 8, 9, 12, 13], SUPPLY = [0, 8, 9, 10, 11, 12, 13], ARMY = [0, 8, 9, 12, 13];
const NO_ANSWER = "There is no connection with the division.", GOALS = ["occupy", "defend", "move"];
const HEX = "0123456789abcdef";

export class Play {
  readonly memory: Uint8Array;
  readonly campaign: Campaign;
  private readonly rules: Rules;
  private readonly turnRules: Turn;
  private readonly fixed: string | null;
  private begun = false;
  private before: Look | null = null;                           // set while a battle waits for the player
  /** Supplies a player has to share out before the division acts, see `trade`; it is not saved, a loaded game comes to it again. */
  exchange: Exchange | null = null;
  /** The battle a player leads; null when there is none or nobody has decided yet (see `offers`). */
  battle: Battlefield | null = null;

  constructor(campaign: Campaign, rules: Rules, memory: Uint8Array, fixed: string | null = null, watched = false, mapBattles = false) {
    this.campaign = campaign; this.rules = rules; this.memory = memory; this.fixed = fixed;
    const turn = this.turnRules = new Turn(memory);
    turn.watched = watched;
    if (mapBattles) {
      if (!rules.fields) throw new Error("Battles on the map need their fields.");
      turn.onMap = () => this.unled();
    }
    turn.costs = (kind) => Uint8Array.from(rules.tables.moveCost[WEATHER[kind]].flat());
    turn.pause = !!rules.fields;
    if (fixed !== null) turn.weather = () => turn;
  }

  static start(c: Campaign, rules: Rules, options: Options = {}): Play {
    const { human = [], difficulty = 2, seed = 1, weather = null, watched = false, mapBattles = false } = options;
    if (weather !== null && !WEATHER.includes(weather)) throw new Error(`There is no weather ${weather}; it may be ${WEATHER.join(", ")}.`);
    const m = scenarioMemory(c, rules.constants), rng = new GameRng();
    rng.srand(seed);
    prepare(m, rng, { human, difficulty });
    if (weather !== null && weather !== c.weather.start) {
      m[A.weather] = WEATHER.indexOf(weather);
      m.set(rules.tables.moveCost[weather].flat(), A.moveCost);
    }
    for (let i = 0; i < 4; i++) m[0xc6f4 + i] = rng.state >>> 8 * i;
    return new Play(c, rules, m, weather, watched, mapBattles).ready();
  }

  private ready(): this {                                       // the very first turn may belong to a player already
    if (this.asks) { this.turnRules.openTurn(); this.turnRules.save(); this.begun = true; }
    return this;
  }

  // saving
  private dump(ranges: [number, number][]): string {
    let text = "";
    for (const [from, to] of ranges) for (let a = from; a < to; a++) text += HEX[this.memory[a] >> 4] + HEX[this.memory[a] & 15];
    return text;
  }

  save(): Saved {
    const battle = this.before && { before: this.before, field: this.battle && this.battle.save(), memory: this.dump(KEPT_IN_BATTLE) };
    return { format: 1, campaign: this.campaign.id, weather: this.fixed, begun: this.begun, watched: this.turnRules.watched, ...this.turnRules.onMap ? { mapBattles: { contact: this.turnRules.lastContact } } : {}, memory: this.dump(KEPT), ...battle ? { battle } : {} };
  }

  static load(c: Campaign, rules: Rules, saved: Saved): Play {
    const m = scenarioMemory(c, rules.constants), { battle } = saved;
    const fits = (text: string, ranges: [number, number][]) => typeof text === "string" && text.length === 2 * ranges.reduce((n, [from, to]) => n + to - from, 0) && !/[^0-9a-f]/.test(text);
    if (saved.format !== 1 || saved.campaign !== c.id || !fits(saved.memory, KEPT) || battle && !(rules.fields && fits(battle.memory, KEPT_IN_BATTLE))) throw new Error("This is not a saved game of the campaign.");
    const put = (text: string, ranges: [number, number][]) => { let i = 0; for (const [from, to] of ranges) for (let a = from; a < to; a++, i += 2) m[a] = parseInt(text.slice(i, i + 2), 16); };
    put(saved.memory, KEPT);
    if (battle) put(battle.memory, KEPT_IN_BATTLE);
    const play = new Play(c, rules, m, saved.weather, saved.watched === true, !!saved.mapBattles);
    play.turnRules.lastContact = saved.mapBattles?.contact === true;
    play.begun = saved.begun;
    if (battle) {
      play.before = battle.before;
      if (battle.field) play.battle = Battlefield.load(m, rules.tables, battle.field);
    }
    return play;
  }

  // time
  /** The side whose player may give orders now, or null: once an hour, when the division of the Army Commander has its turn and the player does not wait. */
  get asks(): Side | null {
    const r = this.turnRules, n = r.m[A.order + r.m[A.turn]], side = n >> 5;
    return !this.before && !this.exchange && !this.result && r.w(A.human + 2 * side) === 1 && !r.m[A.wait + side] && r.armyDivision(side) === A.divisions + SIZE.division * n ? SIDES[side] : null;
  }

  /** The turn of one division; an hour has 64 of them. */
  step(): News[] {
    const news: News[] = [];
    if (this.result) return news;
    if (this.before) throw new Error("A battle waits for its commander.");
    if (this.exchange) throw new Error("The supplies have to be shared out.");
    this.exchange = this.ahead();
    return this.exchange ? news : this.act();
  }

  private act(): News[] {
    const news: News[] = [], r = this.turnRules, before = this.look();
    if (!this.begun) r.openTurn();
    this.begun = false;
    const report = r.closeTurn();
    r.save();
    if (report.waits) { this.before = before; return news; }
    this.tell(before, report, news);
    this.ready();                                               // what the game does before its menu opens
    this.scenes(news);
    return news;
  }

  /** Goes on to the next moment when a player may give orders, or for `steps` divisions, or to the end of the game. */
  advance(steps = Infinity): News[] {
    const news: News[] = [];
    do news.push(...this.step()); while (--steps > 0 && !this.result && !this.asks && !this.before && !this.exchange);
    return news;
  }

  /** The player sees it coming: when the next division is his and will load in this turn, the turn is tried on a copy of the memory. */
  private ahead(): Exchange | null {
    const r = this.turnRules, n = r.m[A.order + r.m[A.turn]], d = A.divisions + SIZE.division * n;
    if (r.w(A.human + 2 * (n >> 5)) !== 1 || ![r.m[d + 0x0e], r.m[d + 0x12]].some((kind) => kind === 8 || kind === 9)) return null;
    const t = new Turn(Uint8Array.from(this.memory)), stock = ([ammunition, fuel, food]: number[]): Stock => ({ ammunition, fuel, food });
    t.rng.state = r.rng.state; t.costs = r.costs; t.weather = this.fixed === null ? t.weather : () => t; t.watched = r.watched; t.pause = r.pause;
    let found: Exchange | null = null;
    t.deal = ({ division, city, other }) => {
      const at = city ? city + 0x17 : other + 6, i3 = [0, 1, 2], have = i3.map((i) => t.w(division + 6 + 2 * i)), theirs = i3.map((i) => t.w(at + 2 * i));
      const full = t.need(division), room = city ? [60000, 60000, 60000] : t.need(other), copy = new Turn(Uint8Array.from(t.m)).transfer(division, city, other);
      found = { division: n, ...city ? { city: (city - A.cities) / SIZE.city } : { partner: (other - A.divisions) / SIZE.division }, have: stock(have), theirs: stock(theirs), full: stock(full),
        least: stock(i3.map((i) => -Math.max(Math.min(have[i], room[i] - theirs[i]), 0))), most: stock(i3.map((i) => Math.max(Math.min(full[i] - have[i], theirs[i]), 0))),
        share: stock(i3.map((i) => copy.w(division + 6 + 2 * i) - have[i])) };
      return null;
    };
    if (!this.begun) t.openTurn();
    t.closeTurn();
    return found;
  }

  /** Shares the supplies out: what goes to the division, less than 0 is given away; null leaves it to the officers. Then the division has its turn. */
  trade(amounts: Partial<Stock> | null): News[] {
    if (!this.exchange) throw new Error("There is nothing to share out.");
    const list = amounts && [amounts.ammunition ?? 0, amounts.fuel ?? 0, amounts.food ?? 0];
    if (list && !list.every(Number.isInteger)) throw new Error("Supplies are whole numbers.");
    this.exchange = null;
    this.turnRules.deal = () => list;
    try { return this.act(); } finally { this.turnRules.deal = () => null; }
  }

  // battles
  /** The sides whose players may lead the battle that is about to begin; empty when there is nothing to decide. */
  get offers(): Side[] { return this.before && !this.battle ? this.turnRules.commanders().filter((c) => c.asked).map((c) => SIDES[c.side]) : []; }

  /** The cell of the battle that waits or is being fought. */
  get battlePlace(): { x: number; y: number } | null { const [x, y] = this.turnRules.here; return this.before && { x, y }; }

  /** Who of them leads it himself. With nobody the battle is over at once, and the answer is its news; else see `battle`. */
  lead(sides: Side[]): News[] {
    const offers = this.offers, r = this.turnRules;
    if (!offers.length) throw new Error("There is no battle to lead.");
    if (sides.some((s) => !offers.includes(s))) throw new Error("This side cannot lead the battle.");
    r.leads = (side) => sides.includes(SIDES[side]);
    if (!sides.length) { r.wage(); r.save(); return this.afterBattle(); }
    r.command();
    r.save();
    this.battle = Battlefield.begin(this.memory, this.rules.tables, this.rules.fields!, sides);
    return [];
  }

  /** A battle on the map that the computer leads for both sides. */
  private unled(): void {
    const r = this.turnRules;
    r.save();
    const b = Battlefield.begin(this.memory, this.rules.tables, this.rules.fields!, []);
    b.fight();
    while (b.go());
    b.rules.save();
    r.rng.state = b.rules.rng.state;
  }

  /** Leaves the field of a finished battle: the campaign goes on. */
  leaveBattle(): News[] {
    if (this.battle?.phase !== "over") throw new Error("The battle is not over.");
    this.battle.rules.save();
    this.turnRules.rng.state = this.battle.rules.rng.state;
    return this.afterBattle();
  }

  private afterBattle(): News[] {
    const news: News[] = [], report = this.turnRules.endBattle(), before = this.before!;
    this.turnRules.save();
    this.before = this.battle = null;
    this.tell(before, report, news);
    this.ready();
    this.scenes(news);
    return news;
  }

  get result(): { winner: Side; reason: string } | null {
    const win = this.turnRules.winner();
    return win && { winner: SIDES[win[0]], reason: REASONS[win[1]] };
  }

  // commands
  /** The orders the game offers to a division. */
  kinds(division: number): string[] { return ((division & 7) === 6 ? ENGINEERS : (division & 7) === 7 ? SUPPLY : FIGHT).map((k) => ORDERS[k]); }

  /** Gives an order to a division; the answer is why it is refused, or null. */
  order(o: Order): string | null {
    const why = this.refusal(o);
    if (!why) { this.give(o.division, o); this.turnRules.save(); }
    return why;
  }

  /** One order to all divisions of an army (1..4) that can hear it. */
  orderArmy(army: number, o: Omit<Order, "division">): string | null {
    const r = this.turnRules, side = this.asks, kind = ORDERS.indexOf(o.kind), head = this.head(army);
    if (!side) return "It is not the time for orders.";
    if (head === null) return "There is no connection with the army.";
    if (!ARMY.includes(kind)) return "A whole army cannot do this.";
    const why = this.mine(head) ?? (kind === REST ? null : this.place(head, kind, o));
    if (why) return why;
    for (let n = head & 0xf8; n < (head & 0xf8) + 8; n++) {
      const d = A.divisions + SIZE.division * n;
      if (r.alive(d) && r.underControl(d) && !(AT_DIVISION.includes(kind) && n === o.target)) this.give(n, kind === REST ? { kind: o.kind } : o);
    }
    r.save();
    return null;
  }

  private give(division: number, o: Omit<Order, "division">): void {
    const r = this.turnRules, d = A.divisions + SIZE.division * division, kind = ORDERS.indexOf(o.kind);
    if (AT_DIVISION.includes(kind)) r.give(d, kind, A.divisions + SIZE.division * o.target!);
    else r.give(d, kind, 0, kind === REST && o.x === undefined ? r.cell(d) : [o.x!, o.y!]);
    r.m[d + 0x14] = 0;
  }

  /** The division stops: it has no order any more. */
  cancel(division: number): string | null {
    const why = this.mine(division);
    if (!why) this.turnRules.clearOrders(A.divisions + SIZE.division * division, 3);
    return why;
  }

  private mine(division: number): string | null {
    const r = this.turnRules, side = this.asks, d = A.divisions + SIZE.division * division;
    if (!side) return "It is not the time for orders.";
    if (!(Number.isInteger(division) && division >= 0 && division < 64) || SIDES[division >> 5] !== side) return "This is not your division.";
    if (!r.alive(d)) return "The division is not on the map.";
    if (!r.underControl(d)) return NO_ANSWER;
    if (r.m[r.armyOf(d) + 0x10] & 8) return "The army acts on its own.";
    return null;
  }

  /** Why the order is refused, or null. */
  refusal(o: Order): string | null {
    const kind = ORDERS.indexOf(o.kind), why = this.mine(o.division);
    if (why) return why;
    if (kind < 0) return `There is no order ${o.kind}.`;
    if (!this.kinds(o.division).includes(o.kind)) return "This division cannot do that.";
    if (kind === REST && o.x === undefined) return null;
    if ((kind === 10 || kind === 11) && !this.turnRules.machines(A.divisions + SIZE.division * o.division, 6)) return "The division has no repair battalion.";
    return this.place(o.division, kind, o);
  }

  /** What has to be on the target cell, 2c23:03c0. The game asks neither for fuel nor for a way to the cell. */
  private place(division: number, kind: number, o: Omit<Order, "division">): string | null {
    const r = this.turnRules, own = division >> 5;
    if (AT_DIVISION.includes(kind)) {
      const t = A.divisions + SIZE.division * o.target!, theirs = o.target! >> 5 !== own;
      if (!(Number.isInteger(o.target) && o.target! >= 0 && o.target! < 64) || !r.alive(t) || theirs && !r.seen(t)) return "There is no such division on the map.";
      if (o.target === division && kind !== 11) return "The division cannot do this with itself.";
      if (theirs !== (kind === 2)) return kind === 2 ? "This division is ours." : "This is a division of the enemy.";
      return theirs || r.underControl(t) ? null : NO_ANSWER;
    }
    const { width, height } = this.campaign.map, x = o.x!, y = o.y!;
    if (!(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height)) return "The place is outside the map.";
    const land = r.land(x, y), city = r.cityAt(x, y), theirs = !!city && r.owner(city) !== own;
    if (kind === 0) return land ? null : "Nobody can go there.";
    if (kind === 1) return theirs ? null : city ? "The city is ours." : "There is no city.";
    if (kind === 3 || kind === REST) return theirs ? "The enemy holds the city." : null;
    if (kind === 4) return r.mines(x, y, own) ? "Our mines are there already." : [0, 1, 5, 10].includes(land) ? "Mines cannot be laid there." : null;
    if (kind === 5) return r.mines(x, y, own) ? null : "We know of no mines there.";
    if (kind === 6) return land === 5 ? null : "A bridge is built over a river.";
    if (kind === 7) return land === 10 ? null : "There is no bridge.";
    return city ? theirs ? "The enemy holds the city." : null : "There is no city.";
  }

  /** The headquarters of an army of the player, if it can be reached. */
  private head(army: number): number | null {
    const r = this.turnRules, side = SIDES.indexOf(this.asks!);
    if (side < 0 || !(Number.isInteger(army) && army >= 1 && army <= 4) || !(r.m[A.armies + SIZE.army * (4 * side + army - 1) + 16] & 4)) return null;
    const d = r.headquartersOf(side, army - 1);
    return d && r.underControl(d) ? (d - A.divisions) / SIZE.division : null;
  }

  /** The army acts on its own, or no longer (2d82:003c). */
  letGo(army: number, free: boolean): string | null {
    const head = this.head(army);
    if (head === null) return "There is no connection with the army.";
    const a = this.turnRules.armyOf(A.divisions + SIZE.division * head) + 0x10;
    this.memory[a] = this.memory[a] & 0xf7 | (free ? 8 : 0);
    return null;
  }

  /** One of the four goals of an army that acts on its own; without a cell the goal is removed (2c23:0044). */
  goal(army: number, slot: number, cell?: { x: number; y: number }): string | null {
    const r = this.turnRules, head = this.head(army), { width, height } = this.campaign.map;
    if (head === null) return "There is no connection with the army.";
    const a = r.armyOf(A.divisions + SIZE.division * head);
    if (!(r.m[a + 0x10] & 8)) return "The army does not act on its own.";
    if (!(Number.isInteger(slot) && slot >= 0 && slot < 4)) return "An army has four goals.";
    if (cell) {
      const { x, y } = cell;
      if (!(x >= 0 && y >= 0 && x < width && y < height)) return "The place is outside the map.";
      const city = r.cityAt(x, y);
      if (!city && !r.land(x, y)) return "Nobody can go there.";
      r.m.set([x, y, city ? r.owner(city) === head >> 5 ? 1 : 0 : 2], a + 4 * slot);
    } else r.m[a + 4 * slot + 2] = 0xff;
    for (let n = head & 0xf8; n < (head & 0xf8) + 8; n++) r.clearOrders(A.divisions + SIZE.division * n, 3);
    r.save();
    return null;
  }

  /** Hours of march to every cell the division can get to, as the ground is now: cost of the cells by the shortest way / speed. Where it cannot go there is nothing. */
  hours(division: number): Map<string, number> {
    const r = this.turnRules, d = A.divisions + SIZE.division * division, own = division >> 5, speed = r.speed(d), found = new Map<string, number>();
    if (!r.alive(d) || !speed || !r.canMove(d)) return found;
    const cost = new Map([[r.cell(d).join(), 0]]), open = [r.cell(d)];
    while (open.length) {
      open.sort((a, b) => cost.get(b.join())! - cost.get(a.join())!);
      const at = open.pop()!, sum = cost.get(at.join())!;
      if (found.has(at.join())) continue;
      found.set(at.join(), sum / speed);
      const city = r.cityAt(...at);
      if (sum && ((r.sideAt(...at) === 1 - own && r.seen(r.divisionAt(...at))) || city && r.owner(city) !== own)) continue;      // the enemy stands there: no way through
      for (const c of r.aroundCell(...at)) {
        const step = r.land(...c) ? r.entryCost(c[0], c[1], d, own) : 0xff, known = cost.get(c.join());
        if (step !== 0xff && (known === undefined || sum + step < known)) { cost.set(c.join(), sum + step); open.push(c); }
      }
    }
    return found;
  }

  /** Several hours without orders, 1 to 24. */
  wait(hours: number): void {
    const side = this.asks;
    if (!side) throw new Error("It is not the time for orders.");
    if (!(Number.isInteger(hours) && hours >= 1 && hours <= 24)) throw new Error("One can wait from 1 to 24 hours.");
    this.memory[A.wait + SIDES.indexOf(side)] = hours;
  }

  /** The player breaks off his wait: he is asked in the next turn of his Army Commander (2389:0ba8, a key during the wait). */
  interrupt(side: Side): void { this.memory[A.wait + SIDES.indexOf(side)] = 0; }

  /** The other menus (commands.ts), for the side whose player gives orders now. */
  get desk(): Desk | null { return this.asks && this.commands.desk(); }
  get commands(): Commands { return new Commands(this.turnRules, this.rules.tables); }

  /** Asks for a command. Without confirm() of the answer nothing is ordered, but a refusal of an adviser takes the hour. */
  consider(c: Command): Answer { return this.asks ? this.commands.consider(c) : { refusal: "It is not the time for orders." }; }

  /** Gives a command at once; the answer is why it is refused, or null. */
  command(c: Command): string | null { const a = this.consider(c); return a.refusal === null ? a.confirm() : a.refusal; }

  reorganization(division: number, partner: { city: number } | { division: number }): Reorganization | string { return this.asks ? this.commands.reorganization(division, partner) : "It is not the time for orders."; }

  // the state
  /** Everything, or only what a side knows: its own divisions, seen divisions of the enemy, its own stocks and known mines. */
  state(viewer: Side | null = null): State {
    const s = this.whole(viewer === null ? 0xc0 : viewer === "Axis" ? 0x40 : 0x80);
    if (viewer === null) return s;
    const none = { fuel: 0, ammunition: 0, food: 0 }, enemy = viewer === "Axis" ? "Allies" : "Axis";
    s.divisions = s.divisions.filter((d) => d.side === viewer || d.seen).map((d) => d.side === viewer ? d : { ...d, headquarters: false, order: null, stock: none, supplied: none });   // 1c45:07ac marks only our own headquarters
    s.cities = s.cities.map((c) => c.owner === viewer ? c : { ...c, stock: none, reserve: none, garrison: [] });
    s.sides[enemy] = { store: none, aircraft: 0, transports: 0, paratroops: 0, armies: [], commander: "", headquarters: null, waits: 0, planned: [] };
    return s;
  }

  private whole(mines: number): State {
    const r = this.turnRules, m = r.m, { units } = this.rules.tables;
    const two = (n: number) => String(n).padStart(2, "0");
    const name = (a: number) => { let s = ""; for (let i = a; m[i]; i++) s += String.fromCharCode(m[i]); return s; };
    const stock = (a: number): Stock => ({ ammunition: r.w(a), fuel: r.w(a + 2), food: r.w(a + 4) });
    const supplied = (d: number): Stock => {                     // in percent of the full load of the division
      const [ammunition, fuel, food] = r.need(d).map((n, i) => n ? Math.min(Math.floor(100 * r.w(d + 6 + 2 * i) / n), 100) : 100);
      return { ammunition, fuel, food };
    };
    const unit = (type: number) => ({ type, name: units[type].name, arm: units[type].arm });
    const cities: CityState[] = [], divisions: DivisionState[] = [];
    for (let i = 0; i < 21; i++) {
      const c = A.cities + SIZE.city * i;
      if (!m[c]) continue;
      const garrison = [];
      for (let g = c + 0x25; g < c + 0x43; g += 5) if (m[g] !== 0xff && r.w(g + 1)) garrison.push({ ...unit(m[g]), number: r.w(g + 1) });
      cities.push({ name: name(c), x: m[c + 0x15], y: m[c + 0x16], owner: SIDES[r.owner(c)], size: m[c + 0x43] & 15, stock: stock(c + 0x17), reserve: stock(c + 0x1d), endurance: [m[c + 0x23], m[c + 0x24]], garrison });
    }
    for (let id = 0; id < 64; id++) {
      const d = A.divisions + SIZE.division * id, flags = m[d + 0x15], here = !!(flags & 4);
      if (!(flags & 0x54) || !r.w(d)) continue;
      const kind = m[d + 0x0e], at = kind === 0xff || !here ? null : r.target(d);
      divisions.push({
        id, side: SIDES[id >> 5], army: (id >> 3 & 3) + 1, number: (id & 7) + 1, headquarters: !!(flags & 1),
        status: here ? "on the map" : flags & 0x40 ? "arrives later" : "in the air", ...(here ? { x: m[d + 2], y: m[d + 3] } : {}), stock: stock(d + 6), supplied: supplied(d),
        order: at && { kind: ORDERS[kind], x: at[0], y: at[1], ...(AT_DIVISION.includes(kind) ? { target: (r.w(d + 0x0c) - A.divisions) / SIZE.division } : {}), hours: m[d + 0x0f] },
        seen: here && r.seen(d), inTouch: here && r.underControl(d),
        battalions: r.battalions(d).map((q) => ({ ...unit(m[q + 2]), number: r.w(q + 3), broken: r.w(q + 5), morale: m[q + 9], experience: m[q + 10], fatigue: m[q + 11] })),
      });
    }
    const side = (s: number) => {
      const a = A.sideRecord + SIZE.side * s, chief = r.post(s, 1);
      return { store: stock(a), aircraft: r.w(a + 0x0c), transports: r.w(a + 0x0e), paratroops: r.w(a + 0x14), armies: [1, 2, 3, 4].map((army) => ({ army, p: A.armies + SIZE.army * (4 * s + army - 1) })).filter(({ p }) => m[p + 16] & 4).map(({ army, p }) => ({
          army, free: !!(m[p + 16] & 8), goals: [p, p + 4, p + 8, p + 12].map((g) => m[g + 2] < 3 ? { kind: GOALS[m[g + 2]], x: m[g], y: m[g + 1] } : null) })),
        commander: chief ? name(chief) : "", headquarters: ((d) => d ? (d - A.divisions) / SIZE.division : null)(r.armyDivision(s)), waits: m[A.wait + s], planned: this.commands.planned(s) };
    };
    const { width, height } = this.campaign.map, cells = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => m[A.map + x + 40 * y]));
    return { campaign: this.campaign.id, date: `${1940 + m[A.year]}-${two(m[A.month])}-${two(m[A.day])}`, hour: m[A.hour], weather: WEATHER[m[A.weather]],
      terrain: cells.map((row) => row.map((v) => (v & 15).toString(16)).join("")), mines: cells.flatMap((row, y) => row.flatMap((v, x) => v & mines ? [{ x, y }] : [])),
      cities, divisions, sides: { Axis: side(0), Allies: side(1) }, result: this.result };
  }

  /** The date and the hour as the news have them. */
  when(): string {
    const m = this.memory, two = (n: number) => String(n).padStart(2, "0");
    return `${1940 + m[A.year]}-${two(m[A.month])}-${two(m[A.day])} ${two(m[A.hour])}:00`;
  }

  // the journal
  private look(): Look {
    const m = this.memory, r = this.turnRules;
    return {
      divisions: Array.from({ length: 64 }, (_, i) => m[A.divisions + SIZE.division * i + 0x15] & 4),
      cities: Array.from({ length: 21 }, (_, i) => m[A.cities + SIZE.city * i] ? r.owner(A.cities + SIZE.city * i) : -1),
      weather: m[A.weather],
    };
  }

  /** What came to a player's Army Commander by chance. */
  private scenes(all: News[]): void {
    const TEXT = { party: "A party at headquarters: the regiment is rested and in high spirits", "bad party": "A party at headquarters got out of hand: the regiment is rested, but its morale has fallen", visitor: "A visitor has encouraged the Army Commander: his abilities have grown" };
    for (const { side, what } of this.turnRules.happened.splice(0)) all.push({ when: this.when(), kind: "scene", text: TEXT[what], side: SIDES[side] });
  }

  private tell(before: Look, report: Report, all: News[]): void {
    const now = this.look(), m = this.memory, news: Omit<News, "when">[] = [];
    const who = (n: number) => `${SIDES[n >> 5]} ${(n >> 3 & 3) + 1}/${(n & 7) + 1}`;
    const place = (n: number) => { const d = A.divisions + SIZE.division * n; return { side: SIDES[n >> 5], division: n, x: m[d + 2], y: m[d + 3] }; };
    if (now.weather !== before.weather) news.push({ kind: "weather", text: `The weather: ${WEATHER[now.weather]}` });
    if (report.battle) {
      const { at: [x, y], winner } = report.battle;
      news.push({ kind: "battle", text: `Battle: ${who(report.division)} attacks, ${winner === null ? "nobody wins" : `the ${SIDES[winner]} win`}`, side: SIDES[report.division >> 5], division: report.division, x, y });
    }
    now.divisions.forEach((here, n) => {
      if (here && !before.divisions[n]) news.push({ kind: "arrived", text: `${who(n)} has arrived`, ...place(n) });
      if (!here && before.divisions[n]) news.push({ kind: "lost", text: `${who(n)} is no more`, ...place(n) });
    });
    now.cities.forEach((owner, i) => {
      const c = A.cities + SIZE.city * i;
      if (owner !== before.cities[i]) news.push({ kind: "city", text: `${this.campaign.cities[i].name} is held by the ${SIDES[owner]}`, side: SIDES[owner], x: m[c + 0x15], y: m[c + 0x16] });
    });
    const end = this.result;
    if (end) news.push({ kind: "result", text: `The ${end.winner} win: ${end.reason}`, side: end.winner });
    all.push(...news.map((n) => ({ when: this.when(), ...n })));
  }
}
