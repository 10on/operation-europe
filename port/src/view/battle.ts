// The battle on the tactical map: 14 x 14 square cells, a battalion in a cell. The rules are asked through Battlefield only.
import type { Battlefield, BattalionState, BattleState } from "../engine/battlefield.ts";
import { terrainAt } from "../engine/game.ts";
import type { Command } from "../engine/rules/field.ts";
import { el } from "./dom.ts";
import type { Cell } from "./map.ts";
import { COUNTER, drawArm, SIDES } from "./symbols.ts";

const N = 14;
// by the class of the ground (DS:0xB31A), tables.json "ground"
const GROUND = [
  { fill: "#dcc9a0", sign: "" }, { fill: "#d3d99b", sign: "" }, { fill: "#ecd79a", sign: "∴" }, { fill: "#8dbbdd", sign: "~" }, { fill: "#93bfae", sign: "≈" }, { fill: "#cfc6b0", sign: "·" },
  { fill: "#86ac6c", sign: "♣" }, { fill: "#c3a171", sign: "▲" }, { fill: "#a9c9dd", sign: "=" }, { fill: "#b9a7ae", sign: "⌂" }, { fill: "#8d8790", sign: "▣" },
];
const BEGIN = "Choose a battalion, then one of the light cells. Battalions without a place are placed for you.";

export class BattleView {
  readonly node: HTMLElement;
  private readonly field: Battlefield;
  private readonly names: string[];
  private readonly save: () => string;
  private readonly leave: () => void;
  private readonly canvas = el("canvas", { id: "field", tabindex: 0, role: "application", "aria-label": "The battlefield, 14 by 14 cells. Arrow keys move the chosen cell, Enter uses it." });
  private readonly bar = el("div", { class: "buttons" });
  private readonly message = el("p", { id: "battle-message", role: "status" }, BEGIN);
  private readonly info = el("div", { id: "battalion", "aria-live": "polite" });
  private readonly list = el("ul", { class: "battalions" });
  private readonly log = el("ol", { id: "battle-log" });
  private written = 0;
  private readonly observer: ResizeObserver;
  private state: BattleState;
  private chosen: number | null = null;
  private cursor: Cell = { x: 7, y: 7 };
  private command: Command | null = null;
  private running = false;
  private size = 0;

  constructor(field: Battlefield, title: string, names: string[], save: () => string, leave: () => void) {
    this.field = field; this.names = names; this.save = save; this.leave = leave; this.state = field.state();
    this.node = el("main", { class: "campaign", id: "battle" }, el("div", { class: "field" }, this.canvas),
      el("aside", {}, el("h2", {}, title), this.bar, this.message, this.info, el("h3", {}, "Battalions"), this.list, el("h3", {}, "What has happened"), this.log));
    this.canvas.addEventListener("click", (e) => {
      const r = this.canvas.getBoundingClientRect(), [left, top] = this.corner(), x = Math.floor((e.clientX - r.left - left) / this.size), y = Math.floor((e.clientY - r.top - top) / this.size);
      if (x >= 0 && y >= 0 && x < N && y < N) this.use({ x, y });
    });
    this.canvas.addEventListener("keydown", (e) => {
      const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key], { x, y } = this.cursor;
      if (step) { this.cursor = { x: Math.min(Math.max(x + step[0], 0), N - 1), y: Math.min(Math.max(y + step[1], 0), N - 1) }; this.paint(); } else if (e.key === "Enter") this.use(this.cursor); else return;
      e.preventDefault();
    });
    this.observer = new ResizeObserver(() => this.paint());
    this.observer.observe(this.canvas);
    this.refresh();
  }

  close(): void { this.running = false; this.observer.disconnect(); }

  private button(id: string, label: string, onclick: () => void, disabled = false) { return el("button", { type: "button", id, onclick, disabled }, label); }

  private label(q: BattalionState): string { return q.division === null ? "garrison" : this.names[q.division]; }

  private refresh(): void {
    const s = this.state = this.field.state(), mine = s.battalions.filter((q) => s.led.includes(q.side));
    if (!s.battalions.some((q) => q.id === this.chosen)) this.chosen = this.command = null;
    const save = this.button("save-battle", "Save", () => this.say(this.save()));
    this.bar.replaceChildren(...s.phase === "placing" ? [this.button("begin", "Begin the battle", () => { this.field.fight(); this.command = null; this.say("Round 1. Give orders, then let the time run."); this.refresh(); }), save]
      : s.phase === "over" ? [this.button("leave-battle", "Back to the map", () => this.leave())]
      : this.running ? [this.button("halt", "Stop", () => { this.running = false; })]
      : [this.button("ticks", "A moment", () => this.run(5)), this.button("round", "To the end of the round", () => this.run(50)), this.button("finish", "To the end", () => this.run(Infinity)), save]);
    const q = s.battalions.find((t) => t.id === this.chosen);
    this.info.replaceChildren(...q ? [el("h3", {}, `${q.name}, ${this.label(q)}`), el("p", {}, this.facts(q)), ...this.orders(q)] : []);
    this.write();
    this.list.replaceChildren(...mine.map((t) => el("li", {}, el("button", { type: "button", "aria-pressed": String(t.id === this.chosen), onclick: () => this.choose(t.id) }, `${this.label(t)} ${t.name}: ${t.number}${t.x === null ? ", no place yet" : ""}`))));
    this.paint();
  }

  private facts(q: BattalionState): string {
    const own = this.state.led.includes(q.side), order = q.order ? ` Order: ${q.order.kind}${q.order.kind === "defend" ? "" : ` ${q.order.x + 1}-${q.order.y + 1}`}.` : "", stock = this.state.stock.find((t) => t.division === q.division);
    return `${q.side}, ${q.number} ${q.arm === "Infnty" ? "men" : "strong"}${own ? `, ${q.broken} broken, morale ${q.morale}, experience ${q.experience}, fatigue ${q.fatigue}.${q.leads ? " It leads its regiment." : ""}${order}${stock ? ` Ammunition ${stock.ammunition}, fuel ${stock.fuel}.` : ""}` : "."}`;
  }

  private orders(q: BattalionState): HTMLElement[] {
    if (!q.obeys || this.running) return [];
    return [el("div", { class: "buttons" }, ...this.field.kinds(q.id).map((c) => el("button", { type: "button", id: `do-${c}`, "aria-pressed": String(this.command === c), onclick: () => {
      if (c === "defend") { this.give(c, 0, 0); return; }
      this.command = c; this.say(c === "withdraw" ? "Choose one of the light cells at the edge." : "Choose the target."); this.refresh();
    } }, c)))];
  }

  private give(c: Command, x: number, y: number): void {
    const why = this.field.order(this.chosen!, c, x, y);
    this.command = null;
    this.say(why ?? "The order is given.");
    this.refresh();
  }

  private write(): void {
    for (const { round, tick, text } of this.field.log.slice(this.written)) this.log.prepend(el("li", {}, `${round}:${String(tick).padStart(2, "0")} ${text}`));
    this.written = this.field.log.length;
  }

  private say(text: string): void { this.message.textContent = text; }

  private choose(id: number): void { this.chosen = id; this.command = null; this.refresh(); }

  private use(cell: Cell): void {
    this.cursor = cell;
    const s = this.state, there = s.battalions.find((q) => q.x === cell.x && q.y === cell.y);
    if (this.command) this.give(this.command, cell.x, cell.y);
    else if (there) this.choose(there.id);
    else if (s.phase === "placing" && this.chosen !== null) { this.say(this.field.place(this.chosen, cell.x, cell.y) ?? BEGIN); this.refresh(); }
    else this.paint();
  }

  /** Lets the time run; the shots are drawn while it does. */
  private async run(ticks: number): Promise<void> {
    this.running = true; this.command = null; this.refresh();
    const round = this.state.round;
    try {
      for (; ticks > 0 && this.running && this.field.phase === "fighting"; ticks--) {
        if (!this.field.go(1)) break;
        this.refresh();
        if (ticks !== Infinity && this.state.round !== round) break;
        await new Promise((r) => setTimeout(r, ticks === Infinity ? 0 : 40));
      }
    } catch (error) {
      this.running = false; this.say(`The rules failed: ${(error as Error).message}`); this.refresh();
      return;
    }
    this.running = false;
    this.say(this.field.phase === "over" ? `${this.field.log.at(-1)!.text}.` : `Round ${this.state.round} of 10.`);
    this.refresh();
  }

  private corner(): [number, number] { return [(this.canvas.clientWidth - N * this.size) / 2, (this.canvas.clientHeight - N * this.size) / 2]; }

  private paint(): void {
    const { canvas, state: s } = this, g = canvas.getContext("2d")!, dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight, a = this.size = Math.floor(Math.min(w, h) / N);
    if (!a) return;
    const [left, top] = this.corner(), at = (x: number, y: number): [number, number] => [left + x * a, top + y * a];
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.textAlign = "center"; g.textBaseline = "middle";
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const { fill, sign } = GROUND[terrainAt(s.ground, x, y)], [px, py] = at(x, y);
      g.fillStyle = fill; g.fillRect(px, py, a, a);
      g.strokeStyle = "rgba(0, 0, 0, 0.13)"; g.lineWidth = 1; g.strokeRect(px, py, a, a);
      if (sign) { g.fillStyle = "rgba(30, 40, 30, 0.45)"; g.font = `${Math.round(a * 0.45)}px system-ui, sans-serif`; g.fillText(sign, px + a / 2, py + a / 2); }
    }
    for (const b of s.bunkers) { const [px, py] = at(b.x, b.y); g.fillStyle = "#17131a"; g.font = `600 ${Math.round(a * 0.2)}px system-ui, sans-serif`; g.fillText(String(b.strength), px + a * 0.82, py + a * 0.12); }
    const chosen = s.battalions.find((q) => q.id === this.chosen);
    const light = chosen && s.phase === "placing" ? this.field.places(chosen.id) : chosen && this.command === "withdraw" ? this.field.waysOut(chosen.id) : null;
    if (light) { g.fillStyle = "rgba(255, 255, 255, 0.6)"; for (const c of light) g.fillRect(...at(c.x, c.y), a, a); }
    for (const q of s.battalions) if (q.x !== null) this.counter(g, q, ...at(q.x, q.y!), a);
    const line = (from: Cell, to: Cell, style: string, width: number) => { g.strokeStyle = style; g.lineWidth = width; g.beginPath(); g.moveTo(...at(from.x + 0.5, from.y + 0.5)); g.lineTo(...at(to.x + 0.5, to.y + 0.5)); g.stroke(); };
    if (chosen?.order && chosen.x !== null) line({ x: chosen.x, y: chosen.y! }, chosen.order, "#f5c542", 3);
    if (this.running) for (const shot of this.field.shots) {
      line(shot.from, shot.to, "#d1261b", 2);
      if (shot.lost) { const [px, py] = at(shot.to.x + 0.5, shot.to.y + 0.1); g.fillStyle = "#d1261b"; g.font = `700 ${Math.round(a * 0.3)}px system-ui, sans-serif`; g.fillText(`-${shot.lost}`, px, py); }
    }
    const frame = (c: Cell, style: string) => { g.strokeStyle = style; g.lineWidth = 2; g.strokeRect(...at(c.x, c.y), a, a); };
    frame(this.cursor, "rgba(255, 255, 255, 0.9)");
    if (chosen && chosen.x !== null) frame({ x: chosen.x, y: chosen.y! }, "#d1261b");
    canvas.dataset.view = JSON.stringify({ left, top, size: a });
  }

  private counter(g: CanvasRenderingContext2D, q: BattalionState, px: number, py: number, a: number): void {
    const x = px + COUNTER.left * a, y = py + COUNTER.top * a, w = COUNTER.width * a, h = COUNTER.height * a, { fill, ink } = SIDES[q.side];
    g.fillStyle = fill; g.fillRect(x, y, w, h);
    g.strokeStyle = q.leads && this.state.led.includes(q.side) ? "#f5c542" : "rgba(255, 255, 255, 0.75)"; g.lineWidth = 1; g.strokeRect(x, y, w, h);
    g.strokeStyle = g.fillStyle = ink; g.lineWidth = Math.max(a / 40, 1);
    drawArm(g, q.arm, x + w * 0.24, y + h * 0.1, w * 0.52, h * 0.45);
    g.font = `600 ${Math.round(a * 0.2)}px system-ui, sans-serif`;
    g.fillText(String(q.number), x + w / 2, y + h * 0.8);
  }
}
