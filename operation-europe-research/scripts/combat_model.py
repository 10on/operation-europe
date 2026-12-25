"""Core combat formulas of main.exe (hub #87): one shot of regiment `a` (attacker) at regiment `t` (target).

Source: Ghidra 3fe9:0588 (automatic battle) with 3fe9:022a (hit), 3fe9:0394 (fire), 3fe9:0498 (defence).
The tactical battle 3db6:0548 uses the same formulas with range and per-hex terrain; it is not modelled here.
Checked against the game's own code in Unicorn: tests/test_combat_model.py. See docs/COMBAT.md.
"""
from dataclasses import dataclass
from math import isqrt

M = 0xFFFF
WEATHER = (0, 1, 3, 7, 3, 9)          # DS:0x32D4, index = DS:0x48
SKILL = ("inf", "inf", "inf", "tanks", "arty", None, None, None)   # DS:0xBA88 by unit category


@dataclass
class Officer:
    leader: int
    bravery: int
    inf: int
    arty: int
    tanks: int
    exp: int          # +0x1B


@dataclass
class Regiment:
    cat: int          # unit type +4
    at: int           # +5
    ap: int           # +6
    defence: int      # +7
    rng: int          # +0xB
    flags: int        # +0xC
    strength: int     # regiment +3
    b9: int
    b10: int
    fatigue: int      # +0xB
    lead: bool        # +0xC bit 0
    officer: Officer  # commander of the division
    army_leader: int  # Leader of the Army Commander of this side
    human: bool

    @property
    def skill(self):
        name = SKILL[self.cat]
        return getattr(self.officer, name) if name else 0

    @property
    def quality(self):
        return (self.officer.bravery + self.skill + self.officer.exp + self.b9 + self.b10 - self.fatigue + 104) // 5


def is_night(hour):
    return hour < 5 or hour >= 20


def hit_chance(t, a, weather, terrain, night):
    s = 10 if a.officer.leader >= t.officer.leader else 5
    s += 10 if a.officer.bravery >= t.officer.bravery else 5
    s += 10 if a.officer.exp >= t.officer.exp else 5
    s += 20 if a.skill >= t.skill else 10
    s += 10 if a.b9 >= t.b9 else 5
    s += 10 if a.b10 >= t.b10 else 5
    s += 10 if a.fatigue <= t.fatigue else 5
    s += (a.rng // 2 + 1) * 5
    return s - (WEATHER[weather] + terrain) * (25 if night else 15) // 10


def fire(t, a):
    power = a.ap if t.cat == 0 else a.at
    boost = a.army_leader // 85 + 1 if a.lead else 1
    return boost * (a.quality * power // 100) * (a.rng // 2 + 1) & M


def defence(t, rng, difficulty):
    boost = t.army_leader // 70 + 1 if t.lead else 1
    return boost * (t.quality * t.defence // 100) + rng.random(1 if t.human else difficulty + 1) + 1 & M


def losses(t, a, rng, weather, terrain, hour, difficulty):
    """Losses of the target. Draws random numbers in the same order as the game."""
    night = is_night(hour)
    eff = a.strength // 10 if a.cat == 0 else a.strength
    if t is None:
        return (isqrt(a.at) * eff & M) // 100
    chance = hit_chance(t, a, weather, terrain, night) & M
    if rng.random(100) >= chance:
        return 0
    f = fire(t, a)
    d = defence(t, rng, difficulty)
    ratio = (f * 10 & M) // max(rng.random(2) + d & M, 1)
    guns = eff // 10 + 1
    cover = WEATHER[weather] // 3 + terrain // 5 + 2
    extra = rng.random(2)
    double = 2 if rng.random(6) == 0 else 1
    half = 2 if night else 1
    if t.cat in (6, 7) or t.cat == 4 and t.flags & 8:
        n = (ratio // 10 * guns & M) // 7 // half // cover
    else:
        size = t.strength // (100 if t.cat == 0 else 10) + 1
        n = ((ratio * guns & M) // half // cover * size & M) // (7 if t.cat == 0 else 70)
    return extra + n * double & M
