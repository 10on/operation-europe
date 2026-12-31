// The strategic map: square cells, eight neighbours, as in the game.
import { mainArm, strength } from "../engine/divisions.ts";
import type { DivisionState, State } from "../engine/play.ts";
import { terrainAt } from "../engine/game.ts";
import type { Campaign } from "../engine/types.ts";
import { carriesRoad, COUNTER, drawArm, drawCity, drawTerrain, SIDES } from "./symbols.ts";

export type Cell = { x: number; y: number };
const MAX = 96;

export class MapView {
  canvas: HTMLCanvasElement;
  coordinates = false;
  names = true;
  selected: Cell | null = null;
  private g: CanvasRenderingContext2D;
  private c: Campaign;
  game: State;                                                  // what is shown; set it and call draw()
  hours: Map<string, number> | null = null;                     // hours of march for the chosen division
  private select: (cell: Cell) => void;
  private size = 0;                                             // side of a cell, CSS pixels
  private left = 0;                                             // the map point at the corner of the canvas, in cells
  private top = 0;
  private asked = false;
  private observer: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, c: Campaign, game: State, select: (cell: Cell) => void) {
    this.canvas = canvas; this.c = c; this.game = game; this.select = select;
    this.g = canvas.getContext("2d")!;
    this.observer = new ResizeObserver(() => { if (this.size) this.look(this.left, this.top, this.size); else this.fit(); });
    this.observer.observe(canvas);
    this.listen();
  }

  close(): void { this.observer.disconnect(); }

  private smallest(): number { return Math.min(this.canvas.clientWidth / this.c.map.width, this.canvas.clientHeight / this.c.map.height, MAX); }

  /** The whole map. */
  fit(): void { this.look(0, 0, 0); }

  /** Zoom that keeps the point (px, py) of the canvas in its place. */
  zoom(factor: number, px = this.canvas.clientWidth / 2, py = this.canvas.clientHeight / 2): void {
    const size = Math.min(Math.max(this.size * factor, this.smallest()), MAX);
    this.look(this.left + px / this.size - px / size, this.top + py / this.size - py / size, size);
  }

  show(cell: Cell): void {
    this.selected = cell;
    const w = this.canvas.clientWidth / this.size, h = this.canvas.clientHeight / this.size;
    const into = (p: number, from: number, n: number) => p < from + 1 ? p - 1 : p > from + n - 2 ? p + 2 - n : from;
    this.look(into(cell.x, this.left, w), into(cell.y, this.top, h), this.size);
  }

  private look(left: number, top: number, size: number): void {
    const { clientWidth: w, clientHeight: h } = this.canvas, { width, height } = this.c.map;
    if (!w || !h) return;
    this.size = Math.max(size, this.smallest());
    const hold = (p: number, seen: number, all: number) => seen >= all ? (all - seen) / 2 : Math.min(Math.max(p, 0), all - seen);
    this.left = hold(left, w / this.size, width); this.top = hold(top, h / this.size, height);
    this.draw();
  }

  cellAt(px: number, py: number): Cell | null {
    const x = Math.floor(this.left + px / this.size), y = Math.floor(this.top + py / this.size);
    return x >= 0 && y >= 0 && x < this.c.map.width && y < this.c.map.height ? { x, y } : null;
  }

  draw(): void {
    if (this.asked) return;
    this.asked = true;
    requestAnimationFrame(() => { this.asked = false; this.paint(); });
  }

  private paint(): void {
    const { canvas, g, c, size: s } = this, dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const x0 = Math.max(Math.floor(this.left), 0), y0 = Math.max(Math.floor(this.top), 0);
    const x1 = Math.min(Math.ceil(this.left + w / s), c.map.width), y1 = Math.min(Math.ceil(this.top + h / s), c.map.height);
    const at = (x: number, y: number): [number, number] => [(x - this.left) * s, (y - this.top) * s];
    const seen = (p: Cell) => p.x >= x0 - 1 && p.x <= x1 && p.y >= y0 - 1 && p.y <= y1;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) drawTerrain(g, terrainAt(this.game.terrain, x, y), ...at(x, y), s);
    this.roads(x0 - 1, y0 - 1, x1 + 1, y1 + 1, at);
    if (s >= 16) {
      g.strokeStyle = "rgba(0, 0, 0, 0.13)"; g.lineWidth = 1; g.beginPath();
      for (let x = x0; x <= x1; x++) { const [px] = at(x, 0); g.moveTo(px, at(0, y0)[1]); g.lineTo(px, at(0, y1)[1]); }
      for (let y = y0; y <= y1; y++) { const [, py] = at(0, y); g.moveTo(at(x0, 0)[0], py); g.lineTo(at(x1, 0)[0], py); }
      g.stroke();
    }
    for (const city of this.game.cities) if (seen(city)) drawCity(g, city.owner, ...at(city.x, city.y), s);
    for (const d of this.game.divisions) if (d.x !== undefined && seen(d as Cell)) this.counter(d, ...at(d.x!, d.y!));
    for (const { x, y } of this.game.mines) if (seen({ x, y })) {
      const [px, py] = at(x + 0.84, y + 0.16);
      g.beginPath(); g.arc(px, py, Math.max(s * 0.08, 2), 0, 7); g.fillStyle = "#1c1c1c"; g.fill();
    }
    this.loading(at);
    if (this.hours) this.reach(this.hours, x0, y0, x1, y1, at);
    if (this.coordinates && s >= 30) {
      g.fillStyle = "#1c1c1c"; g.font = "9px system-ui, sans-serif"; g.textAlign = "left"; g.textBaseline = "top";
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const [px, py] = at(x, y); g.fillText(`${x * c.map.scale}-${y * c.map.scale}`, px + 2, py + 1); }
    }
    if (this.names && s >= 12) for (const city of this.game.cities) if (seen(city)) this.caption(city.name, city, ...at(city.x, city.y));
    if (this.selected) {
      const [px, py] = at(this.selected.x, this.selected.y);
      g.lineWidth = 4; g.strokeStyle = "#ffffff"; g.strokeRect(px, py, s, s);
      g.lineWidth = 2; g.strokeStyle = "#d1261b"; g.strokeRect(px, py, s, s);
    }
    canvas.dataset.view = JSON.stringify({ left: this.left, top: this.top, size: s });
  }

  /** What the chosen division reaches within a day keeps its colour, the rest is dimmed. */
  private reach(hours: Map<string, number>, x0: number, y0: number, x1: number, y1: number, at: (x: number, y: number) => [number, number]): void {
    const { g, size: s } = this;
    g.textAlign = "right"; g.textBaseline = "bottom"; g.font = "10px system-ui, sans-serif";
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const h = hours.get(`${x},${y}`), [px, py] = at(x, y);
      if (h === undefined || h > 24) { g.fillStyle = "rgba(20, 22, 26, 0.45)"; g.fillRect(px, py, s, s); }
      else if (h && s >= 26) { g.fillStyle = "#101010"; g.fillText(String(Math.ceil(h)), px + s - 2, py + s - 1); }
    }
  }

  /** Lines of supply: from a regiment to the city or regiment it loads from. */
  private loading(at: (x: number, y: number) => [number, number]): void {
    const { g, size: s } = this;
    g.save(); g.setLineDash([Math.max(s * 0.12, 3), Math.max(s * 0.12, 3)]); g.lineWidth = Math.max(s * 0.07, 2); g.strokeStyle = "#8a3fa0";
    for (const d of this.game.divisions) {
      if (d.x === undefined || !d.order?.kind.startsWith("load") || d.order.x === undefined) continue;
      g.beginPath(); g.moveTo(...at(d.x + 0.5, d.y! + 0.5)); g.lineTo(...at(d.order.x + 0.5, d.order.y! + 0.5)); g.stroke();
    }
    g.restore();
  }

  private roads(x0: number, y0: number, x1: number, y1: number, at: (x: number, y: number) => [number, number]): void {
    const { g, c, size: s } = this, road = (x: number, y: number) => x >= 0 && y >= 0 && x < c.map.width && y < c.map.height && carriesRoad(terrainAt(this.game.terrain, x, y));
    g.beginPath();
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (!road(x, y)) continue;
      const [px, py] = at(x + 0.5, y + 0.5);
      for (const [a, b] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
        if (!road(x + a, y + b) || a && b && (road(x + a, y) || road(x, y + b))) continue;      // a diagonal only where there is no way around
        g.moveTo(px, py); g.lineTo(px + a * s, py + b * s);
      }
    }
    g.lineCap = "round";
    g.strokeStyle = "#7a5a3a"; g.lineWidth = Math.max(s * 0.14, 1.5); g.stroke();
    if (s >= 16) { g.strokeStyle = "#f3e3bd"; g.lineWidth = s * 0.07; g.stroke(); }
  }

  private counter(d: DivisionState, px: number, py: number): void {
    const { g, size: s } = this, x = px + COUNTER.left * s, y = py + COUNTER.top * s, w = COUNTER.width * s, h = COUNTER.height * s, { fill, ink } = SIDES[d.side];
    g.fillStyle = fill; g.fillRect(x, y, w, h);
    const least = Math.min(d.supplied.ammunition, d.supplied.fuel, d.supplied.food), known = d.stock.food || d.stock.fuel || d.stock.ammunition || d.inTouch;
    if (known && least < 50) { g.fillStyle = least < 20 ? "#d1261b" : "#e79a1c"; g.fillRect(x, y + h, Math.max(w * least / 50, w * 0.2), Math.max(s * 0.07, 2)); }
    if (s < 14) return;
    g.strokeStyle = d.headquarters ? "#f5c542" : "rgba(255, 255, 255, 0.75)"; g.lineWidth = d.headquarters ? 2 : 1; g.strokeRect(x, y, w, h);
    g.strokeStyle = g.fillStyle = ink; g.lineWidth = Math.max(s / 40, 1);
    const text = s >= 34, part = text ? 0.4 : 0.64;
    drawArm(g, mainArm(d), x + w * 0.24, y + h * (text ? 0.09 : 0.18), w * 0.52, h * part);
    if (!text) return;
    g.textAlign = "center"; g.textBaseline = "middle"; g.font = `600 ${Math.round(s * 0.17)}px system-ui, sans-serif`;
    g.fillText(`${d.army}-${d.number}`, x + w / 2, y + h * 0.62);
    g.font = `${Math.round(s * 0.17)}px system-ui, sans-serif`;
    g.fillText(String(strength(d.battalions)), x + w / 2, y + h * 0.86);
  }

  private caption(name: string, cell: Cell, px: number, py: number): void {
    const { g, size: s } = this;
    g.font = `600 ${Math.min(Math.max(Math.round(s * 0.3), 11), 16)}px system-ui, sans-serif`; g.textAlign = "center";
    const half = g.measureText(name).width / 2 + 3, x = Math.min(Math.max(px + s / 2, half), Math.max(this.canvas.clientWidth - half, half));
    const reach = Math.ceil(half / s - 0.5), taken = (row: number) => this.game.divisions.some((d) => d.x !== undefined && d.y === row && Math.abs(d.x! - cell.x) <= reach);
    const above = cell.y > 0 && taken(cell.y + 1) && !taken(cell.y - 1);                         // do not cover the counters
    g.textBaseline = above ? "bottom" : "top";
    py += above ? s * 0.08 : s * 0.92;
    g.lineJoin = "round"; g.lineWidth = 4; g.strokeStyle = "rgba(255, 255, 255, 0.9)"; g.strokeText(name, x, py);
    g.fillStyle = "#17131a"; g.fillText(name, x, py);
  }

  private listen(): void {
    const { canvas } = this, down = new Map<number, { x: number; y: number }>();
    let moved = 0;
    const local = (e: MouseEvent): [number, number] => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), ...local(e)); }, { passive: false });
    canvas.addEventListener("pointerdown", (e) => { if (e.button) return; if (!down.size) moved = 0; down.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      const was = down.get(e.pointerId);
      if (!was) return;
      const other = [...down].find(([id]) => id !== e.pointerId)?.[1];
      moved += Math.abs(e.clientX - was.x) + Math.abs(e.clientY - was.y);
      if (other) {
        const far = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y), r = canvas.getBoundingClientRect();
        this.zoom(far({ x: e.clientX, y: e.clientY }) / Math.max(far(was), 1), other.x - r.left, other.y - r.top);
      } else if (moved > 4) this.look(this.left - (e.clientX - was.x) / this.size, this.top - (e.clientY - was.y) / this.size, this.size);
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    const up = (e: PointerEvent) => {
      if (!down.delete(e.pointerId) || moved > 4 || e.type !== "pointerup") return;
      const cell = this.cellAt(...local(e));
      if (cell) this.choose(cell);
    };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("keydown", (e) => {
      const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
      if (step) {
        const { width, height } = this.c.map, from = this.selected ?? { x: width >> 1, y: height >> 1 };
        this.choose({ x: Math.min(Math.max(from.x + step[0], 0), width - 1), y: Math.min(Math.max(from.y + step[1], 0), height - 1) });
      } else if (e.key === "+" || e.key === "=") this.zoom(1.25);
      else if (e.key === "-") this.zoom(0.8);
      else return;
      e.preventDefault();
    });
  }

  choose(cell: Cell): void { this.show(cell); this.select(cell); }
}
