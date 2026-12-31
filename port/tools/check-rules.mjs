// Replays the cases of operation-europe-research/scripts/port_cases.py on the TypeScript rules: the whole 64 KB image,
// the returned value and the generator must equal those of the Python models.
//   node tools/check-rules.mjs DIR [--campaign N]  all cases-*.jsonl.gz, table by method
//   node tools/check-rules.mjs DIR --chain N       the whole turns of campaign N (chain-N-*.jsonl.gz)
//   node tools/check-rules.mjs DIR --control       the same on a copy of the rules with one rule broken: it must be noticed
import { createHash } from "node:crypto";
import { createReadStream, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { createGunzip, inflateSync } from "node:zlib";

const { values: opt, positionals: [dir] } = parseArgs({ allowPositionals: true, options: { chain: { type: "string" }, control: { type: "boolean" }, campaign: { type: "string" }, only: { type: "string" } } });
if (!dir) throw new Error("usage: node tools/check-rules.mjs DIR [--chain N | --control]");
const sources = fileURLToPath(new URL("../src/engine/rules/", import.meta.url));
const COSTS = 0xF000;                                                                // where the cases keep the march costs by weather

const load = async (folder) => {
  const rules = {};
  for (const name of ["rng", "combat", "battle", "supply", "strategy", "movement", "ai", "orders", "air"]) Object.assign(rules, await import(pathToFileURL(join(folder, `${name}.ts`)).href));
  return rules;
};

async function* lines(file) {
  for await (const line of createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity })) yield JSON.parse(line);
}

function patch(image, text) {
  const d = Buffer.from(text, "base64");
  for (let i = 0; i < d.length; i += 4 + d.readUInt16LE(i + 2)) image.set(d.subarray(i + 4, i + 4 + d.readUInt16LE(i + 2)), d.readUInt16LE(i));
  return image;
}

const camel = (name) => name.replace(/_(\w)/g, (_, c) => c.toUpperCase());
const hex = (a) => `0x${a.toString(16).toUpperCase().padStart(4, "0")}`;
const distList = (map) => [...map].map(([k, v]) => [k % 256, k >> 8, v]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const distMap = (list) => new Map(list.map(([x, y, v]) => [y * 256 + x, v]));

/** The result of a method in the shape the Python side writes it. */
function plain(v, obj) {
  if (v === undefined || v === null) return null;
  if (v === obj && obj !== undefined) return "self";
  if (typeof v === "number") return v + 0;
  if (typeof v !== "object") return v;
  if (v instanceof Map) return [...v].map(([k, x]) => [k, plain(x)]);
  if (Array.isArray(v) || typeof v.next === "function") return Array.from(v, (x) => plain(x));
  if ("table" in v) return [plain(v.table), plain(v.rest)];
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
}

/** An argument: functions and generators of random numbers come as descriptions. */
function argument(a, method, obj, rules) {
  if (a && typeof a === "object" && "generator" in a) return new rules.GameRng(a.generator);
  if (a && typeof a === "object" && "cat" in a) return a;
  if (!Array.isArray(a) || typeof a[0] !== "string") return a;
  const [tag, x, y] = a, m = obj.m;
  const made = {
    post: () => method === "hitOfficer" ? () => obj.post(x, y) : (p) => (m[p + 0x1E] & 7) === x,
    mask: () => (p) => m[p + x] & y,
    never: () => () => false,
    weak: () => (p) => !!(m[p + 0x1E] & 0xC0) || m[p + 0x16] < 30,
    busy: () => (p) => !!(m[p + 0x1E] & 7 || m[p + 0x1C] & 4),
    spare: () => (c) => obj.spare(c),
    lacks: () => (c) => obj.lacks(c),
    or80: () => (at) => { m[at] |= 0x80; },
  };
  return made[tag]();
}

function firstDifference(got, want) {
  if (!Buffer.from(got.buffer).equals(Buffer.from(want.buffer))) {
    const a = got.findIndex((v, i) => v !== want[i]);
    return `${hex(a)}: expected ${want[a]}, got ${got[a]}`;
  }
  return null;
}

function replay(c, before, rules) {
  const image = Uint8Array.from(before), want = patch(Uint8Array.from(before), c.o ?? "");
  let got, obj;
  if (c.c === "combat" || c.c === "rng") {
    if (c.c === "rng") {
      obj = new rules.GameRng(c.r);
      got = { ret: plain(obj[c.m](...c.a)), rng: obj.state };
    } else {
      const args = c.a.map((a) => argument(a, c.m, {}, rules));
      got = { ret: plain(rules[camel(c.m)](...args)), rng: args.find((a) => a instanceof rules.GameRng)?.state };
    }
  } else {
    obj = new rules[c.c](image);
    obj.rng.state = c.r;
    if (c.dist0) obj.dist = distMap(c.dist0);
    if (c.costs) obj.costs = (w) => image.subarray(COSTS + 55 * w, COSTS + 55 * w + 55);
    const name = c.m === "group" && c.a === null ? "myGroup" : camel(c.m);
    const ret = c.a === null ? obj[name] : obj[name](...c.a.map((a) => argument(a, name, obj, rules)));
    got = { ret: plain(ret, obj), rng: obj.rng.state };
    const difference = firstDifference(image, want);
    if (difference) return difference;
    if (c.dist && !isDeepStrictEqual(distList(obj.dist), c.dist)) return "distances of the way search differ";
    if (!isDeepStrictEqual(plain(obj.shots), c.shots ? [...c.shots] : [])) return `shots: expected ${JSON.stringify(c.shots)}, got ${JSON.stringify(obj.shots)}`;
    if (c.battle && !isDeepStrictEqual(obj.battle, c.battle)) return `battle: expected ${JSON.stringify(c.battle)}, got ${JSON.stringify(obj.battle)}`;
  }
  if (!isDeepStrictEqual(got.ret, c.ret)) return `returned: expected ${JSON.stringify(c.ret)}, got ${JSON.stringify(got.ret)}`.slice(0, 300);
  if (c.rng !== undefined && got.rng !== c.rng) return `generator: expected ${c.rng}, got ${got.rng}`;
  return null;
}

async function check(rules, files) {
  const methods = new Map();
  for (const file of files) {
    let base;
    const states = new Map();
    let n = 0;
    for await (const c of lines(file)) {
      n++;
      if (c.base) { base = new Uint8Array(inflateSync(Buffer.from(c.base, "base64"))); continue; }
      if (c.state) { states.set(c.state, patch(Uint8Array.from(base), c.d)); continue; }
      const name = `${c.c}.${camel(c.m)}`;
      if (opt.only && name !== opt.only) continue;
      const row = methods.get(name) ?? { cases: 0, equal: 0, first: "" };
      methods.set(name, row);
      row.cases++;
      const before = c.c === "combat" || c.c === "rng" ? base : patch(Uint8Array.from(c.s ? states.get(c.s) : base), c.d);
      let difference;
      try {
        difference = replay(c, before, rules);
      } catch (e) {
        difference = `threw ${e.message}`;
      }
      if (difference) row.first ||= `${file.split(/[\\/]/).pop()}:${n} ${difference}`;
      else row.equal++;
    }
  }
  return methods;
}

/** The whole turn, the same calls in the same order as chain_step of port_cases.py. */
function turn(s, rules, info) {
  s.nextTurn();
  const m = s.m;
  if (m[0x2F8C] & 4) {
    if (m[0x2F8C] & 2) {
      if (m[0x47] === 0) s.dayIncome();
      else { s.noon(); s.events(); }
    }
    for (const name of ["weather", "partisans", "fleet", "rockets", "officersHeal", "citiesRepair", "storm", "zones", "requests", "scheduled", "upkeep"]) s[name]();
    m[0x2F8C] = 0;
  }
  const got = { win: plain(s.winner()) };
  if (s.alive(s.me) && s.orders()) {
    s.execute();
    if (s.battle) {
      s.save();
      if (info.lists === undefined) return { ...got, battle: plain(s.battle), shots: "the model has no battle here" };
      patch(m, info.lists);
      const b = new rules.Battle(m).run();
      s.rng.state = b.rng.state;
      got.battle = plain(s.battle);
      got.shots = b.shots.length;
      s.battle = null;
      s.put(0x2F8E, 0);
    }
  }
  s.save();
  return got;
}

async function chain(rules, campaign) {
  const files = readdirSync(dir).filter((f) => f.startsWith(`chain-${campaign}-`) && f.endsWith(".jsonl.gz")).sort();
  let s, turns = 0, battles = 0;
  const digest = () => createHash("sha1").update(s.m).digest("hex").slice(0, 16);
  for (const file of files) {
    for await (const info of lines(join(dir, file))) {
      if (info.image) {
        const image = new Uint8Array(inflateSync(Buffer.from(info.image, "base64")));
        if (!s) {
          s = new rules.Orders(image);
          s.costs = (w) => image.subarray(COSTS + 55 * w, COSTS + 55 * w + 55);
          s.rng.state = info.rng;
        } else if (firstDifference(s.m, image)) return { campaign, turns, battles, difference: `${file}: start of the part, ${firstDifference(s.m, image)}` };
        continue;
      }
      let got;
      try {
        got = turn(s, rules, info);
      } catch (e) {
        return { campaign, turns, battles, difference: `turn ${info.t}: threw ${e.message}` };
      }
      const difference = digest() !== info.h ? "image" : s.rng.state !== info.rng ? "generator" : !isDeepStrictEqual(got.win, info.win) ? "winner"
        : !isDeepStrictEqual(got.battle, info.battle) || got.shots !== info.shots ? "battle" : null;
      if (difference) return { campaign, turns, battles, difference: `turn ${info.t}: ${difference} differs` };
      turns++;
      if (info.battle) battles++;
    }
  }
  const last = `day ${s.m[0x46]}.${s.m[0x45]}.${1940 + s.m[0x44]} ${s.m[0x47]}:00, winner ${JSON.stringify(s.winner())}`;
  return { campaign, turns, battles, last, difference: null };
}

const caseFiles = () => readdirSync(dir).filter((f) => /^cases-[\d-]+\.jsonl\.gz$/.test(f) && (opt.campaign === undefined || f.startsWith(`cases-${opt.campaign}-`))).sort().map((f) => join(dir, f));

function report(methods) {
  let cases = 0, equal = 0;
  for (const [name, row] of [...methods].sort()) {
    cases += row.cases;
    equal += row.equal;
    console.log(`${name.padEnd(34)} cases ${String(row.cases).padStart(6)}  equal ${String(row.equal).padStart(6)}  ${row.first}`);
  }
  console.log(`total: ${methods.size} methods, ${cases} cases, ${equal} equal`);
  return cases - equal;
}

if (opt.chain !== undefined) {
  const result = await chain(await load(resolve(sources)), Number(opt.chain));
  console.log(JSON.stringify(result));
  process.exitCode = result.difference || !result.turns ? 1 : 0;
} else if (opt.control) {
  const copy = mkdtempSync(join(tmpdir(), "rules-"));
  cpSync(sources, copy, { recursive: true });
  const file = join(copy, "combat.ts"), text = readFileSync(file, "utf8"), broken = text.replace("[0, 1, 3, 7, 3, 9]", "[0, 1, 3, 7, 4, 9]");   // fog weighs 4, not 3
  if (broken === text) throw new Error("the rule to break is not found");
  writeFileSync(file, broken);
  try {
    const methods = await check(await load(copy), caseFiles().slice(0, 1));
    const wrong = [...methods].filter(([, row]) => row.equal < row.cases);
    for (const [name, row] of wrong) console.log(`${name.padEnd(34)} ${row.cases - row.equal} of ${row.cases} differ; ${row.first}`);
    console.log(wrong.length ? "control: the broken rule is noticed" : "control FAILED: the broken rule is not noticed");
    process.exitCode = wrong.length ? 0 : 1;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
} else {
  process.exitCode = report(await check(await load(resolve(sources)), caseFiles())) ? 1 : 0;
}
