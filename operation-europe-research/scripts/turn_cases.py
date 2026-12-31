"""scripts/turn_model.py against the game's own code in Unicorn, turn after turn from the start of a campaign (hub #125).

    python scripts/turn_cases.py <campaign 1..6> <seed> <turns> [difficulty]      (from operation-europe-research/)

Both sides are the computer, nothing is shown (DS:0x5A, 0x5C = 0). After every turn all of DGROUP is compared, except the ranges in IGNORE.
"""
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "tests")]
import test_air_model as ta
import test_battle_sim as t
import turn_model as tm

STATE = 0x42, 0x2F8E                                           # what a campaign consists of; the rest of DGROUP comes from a dump of the running game
QUIET = (0, 0x4052), (0xD65, 0x1B0), (0xA8E, 0x0C), (0xA8E, 0x5C), (0xA04, 0x7F4), (0xA04, 0x46C)    # sound, pauses, palette of the hour, pictures: they return at once
# text buffers, windows, cursor, copies for the screen, lists of the battle left over from the last call
IGNORE = {*range(0xCFC6, 0xD046), *range(0xE846, 0xE946), *range(0xCA60, 0xCC20), *range(0x3EC8, 0x3EEC), *range(0xCED0, 0xCEFA), 0x2F9C, 0x2F90, 0x2F91, 0x2F98,
          *range(0xD9C6, 0xE006), *range(0xE008, 0xE224),        # map for counting (245c:1208), forces before the battle for its report (43ad:0300)
          *range(0xE668, 0xE700),                                # messages about the air force and the agents
          *range(0x3EB6, 0x3EBA), *range(0xC748, 0xC76A), *range(0xE700, 0xE704)}


class Pair:
    """The same state in the code of the game and in the model."""
    def __init__(self, campaign, seed, difficulty=2):
        self.machine = t.Machine(t.DUMPS[0])
        m = self.machine.reset()
        with tempfile.TemporaryDirectory() as d:
            file = Path(d) / "start.bin"
            subprocess.run(["node", "tools/dump-start.mjs", str(campaign), str(seed), str(file), str(difficulty)], cwd=ROOT.parent / "port", check=True)
            start = file.read_bytes()
        m[STATE[0]:STATE[1]] = start[STATE[0]:STATE[1]]
        m[0xC6F4:0xC6F8] = start[0xC6F4:0xC6F8]
        m[0x2FAC] = m[0x2FA0] = 0                              # of the battle in the dump
        exe = (ROOT / "private/game-dos-working/main.exe").read_bytes()
        self.game = tm.Game(m, exe[0x40640:0x40640 + 330])
        mc = self.machine
        mc.mu.mem_write(mc.D, bytes(m))
        if os.environ.get("NO_AIR"):                            # leaves out the air force and the agents in both
            mc.mu.mem_write((mc.base + 0xF43) * 16 + 0x1452, b"\xcb")
            mc.mu.mem_write((mc.base + 0xE8E) * 16 + 0xAE4, b"\xcb")
            self.game.air_hour = self.game.special_hour = lambda: None
        for seg, off in QUIET:
            mc.mu.mem_write((mc.base + seg) * 16 + off, b"\xcb")
        for seg, off in ta.STUBS + ta.PAINT:                    # aircraft on the screen, message windows
            mc.mu.mem_write((mc.base + seg - 0x1000) * 16 + off, b"\xcb")
        ta.patch(mc, 0x412C, 0xC, b"\xb8" + ta.EMPTY_TEXT.to_bytes(2, "little") + b"\xcb")      # texts of messages: empty
        mc.mu.mem_write(mc.base * 16 + 0x4062, b"\x90\x90")            # INT 66h, the sound driver
        mc.mu.mem_write(mc.base * 16 + 0x4066, b"\x31\xc0\xcb")          # no key pressed
        self.stack = mc.regs["SP"] - 0x800

    def turn(self):
        g, mc = self.game, self.machine
        # the main loop itself (1977:03dc) sets the pointers, runs the battle and the clock; the clock is the model's (checked in STRAT-86)
        g.now(g.m[0x2012 + g.m[0x2011]])
        mc.mu.mem_write(mc.D + 0x62, bytes(g.m[0x62:0x6E]))
        mc.call(0x2389, 0xBA8)
        data = mc.data()
        if data[0x2F8E] | data[0x2F8F]:
            mc.call(0x43AD, 0x766)
            if mc.data()[0x2FA0]:
                raise RuntimeError("a battle on the map")
            mc.call(0x3FE9, 0x1420)
            mc.call(0x4424, 0x6BE)
        clock = tm.Game(mc.data())
        clock.next_turn()
        mc.mu.mem_write(mc.D, bytes(clock.m))
        g.turn()
        g.save()
        got = clock.m
        return [a for a in range(0x10000) if got[a] != g.m[a] and a not in IGNORE and not self.stack <= a < self.stack + 0x1000]


if __name__ == "__main__":
    campaign, seed, turns, difficulty = (int(x) for x in (*sys.argv[1:4], sys.argv[4] if len(sys.argv) > 4 else 2))
    pair, begin, battles = Pair(campaign, seed, difficulty), time.time(), 0
    for k in range(turns):
        who = pair.game.m[0x2012 + pair.game.m[0x2011]]
        try:
            bad = pair.turn()
        except Exception as e:
            print("turn", k, "division", who, type(e).__name__, e)
            raise
        battles += pair.game.w(tm.BATTLE)
        if bad:
            m = pair.game.m
            print("turn", k, "division", who, "hour", m[0x47], "battle", pair.game.w(tm.BATTLE), len(bad), "different:")
            real = pair.machine.data()
            print(" ".join(f"{a:x}:{m[a]:x}/{real[a]:x}" for a in bad[:60]))
            break
    else:
        print(turns, "turns equal,", battles, "battles, date", list(pair.game.m[0x44:0x49]), f"{time.time() - begin:.0f} s, stack at {pair.stack:x}")
