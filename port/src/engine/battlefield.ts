// A battle that a player leads himself: the rules (rules/field.ts) as plain objects and commands, like play.ts for the campaign.
import { Field, type Command, type Refusal } from "./rules/field.ts";
import { CELL_X, CELL_Y, GARRISON, LISTS, ROUND, WINNER } from "./rules/battle.ts";
import { TICKS } from "./rules/tactics.ts";
import { A, SIDES, SIZE } from "./start.ts";
import type { Fields, Side, Tables } from "./types.ts";

export type Phase = "placing" | "fighting" | "over";
export type BattalionState = {
  id: number; side: Side; division: number | null; type: number; name: string; arm: string; number: number; broken: number; morale: number; experience: number; fatigue: number;
  x: number | null; y: number | null; leads: boolean; seen: boolean; obeys: boolean; order: { kind: string; x: number; y: number; target: number | null } | null;
};
export type BattleState = {
  phase: Phase; round: number; tick: number; x: number; y: number; attacker: Side; led: Side[]; ground: string[];
  bunkers: { x: number; y: number; strength: number }[]; battalions: BattalionState[]; stock: { division: number | null; ammunition: number; fuel: number }[];
};
export type Shot = { from: { x: number; y: number }; to: { x: number; y: number }; lost: number };
export type Line = { round: number; tick: number; text: string };
export type SavedBattle = { phase: Phase; ticks: number; led: Side[]; log: Line[] };

const TEXT: Record<Refusal, string> = {
  "cannot-move": "The battalion cannot go there.", "no-target": "This is not an enemy.", "nobody-there": "No enemy is seen there.",
  "no-way-out": "The battalion cannot leave there.", "no-retreat": "There is no way out for this division.",
};
const ORDERS = ["move", "attack", "blitz", "withdraw", "defend"];

export class Battlefield {
  readonly rules: Field;
  readonly led: Side[];
  phase: Phase = "placing";
  shots: Shot[] = [];                                            // of the last call of go()
  log: Line[] = [];                                              // what the players who lead the battle have seen, from its beginning
  private readonly tables: Tables;

  constructor(memory: Uint8Array, tables: Tables, led: Side[]) { this.rules = new Field(memory); this.tables = tables; this.led = led; }

  /** The field of the map cell; the computer places its divisions up to the first one of a player (the attacker is the first, 3af1:0fa0), the others wait beside the field. */
  static begin(memory: Uint8Array, tables: Tables, fields: Fields, led: Side[]): Battlefield {
    const b = new Battlefield(memory, tables, led), r = b.rules, rows = fields.fields[fields.map[memory[CELL_Y]][memory[CELL_X]]];
    r.prepareField([...rows.join("")].map((c) => parseInt(c, 16)));
    for (const d of r.fighting()) { if (r.byPlayer(d)) break; r.deployDivision(d); }
    r.save();
    return b;
  }

  static load(memory: Uint8Array, tables: Tables, saved: SavedBattle): Battlefield {
    const b = new Battlefield(memory, tables, saved.led);
    b.phase = saved.phase; b.log = [...saved.log]; b.rules.ticks = saved.ticks;
    return b;
  }

  save(): SavedBattle { this.rules.save(); return { phase: this.phase, ticks: this.rules.ticks, led: this.led, log: this.log }; }

  private own(id: number): string | null {
    const r = this.rules, all = [...r.fighting()].flatMap((d) => [...r.chain(d)]);
    if (this.phase === "over") return "The battle is over.";
    return all.includes(id) && r.byPlayer(r.divisionOf(id)) ? null : "This is not your battalion.";
  }

  // before the battle
  /** Where a battalion may stand at the beginning; its own place counts as free. */
  places(id: number): { x: number; y: number }[] {
    const r = this.rules;
    if (this.phase !== "placing" || this.own(id)) return [];
    const own = r.at(id), found: { x: number; y: number }[] = [];
    for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) if (r.mayStand(x, y, id) && !(own[0] === x && own[1] === y)) found.push({ x, y });
    return found;
  }

  place(id: number, x: number, y: number): string | null {
    const why = this.own(id);
    if (why || this.phase !== "placing") return why ?? "The battle has begun.";
    if (!this.places(id).some((p) => p.x === x && p.y === y)) return "The battalion cannot stand there.";
    this.rules.position(id, x, y);
    this.rules.save();
    return null;
  }

  /** The computer places those that have no place yet, the player's first, then its own when the player attacks. */
  placeRest(): void {
    if (this.phase === "placing") { for (const d of this.rules.fighting()) this.rules.deployDivision(d); this.rules.save(); }
  }

  fight(): void {
    if (this.phase !== "placing") return;
    this.placeRest();
    this.rules.beginBattle();
    this.rules.beginRound();                                       // the computer decides before the player's menu opens (3673:15e4)
    this.phase = "fighting";
  }

  // orders
  order(id: number, kind: Command, x = 0, y = 0): string | null {
    const why = this.own(id), r = this.rules;
    if (why) return why;
    if (this.phase !== "fighting") return "The battle has not begun.";
    if (!r.alive(id)) return "The battalion is not on the field.";
    if (!r.obeys(id)) return "The division has not arrived yet.";
    const no = r.tell(id, kind, x, y);
    r.save();
    return no && TEXT[no];
  }

  /** Cells of the edge through which a battalion may leave. */
  waysOut(id: number): { x: number; y: number }[] { return this.phase === "fighting" && !this.own(id) && this.rules.obeys(id) ? this.rules.waysOut(id).map(([x, y]) => ({ x, y })) : []; }

  /** The orders the battalion may get now: something has to be there to shoot at, and a way out to leave. */
  kinds(id: number): Command[] {
    if (this.phase !== "fighting" || this.own(id) || !this.rules.obeys(id)) return [];
    const r = this.rules, side = r.side(id), foe = [...r.fighting()].some((d) => r.sideOf(d) !== side && [...r.chain(d)].some((q) => r.alive(q) && r.seen(q)));
    const walls = side === r.sideOf(r.w(LISTS)) && r.m[0x3DBE] !== 0xFF;
    return ["move", ...foe || walls ? ["attack"] : [], "blitz", "defend", ...r.waysOut(id).length ? ["withdraw"] : []] as Command[];
  }

  // time
  /** Some ticks, or to the end of the round; false when the battle is over. */
  go(ticks = TICKS): boolean {
    const r = this.rules, side = (q: number) => this.led.includes(SIDES[r.side(q)]);
    this.shots = [];
    for (; ticks > 0 && this.phase === "fighting"; ticks--) {
      const before = r.shots.length, all = [...r.fighting()].flatMap((d) => [...r.chain(d)].map((q) => ({ q, name: this.name(q, d), own: side(q), seen: r.seen(q), alive: r.alive(q), men: r.w(q + 3) })));
      const stood = new Map(all.map(({ q }) => [q, r.at(q)])), round = r.m[ROUND] + 1, tick = Math.max(r.ticks, 0) + 1;
      const say = (text: string) => { this.log.push({ round, tick, text }); }, name = (q: number) => all.find((t) => t.q === q)!.name;
      if (!r.advance()) this.phase = "over";
      for (const [q, t, lost] of r.shots.slice(before)) {
        const from = stood.get(q), to = t ? stood.get(t) : r.goal(q);
        if (from && to && from[0] < 14 && to[0] < 14 && (side(q) || r.seen(q))) this.shots.push({ from: { x: from[0], y: from[1] }, to: { x: to[0], y: to[1] }, lost });
        if (!lost || !(side(q) || t && side(t))) continue;
        const who = side(q) || r.seen(q) ? name(q) : "Somebody";
        say(t ? `${who} fires at ${name(t)}: ${lost} lost` : `${who} fires at a bunker: its walls lose ${lost}`);
      }
      const hit = new Set(r.shots.slice(before).map(([, t]) => t));
      for (const u of all) {
        const men = r.w(u.q + 3);
        if (!u.alive || !(u.own || r.seen(u.q))) continue;
        if (!u.own && !u.seen) say(`${u.name} is seen`);
        if (men < u.men && !hit.has(u.q)) say(`${u.name} walks into mines: ${u.men - men} lost`);
        if (!men) say(`${u.name} is destroyed`);
        else if (this.phase === "fighting" && !r.alive(u.q)) say(`${u.name} leaves the field`);
      }
      if (this.phase === "over") say(r.m[WINNER] === 0xFF ? "The battle ends, nobody wins" : `The battle ends, the ${SIDES[r.m[WINNER]]} win`);
      r.shots.length = 0;
      if (r.ticks < 0) { if (this.phase === "fighting") r.beginRound(); break; }      // a round is over: time for orders
    }
    return this.phase === "fighting";
  }

  private name(q: number, d: number): string {
    const n = this.rules.number(d);
    return `${d === GARRISON ? "Garrison" : `${SIDES[n >> 5]} ${(n >> 3 & 3) + 1}-${(n & 7) + 1}`} ${this.tables.units[this.rules.m[q + 2]].name}`;
  }

  // the state
  /** What the players who lead the battle see; `all` shows everything. */
  state(all = false): BattleState {
    const r = this.rules, m = r.m, battalions: BattalionState[] = [], stock: BattleState["stock"] = [];
    const label = (d: number) => d === GARRISON ? null : (d - A.divisions) / SIZE.division;
    for (const d of r.fighting()) {
      const own = r.byPlayer(d) || all;
      if (own) stock.push({ division: label(d), ammunition: r.w(d + 6), fuel: r.w(d + 8) });
      for (const q of r.chain(d)) {
        const [x, y] = r.at(q), here = x < 14, unit = this.tables.units[m[q + 2]], aim = r.aimed(q) ? r.aim(q) : 0;
        if (this.phase !== "placing" && !r.alive(q) || !own && !(here && r.seen(q))) continue;
        const to = here && own && this.phase === "fighting" ? aim ? r.at(aim) : [m[r.rec(q) + 5], m[r.rec(q) + 6]] : null;
        battalions.push({
          id: q, side: SIDES[r.side(q)], division: label(d), type: m[q + 2], name: unit.name, arm: unit.arm, number: r.w(q + 3), broken: r.w(q + 5), morale: m[q + 9], experience: m[q + 10],
          fatigue: m[q + 11], x: here ? x : null, y: here ? y : null, leads: !!(m[q + 12] & 1), seen: r.seen(q), obeys: this.phase === "fighting" && r.obeys(q),
          order: to && ORDERS[r.order(q)] ? { kind: ORDERS[r.order(q)], x: to[0], y: to[1], target: aim || null } : null,
        });
      }
    }
    const bunkers = [];
    for (let p = 0x3DBE; p < 0x3DBE + 30 && m[p] !== 0xFF; p += 3) bunkers.push({ x: m[p], y: m[p + 1], strength: m[p + 2] });
    const ground = Array.from({ length: 14 }, (_, y) => Array.from({ length: 14 }, (_, x) => r.land(x, y).toString(16)).join(""));
    return { phase: this.phase, round: Math.min(m[ROUND] + 1, 10), tick: Math.max(r.ticks, 0), x: m[CELL_X], y: m[CELL_Y], attacker: SIDES[r.sideOf(r.w(LISTS))], led: this.led, ground, bunkers, battalions, stock };
  }
}
