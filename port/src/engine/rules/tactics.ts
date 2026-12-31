// Battle on the tactical map with the orders of the computer (scripts/tactical_battle.py). Rules: docs/BATTLE_AI.md, docs/COMBAT.md.
// new Tactics(dgroup) takes the image with the map of the battle prepared (after 3a96:0592): deploy() and fight() run the whole battle.
// Step by step: beginBattle(), then advance() until it returns false (one tick a call); between the calls orders may be given by march(),
// stand(), follow(). Everything is in DGROUP except `ticks`: a copy of the image and that number continue the battle.
import { Battle, CELL_X, CELL_Y, COMMAND, DESTROYED, GARRISON, LISTS, MAP, MAX_STRENGTH, RETREAT, ROUND, WINNER, idiv, muldiv, same, type Cell }
  from "./battle.ts";
import * as cm from "./combat.ts";

export const GRID = 0x3CA2, LAND = 0xCF00;                                           // 14 x 14 bytes: who stands (bits 0-1: side + 1) and zone; kind of land
export const SIDE_NO = 0x3C99, SLOT_NO = 0x3C9C, KINDS = 0x3D68, TARGETS = 0x3D7A, ONE = 0x3DA0, EXIT = 0x3DA8;
export const FROM_X = 0x2FA4, FROM_Y = 0x2FA5, FORTS = 0x3DBE;
export const GO = 0, ATTACK = 1, MARCH = 2, LEAVE = 3, STAND = 4, NOTHING = 5;       // orders, +7 of the battle record; bit 7: the goal is a regiment
export const ROUNDS = 10, TICKS = 50;
const FAR = 0xFFFF;
const FACE_FROM = [2, 1, 3, 2, 3, 2, 0, 3], FACE_TO = [3, 0, 2, 3, 2, 3, 1, 2];
const nibble = (v: number): number => v & 8 ? -(v & 7) : v;
const inside = (x: number, y: number): boolean => 0 <= x && x < 14 && 0 <= y && y < 14;
const trunc = Math.trunc;

export class Tactics extends Battle {
  ticks = -1;                                                                        // ticks of the round already done; -1: the round is not started
  field: number[] = [];                                                              // costs of the last search for a way
  mover = 0;                                                                         // regiment for which a random place is searched

  // records and cells
  rec(q: number): number { return this.w(q + 7); }

  at(q: number): Cell {
    const r = this.rec(q);
    return [this.m[r], this.m[r + 1]];
  }

  alive(q: number): boolean { return !(this.m[this.rec(q)] & 0x80) && !!(this.m[q + 0xC] & 4); }   // 3864:1794: on the map

  seen(q: number): boolean { return !!(this.m[q + 0xC] & 2); }                       // 3864:1786

  side(q: number): number { return this.m[q + 0xC] >> 7; }                           // 3864:000e

  reach(q: number): number { return this.m[this.type(q) + 11]; }

  needsFuel(q: number): boolean { return this.m[this.type(q) + 10] !== 0; }

  order(q: number): number { return this.m[this.rec(q) + 7] & 0x7F; }                // 3864:1728

  aimed(q: number): number { return this.m[this.rec(q) + 7] >> 7; }                  // 3864:17f6

  aim(q: number): number { return this.w(this.rec(q) + 5); }

  goal(q: number): Cell {
    const r = this.rec(q);
    return [this.m[r + 5], this.m[r + 6]];
  }

  present(div: number): boolean {                                                    // 3864:17ae
    for (const q of this.chain(div)) if (this.alive(q)) return true;
    return false;
  }

  busy(x: number, y: number): boolean { return (this.m[GRID + x + 14 * y] & 3) !== 0; }   // 3864:1852

  zone(x: number, y: number): number { return this.m[GRID + x + 14 * y] >> 4; }

  land(x: number, y: number): number { return this.m[0xB31A + (this.m[LAND + x + 14 * y] & 0x3F)]; }   // 3808:034a

  cost(x: number, y: number, q: number): number { return this.m[0x3DFE + 8 * this.land(x, y) + this.cat(q)]; }   // 3a4a:0058

  passable(x: number, y: number, q: number): boolean { return this.cost(x, y, q) !== 0xFF; }   // 3808:036c

  distance(a: Cell, b: Cell): number { return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])); }   // 27c4:1424

  regimentAt(x: number, y: number): number {                                         // 3808:0556
    for (const d of this.fighting()) for (const q of this.chain(d)) if (same(this.at(q), [x, y])) return q;
    return 0;
  }

  byPlayer(div: number): boolean {                                                   // 3808:0534
    const s = this.sideOf(div);
    return this.w(COMMAND + 2 * s) !== 0 && this.w(0x5E + 2 * s) === 1;
  }

  fights(q: number): boolean { return this.arrived(this.divisionOf(q)); }            // 3864:1906

  // the way
  *around(x: number, y: number): Generator<Cell> {                                   // 3808:04e8
    for (let d = 0; d < 4; d++) {
      const a = x + this.m[0xB346 + d] - 1, b = y + this.m[0xB34A + d] - 1;
      if (inside(a, b)) yield [a, b];
    }
  }

  way(start: Cell, end: Cell, q: number, through = false): boolean {                 // 3a4a:0110: field of costs from start; stops beside end
    const far = this.field = new Array<number>(196).fill(FAR);
    const first = start[0] + 14 * start[1];
    far[first] = 0;
    const queue = [first];
    for (let i = 0; i < queue.length; i++) {
      const c = queue[i];
      for (const [x, y] of this.around(c % 14, idiv(c, 14))) {
        if (x === end[0] && y === end[1]) return true;
        const n = x + 14 * y;
        if (far[n] !== FAR) continue;
        const k = this.busy(x, y) && !through ? 0xFF : this.cost(x, y, q);
        if (k === 0xFF) continue;
        const v = far[n] = far[c] + k;
        let j = queue.length;
        while (v < far[queue[j - 1]]) j--;
        queue.splice(j, 0, n);
      }
    }
    return false;
  }

  nearest(x: number, y: number): [number, Cell | null] {                             // 3a4a:0088: the best step towards the start of the field
    let best = FAR, cell: Cell | null = null;
    for (const [a, b] of this.around(x, y)) {
      if (this.field[a + 14 * b] < best) {
        best = this.field[a + 14 * b];
        cell = [a, b];
      }
    }
    return [best, cell];
  }

  stepTime(x: number, y: number, q: number): number {                                // 3808:03a4
    const k = this.cost(x, y, q);
    if (k === 0xFF) return 0xFF;
    const o = this.commander(q), cat = this.cat(q);
    const speed = this.m[this.type(q) + 8] * (cat === 0 ? 2 : 1);
    const base = Math.max(this.m[0x3DFE + cat], 1);
    const slow = trunc((100 - speed) / 3) * k * 10;
    const v = trunc(slow / (base * 10)) - idiv(idiv(this.m[o + 0x1B], 5) + this.m[o + 0x13], 20) - idiv(this.m[q + 10], 20) + 3
      + idiv(this.m[q + 11], 20);
    return Math.max(5, Math.min(trunc(v / 2), 250));
  }

  // orders
  setOrder(q: number, kind: number, x: number, y: number): void {
    const r = this.rec(q);
    this.m[r + 5] = x;
    this.m[r + 6] = y;
    this.m[r + 7] = kind;
    this.m[r + 2] = 0xFF;
  }

  stand(q: number, kind = STAND): void { this.setOrder(q, kind, ...this.at(q)); }    // 3c49:0406

  march(q: number, x: number, y: number): void { this.setOrder(q, MARCH, x, y); }    // 3c49:08b0

  follow(q: number, target: number, kind = MARCH): void {
    const r = this.rec(q);
    this.put(r + 5, target);
    this.m[r + 7] = kind | 0x80;
    this.m[r + 2] = 0xFF;
  }

  slotOf(div: number): number {
    for (let i = 0; i < 18; i++) if (this.w(LISTS + 2 * i) === div) return i;
    throw new Error("the division is not in the battle");
  }

  targetDivision(q: number): number {                                                // 3c49:00ce
    const t = this.w(TARGETS + 2 * this.slotOf(this.divisionOf(q)));
    return t && this.present(t) ? t : 0;
  }

  hit(a: number, d: number): number {                                                // 3808:0224
    const v = a - d + 30;
    return v >= 1 ? Math.min(v, 99) : v < -14 ? 0 : 1;
  }

  weapon(q: number, t: number): number { return this.m[this.type(q) + (t && this.cat(t) === 3 ? 5 : 6)]; }   // 3808:025e

  armour(q: number): number { return this.m[this.type(q) + 7]; }                     // 3808:02b8

  pick(div: number, how: number, q: number): number {                                // 3c49:0148: 0 nearest, 1 most dangerous, 2 weakest armour
    let best = FAR, chosen = 0, danger = 0;
    for (const e of this.chain(div)) {
      if (!this.alive(e) || !this.seen(e)) continue;
      if (how === 0) {
        if (this.way(this.at(e), this.at(q), q)) {
          const v = this.nearest(...this.at(q))[0];
          if (v < best) { best = v; chosen = e; }
        }
      } else if (how === 1) {
        const threat = this.hit(this.weapon(e, q), this.armour(q));
        if (danger < threat && this.hit(this.weapon(q, e), this.armour(e)) > 1 && this.way(this.at(e), this.at(q), q)) {
          danger = threat;
          chosen = e;
        }
      } else {
        const v = this.armour(e);
        if (v < best && this.way(this.at(e), this.at(q), q)) { best = v; chosen = e; }
      }
    }
    return chosen;
  }

  randomPlace(div: number): Cell {                                                   // 3c49:032c: somewhere in the zone where that division came from
    const d = this.direction(div), low = d === 9 ? 5 : 0, high = d === 9 ? 9 : 14;
    for (let tries = 0; tries < 5000; tries++) {
      for (let y = low; y < high; y++) {
        for (let x = low; x < high; x++) {
          if ((d === 9 || this.zone(x, y) === d + 1) && this.passable(x, y, this.mover) && this.rng.random(100) < (d === 9 ? 15 : 30)) return [x, y];
        }
      }
    }
    throw new Error("no place in the zone: the game would hang");
  }

  hunt(div: number, how: number, q: number): void {                                  // 3c49:0926, 0940, 095a, 08d6
    const t = this.pick(div, how, q);
    if (t) this.follow(q, t);
    else {
      this.mover = q;
      this.march(q, ...this.randomPlace(div));
    }
  }

  wayOut(x: number, y: number, d: number): boolean {                                 // 3c49:0432: a cell of the edge to leave through
    const z = this.zone(x, y);
    if (this.busy(x, y) || !(0 < z && z < 9) || 0 < x && x < 13 && 0 < y && y < 13) return false;
    if (d !== 9) return d === z - 1;
    const cell = this.neighbour(z - 1);
    if (!cell || this.divisionAt(...cell)) return false;
    const div = this.slot(this.m[SIDE_NO], this.m[SLOT_NO]), city = this.cityAt(...cell);
    if (city && (this.m[city + 0x43] >> 4 & 1) !== this.sideOf(this.w(LISTS + 18))) return false;
    const land = this.m[MAP + cell[0] + 40 * cell[1]];
    for (const p of this.chain(div)) if (this.m[0x76 + 5 * (land & 15) + this.m[0xB9E2 + this.cat(p)]] === 0xFF) return false;
    if (land & 0xC0 && land & (this.sideOf(div) ? 0x80 : 0x40)) return false;
    return div === GARRISON || this.m[EXIT] === z - 1 || this.m[EXIT] === 0xFF;
  }

  leaveOrder(q: number): boolean {                                                   // 3c49:06d6, 05ca
    const div = this.divisionOf(q), d = this.direction(div);
    if (d === 9 && div !== GARRISON && ![...this.chain(div)].some((p) => this.order(p) === LEAVE)) this.m[EXIT] = 0xFF;
    let best = FAR, cell: Cell | null = null;
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < 14; x++) {
        if (this.passable(x, y, q) && this.wayOut(x, y, d) && this.way([x, y], this.at(q), q)) {
          const v = this.nearest(...this.at(q))[0];
          if (v < best) { best = v; cell = [x, y]; }
        }
      }
    }
    if (!cell) return false;
    this.setOrder(q, LEAVE, ...cell);
    if (d === 9 && div !== GARRISON) this.m[EXIT] = this.zone(...cell) - 1;
    return true;
  }

  leaveOrStand(q: number): void {                                                    // 3c49:1320
    if (!this.leaveOrder(q)) this.stand(q);
  }

  kind(div: number, everybody: boolean): number {                                    // 3c49:0768: 0 armour, 1 fast, 2 artillery, 3 infantry, 4 no fighters
    let n = 0;
    const c = [0, 0, 0, 0, 0, 0];
    for (const q of this.chain(div)) {
      if (!this.alive(q)) continue;
      n++;
      if (!this.seen(q) && !everybody) continue;
      if (this.reach(q) >= 2) c[5]++;
      else if (this.m[this.type(q) + 8] < 0x3D || this.cat(q) !== 3) c[this.m[0xB9EA + this.cat(q)]]++;
      else c[1]++;
    }
    if (c[4]) return 4;
    if (c[5] && n - c[5] < 4) return 2;
    if (c[2] >= idiv(2 * n, 3) || c[2] > 2) return 0;
    return c[1] >= idiv(2 * n, 3) || c[1] > 2 ? 1 : 3;
  }

  strength(i: number, everybody: boolean): number {                                  // 3c49:0edc
    let s = 0;
    for (let k = 0; k < 9; k++) {
      const d = this.slot(i, k);
      if (!d) continue;
      for (const q of this.chain(d)) {
        if (!this.alive(q) || !(everybody || this.seen(q) && this.fights(q))) continue;
        const men = this.w(q + 3), cat = this.cat(q);
        s += cat === 5 || cat === 6 || cat === 7 ? 1 : cat === 0 ? idiv(men, 10) + 1 : men;
      }
    }
    return Math.max(s & 0xFFFF, 1);
  }

  balance(div: number): number {                                                     // 3c49:0fc4: 1 hopeless .. 5 overwhelming
    const i = this.m[SIDE_NO], s = [this.strength(0, i === 0), this.strength(1, i === 1)];
    const own = s[i], enemy = s[1 - i];
    let ratio = idiv(Math.max(...s), Math.min(...s));
    if (ratio > 5) {
      const first = this.divisionAt(this.m[FROM_X], this.m[FROM_Y]);
      if (first) {
        if (first !== div) return enemy <= own ? 5 : 1;
        ratio = 5;
      }
    }
    if (own <= enemy) return ratio < 2 ? 3 : ratio === 2 || div === GARRISON ? 2 : 1;
    return ratio < 2 ? 3 : ratio === 2 ? 4 : 5;
  }

  spirit(div: number): number {                                                      // 3c49:10f8: 1 leaves the battle .. 5; below zero it wraps to 5
    let v = this.balance(div);
    const regs = [...this.chain(div)];
    const average = (f: number): number => idiv(regs.reduce((s, q) => s + this.m[q + f], 0) & 0xFFFF, Math.max(regs.length, 1));
    const nine = average(9), ten = average(10), tired = average(11);
    v += nine < 20 ? -1 : nine > 80 ? 2 : nine > 60 ? 1 : 0;
    v += ten < 10 ? -1 : ten > 60 ? 1 : 0;
    v -= tired > 80 ? 2 : tired > 60 ? 1 : 0;
    const side = this.sideOf(div);
    const o = div === GARRISON ? this.post(side, 1) : this.leader(side, this.group(div));
    if (o && !(this.m[o + 0x1E] & 0x80)) {
      const b = this.m[o + 0x15];
      v += b < 10 ? -2 : b < 30 ? -1 : b > 90 ? 3 : b > 80 ? 2 : b > 70 ? 1 : 0;
    }
    return Math.min(Math.max(v & 0xFF, 1), 5);
  }

  chooseDivision(i: number, k: number): void {                                       // 3c49:13be: whom the division fights
    const p = TARGETS + 2 * (9 * i + k);
    if (this.w(p) && this.present(this.w(p))) return;
    this.put(p, 0);
    const d = this.direction(this.slot(i, k));
    const cell = (v: number): Cell => [this.m[v + 2], this.m[v + 3]];
    if (d === 9) {
      if (same(cell(this.slot(0, 0)), [this.m[FROM_X], this.m[FROM_Y]])) this.put(p, this.slot(0, 0));
    } else if (i === 1) {
      for (let j = 0; j < 9; j++) {
        const e = this.slot(0, j);
        if (!e) continue;
        const from = this.direction(e);
        if (from === this.m[0xBA2E + 2 * d] || from === this.m[0xBA2F + 2 * d]) this.put(p, e);
      }
    } else {
      for (const e of [this.slot(1, 0), this.slot(1, 1)]) {
        if (same(cell(e), this.here)) {
          this.put(p, e);
          break;
        }
      }
    }
    if (!this.w(p)) this.put(p, this.slot(1 - i, 0));
  }

  orders(): void {                                                                   // 3c49:15de
    const one = this.w(ONE);
    if (one) {
      const div = this.divisionOf(one), i = this.sideOf(div) !== this.sideOf(this.slot(0, 0)) ? 1 : 0;
      this.m[SIDE_NO] = i;
      for (let k = 0; k < 9; k++) {
        if (this.slot(i, k) === div) {
          this.m[SLOT_NO] = k;
          break;
        }
      }
      this.command(one);
      this.put(ONE, 0);
      return;
    }
    for (let i = 0; i < 2; i++) {
      this.m[SIDE_NO] = i;
      for (let k = 0; k < 9; k++) {
        this.m[SLOT_NO] = k;
        const div = this.slot(i, k);
        if (div && !this.byPlayer(div) && this.arrived(this.divisionOf(this.w(div)))) this.divisionOrders(div);
      }
    }
  }

  divisionOrders(div: number): void {                                                // 3c49:155e
    const i = this.m[SIDE_NO], k = this.m[SLOT_NO];
    const spirit = this.w(div + 6) ? this.spirit(div) : 1;
    this.m[KINDS + 9 * i + k] = this.kind(div, true) | spirit << 4;
    this.chooseDivision(i, k);
    for (const q of this.chain(div)) if (this.alive(q)) this.command(q);
  }

  command(q: number): void {                                                         // 3c49:1334, 0e1a
    const div = this.divisionOf(q);
    if (this.needsFuel(q) && !this.w(div + 8)) return this.stand(q);
    const state = this.m[KINDS + this.slotOf(div)];
    if (!this.w(div + 6) || (state & 15) === 4 || state >> 4 === 1) return this.leaveOrStand(q);
    const t = this.targetDivision(q);
    if (div === GARRISON) {                                                          // 3c49:12c6
      if (t && this.reach(q) < 2 && this.spirit(t) < 3) return this.hunt(t, 0, q);
      return this.stand(q);
    }
    if (!t) return this.stand(q);
    const way = this.m[0xBA1A + 5 * (state & 15) + this.kind(t, false)];
    if (way === 0) this.hunt(t, 1, q);
    else if (way === 1) this.hunt(t, 0, q);
    else if (way === 2) this.hunt(t, 2, q);
    else if (way === 3) this.gunsFirst(t, q);
    else if (way === 4) {
      if (this.reach(q) > 1) this.support(q);
      else this.cover(q);
    } else if (way === 5 && !this.aroundFlank(t, q)) this.hunt(t, 0, q);
  }

  gunsFirst(div: number, q: number): void {                                          // 3c49:0b42, 0aa6
    for (const e of this.chain(div)) {
      if (this.alive(e) && this.reach(e) >= 2 && this.passable(...this.at(e), q) && this.way(this.at(e), this.at(q), q)) {
        return this.follow(q, e, this.cat(q) === 3 ? MARCH : ATTACK);
      }
    }
    this.hunt(div, 0, q);
  }

  support(q: number): void {                                                         // 3c49:0d9e: artillery
    if (!this.bestTarget(q)) {
      const t = this.targetDivision(q);
      if (t) {
        this.mover = q;
        return this.march(q, ...this.randomPlace(t));
      }
    }
    this.stand(q);
  }

  cover(q: number): void {                                                           // 3c49:0be8: the others stand before their artillery
    const div = this.divisionOf(q);
    const gun = [...this.chain(div)].find((p) => this.alive(p) && this.reach(p) >= 2);
    if (!gun) return this.stand(q);
    let d = this.direction(div);
    if (d === 9) d = 7 - this.direction(this.targetDivision(q)) & 0xFF;
    const [gx, gy] = this.at(gun);
    let best = FAR, cell: Cell | null = null;
    for (let i = 0; i < 5; i++) {
      const b = this.m[0xB9F2 + 5 * d + i & 0xFFFF];
      const x = gx + nibble(b >> 4), y = gy + nibble(b & 15);
      if (!inside(x, y)) continue;
      if (same(this.at(q), [x, y])) return this.stand(q);
      if (!this.busy(x, y) && this.way([x, y], this.at(q), q)) {
        const v = this.nearest(b >> 4, b & 15)[0];                                   // the game measures from the offsets, not from the regiment
        if (v < best) { best = v; cell = [x, y]; }
      }
    }
    if (cell && this.passable(...cell, q) && this.way(cell, this.at(q), q)) return this.march(q, ...cell);
    this.stand(q);
  }

  aroundFlank(div: number, q: number): boolean {                                     // 3c49:0974: to the edge where the target came from
    let d = this.direction(div);
    if (d === 9) d = this.m[EXIT];
    if (d === 0xFF) return false;
    let best = FAR, cell: Cell | null = null;
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < 14; x++) {
        if ((x === 0 || x === 13 || y === 0 || y === 13) && this.zone(x, y) === d + 1 && this.passable(x, y, q) && !this.busy(x, y)
          && this.way([x, y], this.at(q), q)) {
          const v = this.nearest(...this.at(q))[0];
          if (v < best) { best = v; cell = [x, y]; }
        }
      }
    }
    if (cell) this.march(q, ...cell);
    return cell !== null;
  }

  // what a regiment does in a tick
  value(e: number, q: number): number {                                              // 3864:1424
    if (this.aimed(q) && this.aim(q) === e) return 200;
    const a = this.hit(this.weapon(q, e), this.armour(e));
    if (a < 5) return a;
    const v = (a >> 1) + this.hit(this.weapon(e, q), this.armour(q));
    return v + (this.distance(this.at(e), this.at(q)) === 1 ? 50 : 0) & 0xFF;
  }

  bestTarget(q: number): number {                                                    // 3864:14cc
    const n = this.reach(q), [x0, y0] = this.at(q);
    let best = 0, chosen = 0;
    for (let y = y0 - n; y <= y0 + n; y++) {
      for (let x = x0 - n; x <= x0 + n; x++) {
        if (!inside(x, y) || !this.busy(x, y)) continue;
        const e = this.regimentAt(x, y);
        if (e && this.alive(e) && this.side(e) !== this.side(q) && this.seen(e)) {
          const v = this.value(e, q);
          if (best < v) { best = v; chosen = e; }
        }
      }
    }
    return chosen;
  }

  finished(q: number): boolean {                                                     // 3864:15ec
    if (this.order(q) === STAND) return false;
    if (this.order(q) === MARCH) return this.aimed(q) ? !this.alive(this.aim(q)) : same(this.goal(q), this.at(q));
    return true;
  }

  again(q: number): void {                                                           // 3864:1646: a new order after the old one
    const div = this.divisionOf(q);
    if (!this.w(div + 6)) this.stand(q, NOTHING);
    else if (!this.needsFuel(q) || this.w(div + 8)) {
      if (!this.byPlayer(div)) {
        if (this.finished(q) && !this.over()) {
          this.put(ONE, q);
          this.orders();
        }
        return;
      }
      if (!this.finished(q)) return;
      this.stand(q);
    } else this.stand(q);
    this.m[this.rec(q) + 8] = 0;
  }

  turn(q: number, face: number): void { this.m[this.rec(q) + 9] = this.cat(q) === 0 ? 0 : face; }   // 3673:020a

  faceCell(q: number, x: number, y: number): number {                                // 3673:0008
    const [a, b] = this.at(q);
    return x !== a ? x < a ? 2 : 3 : y < b ? 0 : 1;
  }

  faceUnit(q: number, t: number): number {                                           // 3673:003e
    const [x, y] = this.at(q), [a, b] = this.at(t);
    if (Math.abs(y - b) <= Math.abs(x - a)) return x - a < 1 ? 3 : 2;
    return y - b < 1 ? 1 : 0;
  }

  actTactical(q: number): void {                                                     // 3673:0d2e: one tick of one regiment
    const order = this.order(q);
    if (order === GO) {
      if (this.walk(q, this.m[this.rec(q) + 8]) === 3) this.again(q);
    } else if (order === ATTACK) this.attack(q);
    else if (order === MARCH) this.marchOn(q);
    else if (order === LEAVE) {
      if (this.walk(q, this.m[this.rec(q) + 8]) === 3) this.goOff(q);
    } else if (order === STAND) this.stay(q);
  }

  /** Fires at t if it is ready, else turns to it and goes on loading. */
  waitOrFire(q: number, t: number): boolean {
    const r = this.rec(q);
    if (this.readiness(q) <= this.m[r + 8]) {
      this.fire(q, t);
      return true;
    }
    if (this.cat(q)) this.turn(q, t ? this.faceUnit(q, t) : this.faceCell(q, ...this.goal(q)));
    return false;
  }

  attack(q: number): void {                                                          // 3673:07cc
    const n = this.m[this.rec(q) + 8];
    let t = 0;
    if (this.aimed(q)) {
      t = this.aim(q);
      if (!this.alive(t) || !this.seen(t)) this.again(q);                            // 3673:0164
      const near = this.alive(t) && this.seen(t) && this.distance(this.at(t), this.at(q)) <= this.reach(q);
      if (!near) {
        if (this.order(q) === ATTACK) this.walk(q, n);
        return;
      }
    } else if (this.distance(this.at(q), this.goal(q)) > this.reach(q)) {
      this.walk(q, n);
      return;
    }
    if (!this.waitOrFire(q, t)) this.m[this.rec(q) + 8] = n + 1;
  }

  marchOn(q: number): void {                                                         // 3673:0902
    const n = this.m[this.rec(q) + 8];
    if (!this.aimed(q) || this.alive(this.aim(q))) {
      const t = this.bestTarget(q);
      if (t) {
        if (!this.waitOrFire(q, t)) this.m[this.rec(q) + 8] = n + 1;
        return;
      }
      if (this.walk(q, n) !== 3) return;
    }
    this.again(q);
  }

  stay(q: number): void {                                                            // 3673:0c86
    const n = this.m[this.rec(q) + 8];
    if (this.fights(q)) {
      const t = this.bestTarget(q);
      if (t && this.waitOrFire(q, t)) return;
    }
    if (this.rng.random(10) < 2) this.look(q);
    if (n < this.readiness(q)) this.m[this.rec(q) + 8] = n + 1;
  }

  look(q: number): void {                                                            // 3a4a:03ca, 0310
    const n = this.m[0x3DB6 + this.cat(q)], [x0, y0] = this.at(q);
    for (let y = y0 - n; y <= y0 + n; y++) {
      for (let x = x0 - n; x <= x0 + n; x++) {
        const e = inside(x, y) ? this.regimentAt(x, y) : 0;
        if (!e || this.side(e) === this.side(q) || this.seen(e)) continue;
        const land = this.land(x, y), weather = this.m[0x48];
        let chance = (6 - this.distance([x, y], [x0, y0]) & 0xFF) * 20 & 0xFF;
        chance = Math.max(chance - (land === 6 ? 30 : land === 9 ? 20 : land === 10 ? 10 : 0), 0);
        chance = Math.max(chance - (weather === 2 ? 10 : weather === 3 ? 15 : weather === 4 ? 30 : weather === 5 ? 25 : 0), 0);
        if (this.rng.random(100) < chance) this.m[e + 0xC] |= 2;
      }
    }
  }

  nextCell(q: number, n: number, goal: Cell): 0 | 1 | 3 | Cell {                     // 3673:0414, 0510: 1 wait, 3 shut in, or the cell
    let best = 0xFF, open = false;
    for (const [x, y] of this.around(...this.at(q))) {
      if (this.busy(x, y)) continue;
      const time = this.stepTime(x, y, q);
      best = open ? Math.min(best, time) : time;
      open = true;
    }
    if (best === 0xFF) return 3;
    if (n < best) return 1;
    if (this.way(goal, this.at(q), q) || this.way(goal, this.at(q), q, true)) return this.nearest(...this.at(q))[1] ?? 0;
    return 0;
  }

  walk(q: number, n: number): number {                                               // 3673:0572: 0 a step, 1 not yet, 2 new order, 3 arrived
    const r = this.rec(q);
    for (let attempt = 0; attempt < 2; attempt++) {
      const order = this.order(q), aimed = this.aimed(q);
      if (order === MARCH && aimed && !this.alive(this.aim(q))) {
        this.again(q);
        return 2;
      }
      const goal = (order === ATTACK || order === MARCH) && aimed ? this.at(this.aim(q)) : this.goal(q);
      if (this.m[r + 2] === 0xFF) {
        const cell = this.nextCell(q, n, goal);
        if (cell === 1) {
          this.m[r + 8] = n + 1;
          return 1;
        }
        if (cell === 0) return 1;
        if (cell === 3) {
          this.again(q);
          return 2;
        }
        this.m[r + 4] = cell[0] | cell[1] << 4;
        this.m[r + 2] = this.stepTime(...cell, q);
      }
      if (n < this.m[r + 2]) {
        this.m[r + 8] = n + 1;
        return 1;
      }
      const x = this.m[r + 4] & 15, y = this.m[r + 4] >> 4;
      const done = this.step(q, x, y);
      if (done === 2) {
        this.again(q);
        return 2;
      }
      if (done === 3) return (order === GO || order === LEAVE || order === MARCH && !aimed) && same(this.goal(q), [x, y]) ? 3 : 0;
    }
    return 1;
  }

  step(q: number, x: number, y: number): number {                                    // 3673:02ee: 1 occupied, 2 cannot, 3 done
    const r = this.rec(q);
    if (this.needsFuel(q) && !this.w(this.divisionOf(q) + 8)) return 2;
    if (this.busy(x, y)) {
      this.m[r + 2] = 0xFF;
      return same(this.aimed(q) ? this.at(this.aim(q)) : this.goal(q), [x, y]) ? 2 : 1;
    }
    this.turn(q, this.faceCell(q, x, y));
    this.move(q, x, y);
    this.look(q);
    this.m[r + 8] = 0;
    return 3;
  }

  clear(x: number, y: number): void { this.m[GRID + x + 14 * y] &= 0xFC; }           // 3864:176a

  occupy(q: number, x: number, y: number): void {                                    // 3864:0f1e
    const r = this.rec(q);
    this.m[r] = x;
    this.m[r + 1] = y;
    this.m[GRID + x + 14 * y] = this.m[GRID + x + 14 * y] & 0xFC | this.side(q) + 1;
  }

  move(q: number, x: number, y: number): void {                                      // 3864:1288
    const old = this.at(q);
    this.occupy(q, x, y);
    this.clear(...old);
  }

  // fire
  fire(q: number, t: number): void {                                                 // 3673:0742, 39f5:050e
    if (!this.w(this.divisionOf(q) + 6)) return this.again(q);
    if (this.cat(q)) this.turn(q, t ? this.faceUnit(q, t) : this.faceCell(q, ...this.goal(q)));
    this.shot(q, t);
    if (this.w(DESTROYED)) {
      if (t) this.wipeOut(t);
      if (!this.over()) this.again(q);
    }
  }

  shellCost(t: number, q: number): number {                                          // 3808:02d6
    if (t) return this.ammoCost(t, q);
    const s = this.w(q + 3);
    return this.cat(q) ? s & 0xFF : (idiv(s, 50) & 0xFF) || 1;
  }

  shot(q: number, t: number): void {                                                 // 3db6:0cc8
    const s = this.side(q), r = this.rec(q);
    if ((this.w(0x5A + 2 * s) === 1 || this.seen(q)) && this.reach(q) < 2) {         // 3db6:0b0c: the flashes are drawn at random places
      const flashes = Math.min(idiv(this.shellCost(t, q), this.cat(q) ? 15 : 3) + 1, 5);
      for (let i = 0; i < flashes; i++) {
        this.rng.random(8);
        this.rng.random(10);
      }
    }
    const [x, y] = t ? this.at(t) : this.goal(q);
    const forts: number[] = [];
    for (let i = 0; i < 10 && this.m[FORTS + 3 * i] !== 0xFF; i++) forts.push(FORTS + 3 * i);
    const here = (p: number): boolean => this.m[p] === x && this.m[p + 1] === y;
    const fort = forts.find(here) ?? 0;
    const city = !t || forts.some((p) => here(p) && this.m[p + 2] !== 0);
    this.less(this.divisionOf(q) + 6, idiv(this.shellCost(t, q), 3));
    const T = t ? this.regiment(t) : null;
    const n = cm.lossesTactical(T, this.regiment(q), this.rng, this.m[0x48], this.m[0x3E56 + this.land(x, y)], this.m[0x47], this.m[0x4B],
      this.distance([x, y], this.at(q)), city);
    this.shots.push([q, t, n]);
    this.put(DESTROYED, 0);
    if (n && city) {
      if (fort) {
        this.lessByte(fort + 2, n);
        this.lessByte(this.cityAt(...this.here) + 0x23, n);
      }
    } else if (n) {
      const before = this.w(t + 3);
      this.less(t + 3, n);
      this.loseSupplies(t, before);
      if (this.w(t + 3) === 0) {
        this.put(t + 5, 0);
        this.put(DESTROYED, 1);
        this.addByte(q + 10, 1);
        this.addByte(q + 9, 3);
      } else if (T!.cat) {
        const k = this.rng.random(300);
        this.addCapped(t + 5, idiv(cm.skill(T!) * n & 0xFFFF, 700 - k), this.w(MAX_STRENGTH + 2 * T!.cat));
      }
    }
    this.m[r + 8] = 0;
  }

  wipeOut(t: number): void {                                                         // 39f5:0390
    this.clear(this.m[this.rec(t)] & 0x7F, this.m[this.rec(t) + 1] & 0x7F);
    const div = this.divisionOf(t), lead = this.m[t + 0xC] & 1;
    this.unlink(t, div);
    if (!(this.m[div + 0x15] & 4)) {
      for (const f of [8, 6, 10]) this.put(div + f, 0);
    } else {
      if (lead) {                                                                    // 3beb:05a2
        this.m[0x3C9A] = this.sideOf(div);
        this.m[0x3C9B] = div === GARRISON ? 0xFD : this.group(div);
        this.newLeader(div);
        for (const q of this.chain(div)) this.lessByte(q + 9, this.rng.random(3) + 2);
        if (this.m[div + 0x15] & 1) this.staffHit(div);
      }
      if (this.present(div)) return;
      this.off(div);
    }
    this.leave(div);
  }

  /** 3beb:02dc, 0240: here a wounded officer is replaced only for the text (the record comes back, the random number does not). */
  override hitOfficer(who: () => number, side: number): void {
    const r = this.rng.random(100);
    if (r >= 10) return;
    const p = who();
    if (!p || this.m[p + 0x1E] & 0x80 || this.m[p + 0x1E] & 8 && this.rng.random(100) < 50) return;
    this.put(0x3C9E + 2 * side, 0);
    if (r >= 5) {
      this.m[p + 0x1E] |= 0x40;
      const saved = this.m.slice(p, p + 31);
      this.replaceOfficer(p);
      this.m.set(saved, p);
      return;
    }
    if (p !== this.post(side, 1)) this.replaceOfficer(p);                            // the Army Commander is not replaced
    else this.m[p + 0x1E] |= 0x80;
    this.put(0x3DAA + 2 * side, 1);
  }

  off(div: number): void {                                                           // the last regiment is gone: 3673:0a42, 39f5:0390
    if (div !== GARRISON) {
      if (this.direction(div) === 9) this.m[RETREAT] = this.m[EXIT];
      return;
    }
    const city = this.cityAt(...this.here);
    let n = 0;
    for (const q of this.chain(div)) if (this.m[q + 0xC] & 4 && this.m[this.rec(q)] & 0x80) n++;
    const r = this.rng.random(n * 10 + 41);
    for (const f of [0x19, 0x1B, 0x17]) this.less(city + f, muldiv(this.w(city + f), r, 100));
    for (let i = 0; i < 6; i++) this.put(city + 0x26 + 5 * i, 0);
  }

  goOff(q: number): void {                                                           // 3673:0a42
    const div = this.divisionOf(q), r = this.rec(q);
    if (this.direction(div) === 9) {
      const [x, y] = this.neighbour(this.zone(...this.goal(q)) - 1) ?? this.here;
      const mine = this.sideOf(div) ? 0x80 : 0x40, cell = MAP + x + 40 * y;
      if (this.m[cell] & 0xC0 && !(this.m[cell] & mine)) return this.onMines(q, div, cell, mine);
    }
    this.clear(...this.at(q));
    this.m[r] |= 0x80;
    this.m[r + 1] |= 0x80;
    if (!this.present(div)) {
      this.off(div);
      this.leave(div);
    }
  }

  onMines(q: number, div: number, cell: number, mine: number): void {                // 3673:09bc, 3eab:00c8
    this.m[q + 0xC] |= 2;
    const before = this.w(q + 3);
    let n = 0;
    for (let i = 0; i < before; i++) if (this.rng.random(100) < 10) n++;
    this.put(DESTROYED, 0);
    if (n) {
      this.less(q + 3, n);
      this.loseSupplies(q, before);
      if (this.w(q + 3) === 0) {
        this.put(q + 5, 0);
        this.put(DESTROYED, 1);
      } else if (this.cat(q)) this.addCapped(q + 5, this.rng.random(n >> 1), this.w(MAX_STRENGTH + 2 * this.cat(q)));
    }
    this.m[this.rec(q) + 8] = 0;
    if (this.w(DESTROYED)) this.wipeOut(q);
    this.m[cell] |= mine;
    this.m[EXIT] = 0xFF;
    if (this.present(div)) for (const p of this.chain(div)) if (this.order(p) === LEAVE) this.again(p);
  }

  // the battle, step by step
  beginBattle(): this {
    this.tireCommanders();
    this.m[ROUND] = 0;
    this.ticks = -1;
    return this.save();
  }

  /** The orders of the computer for a round; false: the battle is decided. */
  beginRound(): boolean {
    if (this.over()) return false;
    if ([...this.fighting()].some((d) => !this.byPlayer(d))) this.orders();
    this.ticks = 0;
    this.save();
    return true;
  }

  tacticalTick(): boolean {                                                          // 3673:0e32, 0df6; false: the battle is decided
    for (let i = 0; i < 18; i++) {
      const div = this.w(LISTS + 2 * i);
      for (let q = div ? this.w(div) : 0; q; q = this.w(q)) {                        // a destroyed regiment keeps its link
        if (!this.alive(q)) continue;
        this.actTactical(q);
        if (this.over()) return false;
      }
    }
    return true;
  }

  /** false: that was the last round. */
  endRound(): boolean {
    this.ticks = -1;
    return ++this.m[ROUND] < ROUNDS;
  }

  /** The outcome: after the last round nobody has won, else finish() of the battle. */
  conclude(): void {
    this.ticks = -1;
    if (this.m[ROUND] >= ROUNDS) {
      this.m[WINNER] = 0xFF;
      if ((this.m[MAP + this.m[CELL_X] + 40 * this.m[CELL_Y]] & 15) === 1) this.garrisonBack();
      this.results();
    } else this.finish();
    this.save();
  }

  /** One tick, with the start of a round before it and its end after it; false: the battle is over and concluded, do not call again. */
  advance(): boolean {
    if (this.ticks >= 0 || this.beginRound()) {
      const on = this.tacticalTick();
      this.save();
      if (on && (++this.ticks < TICKS || this.endRound())) return true;
    }
    this.conclude();
    return false;
  }

  fight(): this {                                                                    // 3673:15e4 when the computer leads both sides
    this.beginBattle();
    while (this.advance());
    return this;
  }

  // deployment
  mayStand(x: number, y: number, q: number): boolean {                               // 3af1:0350
    const d = this.direction(this.divisionOf(q));
    return !this.busy(x, y) && this.zone(x, y) === (d === 9 ? 9 : d + 1) && this.passable(x, y, q);
  }

  firstFace(q: number): number {                                                     // 3af1:01fc
    const d = this.direction(this.divisionOf(q));
    if (d !== 9) return FACE_TO[d];
    const came: Cell = [this.m[FROM_X], this.m[FROM_Y]];
    for (let i = 0; i < 8; i++) if (same(this.neighbour(i), came)) return FACE_FROM[i];
    return 9;
  }

  putDown(q: number, x: number, y: number): void {                                   // 3af1:0c5a
    const r = this.rec(q);
    this.m[r + 5] = x;
    this.m[r + 6] = y;
    this.m[r + 7] = STAND;
    this.m[r + 8] = 0;
    this.turn(q, this.firstFace(q));
    this.occupy(q, x, y);
  }

  placeCentre(q: number): Cell {                                                     // 3af1:0bbe
    for (let y = 5; y < 9; y++) for (let x = 5; x < 9; x++) if (this.rng.random(10) < 2 && this.mayStand(x, y, q)) return [x, y];
    return this.anywhere(q);
  }

  anywhere(q: number): Cell {
    for (let tries = 0; tries < 5000; tries++) {
      for (let x = 0; x < 14; x++) for (let y = 0; y < 14; y++) if (this.mayStand(x, y, q) && this.rng.random(10) === 0) return [x, y];
    }
    throw new Error("no place for the regiment: the game would hang");
  }

  placeFront(q: number): Cell {                                                      // 3af1:0846: the defender, against the side of the main attack
    const d = this.direction(this.slot(0, 0));
    const [dx, dy, x0, y0] = [0, 1, 2, 3].map((i) => this.m[0xB854 + 4 * d + i]);
    const front: Cell[] = [];
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 4; b++) {
        const [i, j] = d === 1 || d === 6 ? [b, a] : [a, b];
        const x = x0 + i * dx & 0xFF, y = y0 + j * dy & 0xFF;
        if (this.m[0xB790 + x + 14 * y] >> d & 1) front.push([x, y]);
      }
    }
    const town = (x: number, y: number): boolean => (this.m[LAND + x + 14 * y] & 0x3F) === 1;
    for (const c of front) if (town(...c) && this.mayStand(...c, q)) return c;
    for (const c of front) if (this.rng.random(10) < 3 && this.mayStand(...c, q)) return c;
    for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) if (town(x, y) && this.mayStand(x, y, q)) return [x, y];
    return this.anywhere(q);
  }

  placeEdge(q: number): Cell {                                                       // 3af1:0804, 06d6
    const d = this.direction(this.divisionOf(q));
    const table = 0xB770 + (this.reach(q) > 1 ? 0 : 16) + (d === 0 || d === 2 || d === 5 || d === 7 ? 8 : 0);
    for (let i = 0; i < 8; i++) {
      const key = d << 4 & 0xFF | this.m[table + i];
      for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) if (this.m[0xB6AC + x + 14 * y] === key && this.mayStand(x, y, q)) return [x, y];
    }
    throw new Error("no place at the edge: the game takes a random cell");
  }

  deploy(): this {                                                                   // 3af1:0fa0, 0f2c
    for (let i = 0; i < 2; i++) {
      this.m[SIDE_NO] = i;
      this.m[0x3C9A] = this.sideOf(this.slot(i, 0));
      for (let k = 0; k < 9; k++) {
        const div = this.slot(i, k);
        if (!div) continue;
        this.m[SLOT_NO] = k;
        this.deployDivision(div);
      }
    }
    return this.save();
  }

  deployDivision(div: number): void {                                                // 3af1:0e4e
    const d = this.direction(div);
    if (d === 9 && [...this.chain(div)].some((q) => this.reach(q) > 1)) return this.deployGuns(div);
    for (const q of this.chain(div)) {
      if (this.at(q)[0] !== 0xFF) continue;
      const c = d !== 9 ? this.placeEdge(q) : div === GARRISON || this.number(div) % 8 < 6 ? this.placeFront(q) : this.placeCentre(q);
      this.putDown(q, ...c);
    }
  }

  deployGuns(div: number): void {                                                    // 3af1:0cbc: artillery first, the others before it
    let gun: Cell = [0, 0];
    for (const q of this.chain(div)) {
      if (this.reach(q) <= 1) continue;
      if (this.at(q)[0] === 0xFF) this.putDown(q, ...this.placeCentre(q));
      gun = this.at(q);
    }
    const z = 7 - this.direction(this.divisionAt(this.m[FROM_X], this.m[FROM_Y])) & 0xFF;
    for (const q of this.chain(div)) {
      if (this.at(q)[0] !== 0xFF || this.reach(q) !== 1) continue;
      let cell: Cell | null = null;
      for (let i = 0; i < 5 && !cell; i++) {
        const b = this.m[0xB874 + 5 * z + i & 0xFFFF];
        const x = gun[0] + nibble(b >> 4), y = gun[1] + nibble(b & 15);
        if (inside(x, y) && this.mayStand(x, y, q)) cell = [x, y];
      }
      this.putDown(q, ...cell ?? this.placeCentre(q));
    }
  }
}
