import { byArm } from "../engine/divisions.ts";
import type { CityState, DivisionState, State, UnitState } from "../engine/play.ts";
import { terrainAt } from "../engine/game.ts";
import type { Campaign, Side, Tables } from "../engine/types.ts";
import { day, el } from "./dom.ts";
import type { Cell } from "./map.ts";
import { TERRAIN } from "./symbols.ts";

// On its screens the game calls an army "Division" and a division "Regiment"; the page uses the words of the game.
export const divisionName = (d: { side: Side; army: number; number: number }) => `${d.side}, Division ${d.army}, Regiment ${d.number}`;

const place = (p: { x?: number; y?: number }, scale: number) => `${p.x! * scale}-${p.y! * scale}`;

/** The order in words: "attack city Caen", "go to 12-34". */
export function orderText(d: DivisionState, game: State, scale: number): string {
  const o = d.order;
  if (!o) return "none";
  const other = o.target === undefined ? null : game.divisions.find((t) => t.id === o.target), city = game.cities.find((t) => t.x === o.x && t.y === o.y);
  const time = o.hours >= 1 && o.hours <= 99 ? `, ready in ${o.hours} h` : o.hours === 0 ? ", ready" : "";
  return `${o.kind} ${other ? divisionName(other) : city && o.kind !== "rest" ? city.name : place(o, scale)}${time}`;
}

function facts(...rows: [string, string | number][]): HTMLElement {
  return el("dl", {}, ...rows.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v))]));
}

function table(head: [string, string?][], rows: (string | number | undefined)[][]): HTMLElement {
  return el("div", { class: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...head.map(([h, title]) => el("th", { scope: "col", title }, h)))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((v) => el("td", {}, String(v ?? ""))))))));
}

function battalions(units: UnitState[], tables: Tables): HTMLElement {
  return table([["Battalion"], ["Arm"], ["Number"], ["Morale"], ["Exp", "Experience"], ["Fatigue"], ["AT"], ["AP"], ["Def"], ["Spd"], ["M.Rng"], ["G.Rng"]],
    units.map((u) => { const t = tables.units[u.type]; return [u.name, u.arm, u.number, u.morale, u.experience, u.fatigue, t.at, t.ap, t.defense, t.speed, t.moveRange, t.gunRange]; }));
}

function cityFacts(c: CityState, tables: Tables): HTMLElement[] {
  return [el("h2", {}, c.name),
    facts(["Held by", c.owner], ["Size", c.size], ["Fuel", c.stock.fuel], ["Ammunition", c.stock.ammunition], ["Food", c.stock.food], ["Endurance", c.endurance.join(" / ")]),
    ...(c.garrison.length ? [el("h3", {}, "Garrison"), table([["Battalion"], ["Arm"], ["Number"]], c.garrison.map((u) => [tables.units[u.type].name, u.arm, u.number]))] : [])];
}

function divisionFacts(d: DivisionState, tables: Tables, game: State, scale: number): HTMLElement[] {
  return [el("h2", {}, divisionName(d)),
    facts(["Headquarters", d.headquarters ? "yes" : !Object.values(d.supplied).some(Boolean) && d.seen ? "unknown" : "no"], ["Order", orderText(d, game, scale)], ["Fuel", d.stock.fuel], ["Ammunition", d.stock.ammunition], ["Food", d.stock.food], ["Supplied", !Object.values(d.supplied).some(Boolean) && d.seen ? "unknown" : `ammunition ${d.supplied.ammunition}%, fuel ${d.supplied.fuel}%, food ${d.supplied.food}%`], ...[...byArm(d.battalions)].map(([arm, n]) => [arm, n] as [string, number])),
    battalions(d.battalions, tables)];
}

export function cellInfo(c: Campaign, game: State, tables: Tables, cell: Cell): HTMLElement {
  const divisions = game.divisions.filter((d) => d.x === cell.x && d.y === cell.y);
  const city = game.cities.find((t) => t.x === cell.x && t.y === cell.y);
  return el("section", {},
    el("p", { class: "place" }, `${cell.x * c.map.scale}-${cell.y * c.map.scale} : ${tables.terrain[terrainAt(game.terrain, cell.x, cell.y)]}`),
    ...divisions.flatMap((d) => divisionFacts(d, tables, game, c.map.scale)), ...(city ? cityFacts(city, tables) : []));
}

export function campaignInfo(c: Campaign): HTMLElement {
  const { places, time } = c.victory, names = (l: number[], word: string) => l.map((i) => c.cities[i].name).join(word);
  const wins = (side: string) => side === "Allies" ? "The Allies win" : "The Axis wins";
  const lists = places.anyOf.map((l) => names(l, " and ")).join(", or ");
  return el("section", {}, el("h1", {}, c.title),
    el("p", {}, `${day(c.start)}, weather: ${c.weather.start.toLowerCase()}.`),
    el("p", {}, `${wins(places.winner)} by holding ${lists}${places.threeOf ? `, and three of ${names(places.threeOf, ", ")}` : ""}.`),
    el("p", {}, `${wins(time.winner)} if that has not happened by ${day(c.lastDay)}.`));
}

export function legend(tables: Tables): HTMLElement {
  return el("details", {}, el("summary", {}, "Legend"), el("ul", { class: "legend" },
    ...tables.terrain.map((name, i) => el("li", {}, el("span", { class: "swatch", style: `background:${TERRAIN[i].fill}` }, TERRAIN[i].sign), name))),
    el("p", {}, "A counter shows the arm with most battalions, Division-Regiment and the total number. A bar under a counter shows its scarcest supply: red below 20%, amber below 50%; a dotted line leads to the place where it loads. A yellow frame marks a headquarters, the corner of a city its owner."));
}

export function divisionList(game: State, choose: (cell: Cell) => void): HTMLElement {
  const here = game.divisions.filter((d) => d.status === "on the map"), later = game.divisions.filter((d) => d.status === "arrives later");
  return el("details", {}, el("summary", {}, `Regiments on the map: ${here.length}`),
    el("ul", { class: "divisions" }, ...here.map((d) => el("li", {}, el("button", { type: "button", onclick: () => choose({ x: d.x!, y: d.y! }) }, divisionName(d))))),
    later.length > 0 && el("h3", {}, "Arriving later"), later.length > 0 && el("ul", { class: "divisions" }, ...later.map((d) => el("li", {}, divisionName(d)))));
}
