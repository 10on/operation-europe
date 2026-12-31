// The orders of the air force and the special forces. missions.json: a few cases run by the code of the game (scripts/missions_cases.py
// of the research, with --sample): differences from the start of a campaign, the player's answers and what the game wrote.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Play } from "../src/engine/play.ts";
import { Missions } from "../src/engine/rules/missions.ts";
import { Turn } from "../src/engine/rules/turn.ts";
import { base, imageOf, replay } from "../tools/check-missions.mjs";
import { readCampaign, readRules } from "../tools/simulate.mjs";

const rules = readRules();
const STRIKE_PLANES = [10, 11, 5, 6, 1, 5];                                          // DS:0xA0DE, not in data/rules.json yet

test("orders write the same bytes as the game", () => {
  const bases = new Map();
  for (const [n, c] of JSON.parse(readFileSync(new URL("missions.json", import.meta.url), "utf8")).entries()) {
    if (!bases.has(c.c)) bases.set(c.c, base(c.c, 0, rules));
    const image = imageOf(c, bases.get(c.c));
    image.set(STRIKE_PLANES, 0xa0de);
    assert.equal(replay(c, image), null, `case ${n}: ${c.cmd} ${JSON.stringify(c.log)}`);
  }
});

/** A game at the moment a player may give orders, with a staff that does not refuse. */
function game(campaign, side) {
  const play = Play.start(readCampaign(campaign), rules, { human: [side], seed: 3, weather: "Clear", watched: true });
  if (!play.asks) play.advance();
  const m = play.memory, turn = new Turn(m);
  m.set(STRIKE_PLANES, 0xa0de);
  for (let post = 1; post <= 3; post++) for (const field of [0x13, 0x14, 0x15, 0x1b]) m[turn.w(0x6e + 2 * (post - 1)) + field] = 99;
  return { play, turn, missions: new Missions(turn), record: turn.w(0x64), side: m[0x62] };
}

/** Goes on until done(); the number of hours that have passed. */
function hoursUntil(play, done) {
  let hours = 0, hour = play.memory[0x47];
  for (let i = 0; i < 64 * 30 && !done(); i++) {
    play.step();
    if (play.memory[0x47] !== hour) { hour = play.memory[0x47]; hours++; }
  }
  assert.ok(done(), "the order has not been carried out");
  return hours;
}

/** The first campaign and side where the order can be given; give() answers with a plan or null. */
function first(give) {
  for (let campaign = 1; campaign <= 6; campaign++) for (const side of ["Axis", "Allies"]) {
    const g = game(campaign, side), plan = give(g);
    if (plan) return { ...g, plan };
  }
  assert.fail("no campaign allows the order");
}

/** Asks the advisor until he agrees. */
function agreed(plan) {
  let p;
  for (let i = 0; i < 100; i++) if (!(p = plan()).refusal) return p;
  return null;
}

const cities = ({ turn, side }, own) => Array.from({ length: 21 }, (_, i) => 0x1a7c + 0x44 * i)
  .filter((c) => turn.m[c] && (turn.owner(c) === side) === own).map((c) => [turn.m[c + 0x15], turn.m[c + 0x16]]);

test("air strike is flown in time", () => {
  const g = first((g) => g.missions.strike().bombers >= 40 && agreed(() => g.missions.planStrike(...cities(g, false)[0], 1)));
  const { play, turn, missions, record, plan } = g, bombers = turn.w(record + 0xc);
  plan.confirm();
  assert.deepEqual([missions.strike().order.planes, missions.strike().order.hours, turn.m[0x58 + g.side]], [plan.planes, plan.hours, 1]);
  assert.equal(missions.planStrike(0, 0, 0).refusal, "ordered");
  assert.equal(hoursUntil(play, () => !turn.w(record + 0x25)), plan.hours);
  assert.ok(turn.w(record + 0xc) < bombers, "the bombers have left");
});

test("paratroopers land in time", () => {
  let unit, men;
  const g = first((g) => {
    const muster = g.missions.muster(), at = cities(g, true)[0];
    if (muster.refusal || !at) return null;
    unit = muster.divisions[0];
    men = Math.min(muster.men, 300);
    assert.equal(g.missions.compose(unit.division, [men], 0), null);
    return agreed(() => g.missions.planDrop(...at, 24));
  });
  const { play, turn, missions, record, plan } = g, before = turn.w(record + 0x14);
  plan.confirm();
  assert.equal(missions.drop().order.men, men);
  assert.equal(missions.muster().refusal, "ordered");
  assert.equal(hoursUntil(play, () => !turn.w(record + 0x2d)), plan.hours);
  assert.equal(turn.w(record + 0x14), before - men);
  assert.ok(turn.m[unit.division + 0x15] & 4, "the division is on the map");
});

test("cargo is dropped in time", () => {
  const g = first((g) => {
    const at = cities(g, true)[0], [most] = g.missions.cargoLimits().most;
    return at && g.missions.transports() && most ? agreed(() => g.missions.planAirlift(Math.min(most, 3000), 0, 0, ...at, 20)) : null;
  });
  const { play, turn, missions, record, plan } = g;
  plan.confirm();
  assert.equal(missions.airlift().order.planes, plan.planes);
  assert.equal(hoursUntil(play, () => !turn.w(record + 0x39)), plan.hours);
});

test("orders are taken back without the hour", () => {
  const { turn, missions, record, side } = game(1, "Axis");
  turn.put(record + 0x25, 5);
  turn.put(record + 0x39, 3);
  turn.m[record + 0x3f] = 2;
  missions.cancelStrike();
  missions.cancelAirlift();
  missions.cancelMission();
  assert.deepEqual([missions.strike().order, missions.airlift().order, missions.mission(), turn.m[0x58 + side]], [null, null, null, 0]);
});

for (const [kind, on] of [["recon", "city"], ["recon", "division"], ["cut", "city"], ["cut", "division"], ["sabotage", "city"], ["raid", "city"],
  ["raid", "division"], ["assassinate", "division"]])
  test(`${kind} on a ${on} is carried out in time`, () => {
    let target;
    const g = first((g) => {
      const m = g.turn.m, enemy = 0x14fc + 704 * (1 - g.side);
      for (let d = enemy; d < enemy + 704; d += 22) if (m[d + 0x15] & 4) m[d + 0x15] |= 0x20;      // as if seen
      target = g.missions.targets(kind).find((t) => t.kind === on);
      return target && agreed(() => g.missions.planMission(kind, target.at));
    });
    const { play, turn, missions, record, plan } = g;
    plan.confirm();
    assert.deepEqual(missions.mission(), { kind, target: target.at, city: on === "city", hours: plan.hours });
    assert.equal(missions.planMission(kind, target.at).refusal, "ordered");
    const passed = hoursUntil(play, () => turn.m[record + 0x3f] === 0xff);
    if (on === "city") assert.equal(passed, plan.hours);
    else assert.ok(passed === plan.hours || !missions.targets(kind).some((t) => t.at === target.at), `${passed} of ${plan.hours} hours`);
  });
