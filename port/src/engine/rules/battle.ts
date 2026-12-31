// Automatic battle of main.exe, 3fe9:1420 (scripts/battle_sim.py). Works in place on a 64 KB image of DGROUP:
// new Battle(dgroup).run() changes regiments, divisions, officers, city and generator exactly like the game.
// The methods are in the order of the Python model; the addresses are those of the Ghidra functions they repeat.
import * as cm from "./combat.ts";
import { GameRng, STATE_DS } from "./rng.ts";

export type Cell = [number, number];

export const LISTS = 0x2FAE, GARRISON = 0xE946;                                      // 2 sides x 9 division pointers; the city garrison acts as a division
export const CELL_X = 0x2FA2, CELL_Y = 0x2FA3, RETREAT = 0x2FA6, WINNER = 0x2FA7, COMMAND = 0x2FA8;
export const ROUND = 0x3D9E, DESTROYED = 0x3DA2, MAP = 0x20B6, TYPES = 0x3332;
export const DIVISIONS = 0x14FC, DIV = 22, MAX_STRENGTH = 0x3130;

export const idiv = (a: number, b: number): number => Math.floor(a / b);
export const sum = (values: Iterable<number>): number => { let s = 0; for (const v of values) s += v; return s; };
export const same = (a: Cell | null, b: Cell): boolean => a !== null && a[0] === b[0] && a[1] === b[1];
export const isNight = cm.isNight;

/** 19f6:000a: a * b / c, signed 32-bit product, low word of the result; 0xFFFF when c == 0. */
export function muldiv(a: number, b: number, c: number): number {
  if (c === 0) return 0xFFFF;
  const p = Math.imul(a, b) >>> 0;
  return (p >= 0x80000000 ? -idiv(0x100000000 - p, c) : idiv(p, c)) & 0xFFFF;
}

export class Battle {
  m: Uint8Array;
  rng: GameRng;
  shots: [number, number, number][] = [];
  shotAt = 0;                                                                        // target of the last shot

  constructor(mem: Uint8Array) {
    this.m = mem;
    this.rng = new GameRng((mem[STATE_DS] | mem[STATE_DS + 1] << 8 | mem[STATE_DS + 2] << 16 | mem[STATE_DS + 3] << 24) >>> 0);
  }

  save(): this {
    for (let i = 0; i < 4; i++) this.m[STATE_DS + i] = this.rng.state >>> 8 * i;
    return this;
  }

  // memory
  w(a: number): number { return this.m[a & 0xFFFF] | this.m[a + 1 & 0xFFFF] << 8; }

  put(a: number, v: number): void { this.m[a & 0xFFFF] = v & 0xFF; this.m[a + 1 & 0xFFFF] = v >> 8 & 0xFF; }

  less(a: number, v: number): void { this.put(a, Math.max(this.w(a) - v, 0)); }      // 19f6:0090

  addByte(a: number, v: number, top = 99): void { this.m[a] = Math.min(this.m[a] + v, top); }   // 19f6:003a

  lessByte(a: number, v: number): void { this.m[a] = Math.max(this.m[a] - v, 0); }   // 19f6:004c

  addCapped(a: number, v: number, top: number): void { this.put(a, Math.min(this.w(a) + v, top)); }   // 19f6:0060

  *chain(head: number): Generator<number> {
    for (let q = this.w(head); q; q = this.w(q)) yield q;
  }

  slot(side: number, i: number): number { return this.w(LISTS + 2 * (9 * side + i)); }

  /** Divisions of the two battle lists. */
  *fighting(): Generator<number> {
    for (let i = 0; i < 18; i++) {
      const div = this.w(LISTS + 2 * i);
      if (div) yield div;
    }
  }

  // facts about units
  type(reg: number): number { return TYPES + 13 * this.m[reg + 2]; }

  cat(reg: number): number { return this.m[this.type(reg) + 4]; }

  sideOf(div: number): number { return this.m[this.w(div) + 0xC] >> 7; }             // 3864:001c, the bit of its first regiment

  divisionOf(reg: number): number {                                                  // 3864:002c
    for (const div of this.fighting()) for (const q of this.chain(div)) if (q === reg) return div;
    return 0;
  }

  number(div: number): number { return idiv(div - DIVISIONS, DIV); }

  group(div: number): number { return idiv(this.number(div), 8) & 3; }               // 245c:0048

  officer(test: (p: number) => unknown, side: number): number {
    for (let i = 0; i < 20; i++) {
      const p = 0x29C + 0x26C * side + 31 * i;
      if (this.m[p + 0x12] !== 0xFF && test(p)) return p;
    }
    return 0;
  }

  post(side: number, n: number): number { return this.officer((p) => (this.m[p + 0x1E] & 7) === n, side); }   // 1b73:02ee

  leader(side: number, group: number): number {                                      // 1b73:0334
    return this.officer((p) => this.m[p + 0x1C] & 4 && (this.m[p + 0x1C] & 3) === group, side);
  }

  commander(reg: number): number {                                                   // 3808:0064
    const side = this.m[reg + 0xC] >> 7, div = this.divisionOf(reg);
    if (this.w(COMMAND + 2 * side) || div === GARRISON) return this.post(side, 1);
    return this.leader(side, this.group(div));
  }

  regiment(reg: number): cm.Regiment {
    const m = this.m, t = this.type(reg), side = m[reg + 0xC] >> 7, o = this.commander(reg);
    const officer = { leader: m[o + 0x13], bravery: m[o + 0x15], inf: m[o + 0x18], arty: m[o + 0x19], tanks: m[o + 0x1A], exp: m[o + 0x1B] };
    return {
      cat: m[t + 4], at: m[t + 5], ap: m[t + 6], defence: m[t + 7], rng: m[t + 11], flags: m[t + 12], strength: this.w(reg + 3), b9: m[reg + 9],
      b10: m[reg + 10], fatigue: m[reg + 11], lead: !!(m[reg + 0xC] & 1), officer, armyLeader: m[this.post(side, 1) + 0x13], human: this.w(0x5E + 2 * side) !== 0,
    };
  }

  // map
  neighbour(d: number): Cell | null {                                                // 245c:0d3e
    const x = this.m[CELL_X] + this.m[0x536C + d] - 1 & 0xFF, y = this.m[CELL_Y] + this.m[0x5374 + d] - 1 & 0xFF;
    return x < 40 && y < 40 ? [x, y] : null;
  }

  divisionAt(x: number, y: number): number {                                         // 245c:011c
    if (this.m[MAP + x + 40 * y] & 0x30) {
      for (let div = DIVISIONS; div < DIVISIONS + 64 * DIV; div += DIV) if (this.m[div + 0x15] & 4 && this.m[div + 2] === x && this.m[div + 3] === y) return div;
    }
    return 0;
  }

  cityAt(x: number, y: number): number {                                             // 245c:016a
    if ((this.m[MAP + x + 40 * y] & 15) === 1) {
      for (let c = 0x1A7C; c < 0x1A7C + 21 * 0x44; c += 0x44) if (this.m[c] && this.m[c + 0x15] === x && this.m[c + 0x16] === y) return c;
    }
    return 0;
  }

  get here(): Cell { return [this.m[CELL_X], this.m[CELL_Y]]; }

  direction(div: number): number {                                                   // 3808:000e: 0..7 if the division stands beside the cell, else 9
    for (let d = 0; d < 8; d++) if (same(this.neighbour(d), [this.m[div + 2], this.m[div + 3]])) return d;
    return 9;
  }

  // readiness, order of the battle
  readiness(reg: number): number {                                                   // 3808:013e: ticks between two shots
    const r = this.regiment(reg), cat = r.cat === 4 && r.rng < 2 ? 3 : r.cat, arm = this.m[0xB312 + cat];
    let n = idiv(r.officer.exp, 5);
    if (arm < 3) n = Math.min(n + [r.officer.inf, r.officer.arty, r.officer.tanks][arm], 99);
    const v = (10 + idiv(r.fatigue, 30) - idiv(r.b10, 20)) * idiv(this.m[0x3DAE + cat], 10) - idiv(n, 10);
    return Math.max(5, Math.min(v, 255));
  }

  prepare(): void {
    const m = this.m;
    let n = 0;                                                                       // 3fe9:1286, battle records of 10 bytes at DS:0xD0F8
    for (const div of this.fighting()) {
      const side = div === GARRISON ? m[this.cityAt(...this.here) + 0x43] >> 4 & 1 : idiv(this.number(div), 32);
      for (const q of this.chain(div)) {
        m[q + 0xC] = m[q + 0xC] & 0x7F | side << 7;
        const p = 0xD0F8 + 10 * n;
        this.put(q + 7, p);
        m[p] = 0; m[p + 1] = 0xFF; m[p + 5] = 0; m[p + 6] = 0; m[p + 7] = 1; m[p + 8] = 0;
        n++;
      }
    }
    for (const div of this.fighting()) {                                             // 3fe9:11b8
      for (const q of this.chain(div)) {
        m[this.w(q + 7) + 1] = this.readiness(q);
        m[q + 0xC] |= 2;
      }
    }
    this.cityDamage();
    this.tireCommanders();
  }

  count(div: number): number { let n = 0; for (const _ of this.chain(div)) n++; return n & 0xFF; }   // 3864:009c

  cityDamage(): void {                                                               // 3fe9:1344
    const city = this.cityAt(...this.here);
    if (!city || this.rng.random(100) > 40) return;
    const last = [0, 0];                                                             // the game keeps only the last division of each side
    for (let side = 0; side < 2; side++) {
      for (let i = 0; this.w(LISTS + 18 * side + 2 * i); i++) last[side] = this.count(this.w(LISTS + 18 * side + 2 * i));
    }
    const n = last[0] - last[1];
    if (!(-4 <= n && n <= -1)) return;                                               // unsigned test 3fe9:13c3: all other branches are dead code
    this.lessByte(city + 0x23, muldiv(7, this.rng.random(101) + 50, 100) & 0xFF);
  }

  tireCommanders(): void {                                                           // 3673:1676
    const groups = new Set<number>();
    for (const d of this.fighting()) if (d !== GARRISON) groups.add(this.sideOf(d) * 4 + this.group(d));
    const cost = isNight(this.m[0x47]) ? 3 : 2;
    for (let side = 0; side < 2; side++) {
      if (this.w(COMMAND + 2 * side)) this.lessByte(this.post(side, 1) + 0x16, cost);
      else for (let g = 0; g < 4; g++) if (groups.has(side * 4 + g)) this.lessByte(this.leader(side, g) + 0x16, cost);
    }
  }

  over(): number {                                                                   // 3673:0d96: 0 goes on, 1 the defenders are gone, 2 the attackers
    let defenders = false;
    for (let i = 0; i < 9 && !defenders; i++) {
      const d = this.slot(1, i);
      defenders = d !== 0 && same([this.m[d + 2], this.m[d + 3]], this.here);
    }
    if (!defenders) return 1;
    return this.w(LISTS) ? 0 : 2;
  }

  run(): this {                                                                      // 3fe9:1420, 3fe9:1184
    this.m[RETREAT] = 0xFF;
    this.prepare();
    this.m[ROUND] = 0;
    let finished = false;
    while (!finished && this.m[ROUND] < 20) {
      this.retreats();
      finished = this.over() !== 0;
      for (let i = 0; !finished && i < 25; i++) finished = !this.tick();
      if (finished) this.finish();
      else this.m[ROUND]++;
    }
    if (!finished) {
      this.m[WINNER] = 0xFF;
      if ((this.m[MAP + this.here[0] + 40 * this.here[1]] & 15) === 1) this.garrisonBack();
      this.results();
    }
    return this.save();
  }

  tick(): boolean {                                                                  // 3fe9:0aba
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 9; i++) {
        const div = this.slot(side, i);
        if (div && this.arrived(div) && this.w(div + 6)) {
          for (let q = this.w(div); q; q = this.w(q)) {                              // 3fe9:0a7c; a destroyed regiment keeps its link
            if (!(this.m[this.w(q + 7)] & 0x80) && this.m[q + 0xC] & 4) {
              this.act(q);
              if (this.over()) return false;
            }
          }
        }
      }
    }
    return true;
  }

  arrived(div: number): boolean {                                                    // 3864:1906 with the division of its first regiment
    const order = this.m[div + 0xE], left = this.m[div + 0xF];
    const v = order === 0xFF ? 1 : left === 200 ? this.m[0x32F2] : left === 0 ? this.m[0x32F2 + order] : 2;
    return 6 - Math.min(v, 6) <= this.m[ROUND];
  }

  act(q: number): void {                                                             // 3fe9:0a3c
    const rec = this.w(q + 7);
    if (this.m[rec + 8] < this.m[rec + 1]) {
      this.m[rec + 8]++;
      return;
    }
    this.shoot(this.choose(q), q);
    if (this.w(DESTROYED)) this.removeDestroyed(this.shotAt);
  }

  choose(q: number): number {                                                        // 3fe9:097e
    const enemy = this.sideOf(this.w(LISTS)) === this.m[q + 0xC] >> 7 ? 1 : 0;
    const divs: number[] = [];
    for (let i = 0; i < 9; i++) {
      const d = this.slot(enemy, i);
      if (!d) break;
      divs.push(d);
    }
    const regs = [...this.chain(divs[this.rng.random(divs.length)])];
    return regs[this.rng.random(regs.length)];
  }

  shoot(t: number, q: number): void {                                                // 3fe9:07b6
    this.shotAt = t;
    const spent = idiv(this.ammoCost(t, q), 3);
    this.less(this.divisionOf(q) + 6, spent);
    const T = this.regiment(t), A = this.regiment(q);
    const n = cm.losses(T, A, this.rng, this.m[0x48], this.m[0x3E57], this.m[0x47], this.m[0x4B]);
    this.shots.push([q, t, n]);
    this.put(DESTROYED, 0);
    if (n) {
      const before = this.w(t + 3);
      this.less(t + 3, n);
      this.loseSupplies(t, before);
      if (this.w(t + 3) === 0) {
        this.put(DESTROYED, 1);
        this.addByte(q + 10, 1);
        this.addByte(q + 9, 3);
      } else if (T.cat) {
        const r = this.rng.random(300);
        this.addCapped(t + 5, idiv(cm.skill(T) * n & 0xFFFF, 700 - r), this.w(MAX_STRENGTH + 2 * T.cat));
      }
    }
    this.m[this.w(q + 7) + 8] = 0;
  }

  ammoCost(t: number, q: number): number {                                           // 3808:02d6
    const s = this.w(q + 3);
    if (this.cat(q)) return s & 0xFF;
    return (idiv(s, this.cat(t) === 0 ? 10 : 50) & 0xFF) || 1;
  }

  loseSupplies(t: number, before: number): void {                                    // 3db6:07ee, 0904, 09b8
    const div = this.divisionOf(t), lost = before - this.w(t + 3);
    const share = (field: number, need: (p: number) => number): void => {
      let total = 0;
      for (const p of this.chain(div)) total += need(p) * (p === t ? before : this.w(p + 3));
      const part = muldiv(need(t) * lost & 0xFFFF, muldiv(this.w(div + field), 100, total & 0xFFFF), 100);
      this.less(div + field, part);
    };
    const fuel = (p: number): number => this.m[this.type(p) + 10];
    if (fuel(t)) {
      let carried = false;
      for (const p of this.chain(div)) if (fuel(p) && this.w(p + 3)) { carried = true; break; }
      if (carried) share(8, fuel);
      else this.put(div + 8, 0);
    }
    share(6, (p) => this.w(0x3140 + 2 * this.cat(p)));
    share(10, (p) => this.w(0x3150 + 2 * this.cat(p)));
  }

  removeDestroyed(t: number): void {                                                 // 3fe9:01b6
    const div = this.divisionOf(t), lead = this.m[t + 0xC] & 1;
    this.unlink(t, div);
    if (!(this.m[div + 0x15] & 4)) {
      for (const f of [8, 6, 10]) this.put(div + f, 0);
      this.leave(div);
    } else if (lead && div !== GARRISON) {                                           // 3fe9:019a
      this.newLeader(div);
      if (this.m[div + 0x15] & 1) this.staffHit(div);
    }
  }

  unlink(t: number, div: number): void {                                             // 3864:12ce
    const side = this.sideOf(div);
    this.cut(t, div);
    this.m[t + 0xC] &= 0xFB;
    if (this.w(div)) return;
    this.m[div + 0x15] &= 0xFB;
    if (div === GARRISON) return;
    this.m[MAP + this.m[div + 2] + 40 * this.m[div + 3]] &= 0xCF;
    const g = side * 4 + this.group(div);
    for (let i = 0; i < 8; i++) if (this.m[DIVISIONS + DIV * (8 * g + i) + 0x15] & 4) return;
    this.m[0x784 + 17 * g] &= 0xFB;
  }

  /** Takes regiment q out of the chain of a division. */
  cut(q: number, div: number): void {
    let p = div;
    for (let i = 0; this.w(p) !== q; i++) {
      if (i > 0xFFFF) throw new Error("the regiment is not in the division");         // the model would loop forever
      p = this.w(p);
    }
    this.put(p, this.w(q));
  }

  leave(div: number): void {                                                         // 3864:1396
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 9; i++) {
        if (this.slot(side, i) === div) {
          for (let k = i; k < 8; k++) this.put(LISTS + 2 * (9 * side + k), this.slot(side, k + 1));
          this.put(LISTS + 2 * (9 * side + 8), 0);
          return;
        }
      }
    }
  }

  newLeader(div: number): void {                                                     // 3beb:0132: the strongest regiment, infantry counts / 10
    const size = (p: number): number => idiv(this.w(p + 3), this.cat(p) === 0 ? 10 : 1);
    const regs = [...this.chain(div)];
    this.m[regs.reduce((best, q) => size(q) > size(best) ? q : best) + 0xC] |= 1;
  }

  staffHit(div: number): void {                                                      // 3fe9:000a, 0022
    const side = this.sideOf(div), group = this.group(div);
    this.hitOfficer(() => this.leader(side, group), side);
    const army = this.armyDivision(side);
    if (!army || this.group(army) !== group) return;                                 // no army HQ: group(0) is -2, never equal
    for (const n of [1, 3, 2]) this.hitOfficer(() => this.post(side, n), side, n !== 1);
  }

  hitOfficer(who: () => number, side: number, killed = true): void {
    const r = this.rng.random(100);
    if (r >= 10) return;
    const p = who();
    if (!p || this.m[p + 0x1E] & 0x80 || this.m[p + 0x1E] & 8 && this.rng.random(100) < 50) return;
    if (r >= 5) this.m[p + 0x1E] |= 0x40;
    else if (killed) this.replaceOfficer(p);
    else this.m[p + 0x1E] |= 0x80;
  }

  replaceOfficer(p: number): void {                                                  // 1b73:048a, 0400
    const m = this.m, q = 0x5396;
    m[p + 0x1E] |= 0x80;
    for (let k = 0; ; k++) {
      m[p + k] = m[q + k];
      if (!m[q + k]) break;
    }
    for (let f = 0x13; f <= 0x1A; f++) m[p + f] = 30;
    m[p + 0x1B] = 0;
    const side = (m[p + 0x12] & m[0x13E]) === 0 ? 1 : 0;
    const low = m[0x5392 + 2 * side], high = m[0x5393 + 2 * side];
    let best = low;
    for (let i = 0; i < 20; i++) {
      const o = 0x29C + 0x26C * side + 31 * i;
      if (m[o + 0x12] !== 0xFF && m[o + 0x1E] & 0x80) best = Math.max(best, m[o + 0x1D]);
    }
    m[p + 0x1D] = high > best ? best + 1 : this.rng.random(high - low + 1) + low & 0xFF;
  }

  armyDivision(side: number): number {                                               // 245c:0ca6, 0c46
    for (let g = 0; g < 4; g++) {
      if ((this.m[0x784 + 17 * (4 * side + g)] & 6) === 6) {
        for (let i = 0; i < 8; i++) {
          const d = DIVISIONS + DIV * (8 * (4 * side + g) + i);
          if ((this.m[d + 0x15] & 5) === 5) return d;
        }
        return 0;
      }
    }
    return 0;
  }

  // retreats
  canEnter(x: number, y: number, div: number): boolean {                             // 3fe9:0c58
    if (this.divisionAt(x, y)) return false;
    const city = this.cityAt(x, y);
    if (city && (this.m[city + 0x43] >> 4 & 1) !== this.sideOf(this.w(LISTS + 18))) return false;
    const land = this.m[MAP + x + 40 * y] & 15;
    for (const p of this.chain(div)) if (this.m[0x76 + 5 * land + this.m[0xBC7E + this.cat(p)]] === 0xFF) return false;
    return !this.mines(x, y, this.sideOf(div));
  }

  mines(x: number, y: number, side: number): boolean { return !!(this.m[MAP + x + 40 * y] & (side === 0 ? 0x40 : 0x80)); }   // 245c:0eb2

  retreats(): void {                                                                 // 3fe9:0f66
    const size = [0, 0];
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 9; i++) {
        const div = this.slot(side, i);
        if (div) {
          if (this.w(div + 6) === 0 && this.rng.random(100) < 30) this.retreat(div);
          size[side] = size[side] + this.count(div) & 0xFF;
        }
      }
      if (size[side] === 0) return;
    }
    const weak = size[0] > size[1] ? 1 : 0;
    const reserve = (div: number): boolean => (this.number(div) & 7) >= 6;
    if (idiv(Math.max(...size), Math.min(...size)) > 5) {
      for (let i = 0; i < 9; i++) {
        const div = this.slot(weak, i);
        if (div && div !== GARRISON && !reserve(div) && this.rng.random(100) < 20) {
          this.retreat(div);
          if (this.over()) return;
        }
      }
    }
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 9; i++) {
        const div = this.slot(side, i);
        if (div && div !== GARRISON && reserve(div)) {
          let chance = 20;
          for (let d = 0; d < 8; d++) {
            const cell = this.neighbour(d);
            if (cell && this.canEnter(cell[0], cell[1], div)) chance += 10;
          }
          if (this.rng.random(100) < chance) {
            this.retreat(div);
            if (this.over()) return;
          }
        }
      }
    }
  }

  retreat(div: number): void {                                                       // 3fe9:0da8
    if (this.direction(div) === 9 && div !== GARRISON) {
      const side = this.sideOf(div);
      for (let d = 0; d < 8; d++) {
        const cell = this.neighbour(d);
        if (!cell || !this.canEnter(cell[0], cell[1], div)) continue;
        if (!this.mines(cell[0], cell[1], 1)) this.m[RETREAT] = d;
        else if (!this.mines(cell[0], cell[1], side)) {
          this.minefield(cell, div);
          return;
        }
      }
      if (this.m[RETREAT] !== 0xFF) this.leave(div);
    }
    if (this.direction(div) !== 9) this.leave(div);
    if (div === GARRISON) {
      const city = this.cityAt(...this.here);
      const r = this.rng.random(this.count(div) * 10 + 41);
      for (const f of [0x19, 0x1B, 0x17]) this.less(city + f, muldiv(this.w(city + f), r, 100));
      for (let i = 0; i < 6; i++) this.put(city + 0x26 + 5 * i, 0);
      this.leave(div);
    }
  }

  minefield(cell: Cell, div: number): void {                                         // 3fe9:0d24, 08a6
    const regs = [...this.chain(div)];
    const t = regs[this.rng.random(regs.length)];
    const before = this.w(t + 3);
    let n = 0;
    for (let i = 0; i < before; i++) if (this.rng.random(100) < 10) n++;
    this.put(DESTROYED, 0);
    if (n) {
      this.less(t + 3, n);
      this.loseSupplies(t, before);
      if (this.w(t + 3) === 0) {
        this.put(t + 5, 0);
        this.put(DESTROYED, 1);
      } else if (this.cat(t)) this.addCapped(t + 5, this.rng.random(n >> 1), this.w(MAX_STRENGTH + 2 * this.cat(t)));
    }
    this.m[this.w(t + 7) + 8] = 0;
    if (this.w(DESTROYED)) this.removeDestroyed(t);
    this.m[MAP + cell[0] + 40 * cell[1]] |= this.sideOf(div) === 0 ? 0x40 : 0x80;
  }

  // the end
  finish(): void {                                                                   // 3fe9:0b56
    const end = this.over(), [x, y] = this.here;
    const inCity = (this.m[MAP + x + 40 * y] & 15) === 1;
    if (end === 1) {
      this.m[WINNER] = this.sideOf(this.w(LISTS));
      if (inCity) {
        const city = this.cityAt(x, y);
        let held = false;
        for (let i = 0; i < 6 && !held; i++) held = this.w(city + 0x26 + 5 * i) !== 0;
        if (held) this.m[WINNER] = 0xFF;
        else {
          this.m[city + 0x43] ^= 0x10;
          this.rethink();
        }
      }
    }
    if (end === 2) {
      this.m[WINNER] = this.sideOf(this.w(LISTS + 18) || this.w(LISTS + 20));
      if (inCity) this.garrisonBack();
    }
    this.results();
  }

  /** 290a:06d2: the computer's armies choose their goals again. */
  rethink(): void {
    for (let side = 0; side < 2; side++) {
      if (this.w(0x5E + 2 * side) !== 1 && this.w(0x2052 + 0x2A * side)) this.newGoals(side);
    }
  }

  newGoals(side: number): void {
    for (let g = 0; g < 4; g++) this.m[0x784 + 17 * (4 * side + g)] |= 0x10;
  }

  garrisonBack(): void {                                                             // 3673:0ff8
    if (this.w(LISTS + 18) !== GARRISON) return;
    const city = this.cityAt(...this.here);
    this.put(city + 0x19, this.w(city + 0x19) + this.w(GARRISON + 8));
    this.put(city + 0x17, this.w(city + 0x17) + this.w(GARRISON + 6));
    for (const q of this.chain(GARRISON)) {
      let left = this.w(q + 3);
      const top = this.w(MAX_STRENGTH + 2 * this.cat(q));
      for (let i = 0; i < 6; i++) {
        const p = city + 0x25 + 5 * i;
        if (this.m[p] === this.m[q + 2]) {
          const n = Math.min(left, top * 3 - this.w(p + 1) & 0xFFFF);
          this.put(p + 1, this.w(p + 1) + n);
          left -= n;
          this.addCapped(p + 3, this.w(q + 5), top);
          if (left === 0) break;
        }
      }
    }
  }

  results(): void {                                                                  // 3673:1128, 1234
    const night = isNight(this.m[0x47]), m = this.m;
    for (const div of this.fighting()) {
      for (const q of this.chain(div)) {
        if (m[WINNER] !== 0xFF) {
          if (this.sideOf(div) === m[WINNER]) this.addByte(q + 9, 1);
          else this.lessByte(q + 9, 1);
        }
        if (night) this.lessByte(q + 9, 1);
        this.addByte(q + 10, 1);
        const r = this.rng.random(m[ROUND] + 1);
        this.addByte(q + 11, night ? Math.min(r + 5, 10) : Math.min(r, 5));
      }
    }
    for (const div of this.fighting()) for (const q of this.chain(div)) this.put(q + 7, 0);
  }
}
