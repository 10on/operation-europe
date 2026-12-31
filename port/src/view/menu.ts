import type { Entry } from "../data/load.ts";
import { DataError } from "../data/load.ts";
import { day, el } from "./dom.ts";

export function menu(entries: Entry[]): HTMLElement {
  return el("main", { class: "menu" },
    el("h1", {}, "Operation Europe"),
    el("p", {}, "Choose a campaign."),
    el("ul", { class: "campaigns" }, ...entries.map((e) => el("li", {},
      el("a", { href: `#campaign=${e.id}` }, el("strong", {}, e.title), el("span", {}, `${day(e.start)} to ${day(e.lastDay)}`))))));
}

export function failure(error: unknown): HTMLElement {
  const known = error instanceof DataError, shown = known ? error.problems.slice(0, 10) : [String((error as Error)?.message ?? error)];
  return el("main", { class: "menu", role: "alert" },
    el("h1", {}, known ? "The game data cannot be used" : "The page failed"),
    known && el("p", {}, "File ", el("code", {}, `data/${error.file}`), ":"),
    el("ul", {}, ...shown.map((p) => el("li", {}, p))),
    known && error.problems.length > shown.length && el("p", {}, `And ${error.problems.length - shown.length} more.`),
    el("p", {}, el("a", { href: "#" }, "All campaigns")));
}
