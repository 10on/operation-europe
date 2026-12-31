// One turn of the strategic mode: the main loop 1977:03dc around all other rules (scripts/turn_model.py). Rules: docs/STRATEGY.md.
import { COMMAND, DIV, DIVISIONS, GARRISON, LISTS, MAP, MAX_STRENGTH, RETREAT, WINNER, muldiv, type Cell } from "./battle.ts";
import { Air } from "./air.ts";
import { records } from "./supply.ts";

const FLAGS = 0x2F8C, BATTLE = 0x2F8E;                                               // 1 new month, 2 midnight or noon, 4 new hour; a battle has been started
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const EVERYONE = range(64).map((n) => DIVISIONS + DIV * n);

export type Report = { division: number; battle: { at: Cell; from: Cell; winner: number | null } | null; waits?: true };   // waits: a player has to say who leads the battle; then fightOn()

export class Turn extends Air {
  leads: (side: number) => boolean = () => false;                                    // does the player lead this battle in person
  pause = false;                                                                     // stop before a battle that a player may lead

  /** The turn of the next division, its battle and the clock. */
  turn(): Report {
    this.openTurn();
    return this.closeTurn();
  }

  /** Everything before the division acts. Between openTurn() and closeTurn() a player gives orders: the menu of the game opens here. */
  openTurn(): void {
    const m = this.m, n = m[0x2012 + m[0x2011]];
    this.now(n);
    this.tidy();
    m[0x56 + this.side] |= 0x80;                                                     // 1d9b:0934: the opening speech
    if (m[FLAGS] & 2) {                                                              // 1e47:00e0
      if (m[0x47] === 0) this.dayIncome();
      else if (m[0x47] === 12) this.noon().events();
    }
    if (m[FLAGS] & 4) {
      this.weather();                                                                // 1e8e:0b4a
      this.airHour();
      this.specialHour();
      this.incidents();
      this.zones();                                                                  // 2270:0efc
      this.requests();
      this.scheduled();
    }
    m[FLAGS] = 0;
    this.put(BATTLE, 0);
    for (let i = 0; i < 3; i++) this.put(0x6E + 2 * i, this.post(this.side, i + 1));
    this.put(0x74, this.leader(this.side, this.myGroup));
  }

  closeTurn(): Report {
    const m = this.m, n = m[0x2012 + m[0x2011]];
    if (this.orders()) this.execute();
    if (!this.w(BATTLE)) { this.nextTurn(); return { division: n, battle: null }; }
    this.gather();
    if (this.pause && this.commanders().some(({ asked }) => asked)) return { division: n, battle: this.place, waits: true };
    this.wage();
    return this.endBattle();
  }

  /** The menu "Battle Screen: all" of a new game (DS:0x52 = 1), when set: battles in touch with a player go by the rules of the tactical map, the computer
   * orders the regiments of both sides. Without it every battle nobody leads is automatic, as with "Battle Screen: none". */
  onMap: (() => void) | null = null;

  /** 43ad:0766: the battle nobody leads in person. Whether it goes on the map is asked before the commanders are, so it depends on the battle before (43ad:05c8). */
  wage(): void {
    const map = this.onMap && this.lastContact;
    this.command();
    if (map) this.onMap!(); else this.run();
  }

  /** DS:0x2FAC: was a player in touch with the last battle. main.exe starts with 1. */
  lastContact = true;

  private get place(): NonNullable<Report["battle"]> { return { at: this.here, from: [this.m[0x2FA4], this.m[0x2FA5]], winner: null }; }

  /** After the battle, whoever has led it: its consequences and the clock. */
  endBattle(): Report {
    const m = this.m, report: Report = { division: m[0x2012 + m[0x2011]], battle: this.place };
    this.aftermath();
    this.save();
    if (m[WINNER] !== 0xFF) report.battle!.winner = m[WINNER];
    this.nextTurn();
    return report;
  }

  now(n: number): void {
    const side = n >> 5, army = n >> 3 & 3, m = this.m;
    m[0x62] = side; m[0x66] = army; m[0x6A] = n & 7;
    this.put(0x64, 0x21A + 65 * side);
    this.put(0x68, 0x774 + 17 * (4 * side + army));
    this.put(0x6C, DIVISIONS + DIV * n);
  }

  /** 2360:000a, before every turn: repairs of the records. */
  tidy(): void {
    const m = this.m;
    for (const d of EVERYONE) {
      if (!this.alive(d)) continue;
      if (this.sideAt(...this.cell(d)) !== this.number(d) >> 5) this.mark(d);
      this.need(d).forEach((n, i) => {                                               // nobody carries more than the full load
        const a = d + 6 + 2 * i;
        if (this.w(a) && this.percent(this.w(a), n) > 100) this.put(a, n);
      });
    }
    const cells = new Map(EVERYONE.filter((d) => this.alive(d)).reverse().map((d) => [m[d + 2] + 40 * m[d + 3], this.number(d) >> 5]));
    for (let i = 0; i < 1600; i++) {
      if (m[MAP + i] & 0x30 && cells.get(i) !== this.sideAt(i % 40, i / 40 | 0)) m[MAP + i] &= 0xCF;
    }
    for (const side of [0, 1]) {
      if (!this.armyDivision(side)) this.firstArmy(side);
      for (let g = 0; g < 4; g++) {
        if (m[0x784 + 17 * (4 * side + g)] & 4 && !this.headquartersOf(side, g)) this.firstDivision(side, g);
        for (const d of this.units(side, g)) if (this.alive(d) && this.w(d) && !this.battalions(d).some((q) => m[q + 12] & 1)) this.nameLeader(d);
      }
    }
    for (const side of [0, 1]) {
      for (let g = 0; g < 4; g++) {
        let there = false;
        for (const d of this.units(side, g)) {
          if (!this.alive(d)) continue;
          if (this.w(d)) there = true; else m[d + 0x15] &= 0xFB;
        }
        if (!there) m[0x784 + 17 * (4 * side + g)] &= 0xFB;
      }
    }
    for (const d of EVERYONE) if (this.alive(d)) for (const q of this.chain(d)) m[q + 12] |= 4;
  }

  battalions(d: number): number[] { return [...this.chain(d)]; }

  units(side: number, g: number): number[] { return EVERYONE.slice(32 * side + 8 * g, 32 * side + 8 * g + 8); }

  nameLeader(d: number): void {                                                      // 27c4:0ace: the arm most fit to lead, the first of equals
    let best = 0, least = 0x100;
    for (const q of this.chain(d)) {
      const k = this.m[0x838E + this.cat(q)];
      if (k < least) { least = k; best = q; }
    }
    this.m[best + 12] |= 1;
  }

  firstArmy(side: number): void {                                                    // 27c4:0a44
    const a = range(4).map((g) => 0x784 + 17 * (4 * side + g)).find((p) => this.m[p] & 4);
    if (a) this.m[a] |= 2;
  }

  firstDivision(side: number, g: number): void {                                     // 27c4:0a78
    const d = this.units(side, g).find((p) => this.alive(p));
    if (d) this.m[d + 0x15] |= 1;
  }

  /** 208c:155c, every hour. */
  incidents(): void {
    this.storm().partisans().fleet().rockets();
    this.scenes();
    this.invitation();
    this.visitor();
    this.refuse();
    this.officersHeal();
    this.citiesRepair();
    this.upkeep();
  }

  /** The division he is with, of the Army Commander's staff or of his own army; or 0. */
  private withOfficer(p: number): number {                                           // 245c:0ce6
    const m = this.m, side = m[p + 0x12] & m[0x13E] ? 0 : 1;
    return m[p + 0x1E] & 7 ? this.armyDivision(side) : m[p + 0x1C] & 4 ? this.headquartersOf(side, m[p + 0x1C] & 3) : 0;
  }

  /** Scenes that came to players since somebody last read and emptied the list. */
  happened: { side: number; what: "party" | "bad party" | "visitor" }[] = [];

  private player(side: number): boolean { return this.w(0x5A + 2 * side) === 1; }

  /** 208c:000e: no enemy in sight beside the division, which stands in a city out of the enemy's zone. */
  private quiet(d: number): boolean {
    const side = d < DIVISIONS + 32 * DIV ? 0 : 1, [x, y] = this.cell(d);
    return !this.around(d).some((c) => this.sideAt(...c) === 1 - side && this.seen(this.divisionAt(...c))) && this.land(x, y) === 1 && this.zone(x, y) !== 1 - side;
  }

  /** 208c:0f3e: when the Army Commander's division is in a city, a party for tired troops or a sick officer comes by chance to a player.
   * Six texts, two for each of three effects: morale and the leadership of the commander fall, morale rises, or as the first for the Axis
   * and the contrary for the Allies. All are rested and healthy afterwards. */
  scenes(): void {
    const m = this.m;
    for (const side of [0, 1]) {
      const d = this.player(side) ? this.armyDivision(side) : 0;
      if (!d || this.land(...this.cell(d)) !== 1 || this.rng.random(30) !== 3) continue;
      const officers = Array.from({ length: 20 }, (_, i) => 0x29C + 31 * (20 * side + i)).filter((p) => m[p + 0x12] !== 0xFF && this.withOfficer(p) === d);
      const troops = [...this.chain(d)];
      if (!officers.some((p) => m[p + 0x1E] & 0x40) && !troops.some((q) => m[q + 11] >= 70)) continue;      // 208c:0c4e
      const kind = this.rng.random(6) >> 1, chief = this.post(side, 1) + 0x14, better = kind === 1 || kind === 2 && side === 1;
      const change = (a: number, v: number): void => better ? this.addByte(a, v) : this.lessByte(a, v);
      if (kind !== 1) change(chief, this.rng.random(10) + 1);                         // 208c:0db8, 0e0e, 0e4e
      for (const q of troops) change(q + 9, this.rng.random(30) + 20);
      for (const p of officers) { m[p + 0x1E] &= 0xBF; m[p + 0x16] = m[p + 0x17]; }   // 208c:0d50
      for (const q of troops) m[q + 11] = 0;
      this.happened.push({ side, what: better ? "party" : "bad party" });
    }
  }

  /** 208c:1250: in the Ardennes a player of the Axis is asked something at 15:00 and, after a yes, at 20:00. Here he always declines;
   * in the game a yes brings pictures and one point of leadership for the Army Commander. */
  invitation(): void {
    const m = this.m, p = this.post(0, 1);
    if (this.campaign !== 4 || this.w(0x5E) !== 1 || m[0x47] !== 15 || m[0x56] & 1 || m[0x48] > 1) return;
    if (m[p + 0x14] < 70 || m[p + 0x16] < 70 || m[p + 0x1B] < 50) return;             // 208c:0fd8
    const d = this.armyDivision(0);
    if (d && this.quiet(d)) m[0x56] |= 3;
  }

  /** 208c:02c2: on a clear day a visitor comes by chance to a player's Army Commander in a quiet city, once a game: his abilities rise. */
  visitor(): void {
    const m = this.m;
    for (const side of [0, 1]) {
      if (!this.player(side) || m[0x56 + side] & 4 || m[0x48]) continue;
      const p = this.post(side, 1), d = this.armyDivision(side);
      if (m[p + 0x16] < 30 || m[p + 0x1E] & 0x40 || !d || !this.inTouch(d) || !this.quiet(d) || this.rng.random(70) !== 1) continue;
      this.rng.random(3);                                                             // 208c:012e: which of three talks
      for (const k of [0x13, 0x14, 0x15, 0x18, 0x19, 0x1A]) this.addByte(p + k, this.rng.random(10));   // 208c:00b6
      m[0x56 + side] |= 4;
      this.happened.push({ side, what: "visitor" });
    }
  }

  refuse(): void {                                                                   // 208c:13f2: tired out or without fuel a division led by hand gives up its order
    const m = this.m;
    for (const d of EVERYONE) {
      if (m[this.armyOf(d) + 0x10] & 8 || !this.alive(d) || m[d + 0xE] === 13 || m[d + 0xE] === 0xFF || !this.underControl(d)) continue;
      if (this.mean(d, 11) > 90) this.dropOrder(d);
      if (this.need(d)[1] && !this.w(d + 8)) this.dropOrder(d);
    }
  }

  armyOf(d: number): number { return 0x774 + 17 * (this.number(d) >> 3); }

  /** 43ad:0766, 3fe9:1420, 4424:06be. */
  fight(): void {
    this.gather();
    this.command();
    this.run();
    this.aftermath();
    this.save();
  }

  gather(): void {
    const m = this.m, hit = this.divisionAt(...this.here);
    if (hit) {                                                                       // 43ad:0606: an attack wears out who is not dug in
      const [tired, sad] = m[hit + 0xF] === 0 && m[hit + 0xE] === 3 ? [2, 0] : m[hit + 0xF] === 0 && m[hit + 0xE] === 13 ? [4, 6] : [3, 4];
      for (const q of this.chain(hit)) { this.addByte(q + 11, tired); this.lessByte(q + 9, sad); }
    }
    m.fill(0, LISTS, LISTS + 36);                                                    // 43ad:0204
    const lists: number[][] = [[], this.garrison() ? [GARRISON] : []];
    if (hit) lists[1].push(hit);
    const first = this.divisionAt(m[0x2FA4], m[0x2FA5]);
    lists[0].push(first);
    for (let d = 0; d < 8; d++) {
      const c = this.neighbour(d), other = c ? this.divisionAt(...c) : 0;
      if (other && other !== first) lists[this.number(other) >> 5 === this.number(first) >> 5 ? 0 : 1].push(other);
    }
    lists.forEach((divisions, k) => divisions.forEach((d, i) => this.put(LISTS + 18 * k + 2 * i, d)));
  }

  garrison(): boolean {                                                              // 43ad:00f8: the battalions of a city stand up as a division
    const m = this.m, city = this.cityAt(...this.here), g = GARRISON;
    if (!city) return false;
    let found = false;
    this.put(g, 0);
    for (let i = 0; i < 6; i++) {
      const q = 0xE61A + 13 * i;
      if (!this.garrisonBattalion(city, i, q)) continue;
      this.put(q, this.w(g));
      this.put(g, q);
      found = true;
    }
    if (!found) return false;
    [m[g + 2], m[g + 3]] = this.here;
    const need = this.need(g);
    for (const i of [0, 1]) {
      const n = Math.min(need[i], this.w(city + 0x17 + 2 * i));
      this.put(g + 6 + 2 * i, n);
      this.less(city + 0x17 + 2 * i, n);
    }
    m.set([...this.here, 3, 0], g + 0xC);
    m[g + 0x15] = 6;
    m[this.w(g) + 12] |= 1;
    return true;
  }

  garrisonBattalion(city: number, i: number, q: number): boolean {                   // 43ad:000e: up to one full battalion of the kind
    const m = this.m, p = city + 0x25 + 5 * i;
    if (!this.w(p + 1)) return false;
    const top = this.w(MAX_STRENGTH + 2 * m[0x3336 + 13 * m[p]]), n = Math.min(this.w(p + 1), top);
    this.put(q, 0);
    m[q + 2] = m[p];
    this.put(q + 3, n);
    this.put(q + 5, 0);
    this.put(p + 1, this.w(p + 1) - n);
    m[q + 9] = Math.min(muldiv(n, 100, top), 99);
    m[q + 10] = m[city + 0x23];
    m[q + 11] = 100 - muldiv(m[city + 0x23], 100, m[city + 0x24]);
    m[q + 12] = m[city + 0x43] & 0x40 ? 6 : 4;
    return true;
  }

  /** 43ad:0434: whose word decides in either list: a computer's (it throws dice) or that of a player who can reach the battle.
   *  Deviation: in the game the question also depends on DS:0x2FAC, left by the previous battle (43ad:0766). That is only read in the code
   *  and not checked in the running game, so a player who may lead is always asked here (DESIGN.md). */
  private touched = [true, true];

  commanders(): { side: number; asked: boolean }[] {
    const found: { side: number; asked: boolean }[] = [];
    this.touched = [true, true];
    for (const k of [0, 1]) {
      const list = range(9).map((i) => this.w(LISTS + 18 * k + 2 * i)).filter((d) => d);
      for (const d of list) {
        const side = d === GARRISON ? this.owner(this.cityAt(...this.here)) : this.number(d) >> 5, computer = this.w(0x5E + 2 * side) === 0;
        if (!computer) {
          this.touched[side] = this.mayLead(side, list);
          if (!this.touched[side] || d !== GARRISON && this.m[this.armyOf(d) + 0x10] & 8) continue;
        }
        found.push({ side, asked: !computer });
        break;
      }
    }
    return found;
  }

  command(): void {                                                                  // 43ad:0434: does the Army Commander lead the battle himself
    for (const side of [0, 1]) this.put(COMMAND + 2 * side, 0);
    for (const { side, asked } of this.commanders()) if (asked ? this.leads(side) : this.rng.random(100) < 50) this.put(COMMAND + 2 * side, 1);
    this.lastContact = [0, 1].some((side) => this.w(0x5A + 2 * side) === 1 && this.touched[side]);
  }

  mayLead(side: number, list: number[]): boolean {                                   // 43ad:03bc
    return this.w(0x5A + 2 * side) === 1 && list.some((d) => d === GARRISON ? this.cityInTouch(this.cityAt(...this.here)) : this.underControl(d));
  }

  aftermath(): void {
    const m = this.m, here = this.here;
    for (const side of [0, 1]) {                                                     // 4424:038c
      const armies = range(4).map((g) => 0x784 + 17 * (4 * side + g));
      armies.forEach((a, g) => {
        const p = m[a] & 5 ? 0 : this.leader(side, g);
        if (p) m[p + 0x1C] = 0;
        if (m[a] & 4 && !this.headquartersOf(side, g)) this.firstDivision(side, g);
      });
      if (!armies.some((a) => (m[a] & 6) === 6)) this.firstArmy(side);
    }
    // 4424:0090: the defender gives way, the attacker takes the cell
    const way = m[RETREAT], city = this.cityAt(...here), first = this.w(LISTS);
    const away = way === 0xFF ? null : this.neighbour(way);
    if (away) this.move(this.divisionAt(...here), away);
    if (first && this.sideAt(...here) === 0xFF && (!city || this.owner(city) === this.number(first) >> 5) && this.passable(here, first)) this.move(first, here);
    const won = m[WINNER];
    if (won !== 0xFF) {                                                              // 4424:025a: experience of command
      const k = this.w(LISTS) ? 0 : 1, list = range(9).map((i) => this.w(LISTS + 18 * k + 2 * i)).filter((d) => d && d !== GARRISON);
      const groups = range(4).filter((g) => list.some((d) => (this.number(d) >> 3 & 3) === g));
      for (const p of this.w(COMMAND + 2 * won) ? [this.post(won, 1)] : groups.map((g) => this.leader(won, g))) if (p && !(m[p + 0x1E] & 0x80)) this.addByte(p + 0x1B, 1);
      for (const q of records(won)) if (m[q + 12] & 4) this.addByte(q + 9, this.rng.random(3) + 3);          // 4424:01be: everyone hears of it
      for (const q of records(1 - won)) if (m[q + 12] & 4) this.lessByte(q + 9, this.rng.random(3) + 3);
    }
    if (away) {                                                                      // 4424:04ac
      for (const c of [here, away]) {
        const d = this.divisionAt(...c);
        if (d && m[this.armyOf(d) + 0x10] & 8 && m[d + 0x12] !== 0xFF) this.dropOrder(d);
      }
    }
  }

  move(d: number, to: Cell): void {
    if (!d) return;
    this.unmark(d);
    [this.m[d + 2], this.m[d + 3]] = to;
    this.mark(d);
    this.m[d + 0x14] = 0;
  }

  passable(c: Cell, div: number): boolean {                                          // 4424:000e
    const row = 0x76 + 5 * this.land(...c);
    return !!this.w(div) && this.battalions(div).every((q) => this.m[row + this.m[0xC250 + this.cat(q)]] !== 0xFF);
  }
}
