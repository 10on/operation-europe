// The page. Only this folder touches the DOM; it shows the state of the engine.
import { loadCampaign, loadConstants, loadFields, loadGames, loadIndex, loadSteps, loadTables } from "../data/load.ts";
import type { Rules } from "../engine/play.ts";
import type { Campaign } from "../engine/types.ts";
import { Controls, type Setup } from "./controls.ts";
import { el } from "./dom.ts";
import { MapView, type Cell } from "./map.ts";
import { failure, menu } from "./menu.ts";
import { campaignInfo, cellInfo, divisionList, legend } from "./panel.ts";

const read = async (name: string) => {
  const answer = await fetch(`data/${name}`);
  if (!answer.ok) throw new Error(`answer ${answer.status}`);
  return answer.text();
};

let map: MapView | null = null, current: Controls | null = null, turn = 0;

function show(state: string, node: HTMLElement): void {
  document.body.replaceChildren(node);
  document.body.dataset.state = state;
}

function campaignPage(c: Campaign, rules: Rules, setup: Setup): void {
  const { tables } = rules, info = el("div", { "aria-live": "polite", id: "info" }), list = el("div", {});
  let chosen: Cell | null = null, view: MapView | null = null;
  const redraw = () => {
    if (!view) return;
    view.game = controls.state;
    if (chosen) info.replaceChildren(cellInfo(c, controls.state, tables, chosen));
    const open = list.querySelector("details")?.open ?? false, fresh = divisionList(controls.state, (cell) => view!.choose(cell));
    fresh.toggleAttribute("open", open);
    list.replaceChildren(fresh);
    view.draw();
  };
  const controls = new Controls(c, rules, setup, redraw);
  const canvas = el("canvas", { id: "map", tabindex: 0, role: "application", "aria-label": `Map of the campaign ${c.title}. Arrow keys move the chosen cell, plus and minus change the scale.` });
  const button = (label: string, name: string, onclick: () => void) => el("button", { type: "button", "aria-label": name, title: name, onclick }, label);
  const toggle = (key: "names" | "coordinates", label: string) => {
    const box = el("input", { type: "checkbox", id: key, checked: key === "names", onchange: () => { map![key] = box.checked; map!.draw(); } });
    return el("label", {}, box, label);
  };
  show("campaign", el("main", { class: "campaign" },
    el("div", { class: "field" }, canvas, el("div", { class: "tools" }, button("+", "Zoom in", () => map!.zoom(1.5)), button("−", "Zoom out", () => map!.zoom(1 / 1.5)), button("⤢", "Whole map", () => map!.fit()))),
    el("aside", {}, el("p", {}, el("a", { href: "#" }, "All campaigns")), campaignInfo(c), controls.node, controls.orders, controls.staff.node, info,
      toggle("names", " City names"), toggle("coordinates", " Coordinates in the cells (zoom in)"), legend(tables), list)));
  view = map = new MapView(canvas, c, controls.state, (cell) => { if (!controls.pick(cell)) chosen = cell; redraw(); });
  controls.attach(view);
  current = controls;
  redraw();
}

function setupOf(hash: URLSearchParams): Omit<Setup, "games"> {
  const side = hash.get("side"), number = (key: string, normal: number, top: number) => { const n = Number(hash.get(key) ?? normal); return Number.isInteger(n) && n >= 0 && n <= top ? n : normal; };
  return { side: side === "Axis" || side === "Allies" ? side : null, difficulty: number("difficulty", 2, 4), seed: number("seed", 1, 0xffff) };
}

async function open(): Promise<void> {
  const mine = ++turn, hash = new URLSearchParams(location.hash.slice(1)), wanted = hash.get("campaign");
  map?.close(); map = null;
  current?.close(); current = null;
  document.body.dataset.state = "loading";
  try {
    const entries = await loadIndex(read);
    if (wanted === null) { if (mine === turn) show("menu", menu(entries)); return; }
    const entry = entries.find((e) => String(e.id) === wanted);
    if (!entry) throw new Error(`There is no campaign ${wanted}.`);
    const tables = await loadTables(read), constants = await loadConstants(read), c = await loadCampaign(read, entry, tables), fields = await loadFields(read, entry.id);
    const games = await loadGames(read, entry.id), name = hash.get("game"), game = games.find((g) => g.name === name);
    if (name !== null && !game) throw new Error(`There is no recorded game ${name}.`);
    const steps = game && await loadSteps(read, game.name);
    if (mine === turn) campaignPage(c, { tables, constants, fields }, { ...setupOf(hash), ...game && { side: game.side, seed: game.seed, difficulty: 2, steps }, games });                 // another campaign may have been chosen while this one was loading
  } catch (error) {
    if (mine === turn) show("failed", failure(error));
  }
}

addEventListener("hashchange", open);
open();
