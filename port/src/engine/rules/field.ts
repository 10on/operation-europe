// The battle on the tactical map before it begins and what a player may do in it (scripts/battle_player.py). Rules: docs/COMBAT.md.
// new Field(dgroup) takes the image after 43ad:0204 (the lists of divisions) with DS:0x2FA8 (who leads the battle himself):
// prepareField(cells), then deploy() for the computer's regiments and position() for a player's, tell() for his orders, the battle of Tactics.
import { GARRISON, LISTS, MAP, RETREAT } from "./battle.ts";
import { ATTACK, EXIT, FORTS, GO, GRID, KINDS, LAND, LEAVE, MARCH, ONE, STAND, TARGETS, Tactics } from "./tactics.ts";

const NEW_LAND = 0xB4B6;                                                             // code of a cell in hexmap.dat -> code in memory
/** A code of memory for each class of land (the names are tables.json "ground"): 1 is the only bunker, 0x1F a bridge which may be a river. */
const CODE_OF_CLASS = [33, 17, 16, 21, 19, 20, 14, 15, 0x1F, 0, 1];

export type Command = "move" | "attack" | "blitz" | "defend" | "withdraw";
export type Refusal = "cannot-move" | "no-target" | "nobody-there" | "no-way-out" | "no-retreat";

export class Field extends Tactics {
  // the field
  /** cells: the class 0..10 of each of the 14 x 14 cells, by rows. */
  prepareField(cells: ArrayLike<number>): this {
    this.enrol();
    this.resetField();
    this.fill(Array.from(cells, (c) => CODE_OF_CLASS[c]));
    this.bunkers();
    return this;
  }

  enrol(): void {                                                                    // 3673:1860, 17f0: the battle records of the regiments
    let n = 0;
    for (const div of this.fighting()) {
      const side = div === GARRISON ? this.m[this.cityAt(...this.here) + 0x43] >> 4 & 1 : Math.floor(this.number(div) / 32);
      for (const q of this.chain(div)) {
        const r = 0xD0F8 + 10 * n++;
        this.m[q + 0xC] = this.m[q + 0xC] & 0x7F | side << 7;
        this.put(q + 7, r);
        this.m.set([0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0, 0, STAND, 0], r);
      }
    }
  }

  resetField(): void {                                                               // 3a96:04e0
    const m = this.m;
    m[RETREAT] = m[EXIT] = 0xFF;
    for (const a of [0x3C9E, ONE, 0x3DA4, 0x3DA6, 0x3DA2, 0x3DAA, 0x3DAC]) this.put(a, 0);
    for (let i = 0; i < 196; i++) m[GRID + i] &= 0xFC;
    m.fill(0, 0x3CA0, 0x3CA2);
    m.fill(0, KINDS, KINDS + 18);
    m.fill(0, TARGETS, TARGETS + 36);
  }

  /** A block of hexmap.dat as the game reads it (3a96:00de): the codes are translated, the two upper bits stay. */
  lay(block: ArrayLike<number>): void {
    this.fill(Array.from(block, (b) => this.m[NEW_LAND + ((b & 0x3F) <= 0x2A ? b & 0x3F : 0)] | b & 0xC0));
  }

  /** A bridge or a street of the field needs a bridge or a city on the map. */
  fill(codes: number[]): void {
    const [x, y] = this.here, land = this.m[MAP + x + 40 * y] & 15, whole = land === 1 || land === 10;
    codes.forEach((code, i) => {
      let k = code & 0x3F;
      if (!whole) k = k === 0x1F ? 0x15 : k === 0x20 ? 0x18 : k;
      this.m[LAND + i] = k | code & 0xC0;
    });
  }

  bunkers(): void {                                                                  // 3a96:03ba: the walls of the city are shared by its bunkers
    const city = this.cityAt(...this.here), cells: number[] = [];
    for (let i = 0; city && i < 196; i++) if (this.m[LAND + i] === 1) cells.push(i);
    const walls = city ? this.m[city + 0x23] : 0;
    this.m.fill(0xFF, FORTS, FORTS + 30);
    cells.forEach((i, k) => this.m.set([i % 14, Math.floor(i / 14), Math.floor(walls / cells.length) & 0xFF], FORTS + 3 * k));
    const rest = cells.length ? walls % cells.length : walls;                        // a mistake of the game: without bunkers it spoils the tables
    for (let k = 0; k < rest; k++) this.m[FORTS + 3 * k + 2]++;
  }

  // deployment
  position(q: number, x: number, y: number): "cannot-position" | null {
    const r = this.rec(q);
    if (this.m[r] !== 0xFF) {                                                        // 3af1:0324: taken from its place
      this.clear(...this.at(q));
      this.m[r] = this.m[r + 1] = 0xFF;
    }
    if (!this.mayStand(x, y, q)) return "cannot-position";
    this.putDown(q, x, y);
    return null;
  }

  // orders
  obeys(q: number): boolean { return this.byPlayer(this.divisionOf(q)) && this.alive(q) && this.fights(q); }   // 3ec8:0fca

  /** The seen enemy in the cell; 0 if nobody is there, null for an own regiment. */
  enemyAt(x: number, y: number, q: number): number | null {
    const t = this.regimentAt(x, y);
    if (!t || this.side(t) !== this.side(q) && !this.seen(t)) return 0;
    return this.side(t) !== this.side(q) ? t : null;
  }

  /** An order of the menu; null or why it is refused. */
  tell(q: number, kind: Command, x = 0, y = 0): Refusal | null {                     // 3ec8:0e08
    if (kind === "defend") this.setOrder(q, STAND, ...this.at(q));                   // 3ec8:042a
    else if (kind === "withdraw") {
      if (this.onlyLeaver(q)) this.m[EXIT] = 0xFF;
      if (!this.waysOut(q).length) return "no-retreat";
      if (!(this.passable(x, y, q) && this.mayLeave(x, y, q))) {
        this.noteExit(q);
        return "no-way-out";
      }
      this.setOrder(q, LEAVE, x, y);
    } else {
      const why = this.aimOrder(q, kind, x, y);
      if (why) {
        this.noteExit(q);
        return why;
      }
    }
    this.m[this.rec(q) + 8] = 0;
    this.noteExit(q);
    return null;
  }

  aimOrder(q: number, kind: "move" | "attack" | "blitz", x: number, y: number): Refusal | null {   // 3ec8:08ba
    const t = this.enemyAt(x, y, q);
    if (kind !== "move") {
      if (t) {
        this.follow(q, t, kind === "attack" ? ATTACK : MARCH);
        return null;
      }
      if (t === null && (kind === "attack" || !this.seen(this.regimentAt(x, y)))) return "no-target";   // blitz to an own seen regiment: its cell
      if (kind === "attack") {                                                       // a bunker, for the side that attacks the city
        if ((this.m[LAND + x + 14 * y] & 0x3F) !== 1 || this.side(q) !== this.sideOf(this.slot(0, 0))) return "nobody-there";
        this.setOrder(q, ATTACK, x, y);
        return null;
      }
    }
    if (!this.passable(x, y, q) || kind === "move" && t !== 0) return "cannot-move";
    this.setOrder(q, kind === "move" ? GO : MARCH, x, y);
    return null;
  }

  // the way out
  mayLeave(x: number, y: number, q: number): boolean {                               // 3ec8:000a
    const z = this.zone(x, y), div = this.divisionOf(q);
    if (this.busy(x, y) || !(0 < z && z < 9) || !(x === 0 || x === 13 || y === 0 || y === 13)) return false;
    const d = this.direction(div);
    if (d !== 9) return d === z - 1;                                                 // only where it came from
    const c = this.neighbour(z - 1);
    return !!c && this.canEnter(c[0], c[1], div) && (div === GARRISON || this.m[EXIT] === z - 1 || this.m[EXIT] === 0xFF);
  }

  waysOut(q: number): [number, number][] {                                           // 3ec8:0c20
    const out: [number, number][] = [];
    for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) if (this.passable(x, y, q) && this.mayLeave(x, y, q)) out.push([x, y]);
    return out;
  }

  onlyLeaver(q: number): boolean {                                                   // 3ec8:0cee
    const leaving = [...this.chain(this.divisionOf(q))].filter((p) => this.order(p) === LEAVE);
    return leaving.length === 1 && leaving[0] === q;
  }

  noteExit(q: number): void {                                                        // 3ec8:0f54: a division in the cell of the battle leaves by one side only
    const div = this.divisionOf(q);
    if (div === GARRISON || this.direction(div) !== 9) return;
    const leaving = [...this.chain(div)].find((p) => this.order(p) === LEAVE);
    const r = leaving === undefined ? 0 : this.rec(leaving);
    this.m[EXIT] = leaving === undefined ? 0xFF : this.zone(this.m[r + 5], this.m[r + 6]) - 1;
  }

  // the leading battalion has fallen
  override newLeader(div: number): void {                                            // 3beb:000e: a player names the next one, the computer the strongest
    const q = this.byPlayer(div) ? this.chooseLeader(div) : 0;
    if (q) this.m[q + 0xC] |= 1;
    else super.newLeader(div);
  }

  chooseLeader(_div: number): number { return 0; }                                   // nobody asked: as the computer does
}
