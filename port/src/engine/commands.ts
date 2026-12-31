// The rest of a player's menu as plain objects: staff, supreme command, reorganization, air force and special forces (rules/staff.ts, rules/missions.ts).
// The page and the orders file of tools/simulate.mjs give the same commands. Divisions and cities are numbers as in Play.state(), officers 0..19 of the side.
import { Missions, type AgentRefusal, type AirRefusal, type MissionKind, type Plan } from "./rules/missions.ts";
import { Staff, type Kind, type Refused } from "./rules/staff.ts";
import type { Turn } from "./rules/turn.ts";
import { A, SIZE } from "./start.ts";
import type { Stock, Tables } from "./types.ts";

type Partner = { city: number } | { division: number };
export type Command =
  | { do: "reserve"; city: number } & Stock
  | { do: "ask supplies"; city: number }
  | { do: "ask battalion"; type: number; city: number }
  | { do: "ask regiment"; division: number; arm?: string }
  | { do: "withdraw"; what: string }
  | { do: "appoint"; officer: number; place: string }
  | { do: "leave"; officer: number; days: number }
  | { do: "move headquarters"; division: number; battalion?: number }
  | { do: "reorganize"; division: number; with: Partner; first: [number, number][]; second: [number, number][]; leaders?: [number, number]; supplies?: Partial<Stock> }
  | { do: "air strike"; x: number; y: number; how: string }
  | { do: "airdrop"; division: number; men: number[]; post?: number; x: number; y: number; hours: number }
  | { do: "airlift"; x: number; y: number; hours: number } & Partial<Stock>
  | { do: "special mission"; kind: string; city?: number; division?: number };

export const COMMANDS = ["reserve", "ask supplies", "ask battalion", "ask regiment", "withdraw", "appoint", "leave", "move headquarters", "reorganize", "air strike", "airdrop", "airlift", "special mission"];
export const REQUESTS = ["supplies", "battalion", "regiment"], ARMS = ["infantry", "mechanized", "armored", "tank"], STRIKES = ["carpet bombing", "attack sortie", "strafing"];
export const PLACES = ["Division 1", "Division 2", "Division 3", "Division 4", "operations", "intelligence"];
export const WITHDRAW = [...REQUESTS, "air strike", "airdrop", "airlift", "special mission"], SPECIAL = ["recon", "cut", "sabotage", "raid", "assassinate"];

const WHY: Record<Refused | AirRefusal | AgentRefusal, string> = {
  "not-own-city": "The city is not ours.", "out-of-range": "The number is out of range.", "no-army": "There is no such division, or no connection with it.",
  "no-division": "There is no connection with the regiment.", "no-battalion": "The battalion cannot take the headquarters.", "no-officer": "The officer is not free.", "no-place": "There is no such post.",
  "in-transit": "The last request is already on its way.", "no-city": "We hold no city.", "pending": "There is a request already.", "no-request": "There is no request.", "no-type": "There are no such battalions now.",
  "no-room": "There is no room for another regiment.", "no-arm": "There is no such kind of regiment.", "no-unit": "The regiment has nobody to reorganize with.", "no-target": "They do not stand side by side, or are of another kind.",
  "too-many": "There are too many battalions.", "wrong-kind": "There is no such battalion here.", "over-limit": "This is more than is possible.", "not-all": "Everybody has to be placed.", "empty-unit": "A regiment cannot be left empty.",
  "no-leader": "The headquarters has to be in one of the battalions.",
  "ordered": "It is ordered already.", "no-bombers": "We have no bombers.", "no-superiority": "The enemy rules the air.", "few-bombers": "We have too few bombers.", "crews-not-ready": "The crews are not ready.", "advised-against": "The staff advises against it.",
  "no-paratroopers": "We have no paratroopers.", "no-transports": "We have no transports.", "no-regiments": "There is no room for another regiment.", "no-battalions": "There is no room for another battalion.", "no-troops": "Nobody would jump.",
  "nothing-loaded": "Nothing is loaded.", "bad-hours": "The time is out of range.", "hostile-city": "The enemy holds the city.", "bad-terrain": "Nobody can land there.", "daylight": "The staff refuses to fly by daylight.",
  "bad-target": "There is no such target.", "leader-unfit": "The lieutenant does not trust the plan.", "not-persuaded": "The lieutenant is not persuaded.", "no-courage": "The lieutenant does not dare.", "reluctant": "The lieutenant refuses.",
};

/** An answer to a command: why it is refused, or what the staff promises; nothing happens before confirm(). */
export type Answer = { refusal: string } | { refusal: null; hours?: number; planes?: number; note?: string; confirm(): string | null };

export type Officer = { officer: number; name: string; leader: number; charm: number; bravery: number; infantry: number; artillery: number; tanks: number; experience: number; duty: string; free: boolean };
export type Desk = {
  officers: Officer[];
  reserves: ({ city: number } & Stock)[];
  requests: { what: string; city: number | null; type: number | null }[]; delivery: { what: string; city: number | null; hours: number } | null;
  battalions: number[]; regiments: number[]; headquarters: { division: number; hours: number }[];
  reorganize: { division: number; cities: number[]; divisions: number[] }[];
  strike: ReturnType<Missions["strike"]>; drop: ReturnType<Missions["drop"]>; airlift: ReturnType<Missions["airlift"]>;
  mission: { kind: string; city?: number; division?: number; hours: number } | null;
};
/** What a side has asked for or ordered: requests, the one on its way, flights and the special mission. */
export type Planned = { what: string; city?: number; division?: number; type?: number; x?: number; y?: number; planes?: number; hours?: number; kind?: string };
export type Reorganization = { slots: [number, number]; pool: Kind[]; limits: [number, number][]; first: [number, number][]; second: [number, number][]; leaders: [number, number]; load: [Stock, Stock]; full: Stock };

const divisionAt = (n: number) => A.divisions + SIZE.division * n, numberOf = (d: number) => (d - A.divisions) / SIZE.division;
const cityAt = (n: number) => A.cities + SIZE.city * n, cityNumber = (c: number) => (c - A.cities) / SIZE.city;
const whole = (v: unknown, below: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < below;

export class Commands {
  private readonly r: Turn;
  private readonly staff: Staff;
  private readonly missions: Missions;
  private readonly tables: Tables;

  constructor(r: Turn, tables: Tables) { this.r = r; this.tables = tables; this.staff = new Staff(r); this.missions = new Missions(r); }

  /** Asks for it; a refusal of an adviser may cost the hour, as in the game. */
  consider(c: Command): Answer {
    const { r, staff, missions } = this, no = (text: string): Answer => ({ refusal: text });
    const simple = (act: () => Refused | AirRefusal | null): Answer => ({ refusal: null, confirm: () => { const why = act(); r.save(); return why && WHY[why]; } });
    const planned = (p: Plan<AirRefusal | AgentRefusal>): Answer => p.refusal !== null ? no(WHY[p.refusal])
      : { refusal: null, hours: p.hours, planes: p.planes, ...p.note ? { note: p.note === "raised" ? "The staff needs more time." : "The staff will try to do it in time." } : {}, confirm: () => { p.confirm(); r.save(); return null; } };
    for (const key of ["city", "division", "officer"] as const) {
      const v = (c as Record<string, unknown>)[key];
      if (v !== undefined && !whole(v, { city: 21, division: 64, officer: 20 }[key])) return no(`There is no such ${key}.`);
    }
    switch (c.do) {
      case "reserve": return simple(() => staff.setReserve(cityAt(c.city), c.ammunition, c.fuel, c.food));
      case "ask supplies": return simple(() => staff.requestSupplies(cityAt(c.city)));
      case "ask battalion": return simple(() => staff.requestBattalion(c.type, cityAt(c.city)));
      case "ask regiment": return simple(() => staff.requestRegiment(divisionAt(c.division), c.arm === undefined ? 0 : ARMS.indexOf(c.arm)));
      case "withdraw": return this.withdraw(c.what);
      case "appoint": return simple(() => staff.appoint(this.officerAt(c.officer), PLACES.indexOf(c.place)));
      case "leave": return simple(() => staff.rest(this.officerAt(c.officer), c.days));
      case "move headquarters": {
        const d = divisionAt(c.division), chain = [...r.chain(d)], q = c.battalion === undefined ? staff.transferBattalions(d)[0] : chain[c.battalion];
        if (c.division >> 5 !== r.side) return no(WHY["no-division"]);
        return { refusal: null, hours: staff.transferHours(d), confirm: () => { const why = staff.transfer(c.division >> 3 & 3, d, q); r.save(); return why && WHY[why]; } };
      }
      case "reorganize": return this.reorganize(c);
      case "air strike": return !whole(c.x, 40) || !whole(c.y, 40) || !STRIKES.includes(c.how) ? no(WHY["bad-target"]) : this.kept(() => planned(missions.planStrike(c.x, c.y, STRIKES.indexOf(c.how))));
      case "airdrop": return this.kept(() => {
        if (!whole(c.x, 40) || !whole(c.y, 40)) return no(WHY["bad-target"]);
        const ready = missions.muster();
        if (ready.refusal !== null) return no(WHY[ready.refusal]);
        const place = missions.landing(c.x, c.y), why = place ?? missions.compose(divisionAt(c.division), c.men, c.post ?? 0);
        if (why) { missions.disband(); return no(WHY[why]); }
        const plan = missions.planDrop(c.x, c.y, c.hours);
        if (plan.refusal !== null) missions.disband();
        return planned(plan);
      });
      case "airlift": return !whole(c.x, 40) || !whole(c.y, 40) ? no(WHY["bad-target"]) : this.kept(() => planned(missions.planAirlift(c.ammunition ?? 0, c.fuel ?? 0, c.food ?? 0, c.x, c.y, c.hours)));
      case "special mission": return !SPECIAL.includes(c.kind) || (c.city === undefined) === (c.division === undefined) ? no(WHY["bad-target"])
        : this.kept(() => planned(missions.planMission(c.kind as MissionKind, c.city === undefined ? divisionAt(c.division!) : cityAt(c.city))));
      default: return no(`There is no command "${(c as { do: string }).do}"; it may be ${COMMANDS.join(", ")}.`);
    }
  }

  private kept(act: () => Answer): Answer { const a = act(); this.r.save(); return a; }       // the advisers throw dice

  /** What a composed drop leaves behind when the player does not confirm it. */
  giveUp(): void { if (!this.missions.drop().order) { this.missions.disband(); this.r.save(); } }

  private withdraw(what: string): Answer {
    const { staff, missions } = this, i = WITHDRAW.indexOf(what);
    const orders: [() => unknown, () => unknown][] = [[() => missions.strike().order, () => missions.cancelStrike()], [() => missions.drop().order, () => missions.cancelDrop()],
      [() => missions.airlift().order, () => missions.cancelAirlift()], [() => missions.mission(), () => missions.cancelMission()]];
    if (i < 0) return { refusal: `One can withdraw ${WITHDRAW.join(", ")}.` };
    if (i >= 3 && !orders[i - 3][0]()) return { refusal: "Nothing of the kind is ordered." };
    return { refusal: null, confirm: () => { const why = i < 3 ? staff.cancelRequest(i) : (orders[i - 3][1](), null); this.r.save(); return why && WHY[why]; } };
  }

  private targetOf(p: Partner): number { return "city" in p ? cityAt(p.city) : divisionAt(p.division); }

  private reorganize(c: Command & { do: "reorganize" }): Answer {
    const { staff, r } = this, d = divisionAt(c.division), t = c.with && this.targetOf(c.with);
    if (!t) return { refusal: WHY["no-target"] };
    return { refusal: null, confirm: () => {
      // the regiments will stand in the order of their arms; a command names the headquarters by its place in the lists of the command
      const place = (lots: [number, number][], i: number) => staff.orgOrder(lots).indexOf(i), known = [...c.first, ...c.second].every(([kind]) => this.tables.units[kind]);
      if (!known) return WHY["wrong-kind"];
      const [a, b] = c.leaders ?? [c.first.findIndex((l) => l[1]), c.second.findIndex((l) => l[1])], why = staff.reorganize(d, t, c.first, c.second, [place(c.first, a), place(c.second, b)]);
      if (!why) for (const [i, key] of (["ammunition", "fuel", "food"] as const).entries()) if (c.supplies?.[key]) staff.moveSupplies(d, t, i, c.supplies[key]);
      r.save();
      return why && WHY[why];
    } };
  }

  /** What can be dealt out between a division and its neighbour or a city: how it stands now, and the limits. */
  reorganization(division: number, partner: Partner): Reorganization | string {
    const { staff, r } = this, d = divisionAt(division), t = this.targetOf(partner), city = "city" in partner, plan = staff.orgPlan(d, t);
    if (typeof plan === "string") return WHY[plan];
    const kinds = new Set(plan.pool.map((k) => k.kind)), line = (a: number): [number, number][] => [...r.chain(a)].map((q) => [r.m[q + 2], r.w(q + 3)]);
    const garrison = (): [number, number][] => [0, 1, 2, 3, 4, 5].map((i): [number, number] => [r.m[t + 0x25 + 5 * i], r.w(t + 0x26 + 5 * i)]).filter(([kind, n]) => n && kinds.has(kind));
    const stock = (a: number): Stock => ({ ammunition: r.w(a), fuel: r.w(a + 2), food: r.w(a + 4) }), [ammunition, fuel, food] = r.need(d);
    const post = (a: number) => Math.max([...r.chain(a)].findIndex((q) => r.m[q + 12] & 1), 0);
    return { slots: plan.slots, pool: plan.pool, limits: plan.pool.map((k) => [staff.orgLimit(k.kind, false), staff.orgLimit(k.kind, city)]), first: line(d), second: city ? garrison() : line(t),
      leaders: [post(d), city ? 0 : post(t)], load: [stock(d + 6), stock(t + (city ? 0x17 : 6))], full: { ammunition, fuel, food } };
  }

  /** Free places for a regiment of paratroopers and the most battalions of each, or why there can be none. */
  muster(): { division: number; most: number }[] | string {
    const found = this.missions.muster();
    this.giveUp();
    return found.refusal === null ? found.divisions.map((d) => ({ division: numberOf(d.division), most: d.most })) : WHY[found.refusal];
  }

  specialTargets(kind: string): { city?: number; division?: number; x: number; y: number }[] {
    return this.missions.targets(kind as MissionKind).map((t) => ({ ...t.kind === "city" ? { city: cityNumber(t.at) } : { division: numberOf(t.at) }, x: t.x, y: t.y }));
  }

  private officerAt(i: number): number { return 0x29c + 0x26c * this.r.side + 31 * i; }

  /** Everything the menus show to the side that is giving orders. */
  desk(): Desk {
    const { r, staff, missions } = this, m = r.m, side = r.side, free = new Set(staff.candidates()), { pending, delivery } = staff.requests();
    const name = (a: number) => { let s = ""; for (let i = a; m[i]; i++) s += String.fromCharCode(m[i]); return s; };
    const duty = (p: number) => m[p + 0x1e] & 0x80 ? "fallen" : m[p + 0x1e] & 7 ? ["", "Army Commander", "operations", "intelligence"][m[p + 0x1e] & 7] ?? "" : m[p + 0x1c] & 4 ? PLACES[m[p + 0x1c] & 3] : m[p + 0x1c] >> 3 ? `on leave, ${m[p + 0x1c] >> 3} days` : "";
    const officers = Array.from({ length: 20 }, (_, i) => i).filter((i) => m[this.officerAt(i) + 0x12] !== 0xff).map((i): Officer => {
      const p = this.officerAt(i);
      return { officer: i, name: name(p), leader: m[p + 0x13], charm: m[p + 0x14], bravery: m[p + 0x15], infantry: m[p + 0x18], artillery: m[p + 0x19], tanks: m[p + 0x1a], experience: m[p + 0x1b], duty: duty(p), free: free.has(p) };
    });
    const city = (kind: number, a: number) => kind === 2 ? null : cityNumber(a), mission = missions.mission();
    const choices = staff.regimentChoices(), present = [0, 1, 2, 3].flatMap((a) => staff.transferDivisions(a));
    r.save();
    return {
      officers, reserves: staff.cities().map((c) => ({ city: cityNumber(c), ammunition: r.w(c + 0x1d), fuel: r.w(c + 0x1f), food: r.w(c + 0x21) })),
      requests: pending.flatMap((q, k) => q ? [{ what: REQUESTS[k], city: city(k, q.city), type: k === 1 ? q.type : null }] : []),
      delivery: delivery && { what: REQUESTS[delivery.kind], city: city(delivery.kind, delivery.city), hours: delivery.hours },
      battalions: staff.battalionTypes(), regiments: typeof choices === "string" ? [] : choices.divisions.map(numberOf),
      headquarters: present.filter((d) => d !== r.armyDivision(side)).map((d) => ({ division: numberOf(d), hours: staff.transferHours(d) })),
      reorganize: staff.orgUnits().map((d) => { const { cities, partners } = staff.orgTargets(d); return { division: numberOf(d), cities: cities.map(cityNumber), divisions: partners.map(numberOf) }; }),
      strike: missions.strike(), drop: missions.drop(), airlift: missions.airlift(),
      mission: mission && { kind: mission.kind, ...mission.city ? { city: cityNumber(mission.target) } : { division: numberOf(mission.target) }, hours: mission.hours },
    };
  }

  /** Of either side, whoever has the turn. */
  planned(side: number): Planned[] {
    const { r } = this, m = r.m, rec = A.sideRecord + SIZE.side * side, all: Planned[] = [];
    const request = (a: number, kind: number): Planned => ({ what: REQUESTS[kind], ...kind === 2 ? {} : { city: cityNumber(r.w(a)) }, ...kind === 1 ? { type: m[a + 2] } : {} });
    for (let k = 0; k < 3; k++) if (m[rec + 0x17 + 4 * k + 3] !== 0xff) all.push(request(rec + 0x17 + 4 * k, k));
    const now = 0x142 + 13 * side;
    if (m[now + 3] !== 0xff) all.push({ ...request(now, m[now + 3]), hours: m[now + 4] });
    for (const [what, at, planes, hours] of [["air strike", 0x23, 2, 4], ["airdrop", 0x29, 4, 6], ["airlift", 0x31, 8, 10]] as const) {
      if (r.w(rec + at + planes)) all.push({ what, x: m[rec + at], y: m[rec + at + 1], planes: r.w(rec + at + planes), hours: m[rec + at + hours] });
    }
    const code = m[rec + 0x3f], kind = SPECIAL[[3, 3, 2, 1, 1, 4, 0, 0][code]], at = r.w(rec + 0x3d);       // codes: rules/missions.ts
    if (kind) all.push({ what: "special mission", kind, ...at >= A.cities ? { city: cityNumber(at) } : { division: numberOf(at) }, hours: m[rec + 0x40] });
    return all;
  }

  typeName(type: number): string { return this.tables.units[type]?.name ?? ""; }
}
