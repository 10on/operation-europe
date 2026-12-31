import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { COUNTER, SIDES, TERRAIN } from "../src/view/symbols.ts";
import { Play } from "../src/engine/play.ts";
import { readRules } from "../tools/simulate.mjs";
import { openBrowser } from "./browser.mjs";

const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8"));
const index = read("index.json"), campaigns = index.map((e) => read(e.file)), tables = read("tables.json");
let page;
before(async () => { page = await openBrowser(); });
after(() => page?.close());

const FRAME = "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))";
const view = async () => { await page.run(FRAME); return JSON.parse(await page.run(`document.querySelector("#map").dataset.view`)); };
const text = (selector) => page.run(`document.querySelector(${JSON.stringify(selector)}).innerText`);
/** Colours "#rrggbb" of points of the map given in cells. */
const colours = (points) => page.run(`(() => {
  const c = document.querySelector("#map"), v = JSON.parse(c.dataset.view), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  return ${JSON.stringify(points)}.map(([x, y]) => {
    const i = 4 * (Math.floor((y - v.top) * v.size) * c.width + Math.floor((x - v.left) * v.size));
    return "#" + [0, 1, 2].map((k) => d[i + k].toString(16).padStart(2, "0")).join("");
  });
})()`);

test("the menu lists every campaign and opens them", async () => {
  assert.equal(await page.open(), "menu");
  const links = await page.run(`[...document.querySelectorAll(".campaigns a")].map((a) => [a.getAttribute("href"), a.querySelector("strong").textContent])`);
  assert.deepEqual(links, index.map((e) => [`#campaign=${e.id}`, e.title]));
  await page.run(`document.querySelectorAll(".campaigns a")[3].click()`);
  await page.run(`new Promise((r) => { const t = setInterval(() => { if (document.body.dataset.state === "campaign") { clearInterval(t); r(); } }, 20); })`);
  assert.match(await text("aside"), /Normandy[^]*6 June 1944[^]*Caen and Bayeux and St\. Lo, and three of/);
});

for (const c of campaigns) test(`${c.title}: every cell and every counter on the screen equal the data`, async () => {
  await page.resize(1980, 1600);
  assert.equal(await page.open(`#campaign=${c.id}`), "campaign");
  await page.run(`document.querySelector("#names").click()`);
  const { size } = await view(), cells = c.map.rows.flatMap((row, y) => [...row].map((_, x) => [x, y]));
  assert.equal(size, 40);
  const corner = await colours(cells.map(([x, y]) => [x + 0.07, y + 0.32]));
  assert.deepEqual(corner, cells.map(([x, y]) => TERRAIN[parseInt(c.map.rows[y][x], 16)].fill));
  const inside = await colours(cells.map(([x, y]) => [x + COUNTER.left + 0.12, y + COUNTER.top + COUNTER.height / 2]));
  const found = cells.flatMap(([x, y], i) => Object.entries(SIDES).filter(([, s]) => s.fill === inside[i]).map(([side]) => `${x},${y} ${side}`));
  assert.deepEqual(found.sort(), c.divisions.filter((d) => !d.arrivesLater).map((d) => `${d.x},${d.y} ${d.side}`).sort());
  await page.resize(1200, 800);
});

test("a click shows the division, the city and the terrain of the cell", async () => {
  const c = campaigns[3], { left, top, size } = (await page.open("#campaign=4"), await view());
  const click = async (p) => { await page.click((p.x + 0.5 - left) * size, (p.y + 0.5 - top) * size); await page.run(FRAME); return text("#info"); };
  for (const d of [c.divisions[0], c.divisions.findLast((d) => !d.arrivesLater)]) {
    const shown = await click(d);
    assert.ok(shown.includes(`${d.side}, Division ${d.army}, Regiment ${d.number}`), shown);
    const rows = await page.run(`[...document.querySelector("#info table").tBodies[0].rows].map((r) => [...r.cells].map((c) => c.textContent))`);
    assert.deepEqual(rows, d.battalions.map((u) => { const t = tables.units[u.type]; return [u.name, u.arm, u.number, u.morale, u.experience, u.fatigue, t.at, t.ap, t.defense, t.speed, t.moveRange, t.gunRange].map(String); }));
  }
  const city = c.cities[0], shown = await click(city);
  assert.ok(shown.includes(city.name) && shown.includes(String(city.stock.food)) && shown.includes(`${city.x * c.map.scale}-${city.y * c.map.scale} : City`), shown);
});

test("wheel, drag and keys move the map and stay inside it", async () => {
  await page.open("#campaign=4");
  const start = await view();
  for (let i = 0; i < 4; i++) await page.mouse("mouseWheel", 400, 400, { deltaX: 0, deltaY: -240 });
  const near = await view(), under = (v) => [v.left + 400 / v.size, v.top + 400 / v.size];
  assert.ok(near.size > 2 * start.size);
  under(near).forEach((p, i) => assert.ok(Math.abs(p - under(start)[i]) < 0.01, "the point under the cursor stays"));
  await page.mouse("mousePressed", 400, 400); await page.mouse("mouseMoved", 300, 350); await page.mouse("mouseReleased", 300, 350);
  const moved = await view();
  assert.ok(Math.abs(moved.left - near.left - 100 / near.size) < 0.01 && Math.abs(moved.top - near.top - 50 / near.size) < 0.01);
  assert.equal(await page.run(`document.querySelector("#info").childElementCount`), 0, "a drag is not a click");
  await page.run(`document.querySelector("#map").focus()`);
  for (let i = 0; i < 45; i++) await page.key("ArrowRight");
  const end = await view();
  assert.ok(end.left + 820 / end.size <= 40.001 && end.left > moved.left);
  assert.match(await text("#info"), /^78-/);
  for (let i = 0; i < 9; i++) await page.key("-");
  assert.ok(Math.abs((await view()).size - start.size) < 0.01);
});

test("a scripted game: orders by clicks, time, saving, the end", async () => {
  const c = campaigns[0], idle = () => page.run(`new Promise((r) => { const t = setInterval(() => { if (!document.querySelector("#stop")) { clearInterval(t); r(); } }, 20); })`);
  const press = async (id) => { await page.run(`document.querySelector("#${id}").click()`); await idle(); };
  await page.open("#campaign=1&side=Axis&seed=3");
  const { left, top, size } = await view(), click = async (p) => { await page.click((p.x + 0.5 - left) * size, (p.y + 0.5 - top) * size); await page.run(FRAME); };
  if (await page.run(`!!document.querySelector("#end")`)) await press("end");
  const d = c.divisions[0], enemy = c.cities.find((t) => t.owner === "Allies");
  await click(d);
  await page.run(`document.querySelector("#kind").value = "attack city"`); await press("give");
  await click(d);
  assert.match(await text("#message"), /There is no city/);
  await page.run(`document.querySelector("#kind").value = "attack city"`); await press("give");
  await click(enemy);
  assert.equal(await text("#message"), "The order is given.");
  assert.ok((await text("#info")).includes(`attack city ${enemy.name}`));
  await press("save");
  const saved = await text("#clock");
  await press("wait");
  assert.match(await text("#clock"), /10 May 1940, 06:00/);
  await press("load");
  assert.equal(await text("#clock"), saved);
  assert.ok((await text("#info")).includes(`attack city ${enemy.name}`));
  await page.open("#campaign=1&seed=7");
  await press("end");
  assert.match(await text("#clock"), /The (Axis|Allies) win: /);
  assert.ok(await page.run(`document.querySelector("#day").disabled && document.querySelectorAll("#journal li").length > 10`));
});

for (const side of ["Axis", "Allies"]) test(`a player leads the ${side} to the end: a move, a refusal, waiting, weather, reinforcements, the result`, async () => {
  const idle = `new Promise((r) => { const t = setInterval(() => { if (!document.querySelector("#stop")) { clearInterval(t); r(); } }, 10); })`;
  const press = async (id) => { await page.run(`document.querySelector("#${id}").click()`); await page.run(idle); };
  const c = campaigns[3], free = (x, y) => !"0".includes(c.map.rows[y]?.[x] ?? "0") && !c.divisions.some((d) => !d.arrivesLater && d.x === x && d.y === y) && !c.cities.some((t) => t.x === x && t.y === y);
  await page.open(`#campaign=4&side=${side}&seed=4`);
  const click = async (p) => { const { left, top, size } = await view(); await page.click((p.x + 0.5 - left) * size, (p.y + 0.5 - top) * size); await page.run(FRAME); };
  if (await page.run(`!!document.querySelector("#end")`)) await press("end");
  let given = null;
  for (const d of c.divisions.filter((d) => d.side === side && !d.arrivesLater)) {
    const goal = [[2, 0], [-2, 0], [0, 2], [0, -2]].map(([x, y]) => ({ x: d.x + x, y: d.y + y })).find((p) => free(p.x, p.y));
    await click(d);
    if (!goal || !await page.run(`!!document.querySelector("#give")`)) continue;
    const order = async (at) => { await page.run(`document.querySelector("#kind").value = "go"`); await press("give"); await click(at); return text("#message"); };
    const y = c.map.rows.findIndex((r) => r.includes("0"));
    assert.equal(await order({ x: c.map.rows[y].indexOf("0"), y }), "Nobody can go there.");
    await click(d);
    assert.equal(await order(goal), "The order is given.");
    given = goal;
    break;
  }
  assert.ok(given, "no division can hear an order");
  const seen = await page.run(`(async () => {
    const news = new Set(), weather = new Set();
    for (let i = 0; i < 120 && !/ win: /.test(document.querySelector("#clock").innerText); i++) {
      if (document.querySelector("#never")) { document.querySelector("#never").click(); document.querySelector("#leave-it").click(); }
      else if (document.querySelector("#wait")) { document.querySelector("#hours").value = 24; document.querySelector("#wait").click(); } else document.querySelector("#end").click();
      await ${idle};
      weather.add(document.querySelector("#clock").innerText.match(/:00, (\\w+)/)[1]);
      for (const l of document.querySelectorAll("#journal li")) news.add(l.textContent);
    }
    return JSON.stringify({ clock: document.querySelector("#clock").innerText, message: document.querySelector("#message").innerText, weather: [...weather], news: [...news] });
  })()`).then(JSON.parse);
  assert.match(seen.clock, / The (Axis|Allies) win: /, seen.message);
  assert.ok(seen.weather.length > 1);
  assert.ok(seen.news.some((n) => n.includes("Battle: " + (side === "Axis" ? "Allies" : "Axis"))), "the computer has attacked nobody");
  if (c.divisions.some((d) => d.side === side && d.arrivesLater)) assert.ok(seen.news.some((n) => /arriv/i.test(n)), seen.news.slice(0, 5).join(" / "));
});

test("a player leads a battle: places, orders, saving, loading, the way back", async () => {
  const idle = `new Promise((r) => { const t = setInterval(() => { if (!document.querySelector("#stop, #halt")) { clearInterval(t); r(); } }, 10); })`;
  const press = async (id) => { await page.run(`document.querySelector("#${id}").click()`); await page.run(idle); };
  const has = (id) => page.run(`!!document.querySelector("#${id}")`), all = (selector) => page.run(`JSON.stringify([...document.querySelectorAll("${selector}")].map((n) => n.innerText))`).then(JSON.parse);
  await page.open("#campaign=1&side=Allies&seed=3");
  await page.run("localStorage.clear()");
  for (let i = 0; i < 200 && !await has("lead"); i++) await press(await has("next") ? "next" : "end");
  assert.match(await text(".offer"), /Battle: /);
  await press("lead");
  assert.equal(await page.run(`document.querySelector("main").hidden`), true);
  const field = async () => { await page.run(FRAME); return JSON.parse(await page.run(`document.querySelector("#field").dataset.view`)); };
  const click = async (x, y) => { const { left, top, size } = await field(); await page.click(left + (x + 0.5) * size, top + (y + 0.5) * size); await page.run(FRAME); };
  const waiting = (await all(".battalions button")).filter((t) => /no place yet/.test(t)).length;
  assert.ok(waiting > 0);
  await page.run(`document.querySelector(".battalions button").click()`);
  for (let i = 0; i < 196 && (await all(".battalions button")).filter((t) => /no place yet/.test(t)).length === waiting; i++) await click(i % 14, Math.floor(i / 14));
  assert.equal((await all(".battalions button")).filter((t) => /no place yet/.test(t)).length, waiting - 1);
  await press("begin");
  assert.ok(!(await all(".battalions button")).some((t) => /no place yet/.test(t)));
  await page.run(`[...document.querySelectorAll(".battalions button")].find((b) => { b.click(); return document.querySelector("#do-defend"); })`);
  await press("do-defend");
  assert.equal(await text("#battle-message"), "The order is given.");
  assert.match(await text("#battalion"), /Order: defend/);
  if (await has("do-attack")) { await press("do-attack"); await click(0, 0); assert.match(await text("#battle-message"), /No enemy is seen there|not an enemy/); }
  await press("ticks");
  await press("save-battle");
  assert.equal(await text("#battle-message"), "Saved.");
  const saved = await all(".battalions button");
  await page.open("#campaign=2"); await page.open("#campaign=1&side=Allies&seed=8");
  await press("load");
  assert.deepEqual(await all(".battalions button"), saved);
  await press("round"); await press("finish");
  assert.match(await text("#battle-message"), /^The battle ends, (nobody wins|the (Axis|Allies) win)\.$/);
  const log = await all("#battle-log li");
  assert.ok(log.some((l) => /fires at .*: \d+ lost/.test(l)) && log[0].includes("The battle ends"), log.slice(0, 5).join(" / "));
  await press("leave-battle");
  assert.equal(await has("battle"), false);
  assert.equal(await page.run(`document.querySelector("main").hidden`), false);
  assert.ok((await page.run(`document.querySelector("#journal").textContent`)).includes("Battle: "));
});

test("the headquarters: supplies, requests, reorganization, a flight, refusals", async () => {
  const idle = `new Promise((r) => { const t = setInterval(() => { if (!document.querySelector("#stop")) { clearInterval(t); r(); } }, 10); })`;
  const press = async (id) => { await page.run(`document.querySelector("#${id}").click()`); await page.run(idle); };
  const set = (id, value) => page.run(`(() => { const n = document.querySelector("#${id}"); n.value = ${JSON.stringify(value)}; n.dispatchEvent(new Event("input")); n.dispatchEvent(new Event("change")); return n.value; })()`);
  const menu = async (id) => { if (!await page.run(`document.querySelector("#menu-${id}").open`)) { await page.run(`document.querySelector("#menu-${id} summary").click()`); await page.run(FRAME); } };
  await page.open("#campaign=1&side=Allies&seed=1");
  if (await page.run(`!!document.querySelector("#end")`)) await press("end");
  await menu("supply");
  assert.ok(await page.run(`document.querySelectorAll("#supplied tbody tr").length`) > 5);
  assert.equal(await set("reserve-fuel", "70000"), "70000");
  await press("set-reserve");
  assert.equal(await text("#message"), "The number is out of range.");
  await set("reserve-fuel", "1200"); await press("set-reserve");
  assert.equal(await text("#message"), "The city keeps it.");
  assert.equal(await page.run(`document.querySelector("#reserve-fuel").value`), "1200");
  // everybody has to be placed; then twenty men go from the garrison to the regiment
  await menu("reorganize");
  const numbers = () => page.run(`JSON.stringify([...document.querySelectorAll("#menu-reorganize [id^=deal-0-], #menu-reorganize [id^=deal-1-]")].map((n) => Number(n.value)))`).then(JSON.parse), before = await numbers();
  await set("deal-0-0", String(before[0] + 20));
  assert.match(await text("#left"), /Still to place: .* -20/);
  await press("reorganize");
  assert.equal(await text("#message"), "Everybody has to be placed.");
  await set("deal-0-0", String(before[0] + 20));
  const garrison = before.length / 2;
  await set("deal-1-0", String(before[garrison] - 20));
  assert.equal(await text("#left"), "Everybody is placed.");
  await press("reorganize");
  assert.equal(await text("#message"), "The regiment is reorganized.");
  assert.equal(await page.run(`!!document.querySelector("#menu-reorganize")`), false, "it takes an hour");
  await press("end");
  await menu("reorganize");
  const after = await numbers();
  assert.equal(after[0], before[0] + 20);
  assert.equal(after[garrison], before[garrison] - 20);
  await menu("supply"); await press("ask-supplies");
  assert.equal(await text("#message"), "The request is sent.");
  assert.match(await text(".planned"), /supplies: /);
  await press("end");
  // the staff promises, the player confirms, then takes it back
  const at = campaigns[0].cities.find((c) => c.owner === "Allies"), { left, top, size } = await view();
  await page.click((at.x + 0.5 - left) * size, (at.y + 0.5 - top) * size); await page.run(FRAME);
  await menu("air"); await set("cargo-food", "3000"); await set("flight-hours", "24"); await press("airlift");
  assert.match(await text("#menu-air"), /The staff promises: in 24 h, 1 planes/);
  await press("confirm");
  assert.equal(await text("#message"), "It is ordered.");
  assert.ok((await text(".planned")).includes(`airlift: ${at.name}`), await text(".planned"));
  if (!await page.run(`!!document.querySelector("#withdraw-airlift")`)) await press("end");
  await press("withdraw-airlift");
  assert.equal(await text("#message"), "Withdrawn.");
});

test("supplies are shared out by hand when a regiment loads", async () => {
  const idle = `new Promise((r) => { const t = setInterval(() => { if (!document.querySelector("#stop")) { clearInterval(t); r(); } }, 10); })`;
  const press = async (id) => { await page.run(`document.querySelector("#${id}").click()`); await page.run(idle); };
  const p = Play.start(campaigns[0], { ...readRules(), fields: read("fields-1.json") }, { human: ["Allies"], seed: 1, watched: true, mapBattles: true });
  while (!p.asks) p.step();
  const pair = p.desk.reorganize.find((o) => o.cities.length), city = p.state().cities[pair.cities[0]], d = p.state().divisions.find((t) => t.id === pair.division);
  await page.open("#campaign=1&side=Allies&seed=1");
  if (await page.run(`!!document.querySelector("#end")`)) await press("end");
  const click = async ({ x, y }) => { const { left, top, size } = await view(); await page.click((x + 0.5 - left) * size, (y + 0.5 - top) * size); await page.run(FRAME); };
  await click(d);
  await page.run(`document.querySelector("#kind").value = "load in city"`); await press("give"); await click(city);
  assert.equal(await text("#message"), "The order is given.");
  await page.run(`document.querySelector("#hours").value = 24`); await press("wait");
  assert.match(await text(".offer h3"), new RegExp(`Regiment .* loads: ${city.name}`));
  assert.equal(await page.run(`!!document.querySelector("#next, #hour")`), false, "the time stands still");
  assert.equal(p.order({ division: d.id, kind: "load in city", x: city.x, y: city.y }), null);
  p.wait(24); p.advance();
  assert.equal(await page.run(`document.querySelector("#load-food").max`), String(p.exchange.most.food));
  await press("load-most");
  p.trade(p.exchange.most);
  while (!p.asks) { if (p.offers.length) break; p.advance(); }
  assert.equal(await page.run(`!!document.querySelector("#exchange")`), false);
  await press("save");
  const saved = JSON.parse(await page.run(`localStorage.getItem("operation-europe-1")`)).game;
  assert.equal(saved.memory, p.save().memory, "the page plays as the engine does");
});

test("missing and broken data are named", async () => {
  const broken = structuredClone(campaigns[0]);
  broken.cities[2].x = "seven";
  const lost = structuredClone(campaigns[0]);
  lost.divisions[0].x = 99;
  for (const [path, answer, message] of [
    ["/data/index.json", null, /data\/index\.json[^]*did not load \(answer 404\)/], ["/data/campaign-1.json", null, /data\/campaign-1\.json[^]*did not load/],
    ["/data/campaign-1.json", "{ no", /not JSON/], ["/data/campaign-1.json", JSON.stringify(broken), /\/cities\/2\/x: must be integer, is string/],
    ["/data/campaign-1.json", JSON.stringify(lost), /\/divisions\/0: 99,\d+ is outside the map/], ["/data/tables.json", "{}", /data\/tables\.json[^]*units is missing/],
    ["/data/rules.json", null, /data\/rules\.json[^]*did not load/],
  ]) {
    page.replace[path] = answer;
    assert.equal(await page.open("#campaign=1"), "failed", path);
    assert.match(await text("main"), message);
    delete page.replace[path];
  }
  assert.equal(await page.open("#campaign=9"), "failed");
  assert.match(await text("main"), /There is no campaign 9/);
  assert.equal(await page.open("#campaign=1"), "campaign");
});

test("no errors on the page", () => assert.deepEqual(page.errors, []));
