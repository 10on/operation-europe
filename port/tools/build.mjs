// src/**/*.ts -> dist/**/*.js (types removed by Node itself), plus the page and the data. No packages.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

process.removeAllListeners("warning");
const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
let count = 0;
for (const name of readdirSync(join(root, "src"), { recursive: true })) {
  if (!name.endsWith(".ts")) continue;
  const js = stripTypeScriptTypes(readFileSync(join(root, "src", name), "utf8")).replace(/(\bfrom\s*"\.{1,2}\/[^"]+)\.ts"/g, '$1.js"');
  const out = join(dist, name.replace(/\.ts$/, ".js"));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, js);
  count++;
}
for (const name of ["index.html", "style.css"]) cpSync(join(root, name), join(dist, name));
cpSync(join(root, "data"), join(dist, "data"), { recursive: true });
// the recorded games of all sides, to be watched on the page
const games = new URL("../../operation-europe-research/strategies/", import.meta.url), index = new URL("index.json", games);
const shown = existsSync(index) ? JSON.parse(readFileSync(index, "utf8")).filter((e) => e.class === "outstanding") : [];
mkdirSync(join(dist, "data", "games"));
for (const e of shown) cpSync(fileURLToPath(new URL(`${e.name}.json`, games)), join(dist, "data", "games", `${e.name}.json`));
writeFileSync(join(dist, "data", "games", "index.json"), JSON.stringify(shown.map(({ name, campaign, side, seed, won, hours }) => ({ name, campaign, side, seed, won, hours }))));
console.log(`dist: ${count} modules`);
