// Supply, supreme command, reorganization and reserves of the computer (scripts/supply_model.py). Rules: docs/SUPPLY.md.
// Names of the game: division record = Regiment, regiment record = Battalion.
import { Battle, DIV, DIVISIONS, MAP, idiv, muldiv, sum, type Cell } from "./battle.ts";

export const ORDER_REST = 13, ORDER_ATTACK_CITY = 1, ORDER_ATTACK_DIV = 2;
export const CITIES: readonly number[] = Array.from({ length: 21 }, (_, i) => 0x1A7C + 0x44 * i);
/** Regiment records of a side: 128 records of 13 bytes. */
export const records = (side: number): number[] => Array.from({ length: 128 }, (_, i) => 0x7FC + 0x680 * side + 13 * i);

export class Supply extends Battle {
  skillLevel(side: number): number { return this.w(0x5E + 2 * side) === 1 ? this.m[0x4B] : 2; }   // difficulty of a player's side; 2 for the computer

  *divisions(): Generator<[number, number]> {
    for (let n = 0; n < 64; n++) {
      const div = DIVISIONS + DIV * n;
      if (this.m[div + 0x15] & 4) yield [n, div];
    }
  }

  *around(div: number): Generator<Cell> {
    for (let d = 0; d < 8; d++) {
      const x = this.m[div + 2 & 0xFFFF] + this.m[0x536C + d] - 1 & 0xFF, y = this.m[div + 3 & 0xFFFF] + this.m[0x5374 + d] - 1 & 0xFF;
      if (x < 40 && y < 40) yield [x, y];
    }
  }

  owner(city: number): number { return this.m[city + 0x43] >> 4 & 1; }               // 245c:01b8

  sideAt(x: number, y: number): number {                                             // 245c:0e42
    const b = this.m[MAP + x + 40 * y];
    return !(b & 0x30) ? 0xFF : b & 0x10 ? 0 : 1;
  }

  land(x: number, y: number): number { return this.m[MAP + x + 40 * y] & 15; }

  mean(div: number, field: number): number {                                         // 245c:04fa morale, 052e experience, 0562 fatigue
    let total = 0, n = 0;
    for (const q of this.chain(div)) { total += this.m[q + field]; n++; }
    return n ? idiv(total, n) : 0;
  }

  // orders
  clearOrders(div: number, which: number): void {                                    // 245c:020a
    for (const [bit, a] of [[1, div + 0xC], [2, div + 0x10]]) if (which & bit) this.m[a + 2] = this.m[a + 3] = 0xFF;
    this.m[div + 4] = 0xFF;
    this.m[div + 0x14] = 0;
  }

  dropOrder(div: number): void {                                                     // 245c:02b4: the postponed order becomes the current one
    if (this.m[div + 0x12] === 0xFF) this.clearOrders(div, 3);
    else {
      this.m.copyWithin(div + 0xC, div + 0x10, div + 0x14);
      this.clearOrders(div, 2);
    }
  }

  giveOrder(div: number, kind: number, target = 0, cell: Cell | null = null): void { // 245c:024c with "postpone the current order"
    this.m.copyWithin(div + 0x10, div + 0xC, div + 0x10);
    this.clearOrders(div, 1);
    this.aim(div, kind, target, cell);
  }

  /** The order itself: the target division, or else the cell. */
  aim(div: number, kind: number, target: number, cell: Cell | null): void {
    if (target) this.put(div + 0xC, target);
    else {
      this.m[div + 0xC] = cell![0];
      this.m[div + 0xD] = cell![1];
    }
    this.m[div + 0xE] = kind;
    this.m[div + 0xF] = 0xFF;
  }

  rest(div: number, cell: Cell): void {                                              // 21e5:02c8
    if (this.m[div + 0xE] !== ORDER_REST) {
      if (this.m[div + 0x12] !== 0xFF) this.dropOrder(div);
      this.giveOrder(div, ORDER_REST, 0, cell);
    }
  }

  // hourly
  upkeep(): this {                                                                   // 21e5:0606
    for (const [n, div] of this.divisions()) {
      const side = idiv(n, 32), k = this.skillLevel(side), m = this.m;
      if (!(m[div + 0x15] & 2) && this.rng.random(10 * k + 24) === 6) m[div + 0x15] |= 2;   // radio repaired
      if (m[div + 0x15] & 0x20 && this.rng.random(20 * (k + 5)) === 8) m[div + 0x15] &= 0xDF;
      this.less(div + 10, this.foodPerHour(div));
      for (const q of this.chain(div)) this.life(div, q, k);
      this.initiative(div, side, n % 8, idiv(n, 8) % 4);
    }
    return this.save();
  }

  /** Men / 30, mechanized / 6, armour and tanks / 9 ...: at least 1 for each of the 8 arms, even if the division has none. */
  foodPerHour(div: number): number {
    const men = [0, 0, 0, 0, 0, 0, 0, 0];
    for (const q of this.chain(div)) men[this.cat(q)] += this.w(q + 3);
    return sum(men.map((n, c) => Math.max(idiv(n & 0xFFFF, Math.max(this.w(0x7E18 + 2 * c), 1)), 1)));
  }

  life(div: number, q: number, k: number): void {
    const m = this.m, food = this.w(div + 10), order = m[div + 0xE], timer = m[div + 0xF];
    if (order === 0xFF) this.lessByte(q + 11, this.rng.random(5 - k) + 3);
    else if (timer >= 100) this.addByte(q + 11, 1);
    else if (order === ORDER_REST && food) {
      this.lessByte(q + 11, this.rng.random(2 * (5 - k)) + 8);
      this.lessByte(q + 9, 1);
    } else this.addByte(q + 11, 2);
    if (food === 0) {
      this.addByte(q + 11, 2);
      this.lessByte(q + 9, 1);
    } else if (m[q + 9] >= m[q + 11]) this.addByte(q + 9, this.rng.random(3) + 1);
    else this.lessByte(q + 9, this.rng.random(3) + 2);
    if (m[this.type(q) + 9] && this.w(div + 8) === 0) this.lessByte(q + 9, 1);
    if (this.w(div + 6) === 0) this.lessByte(q + 9, 1);
    if (m[q + 9] < this.mean(div, 9)) this.addByte(q + 9, 1);
    else this.lessByte(q + 9, 1);
  }

  initiative(div: number, side: number, number: number, group: number): void {       // 21e5:02fc
    const m = this.m;
    if (this.w(0x5E + 2 * side) === 1 && !(m[0x784 + 17 * (4 * side + group)] & 8)) return;
    const here: Cell = [m[div + 2], m[div + 3]];
    let quiet = true;
    for (const [x, y] of this.around(div)) {
      const city = this.cityAt(x, y);
      if (city) {
        if (this.owner(city) === side) break;
        quiet = false;
      }
      const other = this.divisionAt(x, y);
      if (other) {
        if (idiv(this.number(other), 32) === side) break;
        quiet = false;
      }
    }
    if (quiet) {
      for (const q of this.chain(div)) if (this.rng.random(20) + 60 <= m[q + 11]) return this.rest(div, here);
    } else {
      for (const q of this.chain(div)) {
        if (this.rng.random(10) + 80 > m[q + 11]) continue;
        if (this.land(...here) === 1 || m[q + 11] === 99) return this.rest(div, here);
        for (const [x, y] of this.around(div)) {
          if (this.sideAt(x, y) === 0xFF && this.entryCost(x, y, div, side) !== 0xFF) {
            const city = this.cityAt(x, y);
            if (!city || this.owner(city) === side) return this.rest(div, [x, y]);
          }
        }
        return this.rest(div, here);
      }
    }
    if (number > 5 || m[div + 0x12] !== 0xFF || this.rng.random(2)) return;
    for (const [x, y] of this.around(div)) {
      const city = this.cityAt(x, y);
      if (city && this.owner(city) !== side) {
        this.giveOrder(div, ORDER_ATTACK_CITY, 0, [m[city + 0x15], m[city + 0x16]]);
        break;
      }
    }
    if (this.land(...here) !== 1) {
      for (const [x, y] of this.around(div)) {
        if (this.sideAt(x, y) === 1 - side) {
          const other = this.divisionAt(x, y);
          if (this.seen(other)) return this.giveOrder(div, ORDER_ATTACK_DIV, other);
        }
      }
    }
  }

  seen(div: number): boolean {                                                       // 245c:04de
    if (!div) return false;
    if (this.m[div + 0x15] & 0x20) return true;
    for (const q of this.chain(div)) if (this.m[q + 0xC] & 2) return true;
    return false;
  }

  /** The dearest cost of the division's arms in the table DS:0x76 (column = DS:classes[arm]) on terrain `land`. */
  marchCost(div: number, land: number, classes: number): number {
    let v = 0;
    for (const q of this.chain(div)) v = Math.max(v, this.m[0x76 + 5 * land + this.m[classes + this.cat(q)]]);
    return v;
  }

  entryCost(x: number, y: number, div: number, side: number): number {               // 42e6:0008
    if (this.mines(x, y, side) || this.sideAt(x, y) === side) return 0xFF;
    const v = this.marchCost(div, this.land(x, y), 0xC11C);
    return v === 0xFF ? v : v * this.m[0x49] & 0xFF;
  }

  dayIncome(): this {                                                                // 1e47:003a
    for (let s = 0; s < 2; s++) {
      const p = 0x21A + 65 * s;
      this.m[0x56 + s] |= 0x18;
      for (const [have, coming, top] of [[12, 16, 9999], [14, 18, 999]]) {
        this.addCapped(p + have, this.w(p + coming), top);
        this.put(p + coming, 0);
      }
      for (let i = 0; i < 3; i++) this.addCapped(p + 2 * i, 10 * this.w(p + 6 + 2 * i) & 0xFFFF, 60000);   // ammo, fuel, food of the side's store
    }
    return this.save();
  }

  moveFuel(div: number): void {                                                      // 42e6:02e4: hex size in km / range of the type, per 100 machines
    const way = 1000 * this.m[0x49];
    for (const q of this.chain(div)) {
      const reach = this.m[this.type(q) + 9];
      if (!reach) continue;
      if (!way) throw new Error("the scale of the map DS:0x49 is zero");
      this.less(div + 8, Math.max(idiv(idiv(way, Math.min(reach, way)) * this.w(q + 3) & 0xFFFF, 100), 1));
    }
  }

  canMove(div: number): boolean {                                                    // 42e6:0288
    if (this.w(div + 8)) return true;
    for (const q of this.chain(div)) if (this.m[this.type(q) + 9]) return false;
    return true;
  }

  need(div: number): number[] {                                                      // 245c:072c: full load of ammo, fuel, food
    const need = [0, 0, 0];
    for (const q of this.chain(div)) {
      const c = this.cat(q), n = this.w(q + 3);
      [this.w(0x3140 + 2 * c), this.m[this.type(q) + 10], this.w(0x3150 + 2 * c)].forEach((one, i) => { need[i] = need[i] + one * n & 0xFFFF; });
    }
    return need;
  }

  transferHours(div: number): number { return idiv(this.mean(div, 11), 24) - (this.mean(div, 10) >> 5) + 4 & 0xFF; }   // 41f4:0c76

  sidePercent(side: number): number[] {                                              // 245c:0b3c: stocks of the army and the spare stocks of cities, % of need
    const have = [0, 0, 0], need = [0, 0, 0];
    for (const [n, div] of this.divisions()) {
      if (idiv(n, 32) === side && this.m[0x784 + 17 * idiv(n, 8)] & 4) {
        this.need(div).forEach((v, i) => {
          need[i] += v;
          have[i] += this.w(div + 6 + 2 * i);
        });
      }
    }
    for (const c of CITIES) {
      if (this.m[c] && this.owner(c) === side) for (let i = 0; i < 3; i++) have[i] += Math.max(this.w(c + 0x17 + 2 * i) - this.w(c + 0x1D + 2 * i), 0);
    }
    return need.map((n, i) => n ? Math.min(idiv(100 * have[i], n), 999) : 999);
  }

  goal(div: number, side: number, city: number): number[] {                          // 41f4:0982: the load a computer's division wants
    let part: number[];
    if ((this.number(div) & 7) !== 7) part = this.sidePercent(side).map((p) => Math.min(p + 30, 100));
    else if (city) part = [0, 1, 2].map((i) => this.w(city + 0x17 + 2 * i) > this.w(city + 0x1D + 2 * i) ? 100 : 10);   // Supply takes all of a surplus
    else part = [10, 10, 10];
    return this.need(div).map((n, i) => muldiv(n, part[i], 100));
  }

  /** 41f4:05a8 with a player: he moves lots of 1, 10 and 100, never more than there is or than there is room for. */
  transferBy(div: number, at: number, room: number[], amounts: number[]): this {
    const full = this.need(div);
    amounts.forEach((n, i) => {
      const mine = this.w(div + 6 + 2 * i), theirs = this.w(at + 2 * i);
      const k = n > 0 ? Math.max(Math.min(n, full[i] - mine, theirs), 0) : -Math.max(Math.min(-n, mine, room[i] - theirs), 0);
      this.put(div + 6 + 2 * i, mine + k);
      this.put(at + 2 * i, theirs - k);
    });
    return this.save();
  }

  transfer(div: number, city = 0, other = 0): this {                                 // 41f4:0bda with a city, 0b22 with another division
    const side = idiv(this.number(div), 32);
    const own = [0, 1, 2].map((i) => this.w(div + 6 + 2 * i)), full = this.need(div), want = this.goal(div, side, city);
    const at = city ? city + 0x17 : other + 6;
    const room = city ? [60000, 60000, 60000] : this.need(other);
    const spare = city ? [0, 1, 2].map((i) => this.w(city + 0x1D + 2 * i)) : this.goal(other, side, 0);
    // Lots of 100 until one side reaches its goal, so it may overshoot by 99: the game has lots of 10 and 1 (41f4:04ca)
    // but compares the difference with a wrong sign and never uses them.
    for (let i = 0; i < 3; i++) {
      let a = own[i], b = this.w(at + 2 * i), way = 0;
      for (;;) {
        let n: number;
        if (way >= 0 && a < want[i] && b > spare[i]) {
          way = 1;
          n = Math.min(100, full[i] - a, b);
        } else if (way <= 0 && a > want[i] && b < spare[i]) {
          way = -1;
          n = -Math.min(100, a, room[i] - b);
        } else break;
        if (!n) throw new Error("the transfer never ends");                          // the model would loop forever
        a += n;
        b -= n;
      }
      this.put(div + 6 + 2 * i, a);
      this.put(at + 2 * i, b);
    }
    return this.save();
  }
}

/** Requests to the supreme command (2270:08e0) and reinforcements of the scenario (2270:0c32), every hour. */
export class Headquarters extends Supply {
  static EDGES = 0x1FA;                                                              // words of a side: SW, S, SE, W, E, NW, N, NE edge is its own

  power(kind: number, n: number): number {                                           // 2270:0c76
    const t = 0x3332 + 13 * kind, m = this.m;
    return idiv(m[t + 5] + m[t + 6] + m[t + 7], 30) * idiv(m[t + 8], 10) * idiv(n, 10);
  }

  zones(): this {                                                                    // 2270:0d8e: map 10 x 10, whose forces are stronger within 4 squares
    const word = (v: number): number => v << 16 >> 16;
    const forces: [number, number, number][] = [];
    for (let n = 0; n < 64; n++) {
      const div = DIVISIONS + DIV * n;
      let p = 0;
      if (this.m[div + 0x15] & 4) for (const q of this.chain(div)) p += this.power(this.m[q + 2], this.w(q + 3));
      forces.push([word(n >= 32 ? -p : p), this.m[div + 2] >> 2, this.m[div + 3] >> 2]);
    }
    for (const c of CITIES) {
      let p = 0;
      if (this.m[c]) for (let q = c + 0x25; q < c + 0x43; q += 5) p += this.power(this.m[q], this.w(q + 1));
      forces.push([word(this.owner(c) ? -p : p), this.m[c + 0x15] >> 2, this.m[c + 0x16] >> 2]);
    }
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        let total = 0;
        for (const [p, px, py] of forces) {
          if (!p) continue;
          const v = word((5 - Math.min(Math.max(Math.abs(x - px), Math.abs(y - py)), 5)) * p);
          total = Math.min(Math.max(word(total + (v > 0 ? idiv(v, 5) : -idiv(Math.abs(v), 5))), -20000), 20000);
        }
        this.put(0x26F6 + 20 * y + 2 * x, total & 0xFFFF);
      }
    }
    return this.save();
  }

  zone(x: number, y: number): number {                                               // 245c:0f14: whose forces prevail around, map DS:0x26F6
    const v = this.w(0x26F6 + (y >> 2) * 20 + (x >> 2) * 2);
    return v === 0 ? 0xFF : v >= 0x8000 ? 1 : 0;
  }

  /** 245c:1208 + 1152: the first real cell of every line seen from the side's own edges, if it is free, in the side's zone,
   * without mines and not a city or a river. Supplies and new divisions come in through these cells. [y, x], row by row. */
  entrances(side: number): [number, number][] {
    const found = new Set<number>();
    const span = (from: number, to: number): number[] => Array.from({ length: Math.abs(to - from) }, (_, i) => to > from ? from + i : from - i);
    const up = span(0, 40), down = span(39, 0), half1 = span(0, 20), half2 = span(20, 40);
    type Look = [boolean, number[], number[]];                                       // along x (a row is fixed), lines, steps
    const looks: Look[][] = [[[true, half2, up], [false, half1, down]], [[false, up, down]], [[false, half2, down], [true, half2, down]],
      [[true, up, up]], [[true, up, down]], [[true, half1, up], [false, half1, up]], [[false, up, up]], [[false, half2, up], [true, half1, down]]];
    looks.forEach((look, i) => {
      if (this.w(Headquarters.EDGES + 16 * side + 2 * i) !== 1) return;
      for (const [row, lines, way] of look) {
        for (const line of lines) {
          for (const step of way) {
            const x = row ? step : line, y = row ? line : step;
            const land = this.land(x, y);
            if (land === 0) continue;
            if (land !== 1 && land !== 5 && this.zone(x, y) === side && this.sideAt(x, y) === 0xFF && !(this.m[MAP + x + 40 * y] & 0xC0)) found.add(y * 40 + x);
            break;
          }
        }
      }
    });
    return [...found].sort((a, b) => a - b).map((v) => [idiv(v, 40), v % 40]);
  }

  entrance(side: number): Cell | null {                                              // 2270:000e
    const cells = this.entrances(side);
    let at: Cell | null = null;
    for (const [y, x] of cells) if (!at || this.rng.random(cells.length) === 0) at = [x, y];
    return at;
  }

  requests(): this {                                                                 // 2270:08e0
    for (let side = 0; side < 2; side++) {
      const now = 0x142 + 13 * side;
      if (this.m[now + 3] !== 0xFF) {
        this.lessByte(now + 4, 1);
        if (this.m[now + 4] === 0) {
          this.deliver(side, now);
          if (this.m[now + 3] === 2) this.forget(side);
          this.m[now + 3] = 0xFF;
        }
      }
      for (let slot = 0x231 + 65 * side; slot < 0x23D + 65 * side; slot += 4) {
        const kind = this.m[slot + 3];
        if (kind === 0xFF || this.rng.random(6)) continue;
        let chance: number;
        if (kind === 0) chance = 10 * this.m[now + 11];
        else if (kind === 1) chance = idiv(muldiv(10 * this.m[now + 12], 10 * this.m[0x15C + this.m[slot + 2]], 100), 10);
        else chance = idiv(muldiv(3 * this.m[now + 12], 10 * this.m[0x7E5C + this.m[slot + 2]], 100), 10);
        if (this.w(now + 5 + 2 * kind) === 1 && this.m[now + 3] === 0xFF && (this.rng.random(1000) & 0xFF) < chance) {
          this.m.copyWithin(now, slot, slot + 4);
          const hours = this.m[0x7E4C + kind];
          this.m[now + 4] = this.rng.random(2 * hours) + hours & 0xFF;
        } else {
          if (this.w(0x5A + 2 * side) === 1) this.rng.random(7);                       // 2270:04f0: one of the texts of the refusal for a player
          if (kind === 2) this.forget(side);
        }
        this.m[slot + 3] = 0xFF;
        break;
      }
    }
    return this.save();
  }

  forget(side: number): void {                                                       // 2270:0242: the asked division is not formed
    for (let d = 0; d < 32; d++) this.m[DIVISIONS + DIV * (32 * side + d) + 0x15] &= 0xF7;
    for (const q of records(side)) this.m[q + 12] &= 0xF7;
  }

  deliver(side: number, now: number): void {                                         // 2270:036e
    const kind = this.m[now + 3], city = this.w(now);
    if (kind < 2) {
      if (this.owner(city) !== side || !this.entrances(side).length) return;
      if (kind === 0) for (let i = 0; i < 3; i++) this.addCapped(city + 0x17 + 2 * i, this.rng.random(30001) + 10000, 60000);   // 2270:05ac
      else this.recruits(side, city, this.m[now + 2]);
    } else if (kind === 2) {
      const asked: number[] = [];
      for (let d = 0; d < 32; d++) if (this.m[DIVISIONS + DIV * (32 * side + d) + 0x15] & 8) asked.push(d);
      if (!asked.length || !(this.m[0x784 + 17 * (4 * side + idiv(asked[0], 8))] & 4)) return;
      const at = this.entrance(side);
      if (at) this.newDivision(side, asked[0], at);
    }
  }

  recruits(side: number, city: number, kind: number): void {                         // 2270:01dc, 06bc: a regiment of the garrison grows or a new one starts
    const t = 0x3332 + 13 * kind, top = this.w(0x3130 + 2 * this.m[t + 4]);
    let q = city + 0x25;
    while (q < city + 0x25 + 30 && !(this.w(q + 1) === 0 || this.m[q] === kind && this.w(q + 1) < top)) q += 5;
    if (q >= city + 0x25 + 30) return;
    this.m[q] = kind;
    if (this.w(q + 1) === 0) this.put(q + 3, 0);
    const n = idiv(top, idiv(Math.max(this.m[t + 5], this.m[t + 6]), 20) + 1) + (this.w(0x5E + 2 * side) === 1 ? (5 - this.m[0x4B]) * 6 : 18);
    this.addCapped(q + 1, this.rng.random(idiv(n, 3)) + (n >> 1), top);
  }

  appear(div: number, at: Cell): void {
    this.m[div + 2] = at[0];
    this.m[div + 3] = at[1];
  }

  mark(div: number): void {                                                          // 245c:0dd6
    if (!this.w(div)) return;
    this.m[div + 0x15] |= 4;
    const a = MAP + this.m[div + 2] + 40 * this.m[div + 3];
    this.m[a] = this.m[a] & 0xCF | (idiv(this.number(div), 32) ? 0x20 : 0x10);
  }

  join(q: number, div: number): void {                                               // 245c:03ac: regiments stand in the order of their arms
    let p = div;
    for (let i = 0; this.w(p) && this.cat(this.w(p)) <= this.cat(q); i++) {
      if (i > 0xFFFF) throw new Error("the chain of regiments is a loop");           // the model would loop forever
      p = this.w(p);
    }
    this.put(q, this.w(p));
    this.put(p, q);
    this.m[q + 12] |= 4;
    this.mark(div);
    this.m[0x784 + 17 * idiv(this.number(div), 8)] |= 4;
  }

  newDivision(side: number, d: number, at: Cell): void {                             // 2270:0876, 009a
    const div = DIVISIONS + DIV * (32 * side + d), army = 0x774 + 17 * (4 * side + idiv(d, 8));
    this.appear(div, at);
    this.put(div, 0);
    this.m[div + 0x15] = this.m[army + 0x10] & 4 ? 6 : 7;
    this.clearOrders(div, 3);
    for (const q of records(side)) {
      if (this.m[q + 12] & 8) {
        this.m[q + 12] = 4;
        this.join(q, div);
      }
    }
    this.m[this.w(div) + 12] |= 1;
    this.need(div).forEach((n, i) => this.put(div + 6 + 2 * i, muldiv(n, this.rng.random(50) + 30, 100)));
    this.mark(div);
  }

  scheduled(): this {                                                                // 2270:0c32, 0ada: divisions of the scenario, one army at a time
    for (let side = 0; side < 2; side++) {
      // Normandy: the Allies land only in clear or cloudy weather
      if (!(this.m[0x56 + side] & 0x20) || (this.m[0x43] & 0x7F) === 3 && side === 1 && this.m[0x48] > 1) continue;
      this.armyArrives(side);
    }
    return this.save();
  }

  armyArrives(side: number): void {
    for (let g = 0; g < 4; g++) {
      const army = 0x774 + 17 * (4 * side + g);
      let came = false;
      for (let d = 0; d < 8; d++) {
        const div = DIVISIONS + DIV * (32 * side + 8 * g + d);
        if (!(this.m[div + 0x15] & 0x40)) continue;
        const at = this.entrance(side);
        if (!at) return;
        this.appear(div, at);
        for (let i = 0; i < 4; i++) this.m[army + 4 * i + 2] = 0xFF;
        this.m[army + 0x10] = this.m[army + 0x10] & 0xFE | 4;
        this.m[div + 0x15] = this.m[div + 0x15] & 0xBF | 4;
        this.clearOrders(div, 3);
        for (const q of this.chain(div)) this.m[q + 12] = this.m[q + 12] & 0xDF | 4;
        this.mark(div);
        came = true;
      }
      if (came) break;
    }
    this.m[0x56 + side] &= 0xDF;
  }
}

export type Kind = "line" | "repair" | "supply";
export type Lot = [number, number];                                                  // unit type, number
export type Pool = { table: Map<number, number[]>; rest: Lot[] };                    // table: type -> number, morale, experience, fatigue

/** Menu "Organize" (30b3:1f4e), a player's action only: battalions of two units, or of a unit and a garrison, are put
 * together and dealt out again. */
export class Reorganization extends Headquarters {
  kind(div: number): Kind {                                                          // 1b73:002e, 003a, 004a, 0056
    const g = this.number(div) & 7;
    return g < 6 ? "line" : g === 6 ? "repair" : "supply";
  }

  slots(div: number): number { return (this.number(div) & 7) < 4 ? 6 : 4; }          // most battalions of a unit

  inTouch(div: number): boolean {                                                    // 245c:0f2c: has radio, or stands beside someone who has
    if (this.m[div + 0x15 & 0xFFFF] & 2) return true;
    const side = idiv(this.number(div), 32);
    for (const [x, y] of [...this.around(div), [this.m[div + 2 & 0xFFFF], this.m[div + 3 & 0xFFFF]]]) {
      const city = this.cityAt(x, y), other = this.divisionAt(x, y);
      if (city && this.owner(city) === side && this.m[city + 0x43] & 0x20) return true;
      if (other && idiv(this.number(other), 32) === side && this.m[other + 0x15] & 2) return true;
    }
    return false;
  }

  headquartersOf(side: number, army: number): number {                               // 245c:0c46
    for (let d = 0; d < 8; d++) {
      const div = DIVISIONS + DIV * (32 * side + 8 * army + d);
      if ((this.m[div + 0x15 & 0xFFFF] & 5) === 5) return div;
    }
    return 0;
  }

  /** Headquarters of the side's front army, or 0. */
  chiefOf(side: number): number {
    for (let a = 0; a < 4; a++) if ((this.m[0x784 + 17 * (4 * side + a)] & 6) === 6) return this.headquartersOf(side, a);
    return 0;
  }

  underControl(div: number): boolean {                                               // 245c:0fc4
    const n = idiv(this.number(div), 8), side = idiv(n, 4), army = n & 3;
    const chief = this.chiefOf(side);
    if (div === chief) return true;
    return [chief, this.headquartersOf(side, army), div].every((d) => this.inTouch(d));
  }

  partners(div: number): number[] {                                                  // 30b3:0cae
    const side = idiv(this.number(div), 32), out: number[] = [];
    for (const [x, y] of this.around(div)) {
      const other = this.divisionAt(x, y);
      if (other && idiv(this.number(other), 32) === side && this.underControl(other) && this.kind(other) === this.kind(div)) out.push(other);
    }
    return out;
  }

  candidates(side: number): number[] {                                               // 30b3:0bd2: own city around or below, or a neighbour of the same kind
    const out: number[] = [];
    for (const [n, div] of this.divisions()) {
      if (idiv(n, 32) !== side || !this.underControl(div)) continue;
      const beside = [...this.around(div)];
      const city = [...beside, [this.m[div + 2], this.m[div + 3]]].some(([x, y]) => { const c = this.cityAt(x, y); return c && this.owner(c) === side; });
      const other = beside.some(([x, y]) => { const d = this.divisionAt(x, y); return d && idiv(this.number(d), 32) === side && this.kind(d) === this.kind(div); });
      if (city || other) out.push(div);
    }
    return out;
  }

  /** 30b3:14e6 / 156c: kinds with their totals, means of morale, experience and fatigue; the garrison's arms which can't be used. */
  pool(div: number, city = 0, other = 0): Pool {
    const total = new Map<number, number[]>(), rest: Lot[] = [];
    const add = (kind: number, ...values: number[]): void => {
      const t = total.get(kind) ?? [0, 0, 0, 0];
      values.forEach((v, i) => { t[i] += v; });
      total.set(kind, t);
    };
    for (const d of [div, other]) {
      if (!d) continue;
      for (const q of this.chain(d)) {
        const n = this.w(q + 3);
        add(this.m[q + 2], n, this.m[q + 9] * n, this.m[q + 10] * n, this.m[q + 11] * n);
      }
    }
    if (city) {
      const now = this.m[city + 0x23], full = this.m[city + 0x24];
      for (let q = city + 0x25; q < city + 0x43; q += 5) {
        const n = this.w(q + 1), c = this.m[0x3336 + 13 * this.m[q]];
        if (n === 0) continue;
        const kind = this.kind(div);
        if (kind === "line" ? c < 5 : kind === "repair" ? c === 5 : c > 5) {
          const morale = Math.min(99, muldiv(n, 100, this.w(0x3130 + 2 * c) * 3 & 0xFFFF));
          const tired = Math.min(99, 100 - muldiv(now, 100, full) & 0xFFFF);
          add(this.m[q], n, morale * n, now * n, tired * n);
        } else rest.push([this.m[q], n]);
      }
    }
    const table = new Map([...total].map(([k, [n, ...values]]) => [k, [n, ...values.map((v) => idiv(v, Math.max(n, 1)) & 0xFF)]]));
    return { table, rest };
  }

  /** 30b3:1b4e: `first` for the unit, `second` for the other unit or the garrison: lists of [type, number], everything must
   * be dealt out. Damaged arms are lost. The player may then move supplies and choose the headquarters battalions. */
  reorganize(div: number, first: Lot[], second: Lot[], city = 0, other = 0): void {
    const side = idiv(this.number(div), 32);
    const { table, rest } = this.pool(div, city, other);
    const have = [0, 0, 0];
    for (const [unit, battalions] of [[div, first], [other, second]] as [number, Lot[]][]) {
      if (!unit) break;
      for (let i = 0; i < 3; i++) have[i] += this.w(unit + 6 + 2 * i);
      for (const q of [...this.chain(unit)]) this.m[q + 12] &= 0xFB;
      this.put(unit, 0);
      const free: number[] = [];
      for (const q of records(side)) {                                               // 245c:14d2
        if (!(this.m[q + 12] & 0x3C)) {
          this.put(q, 0);
          this.put(q + 3, 0);
          this.m.fill(0, q + 9, q + 13);
          free.push(q);
        }
      }
      battalions.filter((b) => b[1]).slice(0, free.length).forEach(([kind, n], i) => {
        const q = free[i], values = table.get(kind)!;
        this.m[q + 2] = kind;
        this.put(q + 3, n);
        this.put(q + 5, 0);
        this.m.set(values.slice(1), q + 9);
        this.join(q, unit);
      });
    }
    if (city) {
      for (let i = 0; i < 3; i++) have[i] += this.w(city + 0x17 + 2 * i);
      let q = city + 0x25;
      for (const [kind, n] of [...second, ...rest].filter((b) => b[1])) {
        this.m[q] = kind;
        this.put(q + 1, n);
        this.put(q + 3, 0);
        q += 5;
      }
      for (; q < city + 0x43; q += 5) this.put(q + 1, 0);
    }
    this.need(div).forEach((need, i) => {
      const mine = Math.min(need, have[i]);
      this.put(div + 6 + 2 * i, mine);
      if (other) this.put(other + 6 + 2 * i, have[i] - mine);
      else this.put(city + 0x17 + 2 * i, Math.min(have[i] - mine, 60000));
    });
  }
}

/** What the computer does with reserves in its turn (2ac2:15f4): DS:0x62 is the side. */
export class Computer extends Reorganization {
  cityInTouch(city: number): boolean {                                               // 245c:101a
    const side = this.owner(city);
    if (!(this.m[city + 0x43] & 0x20)) {
      const x0 = this.m[city + 0x15], y0 = this.m[city + 0x16];
      const near: Cell[] = Array.from({ length: 8 }, (_, d) => [x0 + this.m[0x536C + d] - 1 & 0xFF, y0 + this.m[0x5374 + d] - 1 & 0xFF]);
      near.push([x0, y0]);
      const units = near.filter(([x, y]) => x < 40 && y < 40).map(([x, y]) => this.divisionAt(x, y));
      if (!units.some((d) => d && idiv(this.number(d), 32) === side && this.m[d + 0x15] & 2)) return false;
    }
    return this.inTouch(this.chiefOf(side));
  }

  ownCities(): number[] { return CITIES.filter((c) => this.m[c] && this.owner(c) === this.m[0x62] && this.cityInTouch(c)); }

  /** Full load of the garrison of a city, 2ac2:093c and 245c:08fc. */
  garrisonNeed(c: number): number[] {
    let need = [0, 0, 0];
    for (let q = c + 0x25; q < c + 0x43; q += 5) {
      const n = this.w(q + 1);
      if (!n) continue;
      const t = 0x3332 + 13 * this.m[q], k = 2 * this.m[t + 4];
      const one = [this.w(0x3140 + k), this.m[t + 10], this.w(0x3150 + k)];
      need = need.map((v, i) => Math.min(v + (one[i] * n & 0xFFFF), 60000));
    }
    return need;
  }

  reserves(): this {                                                                 // 2ac2:093c: a city keeps the full load of its garrison
    for (const c of this.ownCities()) this.garrisonNeed(c).forEach((v, i) => this.put(c + 0x1D + 2 * i, v));
    return this.save();
  }

  refill(): this {                                                                   // 2ac2:1494, 13fa: garrisons bring battalions beside them up to strength
    for (const c of this.ownCities()) {
      const x0 = this.m[c + 0x15], y0 = this.m[c + 0x16];
      for (let d = 0; d < 9; d++) {
        const x = d < 8 ? x0 + this.m[0x536C + d] - 1 & 0xFF : x0, y = d < 8 ? y0 + this.m[0x5374 + d] - 1 & 0xFF : y0;
        if (x >= 40 || y >= 40 || this.sideAt(x, y) !== this.m[0x62]) continue;
        for (const q of this.chain(this.divisionAt(x, y))) {
          for (let g = c + 0x25; g < c + 0x43; g += 5) {
            if (this.w(g + 1) && this.m[g] === this.m[q + 2]) {
              const n = Math.min(this.w(0x3130 + 2 * this.cat(q)) - this.w(q + 3) & 0xFFFF, this.w(g + 1));
              this.put(q + 3, this.w(q + 3) + n);
              this.put(g + 1, this.w(g + 1) - n);
            }
          }
        }
      }
    }
    return this.save();
  }

  ask(): this {                                                                      // 2ac2:13ca: up to three applications to the supreme command
    const side = this.m[0x62], now = 0x142 + 13 * side, slot = 0x231 + 65 * side;
    if (this.m[now + 3] === 0xFF || this.m[now + 4] < 6) {
      const free = [0, 1, 2].map((k) => this.m[slot + 4 * k + 3] === 0xFF && this.m[now + 3] !== k);
      if (free[0]) {
        const towns = CITIES.filter((c) => this.m[c] && this.owner(c) === side && Math.min(this.w(c + 0x17), this.w(c + 0x19), this.w(c + 0x1B)) < 50000);
        if (towns.length) this.apply(slot, towns[this.rng.random(towns.length)], 0xFF, 0);
      }
      if (free[1]) this.askBattalion(side, slot);
      if (free[2]) this.askRegiment(side, slot);
    }
    return this.save();
  }

  apply(slot: number, city: number, what: number, kind: number): void {
    this.put(slot + 4 * kind, city);
    this.m[slot + 4 * kind + 2] = what;
    this.m[slot + 4 * kind + 3] = kind;
  }

  available(side: number, arms: number): number[] {                                  // 245c:10a2: types of the nation in production, not marked as unavailable
    const date = this.m[0x44] * 16 + this.m[0x45], out: number[] = [];
    for (let i = 0; i < 0x9E; i++) {
      const t = 0x3332 + 13 * i;
      if (this.m[t + 2] & this.m[0x13E + side] && this.m[t + 4] === arms && this.m[t + 3] <= date && !(this.m[t + 12] & 1)) out.push(i);
    }
    return out;
  }

  shortage(side: number): number | null {                                            // 2ac2:0ed4: Supply, Engineer, Repair battalions weaker than full on average
    const count = [0, 0, 0, 0, 0, 0, 0, 0], men = [0, 0, 0, 0, 0, 0, 0, 0];         // garrisons of BOTH sides are added to the men, a bug of the game
    for (const q of records(side)) {
      if (this.m[q + 12] & 4) {
        count[this.cat(q)]++;
        men[this.cat(q)] += this.w(q + 3);
      }
    }
    for (const c of CITIES) {
      if (!this.m[c]) continue;
      for (let q = c + 0x25; q < c + 0x43; q += 5) if (this.w(q + 1)) men[this.m[0x3336 + 13 * this.m[q]]] += this.w(q + 1);
    }
    return [7, 5, 6].find((a) => count[a] && idiv(men[a] & 0xFFFF, count[a]) < this.w(0x3130 + 2 * a)) ?? null;
  }

  askBattalion(side: number, slot: number): void {                                   // 2ac2:1064, 0dca
    let arms = this.rng.random(3) === 0 ? this.shortage(side) : null;
    if (arms === null) arms = this.m[0x8512 + this.rng.random(5)];
    const kinds = this.available(side, arms);
    const i = this.rng.random(kinds.length);
    if (!kinds.length) throw new Error("no type of this arm is in production");
    const kind = kinds[i];
    let city = 0;
    const takes = (c: number): boolean => {
      for (let q = c + 0x25; q < c + 0x43; q += 5) if (this.w(q + 1) === 0 || this.m[q] === kind) return true;
      return false;
    };
    const towns = Array.from({ length: 21 }, (_, k) => this.w(0x2052 + 2 * (21 * side + k))).filter((c) => c && this.m[c] && this.owner(c) === side && takes(c));
    for (const c of towns) {                                                         // the last lucky one; the list and city +0x43 go from the rear to the front
      const p = 18 * ((this.m[c + 0x43] & 15) + 1), support = [5, 6, 7].includes(this.m[0x3336 + 13 * kind]);
      if (this.rng.random(100) < ((support ? 100 - p : p) & 0xFF)) city = c;
    }
    if (city) this.apply(slot, city, kind, 1);
  }

  drawBattalion(q: number, wish: number, second: number, extra = 18): void {         // 2ac2:10f8, 32f9:0620 (the player, extra = 6 * (5 - difficulty))
    const arms = [[0, 0], [1, 1], [3, 2], [4, 0], [5, 5], [7, 6]][wish][second], m = this.m;
    const fits = (kind: number): unknown => {
      const t = 0x3332 + 13 * kind;
      return m[0x15C + kind] && m[t + 4] === arms && m[0x13E + m[0x62]] & m[t + 2];
    };
    if (!Array.from({ length: 0x9E }, (_, kind) => kind).some(fits)) throw new Error("no type to draw");   // the model would loop forever
    let kind: number;
    do kind = this.rng.random(0x9E);
    while (!(fits(kind) && this.rng.random(100) < m[0x15C + kind]));
    const t = 0x3332 + 13 * kind, top = this.w(0x3130 + 2 * arms);
    const n = idiv(top, idiv(Math.max(m[t + 5], m[t + 6]), 20) + 1) + extra & 0xFFFF;
    m[q + 2] = kind;
    this.put(q + 3, Math.min(this.rng.random(idiv(n, 3)) + (n >> 1), top));
    this.put(q + 5, 0);
  }

  askRegiment(side: number, slot: number): void {                                    // 2ac2:1244
    const units: number[] = [], battalions: number[] = [];
    for (let d = 0; d < 32; d++) {                                                   // 245c:154e: free records of living armies
      const div = DIVISIONS + DIV * (32 * side + d);
      if (this.m[0x784 + 17 * (4 * side + idiv(d, 8))] & 4 && !(this.m[div + 0x15] & 0x54)) {
        this.put(div, 0);
        this.m[div + 2] = this.m[div + 3] = 0xFF;
        this.clearOrders(div, 3);
        this.m[div + 0x15] = 0;
        units.push(div);
      }
    }
    if (!units.length) return;
    for (const q of records(side)) {                                                 // 245c:14d2
      if (!(this.m[q + 12] & 0x34)) {
        this.put(q, 0);
        this.put(q + 3, 0);
        this.m.fill(0, q + 9, q + 13);
        battalions.push(q);
      }
    }
    if (!battalions.length) return;
    const div = units[this.rng.random(units.length)];
    const g = this.number(div) & 7;
    const wish = g === 6 ? 4 : g === 7 ? 5 : this.rng.random(4);
    this.m[div + 0x15] = 8;
    const most = this.m[0x3128 + g], level = this.m[0x4B];
    for (let i = 0; i < battalions.length; i++) {
      const q = battalions[i];
      if (i >= most || this.rng.random(most + level) === 0 && i >= 2) break;
      this.drawBattalion(q, wish, this.rng.random(2));
      this.m[q + 9] = this.rng.random(20) + 20 * level & 0xFF;
      this.m[q + 10] = this.rng.random(20) + 20 * level & 0xFF;
      this.m[q + 11] = this.rng.random(10);
      this.m[q + 12] = 8;
    }
    this.apply(slot, 0, wish, 2);
  }
}
