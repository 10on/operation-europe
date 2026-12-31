import json, struct, sys, hashlib
sys.path.insert(0, str(__import__("pathlib").Path(__file__).parent))
from emu import *
mu = machine()
STATE = D + 0xC6F4
state = lambda: struct.unpack("<I", mu.mem_read(STATE, 4))[0]
def srand(s):
    mu.mem_write(STATE, struct.pack("<I", 0xDEADBEEF)); call(mu, 0x19f6, 0xca, AX=s); return state()
rand, random_ = [], []
for seed in (0, 1, 3, 0x1234, 0x7FFF, 0x8000, 0xFFFF):
    after = srand(seed); values = [call(mu, 0x19f6, 0xa2) for _ in range(20)]
    rand.append(dict(seed=seed, seeded=after, values=values, state=state()))
for seed, n in ((0, 100), (1, 2), (1, 6), (3, 101), (0x1234, 10), (0x1234, 300), (0x7FFF, 41), (0x8000, 1000), (0xFFFF, 0x7FFF), (0xFFFF, 0xFFFF), (5, 1), (5, 0)):
    srand(seed); values = [call(mu, 0x19f6, 0xd4, AX=n) for _ in range(20)]
    random_.append(dict(seed=seed, n=n, values=values, state=state()))
src = ("main.exe (SHA-256 %s) executed in Unicorn: srand 19f6:00ca, rand 19f6:00a2, random 19f6:00d4, state dword DS:0xC6F4 "
       "set to 0xDEADBEEF before srand; values are AX after each call, 'state' the dword after the last one. "
       "Not produced by the port or by the Python model.") % hashlib.sha256(exe).hexdigest()
out = Path(sys.argv[1])
rows = lambda xs: "[\n" + ",\n".join("    " + json.dumps(v) for v in xs) + "\n  ]"
out.write_text('{\n  "source": %s,\n  "rand": %s,\n  "random": %s\n}\n' % (json.dumps(src), rows(rand), rows(random_)), encoding="utf-8", newline="\n")
print(len(rand), len(random_))
