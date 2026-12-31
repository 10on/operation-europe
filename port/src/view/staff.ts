// The menus of the headquarters: supplies and requests, reorganization, officers, air force, special forces. They show and give the commands of engine/commands.ts.
import { ARMS, PLACES, SPECIAL, STRIKES, type Command, type Desk, type Planned } from "../engine/commands.ts";
import type { Play, State } from "../engine/play.ts";
import type { Side, Tables } from "../engine/types.ts";
import { el } from "./dom.ts";
import type { Cell } from "./map.ts";

const STOCKS = ["ammunition", "fuel", "food"] as const;
type Choice = [string | number, string];

export class StaffView {
  readonly node = el("section", { class: "staff", "aria-label": "Headquarters" });
  private readonly open = new Set<string>();
  private readonly tables: Tables;
  private readonly done: (why: string | null, text: string) => void;
  private play!: Play;
  private state!: State;
  private side!: Side;
  private chosen: Cell | null = null;
  private pair = "";                                            // the regiment and the partner on the table of the reorganization

  constructor(tables: Tables, done: (why: string | null, text: string) => void) { this.tables = tables; this.done = done; }

  /** Between the orders only what is under way is shown. */
  hide(state: State | null = null, side: Side | null = null): void {
    const planned = state && side ? state.sides[side].planned : [];
    if (state) this.state = state;
    this.node.replaceChildren(...planned.length ? [el("h3", {}, "Headquarters"), el("ul", { class: "planned" }, ...planned.map((p) => el("li", {}, this.describe(p))))] : []);
  }

  show(play: Play, state: State, side: Side, chosen: Cell | null): void {
    const desk = play.desk!;
    this.play = play; this.state = state; this.side = side; this.chosen = chosen;
    const planned = state.sides[side].planned;
    this.node.replaceChildren(el("h3", {}, "Headquarters"),
      planned.length > 0 && el("ul", { class: "planned" }, ...planned.map((p) => el("li", {}, `${this.describe(p)} `, this.withdraw(p, desk)))),
      this.part("supply", "Supplies and requests", () => this.supplies(desk)),
      this.part("reorganize", "Reorganization", () => this.reorganization(desk)),
      this.part("officers", "Officers", () => this.officers(desk)),
      this.part("air", "Air force", () => this.air(desk)),
      this.part("special", "Special forces", () => this.special(desk)));
  }

  /** A menu is filled when it is opened. */
  private part(id: string, title: string, fill: () => (Node | null)[]): HTMLElement {
    const inside = el("div", {}), node = el("details", { id: `menu-${id}`, open: this.open.has(id), ontoggle: () => {
      if (node.open) this.open.add(id); else this.open.delete(id);
      if (node.open && !inside.childElementCount) inside.replaceChildren(...fill().filter((n) => n !== null));
    } }, el("summary", {}, title), inside);
    if (node.open) inside.replaceChildren(...fill().filter((n) => n !== null));
    return node;
  }

  // names
  private city(n: number): string { return this.state.cities[n]?.name ?? "?"; }
  private regiment(n: number): string { return `Regiment ${(n >> 3 & 3) + 1}-${(n & 7) + 1}`; }
  private type(n: number): string { const u = this.tables.units[n]; return `${u.name} (${u.arm})`; }
  private who(p: { city?: number; division?: number }): string { return p.city !== undefined ? this.city(p.city) : this.regiment(p.division!); }

  private describe(p: Planned): string {
    const hours = p.hours === undefined ? "" : `, in ${p.hours} h`, planes = p.planes ? `, ${p.planes} planes` : "";
    const at = p.x === undefined ? p.city !== undefined || p.division !== undefined ? this.who(p) : "" : this.state.cities.find((c) => c.x === p.x && c.y === p.y)?.name ?? `cell ${p.x},${p.y}`;
    return `${p.kind ?? p.what}${p.type === undefined ? "" : ` ${this.type(p.type)}`}${at && `: ${at}`}${planes}${hours}`;
  }

  private withdraw(p: Planned, desk: Desk): HTMLElement | false {
    if (desk.delivery?.what === p.what && p.hours !== undefined && !p.planes) return false;           // on its way already
    return this.button(`withdraw-${p.what.replace(" ", "-")}`, "Withdraw", () => this.give({ do: "withdraw", what: p.what }, "Withdrawn."));
  }

  // controls
  private button(id: string, label: string, onclick: () => void, disabled = false): HTMLButtonElement { return el("button", { type: "button", id, onclick, disabled }, label); }

  private select(id: string, label: string, choices: Choice[], chosen: string | number | undefined = undefined, onchange?: () => void): HTMLSelectElement {
    return el("select", { id, "aria-label": label, onchange }, ...choices.map(([value, text]) => el("option", { value, selected: value === chosen }, text)));
  }

  private number(id: string, label: string, value: number, max: number, min = 0): HTMLInputElement { return el("input", { type: "number", id, "aria-label": label, title: label, value, min, max }); }

  private row(...nodes: (Node | string | false)[]): HTMLElement { return el("div", { class: "buttons" }, ...nodes); }

  /** Fields for ammunition, fuel and food with their names. */
  private stocks(fields: HTMLInputElement[]): HTMLElement[] { return fields.map((f, i) => el("label", { class: "stock" }, STOCKS[i], f)); }

  private give(c: Command, text: string): void { this.done(this.play.command(c), text); }

  /** A command with an adviser: he answers first, then the player confirms. */
  private advised(c: Command, place: HTMLElement): void {
    const a = this.play.consider(c);
    if (a.refusal !== null) { this.done(a.refusal, ""); return; }
    const text = [a.hours && `in ${a.hours} h`, a.planes && `${a.planes} planes`].filter(Boolean).join(", ");
    place.replaceChildren(el("p", {}, `${a.note ? `${a.note} ` : ""}${text ? `The staff promises: ${text}.` : ""}`), this.row(
      this.button("confirm", "Order it", () => this.done(a.confirm(), "It is ordered.")),
      this.button("decline", "Leave it", () => { this.play.commands.giveUp(); this.done(null, ""); })));
  }

  private target(what: string): HTMLElement { return el("p", {}, this.chosen ? `${what} the chosen cell: ${this.state.cities.find((c) => c.x === this.chosen!.x && c.y === this.chosen!.y)?.name ?? `${this.chosen.x},${this.chosen.y}`}.` : "Choose the target cell on the map first."); }

  // menus
  private supplies(desk: Desk): (Node | null)[] {
    const own = this.state.divisions.filter((d) => d.side === this.side && d.status === "on the map"), cities: Choice[] = desk.reserves.map((r) => [r.city, this.city(r.city)]);
    const low = own.map((d) => ({ d, least: Math.min(...STOCKS.map((k) => d.supplied[k])) })).sort((a, b) => a.least - b.least);
    const at = desk.reserves.find((r) => { const c = this.state.cities[r.city]; return c?.x === this.chosen?.x && c?.y === this.chosen?.y; }) ?? desk.reserves[0];
    const city = this.select("request-city", "City", cities, at?.city), kind = this.select("request-type", "Battalion", desk.battalions.map((t): Choice => [t, this.type(t)]));
    const place = this.select("request-regiment", "Place of the new regiment", desk.regiments.map((d): Choice => [d, this.regiment(d)])), arm = this.select("request-arm", "Kind of regiment", ARMS.map((a): Choice => [a, a]));
    const reserve = this.select("reserve-city", "City", cities, at?.city, () => fill()), amounts = STOCKS.map((k) => this.number(`reserve-${k}`, `${k} kept for the garrison`, 0, 60000));
    const fill = () => { const r = desk.reserves.find((q) => q.city === Number(reserve.value)); STOCKS.forEach((k, i) => { amounts[i].value = String(r?.[k] ?? 0); }); };
    fill();
    return [
      el("div", { class: "scroll" }, el("table", { id: "supplied" }, el("thead", {}, el("tr", {}, ...["Regiment", "Ammo %", "Fuel %", "Food %"].map((h) => el("th", { scope: "col" }, h)))),
        el("tbody", {}, ...low.map(({ d, least }) => el("tr", { class: least < 20 ? "short" : least < 50 ? "low" : null }, el("td", {}, `${d.army}-${d.number}`), ...STOCKS.map((k) => el("td", {}, String(d.supplied[k])))))))),
      el("p", {}, "Regiments load with the orders “load in city” and “load from unit”."),
      cities.length ? el("h4", {}, "Ask the supreme command") : null,
      cities.length ? this.row(city, this.button("ask-supplies", "Supplies", () => this.give({ do: "ask supplies", city: Number(city.value) }, "The request is sent.")), kind,
        this.button("ask-battalion", "Battalion", () => this.give({ do: "ask battalion", city: Number(city.value), type: Number(kind.value) }, "The request is sent."))) : null,
      desk.regiments.length ? this.row(place, arm, this.button("ask-regiment", "New regiment", () => this.give({ do: "ask regiment", division: Number(place.value), arm: arm.value }, "The request is sent."))) : null,
      cities.length ? el("h4", {}, "Kept for the garrisons") : null,
      cities.length ? this.row(reserve, ...this.stocks(amounts), this.button("set-reserve", "Set", () => { const [ammunition, fuel, food] = amounts.map((a) => Number(a.value)); this.give({ do: "reserve", city: Number(reserve.value), ammunition, fuel, food }, "The city keeps it."); })) : null,
    ];
  }

  private reorganization(desk: Desk): Node[] {
    const at = this.state.divisions.find((d) => d.x === this.chosen?.x && d.y === this.chosen?.y)?.id;
    const pairs = desk.reorganize.flatMap((o) => [...o.cities.map((city): [number, { city: number }] => [o.division, { city }]), ...o.divisions.map((division): [number, { division: number }] => [o.division, { division }])]);
    if (!pairs.length) return [el("p", {}, "No regiment stands beside a city of ours or another regiment of its kind.")];
    const key = ([d, p]: (typeof pairs)[number]) => `${d}:${JSON.stringify(p)}`, table = el("div", {});
    const first = pairs.find((p) => key(p) === this.pair) ?? pairs.find(([d]) => d === at) ?? pairs[0];
    const choose = this.select("reorganize-pair", "Regiment and partner", pairs.map((p): Choice => [key(p), `${this.regiment(p[0])} with ${this.who(p[1])}`]), key(first), () => this.deal(pairs.find((p) => key(p) === choose.value)!, table));
    this.deal(first, table);
    return [this.row(choose), table];
  }

  /** The table: battalions of both sides, their kind and number. Everything has to be dealt out. */
  private deal([division, partner]: [number, { city: number } | { division: number }], table: HTMLElement): void {
    const plan = this.play.reorganization(division, partner);
    this.pair = `${division}:${JSON.stringify(partner)}`;
    if (typeof plan === "string") { table.replaceChildren(el("p", {}, plan)); return; }
    const city = "city" in partner, kinds: Choice[] = plan.pool.map((k) => [k.kind, this.type(k.kind)]), left = el("p", { id: "left" });
    const sides = [plan.first, plan.second].map((lots, side) => Array.from({ length: Math.max(plan.slots[side], lots.length) }, (_, i) => {
      const [kind, n] = lots[i] ?? [plan.pool[0]?.kind, 0], k = plan.pool.findIndex((p) => p.kind === kind);
      const number = this.number(`deal-${side}-${i}`, "Number", n, plan.limits[k]?.[side] ?? 0), type = this.select(`deal-kind-${side}-${i}`, "Kind", kinds, kind, () => count());
      const head = el("input", { type: "radio", name: `deal-head-${side}`, "aria-label": "Headquarters", checked: i === plan.leaders[side] });
      number.addEventListener("input", () => count());
      return { type, number, head };
    }));
    const read = (side: number) => sides[side].map((l): [number, number] => [Number(l.type.value), Number(l.number.value)]);
    const count = () => {
      const rest = plan.pool.map((k) => [k.kind, k.count - [...read(0), ...read(1)].reduce((sum, [kind, n]) => sum + (kind === k.kind ? n : 0), 0)]).filter(([, n]) => n);
      left.textContent = rest.length ? `Still to place: ${rest.map(([kind, n]) => `${this.type(kind)} ${n}`).join(", ")}.` : "Everybody is placed.";
    };
    count();
    const supplies = STOCKS.map((k) => this.number(`deal-${k}`, `${k} from the partner, less than 0 to it`, 0, 60000, -60000));
    const leader = (side: number) => sides[side].findIndex((l) => l.head.checked);
    const column = (side: number, title: string) => el("div", {}, el("h4", {}, title), ...sides[side].map((l) => this.row(l.type, l.number, !(city && side) && l.head)));
    table.replaceChildren(column(0, this.regiment(division)), column(1, this.who(partner)), left,
      el("p", {}, "The mark is the headquarters. Move supplies to the regiment, less than 0 is back to the partner. It takes an hour together with the rest."), this.row(...this.stocks(supplies)),
      this.row(this.button("reorganize", "Reorganize", () => {
        const [ammunition, fuel, food] = supplies.map((n) => Number(n.value));
        this.give({ do: "reorganize", division, with: partner, first: read(0), second: read(1), leaders: [leader(0), city ? 0 : leader(1)], supplies: { ammunition, fuel, food } }, "The regiment is reorganized.");
      })));
  }

  private officers(desk: Desk): (Node | null)[] {
    const free: Choice[] = desk.officers.filter((o) => o.free).map((o) => [o.officer, o.name]), who = this.select("officer", "Officer", free);
    const place = this.select("post", "Post", PLACES.map((p): Choice => [p, p])), days = this.number("days", "Days of leave", 1, 10, 1);
    const head = this.select("headquarters", "New headquarters", desk.headquarters.map((h): Choice => [h.division, `${this.regiment(h.division)}, ${h.hours} h`]));
    return [
      el("div", { class: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ...["Officer", "Leader", "Charm", "Brave", "Inf", "Arty", "Tanks", "Exp", "Duty"].map((h) => el("th", { scope: "col" }, h)))),
        el("tbody", {}, ...desk.officers.map((o) => el("tr", {}, ...[o.name, o.leader, o.charm, o.bravery, o.infantry, o.artillery, o.tanks, o.experience, o.duty].map((v) => el("td", {}, String(v)))))))),
      free.length ? this.row(who, place, this.button("appoint", "Appoint", () => this.give({ do: "appoint", officer: Number(who.value), place: place.value }, "The officer is appointed."))) : null,
      free.length ? this.row(days, this.button("send-on-leave", "Days of leave", () => this.give({ do: "leave", officer: Number(who.value), days: Number(days.value) }, "The officer is on leave."))) : null,
      desk.headquarters.length ? this.row(head, this.button("move-headquarters", "Move the headquarters", () => this.give({ do: "move headquarters", division: Number(head.value) }, "The headquarters moves."))) : null,
    ];
  }

  private air(desk: Desk): (Node | null)[] {
    const at = this.chosen, answer = el("div", { "aria-live": "polite" }), how = this.select("strike-how", "Kind of strike", STRIKES.map((s): Choice => [s, s]));
    const hours = this.number("flight-hours", "Hours until the flight", 6, 24, 1), cargo = STOCKS.map((k) => this.number(`cargo-${k}`, k, 0, 60000));
    const ready = desk.drop.order || !desk.drop.paratroops ? null : this.play.commands.muster(), units = typeof ready === "object" && ready ? ready : [];
    const regiment = this.select("drop-regiment", "Regiment", units.map((u): Choice => [u.division, this.regiment(u.division)]));
    const men = this.number("drop-men", "Men in each battalion", 500, 999), battalions = this.number("drop-battalions", "Battalions", 3, 6, 1);
    return [
      el("p", {}, `Bombers ${desk.strike.bombers}, free transports ${desk.airlift.transports}, paratroopers ${desk.drop.paratroops}. Stocks of the side: ammunition ${desk.airlift.stock[0]}, fuel ${desk.airlift.stock[1]}, food ${desk.airlift.stock[2]}.`),
      this.target("The flights go to"),
      this.row(how, this.button("air-strike", "Air strike", () => this.advised({ do: "air strike", ...at!, how: how.value }, answer), !at)),
      this.row(hours, " hours until the flight"),
      this.row(...this.stocks(cargo), this.button("airlift", "Cargo drop", () => { const [ammunition, fuel, food] = cargo.map((n) => Number(n.value)); this.advised({ do: "airlift", ...at!, hours: Number(hours.value), ammunition, fuel, food }, answer); }, !at)),
      units.length ? this.row(regiment, battalions, men, this.button("airdrop", "Paratroopers", () => this.advised({ do: "airdrop", ...at!, hours: Number(hours.value), division: Number(regiment.value), men: Array(Number(battalions.value)).fill(Number(men.value)) }, answer), !at)) : null,
      answer,
    ];
  }

  private special(desk: Desk): (Node | null)[] {
    if (desk.mission) return [el("p", {}, "The special forces are on a mission.")];
    const answer = el("div", { "aria-live": "polite" }), targets = el("div", {}), kind = this.select("mission", "Mission", SPECIAL.map((s): Choice => [s, s]), undefined, () => fill());
    const fill = () => {
      const all = this.play.commands.specialTargets(kind.value), at = all.findIndex((t) => t.x === this.chosen?.x && t.y === this.chosen?.y);
      const target = this.select("mission-target", "Target", all.map((t, i): Choice => [i, t.city === undefined ? `enemy ${this.regiment(t.division!)}` : this.city(t.city)]), Math.max(at, 0));
      targets.replaceChildren(all.length ? this.row(target, this.button("send-mission", "Send them", () => {
        const { city, division } = all[Number(target.value)];
        this.advised({ do: "special mission", kind: kind.value, ...city === undefined ? { division } : { city } }, answer);
      })) : el("p", {}, "There is no target we know of."));
    };
    fill();
    return [this.row(kind), targets, answer];
  }
}
