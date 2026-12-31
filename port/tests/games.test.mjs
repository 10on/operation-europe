// Every recorded game is watched to its end in a headless browser; the page must come to the result of the index. Needs `node tools/build.mjs` first.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { collection } from "../tools/strategies.mjs";
import { openBrowser } from "./browser.mjs";

const list = collection().filter((e) => e.class === "outstanding");
let pages;
before(async () => { pages = await Promise.all([openBrowser(), openBrowser()]); });
after(() => Promise.all(pages.map((p) => p.close())));

const idle = `new Promise((r) => { const t = setInterval(() => { if (!document.querySelector("#stop")) { clearInterval(t); r(); } }, 50); })`;
async function watch(page, e) {
  assert.equal(await page.open(`#campaign=${e.campaign}&side=${e.side}&seed=${e.seed}&game=${e.name}`), "campaign");
  await page.run(`document.querySelector("#end").click()`);
  await page.run(idle);
  const [year, month, day] = e.result.date.split("-").map(Number), clock = await page.run(`document.querySelector("#clock").innerText`);
  assert.ok(clock.startsWith(`${day} ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][month - 1]} ${year},`), `${e.name}: ${clock}`);
  assert.ok(clock.endsWith(`The ${e.result.winner} win: ${e.result.reason}.`), `${e.name}: ${clock}`);
  assert.equal(await page.run(`!!document.querySelector("#next")`), false);
}

test("every recorded game ends on the page as in the index", async () => {
  assert.ok(list.length);
  const queue = [...list];
  await Promise.all(pages.map(async (page) => { for (let e; (e = queue.shift());) await watch(page, e); }));
});

test("a watched game can be taken over by the player", async () => {
  const [page] = pages, e = list[0];
  await page.open(`#campaign=${e.campaign}&side=${e.side}&seed=${e.seed}&game=${e.name}`);
  await page.run(`document.querySelector("#hour").click()`);
  await page.run(idle);
  await page.run(`document.querySelector("#take-over").click(); document.querySelector("#end")?.click()`);
  await page.run(idle);
  assert.ok(await page.run(`!!document.querySelector("#next") || !!document.querySelector("#lead") || / win: /.test(document.querySelector("#clock").innerText)`));
});

test("no errors on the pages", () => { for (const p of pages) assert.deepEqual(p.errors, []); });
