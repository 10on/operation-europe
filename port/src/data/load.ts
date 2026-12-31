// Reads the data files and refuses everything that does not fit the schema. `read` returns the text of a file of data/ or throws.
import type { Campaign, Fields, Tables } from "../engine/types.ts";
import type { Constant } from "../engine/start.ts";
import type { Step } from "../engine/plan.ts";
import { check } from "./schema.ts";

export type Read = (name: string) => Promise<string>;
export type Entry = { id: number; title: string; start: string; lastDay: string; file: string };

export class DataError extends Error {
  file: string;
  problems: string[];
  constructor(file: string, problems: string[]) {
    super(`${file}: ${problems[0]}`);
    this.file = file;
    this.problems = problems;
  }
}

const INDEX = {
  type: "array", minItems: 1,
  items: {
    type: "object", additionalProperties: false, required: ["id", "title", "start", "lastDay", "file"],
    properties: { id: { type: "integer" }, title: { type: "string", minLength: 1 }, start: { type: "string" }, lastDay: { type: "string" },
      file: { type: "string", pattern: "^[a-z0-9-]+\\.json$" } },
  },
};

async function json(read: Read, file: string): Promise<any> {
  let text: string;
  try { text = await read(file); } catch (error) { throw new DataError(file, [`the file did not load (${(error as Error).message})`]); }
  try { return JSON.parse(text); } catch (error) { throw new DataError(file, [`the file is not JSON (${(error as Error).message})`]); }
}

async function checked(read: Read, file: string, schema: any): Promise<any> {
  const value = await json(read, file), problems = check(schema, value);
  if (problems.length) throw new DataError(file, problems);
  return value;
}

export const loadIndex = (read: Read): Promise<Entry[]> => checked(read, "index.json", INDEX);

export async function loadTables(read: Read): Promise<Tables> {
  return checked(read, "tables.json", await json(read, "tables.schema.json"));
}

const RULES = {
  type: "object", additionalProperties: false, required: ["format", "tables"],
  properties: { format: { type: "integer" }, tables: { type: "array", minItems: 1, items: {
    type: "object", additionalProperties: false, required: ["name", "at", "bytes"],
    properties: { name: { type: "string" }, at: { type: "integer" }, bytes: { type: "array", minItems: 1, items: { type: "integer", minimum: 0, maximum: 255 } } },
  } } },
};

/** The constant tables of the rules, by their addresses in the data segment. */
export const loadConstants = async (read: Read): Promise<Constant[]> => (await checked(read, "rules.json", RULES)).tables;

const FIELDS = {
  type: "object", additionalProperties: false, required: ["format", "campaign", "map", "fields"],
  properties: {
    format: { const: 1 }, campaign: { type: "integer", minimum: 1, maximum: 6 },
    map: { type: "array", minItems: 40, maxItems: 40, items: { type: "array", minItems: 40, maxItems: 40, items: { type: "integer", minimum: 0 } } },
    fields: { type: "array", minItems: 1, items: { type: "array", minItems: 14, maxItems: 14, items: { type: "string", pattern: "^[0-9a]{14}$" } } },
  },
};

/** The fields of the battles of a campaign. */
export async function loadFields(read: Read, campaign: number): Promise<Fields> {
  const file = `fields-${campaign}.json`, f: Fields = await checked(read, file, FIELDS);
  const problems = f.campaign === campaign ? [] : [`/campaign: is ${f.campaign}, the file is of campaign ${campaign}`];
  f.map.forEach((row, y) => row.forEach((n, x) => { if (n >= f.fields.length) problems.push(`/map/${y}/${x}: there is no field ${n}`); }));
  if (problems.length) throw new DataError(file, problems);
  return f;
}

export async function loadCampaign(read: Read, entry: Entry, tables: Tables): Promise<Campaign> {
  const c: Campaign = await checked(read, entry.file, await json(read, "campaign.schema.json"));
  const problems = c.id === entry.id ? links(c, tables) : [`/id: is ${c.id}, the list of campaigns says ${entry.id}`];
  if (problems.length) throw new DataError(entry.file, problems);
  return c;
}

export type Game = { name: string; campaign: number; side: "Axis" | "Allies"; seed: number; won: boolean; hours: number };
const GAMES = { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "campaign", "side", "seed", "won", "hours"], properties: {
  name: { type: "string", pattern: "^[a-z0-9-]+$" }, campaign: { type: "integer" }, side: { enum: ["Axis", "Allies"] }, seed: { type: "integer" }, won: { type: "boolean" }, hours: { type: "integer" } } } };
const RECORD = { type: "object", required: ["campaign", "human", "seed", "steps"], properties: { campaign: { type: "integer" }, human: { type: "array" }, seed: { type: "integer" }, watched: { const: true },
  steps: { type: "array", items: { type: "object", additionalProperties: false, required: ["hour"], properties: { hour: { type: "integer" }, orders: { type: "array" }, wait: { type: "integer" } } } } } };

/** The recorded games of a campaign. */
export const loadGames = async (read: Read, campaign: number): Promise<Game[]> => (await checked(read, "games/index.json", GAMES) as Game[]).filter((g) => g.campaign === campaign);
export const loadSteps = async (read: Read, name: string): Promise<Step[]> => (await checked(read, `games/${name}.json`, RECORD)).steps;

/** What the schema cannot say: sizes, places on the map and references between the parts. */
export function links(c: Campaign, tables: Tables): string[] {
  const errors: string[] = [], { width, height, rows } = c.map;
  if (rows.length !== height) errors.push(`/map/rows: ${rows.length} rows, height is ${height}`);
  rows.forEach((r, y) => { if (r.length !== width) errors.push(`/map/rows/${y}: ${r.length} cells, width is ${width}`); });
  const inside = (p: { x?: number; y?: number }, path: string) => {
    if (!(p.x! < width && p.y! < height)) errors.push(`${path}: ${p.x},${p.y} is outside the map`);
  };
  for (const [side, cells] of Object.entries(c.map.mines)) cells.forEach(([x, y], i) => inside({ x, y }, `/map/mines/${side}/${i}`));
  const units = (list: { type: number; arm: string }[], path: string) => list.forEach((u, i) => {
    if (tables.units[u.type]?.arm !== u.arm) errors.push(`${path}/${i}: type ${u.type} is not ${u.arm} in tables.json`);
  });
  c.cities.forEach((city, i) => { inside(city, `/cities/${i}`); units(city.garrison, `/cities/${i}/garrison`); });
  const taken = new Map<string, number>();
  c.divisions.forEach((d, i) => {
    units(d.battalions, `/divisions/${i}/battalions`);
    if (d.arrivesLater) return;
    inside(d, `/divisions/${i}`);
    const cell = `${d.x},${d.y}`;
    if (taken.has(cell)) errors.push(`/divisions/${i}: ${cell} is taken by division ${taken.get(cell)}`);
    taken.set(cell, i);
  });
  for (const i of [...c.victory.places.anyOf.flat(), ...(c.victory.places.threeOf ?? [])]) if (!c.cities[i]) errors.push(`/victory/places: there is no city ${i}`);
  if (!tables.moveCost[c.weather.start]) errors.push(`/weather/start: ${c.weather.start} is not in tables.json`);
  return errors;
}
