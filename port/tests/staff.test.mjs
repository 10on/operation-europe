// The player's commands (rules/staff.ts). tests/staff.json is a small sample of cases where the menus of the game itself ran in Unicorn
// (operation-europe-research/scripts/staff_cases.py --sample) on positions of the campaigns as the port builds them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { Staff } from "../src/engine/rules/staff.ts";
import { Turn } from "../src/engine/rules/turn.ts";
import { replay } from "../tools/check-staff.mjs";
import { readCampaign, readRules } from "../tools/simulate.mjs";

const rules = readRules(), starts = new Map();
const start = (n) => {
  if (!starts.has(n)) starts.set(n, Play.start(readCampaign(n), rules).memory);
  return Uint8Array.from(starts.get(n));
};
const { cases } = JSON.parse(readFileSync(new URL("staff.json", import.meta.url), "utf8"));

for (const command of ["city", "tsfr", "ofcr", "rqst", "orgz"]) {
  test(`${command}: lists, refusals and changes of memory are those of the game`, () => {
    const own = cases.filter((c) => c.command === command);
    assert.ok(own.length >= 6);
    for (const c of own) assert.deepEqual(replay(start(c.campaign), c), [], `campaign ${c.campaign}, seed ${c.seed}`);
  });
}

// Rules of docs/REORGANIZATION.md and REINFORCEMENT.md one by one, on the start of the first campaign.
const UNIT = (side, army, i) => 0x14FC + 22 * (32 * side + 8 * army + i), CITY = 0x1A7C;

/** A side whose divisions all have radios, with the first city its own and empty; the units named are put around it. */
function scene(...units) {
  const r = new Turn(start(1)), m = r.m, staff = new Staff(r), side = 0;
  m[0x62] = side;
  for (let d = 0; d < 64; d++) if (m[0x14FC + 22 * d + 0x15] & 4) m[0x14FC + 22 * d + 0x15] |= 2;
  const city = CITY, x = m[city + 0x15], y = m[city + 0x16];
  m[city + 0x43] &= 0xEF;
  m.fill(0, city + 0x25, city + 0x43);
  const around = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  for (let d = 0; d < 64; d++) {                                 // nobody else stands near the city
    const u = 0x14FC + 22 * d;
    if (m[u + 0x15] & 4 && Math.max(Math.abs(m[u + 2] - x), Math.abs(m[u + 3] - y)) <= 2) m[u + 0x15] &= 0xFB;
  }
  units.forEach((u, i) => {
    const [dx, dy] = around[i];
    m[u + 2] = x + dx;
    m[u + 3] = y + dy;
    m[0x20B6 + x + dx + 40 * (y + dy)] = m[0x20B6 + x + dx + 40 * (y + dy)] & 0xCF | 0x10;
  });
  return { r, m, staff, side, city };
}
const battalions = (r, u) => [...r.chain(u)];
/** Deals the whole pool to the two sides as evenly as the limits allow. */
function deal(staff, plan, garrison) {
  const parts = [[], []];
  const room = [plan.slots[0], plan.slots[1]];
  for (const { kind, count } of plan.pool) {
    let left = count;
    while (left) {
      const side = room[0] >= room[1] ? 0 : 1, n = Math.min(left, staff.orgLimit(kind, garrison && side === 1));
      assert.ok(room[side]-- > 0, "not enough places");
      parts[side].push([kind, n]);
      left -= n;
    }
  }
  return parts;
}

test("orgz: a city or a unit of its own kind near by, and a connection with the command", () => {
  const line = UNIT(0, 0, 0), repair = UNIT(0, 0, 6), other = UNIT(0, 0, 1);
  const { r, m, staff, city } = scene(line, other);
  assert.ok(staff.orgUnits().includes(line));
  assert.deepEqual(staff.orgTargets(line).cities, [city]);
  assert.ok(staff.orgTargets(line).partners.includes(other));
  if (m[repair + 0x15] & 4) assert.ok(!staff.orgTargets(line).partners.includes(repair), "kinds are not mixed");
  m[line + 0x15] &= 0xFD;                                        // no radio and nobody with a radio beside it
  m[other + 0x15] &= 0xFD;
  m[city + 0x43] &= 0xDF;
  if (line !== r.chiefOf(0)) assert.ok(!staff.orgUnits().includes(line));
});

test("orgz: six battalions in the first four divisions of an army, four in the others", () => {
  const { staff, city } = scene(UNIT(0, 0, 0), UNIT(0, 0, 4));
  assert.equal(staff.orgPlan(UNIT(0, 0, 0), city).slots[0], 6);
  assert.equal(staff.orgPlan(UNIT(0, 0, 4), city).slots[0], 4);
});

test("orgz: the garrison gives the arms of the unit's kind, its people are tired and unsteady, damaged arms are lost", () => {
  const unit = UNIT(0, 0, 0), { r, m, staff, city } = scene(unit);
  const types = [...Array(0x9E).keys()], arm = (k) => m[0x3332 + 13 * k + 4];
  const own = arm(m[r.w(unit) + 2]), infantry = types.find((k) => arm(k) === own), supply = types.find((k) => arm(k) === 7);
  m[city + 0x23] = 60; m[city + 0x24] = 100;
  const put = (slot, kind, n, broken) => { m[city + 0x25 + 5 * slot] = kind; r.put(city + 0x26 + 5 * slot, n); r.put(city + 0x28 + 5 * slot, broken); };
  put(0, supply, 7, 2);
  put(1, infantry, 90, 30);
  for (const q of battalions(r, unit)) r.put(q + 5, 11);
  const before = battalions(r, unit).filter((q) => m[q + 2] === infantry).reduce((s, q) => s + r.w(q + 3), 0);
  const plan = staff.orgPlan(unit, city), row = plan.pool.find((k) => k.kind === infantry);
  assert.deepEqual(plan.rest, [[supply, 7]]);
  assert.equal(plan.slots[1], 5);
  assert.equal(row.count, before + 90);
  if (!before) assert.deepEqual([row.morale, row.experience, row.fatigue], [Math.min(99, Math.floor(9000 / (3 * r.w(0x3130 + 2 * own)))), 60, 40]);
  const stocks = () => [0, 1, 2].map((i) => r.w(unit + 6 + 2 * i) + r.w(city + 0x17 + 2 * i)), had = stocks(), men = plan.pool.map((k) => k.count);
  const [first, second] = deal(staff, plan, true);
  assert.equal(staff.reorganize(unit, city, first, second), null);
  assert.equal(m[0x58], 1, "one hour");
  assert.ok(battalions(r, unit).every((q) => r.w(q + 5) === 0), "nothing damaged is left");
  assert.equal(r.w(city + 0x28), 0);
  assert.deepEqual(plan.pool.map((k) => k.count), men);
  assert.deepEqual(stocks(), had.map((v, i) => Math.min(v, r.w(unit + 6 + 2 * i) + 60000)), "supplies are added up");
  assert.equal(battalions(r, unit).filter((q) => m[q + 12] & 1).length, 1, "one headquarters battalion");
  const types2 = new Map();
  for (const q of battalions(r, unit)) {
    const values = `${m[q + 9]} ${m[q + 10]} ${m[q + 11]}`;
    assert.equal(types2.get(m[q + 2]) ?? values, values, "battalions of a type are alike");
    types2.set(m[q + 2], values);
  }
});

test("orgz: everything must be dealt out, a unit cannot be emptied, a garrison can; looking costs nothing", () => {
  const a = UNIT(0, 0, 0), b = UNIT(0, 0, 1), { r, m, staff, city } = scene(a, b);
  const plan = staff.orgPlan(a, b), [first, second] = deal(staff, plan, false);
  assert.equal(m[0x58], 0);
  assert.equal(staff.reorganize(a, b, first.slice(1), second), "not-all");
  assert.equal(staff.reorganize(a, b, [], []), "not-all");
  assert.equal(staff.reorganize(a, b, first, second, [9, 0]), "no-leader");
  const alone = staff.orgPlan(a, city), [all] = deal(staff, { ...alone, slots: [alone.slots[0], 0] }, true);
  assert.equal(staff.reorganize(a, city, all, []), null, "nothing is left in the city");
  assert.equal(r.w(city + 0x26), 0);
});

test("rqst: one application of a kind; it can be taken back; the battalion is named by the date and the nation", () => {
  const { m, staff, city } = scene();
  assert.equal(staff.requestSupplies(city), null);
  assert.equal(m[0x58], 1);
  assert.equal(staff.requestSupplies(city), "pending");
  assert.deepEqual(staff.requests().pending[0], { city, type: 0xFF, kind: 0 });
  assert.equal(staff.cancelRequest(0), null);
  assert.equal(staff.cancelRequest(0), "no-request");
  const types = staff.battalionTypes();
  assert.ok(types.length > 0 && types.every((k) => m[0x3332 + 13 * k + 2] & m[0x13E] && m[0x3332 + 13 * k + 3] <= m[0x44] * 16 + m[0x45]));
  m[0x145] = 1;                                                   // a battalion is on its way
  assert.equal(staff.requestBattalion(types[0], city), "in-transit");
});

test("rqst: a new regiment has from two battalions to the most of its place, all in formation", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { r, m, staff } = scene();
    r.rng.srand(seed);
    for (let d = 1; d < 8; d++) m[UNIT(0, 0, d) + 0x15] = 0;
    const div = staff.regimentChoices().divisions.find((u) => ((u - 0x14FC) / 22 & 7) === 2);
    assert.equal(staff.requestRegiment(div, 2), null);
    const formed = Array.from({ length: 128 }, (_, i) => 0x7FC + 13 * i).filter((q) => m[q + 12] === 8);
    assert.ok(formed.length >= 2 && formed.length <= m[0x3128 + 2], `${formed.length}`);
    assert.ok(formed.every((q) => m[q + 9] < 80 && m[q + 10] < 80 && m[q + 11] < 30 && r.w(q + 3) > 0 && [2, 3].includes(m[0x3332 + 13 * m[q + 2] + 4])));
    assert.equal(staff.cancelRequest(2), null);
    assert.ok(formed.every((q) => m[q + 12] === 0), "the formation is dissolved");
  }
});
