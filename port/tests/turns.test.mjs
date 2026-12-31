// Whole turns against the Python model, which equals the code of the game (scripts/turn_cases.py of the research). turns.json is written by scripts/port_trace.py.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { Play } from "../src/engine/play.ts";
import { readCampaign, readRules } from "../tools/simulate.mjs";

const rules = readRules();
for (const { campaign, seed, difficulty, battles, hours } of JSON.parse(readFileSync(new URL("turns.json", import.meta.url), "utf8")))
  test(`campaign ${campaign}: ${hours.length} hours equal the model, ${battles} battles`, () => {
    const p = Play.start(readCampaign(campaign), rules, { seed, difficulty });
    hours.forEach((sum, hour) => {
      for (let i = 0; i < 64; i++) p.step();
      assert.equal(crc32(Buffer.concat([p.memory.subarray(0x42, 0x2f8e), p.memory.subarray(0xc6f4, 0xc6f8)])), sum, `hour ${hour + 1}`);
    });
  });
