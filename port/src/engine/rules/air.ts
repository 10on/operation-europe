// The air force and the agents' missions of every hour, 1f43:1452 and 1e8e:0ae4 (scripts/air_model.py). Rules: docs/AIR.md.
// new Air(dgroup).airHour() is the air strike, airborne landing and air supply of both sides, specialHour() the missions of the agents.
import { DIV, MAP, idiv } from "./battle.ts";
import { Orders } from "./orders.ts";

const SIDE = 0xC756;                                                                 // side whose air force is at work
const VIEW = 0x2F90, VIEWER = 0x2F91, VIEW_X = 0x2F92, VIEW_Y = 0x2F94;
const record = (side: number): number => 0x21A + 65 * side;
const STRIKE = 0x23, AIRBORNE = 0x29, SUPPLY = 0x31, SPECIAL = 0x3D;                 // parts of the record of a side
const CAN_AIRBORNE = 0x10, CAN_SUPPLY = 8;                                           // bits of DS:0x56 + side
const TERRAIN_COVER = 0x32DA;                                                        // by terrain, in sixths
const MISSIONS = ["raidOnCity", "raidOnDivision", "sabotageCity", "cutRadioOfCity", "cutRadioOfDivision",
  "killCommanders", "watchCity", "watchDivision"] as const;

export class Air extends Orders {
  night(): boolean { return !(5 <= this.m[0x47] && this.m[0x47] <= 19); }            // 1b73:0178

  efficiency(side: number, post: number): number {                                   // 1e8e:0000: officer 1..3 of the side's staff
    const m = this.m, p = this.post(side, post);
    return Math.min((m[p + 0x13] + m[p + 0x14] + m[p + 0x15] + m[p + 0x1B]) >> 2, m[p + 0x16]);
  }

  experience(side: number, post: number): void { this.addByte(this.post(side, post) + 0x1B, 1); }   // 1e8e:002c

  /** Not in the game: the window goes to the target even when both sides are led by the computer, so that raids do not miss the screen. */
  watched = false;

  // Unknown: where the window of the map stands when both sides are led by the computer; here it stays at 0, 0 (docs/AIR.md).
  lookAt(x: number, y: number): void {                                               // 25c4:13f6 -> 135e: the map scrolls only for a shown side
    const side = this.m[SIDE], viewer = this.w(0x5A + 2 * side) === 1 ? side : 1 - side;
    if (!this.watched && !this.w(0x5A + 2 * viewer)) return;
    this.m[VIEW] = 0xFF;
    this.m[VIEWER] = viewer;
    this.put(VIEW_X, (x & 0xFC) - 4);
    this.put(VIEW_Y, (y & 0xFC) - 4);
  }

  /** The plane flies the screen from line 348 to 84; the load leaves 32 lines below the target's line. null: never. */
  dropMoment(y: number): number | null {
    const line = (y - this.w(VIEW_Y)) * 24 + 84 - 32 & 0xFFFF;
    return 84 <= line && line <= 348 ? line : null;
  }

  /** 1f43:0390, 0f46, 0ce8: delay, tries and weather (01da). part: the delay byte, the tries byte follows; cancels by clearing `planes`. */
  ready(part: number, planes: number): boolean {
    const m = this.m;
    this.lessByte(part + 1, 1);
    this.lessByte(part, 1);
    if (m[part]) return false;
    if (m[0x48] <= 1) return true;
    if (m[part + 1]) m[part] = 1;                                                    // postponed for an hour
    else this.put(planes, 0);
    return false;
  }

  flak(x: number, y: number, base: number): number {                                 // 1f43:028a: planes lost on the way
    const side = this.m[SIDE];
    const n = (this.w(0x5E + 2 * side) === 1 ? (this.m[0x4B] >> 1) * (base & 0xFF) : base & 0xFF) + 1;
    let lost = this.efficiency(side, 3) < 70 ? this.rng.random(n) + 1 : 0;
    if (!this.night()) lost += this.rng.random(n) + 1;
    if (this.m[record(side) + 0x16] <= 60) lost += this.rng.random(n) + 1;
    const div = this.divisionAt(x, y);
    if (div && idiv(this.number(div), 32) !== side) lost += this.rng.random(n);
    const city = this.cityAt(x, y);
    if (city && this.owner(city) !== side) lost += this.rng.random(n);
    return lost;
  }

  backHome(planes: number, pool: number): void {                                     // pool: +0x10 bombers, +0x12 transports
    const side = this.m[SIDE];
    if (!planes) return;
    this.experience(side, 3);
    this.put(record(side) + pool, this.w(record(side) + pool) + planes);
  }

  // air strike
  bombing(): void {                                                                  // 1f43:0596
    const m = this.m, s = record(m[SIDE]), x = m[s + STRIKE], y = m[s + STRIKE + 1];
    let planes = this.w(s + STRIKE + 2);
    this.less(s + 0xC, planes);
    planes = Math.max(planes - this.flak(x, y, idiv(Math.min(planes, 20), 7)), 0);
    this.lookAt(x, y);
    if (this.dropMoment(y) !== null && planes) this.bomb(x, y, planes);
    this.backHome(planes, 0x10);
    this.put(s + STRIKE + 2, 0);
  }

  bomb(x: number, y: number, planes: number): void {                                 // 1f43:0450
    const skill = this.efficiency(this.m[SIDE], 3), night = this.night() ? 1 : 0;
    const div = this.divisionAt(x, y), city = this.cityAt(x, y);
    if (!div && !city) return;
    let cover = div ? idiv(this.m[TERRAIN_COVER + (this.m[MAP + x + 40 * y] & 15)], 6) : 0;
    if (city) cover = idiv(this.m[city + 0x23], 15);
    const root = Math.floor(Math.sqrt(planes));
    const power = idiv(idiv(skill, 10) + planes & 0xFFFF, cover + night + 1) * root & 0xFFFF;
    if (div) this.casualties(div, this.rng.random(60) + 40, power, planes);
    if (city) {
      const share = this.rng.random(2) + 1;
      const stock = idiv(idiv((root * skill & 0xFFFF) * planes & 0xFFFF, 1 + night), share);
      const fort = idiv(idiv(planes, 5) * planes & 0xFFFF, 1 + night);
      this.raidCity(city, 90, power, planes, false, fort, stock);
    }
  }

  raidCity(city: number, chance: number, least: number, spread: number, foot = false, fort = 0, stock = 0): void {   // 27c4:10cc
    const m = this.m;
    if (least) {
      for (let r = city + 0x25; r < city + 0x43; r += 5) {
        const count = this.w(r + 1);
        if (!count) continue;
        const cat = m[0x3336 + 13 * m[r]];
        let n = this.rng.random(100) < chance ? this.rng.random(spread) + least : this.rng.random(spread >> 1);
        if (foot && !cat) n *= this.rng.random(10) + 6;
        n = Math.min(n & 0xFFFF, count);
        this.put(r + 1, count - n);
        if (n && cat) this.addCapped(r + 3, this.rng.random(idiv(n, 3)), this.w(0x3130 + 2 * cat));   // a part of the machines can be repaired
      }
    }
    if (stock) for (const offset of [0x19, 0x17, 0x1B]) this.less(city + offset, this.rng.random(stock) + stock & 0xFFFF);
    if (fort) {
      const a = city + 0x23;
      m[a] -= Math.min(m[a], this.rng.random(fort) + fort & 0xFFFF);
    }
  }

  // airborne landing
  landingPrepared(): boolean {                                                       // 1f43:0c9c
    for (const d of this.sideDivisions(this.m[SIDE])) {
      if (this.m[d + 0x15] & 0x10) return !!(this.m[0x784 + 17 * idiv(this.number(d), 8)] & 4);
    }
    return true;
  }

  mayLand(x: number, y: number): boolean {                                           // 1f43:089a
    const land = this.m[MAP + x + 40 * y] & 15;
    if (land === 1) return this.owner(this.cityAt(x, y)) === this.m[SIDE];
    return ![0, 5, 6, 8, 10].includes(land);
  }

  cancelLanding(): void {                                                            // 1f43:0c22: the prepared troops are gone
    const m = this.m, side = m[SIDE];
    this.put(record(side) + AIRBORNE + 4, 0);
    for (const d of this.sideDivisions(side)) if (m[d + 0x15] & 0x10) m[d + 0x15] = 0;
    for (let q = 0x7FC + 0x680 * side; q < 0x7FC + 0x680 * (side + 1); q += 13) if (m[q + 0xC] & 0x10) m[q + 0xC] = 0;
  }

  airborneReady(): boolean {                                                         // 1f43:0ce8
    const m = this.m, t = record(m[SIDE]) + AIRBORNE;
    if (!this.w(t + 4)) return false;
    this.lessByte(t + 7, 1);
    if (!this.landingPrepared() || !this.mayLand(m[t], m[t + 1])) {
      this.cancelLanding();
      return false;
    }
    this.lessByte(t + 6, 1);
    if (m[t + 6]) return false;
    if (m[0x48] <= 1) return true;
    if (m[t + 7]) m[t + 6] = 1;
    else this.cancelLanding();
    return false;
  }

  formAirborne(side: number, x: number, y: number): number {                         // 1f43:0722
    const m = this.m, units = this.sideDivisions(side);
    let div = units.find((d) => m[d + 0x15] & 0x10);
    if (div === undefined) div = units[0] + 32 * DIV;
    else {
      this.put(div, 0);
      m[div + 2] = x;
      m[div + 3] = y;
      m[div + 0x14] = 0;
      m[div + 0x15] = 6;
      this.clearOrders(div, 3);
    }
    const cell = MAP + x + 40 * y, ground = m[cell];
    for (let q = 0x7FC + 0x680 * side; q < 0x7FC + 0x680 * (side + 1); q += 13) {
      if (!(m[q + 0xC] & 0x10)) continue;
      this.join(q, div);
      for (const [field, base] of [[9, 75], [10, 60], [11, 25]]) m[q + field] = base - this.rng.random(21);
      m[q + 0xC] = m[q + 0xC] & 1 | 4;
    }
    m[cell] = ground;
    let strength = 0;
    for (const q of this.chain(div)) strength += this.w(q + 3);
    strength *= 5;
    const need = this.need(div);
    let a = this.rng.random(11);
    this.put(div + 6, Math.min(a * this.rng.random(21) + strength & 0xFFFF, need[0]));
    this.put(div + 8, 0);
    a = this.rng.random(21);
    this.put(div + 10, Math.min(a * this.rng.random(21) + strength & 0xFFFF, need[2]));
    return div;
  }

  landDivision(div: number, extra: number): boolean {                                // 1f43:0954; true: the division is on the map
    const m = this.m, side = idiv(this.number(div), 32), x = m[div + 2], y = m[div + 3];
    // 1f43:08f6 (scatter of the landing) always returns 0: the division comes down on the target
    const cell = MAP + x + 40 * y;
    let flags = m[div + 0x15];
    m[div + 0x15] &= 0xFB;
    const other = this.divisionAt(x, y);
    m[div + 0x15] = flags;
    let strength = 0;
    for (const q of this.chain(div)) strength += this.w(q + 3);
    strength &= 0xFFFF;
    const ground = m[cell];
    if (!other) {
      this.mark(div);
      if (!(ground & 0xC0)) {                                                        // free ground
        this.casualties(div, 90, extra >> 1, idiv(strength, 100));
        m[cell] = ground;
        return !!(m[div + 0x15] & 4);
      }
      this.casualties(div, 90, idiv(strength, 10) + extra & 0xFFFF, idiv(strength, 40));
      m[cell] = ground | (idiv(this.number(div), 32) === 0 ? 0x40 : 0x80);           // the mines are now known
    } else {
      if (idiv(this.number(other), 32) !== side) {
        this.mark(div);
        this.casualties(div, 90, idiv(strength, 3) + extra & 0xFFFF, idiv(strength, 40));
        m[cell] = ground;
        if (this.w(div)) {
          m[this.w(div) + 0xC] |= 2;
          m[this.w(other) + 0xC] |= 2;
        }
      }
      flags = m[div + 0x15];
      m[div + 0x15] &= 0xFB;
      this.mark(other);
      m[div + 0x15] = flags;
    }
    if (this.w(div)) this.stepAside(div, x, y);
    return !!(m[div + 0x15] & 4);
  }

  /** To a free cell beside; with nowhere to go the battalions are lost. */
  stepAside(div: number, x: number, y: number): void {
    const m = this.m;
    for (let d = 0; d < 8; d++) {
      const nx = x + m[0x536C + d] - 1 & 0xFF, ny = y + m[0x5374 + d] - 1 & 0xFF;
      if (nx < 40 && ny < 40 && this.sideAt(nx, ny) === 0xFF && !(m[MAP + nx + 40 * ny] & 0xC0) && this.mayLand(nx, ny)) {
        m[div + 2] = nx;
        m[div + 3] = ny;
        return;
      }
    }
    for (const q of this.chain(div)) m[q + 0xC] &= 0xFB;
    m[div + 0x15] &= 0xFB;
  }

  paradrop(): void {                                                                 // 1f43:0dbc
    const m = this.m, side = m[SIDE], s = record(side), t = s + AIRBORNE, x = m[t], y = m[t + 1];
    let planes = this.w(t + 4);
    this.lookAt(x, y);
    this.less(s + 0xE, planes);
    this.less(s + 0x14, this.w(t + 2));
    planes = Math.max(planes - this.flak(x, y, idiv(Math.min(planes, 89), 30)), 0);
    const moment = this.dropMoment(y);
    if (moment !== null && (planes || moment > 276)) {
      const div = this.formAirborne(side, x, y);
      if (this.landDivision(div, (this.w(t + 4) - planes) * 10 & 0xFFFF)) this.mark(div);
    }
    this.backHome(planes, 0x12);
    this.cancelLanding();
    this.put(t + 4, 0);
  }

  // air supply
  cargoLost(amount: number, t: number): void {                                       // 1f43:0fbc: random parts of fuel, ammunition and food
    const stock = [0, 1, 2].map((i) => this.w(t + 2 + 2 * i));
    while (amount && stock.some((v) => v)) {
      for (let i = 0; i < 3; i++) {
        const n = Math.min(this.rng.random(amount + 1), stock[i]);
        stock[i] -= n;
        amount = amount - n & 0xFFFF;
      }
    }
    stock.forEach((v, i) => this.put(t + 2 + 2 * i, v));
  }

  deliverTo(t: number, field: number, i: number, cap: number): void {                // 19f6:0060: what does not fit stays aboard
    const old = this.w(field);
    this.addCapped(field, this.w(t + 2 + 2 * i), cap);
    this.put(t + 2 + 2 * i, this.w(t + 2 + 2 * i) + old - this.w(field));
  }

  airDrop(): void {                                                                  // 1f43:108c
    const m = this.m, s = record(m[SIDE]), t = s + SUPPLY, x = m[t], y = m[t + 1];
    let planes = this.w(t + 8);
    this.less(s + 0xE, planes);
    for (let i = 0; i < 3; i++) this.less(s + 2 * i, this.w(t + 2 + 2 * i));
    planes = Math.max(planes - this.flak(x, y, idiv(Math.min(planes, 29), 10)), 0);
    this.cargoLost((this.w(t + 8) - planes) * 3000 & 0xFFFF, t);
    this.lookAt(x, y);
    const moment = this.dropMoment(y);
    if (moment !== null && (planes || moment > 276)) {
      const div = this.divisionAt(x, y);
      if (div) this.need(div).forEach((cap, i) => this.deliverTo(t, div + 6 + 2 * i, i, cap));
      const city = this.cityAt(x, y);
      if (city) for (let i = 0; i < 3; i++) this.deliverTo(t, city + 0x17 + 2 * i, i, 60000);
    }
    for (let i = 0; i < 3; i++) this.addCapped(s + 2 * i, this.w(t + 2 + 2 * i), 60000);   // the rest comes back
    this.backHome(planes, 0x12);
    this.put(t + 8, 0);
  }

  airHour(): this {                                                                  // 1f43:1452
    const m = this.m;
    for (let side = 0; side < 2; side++) {
      m[SIDE] = side;
      const s = record(side);
      if (this.w(s + STRIKE + 2) && this.ready(s + STRIKE + 4, s + STRIKE + 2)) this.bombing();
      if (this.airborneReady()) {
        this.paradrop();
        m[0x56 + side] &= ~CAN_AIRBORNE;
      }
      if (this.w(s + SUPPLY + 8) && this.ready(s + SUPPLY + 10, s + SUPPLY + 8)) {
        this.airDrop();
        m[0x56 + side] &= ~CAN_SUPPLY;
      }
    }
    m[SIDE] = 2;
    return this.save();
  }

  // agents
  targetStands(side: number, a: number): boolean {                                   // 1e8e:0a78
    const kind = this.m[a + 2], target = this.w(a);
    if (kind > 7) return false;
    if (kind === 0 || kind === 2 || kind === 3 || kind === 6) return this.owner(target) === 1 - side;
    return !!(this.m[target + 0x15] & 4) && !!this.seen(target);
  }

  specialHour(): this {                                                              // 1e8e:0ae4
    const m = this.m;
    for (let side = 0; side < 2; side++) {
      const a = record(side) + SPECIAL;
      if (m[a + 2] === 0xFF) continue;
      if (this.targetStands(side, a)) {
        m[a + 3]--;
        if (m[a + 3]) continue;
        this[MISSIONS[m[a + 2]]](side, this.w(a));
      }
      m[a + 2] = 0xFF;
    }
    return this.save();
  }

  succeeds(side: number, rule: (efficiency: number) => number): boolean {
    const roll = this.rng.random(100);
    return roll < rule(this.efficiency(side, 2));
  }

  raidOnCity(side: number, city: number): void {                                     // 1e8e:028c
    if (!this.succeeds(side, (e) => e >> 2)) return;
    this.raidCity(city, 30, 3, 15, true, 0, 1000);
    this.experience(side, 2);
  }

  raidOnDivision(side: number, div: number): void {                                  // 1e8e:036a
    if (!this.succeeds(side, (e) => e >> 2)) return;
    this.casualties(div, 30, 3, 15, true);
    this.experience(side, 2);
  }

  sabotageCity(side: number, city: number): void {                                   // 1e8e:044c
    if (!this.succeeds(side, (e) => idiv(e, 3))) return;
    this.raidCity(city, 10, 2, 5, false, 5, 5000);
    this.experience(side, 2);
  }

  cutRadioOfCity(side: number, city: number): void {                                 // 1e8e:052c
    if (!this.succeeds(side, (e) => e >> 1)) return;
    this.m[city + 0x43] &= 0xDF;
    this.experience(side, 2);
  }

  cutRadioOfDivision(side: number, div: number): void {                              // 1e8e:0614
    if (!this.succeeds(side, (e) => e >> 1)) return;
    this.m[VIEW] = this.m[VIEWER] = 0xFF;
    this.m[div + 0x15] &= 0xFD;
    this.experience(side, 2);
  }

  killCommanders(side: number, div: number): void {                                  // 1e8e:06f8: only against headquarters divisions
    const m = this.m;
    if (!this.succeeds(side, (e) => idiv(e, 10))) return;
    const other = 1 - side, group = idiv(this.number(div), 8) % 4;
    let hit = false;
    if (this.headquartersOf(idiv(this.number(div), 32), group) === div) {
      const p = this.leader(other, group);
      if (!(m[p + 0x1E] & 0x80)) {
        this.replaceOfficer(p);
        hit = true;
      }
    }
    if (this.armyDivision(other) === div) {
      for (const post of [3, 2]) {
        const p = this.post(other, post);
        if (this.rng.random(10) === 4 && !(m[p + 0x1E] & 0x80)) {
          this.replaceOfficer(p);
          hit = true;
        }
      }
      const p = this.post(other, 1);
      if (this.rng.random(20) === 4) {
        m[p + 0x1E] |= 0x80;                                                         // the commander of the side, no successor
        hit = true;
      }
    }
    if (hit) {
      this.experience(side, 2);
      for (const q of this.chain(div)) this.lessByte(q + 9, this.rng.random(20) + 30);
    }
  }

  watchCity(side: number, city: number): void {                                      // 1e8e:0910
    if (!this.succeeds(side, (e) => e)) return;
    this.m[city + 0x43] |= 0x40;
    this.experience(side, 2);
  }

  watchDivision(side: number, div: number): void {                                   // 1e8e:09b8
    if (!this.succeeds(side, (e) => e)) return;
    for (const q of this.chain(div)) this.m[q + 0xC] |= 2;
    this.m[VIEW] = this.m[VIEWER] = 0xFF;
    this.m[div + 0x15] |= 0x20;
    this.experience(side, 2);
  }
}
