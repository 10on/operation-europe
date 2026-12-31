// The catalogue of test situations: every one holds, and every check of it fails when it is spoiled.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { failure, HOME, judge, readIndex, records } from "../tools/situations.mjs";

const { situations } = readIndex(), read = (file) => readFileSync(join(HOME, file), "utf8");
const found = await records(HOME, situations);

test("the index agrees with the files of orders and with the README", () => {
  assert.equal(new Set(situations.map((s) => s.id)).size, situations.length);
  const readme = read("README.md");
  for (const s of situations) {
    assert.ok(existsSync(join(HOME, s.orders)), s.orders);
    const plan = JSON.parse(read(s.orders));
    assert.deepEqual([plan.campaign, plan.seed, plan.human[0] ?? null, "start" in plan], [s.campaign, s.seed, s.side, false], s.id);     // from the beginning of the campaign
    assert.ok(s.checks.length, s.id);
    assert.ok(readme.includes(`\`${s.id}\``), `${s.id} is not in README.md`);
  }
});

for (const s of situations) test(s.id, () => {
  assert.ifError(found[s.orders].error);
  assert.deepEqual(judge(s, found[s.orders]), []);
});

const OPPOSITE = { differs: "same", same: "differs", more: "less", less: "more" };
const INVERSE = { gt: "le", le: "gt", lt: "ge", ge: "lt", ne: "eq" };
/** A value no thing can have. */
const wrong = (v) => {
  if (v === null || typeof v === "string") return `${v}~`;
  if (typeof v === "number") return v + 1e6;
  if (typeof v === "boolean") return !v;
  return Object.fromEntries(Object.entries(v).map(([op, arg]) => INVERSE[op] ? [INVERSE[op], arg] : [op, `${arg}~`]));
};
function spoilt(check) {
  if (check.changed) return [{ ...check, is: OPPOSITE[check.is] }];
  if (check.count?.max === 0) return [{ ...check, count: { min: 1 } }];
  return Object.entries(check.where).map(([key, value]) => ({ ...check, where: { ...check.where, [key]: wrong(value) } }));
}

test("control: a spoilt condition fails", () => {
  for (const s of situations) for (const check of s.checks) for (const bad of spoilt(check)) assert.ok(failure(bad, found[s.orders], s.hour), `${s.id}: ${JSON.stringify(bad)} still holds`);
});

test("control: the tool ends with code 1 on a spoilt catalogue and 0 on a right one", () => {
  const folder = mkdtempSync(join(tmpdir(), "situations-")), s = situations.find((x) => x.id === "reorganize-with-city");
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL("../tools/situations.mjs", import.meta.url)), "--folder", folder], { encoding: "utf8" });
  try {
    cpSync(join(HOME, s.orders), join(folder, s.orders), { recursive: true });
    writeFileSync(join(folder, "index.json"), JSON.stringify({ situations: [s] }));
    const good = run();
    assert.equal(good.status, 0, good.stdout + good.stderr);
    writeFileSync(join(folder, "index.json"), JSON.stringify({ situations: [{ ...s, checks: spoilt(s.checks[0]).slice(0, 1) }] }));
    const bad = run();
    assert.equal(bad.status, 1, bad.stdout + bad.stderr);
    assert.match(bad.stdout, /FAIL\s+reorganize-with-city/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
