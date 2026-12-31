// The computer's strategic decisions (scripts/strategic_ai.py). Rules and call map: docs/STRATEGIC_AI.md.
// orders() is everything between the start of a division's turn and the execution of its order (2389:0ba8).
import { DIV, DIVISIONS, idiv, muldiv, same, type Cell } from "./battle.ts";
import { CITIES, records } from "./supply.ts";
import { AT_CITY, AT_DIVISION, Incidents, QUEUE, cellKey } from "./movement.ts";

export const ATTACK = 0, HOLD_CITY = 1, HOLD_POINT = 2, FREE = 0xFF;                // kinds of goals of an army
export const GO = 0, ATTACK_CITY = 1, FIGHT = 2, DEFEND = 3, MINES = 4, SWEEP = 5, BRIDGE = 6, SUPPLY_AT_CITY = 8, SUPPLY_DIVISION = 9, FOLLOW = 12;   // kinds of orders
export const far = (x: number, y: number, a: number, b: number): number => Math.max(Math.abs(x - a), Math.abs(y - b));   // 27c4:1424

export class Commander extends Incidents {
  get side(): number { return this.m[0x62]; }
  get myGroup(): number { return this.m[0x66]; }
  get me(): number { return this.w(0x6C); }
  get army(): number { return this.w(0x68); }
  get staff(): number { return this.w(0x64); }                                       // record of the side, DS:0x21A + 65 * side

  get hard(): boolean { return this.w(0x5E + 2 * this.side) === 0 && this.m[0x4B] > 2; }   // the computer at difficulty 3 and more sees everything

  cell(a: number): Cell { return [this.m[a + 2], this.m[a + 3]]; }

  town(c: number): Cell { return [this.m[c + 0x15], this.m[c + 0x16]]; }

  priorities(): number[] { return Array.from({ length: 21 }, (_, i) => this.w(0x2052 + 2 * (21 * this.side + i))); }

  armyDivisions(group: number): number[] {
    const first = DIVISIONS + DIV * 8 * (4 * this.side + group);
    return Array.from({ length: 8 }, (_, k) => first + DIV * k);
  }

  sideDivisions(side: number): number[] { return Array.from({ length: 32 }, (_, k) => DIVISIONS + DIV * (32 * side + k)); }

  alive(d: number): number { return this.m[d + 0x15] & 4; }

  /** Records (x, y, kind) of four goals of an army. */
  goals(group: number): number[] {
    const a = 0x774 + 17 * (4 * this.side + group);
    return [a, a + 4, a + 8, a + 12];
  }

  give(div: number, kind: number, target = 0, cell: Cell = [0, 0]): void {           // 245c:024c without a postponed order
    this.clearOrders(div, 2);
    this.aim(div, kind, target, cell);
  }

  /** 2389:0ba8 after the hourly part, for a division on the map. */
  orders(): boolean {
    if (this.alive(this.me)) {
      if (this.armyDivision(this.side) === this.me) this.headquartersTurn();
      if (this.headquartersOf(this.side, this.myGroup) === this.me) this.armyTurn();
      return this.divisionTurn();
    }
    return false;
  }

  // the Army Commander
  headquartersTurn(): void {
    this.rankCities();
    if (this.w(0x5E + 2 * this.side) === 0) {
      for (let g = 0; g < 4; g++) {                                                  // 2ac2:15c0: divisions of all armies may act on their own
        if (this.m[0x784 + 17 * (4 * this.side + g)] & 4) this.m[0x784 + 17 * (4 * this.side + g)] |= 8;
      }
      this.officersPosts();
      this.nameHeadquarters();
      this.reserves();
      this.refill();
      this.ask();
      this.air();
      this.spies();
    }
  }

  rankCities(): void {                                                               // 290a:0724, 0132, 000c
    const s = this.side, before = this.priorities(), attack = this.m[0x140 + s] === 1;
    const power = (c: number): number => this.signed(0x26F6 + 2 * (idiv(this.m[c + 0x15], 4) + 10 * idiv(this.m[c + 0x16], 4)));
    const size = (c: number): number => this.m[c + 0x43] & 15;
    const order: number[] = [];
    // the attacker: threatened own cities, enemy cities in own zone, enemy cities, quiet own cities; the defender begins with own cities
    const groups = attack ? [[s, 1 - s], [1 - s, s], [1 - s, 1 - s], [s, s]] : [[s, s], [s, 1 - s], [1 - s, s], [1 - s, 1 - s]];
    for (const [owner, zone] of groups) {
      const start = order.length, up = owner === 0;                                  // the most dangerous first: least own power, most enemy power last
      for (const c of CITIES) {
        if (this.m[c] && this.owner(c) === owner && this.zone(...this.town(c)) === zone) {
          let next = c;
          for (let i = start; i < order.length; i++) {
            const old = order[i];
            if ((up ? power(old) > power(next) : power(old) < power(next)) && (!this.hard || size(old) <= size(next))) {
              order[i] = next;
              next = old;
            }
          }
          order.push(next);
        }
      }
    }
    for (let i = 0; i < 21; i++) this.put(0x2052 + 2 * (21 * s + i), order[i] ?? 0);
    if (attack && this.w(0x5E + 2 * s) === 0 && order.length && this.priorities().some((c, i) => c !== before[i])) this.newGoals(s);
  }

  signed(a: number): number { return this.w(a) << 16 >> 16; }

  officersPosts(): void {                                                            // 2ac2:0c3c: ill officers are replaced by the best free ones
    const m = this.m, first = 0x29C + 0x26C * this.side;
    const weak = (p: number): boolean => !!(m[p + 0x1E] & 0xC0) || m[p + 0x16] < 30;
    const busy = (p: number): boolean => !!(m[p + 0x1E] & 7 || m[p + 0x1C] & 4);
    for (let p = first; p < first + 20 * 31; p += 31) {
      if (m[p + 0x12] === 0xFF || busy(p) && !(weak(p) && this.substitute(p, weak, busy))) continue;
      if (!(m[p + 0x1E] & 0x80) && weak(p)) m[p + 0x1C] = 3 << 3;                    // rests for three days
    }
  }

  substitute(p: number, weak: (q: number) => boolean, busy: (q: number) => boolean): boolean {   // 2ac2:0bae, 0af6, 0ac8
    const m = this.m, first = 0x29C + 0x26C * this.side;
    const score = (q: number): number => 2 * m[q + 0x1B] + [0x13, 0x14, 0x15, 0x16, 0x18, 0x19, 0x1A].reduce((s, k) => s + m[q + k], 0);
    const staff = Array.from({ length: 20 }, (_, i) => first + 31 * i).filter((q) => m[q + 0x12] !== 0xFF).map((q) => [q, score(q)]);
    for (const [q] of staff.sort((a, b) => b[1] - a[1])) {
      if (!busy(q) && !(m[q + 0x1C] >> 3) && !weak(q)) {
        m[q + 0x1C] |= m[p + 0x1C] & 7;
        m[q + 0x1E] |= m[p + 0x1E] & 7;
        m[p + 0x1E] &= 0xF8;
        m[p + 0x1C] = 0;
        return true;
      }
    }
    return false;
  }

  nameHeadquarters(): void {                                                         // 2ac2:153a: the first division of every army
    for (let g = 0; g < 4; g++) {
      if (this.m[0x784 + 17 * (4 * this.side + g)] & 4) {
        const units = this.armyDivisions(g), first = units.find((d) => this.alive(d));
        for (const d of units) this.m[d + 0x15] = this.m[d + 0x15] & 0xFE | (d === first ? 1 : 0);
      }
    }
  }

  // air force
  cells(x: number, y: number): Generator<Cell> { return this.aroundCell(x, y); }

  air(): void {                                                                      // 2ac2:08f8: from 8:00 to 16:59
    if (8 <= this.m[0x47] && this.m[0x47] <= 16) {
      this.strike();
      const may = this.m[0x56 + this.side];
      if (may & 0x10) this.airborne();
      if (may & 8) this.airSupply();
    }
  }

  strike(): void {                                                                   // 2ac2:002a
    const a = this.staff;
    if (this.rng.random(6) || !this.w(a + 0xC)) return;
    const at = this.strikeTarget();
    if (at) {
      [this.m[a + 0x23], this.m[a + 0x24]] = at;
      this.put(a + 0x25, Math.min(this.w(a + 0xC), this.rng.random(11) + 10));
      this.m[a + 0x27] = 1;
      this.m[a + 0x28] = 7;
    }
  }

  strikeTarget(): Cell | null {
    const s = this.side, rnd = (n: number): number => this.rng.random(n);
    const enemy = (c: Cell): boolean => this.sideAt(...c) === 1 - s && this.seen(this.divisionAt(...c));
    for (const city of this.priorities()) {
      if (!city || !this.m[city]) continue;
      for (const c of this.cells(...this.town(city))) {
        if (this.owner(city) === s) {                                                // a seen enemy beside an own city
          if (enemy(c) && rnd(2) === 0) return c;
        } else if (this.sideAt(...c) === s && this.underControl(this.divisionAt(...c)) && rnd(4) === 0) return this.town(city);   // an own division beside
      }
    }
    for (const d of this.sideDivisions(s)) {
      if (!this.alive(d)) continue;
      for (const c of this.cells(...this.cell(d))) if (enemy(c) && rnd(8) === 0) return c;
    }
    return null;
  }

  transports(): number {                                                             // 2ac2:0004
    const a = this.staff;
    return Math.max(this.w(a + 0xE) - (this.w(a + 0x39) + this.w(a + 0x2D) & 0xFFFF), 0);
  }

  airborne(): void {                                                                 // 2ac2:03e2
    const m = this.m, a = this.staff, s = this.side, rnd = (n: number): number => this.rng.random(n);
    let squares = 0;
    for (let i = 0; i < 100; i++) if (s === 0 ? this.signed(0x26F6 + 2 * i) > 0 : this.signed(0x26F6 + 2 * i) < 0) squares++;
    if (squares > rnd(100) || rnd(12) === 0) return;                                 // the more of the map is own, the rarer
    this.put(a + 0x2D, 0);
    const men = this.w(a + 0x14);
    let kind: number | null = null;
    for (let i = 0; i < 0x9E && kind === null; i++) if (m[0x3332 + 13 * i + 12] & 1 && m[0x3332 + 13 * i + 2] & m[0x13E + s]) kind = i;
    const planes = men && kind !== null ? this.transports() : 0;
    if (!planes) return;
    const city = this.priorities().find((c) => c && this.owner(c) !== s && this.zone(...this.town(c)) !== s) ?? 0;
    if (!city || !this.landing(a, city)) return;
    const units = this.freeUnits();
    const battalions = units.length ? this.freeBattalions() : [];
    if (!battalions.length) return;
    const div = units[rnd(units.length)];
    const most = m[0x3128 + (this.number(div) & 7)];
    let i = 0, left = men, free = planes;
    while (i === 0 || left && free && i < most && i < battalions.length && rnd(4)) {
      const q = battalions[i];
      m[q + 12] = 0x10;
      m[q + 2] = kind!;
      const n = Math.min(Math.min(free, 33) * 30, this.w(a + 0x14));                 // not `left`: the last battalion may be too strong
      this.put(q + 3, n);
      this.put(q + 5, 0);
      left = left - n & 0xFFFF;
      free = free - idiv(n, 30) & 0xFFFF;
      i++;
    }
    m[battalions[0] + 12] |= 1;
    m[div + 0x15] = 0x10;
    this.put(a + 0x2B, men - left & 0xFFFF);
    this.put(a + 0x2D, planes - free & 0xFFFF);
    const r = rnd(5);
    m[a + 0x2F] = r + 1;
    m[a + 0x30] = r + 7;
  }

  landing(a: number, city: number): boolean {                                        // 2ac2:0316: five tries within three cells of the city
    const m = this.m;
    for (let i = 0; i < 5; i++) {
      m[a + 0x29] = this.rng.random(7) + m[city + 0x15] & 0xFF;
      m[a + 0x2A] = this.rng.random(7) + m[city + 0x16] & 0xFF;
      this.lessByte(a + 0x29, 3);
      this.lessByte(a + 0x2A, 3);
      const x = m[a + 0x29], y = m[a + 0x2A];
      if (x < 40 && y < 40 && ![0, 1, 5, 6, 8, 10].includes(this.land(x, y)) && !this.mines(x, y, this.side) && this.sideAt(x, y) === 0xFF) return true;
    }
    return false;
  }

  freeUnits(): number[] {                                                            // 245c:154e with 0x10
    const out: number[] = [];
    for (let g = 0; g < 4; g++) {
      if (!(this.m[0x784 + 17 * (4 * this.side + g)] & 4)) continue;
      this.armyDivisions(g).forEach((d, k) => {
        if (!(this.m[d + 0x15] & 0x4C) && k < 6) {
          this.put(d, 0);
          this.m[d + 2] = this.m[d + 3] = 0xFF;
          this.clearOrders(d, 3);
          this.m[d + 0x15] = 0;
          out.push(d);
        }
      });
    }
    return out;
  }

  freeBattalions(): number[] {                                                       // 245c:14d2 with 0x10
    const out: number[] = [];
    for (const q of records(this.side)) {
      if (!(this.m[q + 12] & 0x2C)) {
        this.put(q, 0);
        this.put(q + 3, 0);
        this.m.fill(0, q + 9, q + 13);
        out.push(q);
      }
    }
    return out;
  }

  airSupply(): void {                                                                // 2ac2:07a8
    if (this.rng.random(12)) return;
    const a = this.staff, t = a + 0x31;
    this.put(t + 8, 0);
    const planes = this.transports();
    let left = planes;
    if (!planes) return;
    let worst = 999, city = 0, div = 0;
    const percent = (have: number, need: number): number => need ? muldiv(have, 100, need) : 0xFFFF;
    for (const c of this.priorities()) {                                             // 2ac2:0628
      if (c && this.m[c] && this.cityInTouch(c) && this.owner(c) === this.side) {
        this.garrisonNeed(c).forEach((need, i) => {
          const p = percent(this.w(c + 0x17 + 2 * i), need);
          if (p < worst) { worst = p; city = c; }
        });
      }
    }
    if (worst >= 20) {
      city = 0;
      worst = 999;
      for (const d of this.sideDivisions(this.side)) {                               // 2ac2:06ee
        if (this.alive(d) && this.underControl(d)) {
          this.need(d).forEach((need, i) => {
            const p = percent(this.w(d + 6 + 2 * i), need);
            if (p < worst) { worst = p; div = d; }
          });
        }
      }
      if (worst >= 20) return;
    }
    const at = city ? this.town(city) : this.cell(div);
    [this.m[t], this.m[t + 1]] = at;
    for (let i = 0; i < 3; i++) {
      const lack = (city ? 60000 - this.w(city + 0x17 + 2 * i) : this.need(div)[i] - this.w(div + 6 + 2 * i)) & 0xFFFF;
      const want = Math.min(lack, 30000) << 1, store = idiv(this.w(a + 2 * i), 3000);
      left -= Math.min(idiv(want, 3000), store, left, 20);
      this.put(t + 2 + 2 * i, store * 3000);                                         // a bug of the game: the whole store, not what the planes can carry
    }
    if (div) this.give(div, 0xFF, 0, at);
    this.put(t + 8, planes - Math.min(left, planes));
    this.m[t + 10] = 1;
    this.m[t + 11] = 7;
  }

  spies(): void {                                                                    // 2ac2:0a5a: the mission of the agents
    const a = this.staff + 0x3D, rnd = (n: number): number => this.rng.random(n);
    if (this.m[a + 2] !== 0xFF) return;
    const kind = rnd(8);
    let target = 0;
    if ([0, 2, 3, 6].includes(kind)) {                                               // against a city, 2ac2:0998
      for (const c of this.priorities()) if (c && this.owner(c) !== this.side && (!target || rnd(3) === 0)) target = c;
    } else {                                                                         // against a seen division, 2ac2:09f8
      for (const d of this.sideDivisions(1 - this.side)) if (this.alive(d) && this.seen(d) && (!target || rnd(8) === 0)) target = d;
    }
    if (target) {
      this.put(a, target);
      this.m[a + 2] = kind;
      this.m[a + 3] = 6;
    }
  }

  // the commander of an army
  armyTurn(): void {                                                                 // 2389:0b0e
    for (const g of this.goals(this.myGroup)) {                                      // 2389:0a20: reached and lost goals are struck out
      if (this.m[g + 2] === ATTACK || this.m[g + 2] === HOLD_CITY) {
        const c = this.cityAt(this.m[g], this.m[g + 1]);
        if (!c || (this.owner(c) === this.side) === (this.m[g + 2] === ATTACK)) this.m[g + 2] = FREE;
      }
    }
    if (this.w(0x5E + 2 * this.side) === 0 && this.underControl(this.headquartersOf(this.side, this.myGroup)) && this.priorities().some((c) => c)) {
      if (this.m[this.army + 0x10] & 0x10 || this.goals(this.myGroup).every((g) => this.m[g + 2] === FREE)) this.chooseGoals();
    }
  }

  centre(group: number): Cell {                                                      // 2983:000a
    const at = this.armyDivisions(group).filter((d) => this.alive(d)).map((d) => this.cell(d));
    if (!at.length) return [20, 20];
    return [idiv(at.reduce((s, c) => s + c[0], 0), at.length), idiv(at.reduce((s, c) => s + c[1], 0), at.length)];
  }

  menFor(c: number): number { return ((this.m[c + 0x43] & 15) >> 1) + 1; }           // 2983:00f8, 29df:09a4: divisions a city takes

  able(group: number, city: number): boolean {                                       // 2983:0102: enough battle divisions for one goal more
    let need = this.menFor(city);
    for (const g of this.goals(group)) {
      if (this.m[g + 2] !== FREE) {
        const c = this.cityAt(this.m[g], this.m[g + 1]);
        need += c ? this.menFor(c) : 0;
      }
    }
    return this.armyDivisions(group).slice(0, 6).filter((d) => this.alive(d)).length >= (need & 0xFF);
  }

  chooseGoals(): void {                                                              // 2983:04ca
    const m = this.m, mine = this.goals(this.myGroup);
    const old = mine.map((g) => [m[g], m[g + 1], m[g + 2]]);
    for (const g of mine) m[g + 2] = FREE;
    let count = 0;
    for (const city of this.priorities()) {                                          // 2983:023a
      if (count === 4) break;
      if (!city || [0, 1, 2, 3].some((a) => this.goals(a).some((g) => m[g + 2] !== FREE && this.cityAt(m[g], m[g + 1]) === city))) continue;
      let best: number | null = null, near = 0xFF;
      for (let a = 0; a < 4; a++) {
        if (m[0x784 + 17 * (4 * this.side + a)] & 4 && this.able(a, city)) {
          const d = far(...this.town(city), ...this.centre(a));
          if (d < near) { best = a; near = d; }
        }
      }
      if (best === this.myGroup) {                                                   // a city nearer to another army is left to it
        [m[mine[count]], m[mine[count] + 1]] = this.town(city);
        m[mine[count] + 2] = this.owner(city) === this.side ? HOLD_CITY : ATTACK;
        count++;
      }
    }
    if (!count) this.holdPoint(mine[0]);
    const places = new Set(old.filter((o) => o[2] !== FREE).map((o) => cellKey(o[0], o[1])));
    if (mine.some((g) => m[g + 2] !== FREE && !places.has(cellKey(m[g], m[g + 1])))) {
      this.armyDivisions(this.myGroup).forEach((d, k) => {
        if (this.underControl(d) && (k < 6 || m[d + 0xE] === FOLLOW)) this.clearOrders(d, 3);
      });
      m[this.army + 0x10] &= 0xEF;
    }
  }

  holdPoint(goal: number): void {                                                    // 2983:0360: a point in the quarter of the map beside its own one
    const taken = new Set<number>();
    for (let g = 0; g < 4; g++) {
      if (this.m[0x784 + 17 * (4 * this.side + g)] & 4 && g !== this.myGroup) {
        const [x, y] = this.centre(g);
        taken.add(cellKey(idiv(x, 20), idiv(y, 20)));
      }
    }
    const [cx, cy] = this.centre(this.myGroup);
    let a = idiv(cx, 20) ^ 1, b = idiv(cy, 20);
    if (taken.has(cellKey(a, b))) {
      a ^= 1;
      b ^= 1;
      if (taken.has(cellKey(a, b))) return;
    }
    for (let i = 0; i < 100; i++) {
      const x = this.rng.random(20) + 20 * (a & 1), y = this.rng.random(20) + 20 * (b & 1);
      if (![0, 1, 5].includes(this.land(x, y))) {
        this.m[goal] = x;
        this.m[goal + 1] = y;
        this.m[goal + 2] = HOLD_POINT;
        return;
      }
    }
  }

  // a division
  divisionTurn(): boolean {                                                          // 2389:0b4c
    if (this.underControl(this.me)) {
      if (this.m[this.me + 0xE] !== 0xFF) return true;
      if (this.m[this.army + 0x10] & 8 && this.goals(this.myGroup).some((g) => this.m[g + 2] !== FREE)) this.decide();
    }
    return false;
  }

  decide(): void {                                                                   // 29df:0db2
    if (this.mean(this.me, 11) >= this.rng.random(10) + 80) return;                  // too tired
    const k = this.m[0x6A];
    if (!(k === 6 ? this.engineers() : k === 7 ? this.suppliers() : this.goForSupplies() || this.goToGoal() || this.attack())) {
      const chief = this.headquartersOf(this.side, this.myGroup);
      if (chief !== this.me) this.give(this.me, FOLLOW, chief);
    }
  }

  spare(c: number): boolean { return [0, 1, 2].some((i) => this.w(c + 0x17 + 2 * i) > this.w(c + 0x1D + 2 * i)); }   // 19df:0558

  lacks(c: number): boolean { return [0, 1, 2].some((i) => this.w(c + 0x17 + 2 * i) < this.w(c + 0x1D + 2 * i)); }   // 19df:0578

  nearestCity(test: (c: number) => boolean): number {                                // 29df:0598
    let near = 0xFF, best = 0;
    for (const c of CITIES) {
      if (this.m[c] && this.owner(c) === this.side && this.cityInTouch(c) && test(c)) {
        const d = far(...this.town(c), ...this.cell(this.me));
        if (d < near) { near = d; best = c; }
      }
    }
    return best;
  }

  isGoal(city: number): boolean {                                                    // 29df:086a
    return this.goals(this.myGroup).some((g) => this.m[g + 2] !== FREE && this.cityAt(this.m[g], this.m[g + 1]) === city);
  }

  goForSupplies(): boolean {                                                         // 29df:08ca: less than 20 % of something: a goal city with stocks
    if (this.need(this.me).every((n, i) => this.w(this.me + 6 + 2 * i) >= muldiv(n, 20, 100))) return false;
    let city = this.nearestCity((c) => this.spare(c)), kind = SUPPLY_AT_CITY;
    if (!(city && this.isGoal(city))) {
      kind = ATTACK_CITY;                                                            // stocks are taken from the enemy
      city = CITIES.find((c) => this.owner(c) !== this.side && [0, 1, 2].some((i) => this.w(c + 0x17 + 2 * i)) && this.isGoal(c)) ?? 0;
    }
    if (city) this.give(this.me, kind, 0, this.town(city));
    return !!city;
  }

  goToGoal(): boolean {                                                              // 29df:0a44
    const m = this.m;
    let hold: Cell | null = null;
    for (const g of this.goals(this.myGroup)) {
      if (m[g + 2] === FREE) continue;
      if (m[g + 2] === HOLD_POINT) {
        hold = [m[g], m[g + 1]];
        continue;
      }
      const city = this.cityAt(m[g], m[g + 1]);
      const units = this.armyDivisions(this.myGroup).slice(0, 6);
      const sent = units.filter((d) => this.alive(d) && m[d + 0xE] !== 0xFF && this.cityAt(m[d + 0xC], m[d + 0xD]) === city).length;
      if (sent < this.menFor(city)) {                                                // 29df:09ae
        let near = 0xFF, best: number | null = null;
        units.forEach((d, k) => {
          if (this.alive(d) && m[d + 0xE] === 0xFF) {
            const n = far(...this.town(city), ...this.cell(d));
            if (n < near) { near = n; best = k; }
          }
        });
        if (best === m[0x6A]) {
          this.give(this.me, m[g + 2] === ATTACK ? ATTACK_CITY : DEFEND, 0, this.town(city));
          return true;
        }
      }
    }
    if (hold && !same(hold, this.cell(this.me))) {
      this.give(this.me, GO, 0, hold);
      return true;
    }
    return false;
  }

  attack(): boolean {                                                                // 29df:0bb6
    const known = (d: number): boolean => this.seen(d) || this.hard;
    let near = 0xFF, enemy = 0;
    for (const d of this.sideDivisions(1 - this.side)) {                             // the nearest known enemy inside the own zone
      if (this.alive(d) && known(d) && this.zone(...this.cell(d)) === this.side) {
        const n = far(...this.cell(this.me), ...this.cell(d));
        if (n < near) { near = n; enemy = d; }
      }
    }
    if (enemy) {
      near = 0xFF;
      let who = 0;
      for (const d of this.sideDivisions(this.side)) {                               // only the nearest free division of the side goes
        if (this.alive(d) && this.m[d + 0xE] === 0xFF) {
          const n = far(...this.cell(enemy), ...this.cell(d));
          if (n < near) { near = n; who = d; }
        }
      }
      if (who === this.me) {
        this.give(this.me, FIGHT, enemy);
        return true;
      }
    }
    for (const g of this.goals(this.myGroup)) {                                      // a known enemy beside a goal
      if (this.m[g + 2] === FREE) continue;
      for (const c of this.cells(this.m[g], this.m[g + 1])) {
        const d = this.divisionAt(...c);
        if (d && idiv(this.number(d), 32) !== this.side && known(d)) {
          this.give(this.me, FIGHT, d);
          return true;
        }
      }
    }
    return false;
  }

  suppliers(): boolean {                                                             // 29df:074c: the Supply division
    const source = this.nearestCity((c) => this.spare(c));
    let city = source;
    if (!this.poorer(this.me, [10, 10, 10])) {
      let near = 0xFF, best = 0;                                                     // 29df:06aa: the nearest division of the army below the average of the side
      const part = this.sidePercent(this.side);
      for (const d of this.armyDivisions(this.myGroup)) {
        if (this.alive(d) && d !== this.me && this.inTouch(d)) {
          const n = far(...this.cell(this.me), ...this.cell(d));
          if (this.poorer(d, part) && n < near) { near = n; best = d; }
        }
      }
      if (best) {
        this.give(this.me, SUPPLY_DIVISION, best);
        return true;
      }
      city = this.nearestCity((c) => this.lacks(c)) || source;
    }
    if (city) this.give(this.me, SUPPLY_AT_CITY, 0, this.town(city));
    return !!city;
  }

  poorer(div: number, part: number[]): boolean {                                     // 29df:063a
    return this.need(div).some((n, i) => (n ? muldiv(this.w(div + 6 + 2 * i), 100, n) : 0xFFFF) < part[i]);
  }

  engineers(): boolean {                                                             // 29df:03de
    const slot = QUEUE + 2 * (4 * this.side + this.myGroup), stuck = this.w(slot);
    if (stuck) {
      this.put(slot, 0);
      if (this.openWay(stuck)) return true;
    }
    if (this.openWay(this.armyDivisions(this.myGroup)[this.rng.random(8)])) return true;
    for (const g of this.goals(this.myGroup)) {                                      // mines around own cities
      if (this.m[g + 2] !== HOLD_CITY) continue;
      const city = this.cityAt(this.m[g], this.m[g + 1]);
      for (let i = 0; i < 10; i++) {
        const x = Math.max((this.rng.random(7) + this.m[city + 0x15] & 0xFF) - 3, 0);
        const y = Math.max((this.rng.random(7) + this.m[city + 0x16] & 0xFF) - 3, 0);
        if (x < 40 && y < 40 && ![0, 1, 5, 10].includes(this.land(x, y)) && !this.mines(x, y, this.side) && !same([x, y], this.cell(this.me))) {
          this.give(this.me, MINES, 0, [x, y]);
          return true;
        }
      }
    }
    return false;
  }

  openWay(div: number): boolean {                                                    // 29df:033a: the first minefield or river on the way of a division
    if (!this.alive(div)) return false;
    const kind = this.m[div + 0xE], goal = this.target(div);
    if (kind > 13 || goal[0] >= 40 || goal[1] >= 40 || AT_CITY.includes(kind) && !this.cityAt(...goal)) return false;
    if (AT_DIVISION.includes(kind) && !this.alive(this.w(div + 0xC))) return false;
    const start = this.cell(div);
    let at = start;
    this.dist = new Map([[cellKey(...goal), 0]]);
    this.freeField(div, goal, start);
    const nearX = Math.abs(at[0] - goal[0]), nearY = Math.abs(at[1] - goal[1]);      // 29df:021e
    const walked = new Set<number>();
    while (!same(at, goal)) {
      if (walked.has(cellKey(...at))) throw new Error("the way to clear goes in circles");   // the model would loop forever
      walked.add(cellKey(...at));
      let best = 0xFFFF, cell = at;
      for (const c of this.aroundCell(...at)) {
        const v = this.dist.get(cellKey(...c)) ?? 0xFFFF;
        if (v < best || v === best && Math.abs(c[0] - goal[0]) <= nearX && Math.abs(c[1] - goal[1]) <= nearY) {
          best = v;
          cell = c;
        }
      }
      at = cell;
      if (this.mines(at[0], at[1], this.side)) {
        this.give(this.me, SWEEP, 0, at);
        return true;
      }
      if (this.land(...at) === 5) {
        this.give(this.me, BRIDGE, 0, at);
        return true;
      }
    }
    return false;
  }

  freeField(div: number, goal: Cell, start: Cell): void {                            // 29df:006e: like 42e6:00d8, but rivers cost as bridges, mines and units are ignored
    const f = this.dist, queue: Cell[] = [goal];
    for (let i = 0; i < queue.length; i++) {
      for (const c of this.aroundCell(...queue[i])) {
        if (!this.land(...c)) continue;
        if (same(c, start)) return;
        if (!f.has(cellKey(...c))) {
          const land = this.land(...c);
          const cost = this.marchCost(div, land === 5 ? 10 : land, 0x850A);
          if (cost !== 0xFF) {
            f.set(cellKey(...c), cost + f.get(cellKey(...queue[i]))!);
            this.enqueue(queue, c);
          }
        }
      }
    }
  }
}
