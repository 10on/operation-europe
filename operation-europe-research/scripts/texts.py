"""All game texts into one JSON (hub #117): id, file, file offset, address, capacity, control codes, place of use.

Reads only the master copy; format and limits are in docs/TEXTS.md, the printer codes in docs/FONTS.md.
    python scripts/texts.py [--game private/game-dos] [--out artifacts/experiments/TEXTS-117-20261230/texts.json]
Needs capstone."""
import argparse
import bisect
import hashlib
import json
import re
import struct
from pathlib import Path

import capstone
from capstone import x86

import scedata_record
import scenario_export
import unit_types

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/experiments/TEXTS-117-20261230/texts.json"
DS_FILE = 0x4D120
CODE_END = 0x3A99B        # end of the last function of segment 4424
SOUND_FILE = 0x43910      # segment 4d91: sound code and data
TEXT_SEG_FILE = 0x3E4F0   # image segment 0x384f, the lowest one with far pointers to strings
MESSAGES, MESSAGE_COUNT = 0xBC98, 125
MESSAGE_FUNC = (0x312C, 0x000C)          # 412c:000c as image segment:offset
CHAIN = re.compile(rb"[\x1b\x20-\x7e\t\r\n]{2,}\x00")
PROGRAMS = ("open.exe", "end.exe", "koei.exe", "koei.com", "fmdrv.com", "install.exe")
STRINGS_FROM = 0x2000     # DS below this is the loaded scenario record and game state, not literals

# Message numbers that are not an immediate at the call, read in private/decomp and in the disassembly:
# (function, numbers, how the number is made). "+" after a function: code behind its body, not in the index.
COMPUTED_CALLS = (
    ("208c:012e", (0x10, 0x16, 0x1A), "0x10 / 0x16 / 0x1a: end of each of the three random(3) branches"),
    ("208c:0ab6", (0x22, 0x24), "0x22 or 0x24, set before the shared call"),
    ("208c:0cb8", range(0x25, 0x2B), "random(6) + 0x25"),
    ("208c:10b8", range(0x2C, 0x34), "loop 0x2c..0x33"),
    ("2270:029a+", range(0x3D, 0x40), "byte DS:0xc760 + 0x3d; that the byte is 0..2 is inferred"),
    ("2270:04f0", range(0x41, 0x48), "value + 0x41; the branch guarded by value <= 6"),
    ("2389:012c", (0x75, 0x76), "0x75 if DS:0x4502 == 0 else 0x76"),
    ("33b2:016a", range(0x50, 0x5F), "chosen by conditions and random() in the function"),
)
# Bytes after ESC+letter taken by the screen printer 1480:0944 (docs/FONTS.md).
ESC_ARGS = {"*": 0, "S": 0, "T": 0, "E": 1, "W": 1, "B": 1, "C": 1, "M": 1, "R": 1, "Y": 1, "=": 2}
FORMAT = re.compile(r"%-?\+?0?\d*(?:\.\d+)?[lL]?[a-zA-Z%]")
CONTROLS = {"\n": "LF", "\r": "CR", "\t": "TAB", "\x07": "BEL", "\x08": "BS"}


def u16(b, o):
    return struct.unpack_from("<H", b, o)[0]


def codes(text):
    """Control codes and printf fields of a string, in order."""
    out, i = [], 0
    while i < len(text):
        if text[i] == "\x1b" and i + 1 < len(text):
            letter, j, args = text[i + 1], i + 2, []
            for _ in range(ESC_ARGS.get(letter, 0)):
                m = FORMAT.match(text, j)
                a = m.group() if m else text[j:j + 1]
                if a:
                    args.append(a)
                    j += len(a)
            out.append(" ".join(["ESC", letter] + args))
            i = j
        elif text[i] in CONTROLS:
            out.append(CONTROLS[text[i]])
            i += 1
        else:
            m = FORMAT.match(text, i)
            if m:
                out.append(m.group())
            i = m.end() if m else i + 1
    return out


def capacity(data, start, end, limit, stops=()):
    """Bytes from start to the next non-zero byte after the terminator, or to the next referenced address."""
    q = end
    while q < limit and data[q] == 0:
        q += 1
    k = bisect.bisect_right(stops, start)
    if k < len(stops) and end < stops[k] < q:
        q = stops[k]
    return q - start


def chains(data, lo, hi):
    """Maximal printable zero-terminated chains of two bytes or more in data[lo:hi]: start -> terminator."""
    return {m.start(): m.end() - 1 for m in CHAIN.finditer(data, lo, hi)}


def likely_text(raw):
    return bool(re.search(rb"[A-Za-z]{3}|%", raw))


class Exe:
    def __init__(self, exe):
        self.b = exe
        h = struct.unpack_from("<14H", exe, 0)
        self.hdr = h[4] * 16
        self.reloc = []
        for i in range(h[3]):
            o, s = struct.unpack_from("<2H", exe, h[12] + 4 * i)
            self.reloc.append(self.hdr + s * 16 + o)
        index = json.loads((ROOT / "private/decomp/index.json").read_text(encoding="utf-8"))
        if not hashlib.sha256(exe).hexdigest().startswith(index["main_exe_sha256"][:16]):
            raise ValueError("private/decomp/index.json belongs to another main.exe")
        self.funcs = sorted((self.foff(f["at"]), f["at"], f["size"]) for f in index["functions"])
        self.starts = [f[0] for f in self.funcs]

    def foff(self, at):
        s, o = (int(x, 16) for x in at.split(":"))
        return (s - 0x1000) * 16 + o + self.hdr

    def func_at(self, pos):
        start, at, size = self.funcs[bisect.bisect_right(self.starts, pos) - 1]
        return at if pos < start + size else at + "+"

    def scan_code(self):
        """Immediates and DS displacements per value; calls of the message function with the AX seen before them."""
        md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_16)
        md.detail = True
        imm, idx, calls = {}, {}, []
        for (start, at, size), following in zip(self.funcs, self.starts[1:] + [CODE_END]):
            if start >= CODE_END:
                continue
            gap = min(following, CODE_END) - start - size
            chunks = [(at, start, size)] + ([(at + "+", start + size, gap)] if gap > 0 else [])
            seg = int(at[:4], 16) - 0x1000
            for at, start, size in chunks:
                ax, prev = None, ""
                for i in md.disasm(self.b[start:start + size], start - self.hdr - seg * 16):
                    m, ops = i.mnemonic, i.op_str
                    if m in ("lcall", "call"):
                        target = [o.imm for o in i.operands if o.type == x86.X86_OP_IMM]
                        far = m == "lcall" and tuple(target) == MESSAGE_FUNC
                        near = m == "call" and prev == "push cs" and seg == MESSAGE_FUNC[0] and target == [MESSAGE_FUNC[1]]
                        if far or near:
                            calls.append((at, self.hdr + seg * 16 + i.address, ax))
                        ax = None
                    elif not m.startswith(("j", "ret", "int", "ljmp", "loop")):
                        for o in i.operands:
                            if o.type == x86.X86_OP_IMM:
                                imm.setdefault(o.imm & 0xFFFF, set()).add(at)
                            elif o.type == x86.X86_OP_MEM and o.mem.segment in (0, x86.X86_REG_DS):
                                imm.setdefault(o.mem.disp & 0xFFFF, set()).add(at)
                                if o.mem.base or o.mem.index:
                                    idx.setdefault(o.mem.disp & 0xFFFF, set()).add(at)
                        if m == "mov" and ops.startswith("ax, "):
                            ax = i.operands[1].imm & 0xFFFF if i.operands[1].type == x86.X86_OP_IMM else None
                        elif m == "sub" and ops == "ax, ax":
                            ax = 0
                        elif ops.startswith(("ax", "al", "ah")):
                            ax = None
                    prev = m + (" " + ops if ops else "")
        return imm, idx, calls

    def far_refs(self):
        """target file offset -> [(file offset of the pointer, 'code'|'data', image segment)], by the MZ relocations.

        data: offset word, then the relocated segment. code: mov reg,offset directly followed by mov reg,segment."""
        refs, b = {}, self.b
        for r in self.reloc:
            seg = u16(b, r)
            if r < CODE_END:
                if not (0xB8 <= b[r - 1] <= 0xBF and 0xB8 <= b[r - 4] <= 0xBF):
                    continue
                at, off, kind = r - 4, u16(b, r - 3), "code"
            else:
                at, off, kind = r - 2, u16(b, r - 2), "data"
            t = self.hdr + seg * 16 + off
            if TEXT_SEG_FILE <= t < SOUND_FILE:
                refs.setdefault(t, []).append((at, kind, seg))
        return refs


def table_users(pos, positions, stride, imm, idx):
    """Functions that address the run of pointers around DS offset pos, and the start of that run.

    Counted: the entry itself, an address at the start of the run (or one element before, 1-based index)
    and, inside the run, only indexed operands: plain constants of that size collide by chance."""
    lo = hi = pos
    while lo - stride in positions:
        lo -= stride
    while hi + stride in positions:
        hi += stride
    found = set()
    for a in (pos, pos + 2, lo, lo + 2, lo - stride):
        found |= imm.get(a, set())
    for a in range(lo, hi + 1):
        found |= idx.get(a, set())
    return found, lo


def menu_record(d, p):
    """A 12-byte menu item: x, y, height, 0, 7, pointer to the label (at +8), number, 0x80."""
    return 8 <= p < len(d) - 4 and d[p - 2:p] == b"\0\x07" and d[p + 3] == 0x80


def item(ident, file, off, raw, cap, encoding="latin1", **extra):
    text = raw.decode(encoding, "backslashreplace")
    d = dict(id=ident, file=file, file_offset=off, address=None, length=len(raw), capacity=cap,
             max_length=cap - 1, encoding=encoding, text=text, codes=codes(text), used_by=[])
    d.update(extra)
    return d


def far_texts(x, imm, idx, calls, far):
    """Strings between the code and the sound segment: messages, events and other far strings."""
    exe = x.b
    events = {}
    for e in scenario_export.events(exe):
        events.setdefault(e["text_file_offset"], []).append(
            dict(date="%d-%02d-%02d" % (e["year"], e["month"], e["day"]), record=e["record"],
                 function=e["function"], effect=e["effect"]))
    messages, segment = {}, {}
    for i in range(MESSAGE_COUNT):
        o, s = struct.unpack_from("<2H", exe, DS_FILE + MESSAGES + 4 * i)
        t = x.hdr + s * 16 + o
        messages.setdefault(t, []).append(i)
        segment[t] = s
    callers, how = {}, {}
    for at, pos, ax in calls:
        if ax is not None and ax < MESSAGE_COUNT:
            callers.setdefault(ax, set()).add(at)
    for at, numbers, expression in COMPUTED_CALLS:
        for n in numbers:
            callers.setdefault(n, set()).add(at)
            how[n] = expression

    data_ptrs = {pos - DS_FILE for refs in far.values() for pos, kind, s in refs if kind == "data" and pos >= DS_FILE}
    referenced = set(far) | set(messages) | set(events)
    stops = sorted(referenced)
    spans = chains(exe, CODE_END, SOUND_FILE)
    spans.update({t: exe.index(b"\0", t) for t in referenced if t < SOUND_FILE})
    for a in [a for a in spans if a not in referenced]:
        k = bisect.bisect_right(stops, a)
        if k < len(stops) and stops[k] < spans[a]:      # binary bytes glued to the front of a referenced string
            del spans[a]
    # a pointer into the middle of another referenced string is a chance match, not a second text
    for a in [a for a in spans if a not in messages and a not in events]:
        if any(b < a < spans[b] for b in referenced if b in spans):
            del spans[a]
    out = []
    for a in sorted(spans):
        end, raw = spans[a], exe[a:spans[a]]
        used, place, seg = set(), [], segment.get(a)
        for pos, kind, s in far.get(a, ()):
            seg = s if seg is None else seg
            if kind == "code":
                used.add(x.func_at(pos))
            elif pos >= DS_FILE:
                p = pos - DS_FILE
                if MESSAGES <= p < MESSAGES + 4 * MESSAGE_COUNT:      # users are the calls by number
                    place.append(f"far pointer at DS:{p:04X} (message table DS:BC98)")
                elif 0x7494 <= p < 0x7494 + 12 * 108:      # event table, read by 1e57:0296
                    place.append(f"far pointer at DS:{p:04X} (event table DS:7494)")
                else:
                    users, base = table_users(p, data_ptrs, 4, imm, idx)
                    used |= users
                    place.append(f"far pointer at DS:{p:04X} (table from DS:{base:04X})")
            else:
                place.append(f"far pointer at file 0x{pos:x}")
        ids = messages.get(a, [])
        for n in ids:
            used |= callers.get(n, set())
        row = item(f"msg:{ids[0]:03d}" if ids else f"far:{a:05x}", "main.exe", a, raw,
                   capacity(exe, a, end, SOUND_FILE, stops),
                   source="message" if ids else "event" if a in events else "far",
                   address=None if seg is None else f"{0x1000 + seg:04x}:{a - x.hdr - seg * 16:04x}",
                   referenced=a in referenced, likely_text=a in referenced or likely_text(raw))
        if place:
            row["pointers"] = place
        if ids:
            row.update(message_ids=ids, shown_by="412c:000c")
            computed = sorted({how[n] for n in ids if n in how})
            if not used:
                computed = ["unknown: no call with this number was found"]
            if computed:
                row["number_computed"] = computed
        if a in events:
            row["events"] = events[a]
            used.add("1e57:0296")
        row["used_by"] = sorted(used)
        out.append(row)
    return out


def dgroup_texts(x, imm, idx, far):
    d = x.b[DS_FILE:]
    spans = chains(d, 0, len(d))
    names = {}                 # string DS offset -> note; name pointers of 13-byte records are at odd addresses too
    for r in unit_types.records(x.b):
        names.setdefault(r["name_ds"], []).append("name of unit type %d (record DS:%04X)" % (r["type"], r["ds"]))
    fixed = set(names) | {t - DS_FILE for t in far if t >= DS_FILE}
    # an address the code uses, inside a chain: the bytes before it are binary data that happens to be printable
    for t in sorted(set(imm) | fixed):
        if STRINGS_FROM < t < len(d) and t not in spans:
            m = CHAIN.match(d, t)
            if not m or not (t in fixed or likely_text(m.group())):
                continue
            owner = next((s for s, e in spans.items() if s < t < e), None)
            if owner is None:
                continue
            spans[t] = spans[owner]
            if owner not in imm and owner not in fixed and not likely_text(d[owner:t]):
                del spans[owner]
    starts = set(spans)
    inside = {p for s, e in spans.items() if likely_text(d[s:e]) for p in range(s, e)}
    words = {}                 # string start -> positions of DS words holding its offset
    for p in range(0, len(d) - 1, 2):
        if p not in inside and p + 1 not in inside:
            v = u16(d, p)
            if v > STRINGS_FROM and v in starts:
                words.setdefault(v, []).append(p)
    positions = {p for ps in words.values() for p in ps}
    menus = {p for p in positions if menu_record(d, p)}
    stops = sorted(starts)
    out = []
    for s in stops:
        e, raw = spans[s], d[s:spans[s]]
        used = set(imm.get(s, set())) if s > STRINGS_FROM else set()
        place = list(names.get(s, []))
        for p in words.get(s, ()):
            if p in menus:
                first = p
                while first - 12 in menus:
                    first -= 12
                used |= imm.get(first - 8, set())
                place.append(f"menu item at DS:{p - 8:04X} (list from DS:{first - 8:04X})")
                continue
            users, base = table_users(p, positions, 2, imm, idx)
            if users:
                used |= users
                place.append(f"pointer at DS:{p:04X} (table from DS:{base:04X})")
        place += [f"far pointer at file 0x{pos:x}" for pos, kind, seg in far.get(s + DS_FILE, ())]
        referenced = bool(used or place)
        if not referenced:
            place = [f"word at DS:{p:04X} equals the address; no code uses it" for p in words.get(s, ())[:4]]
        row = item(f"ds:{s:04X}", "main.exe", s + DS_FILE, raw, capacity(d, s, e, len(d), stops),
                   address=f"DS:{s:04X}", source="dgroup", used_by=sorted(used), referenced=referenced,
                   likely_text=likely_text(raw))
        if place:
            row["pointers"] = place
        out.append(row)
    return out


def scedata_texts(raw):
    out = []
    for n in range(scedata_record.TEXT_COUNT):
        base = n * scedata_record.TEXT_SIZE
        fields = [(0, 800)] if n < 6 else [(0, 400), (400, 400)]
        for at, size in fields:
            s = raw[base + at:base + at + size].split(b"\0")[0]
            briefing = n >= 6
            out.append(item(
                f"sce:text{n:02d}+{at}", "scedata", base + at, s, size, source="scedata_text", referenced=True,
                address=("DS:E2F6" if at == 0 else "DS:E3BE") if briefing else None,
                used_by=["16db:04a2"] if briefing else [],
                place="briefing of campaign %d, %s" % (n - 5, "Axis" if at == 0 else "Allies") if briefing
                else "prologue of campaign %d" % (n + 1)))
    for r in range((len(raw) - scedata_record.HEADER_SIZE) // scedata_record.RECORD_SIZE):
        base = scedata_record.HEADER_SIZE + r * scedata_record.RECORD_SIZE
        for kind, name, field in (("officers", "officer", 16), ("cities", "city", 20)):
            start, size, count = scedata_record.ARRAYS[kind]
            for i in range(count):
                off = start + i * size
                s = raw[base + off:base + off + field].split(b"\0")[0]
                if s:
                    # record 0: officer names are half-width katakana, city names are two-byte codes of unknown table
                    encoding = "cp932" if not r and kind == "officers" else "latin1"
                    out.append(item(f"sce:rec{r}:{name}{i:02d}", "scedata", base + off, s, field, encoding=encoding,
                                    source="scedata_" + name, address=f"DS:{off + 0x42:04X}", referenced=True,
                                    place="campaign %d" % r if r else "record 0, never read"))
    return out


def program_texts(name, raw):
    """Printable chains of the other programs; whether each one reaches the screen is not traced."""
    return [item(f"{name}:{m.start():05x}", name, m.start(), m.group(), len(m.group()) + 1, source="program",
                 referenced=None, likely_text=True, next_byte=raw[m.end():m.end() + 1].hex())
            for m in re.finditer(rb"[\x1b\x20-\x7e\t\r\n]{4,}", raw) if re.search(rb"[A-Za-z]{3}", m.group())]


def export(game):
    exe = (game / "main.exe").read_bytes()
    sce = (game / "scedata").read_bytes()
    x = Exe(exe)
    imm, idx, calls = x.scan_code()
    far = x.far_refs()
    texts = far_texts(x, imm, idx, calls, far) + dgroup_texts(x, imm, idx, far) + scedata_texts(sce)
    files = {"main.exe": exe, "scedata": sce}
    for name in PROGRAMS:
        if (game / name).exists():
            files[name] = (game / name).read_bytes()
            texts += program_texts(name, files[name])
    return dict(sha256={k: hashlib.sha256(v).hexdigest() for k, v in files.items()},
                message_calls=[dict(function=at, file_offset=pos, number=ax) for at, pos, ax in calls], texts=texts)


def summary(result):
    count, esc = {}, {}
    for t in result["texts"]:
        key = "%s %s %s" % (t["file"], t["source"], {True: "referenced", False: "unreferenced-text" if t.get("likely_text")
                                                       else "unreferenced-junk", None: "-"}[t["referenced"]])
        count[key] = count.get(key, 0) + 1
        if t["file"] in ("main.exe", "scedata") and (t["referenced"] or t.get("likely_text")):
            for c in t["codes"]:
                if c.startswith("ESC"):
                    esc[c] = esc.get(c, 0) + 1
    return dict(total=len(result["texts"]), counts=dict(sorted(count.items())), escape_codes=dict(sorted(esc.items())))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--game", type=Path, default=ROOT / "private/game-dos")
    ap.add_argument("--out", type=Path, default=OUT)
    a = ap.parse_args()
    result = export(a.game)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(summary(result), indent=1))


if __name__ == "__main__":
    main()
