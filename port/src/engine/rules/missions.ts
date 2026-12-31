// The player's orders of the air force (menu Air, 33b2:10da) and of the special forces (menu SpFc, 34d5:0b26); rules/air.ts carries them out.
// new Missions(turn) works for the side whose turn is open (DS:0x62, 0x64 and the officers DS:0x6E..0x72, as Turn.openTurn leaves them).
// A plan... function asks the game's advisor: it returns a refusal, or the terms of the mission, and nothing is ordered before confirm().
// Rules: docs/PLAYER_COMMANDS.md. Checked against the code of the game: tools/check-missions.mjs.
import { DIV, DIVISIONS, MAP, idiv, type Cell } from "./battle.ts";
import { CITIES, records } from "./supply.ts";
import type { Turn } from "./turn.ts";

const STRIKE = 0x23, AIRBORNE = 0x29, SUPPLY = 0x31, SPECIAL = 0x3D;                 // parts of the record of a side
const BOMBERS = 0xC, TRANSPORTS = 0xE, PARATROOPS = 0x14, SUPERIORITY = 0x16;
const STRIKE_PLANES = 0xA0DE;                                                        // 3 x (least, random span) planes of a strike
const ASSIGNED = 0xCCBE, SPENT = 0x58, READY = 0x10;                                 // READY: a record set aside for the airdrop
const LOAD = 30, PLANE_CARGO = 3000, MISSION_PLANES = 20, AIRLIFT_PLANES = 60;

export type MissionKind = "recon" | "cut" | "sabotage" | "raid" | "assassinate";
export type Target = { kind: "city" | "division"; at: number; x: number; y: number };   // at: the address of the record
export type AirRefusal = "ordered" | "no-bombers" | "no-superiority" | "few-bombers" | "crews-not-ready" | "advised-against"
  | "no-paratroopers" | "no-transports" | "no-regiments" | "no-battalions" | "no-troops" | "over-limit" | "nothing-loaded"
  | "bad-hours" | "hostile-city" | "bad-terrain" | "daylight";
export type AgentRefusal = "ordered" | "bad-target" | "leader-unfit" | "not-persuaded" | "no-courage" | "reluctant";
/** raised: the advisor asks for more time and the hours are changed; hurried: he promises to try and they stay. */
export type Plan<R = AirRefusal> = { refusal: R } | { refusal: null; hours: number; planes: number; note: "raised" | "hurried" | null; confirm(): void };
export type Muster = { refusal: AirRefusal } | { refusal: null; divisions: { division: number; slot: number; most: number }[]; battalions: number; men: number; type: number };

// a mission: base hours, divisor of the leadership, most that it saves; codes for a city and for a division
const MISSIONS: Record<MissionKind, { hours: number; by: number; most: number; city?: number; division?: number }> = {
  recon: { hours: 4, by: 40, most: 3, city: 6, division: 7 },                        // 34d5:0840
  cut: { hours: 10, by: 30, most: 9, city: 3, division: 4 },                         // 34d5:0414
  sabotage: { hours: 11, by: 24, most: 10, city: 2 },                                // 34d5:0252
  raid: { hours: 12, by: 19, most: 11, city: 0, division: 1 },                       // 34d5:0008
  assassinate: { hours: 13, by: 24, most: 12, division: 5 },                         // 34d5:0668
};
const KINDS = Object.keys(MISSIONS) as MissionKind[];

export class Missions {
  readonly r: Turn;
  constructor(r: Turn) { this.r = r; }

  private get side(): number { return this.r.m[0x62]; }
  private get record(): number { return this.r.w(0x64); }
  private spend(): void { this.r.m[SPENT + this.side] = 1; }
  private random(n: number): number { const v = this.r.rng.random(n); this.r.save(); return v; }
  /** The average of a field of two officers of the staff; post 1..3. */
  private staff(a: number, b: number, field: number): number {
    return (this.r.m[this.r.w(0x6E + 2 * (a - 1)) + field] + this.r.m[this.r.w(0x6E + 2 * (b - 1)) + field]) >> 1;
  }

  // ---- Air Strike
  strike(): { bombers: number; order: { x: number; y: number; planes: number; hours: number } | null } {
    const r = this.r, t = this.record + STRIKE, planes = r.w(t + 2);
    return { bombers: r.w(this.record + BOMBERS), order: planes ? { x: r.m[t], y: r.m[t + 1], planes, hours: r.m[t + 4] } : null };
  }

  cancelStrike(): void { this.r.put(this.record + STRIKE + 2, 0); }

  /** scale: 0 carpet bombing, 1 attack sortie, 2 strafing. */
  planStrike(x: number, y: number, scale: number): Plan {                            // 33b2:05b0
    const r = this.r, rec = this.record;
    if (r.w(rec + STRIKE + 2)) return { refusal: "ordered" };
    if (!r.w(rec + BOMBERS)) return { refusal: "no-bombers" };
    const refusal = this.objection((r.m[MAP + x + 40 * y] & 15) === 1, scale);
    if (refusal) { this.spend(); return { refusal }; }                               // an objection takes the hour
    const delay = this.random(r.m[0x4B] + 1);                                        // 33b2:04b2
    const hours = delay + Math.trunc((129 - this.staff(3, 1, 0x13)) / 30) - (r.night() ? 0 : 1) - scale + 3 & 0xFF;
    const planes = Math.min(r.w(rec + BOMBERS), r.m[STRIKE_PLANES + 2 * scale] + this.random(r.m[STRIKE_PLANES + 2 * scale + 1]));
    return {
      refusal: null, hours, planes, note: null,
      confirm: () => {
        r.m.set([x, y], rec + STRIKE);
        r.put(rec + STRIKE + 2, planes);
        r.m.set([hours, hours + 6], rec + STRIKE + 4);
        this.spend();
      },
    };
  }

  /** 33b2:016a: the first thing the advisor of the air force has against the strike. The draws are made only where the game makes them. */
  private objection(city: boolean, scale: number): AirRefusal | null {
    const r = this.r, a = r.m[this.record + SUPERIORITY], b = r.w(this.record + BOMBERS);
    const charm = this.staff(3, 1, 0x14), experience = this.staff(3, 1, 0x1B);
    const below = (span: number, base: number): boolean => charm < this.random(span) + base;
    const green = (base: number, most: number): boolean => below(20, base) && experience < most;
    const c = city ? 1 : 0;
    if (scale === 0) {
      if (a < [51, 31][c]) return "no-superiority";
      if (b < [40, 20][c]) return "few-bombers";
      if (green([40, 30][c], 30)) return "crews-not-ready";
    } else {
      const [superior, few, enough, most] = [[[50, 10, 60, 30], [60, 10, 75, 20]], [[20, 3, 40, 15], [30, 5, 50, 30]]][scale - 1][c];
      if (a < 11 && below(10, superior)) return "no-superiority";
      if (b < few && below(10, enough)) return "few-bombers";
      if (green(30, most)) return "crews-not-ready";
    }
    return this.random([[2, 3], [4, 5], [6, 7]][scale][c]) ? null : "advised-against";
  }

  // ---- Paratroopers
  drop(): { transports: number; paratroops: number; order: { x: number; y: number; men: number; planes: number; hours: number } | null } {
    const r = this.r, t = this.record + AIRBORNE, planes = r.w(t + 4);
    return { transports: this.transports(), paratroops: r.w(this.record + PARATROOPS),
      order: planes ? { x: r.m[t], y: r.m[t + 1], men: r.w(t + 2), planes, hours: r.m[t + 6] } : null };
  }

  transports(): number {                                                             // 33b2:0096: not taken by a drop or an airlift
    const r = this.r, rec = this.record;
    return Math.max(r.w(rec + TRANSPORTS) - (r.w(rec + SUPPLY + 8) + r.w(rec + AIRBORNE + 4) & 0xFFFF), 0);
  }

  private paratroopType(): number {                                                  // 33b2:078e: 0xFF when the nation has none
    const m = this.r.m;
    for (let t = 0; t <= 0x9D; t++) if (m[0x3332 + 13 * t + 0xC] & 1 && m[0x3332 + 13 * t + 2] & m[0x13E + this.side]) return t;
    return 0xFF;
  }

  private noParatroops(): boolean { return this.paratroopType() === 0xFF || !this.r.w(this.record + PARATROOPS); }

  /** 245c:154e with the mark 0x10: the free divisions of the living armies, emptied on the way. */
  private freeDivisions(): number[] {
    const r = this.r, m = r.m, found: number[] = [];
    for (let d = 0; d < 32; d++) {
      const div = DIVISIONS + DIV * (32 * this.side + d);
      if (!(m[0x784 + 17 * (4 * this.side + idiv(d, 8))] & 4) || d % 8 > 5 || m[div + 0x15] & 0x4C) continue;
      r.put(div, 0);
      m[div + 2] = m[div + 3] = 0xFF;
      r.clearOrders(div, 3);
      m[div + 0x15] = 0;
      found.push(div);
    }
    return found;
  }

  /** 245c:14d2 with the mark 0x10: the free battalion records, emptied on the way. */
  private freeBattalions(): number[] {
    const r = this.r, found: number[] = [];
    for (const q of records(this.side)) {
      if (r.m[q + 0xC] & 0x2C) continue;
      r.put(q, 0);
      r.put(q + 3, 0);
      r.m.fill(0, q + 9, q + 0xD);
      found.push(q);
    }
    return found;
  }

  /** Gives back what has been set aside for a drop (the game does it when a menu of the composition is left). */
  disband(): void {
    this.freeDivisions();
    this.freeBattalions();
  }

  cancelDrop(): AirRefusal | null {                                                  // 33b2:0b28, "Cancel airdrop?"
    if (this.noParatroops()) return "no-paratroopers";
    if (!this.r.w(this.record + AIRBORNE + 4)) return null;
    this.disband();
    this.r.put(this.record + AIRBORNE + 4, 0);
    return null;
  }

  /** The first step of a drop: what may be formed. Then compose(), then planDrop(). */
  muster(): Muster {                                                                 // 33b2:0b28, 07d8
    const r = this.r;
    if (this.noParatroops()) return { refusal: "no-paratroopers" };
    if (r.w(this.record + AIRBORNE + 4)) return { refusal: "ordered" };
    if (!this.transports()) return { refusal: "no-transports" };
    const units = this.freeDivisions();
    if (!units.length) return { refusal: "no-regiments" };
    const free = this.freeBattalions().length;
    if (!free) return { refusal: "no-battalions" };
    return {
      refusal: null, battalions: free, men: r.w(this.record + PARATROOPS), type: this.paratroopType(),
      divisions: units.map((division) => ({ division, slot: r.number(division) % 8, most: Math.min(free & 0xFF, r.m[0x3128 + r.number(division) % 8]) })),
    };
  }

  /** men[i]: soldiers of the i-th battalion; post: which of them holds the command post. On a refusal nothing stays set aside. */
  compose(division: number, men: number[], post: number): AirRefusal | null {        // 33b2:07d8, 06ca, 06de, 077a
    const r = this.r, m = r.m;
    if (!this.freeDivisions().includes(division)) return "no-regiments";
    m[division + 0x15] = READY;
    const free = this.freeBattalions(), most = Math.min(free.length & 0xFF, m[0x3128 + r.number(division) % 8]), type = this.paratroopType();
    const chosen = free.slice(0, most);
    for (const q of chosen) { m[q + 2] = type; r.put(q + 3, 0); r.put(q + 5, 0); }
    r.put(ASSIGNED, 0);
    const room = this.transports() * LOAD;
    let assigned = 0, refusal: AirRefusal | null = men.length > chosen.length ? "over-limit" : null;
    for (let i = 0; !refusal && i < men.length; i++) {
      const limit = Math.min(room - assigned & 0xFFFF, r.w(this.record + PARATROOPS), r.w(0x3130));
      if (men[i] < 0 || men[i] > limit) refusal = "over-limit";
      else if (men[i]) { r.put(chosen[i] + 3, men[i]); m[chosen[i] + 0xC] = READY; assigned += men[i]; r.put(ASSIGNED, assigned); }
    }
    if (!refusal && (!assigned || !men[post])) refusal = "no-troops";
    if (refusal) { this.disband(); return refusal; }
    m[chosen[post] + 0xC] |= 1;
    return null;
  }

  /** May the troops or the cargo be sent to the cell? 33b2:00bc */
  landing(x: number, y: number): "hostile-city" | "bad-terrain" | null {
    const r = this.r, land = r.m[MAP + x + 40 * y] & 15;
    if (land === 1) return r.owner(r.cityAt(x, y)) === this.side ? null : "hostile-city";
    return land === 5 || land === 6 || land === 8 || land === 10 ? "bad-terrain" : null;
  }

  /** After compose(). hours: 6..24 until the drop. A declined or refused plan leaves the composed division set aside, as in the game. */
  planDrop(x: number, y: number, hours: number): Plan {                              // 33b2:095a, 0a70
    const r = this.r, rec = this.record, men = r.w(ASSIGNED);
    const bad = this.landing(x, y) ?? (hours < 6 || hours > 24 ? "bad-hours" : null);
    if (bad) return { refusal: bad };
    const least = Math.min(Math.max(idiv(men, 300) + this.random(r.m[0x4B] + 2) - idiv(this.staff(3, 1, 0x13), 30) + 6, 6), 24);
    const terms = this.terms(hours, least, 20, 95);
    if (!terms) return { refusal: "daylight" };
    const planes = idiv(men + LOAD - 1, LOAD);
    return {
      refusal: null, planes, ...terms,
      confirm: () => {
        r.m.set([x, y], rec + AIRBORNE);
        r.put(rec + AIRBORNE + 2, men);
        r.put(rec + AIRBORNE + 4, planes);
        r.m.set([terms.hours, terms.hours + 6], rec + AIRBORNE + 6);
        this.spend();
      },
    };
  }

  /** The end of 095a and 0c7a: too short a notice, or an arrival by daylight (8..16). null: refused, the hour is gone. */
  private terms(hours: number, least: number, span: number, base: number): { hours: number; note: "raised" | "hurried" | null } | null {
    const r = this.r, charm = this.staff(3, 1, 0x14);
    if (hours < least) return charm < base - this.random(span) ? { hours: least, note: "raised" } : { hours, note: "hurried" };
    const arrival = (r.m[0x47] + hours) % 24;
    if (arrival >= 8 && arrival <= 16 && charm < 60 - this.random(20)) { this.spend(); return null; }
    return { hours, note: null };
  }

  // ---- Cargo Drop
  airlift(): { transports: number; stock: [number, number, number]; order: { x: number; y: number; cargo: [number, number, number]; planes: number; hours: number } | null } {
    const r = this.r, rec = this.record, t = rec + SUPPLY, planes = r.w(t + 8);
    return { transports: this.transports(), stock: [r.w(rec), r.w(rec + 2), r.w(rec + 4)],
      order: planes ? { x: r.m[t], y: r.m[t + 1], cargo: [r.w(t + 2), r.w(t + 4), r.w(t + 6)], planes, hours: r.m[t + 10] } : null };
  }

  cancelAirlift(): void { this.r.put(this.record + SUPPLY + 8, 0); }

  /** The most of ammunition, fuel and food, each asked after the ones before it; left: planes not yet loaded. */
  cargoLimits(ammunition = 0, fuel = 0, food = 0): { most: [number, number, number]; planes: number; left: number } {
    let left = Math.min(this.transports(), AIRLIFT_PLANES);
    const planes = left, most = [ammunition, fuel, food].map((amount, i) => {
      const top = Math.min(this.r.w(this.record + 2 * i), Math.min(left, MISSION_PLANES) * PLANE_CARGO);
      left -= idiv(amount + PLANE_CARGO - 1, PLANE_CARGO);
      return top;
    }) as [number, number, number];
    return { most, planes, left };
  }

  /** hours: 1..24 until the planes start. */
  planAirlift(ammunition: number, fuel: number, food: number, x: number, y: number, hours: number): Plan {   // 33b2:0e20
    const r = this.r, rec = this.record;
    if (r.w(rec + SUPPLY + 8)) return { refusal: "ordered" };
    if (!this.transports()) return { refusal: "no-transports" };
    const cargo = [ammunition, fuel, food], { most, planes: free, left } = this.cargoLimits(ammunition, fuel, food);
    if (cargo.some((v, i) => v < 0 || v > most[i])) return { refusal: "over-limit" };
    if (!(ammunition + fuel + food & 0xFFFF)) return { refusal: "nothing-loaded" };
    const bad = this.landing(x, y) ?? (hours < 1 || hours > 24 ? "bad-hours" : null);
    if (bad) return { refusal: bad };
    const planes = free - left;
    let least = Math.min(planes - idiv(this.staff(3, 1, 0x13), 30) + 3 & 0xFFFF, 24);       // 33b2:0c7a
    if (least === 1) least = 2;
    const terms = this.terms(hours, least, 30, 90);
    if (!terms) return { refusal: "daylight" };
    return {
      refusal: null, planes, ...terms,
      confirm: () => {
        r.m.set([x, y], rec + SUPPLY);
        cargo.forEach((v, i) => r.put(rec + SUPPLY + 2 + 2 * i, v));
        r.put(rec + SUPPLY + 8, planes);
        r.m.set([terms.hours, terms.hours + 6], rec + SUPPLY + 10);
        this.spend();
      },
    };
  }

  // ---- SpFc
  mission(): { kind: MissionKind; target: number; city: boolean; hours: number } | null {
    const r = this.r, a = this.record + SPECIAL, code = r.m[a + 2];
    const kind = KINDS.find((k) => MISSIONS[k].city === code || MISSIONS[k].division === code);
    return kind ? { kind, target: r.w(a), city: MISSIONS[kind].city === code, hours: r.m[a + 3] } : null;
  }

  cancelMission(): void { this.r.m[this.record + SPECIAL + 2] = 0xFF; }

  /** What the game offers on a cell, in its order: an enemy city, then a seen enemy division. */
  targetsAt(kind: MissionKind, x: number, y: number): Target[] {
    const r = this.r, found: Target[] = [], city = r.cityAt(x, y), div = r.divisionAt(x, y);
    if (MISSIONS[kind].city !== undefined && city && r.owner(city) !== this.side) found.push({ kind: "city", at: city, x, y });
    if (MISSIONS[kind].division !== undefined && div && idiv(r.number(div), 32) !== this.side && r.seen(div)) found.push({ kind: "division", at: div, x, y });
    return found;
  }

  targets(kind: MissionKind): Target[] {
    const cells: Cell[] = [], m = this.r.m;
    for (const c of CITIES) if (m[c]) cells.push([m[c + 0x15], m[c + 0x16]]);
    for (let d = DIVISIONS; d < DIVISIONS + 64 * DIV; d += DIV) if (m[d + 0x15] & 4 && m[d + 2] < 40 && m[d + 3] < 40) cells.push([m[d + 2], m[d + 3]]);
    const all = new Map(cells.flatMap(([x, y]) => this.targetsAt(kind, x, y)).map((t) => [t.at, t]));
    return [...all.values()];
  }

  /** The lieutenant's answer. A refusal of his takes the hour; declining his terms costs nothing, and asking again draws again. */
  planMission(kind: MissionKind, target: number): Plan<AgentRefusal> {
    const r = this.r, rec = this.record, job = MISSIONS[kind];
    if (r.m[rec + SPECIAL + 2] !== 0xFF) return { refusal: "ordered" };
    const found = this.targets(kind).find((t) => t.at === target);
    if (!found) return { refusal: "bad-target" };
    const lead = this.staff(2, 1, 0x13), charm = this.staff(2, 1, 0x14), bravery = this.staff(2, 1, 0x15), experience = this.staff(2, 1, 0x1B);   // 34d5:0a82
    const refusal = lead < this.random(31) + 50 ? "leader-unfit"
      : charm < this.random(21) + 30 && experience < this.random(21) + 20 ? "not-persuaded"
      : bravery < this.random(21) + 40 ? "no-courage"
      : kind !== "recon" && !this.random(5) ? "reluctant" : null;
    if (refusal) { this.spend(); return { refusal }; }
    const saved = Math.min(idiv(lead, job.by) - r.m[0x4B] + 5 & 0xFFFF, job.most);
    const hours = job.most + 1 - saved + (r.zone(found.x, found.y) !== this.side ? 1 : 0);
    return {
      refusal: null, hours, planes: 0, note: null,
      confirm: () => {
        r.put(rec + SPECIAL, target);
        r.m[rec + SPECIAL + 2] = found.kind === "city" ? job.city! : job.division!;
        r.m[rec + SPECIAL + 3] = hours;
        this.spend();
      },
    };
  }
}
