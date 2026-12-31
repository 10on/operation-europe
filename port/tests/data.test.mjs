import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { check } from "../src/data/schema.ts";
import { terrainAt } from "../src/engine/game.ts";
import { Play } from "../src/engine/play.ts";
import { DataError, links, loadCampaign, loadFields, loadIndex, loadTables } from "../src/data/load.ts";
import { convert, convertTables, readSource, readTables } from "../tools/convert.mjs";

const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8"));
const schema = read("campaign.schema.json"), index = read("index.json"), campaigns = index.map((e) => read(e.file)), tables = read("tables.json");

test("every campaign fits the schema and its own numbers", () => {
  assert.equal(campaigns.length, 6);
  for (const c of campaigns) {
    assert.deepEqual(check(schema, c), [], c.title);
    assert.deepEqual(links(c, tables), [], c.title);
    for (const d of c.divisions) assert.equal("x" in d && "y" in d, !d.arrivesLater, c.title);
  }
});

test("the checker reports broken data", () => {
  const c = structuredClone(campaigns[0]);
  c.cities[3].x = -1; c.divisions[0].side = "Nobody"; delete c.title; c.extra = 1;
  assert.deepEqual(check(schema, c).map((e) => e.split(" ")[0]).sort(), ["/:", "/:", "/cities/3/x:", "/divisions/0/side:"]);
  assert.throws(() => check({ oneOf: [] }, 1));
});

test("the data equal the export of the analysis", { skip: !existsSync(new URL("../../operation-europe-research/knowledge/scenarios/", import.meta.url)) }, () => {
  campaigns.forEach((c, i) => assert.deepEqual(convert(readSource(i + 1)), c));
  assert.deepEqual(convertTables(readTables()), tables);
});

test("the loader takes the real files and refuses broken ones", async () => {
  const files = (change = {}) => async (name) => { if (change[name] === null) throw new Error("no file"); return change[name] ?? readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8"); };
  const entries = await loadIndex(files()), t = await loadTables(files());
  for (const e of entries) assert.equal((await loadCampaign(files(), e, t)).title, e.title);
  const bad = structuredClone(campaigns[0]);
  bad.divisions[1].x = bad.divisions[0].x; bad.divisions[1].y = bad.divisions[0].y; bad.victory.places.anyOf[0][0] = 40; bad.map.rows.pop();
  const problems = await loadCampaign(files({ "campaign-1.json": JSON.stringify(bad) }), entries[0], t).catch((e) => e.problems);
  assert.deepEqual(problems.map((p) => p.split(":")[0]), ["/map/rows", "/divisions/1", "/victory/places"]);
  await assert.rejects(loadCampaign(files({ "campaign-1.json": null }), entries[0], t), DataError);
  await assert.rejects(loadCampaign(files(), { ...entries[0], file: "campaign-2.json" }, t), /the list of campaigns says 1/);
});

test("the fields of the battles: six files, numbers in range, 1 to 10 bunkers under every city", async () => {
  const files = async (name) => readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8");
  assert.equal(tables.ground[10], "Bunker");
  for (const c of campaigns) {
    const f = await loadFields(files, c.id);
    for (const city of c.cities) {
      const bunkers = f.fields[f.map[city.y][city.x]].join("").split("a").length - 1;
      assert.ok(bunkers >= 1 && bunkers <= 10, `${c.title}: ${city.x},${city.y} has ${bunkers} bunkers`);
    }
  }
  const bad = JSON.parse(await files("fields-1.json"));
  bad.map[0][0] = bad.fields.length;
  await assert.rejects(loadFields(async () => JSON.stringify(bad), 1), /there is no field/);
  await assert.rejects(loadFields(files, 7), DataError);
});

test("a new game does not touch the campaign", () => {
  const c = campaigns[3], before = JSON.stringify(c), g = Play.start(c, { tables, constants: [] });
  g.memory.fill(0, 0x7fc, 0x20b6);
  assert.equal(JSON.stringify(c), before);
  assert.equal(tables.terrain[terrainAt(c.map.rows, c.cities[0].x, c.cities[0].y)], "City");
});

test("the rules know nothing about the page", () => {
  const dir = new URL("../src/engine/", import.meta.url);
  for (const name of readdirSync(dir, { recursive: true }).filter((n) => n.endsWith(".ts"))) {
    const code = readFileSync(new URL(name.replaceAll("\\", "/"), dir), "utf8").replace(/\/\/.*|\/\*[^]*?\*\//g, "");
    assert.doesNotMatch(code, /\b(document|window|fetch|setTimeout|Date|Math\.random)\b/, name);
    for (const [, from] of code.matchAll(/from\s*"([^"]+)"/g)) assert.match(from, /^\.\/(rules\/)?[\w-]+\.ts$/, name);
  }
});
