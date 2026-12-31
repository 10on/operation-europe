// Everything drawn here is made by the code: colours, lines and signs, no pictures of the original game.
import type { Side } from "../engine/types.ts";

export const SIDES: Record<Side, { fill: string; ink: string }> = {
  Axis: { fill: "#4a4f57", ink: "#ffffff" },
  Allies: { fill: "#2f6b3c", ink: "#ffffff" },
};

// by the number of the terrain type
export const TERRAIN = [
  { fill: "#55595f", sign: "" }, { fill: "#cbbfd0", sign: "" }, { fill: "#dfe0b4", sign: "" }, { fill: "#d3d99b", sign: "" },
  { fill: "#ecd79a", sign: "∴" }, { fill: "#8dbbdd", sign: "~" }, { fill: "#93bfae", sign: "≈" }, { fill: "#cfc6b0", sign: "·" },
  { fill: "#86ac6c", sign: "♣" }, { fill: "#c3a171", sign: "▲" }, { fill: "#a9c9dd", sign: "" },
];
const CITY = 1, ROAD = 2, BRIDGE = 10;
export const carriesRoad = (terrain: number) => terrain === CITY || terrain === ROAD || terrain === BRIDGE;

export function drawTerrain(g: CanvasRenderingContext2D, terrain: number, x: number, y: number, s: number): void {
  g.fillStyle = TERRAIN[terrain].fill;
  g.fillRect(x, y, s + 0.5, s + 0.5);
  if (s >= 16 && TERRAIN[terrain].sign) {
    g.fillStyle = "rgba(30, 40, 30, 0.45)";
    g.font = `${Math.round(s * 0.45)}px system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(TERRAIN[terrain].sign, x + s / 2, y + s / 2);
  }
}

export function drawCity(g: CanvasRenderingContext2D, owner: Side, x: number, y: number, s: number): void {
  g.fillStyle = "#3b3340";
  for (const [a, b, w, h] of [[0.2, 0.42, 0.18, 0.34], [0.42, 0.24, 0.18, 0.52], [0.64, 0.36, 0.16, 0.4]]) g.fillRect(x + a * s, y + b * s, w * s, h * s);
  g.fillStyle = SIDES[owner].fill;                              // the corner of the owner stays visible above a counter
  g.beginPath(); g.moveTo(x + 0.62 * s, y); g.lineTo(x + s, y); g.lineTo(x + s, y + 0.38 * s); g.fill();
}

/** The box of a counter inside its cell, in parts of the cell. */
export const COUNTER = { left: 0.12, top: 0.17, width: 0.76, height: 0.7 };

export function drawArm(g: CanvasRenderingContext2D, arm: string, x: number, y: number, w: number, h: number): void {
  const cx = x + w / 2, cy = y + h / 2;
  const line = (...p: number[]) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  const oval = () => { g.beginPath(); g.ellipse(cx, cy, w * 0.34, h * 0.28, 0, 0, 7); g.stroke(); };
  g.strokeRect(x, y, w, h);
  if (arm === "Infnty" || arm === "Mech" || arm === "Armor") { line(x, y, x + w, y + h); line(x, y + h, x + w, y); }
  if (arm === "Tanks" || arm === "Armor") oval();
  if (arm === "Mech") line(cx, y, cx, y + h);
  if (arm === "Arty") { g.beginPath(); g.arc(cx, cy, h * 0.22, 0, 7); g.fill(); }
  if (arm === "Enginr") line(cx - w * 0.28, cy + h * 0.24, cx - w * 0.28, cy - h * 0.2, cx + w * 0.28, cy - h * 0.2, cx + w * 0.28, cy + h * 0.24, cx + w * 0.28, cy - h * 0.2, cx, cy - h * 0.2, cx, cy + h * 0.24);
  if (arm === "Supply") line(x, y + h * 0.72, x + w, y + h * 0.72);
  if (arm === "Repair") { line(cx - w * 0.22, cy, cx + w * 0.22, cy); line(cx - w * 0.3, cy - h * 0.2, cx - w * 0.22, cy, cx - w * 0.3, cy + h * 0.2); line(cx + w * 0.3, cy - h * 0.2, cx + w * 0.22, cy, cx + w * 0.3, cy + h * 0.2); }
}
