"""Automatic battle of main.exe (3fe9:1420) in plain Python, hub #90 / #88.

    b = Battle(dgroup)      # bytearray: 64 KB of DGROUP at the entry of 3fe9:1420
    b.run()                 # changes it in place exactly like the game: regiments, divisions, officers, city, generator

The names of the methods carry the Ghidra address of the function they repeat. Shot formulas are in combat_model.py, the
generator in game_rng.py, the rules in docs/COMBAT.md. Checked against the game's code: tests/test_battle_sim.py
(Unicorn) and artifacts/experiments/BATTLE-90-* (DOSBox-X).
"""
import combat_model as cm
import game_rng as gr

LISTS, GARRISON = 0x2FAE, 0xE946            # 2 sides x 9 division pointers; the city garrison acts as a division
CELL_X, CELL_Y, RETREAT, WINNER, COMMAND = 0x2FA2, 0x2FA3, 0x2FA6, 0x2FA7, 0x2FA8
ROUND, DESTROYED, MAP, TYPES = 0x3D9E, 0x3DA2, 0x20B6, 0x3332
DIVISIONS, DIV, MAX_STRENGTH = 0x14FC, 22, 0x3130


def is_night(hour):
    return hour < 5 or hour >= 20


def muldiv(a, b, c):
    """19f6:000a: a * b / c, signed 32-bit product, low word of the result; 0xFFFF when c == 0."""
    if c == 0:
        return 0xFFFF
    p = a * b & 0xFFFFFFFF
    return (-((2 ** 32 - p) // c) if p >= 2 ** 31 else p // c) & 0xFFFF


class Battle:
    def __init__(self, mem):
        self.m = mem
        self.rng = gr.GameRng(int.from_bytes(mem[gr.STATE_DS:gr.STATE_DS + 4], "little"))
        self.shots = []

    # memory
    def w(self, a):
        return self.m[a & 0xFFFF] | self.m[a + 1 & 0xFFFF] << 8

    def put(self, a, v):
        self.m[a & 0xFFFF], self.m[a + 1 & 0xFFFF] = v & 0xFF, v >> 8 & 0xFF

    def less(self, a, v):                                      # 19f6:0090
        self.put(a, max(self.w(a) - v, 0))

    def add_byte(self, a, v, top=99):                          # 19f6:003a
        self.m[a] = min(self.m[a] + v, top)

    def less_byte(self, a, v):                                 # 19f6:004c
        self.m[a] = max(self.m[a] - v, 0)

    def add_capped(self, a, v, top):                           # 19f6:0060
        self.put(a, min(self.w(a) + v, top))

    def chain(self, head):
        q = self.w(head)
        while q:
            yield q
            q = self.w(q)

    def slot(self, side, i):
        return self.w(LISTS + 2 * (9 * side + i))

    # facts about units
    def type(self, reg):
        return TYPES + 13 * self.m[reg + 2]

    def cat(self, reg):
        return self.m[self.type(reg) + 4]

    def side_of(self, div):                                    # 3864:001c, the bit of its first regiment
        return self.m[self.w(div) + 0xC] >> 7

    def division_of(self, reg):                                # 3864:002c
        for i in range(18):
            div = self.w(LISTS + 2 * i)
            if div and reg in self.chain(div):
                return div
        return 0

    @staticmethod
    def number(div):
        return (div - DIVISIONS) // DIV

    def group(self, div):                                      # 245c:0048
        return self.number(div) // 8 % 4

    def officer(self, test, side):
        for i in range(20):
            p = 0x29C + 0x26C * side + 31 * i
            if self.m[p + 0x12] != 0xFF and test(p):
                return p
        return 0

    def post(self, side, n):                                   # 1b73:02ee
        return self.officer(lambda p: self.m[p + 0x1E] & 7 == n, side)

    def leader(self, side, group):                             # 1b73:0334
        return self.officer(lambda p: self.m[p + 0x1C] & 4 and self.m[p + 0x1C] & 3 == group, side)

    def commander(self, reg):                                  # 3808:0064
        side, div = self.m[reg + 0xC] >> 7, self.division_of(reg)
        if self.w(COMMAND + 2 * side) or div == GARRISON:
            return self.post(side, 1)
        return self.leader(side, self.group(div))

    def regiment(self, reg):
        m, t, side = self.m, self.type(reg), self.m[reg + 0xC] >> 7
        o = self.commander(reg)
        man = cm.Officer(m[o + 0x13], m[o + 0x15], m[o + 0x18], m[o + 0x19], m[o + 0x1A], m[o + 0x1B])
        return cm.Regiment(m[t + 4], m[t + 5], m[t + 6], m[t + 7], m[t + 11], m[t + 12], self.w(reg + 3), m[reg + 9], m[reg + 10],
                           m[reg + 11], bool(m[reg + 0xC] & 1), man, m[self.post(side, 1) + 0x13], self.w(0x5E + 2 * side) != 0)

    # map
    def neighbour(self, d):                                    # 245c:0d3e
        x = self.m[CELL_X] + self.m[0x536C + d] - 1 & 0xFF
        y = self.m[CELL_Y] + self.m[0x5374 + d] - 1 & 0xFF
        return (x, y) if x < 40 and y < 40 else None

    def division_at(self, x, y):                               # 245c:011c
        if self.m[MAP + x + 40 * y] & 0x30:
            for div in range(DIVISIONS, DIVISIONS + 64 * DIV, DIV):
                if self.m[div + 0x15] & 4 and (self.m[div + 2], self.m[div + 3]) == (x, y):
                    return div
        return 0

    def city_at(self, x, y):                                   # 245c:016a
        if self.m[MAP + x + 40 * y] & 15 == 1:
            for c in range(0x1A7C, 0x1A7C + 21 * 0x44, 0x44):
                if self.m[c] and (self.m[c + 0x15], self.m[c + 0x16]) == (x, y):
                    return c
        return 0

    @property
    def here(self):
        return self.m[CELL_X], self.m[CELL_Y]

    def direction(self, div):                                  # 3808:000e: 0..7 if the division stands beside the cell, else 9
        for d in range(8):
            if self.neighbour(d) == (self.m[div + 2], self.m[div + 3]):
                return d
        return 9

    # readiness, order of the battle
    def readiness(self, reg):                                  # 3808:013e: ticks between two shots
        r = self.regiment(reg)
        cat = 3 if r.cat == 4 and r.rng < 2 else r.cat
        n = r.officer.exp // 5
        arm = self.m[0xB312 + cat]
        if arm < 3:
            n = min(n + (r.officer.inf, r.officer.arty, r.officer.tanks)[arm], 99)
        v = (10 + r.fatigue // 30 - r.b10 // 20) * (self.m[0x3DAE + cat] // 10) - n // 10
        return max(5, min(v, 255))

    def prepare(self):
        n = 0                                                  # 3fe9:1286, battle records of 10 bytes at DS:0xD0F8
        for i in range(18):
            div = self.w(LISTS + 2 * i)
            if not div:
                continue
            side = self.m[self.city_at(*self.here) + 0x43] >> 4 & 1 if div == GARRISON else self.number(div) // 32
            for q in self.chain(div):
                self.m[q + 0xC] = self.m[q + 0xC] & 0x7F | side << 7
                p = 0xD0F8 + 10 * n
                self.put(q + 7, p)
                self.m[p], self.m[p + 1], self.m[p + 5], self.m[p + 6], self.m[p + 7], self.m[p + 8] = 0, 0xFF, 0, 0, 1, 0
                n += 1
        for i in range(18):                                    # 3fe9:11b8
            div = self.w(LISTS + 2 * i)
            for q in self.chain(div) if div else ():
                self.m[self.w(q + 7) + 1] = self.readiness(q)
                self.m[q + 0xC] |= 2
        self.city_damage()
        self.tire_commanders()

    def count(self, div):                                      # 3864:009c
        return sum(1 for _ in self.chain(div)) & 0xFF

    def city_damage(self):                                     # 3fe9:1344
        city = self.city_at(*self.here)
        if not city or self.rng.random(100) > 40:
            return
        last = [0, 0]                                          # the game keeps only the last division of each side
        for side in range(2):
            i = 0
            while self.w(LISTS + 18 * side + 2 * i):
                last[side] = self.count(self.w(LISTS + 18 * side + 2 * i)); i += 1
        n = last[0] - last[1]
        if not -4 <= n <= -1:                                  # unsigned test 3fe9:13c3: all other branches are dead code
            return
        n = muldiv(7, self.rng.random(101) + 50, 100)
        self.less_byte(city + 0x23, n & 0xFF)

    def tire_commanders(self):                                 # 3673:1676
        groups = {(self.side_of(d), self.group(d)) for i in range(18) if (d := self.w(LISTS + 2 * i)) and d != GARRISON}
        cost = 3 if is_night(self.m[0x47]) else 2
        for side in range(2):
            if self.w(COMMAND + 2 * side):
                self.less_byte(self.post(side, 1) + 0x16, cost)
            else:
                for g in range(4):
                    if (side, g) in groups:
                        self.less_byte(self.leader(side, g) + 0x16, cost)

    def over(self):                                            # 3673:0d96: 0 goes on, 1 the defenders are gone, 2 the attackers
        if not any(d and (self.m[d + 2], self.m[d + 3]) == self.here for d in (self.slot(1, i) for i in range(9))):
            return 1
        return 0 if self.w(LISTS) else 2

    def run(self):                                             # 3fe9:1420, 3fe9:1184
        self.m[RETREAT] = 0xFF
        self.prepare()
        self.m[ROUND] = 0
        while self.m[ROUND] < 20:
            self.retreats()
            if self.over() or not all(self.tick() for _ in range(25)):
                self.finish()
                break
            self.m[ROUND] += 1
        else:
            self.m[WINNER] = 0xFF
            if self.m[MAP + self.here[0] + 40 * self.here[1]] & 15 == 1:
                self.garrison_back()
            self.results()
        self.m[gr.STATE_DS:gr.STATE_DS + 4] = self.rng.state.to_bytes(4, "little")
        return self

    def tick(self):                                            # 3fe9:0aba
        for side in range(2):
            for i in range(9):
                div = self.slot(side, i)
                if div and self.arrived(div) and self.w(div + 6):
                    q = self.w(div)
                    while q:                                   # 3fe9:0a7c; a destroyed regiment keeps its link
                        if not self.m[self.w(q + 7)] & 0x80 and self.m[q + 0xC] & 4:
                            self.act(q)
                            if self.over():
                                return False
                        q = self.w(q)
        return True

    def arrived(self, div):                                    # 3864:1906 with the division of its first regiment
        order, left = self.m[div + 0xE], self.m[div + 0xF]
        v = 1 if order == 0xFF else self.m[0x32F2] if left == 200 else self.m[0x32F2 + order] if left == 0 else 2
        return 6 - min(v, 6) <= self.m[ROUND]

    def act(self, q):                                          # 3fe9:0a3c
        rec = self.w(q + 7)
        if self.m[rec + 8] < self.m[rec + 1]:
            self.m[rec + 8] += 1
            return
        self.shoot(self.choose(q), q)
        if self.w(DESTROYED):
            self.remove_destroyed(self.target)

    def choose(self, q):                                       # 3fe9:097e
        enemy = int(self.side_of(self.w(LISTS)) == self.m[q + 0xC] >> 7)
        divs = []
        for i in range(9):
            d = self.slot(enemy, i)
            if not d:
                break
            divs.append(d)
        regs = list(self.chain(divs[self.rng.random(len(divs))]))
        return regs[self.rng.random(len(regs))]

    def shoot(self, t, q):                                     # 3fe9:07b6
        self.target = t
        spent = self.ammo_cost(t, q) // 3
        self.less(self.division_of(q) + 6, spent)
        T, A = self.regiment(t), self.regiment(q)
        n = cm.losses(T, A, self.rng, self.m[0x48], self.m[0x3E57], self.m[0x47], self.m[0x4B])
        self.shots.append((q, t, n))
        self.put(DESTROYED, 0)
        if n:
            before = self.w(t + 3)
            self.less(t + 3, n)
            self.lose_supplies(t, before)
            if self.w(t + 3) == 0:
                self.put(DESTROYED, 1)
                self.add_byte(q + 10, 1)
                self.add_byte(q + 9, 3)
            elif T.cat:
                r = self.rng.random(300)
                self.add_capped(t + 5, (T.skill * n & 0xFFFF) // (700 - r), self.w(MAX_STRENGTH + 2 * T.cat))
        self.m[self.w(q + 7) + 8] = 0

    def ammo_cost(self, t, q):                                 # 3808:02d6
        s = self.w(q + 3)
        if self.cat(q):
            return s & 0xFF
        return (s // (10 if self.cat(t) == 0 else 50) & 0xFF) or 1

    def lose_supplies(self, t, before):                        # 3db6:07ee, 0904, 09b8
        div, lost = self.division_of(t), before - self.w(t + 3)

        def share(field, need):
            total = sum(need(p) * (before if p == t else self.w(p + 3)) for p in self.chain(div)) & 0xFFFF
            part = muldiv(need(t) * lost & 0xFFFF, muldiv(self.w(div + field), 100, total), 100)
            self.less(div + field, part)
        fuel = lambda p: self.m[self.type(p) + 10]
        if fuel(t):
            if any(fuel(p) and self.w(p + 3) for p in self.chain(div)):
                share(8, fuel)
            else:
                self.put(div + 8, 0)
        share(6, lambda p: self.w(0x3140 + 2 * self.cat(p)))
        share(10, lambda p: self.w(0x3150 + 2 * self.cat(p)))

    def remove_destroyed(self, t):                             # 3fe9:01b6
        div, lead = self.division_of(t), self.m[t + 0xC] & 1
        self.unlink(t, div)
        if not self.m[div + 0x15] & 4:
            for f in (8, 6, 10):
                self.put(div + f, 0)
            self.leave(div)
        elif lead and div != GARRISON:                         # 3fe9:019a
            self.new_leader(div)
            if self.m[div + 0x15] & 1:
                self.staff_hit(div)

    def unlink(self, t, div):                                  # 3864:12ce
        side = self.side_of(div)
        p = div
        while self.w(p) != t:
            p = self.w(p)
        self.put(p, self.w(t))
        self.m[t + 0xC] &= 0xFB
        if self.w(div):
            return
        self.m[div + 0x15] &= 0xFB
        if div == GARRISON:
            return
        self.m[MAP + self.m[div + 2] + 40 * self.m[div + 3]] &= 0xCF
        g = side * 4 + self.group(div)
        if not any(self.m[DIVISIONS + DIV * (8 * g + i) + 0x15] & 4 for i in range(8)):
            self.m[0x784 + 17 * g] &= 0xFB

    def leave(self, div):                                      # 3864:1396
        for side in range(2):
            for i in range(9):
                if self.slot(side, i) == div:
                    for k in range(i, 8):
                        self.put(LISTS + 2 * (9 * side + k), self.slot(side, k + 1))
                    self.put(LISTS + 2 * (9 * side + 8), 0)
                    return

    def new_leader(self, div):                                 # 3beb:0132: the strongest regiment, infantry counts / 10
        size = lambda p: self.w(p + 3) // (10 if self.cat(p) == 0 else 1)
        self.m[max(self.chain(div), key=size) + 0xC] |= 1

    def staff_hit(self, div):                                  # 3fe9:000a, 0022
        side, group = self.side_of(div), self.group(div)
        self.hit_officer(lambda: self.leader(side, group), side)
        army = self.army_division(side)
        if not army or self.group(army) != group:              # no army HQ: group(0) is -2, never equal
            return
        for n in (1, 3, 2):
            self.hit_officer(lambda: self.post(side, n), side, killed=n != 1)

    def hit_officer(self, who, side, killed=True):
        r = self.rng.random(100)
        if r >= 10:
            return
        p = who()
        if not p or self.m[p + 0x1E] & 0x80 or self.m[p + 0x1E] & 8 and self.rng.random(100) < 50:
            return
        if r >= 5:
            self.m[p + 0x1E] |= 0x40
        elif killed:
            self.replace_officer(p)
        else:
            self.m[p + 0x1E] |= 0x80

    def replace_officer(self, p):                              # 1b73:048a, 0400
        m = self.m
        m[p + 0x1E] |= 0x80
        q, k = 0x5396, 0
        while True:
            m[p + k] = m[q + k]
            if not m[q + k]:
                break
            k += 1
        for f in (0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1A):
            m[p + f] = 30
        m[p + 0x1B] = 0
        side = int(m[p + 0x12] & m[0x13E] == 0)
        low, high = m[0x5392 + 2 * side], m[0x5393 + 2 * side]
        best = low
        for i in range(20):
            o = 0x29C + 0x26C * side + 31 * i
            if m[o + 0x12] != 0xFF and m[o + 0x1E] & 0x80:
                best = max(best, m[o + 0x1D])
        m[p + 0x1D] = best + 1 if high > best else self.rng.random(high - low + 1) + low & 0xFF

    def army_division(self, side):                             # 245c:0ca6, 0c46
        for g in range(4):
            if self.m[0x784 + 17 * (4 * side + g)] & 6 == 6:
                for i in range(8):
                    d = DIVISIONS + DIV * (8 * (4 * side + g) + i)
                    if self.m[d + 0x15] & 5 == 5:
                        return d
                return 0
        return 0

    # retreats
    def can_enter(self, x, y, div):                            # 3fe9:0c58
        if self.division_at(x, y):
            return False
        city = self.city_at(x, y)
        if city and self.m[city + 0x43] >> 4 & 1 != self.side_of(self.w(LISTS + 18)):
            return False
        land = self.m[MAP + x + 40 * y] & 15
        if any(self.m[0x76 + 5 * land + self.m[0xBC7E + self.cat(p)]] == 0xFF for p in self.chain(div)):
            return False
        return not self.mines(x, y, self.side_of(div))

    def mines(self, x, y, side):                               # 245c:0eb2
        return bool(self.m[MAP + x + 40 * y] & (0x40 if side == 0 else 0x80))

    def retreats(self):                                        # 3fe9:0f66
        size = [0, 0]
        for side in range(2):
            for i in range(9):
                div = self.slot(side, i)
                if div:
                    if self.w(div + 6) == 0 and self.rng.random(100) < 30:
                        self.retreat(div)
                    size[side] = size[side] + self.count(div) & 0xFF
            if size[side] == 0:
                return
        weak = int(size[0] > size[1])
        if max(size) // min(size) > 5:
            for i in range(9):
                div = self.slot(weak, i)
                if div and div != GARRISON and self.number(div) % 8 not in (6, 7) and self.rng.random(100) < 20:
                    self.retreat(div)
                    if self.over():
                        return
        for side in range(2):
            for i in range(9):
                div = self.slot(side, i)
                if div and div != GARRISON and self.number(div) % 8 in (6, 7):
                    chance = 20
                    for d in range(8):
                        cell = self.neighbour(d)
                        if cell and self.can_enter(*cell, div):
                            chance += 10
                    if self.rng.random(100) < chance:
                        self.retreat(div)
                        if self.over():
                            return

    def retreat(self, div):                                    # 3fe9:0da8
        if self.direction(div) == 9 and div != GARRISON:
            side = self.side_of(div)
            for d in range(8):
                cell = self.neighbour(d)
                if not cell or not self.can_enter(*cell, div):
                    continue
                if not self.mines(*cell, 1):
                    self.m[RETREAT] = d
                elif not self.mines(*cell, side):
                    self.minefield(cell, div)
                    return
            if self.m[RETREAT] != 0xFF:
                self.leave(div)
        if self.direction(div) != 9:
            self.leave(div)
        if div == GARRISON:
            city = self.city_at(*self.here)
            r = self.rng.random(self.count(div) * 10 + 41)
            for f in (0x19, 0x1B, 0x17):
                self.less(city + f, muldiv(self.w(city + f), r, 100))
            for i in range(6):
                self.put(city + 0x26 + 5 * i, 0)
            self.leave(div)

    def minefield(self, cell, div):                            # 3fe9:0d24, 08a6
        regs = list(self.chain(div))
        t = regs[self.rng.random(len(regs))]
        before = self.w(t + 3)
        n = sum(self.rng.random(100) < 10 for _ in range(before))
        self.put(DESTROYED, 0)
        if n:
            self.less(t + 3, n)
            self.lose_supplies(t, before)
            if self.w(t + 3) == 0:
                self.put(t + 5, 0)
                self.put(DESTROYED, 1)
            elif self.cat(t):
                self.add_capped(t + 5, self.rng.random(n >> 1), self.w(MAX_STRENGTH + 2 * self.cat(t)))
        self.m[self.w(t + 7) + 8] = 0
        if self.w(DESTROYED):
            self.remove_destroyed(t)
        self.m[MAP + cell[0] + 40 * cell[1]] |= 0x40 if self.side_of(div) == 0 else 0x80

    # the end
    def finish(self):                                          # 3fe9:0b56
        end, (x, y) = self.over(), self.here
        in_city = self.m[MAP + x + 40 * y] & 15 == 1
        if end == 1:
            self.m[WINNER] = self.side_of(self.w(LISTS))
            if in_city:
                city = self.city_at(x, y)
                if any(self.w(city + 0x26 + 5 * i) for i in range(6)):
                    self.m[WINNER] = 0xFF
                else:
                    self.m[city + 0x43] ^= 0x10
                    for side in range(2):                      # 290a:06d2
                        if self.w(0x5E + 2 * side) != 1 and self.w(0x2052 + 0x2A * side):
                            for g in range(4):
                                self.m[0x784 + 17 * (4 * side + g)] |= 0x10
        if end == 2:
            self.m[WINNER] = self.side_of(self.w(LISTS + 18) or self.w(LISTS + 20))
            if in_city:
                self.garrison_back()
        self.results()

    def garrison_back(self):                                   # 3673:0ff8
        if self.w(LISTS + 18) != GARRISON:
            return
        city = self.city_at(*self.here)
        self.put(city + 0x19, self.w(city + 0x19) + self.w(GARRISON + 8))
        self.put(city + 0x17, self.w(city + 0x17) + self.w(GARRISON + 6))
        for q in self.chain(GARRISON):
            left, top = self.w(q + 3), self.w(MAX_STRENGTH + 2 * self.cat(q))
            for i in range(6):
                p = city + 0x25 + 5 * i
                if self.m[p] == self.m[q + 2]:
                    n = min(left, top * 3 - self.w(p + 1) & 0xFFFF)
                    self.put(p + 1, self.w(p + 1) + n)
                    left -= n
                    self.add_capped(p + 3, self.w(q + 5), top)
                    if left == 0:
                        break

    def results(self):                                         # 3673:1128, 1234
        night, m = is_night(self.m[0x47]), self.m
        for i in range(18):
            div = self.w(LISTS + 2 * i)
            for q in self.chain(div) if div else ():
                if m[WINNER] != 0xFF:
                    if self.side_of(div) == m[WINNER]:
                        self.add_byte(q + 9, 1)
                    else:
                        self.less_byte(q + 9, 1)
                if night:
                    self.less_byte(q + 9, 1)
                self.add_byte(q + 10, 1)
                r = self.rng.random(m[ROUND] + 1)
                self.add_byte(q + 11, min(r + 5, 10) if night else min(r, 5))
        for i in range(18):
            div = self.w(LISTS + 2 * i)
            for q in self.chain(div) if div else ():
                self.put(q + 7, 0)
