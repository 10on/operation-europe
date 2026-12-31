// Movement on the strategic map and losses outside battles (scripts/movement_model.py). Rules: docs/MOVEMENT.md.
import { DIV, DIVISIONS, MAP, idiv, muldiv, same, type Cell } from "./battle.ts";
import { Strategy } from "./strategy.ts";

export const QUEUE = 0x20A6;                                                         // divisions without a way, one for each army
export const AT_DIVISION = [2, 9, 11, 12], AT_CITY = [1, 8, 10];                     // kinds of orders whose target is a division / must be a city
export const cellKey = (x: number, y: number): number => y * 256 + x;                // targets of orders may lie off the map
const isqrt = (n: number): number => {
  if (n < 0) throw new Error("square root of a negative number");
  return Math.floor(Math.sqrt(n));
};

export class Movement extends Strategy {
  dist!: Map<number, number>;                                                        // distances of the last way search, by cellKey

  speed(div: number): number {                                                       // 42e6:06ba: points a turn
    const side = idiv(this.number(div), 32), group = idiv(this.number(div), 8) & 3;
    const n = idiv(this.m[this.leader(side, group) + 0x13] + this.mean(div, 10) + this.mean(div, 9), 3);
    return isqrt(Math.max(n - this.mean(div, 11), 0)) + (this.w(0x5E + 2 * side) ? 0 : this.m[0x4B]) & 0xFF;
  }

  target(div: number): Cell {                                                        // 245c:02ea: cell of the current order
    if (AT_DIVISION.includes(this.m[div + 0xE])) {
      const d = this.w(div + 0xC);
      return [this.m[d + 2], this.m[d + 3]];
    }
    return [this.m[div + 0xC], this.m[div + 0xD]];
  }

  *aroundCell(x: number, y: number): Generator<Cell> {
    for (let d = 0; d < 8; d++) {
      const a = x + this.m[0x536C + d] - 1, b = y + this.m[0x5374 + d] - 1;
      if (0 <= a && a < 40 && 0 <= b && b < 40) yield [a, b];
    }
  }

  /** Puts a cell into the queue sorted by distance, behind the cells of the same distance. */
  enqueue(queue: Cell[], c: Cell): void {
    const f = this.dist, v = f.get(cellKey(...c))!;
    let k = queue.length;
    while (v < f.get(cellKey(...queue[k - 1]))!) k--;                                // not before the head: its distance is not greater
    queue.splice(k, 0, c);
  }

  field(div: number, side: number, goal: Cell, start: Cell): boolean {               // 42e6:00d8: Dijkstra from the goal until it touches the start
    const f = new Map([[cellKey(...goal), 0]]), queue: Cell[] = [goal];
    this.dist = f;
    for (let i = 0; i < queue.length; i++) {
      const here = queue[i];
      for (const c of this.aroundCell(...here)) {
        if (!this.land(...c)) continue;
        if (same(c, start)) return true;
        if (!f.has(cellKey(...c))) {
          const cost = this.entryCost(c[0], c[1], div, side);
          if (cost !== 0xFF) {
            f.set(cellKey(...c), cost + f.get(cellKey(...here))!);
            this.enqueue(queue, c);
          }
        }
      }
    }
    return false;
  }

  nextCell(at: Cell, to: Cell): [number, Cell | null] {                              // 27c4:1346
    const nearX = Math.abs(at[0] - to[0]), nearY = Math.abs(at[1] - to[1]);
    let best = 0xFFFF, cell: Cell | null = null;
    for (const c of this.aroundCell(...at)) {
      const v = this.dist.get(cellKey(...c)) ?? 0xFFFF;
      if (v < best || v === best && Math.abs(c[0] - to[0]) <= nearX && Math.abs(c[1] - to[1]) <= nearY) {
        best = v;
        cell = c;
      }
    }
    return [best, cell];
  }

  unmark(div: number): void {                                                        // 245c:0e2a
    this.m[div + 0x15] &= 0xFB;
    this.m[MAP + this.m[div + 2] + 40 * this.m[div + 3]] &= 0xCF;
  }

  /** 42e6:0732: one turn of a division with a target; into: it may enter the target cell itself. */
  march(div: number, into = 1): this {
    const m = this.m, side = idiv(this.number(div), 32), speed = this.speed(div);
    this.addByte(div + 0x14, speed, 99);
    const here = (): Cell => [m[div + 2], m[div + 3]];
    let open = false;
    for (const q of this.aroundCell(...here())) {
      const c = this.entryCost(q[0], q[1], div, side);
      if (c !== 0xFF && c <= m[div + 0x14]) { open = true; break; }
    }
    if (!open) return this.save();
    let ready = false;
    for (;;) {
      if (!ready && m[div + 4] !== 0xFF && Math.max(Math.abs(m[div + 4] - m[div + 2]), Math.abs(m[div + 5] - m[div + 3])) >= 3) {
        if (this.field(div, side, [m[div + 4], m[div + 5]], here())) ready = true;   // still far from the waypoint: a way to it only
        else m[div + 4] = 0xFF;
      }
      if (!ready) {
        const goal = this.target(div);
        if (!this.field(div, side, goal, here())) {
          const q = QUEUE + 2 * (4 * side + (idiv(this.number(div), 8) & 3));
          if (!this.w(q) || (this.number(div) & 7) === 6) this.put(q, div);          // the Engineer division has priority
          m[div + 4] = 0xFF;
          return this.save();
        }
        let at = here();
        for (let i = 0; i < 10 && !same(at, goal); i++) at = this.nextCell(at, goal)[1]!;   // the waypoint: ten cells ahead
        [m[div + 4], m[div + 5]] = at;
        ready = true;
      }
      const old = here();
      this.dist.set(cellKey(...old), 0xFFFF);
      const [left, next] = this.nextCell(old, [m[div + 4], m[div + 5]]);
      if (left === 0xFFFF || !into && left === 0) return this.save();
      const cell = next!;
      const city = this.cityAt(...cell), other = this.divisionAt(...cell);
      if (city && this.owner(city) !== side || other && idiv(this.number(other), 32) !== side) {
        this.dist.set(cellKey(...cell), 0xFFFF);                                     // look for another neighbour
        continue;
      }
      const cost = this.entryCost(cell[0], cell[1], div, side);
      m[div + 0x14] = Math.min(Math.max(cost, speed), m[div + 0x14]);
      if (m[div + 0x14] < cost || this.sideAt(...cell) !== 0xFF) return this.save();
      if (!this.canMove(div)) {
        m[div + 0x14] = 0;
        return this.save();
      }
      this.unmark(div);
      [m[div + 2], m[div + 3]] = cell;
      m[div + 0x14] -= cost;
      this.mark(div);
      for (const q of this.chain(div)) this.put(q + 5, Math.min(this.w(q + 3), this.w(q + 5)));
      if (m[MAP + cell[0] + 40 * cell[1]] & 0xC0) {
        this.mine(div, side, old);
        if (!this.w(div)) return this.save();
      } else this.look(div, side);
      this.mark(div);
      this.moveFuel(div);
      if (this.contact(div, side) || left === 0) return this.save();
    }
  }

  contact(div: number, side: number): boolean {                                      // 42e6:051e: a seen enemy beside stops the march
    for (const c of this.aroundCell(this.m[div + 2], this.m[div + 3])) {
      if (this.sideAt(...c) === 1 - side && this.seen(this.divisionAt(...c))) return true;
    }
    return false;
  }

  mine(div: number, side: number, old: Cell): void {                                 // 42e6:05a8
    if ((this.number(div) & 7) !== 6) this.casualties(div, 100, 3, 15);
    this.m[MAP + this.m[div + 2] + 40 * this.m[div + 3]] |= side ? 0x80 : 0x40;
    this.unmark(div);
    [this.m[div + 2], this.m[div + 3]] = old;
    this.m[div + 0x14] = 0;
  }

  look(div: number, side: number): void {                                            // 42e6:0368
    const m = this.m;
    const sight = idiv(m[0xC124 + m[0x48]], 5 <= m[0x47] && m[0x47] < 20 ? 1 : 2);
    let nearest = 0xFF;
    for (let n = 0; n < 32; n++) {
      const e = DIVISIONS + DIV * (32 * (1 - side) + n);
      if (!(m[e + 0x15] & 4)) continue;
      const d = Math.max(Math.abs(m[div + 2] - m[e + 2]), Math.abs(m[div + 3] - m[e + 3]));
      if (d < sight && this.underControl(div)) {
        for (const q of this.chain(e)) if (this.rng.random(sight) >= d) m[q + 12] |= 2;
      }
      if (this.underControl(e)) nearest = Math.min(nearest, d);
    }
    if (nearest !== 0xFF && !(m[div + 0x15] & 0x20)) {
      for (const q of this.chain(div)) {
        if (this.rng.random(sight) >= nearest) m[q + 12] |= 2;
        else if (this.rng.random(10 * sight) === 0) m[q + 12] &= 0xFD;
      }
    }
  }

  // losses outside battles
  /** 27c4:0b1c: every battalion loses least + random(spread) machines with `chance` %, else random(spread / 2);
   * foot: infantry loses 6..15 times more. */
  casualties(div: number, chance: number, least: number, spread: number, foot = false): this {
    const m = this.m, side = idiv(this.number(div), 32), army = idiv(this.number(div), 8);
    const front = this.armyDivision(side) === div, chief = this.headquartersOf(side, army & 3) === div;
    const part = this.need(div).map((n, i) => this.percent(this.w(div + 6 + 2 * i), n));
    for (const q of [...this.chain(div)]) {
      const infantry = this.cat(q) === 0;
      let n = this.rng.random(100) < chance ? this.rng.random(spread) + least : this.rng.random(spread >> 1);
      if (foot && infantry) n *= this.rng.random(10) + 6;
      n = Math.min(n, this.w(q + 3));
      if (!n) continue;
      this.put(q + 3, this.w(q + 3) - n);
      const lead = m[q + 12] & 1;
      if (lead) {
        const staff = front ? [1, 2, 3].map((k) => this.post(side, k)) : [];
        if (chief) staff.push(this.leader(side, army & 3));
        for (const p of staff) this.officerHit(p, side);
        if (this.rng.random(100) === 0 && this.underControl(div)) m[div + 0x15] &= 0xFD;   // radio
      }
      if (!this.w(q + 3)) {
        this.battalionLost(q, div, side, army, lead, front, chief);
        continue;
      }
      this.addByte(q + 11, 2 * isqrt(least));
      const r = this.rng.random(5);
      this.lessByte(q + 9, (idiv(m[q + 11], 20) + 1) * isqrt(infantry ? idiv(n, 10) : n) + r);
      if (!infantry) this.addCapped(q + 5, this.rng.random(idiv(n, 3)), this.w(0x3130 + 2 * this.cat(q)));
    }
    m[div + 0x14] = 0;
    this.need(div).forEach((n, i) => this.put(div + 6 + 2 * i, muldiv(n, part[i], 100)));
    return this.save();
  }

  percent(have: number, need: number): number { return need ? Math.min(muldiv(have, 100, need), 999) : 999; }   // 245c:09aa

  battalionLost(q: number, div: number, side: number, army: number, lead: number, front: boolean, chief: boolean): void {   // 245c:0428
    const m = this.m;
    this.cut(q, div);
    m[q + 12] &= 0xFB;
    if (this.w(div)) {
      if (lead) {                                                                    // 27c4:0ace
        const rank = (k: number): number => m[0x838E + this.cat(k)];
        m[[...this.chain(div)].reduce((best, k) => rank(k) < rank(best) ? k : best) + 12] |= 1;
      }
      return;
    }
    this.unmark(div);
    for (let d = DIVISIONS + DIV * 8 * army; d < DIVISIONS + DIV * 8 * (army + 1); d += DIV) {
      if (m[d + 0x15] & 4) {
        if (chief) m[d + 0x15] |= 1;
        return;
      }
    }
    m[0x784 + 17 * army] &= 0xFB;
    m[this.leader(side, army & 3) + 0x1C] = 0;
    if (front) {                                                                     // 27c4:0a44
      for (let a = 4 * side; a < 4 * side + 4; a++) {
        if (m[0x784 + 17 * a] & 4) {
          m[0x784 + 17 * a] |= 2;
          break;
        }
      }
    }
  }

  officerHit(p: number, side: number): void {                                        // 27c4:086e
    const m = this.m, rnd = (n: number): number => this.rng.random(n);
    if (m[p + 0x1E] & 0x80) return;
    const well = !(m[p + 0x1E] & 0x40);
    let hit: "hurt" | "dead" | "now" | null = null;
    if (m[p + 0x1C] & 4) {
      if (well && rnd(20) === 2) hit = "hurt";
      else if (rnd(40) === 4) hit = "dead";
    }
    if ((m[p + 0x1E] & 7) === 2 || (m[p + 0x1E] & 7) === 3) {
      if (well && rnd(30) === 2) hit = "hurt";
      else if (rnd(50) === 4) hit = "dead";
    }
    if ((m[p + 0x1E] & 7) === 1 && this.w(0x5E + 2 * side) === 1) {
      if (well && rnd(40) === 2) hit = "now";
      else if (rnd(60) === 4) {
        m[p + 0x1E] |= 0x80;
        return;
      }
    }
    if (hit === "hurt" && this.w(0x5A + 2 * side) === 1) {                           // the message shows the successor and puts the man back
      const keep = m.slice(p, p + 31);
      this.replaceOfficer(p);
      m.set(keep, p);
    }
    if (hit === "hurt" || hit === "now") {
      this.lessByte(p + 0x16, rnd(20) + 10);
      m[p + 0x1E] |= 0x40;
    } else if (hit === "dead") this.replaceOfficer(p);
  }
}

/** 208c:155c, every hour: random events of single campaigns. */
export class Incidents extends Movement {
  weak(div: number): boolean {                                                       // 208c:05d8
    const q = [...this.chain(div)];
    if (!q.length) return false;
    if (this.mean(div, 9) < this.rng.random(20) + 20 && this.mean(div, 11) > 50 - this.rng.random(20)) return true;
    let size = 0;
    for (const p of q) size += idiv(this.w(p + 3), this.cat(p) ? 1 : 10);
    return size < this.rng.random(20) + 20;
  }

  partisans(): this {                                                                // 208c:06ba: Kursk, Normandy, Ardennes against the Axis
    if ([2, 3, 4].includes(this.campaign)) {
      for (let n = 0; n < 32; n++) {
        const div = DIVISIONS + DIV * n;
        if (this.m[div + 0x15] & 4 && (n % 8 === 7 || this.weak(div)) && this.rng.random(100) === 0) this.casualties(div, 10, 10, 5, true);
      }
    }
    return this.save();
  }

  fleet(): this {                                                                    // 208c:0838: Normandy, the ten northern rows, clear or cloudy
    if (this.campaign === 3 && this.m[0x48] < 2) {
      for (let n = 0; n < 32; n++) {
        const div = DIVISIONS + DIV * n;
        if (this.m[div + 0x15] & 4 && this.m[div + 3] < 10 && this.rng.random(50) === 0) this.casualties(div, 20, 20, 5);
      }
    }
    return this.save();
  }

  rockets(): this {                                                                  // 208c:0ab6: Normandy from June 13, 8:00..16:59, against seen Allies
    const m = this.m;
    if (this.campaign === 3 && m[0x45] > 5 && (m[0x45] !== 6 || m[0x46] > 12) && 8 <= m[0x47] && m[0x47] <= 16 && m[0x48] < 2) {   // clear or cloudy
      for (let n = 32; n < 64; n++) {
        const div = DIVISIONS + DIV * n;
        if (m[div + 0x15] & 4 && this.seen(div) && this.rng.random(150 - 20 * this.level(1)) === 0) this.casualties(div, 15, 30, 10);
      }
    }
    return this.save();
  }
}
