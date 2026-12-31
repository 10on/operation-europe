// How a division carries out its order, 42dc:0006 (scripts/order_model.py). Rules: docs/STRATEGIC_AI.md.
// new Orders(dgroup).execute() acts for the division DS:0x6C; battle: [from, target] when a battle starts.
import { MAP, idiv, same, type Cell } from "./battle.ts";
import { AT_CITY, AT_DIVISION } from "./movement.ts";
import { Commander, far } from "./ai.ts";

export const INTO = 0xC100;                                                          // word by kind of order: 1 = the march ends on the target cell, 0 = beside it
const DO = ["go", "attackCity", "attackUnit", "defend", "layMines", "sweep", "buildBridge", "blowBridge",
  "fromCity", "fromUnit", "repairCity", "repairUnit", "follow", "relax"] as const;

export class Orders extends Commander {
  battle: [Cell, Cell] | null = null;
  attacks: (div: number, goal: Cell) => boolean = () => true;                         // the answer of a player to "attack?" (4131:018d)

  execute(): void {
    const div = this.me, kind = this.m[div + 0xE], goal = this.target(div);
    if (!this.valid(div)) {
      this.clearOrders(div, 3);
      return;
    }
    if (!this[DO[kind]](div, goal)) {                                                // not there yet
      if (this.countDown(0)) this.m[div + 0xF] = 200;                                // leaving a prepared position takes hours as well
      if (this.countUp(idiv(99 - this.mean(div, 9), 35) + 1)) this.march(div, this.w(INTO + 2 * kind));
    }
  }

  valid(div: number): boolean {                                                      // 245c:02ea
    const kind = this.m[div + 0xE], goal = this.target(div);
    if (kind > 13 || goal[0] >= 40 || goal[1] >= 40) return false;
    if (AT_CITY.includes(kind)) return !!this.cityAt(...goal);
    return !AT_DIVISION.includes(kind) || !!this.alive(this.w(div + 0xC));
  }

  // Byte +0xF of a division: 255 new order, 201..  hours before it leaves, 200 on the way, 1..99 hours of preparation left, 0 ready.
  countDown(hours: number): boolean {                                                // 42e6:0c3e
    const a = this.me + 0xF;
    if (0 < this.m[a] && this.m[a] < 100) this.m[a]--;
    if (this.m[a] === 200 || this.m[a] === 255) this.m[a] = hours & 0xFF;
    return this.m[a] === 0;
  }

  countUp(hours: number): boolean {                                                  // 42e6:0c00
    const a = this.me + 0xF;
    if (99 < this.m[a] && this.m[a] < 200) this.m[a]++;
    if (this.m[a] === 255) this.m[a] = 200 - hours & 0xFF;
    return this.m[a] === 200;
  }

  beside(div: number, goal: Cell): boolean { return far(...this.cell(div), ...goal) <= 1; }   // 42e6:0a92: the target cell itself counts

  /** Hours of preparation: base + fatigue / 19 - (leadership of the commander, experience, ...) / n +- chance. */
  hours(base: number, parts: number, tired = 19, extra = 0): number {
    const luck = this.rng.random(this.w(0x5E + 2 * this.side) === 1 ? this.m[0x4B] + 1 : 3);
    return idiv(this.mean(this.me, 11), tired) - parts - extra + luck + base & 0xFF;
  }

  chief(): number {                                                                  // 245c:01c4: the army's commander, or the front's while the army is led by hand
    return this.m[this.army + 0x10] & 8 ? this.leader(this.side, this.myGroup) : this.post(this.side, 1);
  }

  battleHours(n: number): number {                                                   // 4131:01e8 city, 65; 4131:03b2 division, 60
    const d = this.me, p = this.chief();
    return this.hours(6, idiv(this.m[p + 0x13] + this.mean(d, 10) + this.mean(d, 9), n), 19, idiv(this.m[p + 0x15], 80));
  }

  machines(div: number, arms: number): number {                                      // 245c:0596
    let n = 0;
    for (const q of this.chain(div)) if (this.cat(q) === arms) n += this.w(q + 3);
    return n & 0xFFFF;
  }

  workHours(base: number, n: number, k: number): number {                            // 419e:0002, 021a, 4131:0596: engineers
    const d = this.me, p = this.chief();
    return this.hours(base, idiv(this.m[p + 0x13] + this.mean(d, 10), n), 19, k ? idiv(this.machines(d, 5), k) : 0);
  }

  // the orders; false: the division has to march
  go(div: number, goal: Cell): boolean {                                             // 42ca:0002
    if (!same(this.cell(div), goal)) return false;
    this.dropOrder(div);
    return true;
  }

  attackCity(div: number, goal: Cell): boolean {                                     // 4131:028a
    const city = this.cityAt(...goal);
    if (this.owner(city) === this.side) {
      this.dropOrder(div);
      return true;
    }
    if (!this.beside(div, goal)) return false;
    if (this.countDown(this.battleHours(65))) {
      let garrison = 0;
      if (this.sideAt(...goal) === 0xFF) for (let i = 0; i < 6; i++) garrison += this.w(city + 0x26 + 5 * i);
      if (this.sideAt(...goal) === 0xFF && !(garrison & 0xFFFF)) {
        this.m[city + 0x43] ^= 0x10;                                                 // an empty city is entered without a battle
        this.march(div, 1);
        if (this.sideAt(...goal) === this.side) {
          this.dropOrder(div);
          this.rethink();                                                            // 290a:06d2: both computers think again
        } else this.m[city + 0x43] ^= 0x10;
      } else this.startBattle(div, goal);
    }
    return true;
  }

  knownTarget(div: number, goal: Cell): number {                                     // 42e6:0b38
    const other = AT_DIVISION.includes(this.m[div + 0xE]) ? this.w(div + 0xC) : this.divisionAt(...goal);
    if (this.w(0x5E + 2 * this.side) === 1 || this.m[0x4B] < 2) {
      if (!(idiv(this.number(other), 32) === this.side ? this.underControl(other) : this.seen(other))) {
        this.dropOrder(div);
        return 0;
      }
    }
    return other;
  }

  attackUnit(div: number, goal: Cell): boolean {                                     // 4131:044c
    if (this.knownTarget(div, goal)) {
      if (!this.beside(div, goal)) return false;
      if (this.countDown(this.battleHours(60))) this.startBattle(div, goal);
    }
    return true;
  }

  startBattle(div: number, goal: Cell): void {                                       // 4131:00fe, 000c
    if (!this.canMove(div) || !this.w(div + 6)) return this.dropOrder(div);          // no fuel, no ammunition
    if (this.w(0x5E + 2 * this.side) === 1 && !(this.m[this.w(0x68) + 0x10] & 8) && this.underControl(div)) {
      if (this.attacks(div, goal)) this.beginBattle(div, goal);                      // a player decides himself; "no" changes nothing, the game asks again
      return;
    }
    if (this.mean(div, 11) >= this.rng.random(30) + 70) return this.dropOrder(div);  // 4131:000c: too tired
    for (const c of this.cells(...goal)) {                                           // waits until every own division beside the target is ready
      const d = this.divisionAt(...c);
      if (d && idiv(this.number(d), 32) === this.side && (this.m[d + 0xE] === 1 || this.m[d + 0xE] === 2) && this.m[d + 0xF]) return;
    }
    const d = this.divisionAt(...goal);                                              // a dug-in enemy four times as strong is left alone
    if (d && this.m[d + 0xE] === 3 && this.m[d + 0xF] === 0) {
      const own = this.strength(div) + 1 & 0xFFFF;
      if (!own) throw new Error("division by a strength of zero");
      if (idiv(this.strength(d) + 1 & 0xFFFF, own) > 3) return;
    }
    this.beginBattle(div, goal);
  }

  beginBattle(div: number, goal: Cell): void {
    const from = this.cell(div);
    this.battle = [from, goal];
    [this.m[0x2FA4], this.m[0x2FA5]] = from;
    [this.m[0x2FA2], this.m[0x2FA3]] = goal;
    this.put(0x2F8E, 1);
  }

  strength(div: number): number {                                                    // 1b73:011e
    let n = 0;
    for (const q of this.chain(div)) n += (idiv(this.w(q + 3), 10) + 1) * this.armsPower(q);
    return n & 0xFFFF;
  }

  armsPower(q: number): number {                                                     // 1b73:006e: a tank is worth fifty to a hundred infantrymen
    const cat = this.cat(q), flags = this.m[this.type(q) + 0xC];
    if (cat === 3) return flags & 0x10 ? 10 : flags & 8 ? 100 : 50;
    if (cat === 4) return flags & 8 ? 100 : 30;
    return cat < 8 ? [1, 10, 30, 0, 0, 3, 2, 2][cat] : 0;
  }

  defend(div: number, goal: Cell): boolean {                                         // 4131:0550, 0508
    if (!same(this.cell(div), goal)) return false;
    this.countDown(idiv(this.mean(div, 11), 30) - idiv(this.mean(div, 10) + this.m[this.chief() + 0x13], 55) + 4);
    return true;
  }

  work(div: number, goal: Cell, hours: [number, number, number], done: (a: number) => void): boolean {
    if (!this.beside(div, goal)) return false;
    if (this.countDown(this.workHours(...hours)) && this.sideAt(...goal) === 0xFF) {
      done(MAP + goal[0] + 40 * goal[1]);
      this.dropOrder(div);
    }
    return true;
  }

  layMines(div: number, goal: Cell): boolean {                                       // 419e:00a8
    if (this.mines(goal[0], goal[1], this.side) || same(this.cell(div), goal)) {
      this.dropOrder(div);
      return true;
    }
    return this.work(div, goal, [8, 45, 96], (a) => { this.m[a] |= this.side ? 0x80 : 0x40; });
  }

  sweep(div: number, goal: Cell): boolean {                                          // 419e:0172: mines of both sides
    if (this.mines(goal[0], goal[1], this.side)) {
      if (!this.beside(div, goal)) return false;
      if (!this.countDown(this.workHours(8, 45, 96))) return true;
      this.m[MAP + goal[0] + 40 * goal[1]] &= 0x3F;
    }
    this.dropOrder(div);
    return true;
  }

  buildBridge(div: number, goal: Cell): boolean {                                    // 419e:02c0
    if (this.land(...goal) !== 5) {
      this.dropOrder(div);
      return true;
    }
    return this.work(div, goal, [10, 35, 80], (a) => { this.m[a] = this.m[a] & 0xF0 | 10; });
  }

  blowBridge(div: number, goal: Cell): boolean {                                     // 4131:061a
    if (this.land(...goal) !== 10 || same(this.cell(div), goal)) {
      this.dropOrder(div);
      return true;
    }
    return this.work(div, goal, [5, 45, 0], () => this.bridgeLost(...goal));
  }

  ownCity(div: number, goal: Cell): number {                                         // 42e6:0ae8
    const city = this.cityAt(...goal);
    if (this.owner(city) !== this.side) {
      this.dropOrder(div);
      return 0;
    }
    return city;
  }

  fromCity(div: number, goal: Cell): boolean {                                       // 41f4:0ca6
    const city = this.ownCity(div, goal);
    return this.load(div, goal, city, city);
  }

  fromUnit(div: number, goal: Cell): boolean {                                       // 41f4:0d06
    const other = this.knownTarget(div, goal);
    return this.load(div, goal, other, 0, other);
  }

  /** What a player moves in the window of the exchange: ammunition, fuel, food to the division, less than 0 from it; null leaves it to the officers. */
  deal: (at: { division: number; city: number; other: number }) => number[] | null = () => null;

  /** 41f4:0bda, 0b22: the window opens for a player, unless the army of the division (with another division, the armies of both) acts on its own. */
  dealtByHand(div: number, city: number, other: number): boolean {
    const free = (d: number): boolean => !!(this.m[0x774 + 17 * (this.number(d) >> 3) + 0x10] & 8);
    return this.w(0x5E + 2 * (this.number(div) >> 5)) === 1 && !(free(div) && (city || free(other)));
  }

  load(div: number, goal: Cell, source: number, city = 0, other = 0): boolean {
    if (source) {
      if (!this.beside(div, goal)) return false;
      if (!this.countDown(this.transferHours(div))) return true;
      const amounts = this.dealtByHand(div, city, other) ? this.deal({ division: div, city, other }) : null;
      if (amounts) this.transferBy(div, city ? city + 0x17 : other + 6, city ? [60000, 60000, 60000] : this.need(other), amounts);
      else this.transfer(div, city, other);
    }
    this.dropOrder(div);                                                             // without a source it is dropped twice, the postponed one as well
    return true;
  }

  repairCity(div: number, goal: Cell): boolean {                                     // 419e:03c2
    if (!this.machines(div, 6)) {
      this.dropOrder(div);
      return true;
    }
    const city = this.ownCity(div, goal);
    return this.repair(div, goal, city, [0, 1, 2, 3, 4, 5].map((i) => city + 0x25 + 5 * i), 1);
  }

  repairUnit(div: number, goal: Cell): boolean {                                     // 419e:04a0
    if (!this.machines(div, 6)) {
      this.dropOrder(div);
      return true;
    }
    const other = this.knownTarget(div, goal);
    return this.repair(div, goal, other, other ? [...this.chain(other)].map((q) => q + 2) : [], 0);
  }

  repair(div: number, goal: Cell, source: number, places: number[], garrison: number): boolean {
    if (!source) return true;
    if (!this.beside(div, goal)) return false;
    this.m[div + 0xF] = 0;
    let left = idiv(this.machines(div, 6), 10) + 1, done = false;                    // machines an hour; 419e:0364
    for (const r of places) {
      const n = this.w(r + 1), broken = this.w(r + 3);
      if ((n || !garrison) && left && broken) {
        const k = Math.min(Math.min(left, broken) + n, this.w(0x3130 + 2 * this.m[0x3336 + 13 * this.m[r]])) - n;
        this.put(r + 3, broken - k);
        this.put(r + 1, n + k);
        left = left - k & 0xFFFF;
        done = true;
      }
    }
    if (!done) this.dropOrder(div);
    return true;
  }

  follow(div: number, goal: Cell): boolean {                                         // 42ca:004a
    if (this.knownTarget(div, goal)) return this.beside(div, goal);
    this.dropOrder(div);
    return true;
  }

  relax(div: number, goal: Cell): boolean {                                          // 42ca:00ac: rests until a rested battalion is found
    if (!same(this.cell(div), goal)) return false;
    if (this.countDown(idiv(99 - this.m[this.chief() + 0x14], 30) + 1) && this.m[div + 0x12] !== 0xFF) {
      for (const q of this.chain(div)) {
        if (this.rng.random(15) > this.m[q + 11]) {
          this.dropOrder(div);
          break;
        }
      }
    }
    return true;
  }
}
