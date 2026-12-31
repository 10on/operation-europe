// Hours and days of the strategic mode (scripts/strategy_model.py). Rules: docs/STRATEGY.md.
import { DIV, DIVISIONS, MAP, idiv } from "./battle.ts";
import { CITIES, Computer, records } from "./supply.ts";

export const COMMANDER = 0, ARMIES = 1, PLACES = 2, DATE = 3;                        // DS:0x2F83, why the game is over
export const CITY = (n: number): number => 0x1A7C + 68 * n;
export const END = [[0, 6, 22, 1], [2, 7, 5, 1], [3, 9, 5, 1], [4, 8, 19, 1], [5, 1, 21, 1], [5, 5, 16, 0]];   // year-1940, month, day, winner

/** 1977:011a: the side which has taken what it needs, or null; axis(n): city n belongs to side 0. */
export function placesWon(campaign: number, axis: (n: number) => boolean): number | null {
  let won = false;
  if (campaign === 0) won = axis(9) && (axis(0) || axis(1));                         // Sedan and (San Michel or Rethel)
  if (campaign === 1) won = axis(10) || axis(12) && axis(13);                        // Tobruk, or Sidi Rezegh and Belhamed
  if (campaign === 2) won = axis(8) && (axis(5) || axis(10));                        // Belgorod and (Oboyan or Prokhorovka)
  // 3 of Vierville, Arromanches, Courseulles, Lion-sur-Mer; Caen, Bayeux, St. Lo
  if (campaign === 3) won = [5, 10, 12, 14].filter(axis).length >= 3 && axis(16) && axis(6) && axis(0);
  if (campaign === 4) won = axis(0);                                                 // Bastogne
  if (campaign === 5) return !axis(6) && !axis(0) ? 1 : null;                        // Frankfurt and Strausberg
  return won ? 0 : null;
}

export class Strategy extends Computer {
  /** The six tables of march costs by weather (55 bytes each) are in the code segment 3A64, see scripts/terrain_tables.py. */
  costs: ((weather: number) => ArrayLike<number>) | null = null;

  get campaign(): number { return this.m[0x43] & 0x7F; }

  // 1977:0438
  monthDays(year: number, month: number): number {                                   // 1977:02fa, 02ba
    const y = year + 1940;
    return this.m[0x5177 + month] + (month === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 1 : 0);
  }

  shuffle(): void {                                                                  // 1977:0328: 100 swaps
    for (let i = 0; i < 100; i++) {
      const a = 0x2012 + this.rng.random(64), b = 0x2012 + this.rng.random(64), v = this.m[a];
      this.m[a] = this.m[b];
      this.m[b] = v;
    }
  }

  nextTurn(): this {
    const m = this.m;
    m[0x2011] = m[0x2011] + 1 & 0xFF;
    if (m[0x2011] >= 64) {
      m[0x47]++;
      if (m[0x47] >= 24) {
        m[0x47] = 0;
        m[0x46]++;
        if (m[0x46] > this.monthDays(m[0x44], m[0x45])) {
          m[0x46] = 1;
          m[0x45]++;
          if (m[0x45] > 12) {
            m[0x45] = 1;
            m[0x44]++;
          }
        }
        if (m[0x46] === 1) m[0x2F8C] |= 1;                                           // new month: new types of arms
      }
      if (m[0x47] === 0 || m[0x47] === 12) m[0x2F8C] |= 2;
      m[0x2F8C] |= 4;
      this.lessByte(0x58, 1);                                                        // hours the players wait
      this.lessByte(0x59, 1);
      this.shuffle();
      m[0x2011] = 0;
    }
    const n = m[0x2012 + m[0x2011]];
    const side = n >> 5, army = n >> 3 & 3;
    m[0x62] = side;
    m[0x66] = army;
    m[0x6A] = n & 7;
    this.put(0x64, 0x21A + 65 * side);
    this.put(0x68, 0x774 + 17 * (4 * side + army));
    this.put(0x6C, DIVISIONS + DIV * n);
    return this.save();
  }

  /** 1977:0296: [side, reason] or null. Later tests overwrite earlier ones, so the date beats the places, the places beat the armies. */
  winner(): [number, number] | null {
    let win: [number, number] | null = null;
    for (let side = 0; side < 2; side++) {                                           // 1977:005c
      if (this.w(0x5A + 2 * side) === 1 && this.m[this.post(side, 1) + 0x1E] & 0x80) win = [1 - side, COMMANDER];
    }
    for (let side = 0; side < 2; side++) {
      if (![0, 1, 2, 3].some((a) => this.m[0x774 + 17 * (4 * side + a) + 0x10] & 4)) win = [1 - side, ARMIES];
    }
    const places = placesWon(this.campaign, (n) => !(this.m[CITY(n) + 0x43] & 0x10));
    if (places !== null) win = [places, PLACES];
    const [year, month, day, side] = END[this.campaign];
    if (this.m[0x44] >= year && this.m[0x45] >= month && this.m[0x46] >= day) win = [side, DATE];   // 1977:0100 compares one by one, not as a date
    return win;
  }

  /** A change is drawn with 1 chance of 4; DS:0xAE: percents of the next weather by season and weather. */
  weather(): this {
    if (this.rng.random(4) === 0) {
      const season = this.m[0x7A73 + this.m[0x45]];
      const row = 0xAE + 6 * (6 * season + this.m[0x48]);
      let left = this.rng.random(100) + 1;
      for (let kind = 0; kind < 6; kind++) {
        left -= Math.min(left, this.m[row + kind]);
        if (left === 0) {
          if (kind !== this.m[0x48]) {
            this.m[0x48] = kind;
            if (this.costs) this.m.set(this.costs(kind), 0x76);
          }
          break;
        }
      }
    }
    return this.save();
  }

  level(side: number): number { return this.skillLevel(side); }

  officersHeal(): this {
    const m = this.m;
    for (let i = 0; i < 40; i++) {
      const p = 0x29C + 31 * i, side = idiv(i, 20);
      if (m[p + 0x12] === 0xFF) continue;
      if (m[p + 0x1E] & 0x40) {                                                      // ill or wounded
        if (this.rng.random(24 + 10 * this.level(side)) === 2) m[p + 0x1E] &= 0xBF;
        else this.lessByte(p + 0x16, 10 - idiv(m[p + 0x17], 10));
        if (m[p + 0x16] === 0) {
          if (m[p + 0x1E] & 0x80) m[p + 0x16] = 1;
          else if ((m[p + 0x1E] & 7) === 1) m[p + 0x1E] |= 0x80;                     // the army commander dies: the game ends for a player's side
          else this.replaceOfficer(p);
        }
      }
      this.addByte(p + 0x16, m[p + 0x1C] & 4 ? 1 : m[p + 0x1C] >> 3 ? 3 : 2, m[p + 0x17]);
    }
    return this.save();
  }

  citiesRepair(): this {
    for (const c of CITIES) {
      if (!this.m[c]) continue;
      const d = this.level(this.owner(c));
      this.addByte(c + 0x23, this.rng.random(5 - d) + 1, this.m[c + 0x24]);
      if (!(this.m[c + 0x43] & 0x20) && this.rng.random(24 + 10 * d) === 6) this.m[c + 0x43] |= 0x20;   // radio works again
      if (this.m[c + 0x43] & 0x40 && this.rng.random(20 * (d + 6)) === 8) this.m[c + 0x43] &= 0xBF;
    }
    return this.save();
  }

  storm(): this {
    if (this.m[0x48] === 5) {
      const great = this.campaign === 3 && this.m[0x45] > 6 && this.m[0x45] < 10;
      for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
          if (this.land(x, y) === 10 && this.sideAt(x, y) === 0xFF && this.rng.random(great ? 70 : 100) === 8) this.bridgeLost(x, y);
        }
      }
      for (const c of CITIES) {
        if (this.m[c] && this.rng.random(great ? 50 : 80) === 0) this.lessByte(c + 0x23, this.rng.random(10) + (great ? 5 : 3));
      }
    }
    return this.save();
  }

  bridgeLost(x: number, y: number): void {                                           // 245c:0da6
    const a = MAP + x + 40 * y;
    this.m[a] = this.m[a] & 0xF0 | 5;
  }

  noon(): this {
    for (let p = 0x29C; p < 0x29C + 40 * 31; p += 31) {
      if (this.m[p + 0x1C] >> 3) this.m[p + 0x1C] = (this.m[p + 0x1C] >> 3) - 1 << 3;
    }
    return this.save();
  }

  // dated events
  morale(side: number, sign: number): void {
    for (const q of records(side)) {
      const n = this.rng.random(20) + 30;
      if (sign > 0) this.addByte(q + 9, n);
      else this.lessByte(q + 9, n);
    }
  }

  arrival(side: number): void {
    if ([0, 1, 2, 3].some((a) => this.m[0x774 + 17 * (4 * side + a) + 0x10] & 1)) this.m[0x56 + side] |= 0x20;
  }

  /** What the function of an event (offset in segment 1e57) does; 0x147, 0x149, 0x14B: side 0 may ask for supplies, battalions, regiments. */
  effect(code: number): void {
    if (code === 0x06) this.put(0x14B, 0);
    else if (code === 0x0E || code === 0xD2) {
      if (code === 0xD2) this.morale(0, -1);
      this.put(0x147, 0);
      this.put(0x149, 0);
    } else if (code === 0x18) {
      this.put(0x149, 0);
      this.put(0x14B, 0);
    } else if (code === 0x22) {
      this.put(0x149, 1);
      this.put(0x14B, 1);
    } else if (code === 0x2C) this.morale(0, 1);
    else if (code === 0x66) this.morale(0, -1);
    else if (code === 0x9C) this.morale(1, -1);
    else if (code === 0xDC) this.arrival(0);
    else if (code === 0x10E) this.arrival(1);
    else if (code === 0x140) this.addCapped(0x267, 500, 3000);
  }

  events(table = 0x7494): this {
    const m = this.m;
    for (; m[table] !== 0xFF; table += 12) {
      if (table > 0xFFFF) throw new Error("the table of events has no end");
      if (m[table] >> 4 === m[0x44] && (m[table] & 15) === m[0x45] && m[table + 1] === m[0x46] && this.w(table + 8)) this.effect(this.w(table + 6));
    }
    return this.save();
  }
}
