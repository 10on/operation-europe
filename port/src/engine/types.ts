// The data of a campaign, format 1. The same shape is checked by data/campaign.schema.json.
export type Side = "Axis" | "Allies";
export type Stock = { fuel: number; ammunition: number; food: number };
export type Unit = { type: number; name: string; arm: string; number: number; morale?: number; experience?: number; fatigue?: number };
export type City = { name: string; x: number; y: number; owner: Side; size: number; stock: Stock; endurance: [number, number]; garrison: Unit[] };
export type Division = {
  side: Side; army: number; number: number; headquarters: boolean; arrivesLater: boolean; stock: Stock; battalions: Unit[];
  x?: number; y?: number;                                   // absent while the division waits for its day
};
export type Effect = { kind: "requests" | "morale" | "reinforcements" | "aircraft"; side: Side; allow?: boolean; what?: string[]; sign?: 1 | -1 };
export type Allows = { supplies: number; battalion: number; regiment: number };
export type SideData = {
  store: Stock; dailyIncomeDiv10: Stock; air: { combat: number; transport: number; percent: number }; paratroops: number;
  edges: string[]; headquartersAllows: Allows; headquartersGenerosity: { supplies: number; units: number };
};
export type Officer = {
  side: Side; name: string; leader: number; charm: number; bravery: number; health: number; inf: number; arty: number; tanks: number; raw: Record<string, number>;
};
export type Campaign = {
  format: 1; id: number; title: string; start: string; lastDay: string;
  map: { width: number; height: number; scale: number; firstMoveCost: number[][]; rows: string[]; mines: Record<Side, [number, number][]> };
  nations: Record<Side, string[]>; attacker: Side; availability: number[];      // availability: percent by unit type
  sides: Record<Side, SideData>;
  weather: { start: string; nextPercent: Record<string, Record<string, number[]>> };
  cities: City[]; divisions: Division[]; officers: Officer[];
  events: { date: string; effects: Effect[] }[];
  victory: { places: { winner: Side; anyOf: number[][]; threeOf?: number[] }; time: { winner: Side } };
};

// data/tables.json, the same for every campaign. A unit type is its place in the list; terrain rows of the costs go in the order of `terrain`.
export type UnitType = { name: string; arm: string; nations: string[]; at: number; ap: number; defense: number; speed: number; moveRange: number; gunRange: number };
export type Tables = { format: 1; terrain: string[]; units: UnitType[]; moveClass: Record<string, number>; moveCost: Record<string, number[][]> };

// data/fields-N.json: the tactical field of each cell of the map (from 0) and the class 0..a of each cell of a field, a hexadecimal digit (tables "ground").
export type Fields = { format: 1; campaign: number; map: number[][]; fields: string[][] };
