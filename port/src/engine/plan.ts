// A game by a file of orders: what tools/simulate.mjs runs and the page shows as a recorded game.
import type { Command } from "./commands.ts";
import type { News, Order, Play } from "./play.ts";
import type { Stock } from "./types.ts";

/** An order of the file: { do, ... } (commands.ts), { division, kind, ... }, { army, kind, ... }, { army, free }, { army, slot, x, y }. */
export type Given = Command | Order | { army: number; free: boolean } | { army: number; slot: number; x?: number; y?: number } | { army: number; kind: string };
const LOADS = ["load in city", "load from unit"];
export type Step = { hour: number; orders?: Given[]; wait?: number };

/** Gives one order; the answer is why it is refused, or null. */
export function give(play: Play, o: any): string | null {
  const { army, slot, ...rest } = o;
  if ("do" in o) return play.command(o);
  if (army === undefined) return play.order(o);
  if ("free" in o) return play.letGo(army, o.free);
  return slot !== undefined ? play.goal(army, slot, "x" in o ? { x: o.x, y: o.y } : undefined) : play.orderArmy(army, rest);
}

/** Gives the orders of every hour when the game asks for them; hours are counted from the beginning of the script, 64 turns each. */
export class Script {
  private readonly play: Play;
  private readonly steps: Map<number, Step>;
  private turns = 0;
  private readonly loads = new Map<number, Partial<Stock>>();

  constructor(play: Play, steps: Step[]) { this.play = play; this.steps = new Map(steps.map((s) => [s.hour, s])); }

  /** An order to load may say what is to be moved: { ..., kind: "load in city", x, y, load: { ammunition, fuel, food } }; without it the officers share it out. */
  private remember(o: any): void { if (o.division !== undefined && LOADS.includes(o.kind)) { if (o.load) this.loads.set(o.division, o.load); else this.loads.delete(o.division); } }

  /** The turn of one division, with the orders of the hour before it if it is the time for them. */
  step(): News[] {
    const hour = Math.floor(this.turns / 64), s = this.steps.get(hour), news: News[] = [];
    if (s && this.play.asks) {
      this.steps.delete(hour);
      for (const o of s.orders ?? []) {
        this.remember(o);
        const why = give(this.play, o);
        if (why) news.push({ when: this.play.when(), kind: "refused", text: `Refused: ${JSON.stringify(o)}: ${why}` });
      }
      if (s.wait) this.play.wait(s.wait);
    }
    news.push(...this.play.step());
    if (this.play.exchange) news.push(...this.play.trade(this.loads.get(this.play.exchange.division) ?? null));
    if (++this.turns % 64 === 0 && this.steps.delete(hour)) news.push({ when: this.play.when(), kind: "refused", text: `Hour ${hour}: the game did not ask for orders (the player waits, or has no division of the Army Commander)` });
    return news;
  }
}
