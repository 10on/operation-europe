// The course of a game on the page: time, orders, journal, saving. The rules are asked through Play only.
import { Play, type Exchange, type News, type Order, type Rules, type Saved, type State } from "../engine/play.ts";
import { Script, type Step } from "../engine/plan.ts";
import type { Game } from "../data/load.ts";
import type { Campaign, Side, Stock } from "../engine/types.ts";
import { BattleView } from "./battle.ts";
import { day, el } from "./dom.ts";
import type { Cell, MapView } from "./map.ts";
import { StaffView } from "./staff.ts";

/** steps: a recorded game that is only watched; games: what there is to watch in this campaign. */
export type Setup = { side: Side | null; difficulty: number; seed: number; steps?: Step[]; games: Game[] };
const DIFFICULTIES = [0, 1, 2, 3, 4], NEEDS_NO_PLACE = "rest", AT_UNIT = ["attack unit", "load from unit", "repair from unit", "follow"];
const STOCKS = ["ammunition", "fuel", "food"] as const;
const SHOWN = 200;                                               // lines of the journal kept on the page

export class Controls {
  readonly node: HTMLElement;
  readonly orders = el("section", { class: "orders", "aria-label": "Orders" });
  readonly staff: StaffView;
  state: State;
  play: Play;
  private readonly c: Campaign;
  private readonly rules: Rules;
  private readonly changed: () => void;
  private side: Side | null;
  private running = false;
  private asking = true;                                        // are battles offered to the player
  private battle: BattleView | null = null;
  private script: Script | null = null;                         // the recorded game that gives the orders
  private readonly offer = el("section", { class: "offer", "aria-label": "Battle" });
  private closed = false;
  private pending: { division: number; kind: string; army?: number; slot?: number } | null = null;
  private chosen: Cell | null = null;
  private map: MapView | null = null;
  private readonly clock = el("p", { id: "clock", "aria-live": "polite" });
  private readonly time = el("div", { class: "buttons" });
  private readonly message = el("p", { id: "message", role: "status" });
  private readonly journal = el("ol", { id: "journal" });

  constructor(c: Campaign, rules: Rules, setup: Setup, changed: () => void) {
    this.staff = new StaffView(rules.tables, (why, text) => this.done(why, text));
    this.c = c; this.rules = rules; this.changed = changed; this.side = setup.side;
    this.play = Play.start(c, rules, { human: setup.side ? [setup.side] : [], difficulty: setup.difficulty, seed: setup.seed, watched: true, mapBattles: !setup.steps });
    if (setup.steps) { this.script = new Script(this.play, setup.steps); this.asking = false; }
    this.state = this.play.state(this.side);
    this.node = el("section", { class: "controls", "aria-label": "The game" }, this.newGame(setup), this.clock, this.offer, this.time, this.message,
      el("details", {}, el("summary", {}, "Journal"), this.journal));
    this.refresh();
  }

  attach(map: MapView): void { this.map = map; }

  close(): void { this.closed = true; this.running = false; this.closeBattle(); }

  /** The side that gives orders on the page now. */
  private get asks(): Side | null { return this.script ? null : this.play.asks; }

  private newGame(setup: Setup): HTMLElement {
    const side = el("select", { id: "side" }, ...["Axis", "Allies", "Nobody"].map((s) => el("option", { value: s, selected: s === (setup.side ?? "Nobody") }, s === "Nobody" ? "nobody, watch only" : `the ${s}`)));
    const level = el("select", { id: "difficulty" }, ...DIFFICULTIES.map((n) => el("option", { value: n, selected: n === setup.difficulty }, String(n + 1))));
    return el("details", { open: !setup.side }, el("summary", {}, "New game"), el("div", { class: "form" },
      el("label", {}, "I command ", side), el("label", {}, "Difficulty ", level),
      el("button", { type: "button", id: "start", onclick: () => {
        const seed = crypto.getRandomValues(new Uint16Array(1))[0];
        location.hash = `campaign=${this.c.id}&side=${side.value}&difficulty=${level.value}&seed=${seed}`;
      } }, "Start"),
      setup.games.length > 0 && el("p", {}, "Watch a recorded game: ", ...setup.games.map((g) => el("a", { href: `#campaign=${g.campaign}&side=${g.side}&seed=${g.seed}&game=${g.name}` }, `the ${g.side} ${g.won ? "win" : "lose"} in ${g.hours} hours`)).flatMap((a, i) => i ? [", ", a] : [a]))));
  }

  private button(id: string, label: string, onclick: () => void, disabled = false) { return el("button", { type: "button", id, onclick, disabled }, label); }

  refresh(): void {
    const s = this.state = this.play.state(this.side), over = !!s.result, saved = this.stored();
    this.clock.textContent = `${day(s.date)}, ${String(s.hour).padStart(2, "0")}:00, ${s.weather.toLowerCase()}${over ? `. The ${s.result!.winner} win: ${s.result!.reason}.` : ""}`;
    const hours = el("input", { type: "number", id: "hours", min: 1, max: 24, value: 6, "aria-label": "Hours to wait" });
    this.showOffer();
    this.time.replaceChildren(...this.running || this.play.offers.length || this.play.exchange || this.play.battle ? this.running ? [this.button("stop", "Stop", () => { this.running = false; if (this.side && !this.script) this.play.interrupt(this.side); })] : [this.saving()] : [
      ...this.asks ? [this.button("next", "End orders", () => this.run()), this.button("wait", "Wait", () => this.attempt(() => { this.play.wait(Number(hours.value)); this.run(); })), hours]
        : [this.button("hour", "One hour", () => this.run(64), over), this.button("day", "One day", () => this.run(24 * 64), over), this.button("end", this.side && !this.script ? "Until my orders" : "To the end", () => this.run(), over)],
      ...this.script ? [this.button("take-over", "Take the command", () => { this.script = null; this.asking = true; this.say("The orders are yours now."); this.update(); }, over)] : [this.saving(), this.button("load", "Load", () => this.load(), !saved)]]);
    this.showOrders();
    this.showStaff();
  }

  /** The menus of the headquarters are there while the player gives orders. */
  private showStaff(): void {
    const side = this.running ? null : this.asks;
    if (side) this.staff.show(this.play, this.state, side, this.chosen); else this.staff.hide(this.state, this.side);
  }

  private saving(): HTMLElement {
    return this.button("save", "Save", () => { this.say(this.saveGame()); this.refresh(); });
  }

  private saveGame(): string {
    try { localStorage.setItem(this.key, JSON.stringify({ side: this.side, game: this.play.save() })); return "Saved."; } catch (error) { return (error as Error).message; }
  }

  // battles
  private place(): string {
    const { x, y } = this.play.battlePlace!, city = this.state.cities.find((t) => t.x === x && t.y === y);
    return city ? city.name : `${x * this.c.map.scale}-${y * this.c.map.scale}`;
  }

  /** The question before a battle the player may lead. */
  private showOffer(): void {
    const sides = this.running ? [] : this.play.offers;
    if (this.play.exchange && !this.running) { this.showExchange(this.play.exchange); return; }
    if (!sides.length) { this.offer.replaceChildren(); return; }
    const never = el("input", { type: "checkbox", id: "never", checked: !this.asking, onchange: () => { this.asking = !never.checked; } });
    this.offer.replaceChildren(el("h3", {}, `Battle: ${this.place()}`), el("div", { class: "buttons" },
      this.button("lead", "Lead it yourself", () => this.attempt(() => { this.play.lead(sides); this.openBattle(); })),
      this.button("leave-it", "Leave it to the officers", () => this.attempt(() => { this.tell(this.play.lead([])); this.goOn(); }))),
      el("label", {}, never, " Do not ask any more, the officers lead every battle"));
  }

  /** Before a regiment of the player loads: how much of everything it takes or gives. */
  private showExchange(e: Exchange): void {
    const name = (n: number) => `Regiment ${(n >> 3 & 3) + 1}-${(n & 7) + 1}`, partner = e.city === undefined ? name(e.partner!) : this.state.cities[e.city].name;
    const fields = STOCKS.map((k) => el("input", { type: "number", id: `load-${k}`, "aria-label": `${k} for ${name(e.division)}, less than 0 is given away`, min: e.least[k], max: e.most[k], value: e.share[k] }));
    const trade = (amounts: Partial<Stock> | null) => this.attempt(() => { this.tell(this.play.trade(amounts)); this.goOn(); });
    this.offer.replaceChildren(el("h3", {}, `${name(e.division)} loads: ${partner}`),
      el("table", { id: "exchange" }, el("thead", {}, el("tr", {}, ...["", "It has", "Full load", partner, "Moved to it"].map((h) => el("th", { scope: "col" }, h)))),
        el("tbody", {}, ...STOCKS.map((k, i) => el("tr", {}, el("th", { scope: "row" }, k), el("td", {}, String(e.have[k])), el("td", {}, String(e.full[k])), el("td", {}, String(e.theirs[k])), el("td", {}, fields[i]))))),
      el("p", {}, "The numbers are what the officers would move; less than 0 is given to the partner."),
      el("div", { class: "buttons" },
        this.button("load-this", "Load this", () => trade(Object.fromEntries(STOCKS.map((k, i) => [k, Number(fields[i].value)])))),
        this.button("load-most", "As much as possible", () => trade(e.most)),
        this.button("load-officers", "Leave it to the officers", () => trade(null))));
  }

  /** After a battle the time goes on by itself to the next moment for orders, as after "End orders". */
  private goOn(): void { if (this.asks || this.play.result) this.update(); else this.run(); }

  private openBattle(): void {
    const s = this.state, names = Array.from({ length: 64 }, (_, n) => { const d = s.divisions.find((t) => t.id === n); return d ? `Regiment ${d.army}-${d.number}` : `Regiment ${(n >> 3 & 3) + 1}-${(n & 7) + 1}`; });
    this.closeBattle();
    this.battle = new BattleView(this.play.battle!, `Battle: ${this.place()}`, names, () => this.saveGame(), () => { this.closeBattle(); this.attempt(() => { this.tell(this.play.leaveBattle()); this.goOn(); }); });
    const page = document.querySelector("main")!;
    page.hidden = true;
    page.after(this.battle.node);
  }

  private closeBattle(): void {
    if (!this.battle) return;
    this.battle.close(); this.battle.node.remove(); this.battle = null;
    const page = document.querySelector("main");
    if (page) page.hidden = false;
  }

  private get key(): string { return `operation-europe-${this.c.id}`; }

  private stored(): string | null { try { return localStorage.getItem(this.key); } catch { return null; } }

  private load(): void {
    this.attempt(() => {
      const { side, game } = JSON.parse(this.stored()!) as { side: Side | null; game: Saved };
      this.play = Play.load(this.c, this.rules, game);
      this.side = side; this.pending = null;
      this.journal.replaceChildren();
      this.say("Loaded.");
      this.update();
      if (this.play.battle) this.openBattle();
    });
  }

  private attempt(action: () => void): void { try { action(); } catch (error) { this.say((error as Error).message); } }

  private say(text: string): void { this.message.textContent = text; }

  /** Goes on for `steps` turns of divisions, or until the player is asked, or to the end; the page stays alive in between. */
  private async run(steps = Infinity): Promise<void> {
    this.running = true; this.pending = null; this.say("");
    this.refresh();
    let left = steps;
    try {
      do {
        const news: News[] = [];
        for (const until = performance.now() + 40; left > 0 && performance.now() < until;) {
          news.push(...(this.script ?? this.play).step());
          left--;
          if (this.play.offers.length && !this.asking) news.push(...this.play.lead([]));
          if (this.play.offers.length || this.play.exchange || this.play.result || this.asks) left = 0;
        }
        this.tell(news);
        this.update();
        await new Promise((r) => setTimeout(r));
      } while (left > 0 && this.running && !this.closed);
    } catch (error) { this.say(`The rules failed: ${(error as Error).message}`); }
    this.running = false;
    if (!this.closed) this.update();
  }

  private tell(news: News[]): void {
    for (const n of news) {
      if (this.side && n.kind === "arrived" && n.side !== this.side) continue;              // the player does not know
      const { x, y } = n, text = `${n.when} ${n.text}`;
      this.journal.prepend(el("li", {}, x === undefined ? text : el("button", { type: "button", onclick: () => this.map!.choose({ x, y: y! }) }, text)));
    }
    while (this.journal.childElementCount > SHOWN) this.journal.lastElementChild!.remove();
  }

  private update(): void { this.refresh(); this.changed(); }

  // orders
  /** A click on the map: the target of the order being given, or the choice of a cell. True when the click has been used up. */
  pick(cell: Cell): boolean {
    if (!this.pending) { this.chosen = cell; this.showOrders(); this.showStaff(); return false; }
    const { division, kind, army, slot } = this.pending;
    this.pending = null;
    if (slot !== undefined) { this.done(this.play.goal(army!, slot, cell), "The goal is set."); return true; }
    const target = AT_UNIT.includes(kind) ? { target: this.state.divisions.find((d) => d.x === cell.x && d.y === cell.y)?.id ?? -1 } : cell;
    this.done(army === undefined ? this.play.order({ division, kind, ...target }) : this.play.orderArmy(army, { kind, ...target }), "The order is given.");
    return true;
  }

  private done(why: string | null, text: string): void { this.say(why ?? text); this.update(); }

  private showOrders(): void {
    const at = this.chosen, d = at && this.state.divisions.find((t) => t.x === at.x && t.y === at.y);
    const mine = !!d && !this.running && this.asks === d.side;
    if (this.map) { this.map.hours = mine ? this.play.hours(d.id) : null; this.map.draw(); }
    if (!mine) { this.orders.replaceChildren(); return; }
    const army = this.state.sides[d.side].armies.find((g) => g.army === d.army)!, wait = this.pending;
    const ask = (pending: NonNullable<Controls["pending"]>) => { this.pending = pending; this.say("Choose the target on the map."); this.showOrders(); };
    const leave = this.button("leave", "Leave it", () => { this.pending = null; this.say(""); this.showOrders(); });
    const free = el("label", {}, el("input", { type: "checkbox", id: "free", checked: army.free, onchange: () => this.done(this.play.letGo(d.army, !army.free), army.free ? "The army obeys your orders." : "The army acts on its own.") }), ` Division ${d.army} acts on its own`);
    const name = (g: { kind: string; x: number; y: number }) => `${g.kind} ${this.state.cities.find((t) => t.x === g.x && t.y === g.y)?.name ?? `${g.x * this.c.map.scale}-${g.y * this.c.map.scale}`}`;
    if (army.free) {
      this.orders.replaceChildren(el("h3", {}, "Orders"), free, el("ul", { class: "goals" }, ...army.goals.map((g, slot) => el("li", {}, `${slot + 1}. ${g ? name(g) : "no goal"} `,
        this.button(`goal${slot}`, "Set", () => ask({ division: d.id, kind: "goal", army: d.army, slot })), ...g ? [this.button(`remove${slot}`, "Remove", () => this.done(this.play.goal(d.army, slot), "The goal is removed."))] : []))),
        wait && leave);
      return;
    }
    const why = this.play.refusal({ division: d.id, kind: NEEDS_NO_PLACE });
    if (why) { this.orders.replaceChildren(el("h3", {}, "Orders"), free, el("p", {}, why)); return; }
    const kind = el("select", { id: "kind", "aria-label": "Order" }, ...this.play.kinds(d.id).map((k) => el("option", { value: k, selected: k === wait?.kind }, k)));
    const give = (whole: boolean) => {
      const o = { kind: kind.value };
      if (o.kind === NEEDS_NO_PLACE) this.done(whole ? this.play.orderArmy(d.army, o) : this.play.order({ division: d.id, ...o }), "The order is given.");
      else ask({ division: d.id, ...o, ...whole ? { army: d.army } : {} });
    };
    this.orders.replaceChildren(el("h3", {}, "Orders"), el("div", { class: "buttons" }, kind, ...wait ? [leave] : [
      this.button("give", "To this regiment", () => give(false)), this.button("give-all", `To all of Division ${d.army}`, () => give(true)),
      this.button("cancel", "Cancel its order", () => this.done(this.play.cancel(d.id), "The order is cancelled."), !d.order)]),
      free, el("p", {}, "The numbers on the map are hours of march; dark cells are more than a day away."));
  }
}
