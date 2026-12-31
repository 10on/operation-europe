// What the page shows for every campaign, read from its panel and its pixels: node tools/build.mjs && node tools/dump-page.mjs OUT_DIR (hub #124).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { COUNTER, SIDES, TERRAIN } from "../src/view/symbols.ts";
import { openBrowser } from "../tests/browser.mjs";

const out = process.argv[2], page = await openBrowser({ width: 1980, height: 1600 });
const frame = "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))";
try {
  for (let n = 1; n <= 6; n++) {
    if (await page.open(`#campaign=${n}`) !== "campaign") throw new Error(`campaign ${n} did not open`);
    writeFileSync(join(out, `page-${n}.png`), await page.screenshot());
    await page.run(`document.querySelector("#names").click()`); await page.run(frame);
    const shown = await page.run(`(async () => {
      const text = (e) => e?.textContent ?? "", canvas = document.querySelector("#map");
      const read = () => ({ place: text(document.querySelector("#info .place")), heads: [...document.querySelectorAll("#info h2")].map(text),
        facts: [...document.querySelectorAll("#info dl")].map((d) => Object.fromEntries([...d.querySelectorAll("dt")].map((t) => [text(t), text(t.nextSibling)]))),
        tables: [...document.querySelectorAll("#info table")].map((t) => [...t.tBodies[0].rows].map((r) => [...r.cells].map(text))) });
      const view = JSON.parse(canvas.dataset.view), px = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      const colour = (x, y) => { const i = 4 * (Math.floor((y - view.top) * view.size) * canvas.width + Math.floor((x - view.left) * view.size)); return "#" + [0, 1, 2].map((k) => px[i + k].toString(16).padStart(2, "0")).join(""); };
      const terrain = ${JSON.stringify(TERRAIN.map((t) => t.fill))}, sides = ${JSON.stringify(Object.entries(SIDES).map(([k, v]) => [k, v.fill]))};
      const rows = [], counters = [], cells = [];
      const box = canvas.getBoundingClientRect(), at = (x, y, type) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: box.left + (x + 0.5 - view.left) * view.size, clientY: box.top + (y + 0.5 - view.top) * view.size }));
      canvas.setPointerCapture = () => {};                    // made events have no real pointer
      for (let y = 0; y < 40; y++) { rows.push(""); for (let x = 0; x < 40; x++) {
        rows[y] += terrain.indexOf(colour(x + 0.07, y + 0.32)).toString(16);
        const side = sides.find(([, c]) => c === colour(x + ${COUNTER.left + 0.12}, y + ${COUNTER.top + COUNTER.height / 2}));
        if (side) counters.push([x, y, side[0]]);
        at(x, y, "pointerdown"); at(x, y, "pointerup");
        const info = read();
        if (info.heads.length) cells.push({ x, y, ...info });
      } }
      return { title: text(document.querySelector("h1")), about: [...document.querySelectorAll("aside section p")].map(text), later: [...document.querySelectorAll(".divisions:last-child li")].map(text), rows, counters, cells };
    })()`);
    writeFileSync(join(out, `page-${n}.json`), JSON.stringify(shown, null, 1));
    console.log(n, shown.title, shown.counters.length, "counters", shown.cells.length, "cells with something");
  }
} finally { await page.close(); }
