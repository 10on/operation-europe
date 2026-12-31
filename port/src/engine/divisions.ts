type Unit = { arm: string; number: number };

export const strength = (units: Unit[]) => units.reduce((sum, u) => sum + u.number, 0);

/** Strength by arm, in the order of the first battalions. */
export function byArm(units: Unit[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const u of units) sums.set(u.arm, (sums.get(u.arm) ?? 0) + u.number);
  return sums;
}

/** The arm with most battalions, the first one of equals; supply and repair only when there is nothing else. */
export function mainArm(d: { battalions: Unit[] }): string {
  const count = new Map<string, number>();
  for (const u of d.battalions) count.set(u.arm, (count.get(u.arm) ?? 0) + (u.arm === "Supply" || u.arm === "Repair" ? 0.01 : 1));
  let best = "";
  for (const [arm, n] of count) if (n > (count.get(best) ?? 0)) best = arm;
  return best;
}
