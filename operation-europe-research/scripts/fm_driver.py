"""The sound driver fmdrv.com of the game run in Unicorn: every OPL register write of a tune, with its tick (hub #119).

  python scripts/fm_driver.py OUT_DIR [--seconds 300]    all tunes and effects as MIDI and VGM (original music: not for git)

The driver is resident: INT 66h, function in AH. Music data = 4d91:0000 of main.exe (10 bytes per tune: 5 track offsets
from the start of the record), effects = 4d91:7bba (4 bytes per effect: 2 track offsets)."""
import argparse
import struct
from pathlib import Path

from unicorn import UC_ARCH_X86, UC_HOOK_INSN, UC_HOOK_INTR, UC_MODE_16, Uc
from unicorn.x86_const import (UC_X86_INS_IN, UC_X86_INS_OUT, UC_X86_REG_AX, UC_X86_REG_BX, UC_X86_REG_CS, UC_X86_REG_DS, UC_X86_REG_DX,
                               UC_X86_REG_EFLAGS, UC_X86_REG_ES, UC_X86_REG_IP, UC_X86_REG_SP, UC_X86_REG_SS)

ROOT = Path(__file__).resolve().parents[1]
DRIVER, DATA, STOP = 0x1000, 0x3000, 0x0F00            # segments: driver, data of main.exe 4d91:0000, return address
MUSIC, EFFECTS = 0, 0x7BBA                             # offsets in 4d91
DATA_FILE = 0x43910                                    # file offset of 4d91:0000 in main.exe
PIT = 1193182
REG = dict(AX=UC_X86_REG_AX, BX=UC_X86_REG_BX, DX=UC_X86_REG_DX, DS=UC_X86_REG_DS, ES=UC_X86_REG_ES)


class Driver:
    def __init__(self, game=ROOT / "private/game-dos"):
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        uc.mem_write(DRIVER * 16 + 0x100, (game / "fmdrv.com").read_bytes())
        self.data = (game / "main.exe").read_bytes()[DATA_FILE:0x4D120]
        uc.mem_write(DATA * 16, self.data)
        self.writes, self.now, self.index, self.status, self.latch = [], 0, 0, 0, []
        self.resident = False
        # the driver passes every 16th tick on to the old INT 8: without a handler there the zeros at 0:0 run as code and spoil the music
        uc.mem_write(STOP * 16 + 1, b"\xcf")
        uc.mem_write(8 * 4, struct.pack("<2H", 1, STOP))
        uc.hook_add(UC_HOOK_INTR, self._int)
        uc.hook_add(UC_HOOK_INSN, self._out, None, 1, 0, UC_X86_INS_OUT)
        uc.hook_add(UC_HOOK_INSN, self._in, None, 1, 0, UC_X86_INS_IN)
        uc.mem_write(DRIVER * 16 + 0x80, b"\x00\r")
        uc.reg_write(UC_X86_REG_SS, 0x2000)
        self._run(DRIVER, 0x100, DS=DRIVER, ES=DRIVER)
        if not self.resident:
            raise RuntimeError(f"the driver did not stay resident, AX={uc.reg_read(UC_X86_REG_AX):04x}")

    def _run(self, seg, off, **regs):
        """Call as an interrupt handler (IRET frame on the stack)."""
        uc = self.uc
        uc.mem_write(STOP * 16, b"\xf4")
        uc.reg_write(UC_X86_REG_SP, 0xFFF0)
        uc.mem_write(0x2FFF0, struct.pack("<3H", 0, STOP, 0x202))
        for k, v in regs.items():
            uc.reg_write(REG[k], v)
        uc.reg_write(UC_X86_REG_EFLAGS, 2)
        uc.reg_write(UC_X86_REG_CS, seg)
        uc.emu_start(seg * 16 + off, STOP * 16)
        return {k: uc.reg_read(r) for k, r in REG.items()}

    def _int(self, uc, number, _):
        ax = uc.reg_read(UC_X86_REG_AX)
        ah, al = ax >> 8, ax & 255
        if number == 0x21 and ah == 0x25:
            uc.mem_write(al * 4, struct.pack("<2H", uc.reg_read(UC_X86_REG_DX), uc.reg_read(UC_X86_REG_DS)))
        elif number == 0x21 and ah == 0x35:
            off, seg = struct.unpack("<2H", uc.mem_read(al * 4, 4))
            uc.reg_write(UC_X86_REG_BX, off); uc.reg_write(UC_X86_REG_ES, seg)
        elif number == 0x21 and ah in (0x31, 0x4C):
            self.resident = ah == 0x31
            uc.emu_stop()
        elif number == 0x21 and ah in (9, 0x30):
            pass
        else:
            raise RuntimeError(f"INT {number:02x} AX={ax:04x}")

    def _out(self, uc, port, size, value, _):
        if port == 0x388:
            self.index = value
        elif port == 0x389:
            self.writes.append((self.now, self.index, value))
            if self.index == 4:                                  # the timers: enough for the test of the card
                self.status = 0 if value & 0x80 else 0xC0 if value & 1 and not value & 0x40 else 0xA0 if value & 2 else self.status
        elif port == 0x40:
            self.latch.append(value)

    def _in(self, uc, port, size, _):
        return self.status if port == 0x388 else 0

    def call(self, ah, al=0, **regs):
        off, seg = struct.unpack("<2H", self.uc.mem_read(0x66 * 4, 4))
        return self._run(seg, off, AX=ah << 8 | al, **regs)

    def tick(self):
        off, seg = struct.unpack("<2H", self.uc.mem_read(8 * 4, 4))
        self.now += 1
        self._run(seg, off)

    @property
    def rate(self):
        """Ticks per second from the last divisor written to the timer."""
        return PIT / ((self.latch[-1] << 8 | self.latch[-2]) or 65536)


def records(data, at, tracks):
    """Track offsets (inside 4d91) of every record; the table ends where the first track starts."""
    out, low, i = [], len(data), at
    while i < low:
        row = [i + w if w else 0 for w in struct.unpack_from(f"<{tracks}H", data, i)]
        out.append(row)
        low = min([low, *filter(None, row)])
        i += 2 * tracks
    return out


TUNES, SOUNDS = 19, 16


def play(kind, number, seconds=300, game=ROOT / "private/game-dos"):
    """(writes [(tick, register, value)], ticks, tick where the repeated part starts or None, ticks per second)."""
    d = Driver(game)
    d.call(0, DX=MUSIC, DS=DATA)
    d.call(0x10, DX=EFFECTS, DS=DATA)
    d.writes, d.now = [], 0
    d.call(1 if kind == "tune" else 0x11, number)
    seen, loop = {}, None
    while d.now < seconds * d.rate:
        n = len(d.writes)
        d.tick()
        if not d.uc.mem_read(DRIVER * 16 + (0x6CD if kind == "tune" else 0x6D0), 1)[0]:
            break                                    # what AH=3 and AH=0x13 answer
        if len(d.writes) == n:
            continue
        # everything the driver knows about the voices, without the counter of its ticks 0x6c2..0x6c5
        state = bytes(d.uc.mem_read(DRIVER * 16 + 0x57C, 0x6C2 - 0x57C)) + bytes(d.uc.mem_read(DRIVER * 16 + 0x6C6, 0x20))
        if state in seen:
            loop = seen[state]
            break
        seen[state] = d.now
    return d.writes, d.now, loop, d.rate


def vgm(writes, ticks, loop, rate):
    """VGM 1.51 for YM3812, the loop kept."""
    body, at, loop_at = bytearray(), 0, None
    def wait(tick):
        nonlocal at
        n = round(tick * 44100 / rate)
        while at < n:
            step = min(n - at, 65535)
            body.extend(struct.pack("<BH", 0x61, step)); at += step
    for tick, reg, value in writes:
        if loop is not None and loop_at is None and tick > loop:
            wait(loop); loop_at = (len(body), at)
        wait(tick)
        if reg != 4:
            body.extend((0x5A, reg, value))
    wait(ticks)
    body.append(0x66)
    head = bytearray(0x80)
    head[:4] = b"Vgm "
    struct.pack_into("<2I", head, 4, len(body) + 0x80 - 4, 0x151)
    struct.pack_into("<I", head, 0x18, at)
    if loop_at:
        struct.pack_into("<2I", head, 0x1C, 0x80 + loop_at[0] - 0x1C, at - loop_at[1])
    struct.pack_into("<I", head, 0x34, 0x80 - 0x34)
    struct.pack_into("<I", head, 0x50, 3579545)
    return bytes(head + body)


def notes(writes, ticks):
    """[(start, end, voice, MIDI note, volume 0..63)]; voices 9..13 are the drums of register BD."""
    import math
    reg, on, out = [0] * 256, {}, []
    def stop(voice, tick):
        if voice in on:
            start, note, volume = on.pop(voice)
            out.append((start, max(tick, start + 1), voice, note, volume))
    def pitch(v):
        f, block = reg[0xA0 + v] | (reg[0xB0 + v] & 3) << 8, reg[0xB0 + v] >> 2 & 7
        return round(69 + 12 * math.log2(f * 49716 / 2 ** (20 - block) / 440)) if f else None
    carrier = (3, 4, 5, 11, 12, 13, 19, 20, 21)
    for tick, r, value in writes:
        old, reg[r] = reg[r], value
        if 0xA0 <= r <= 0xA8 or 0xB0 <= r <= 0xB8:
            v = r & 15
            key, note = reg[0xB0 + v] & 0x20, pitch(v)
            if not key or note is None:
                stop(v, tick)
            elif v not in on or on[v][1] != note or (r >= 0xB0 and not old & 0x20):
                stop(v, tick)
                on[v] = tick, note, 63 - (reg[0x40 + carrier[v]] & 63)
        elif r == 0xBD:
            for i, (drum, op) in enumerate(((42, 0x51), (49, 0x55), (45, 0x52), (38, 0x54), (36, 0x53))):
                if value & 0x20 and value >> i & 1 and not (old >> i & 1 and old & 0x20):
                    on[9 + i] = tick, drum, 63 - (reg[op] & 63)
                elif not value >> i & 1:
                    stop(9 + i, tick)
    for v in list(on):
        stop(v, ticks)
    return sorted(out)


def midi(played, rate):
    """MIDI file, format 0; one voice of the card = one channel, drums on channel 10. The timbres of the card are not kept."""
    div, tempo = 480, 500000
    scale = div * 1e6 / tempo / rate
    events = []
    for start, end, voice, note, volume in played:
        ch = voice if voice < 9 else 9
        events += [(round(start * scale), 1, 0x90 | ch, note, max(1, volume * 2)), (round(end * scale), 0, 0x80 | ch, note, 0)]
    body, last = bytearray(b"\0\xff\x51\3" + tempo.to_bytes(3, "big")), 0
    for tick, _, *data in sorted(events):
        n, var = tick - last, []
        while True:
            var.append(n & 127 | (128 if var else 0)); n >>= 7
            if not n:
                break
        body += bytes(reversed(var)) + bytes(x & 0xFF for x in data); last = tick
    body += b"\0\xff\x2f\0"
    return b"MThd" + struct.pack(">IHHH", 6, 0, 1, div) + b"MTrk" + struct.pack(">I", len(body)) + bytes(body)


def export(job):
    kind, number, out, seconds = job
    writes, ticks, loop, rate = play(kind, number, seconds)
    played = notes(writes, ticks)
    (out / f"{kind}-{number:02d}.vgm").write_bytes(vgm(writes, ticks, loop, rate))
    (out / f"{kind}-{number:02d}.mid").write_bytes(midi(played, rate))
    return dict(kind=kind, number=number, seconds=round(ticks / rate, 2), loop=None if loop is None else round(loop / rate, 2),
                writes=len(writes), notes=len(played), voices=sorted({n[2] for n in played}))


if __name__ == "__main__":
    import json
    from concurrent.futures import ProcessPoolExecutor
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--seconds", type=float, default=300)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    jobs = [("tune", n, a.out, a.seconds) for n in range(1, TUNES + 1)] + [("sound", n, a.out, 20) for n in range(1, SOUNDS + 1)]
    with ProcessPoolExecutor(5) as pool:
        table = []
        for row in pool.map(export, jobs):
            table.append(row); print(row, flush=True)
    (a.out / "sounds.json").write_text(json.dumps(table, indent=1))
