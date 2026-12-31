// Replays the cases of operation-europe-research/scripts/port_field_cases.py on rules/field.ts: after every call the whole 64 KB image, the
// generator and the result must equal those of the Python model. Each case is run twice: with the codes of hexmap.dat (lay) and with the
// classes of land only (prepareField), which must give the same battle apart from the cells of the field, DS:0xCF00..0xCFC3.
//   node tools/check-field.mjs DIR
import { createReadStream, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { createGunzip, inflateSync } from "node:zlib";
import { Field } from "../src/engine/rules/field.ts";

const [dir] = process.argv.slice(2);
if (!dir) throw new Error("usage: node tools/check-field.mjs DIR");
const WORDS = { "cannot-position": "We can't position\nthere, sir!", "cannot-move": "We cannot move there!", "no-target": "You must select a target.",
  "nobody-there": "There are no units there.", "no-way-out": "We cannot withdraw\nfrom there.", "no-retreat": "We cannot withdraw!" };
const camel = (name) => name.replace(/_(\w)/g, (_, c) => c.toUpperCase());

function patch(image, text) {
  const d = Buffer.from(text, "base64");
  for (let i = 0; i < d.length; i += 4 + d.readUInt16LE(i + 2)) image.set(d.subarray(i + 4, i + 4 + d.readUInt16LE(i + 2)), d.readUInt16LE(i));
  return image;
}

/** The classes of the cells of a block of hexmap.dat, as scripts/port_fields.py writes them. */
const classes = (m, block) => Array.from(block, (b) => m[0xB31A + m[0xB4B6 + ((b & 0x3F) <= 0x2A ? b & 0x3F : 0)]]);

function replay(c, before, asClasses) {
  const image = Uint8Array.from(before), want = Uint8Array.from(before), f = new Field(image);
  f.rng.state = c.rng;
  if (c.what === "led") f.chooseLeader = (div) => f.w(div);
  let n = 0;
  for (const s of c.steps) {
    n++;
    patch(want, s.pre);
    patch(image, s.pre);
    patch(want, s.o);
    let ret;
    if (s.m === "prepare_field") {
      const block = Buffer.from(s.a[0], "base64");
      if (asClasses) f.prepareField(classes(image, block));
      else {
        f.enrol();
        f.resetField();
        f.lay(block);
        f.bunkers();
      }
      ret = undefined;
    } else ret = f[camel(s.m)](...s.a);
    f.save();
    if (typeof ret === "string") ret = WORDS[ret];
    if (ret === f || ret === undefined) ret = null;
    for (let a = 0; a < 0x10000; a++) {
      if (image[a] !== want[a] && !(asClasses && a >= 0xCF00 && a < 0xCFC4)) return `step ${n} ${s.m}: 0x${a.toString(16)} expected ${want[a]}, got ${image[a]}`;
    }
    if (f.rng.state !== s.rng) return `step ${n} ${s.m}: generator differs`;
    if (!isDeepStrictEqual(ret, s.ret)) return `step ${n} ${s.m}: returned ${JSON.stringify(ret)}, expected ${JSON.stringify(s.ret)}`;
  }
  return null;
}

const count = {}, refused = {};
let failed = 0;
for (const file of readdirSync(dir).filter((f) => f.startsWith("cases-field") && f.endsWith(".jsonl.gz")).sort()) {
  const bases = [];
  for await (const line of createInterface({ input: createReadStream(join(dir, file)).pipe(createGunzip()), crlfDelay: Infinity })) {
    const c = JSON.parse(line);
    if (c.base) { bases.push(new Uint8Array(inflateSync(Buffer.from(c.base, "base64")))); continue; }
    const before = patch(Uint8Array.from(bases[c.k]), c.d);
    for (const asClasses of [false, true]) {
      const row = count[`${c.what} ${asClasses ? "classes" : "codes"}`] ??= { cases: 0, equal: 0, hang: 0, calls: 0 };
      row.cases++;
      row.calls += c.steps.length;
      if (c.hang) row.hang++;                                                        // compared up to the call which hangs
      let bad;
      try { bad = replay(c, before, asClasses); } catch (e) { bad = `threw ${e.message}`; }
      if (!bad) row.equal++;
      else if (failed++ < 6) console.log(`${c.what} ${c.seed} ${asClasses ? "classes" : "codes"}: ${bad}`);
    }
    for (const s of c.steps) if (typeof s.ret === "string") refused[s.ret.replace("\n", " ")] = (refused[s.ret.replace("\n", " ")] ?? 0) + 1;
  }
}
console.log(JSON.stringify(count), "\nrefusals:", JSON.stringify(refused));
process.exitCode = failed ? 1 : 0;
