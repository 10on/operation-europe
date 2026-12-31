// Core combat formulas of main.exe (scripts/combat_model.py): one shot of regiment `a` (attacker) at regiment `t` (target).
// Automatic battle 3fe9:0588 with 3fe9:022a (hit), 3fe9:0394 (fire), 3fe9:0498 (defence); tactical map 3db6:0548.
import type { GameRng } from "./rng.ts";

export type Officer = { leader: number; bravery: number; inf: number; arty: number; tanks: number; exp: number };   // exp: +0x1B
export type Regiment = {
  cat: number; at: number; ap: number; defence: number; rng: number; flags: number;   // unit type +4, +5, +6, +7, +0xB, +0xC
  strength: number; b9: number; b10: number; fatigue: number;                         // regiment +3, +9, +10, +0xB
  lead: boolean; officer: Officer; armyLeader: number; human: boolean;                // +0xC bit 0; commander; Leader of the Army Commander
};

const M = 0xFFFF;
const WEATHER = [0, 1, 3, 7, 3, 9];                                                       // DS:0x32D4, index = DS:0x48
const SKILL = ["inf", "inf", "inf", "tanks", "arty", null, null, null] as const;          // DS:0xBA88 by unit category
const div = (a: number, b: number): number => Math.floor(a / b);

export function skill(r: Regiment): number {
  const name = SKILL[r.cat];
  return name ? r.officer[name] : 0;
}

export const quality = (r: Regiment): number => div(r.officer.bravery + skill(r) + r.officer.exp + r.b9 + r.b10 - r.fatigue + 104, 5);

export const isNight = (hour: number): boolean => hour < 5 || hour >= 20;

export function hitChance(t: Regiment, a: Regiment, weather: number, terrain: number, night: boolean, reach: number | null = null): number {
  let s = a.officer.leader >= t.officer.leader ? 10 : 5;
  s += a.officer.bravery >= t.officer.bravery ? 10 : 5;
  s += a.officer.exp >= t.officer.exp ? 10 : 5;
  s += skill(a) >= skill(t) ? 20 : 10;
  s += a.b9 >= t.b9 ? 10 : 5;
  s += a.b10 >= t.b10 ? 10 : 5;
  s += a.fatigue <= t.fatigue ? 10 : 5;
  s += (div(reach ?? a.rng, 2) + 1) * 5;
  return s - div((WEATHER[weather] + terrain) * (night ? 25 : 15), 10);
}

export function fire(t: Regiment, a: Regiment, reach: number | null = null): number {
  const power = t.cat === 0 ? a.ap : a.at;
  const boost = a.lead ? div(a.armyLeader, 85) + 1 : 1;
  return boost * div(quality(a) * power, 100) * (div(reach ?? a.rng, 2) + 1) & M;
}

export function defence(t: Regiment, rng: GameRng, difficulty: number): number {
  const boost = t.lead ? div(t.armyLeader, 70) + 1 : 1;
  return boost * div(quality(t) * t.defence, 100) + rng.random(t.human ? 1 : difficulty + 1) + 1 & M;
}

/** Losses of the target, automatic battle. Draws random numbers in the same order as the game. */
export function losses(t: Regiment | null, a: Regiment, rng: GameRng, weather: number, terrain: number, hour: number, difficulty: number): number {
  if (!t) return bombard(a);
  if (rng.random(100) >= (hitChance(t, a, weather, terrain, isNight(hour)) & M)) return 0;
  const f = fire(t, a);
  const d = defence(t, rng, difficulty);
  const ratio = div(f * 10 & M, Math.max(rng.random(2) + d & M, 1));
  return applyRatio(t, a, rng, ratio, weather, terrain, hour);
}

/** The same for the tactical map. terrain = DS:0x3E56[class of the target hex]; fortified = the target stands on a city hex that
 * still has points (DS:0x3DBE): then the city loses the points and nothing is drawn. */
export function lossesTactical(t: Regiment | null, a: Regiment, rng: GameRng, weather: number, terrain: number, hour: number, difficulty: number,
  distance: number, fortified = false): number {
  if (!t || fortified) return bombard(a);
  const reach = a.rng - distance + 1;
  if (rng.random(100) >= (hitChance(t, a, weather, terrain, isNight(hour), reach) & M)) return 0;
  const f = fire(t, a, reach);
  const d = defence(t, rng, difficulty);
  const ratio = rng.random(2) + div(f * 10 & M, Math.max(d, 1)) & M;
  return applyRatio(t, a, rng, ratio, weather, terrain, hour);
}

export const effective = (a: Regiment): number => a.cat === 0 ? div(a.strength, 10) : a.strength;

export const bombard = (a: Regiment): number => div(Math.floor(Math.sqrt(a.at)) * effective(a) & M, 100);

export function applyRatio(t: Regiment, a: Regiment, rng: GameRng, ratio: number, weather: number, terrain: number, hour: number): number {
  const guns = div(effective(a), 10) + 1;
  const cover = div(WEATHER[weather], 3) + div(terrain, 5) + 2;
  const extra = rng.random(2);
  const double = rng.random(6) === 0 ? 2 : 1;
  const half = isNight(hour) ? 2 : 1;
  let n: number;
  if (t.cat === 6 || t.cat === 7 || t.cat === 4 && t.flags & 8) n = div(div(div(div(ratio, 10) * guns & M, 7), half), cover);
  else {
    const size = div(t.strength, t.cat === 0 ? 100 : 10) + 1;
    n = div(div(div(ratio * guns & M, half), cover) * size & M, t.cat === 0 ? 7 : 70);
  }
  return extra + n * double & M;
}
