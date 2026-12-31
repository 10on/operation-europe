"""Functions of main.exe run in Unicorn for the reference values of port/tests: gen_rng.py OUT, gen_combat.py OUT (#133, #134)."""
import struct
from pathlib import Path
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16
from unicorn import x86_const as x
ROOT = Path(__file__).resolve().parents[2]
exe = (ROOT / "private/game-dos-working/main.exe").read_bytes()
nrel, hdr, table = (struct.unpack_from("<H", exe, o)[0] for o in (6, 8, 24)); hdr *= 16
base, stop = 0x1000, 0x500
img = bytearray(exe[hdr:])
for k in range(nrel):
    off, seg = struct.unpack_from("<HH", exe, table + 4 * k)
    at = seg * 16 + off
    struct.pack_into("<H", img, at, struct.unpack_from("<H", img, at)[0] + base & 0xFFFF)
ds = base + 0x4712; D = ds * 16
def machine():
    mu = Uc(UC_ARCH_X86, UC_MODE_16); mu.mem_map(0, 0x110000); mu.mem_write(base * 16, bytes(img)); return mu
def call(mu, seg, off, **regs):
    sp = 0xFE00
    for k, v in {"DS": ds, "SS": ds, "ES": ds, "SP": sp, **regs}.items():
        mu.reg_write(getattr(x, "UC_X86_REG_" + k), v)
    mu.mem_write(D + sp, struct.pack("<HH", stop, 0))
    cs = base + seg - 0x1000
    mu.reg_write(x.UC_X86_REG_CS, cs)
    mu.emu_start(cs * 16 + off, stop, count=200000)
    assert mu.reg_read(x.UC_X86_REG_CS) * 16 + mu.reg_read(x.UC_X86_REG_IP) == stop
    return mu.reg_read(x.UC_X86_REG_AX)
