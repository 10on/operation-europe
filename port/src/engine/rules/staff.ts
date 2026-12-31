// Commands of the player between the orders: the menus City 2d1e:01c2, Tsfr 2d42:01d2, Ofcr 2d82:04c8, Rqst 32f9:0970 and Orgz 30b3:1f4e.
// Rules: docs/PLAYER_COMMANDS.md, REORGANIZATION.md, REINFORCEMENT.md. Works for the side whose turn is open (DS:0x62, see Turn.openTurn);
// the game opens these menus only while the hours to wait, DS:0x58 + side, are zero. A method that "does" returns null or why it refuses,
// and a refused command changes nothing.
import { DIV, DIVISIONS, MAX_STRENGTH, TYPES, idiv } from "./battle.ts";
import { CITIES, records, type Lot } from "./supply.ts";
import { far } from "./ai.ts";
import type { Turn } from "./turn.ts";

export type Refused =
  | "not-own-city" | "out-of-range"                                                   // City
  | "no-army" | "no-division" | "no-battalion"                                        // Tsfr
  | "no-officer" | "no-place"                                                         // Ofcr
  | "in-transit" | "no-city" | "pending" | "no-request" | "no-type" | "no-room" | "no-arm"   // Rqst
  | "no-unit" | "no-target" | "too-many" | "wrong-kind" | "over-limit" | "not-all" | "empty-unit" | "no-leader";   // Orgz

export type Request = { city: number; type: number; kind: number };
export type Kind = { kind: number; count: number; broken: number; morale: number; experience: number; fatigue: number };
export type Plan = {
  slots: [number, number];          // battalions that may be formed: in the unit, in the partner or in the garrison
  short: boolean;                   // too few free records: the slots are only as many as there were battalions
  pool: Kind[];                     // everything to be dealt out
  rest: Lot[];                      // arms of the garrison that this unit cannot use: they stay there
};

/** Supplies, fuel and food of a city to hold back for its garrison. */
const RESERVE_MOST = 60000, REQUESTS = 0x231, SIDE = 0x21A;
const CITY = CITIES[0];                                                               // a target of Orgz at or above it is a city, below it a division

export class Staff {
  readonly r: Turn;

  constructor(r: Turn) { this.r = r; }

  private get m(): Uint8Array { return this.r.m; }
  private get side(): number { return this.r.side; }
  private army(a: number): number { return 0x774 + 17 * (4 * this.side + a); }
  private unit(a: number, i: number): number { return DIVISIONS + DIV * (32 * this.side + 8 * a + i); }
  private spent(hours: number): void { this.m[0x58 + this.side] = hours; }

  // City
  cities(): number[] { return CITIES.filter((c) => this.m[c] && this.r.owner(c) === this.side); }   // 2d1e:0000

  /** 2d1e:0128: the stocks a city keeps for its garrison. */
  setReserve(city: number, ammo: number, fuel: number, food: number): Refused | null {
    if (!this.cities().includes(city)) return "not-own-city";
    const values = [ammo, fuel, food];
    if (!values.every((v) => Number.isInteger(v) && v >= 0 && v <= RESERVE_MOST)) return "out-of-range";
    values.forEach((v, i) => this.r.put(city + 0x1D + 2 * i, v));
    return null;
  }

  // Tsfr: the headquarters of the front moves to another army, division and battalion
  transferArmies(): number[] {                                                        // 2d42:009a
    return [0, 1, 2, 3].filter((a) => this.m[this.army(a) + 0x10] & 4 && this.r.underControl(this.r.headquartersOf(this.side, a)));
  }

  transferDivisions(a: number): number[] {                                            // 2d42:00d4
    return Array.from({ length: 8 }, (_, i) => this.unit(a, i)).filter((d) => this.m[d + 0x15] & 4 && this.r.underControl(d));
  }

  private leaderOf(div: number): number {                                             // 245c:0c32
    for (const q of this.r.chain(div)) if (this.m[q + 12] & 1) return q;
    return 0;
  }

  transferBattalions(div: number): number[] {                                         // 2d42:0110: the leading battalion of the present headquarters stays
    const now = this.leaderOf(this.r.me);
    return [...this.r.chain(div)].filter((q) => q !== now);
  }

  /** 2d1e:0240: one hour and more with the distance; less in the own zone and with better officers. */
  transferHours(div: number): number {
    const side = idiv(this.r.number(div), 32), now = this.r.me;
    const distance = far(this.m[now + 2], this.m[now + 3], this.m[div + 2], this.m[div + 3]);
    const pace = this.m[SIDE + 65 * side + 0x16] + this.m[this.r.w(0x6E) + 0x15];
    const scale = (this.m[0x43] & 0x7F) === 1 ? 3 : 5, way = 80 - (this.r.zone(this.m[div + 2], this.m[div + 3]) === side ? 10 : 0);
    return idiv(idiv(distance, scale) * way, pace) + 1 & 0xFF;
  }

  transfer(a: number, div: number, battalion: number): Refused | null {
    if (!this.transferArmies().includes(a)) return "no-army";
    if (!this.transferDivisions(a).includes(div)) return "no-division";
    if (!this.transferBattalions(div).includes(battalion)) return "no-battalion";
    const m = this.m, r = this.r, side = this.side, hours = this.transferHours(div);
    const old = r.chiefOf(side);
    m[0x774 + 17 * (r.number(old) >> 3) + 0x10] &= 0xFD;
    m[this.army(a) + 0x10] |= 2;
    m[r.headquartersOf(side, a) + 0x15] &= 0xFE;
    m[div + 0x15] |= 1;
    m[this.leaderOf(div) + 12] &= 0xFE;
    m[battalion + 12] |= 1;
    this.spent(hours);
    return null;
  }

  // Ofcr
  private officers(): number[] { return Array.from({ length: 20 }, (_, i) => 0x29C + 0x26C * this.side + 31 * i); }

  /** 2d82:00aa: officers free to be appointed or sent on leave. */
  candidates(): number[] {
    const m = this.m;
    return this.officers().filter((p) => m[p + 0x12] !== 0xFF && !(m[p + 0x1E] & 0x87) && !(m[p + 0x1C] & 4) && !(m[p + 0x1C] >> 3));
  }

  /** 2d82:010e. Places 0..3 are the commanders of the armies, 4 and 5 the posts 2 (operations) and 3 (intelligence). */
  appoint(officer: number, place: number): Refused | null {
    if (!this.candidates().includes(officer)) return "no-officer";
    const m = this.m, r = this.r, side = this.side;
    if (place >= 0 && place < 4) {
      if (!(m[this.army(place) + 0x10] & 4)) return "no-army";
      const before = r.leader(side, place);
      if (before) m[before + 0x1C] = 0;
      m[officer + 0x1C] = place | 4;
      r.put(0x74, r.leader(side, r.myGroup));
    } else if (place === 4 || place === 5) {
      const before = r.post(side, place - 2);
      if (before) m[before + 0x1E] &= 0xF8;
      m[officer + 0x1E] = m[officer + 0x1E] & 0xF8 | place - 2;
      r.put(0x70, r.post(side, 2));
      r.put(0x72, r.post(side, 3));
    } else return "no-place";
    return null;
  }

  /** 2d82:0412: leave of 1..10 days. */
  rest(officer: number, days: number): Refused | null {
    if (!this.candidates().includes(officer)) return "no-officer";
    if (!Number.isInteger(days) || days < 1 || days > 10) return "out-of-range";
    this.m[officer + 0x1C] = days + 1 << 3;
    return null;
  }

  /** 2d82:003c: armies that may be given to the computer and taken back. */
  autonomyArmies(): number[] { return this.transferArmies(); }

  toggleAutonomy(a: number): Refused | null {
    if (!this.autonomyArmies().includes(a)) return "no-army";
    this.m[this.army(a) + 0x10] ^= 8;
    return null;
  }

  // Rqst: applications to the supreme command, kinds 0 supplies, 1 battalion, 2 regiment
  private record(kind: number): number { return REQUESTS + 65 * this.side + 4 * kind; }

  requests(): { pending: (Request | null)[]; delivery: (Request & { hours: number }) | null } {
    const read = (a: number): Request => ({ city: this.r.w(a), type: this.m[a + 2], kind: this.m[a + 3] }), now = 0x142 + 13 * this.side;
    return {
      pending: [0, 1, 2].map((k) => this.m[this.record(k) + 3] === 0xFF ? null : read(this.record(k))),
      delivery: this.m[now + 3] === 0xFF ? null : { ...read(now), hours: this.m[now + 4] },
    };
  }

  /** What the menu refuses before anything else, 32f9:0970. */
  private closed(kind: number): Refused | null {
    if (this.m[0x142 + 13 * this.side + 3] === kind) return "in-transit";
    return kind !== 2 && this.cities().length === 0 ? "no-city" : null;
  }

  private free(kind: number): Refused | null { return this.closed(kind) ?? (this.m[this.record(kind) + 3] === 0xFF ? null : "pending"); }

  private apply(city: number, type: number, kind: number): null {                     // 32f9:00a2
    const a = this.record(kind);
    this.r.put(a, city);
    this.m[a + 2] = type;
    this.m[a + 3] = kind;
    this.spent(1);
    return null;
  }

  /** Takes back an application that has not been approved; a formation waiting for its regiment is dissolved. Costs no time. */
  cancelRequest(kind: number): Refused | null {
    const no = this.closed(kind);
    if (no) return no;
    if (kind < 0 || kind > 2 || this.m[this.record(kind) + 3] === 0xFF) return "no-request";
    if (kind === 2) {
      this.freeDivisions();
      this.freeBattalions();
    }
    this.m[this.record(kind) + 3] = 0xFF;
    return null;
  }

  requestSupplies(city: number): Refused | null {
    const no = this.free(0);
    if (no) return no;
    if (!this.cities().includes(city)) return "not-own-city";
    return this.apply(city, 0xFF, 0);
  }

  battalionTypes(): number[] {                                                        // 32f9:03b6, 245c:10a2: arm by arm
    return Array.from({ length: 8 }, (_, arm) => this.r.available(this.side, arm)).flat();
  }

  requestBattalion(type: number, city: number): Refused | null {
    const no = this.free(1);
    if (no) return no;
    if (!this.battalionTypes().includes(type)) return "no-type";
    if (!this.cities().includes(city)) return "not-own-city";
    return this.apply(city, type, 1);
  }

  /** 245c:154e: records of divisions that can take a new regiment; like the game it wipes them. */
  private freeDivisions(): number[] {
    const out: number[] = [];
    for (let a = 0; a < 4; a++) {
      if (!(this.m[this.army(a) + 0x10] & 4)) continue;
      for (let i = 0; i < 8; i++) {
        const div = this.unit(a, i);
        if (this.m[div + 0x15] & 0x54) continue;
        this.r.put(div, 0);
        this.m[div + 2] = this.m[div + 3] = 0xFF;
        this.r.clearOrders(div, 3);
        this.m[div + 0x15] = 0;
        out.push(div);
      }
    }
    return out;
  }

  /** 245c:14d2: free battalion records of the side, wiped; `keep` are the flags that do not count as use (8 = in formation). */
  private freeBattalions(keep = 8): number[] {
    return records(this.side).filter((q) => {
      if (this.m[q + 12] & 0x3C & ~keep) return false;
      this.r.put(q, 0);
      this.r.put(q + 3, 0);
      this.m.fill(0, q + 9, q + 13);
      return true;
    });
  }

  /** 32f9:0780: where a new regiment can be formed (the menu wipes the free records when it opens), or why not. */
  regimentChoices(): { divisions: number[]; battalions: number } | Refused {
    const no = this.free(2);
    if (no) return no;
    const divisions = this.freeDivisions();
    const battalions = divisions.length ? this.freeBattalions().length : 0;
    return battalions ? { divisions, battalions } : "no-room";
  }

  /** The arm (the player's choice 0..3 of a line division: infantry, mechanized, armor, tanks) makes the battalions at once. */
  requestRegiment(div: number, arm = 0): Refused | null {
    const choices = this.regimentChoices();
    if (typeof choices === "string") return choices;
    if (!choices.divisions.includes(div)) return "no-room";
    const m = this.m, r = this.r, g = r.number(div) & 7;
    if (g < 6 && !(Number.isInteger(arm) && arm >= 0 && arm <= 3)) return "no-arm";
    const wish = g < 6 ? arm : g === 6 ? 4 : 5, most = m[0x3128 + g], extra = 6 * (5 - m[0x4B]) & 0xFFFF;
    const battalions = this.freeBattalions();
    m[div + 0x15] = 8;
    for (let i = 0; i < most; i++) {
      if (r.rng.random(most) === 0 && i >= 2 || i >= battalions.length) break;
      const q = battalions[i];
      r.drawBattalion(q, wish, r.rng.random(2), extra);
      m[q + 9] = r.rng.random(80);
      m[q + 10] = r.rng.random(80);
      m[q + 11] = r.rng.random(30);
      m[q + 12] = 8;
    }
    r.save();
    return this.apply(0, wish, 2);
  }

  // Orgz
  orgUnits(): number[] { return this.r.candidates(this.side); }                       // 30b3:0bd2

  /** Who the unit can be reorganized with: own cities around or below it, and neighbouring units of the same kind. */
  orgTargets(div: number): { cities: number[]; partners: number[] } {
    const x = this.m[div + 2], y = this.m[div + 3], cities: number[] = [];
    for (const [a, b] of [...this.r.around(div), [x, y]]) {
      const c = this.r.cityAt(a, b);
      if (c && this.r.owner(c) === this.side) cities.push(c);
    }
    return { cities, partners: this.r.partners(div) };
  }

  private orgRefusal(div: number, target: number): Refused | null {
    if (!this.orgUnits().includes(div)) return "no-unit";
    const { cities, partners } = this.orgTargets(div);
    return (target >= CITY ? cities : partners).includes(target) ? null : "no-target";
  }

  /** What Orgz shows after both sides are chosen (30b3:14e6, 156c). Like the game it wipes the free battalion records. */
  orgPlan(div: number, target: number): Plan | Refused {
    const no = this.orgRefusal(div, target);
    if (no) return no;
    const r = this.r, city = target >= CITY ? target : 0, other = city ? 0 : target;
    const { table, rest } = r.pool(div, city, other);
    const broken = new Map<number, number>();
    const damaged = (kind: number, n: number): void => { broken.set(kind, (broken.get(kind) ?? 0) + n & 0xFFFF); };
    for (const d of [div, other]) if (d) for (const q of r.chain(d)) damaged(this.m[q + 2], r.w(q + 5));
    if (city) for (let q = city + 0x25; q < city + 0x43; q += 5) if (r.w(q + 1) && table.has(this.m[q])) damaged(this.m[q], r.w(q + 3));
    const present = [[...r.chain(div)].length, other ? [...r.chain(other)].length : 0];
    let slots: [number, number] = [r.slots(div), other ? r.slots(other) : 6 - rest.length];
    const short = this.freeBattalions(0).length + present[0] + present[1] < slots[0] + (other ? slots[1] : 0);
    if (short) slots = [present[0], other ? present[1] : slots[1]];
    const pool = [...table].map(([kind, [count, morale, experience, fatigue]]) => ({ kind, count, broken: broken.get(kind) ?? 0, morale, experience, fatigue }));
    return { slots, short, pool, rest };
  }

  /** The most of a kind that one battalion takes: three times as much in a garrison. */
  orgLimit(kind: number, garrison: boolean): number {
    return this.r.w(MAX_STRENGTH + 2 * this.m[TYPES + 13 * kind + 4]) * (garrison ? 3 : 1) & 0xFFFF;
  }

  /** The order in which `lots` stand in the unit afterwards (245c:03ac sorts by arm): indices of the lots that are not empty. */
  orgOrder(lots: Lot[]): number[] {
    const arm = (i: number): number => this.m[TYPES + 13 * lots[i][0] + 4];
    return lots.map((_, i) => i).filter((i) => lots[i][1]).sort((a, b) => arm(a) - arm(b));
  }

  /** 30b3:1b4e: deals everything out; `first` is for the unit, `second` for the partner or the garrison, as [type, number].
   * `leaders` are the places (see orgOrder) of the headquarters battalions of the unit and of the partner. */
  reorganize(div: number, target: number, first: Lot[], second: Lot[], leaders: [number, number] = [0, 0]): Refused | null {
    const plan = this.orgPlan(div, target);
    if (typeof plan === "string") return plan;
    const garrison = target >= CITY, parts = [first, second];
    if (first.length > plan.slots[0] || second.length > plan.slots[1]) return "too-many";
    const left = new Map(plan.pool.map((k) => [k.kind, k.count]));
    for (const [side, lots] of parts.entries()) {
      for (const [kind, n] of lots) {
        if (!n) continue;
        if (!left.has(kind)) return "wrong-kind";
        if (!Number.isInteger(n) || n < 0 || n > this.orgLimit(kind, garrison && side === 1)) return "over-limit";
        left.set(kind, left.get(kind)! - n);
      }
    }
    if ([...left.values()].some((n) => n !== 0)) return "not-all";
    if (!first.some((l) => l[1]) || !garrison && !second.some((l) => l[1])) return "empty-unit";
    const units = garrison ? [div] : [div, target];
    if (units.some((_, i) => !(leaders[i] >= 0 && leaders[i] < this.orgOrder(parts[i]).length))) return "no-leader";
    this.r.reorganize(div, first, second, garrison ? target : 0, garrison ? 0 : target);
    units.forEach((unit, i) => { this.m[[...this.r.chain(unit)][leaders[i]] + 12] |= 1; });
    this.spent(1);
    return null;
  }

  /** The window of supplies after a reorganization (30b3:05b8): `amount` > 0 moves supply 0 ammo, 1 fuel or 2 food from the partner or
   * city to the unit, < 0 the other way; the game moves 1, 10 or 100 at a press. Stops at the full load and at what there is. */
  moveSupplies(div: number, target: number, supply: number, amount: number): Refused | null {
    if (!(supply >= 0 && supply < 3) || !Number.isInteger(amount)) return "out-of-range";
    const garrison = target >= CITY, mine = div + 6 + 2 * supply, theirs = target + (garrison ? 0x17 : 6) + 2 * supply;
    const from = amount > 0 ? theirs : mine, to = amount > 0 ? mine : theirs;
    const most = amount > 0 ? this.r.need(div)[supply] : garrison ? RESERVE_MOST : this.r.need(target)[supply];
    const n = Math.min(Math.abs(amount), this.r.w(from), most - this.r.w(to) & 0xFFFF);   // unsigned: a unit already over its load takes more
    this.r.put(from, this.r.w(from) - n);
    this.r.put(to, this.r.w(to) + n);
    return null;
  }
}
