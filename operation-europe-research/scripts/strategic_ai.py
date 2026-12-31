"""The computer's strategic decisions in main.exe (hub #95-#101) on a DGROUP image. Rules and call map: docs/STRATEGIC_AI.md.

    a = Commander(dgroup)      # the division whose turn it is: DS:0x62..0x74
    a.orders()                 # everything between the start of its turn and the execution of its order (2389:0ba8)
    a.headquarters_turn()      # 290a:0724 and 2ac2:15f4: only the division of the Army Commander
    a.army_turn()              # 2389:0b0e: only the headquarters division of an army
    a.division_turn()          # 2389:0b4c, 29df:0db2: True when there is an order to execute
"""
import battle_sim as bs
import movement_model as mm
import strategy_model as st

CITIES = range(0x1A7C, 0x1A7C + 21 * 68, 68)
ATTACK, HOLD_CITY, HOLD_POINT, FREE = 0, 1, 2, 0xFF            # kinds of goals of an army
GO, ATTACK_CITY, FIGHT, DEFEND, MINES, SWEEP, BRIDGE, SUPPLY_AT_CITY, SUPPLY_DIVISION, FOLLOW = 0, 1, 2, 3, 4, 5, 6, 8, 9, 12     # kinds of orders


def far(x, y, a, b):                                           # 27c4:1424
    return max(abs(x - a), abs(y - b))


class Commander(mm.Incidents):
    side = property(lambda s: s.m[0x62])
    group = property(lambda s: s.m[0x66])
    me = property(lambda s: s.w(0x6C))
    army = property(lambda s: s.w(0x68))
    staff = property(lambda s: s.w(0x64))                      # record of the side, DS:0x21A + 65 * side

    @property
    def hard(self):                                            # the computer at difficulty 3 and more sees everything
        return self.w(0x5E + 2 * self.side) == 0 and self.m[0x4B] > 2

    def cell(self, a):
        return self.m[a + 2], self.m[a + 3]

    def town(self, c):
        return self.m[c + 0x15], self.m[c + 0x16]

    def priorities(self):
        return [self.w(0x2052 + 2 * (21 * self.side + i)) for i in range(21)]

    def army_divisions(self, group):
        first = bs.DIVISIONS + bs.DIV * 8 * (4 * self.side + group)
        return [first + bs.DIV * k for k in range(8)]

    def side_divisions(self, side):
        return [bs.DIVISIONS + bs.DIV * (32 * side + k) for k in range(32)]

    def alive(self, d):
        return self.m[d + 0x15] & 4

    def goals(self, group):
        """Records (x, y, kind) of four goals of an army."""
        a = 0x774 + 17 * (4 * self.side + group)
        return [a + 4 * i for i in range(4)]

    def give(self, div, kind, target=None, cell=(0, 0)):       # 245c:024c without a postponed order
        self.clear_orders(div, 2)
        if target:
            self.put(div + 0xC, target)
        else:
            self.m[div + 0xC], self.m[div + 0xD] = cell
        self.m[div + 0xE], self.m[div + 0xF] = kind, 0xFF

    def orders(self):
        """2389:0ba8 after the hourly part, for a division on the map."""
        if self.alive(self.me):
            if self.army_division(self.side) == self.me:
                self.headquarters_turn()
            if self.headquarters_of(self.side, self.group) == self.me:
                self.army_turn()
            return self.division_turn()
        return False

    # the Army Commander
    def headquarters_turn(self):
        self.rank_cities()
        if self.w(0x5E + 2 * self.side) == 0:
            for g in range(4):                                 # 2ac2:15c0: divisions of all armies may act on their own
                if self.m[0x784 + 17 * (4 * self.side + g)] & 4:
                    self.m[0x784 + 17 * (4 * self.side + g)] |= 8
            self.officers_posts()
            self.name_headquarters()
            self.reserves()
            self.refill()
            self.ask()
            self.air()
            self.spies()

    def rank_cities(self):                                     # 290a:0724, 0132, 000c
        s, before = self.side, self.priorities()
        attack = self.m[0x140 + s] == 1
        power = lambda c: self.signed(0x26F6 + 2 * (self.m[c + 0x15] // 4 + 10 * (self.m[c + 0x16] // 4)))
        size = lambda c: self.m[c + 0x43] & 15
        order = []
        # the attacker: threatened own cities, enemy cities in own zone, enemy cities, quiet own cities; the defender begins with own cities
        groups = ((s, 1 - s), (1 - s, s), (1 - s, 1 - s), (s, s)) if attack else ((s, s), (s, 1 - s), (1 - s, s), (1 - s, 1 - s))
        for owner, zone in groups:
            start, up = len(order), owner == 0                 # the most dangerous first: least own power, most enemy power last
            for c in CITIES:
                if self.m[c] and self.owner(c) == owner and self.zone(*self.town(c)) == zone:
                    new, i = c, start
                    while i < len(order):
                        old = order[i]
                        if (power(old) > power(new) if up else power(old) < power(new)) and (not self.hard or size(old) <= size(new)):
                            order[i], new = new, old
                        i += 1
                    order.append(new)
        for i in range(21):
            self.put(0x2052 + 2 * (21 * s + i), order[i] if i < len(order) else 0)
        if attack and self.w(0x5E + 2 * s) == 0 and self.priorities() != before and order:
            for g in range(4):                                 # 290a:06d2: all armies choose their goals again
                self.m[0x784 + 17 * (4 * s + g)] |= 0x10

    def signed(self, a):
        v = self.w(a)
        return v - 0x10000 if v & 0x8000 else v

    def officers_posts(self):                                  # 2ac2:0c3c: ill officers are replaced by the best free ones
        m, first = self.m, 0x29C + 0x26C * self.side
        weak = lambda p: m[p + 0x1E] & 0xC0 or m[p + 0x16] < 30
        busy = lambda p: m[p + 0x1E] & 7 or m[p + 0x1C] & 4
        for p in range(first, first + 20 * 31, 31):
            if m[p + 0x12] == 0xFF or busy(p) and not (weak(p) and self.substitute(p, weak, busy)):
                continue
            if not m[p + 0x1E] & 0x80 and weak(p):
                m[p + 0x1C] = 3 << 3                           # rests for three days

    def substitute(self, p, weak, busy):                       # 2ac2:0bae, 0af6, 0ac8
        m, first = self.m, 0x29C + 0x26C * self.side
        score = lambda q: 2 * m[q + 0x1B] + sum(m[q + k] for k in (0x13, 0x14, 0x15, 0x16, 0x18, 0x19, 0x1A))
        for q in sorted((q for q in range(first, first + 20 * 31, 31) if m[q + 0x12] != 0xFF), key=lambda q: -score(q)):
            if not busy(q) and not m[q + 0x1C] >> 3 and not weak(q):
                m[q + 0x1C] |= m[p + 0x1C] & 7
                m[q + 0x1E] |= m[p + 0x1E] & 7
                m[p + 0x1E] &= 0xF8
                m[p + 0x1C] = 0
                return True
        return False

    def name_headquarters(self):                               # 2ac2:153a: the first division of every army
        for g in range(4):
            if self.m[0x784 + 17 * (4 * self.side + g)] & 4:
                units = self.army_divisions(g)
                first = next((d for d in units if self.alive(d)), None)
                for d in units:
                    self.m[d + 0x15] = self.m[d + 0x15] & 0xFE | (d == first)

    # air force
    def cells(self, x, y):
        return self.around_cell(x, y)

    def air(self):                                             # 2ac2:08f8: from 8:00 to 16:59
        if 8 <= self.m[0x47] <= 16:
            self.strike()
            may = self.m[0x56 + self.side]
            if may & 0x10:
                self.airborne()
            if may & 8:
                self.air_supply()

    def strike(self):                                          # 2ac2:002a
        a, s = self.staff, self.side
        if self.rng.random(6) or not self.w(a + 0xC):
            return
        at = self.strike_target()
        if at:
            self.m[a + 0x23], self.m[a + 0x24] = at
            self.put(a + 0x25, min(self.w(a + 0xC), self.rng.random(11) + 10))
            self.m[a + 0x27], self.m[a + 0x28] = 1, 7

    def strike_target(self):
        s, rnd = self.side, self.rng.random
        enemy = lambda c: self.side_at(*c) == 1 - s and self.seen(self.division_at(*c))
        for city in self.priorities():
            if city and self.m[city]:
                for c in self.cells(*self.town(city)):
                    if self.owner(city) == s:                  # a seen enemy beside an own city
                        if enemy(c) and rnd(2) == 0:
                            return c
                    elif self.side_at(*c) == s and self.under_control(self.division_at(*c)) and rnd(4) == 0:
                        return self.town(city)                 # an enemy city with an own division beside it
        for d in self.side_divisions(s):
            if self.alive(d):
                for c in self.cells(*self.cell(d)):
                    if enemy(c) and rnd(8) == 0:
                        return c
        return None

    def transports(self):                                      # 2ac2:0004
        a = self.staff
        return max(self.w(a + 0xE) - (self.w(a + 0x39) + self.w(a + 0x2D) & 0xFFFF), 0)

    def airborne(self):                                        # 2ac2:03e2
        m, a, s, rnd = self.m, self.staff, self.side, self.rng.random
        squares = sum(self.signed(0x26F6 + 2 * i) > 0 if s == 0 else self.signed(0x26F6 + 2 * i) < 0 for i in range(100))
        if squares > rnd(100) or rnd(12) == 0:                 # the more of the map is own, the rarer
            return
        self.put(a + 0x2D, 0)
        men = self.w(a + 0x14)
        kind = next((i for i in range(0x9E) if m[0x3332 + 13 * i + 12] & 1 and m[0x3332 + 13 * i + 2] & m[0x13E + s]), None)
        planes = self.transports() if men and kind is not None else 0
        if not planes:
            return
        city = next((c for c in self.priorities() if c and self.owner(c) != s and self.zone(*self.town(c)) != s), 0)
        if not city or not self.landing(a, city):
            return
        units, battalions = self.free_units(), None
        if units:
            battalions = self.free_battalions()
        if not battalions:
            return
        div = units[rnd(len(units))]
        most, i, left, free = m[0x3128 + self.number(div) % 8], 0, men, planes
        while i == 0 or left and free and i < most and i < len(battalions) and rnd(4):
            q = battalions[i]
            m[q + 12], m[q + 2] = 0x10, kind
            n = min(min(free, 33) * 30, self.w(a + 0x14))      # not `left`: the last battalion may be too strong
            self.put(q + 3, n); self.put(q + 5, 0)
            left, free, i = left - n & 0xFFFF, free - n // 30 & 0xFFFF, i + 1
        m[battalions[0] + 12] |= 1
        m[div + 0x15] = 0x10
        self.put(a + 0x2B, men - left & 0xFFFF); self.put(a + 0x2D, planes - free & 0xFFFF)
        r = rnd(5)
        m[a + 0x2F], m[a + 0x30] = r + 1, r + 7

    def landing(self, a, city):                                # 2ac2:0316: five tries within three cells of the city
        m = self.m
        for _ in range(5):
            m[a + 0x29] = self.rng.random(7) + m[city + 0x15] & 0xFF
            m[a + 0x2A] = self.rng.random(7) + m[city + 0x16] & 0xFF
            self.less_byte(a + 0x29, 3); self.less_byte(a + 0x2A, 3)
            x, y = m[a + 0x29], m[a + 0x2A]
            if x < 40 and y < 40 and self.land(x, y) not in (0, 1, 5, 6, 8, 10) and not self.mines(x, y, self.side) and self.side_at(x, y) == 0xFF:
                return True
        return False

    def free_units(self):                                      # 245c:154e with 0x10
        out = []
        for g in range(4):
            if self.m[0x784 + 17 * (4 * self.side + g)] & 4:
                for k, d in enumerate(self.army_divisions(g)):
                    if not self.m[d + 0x15] & 0x4C and k < 6:
                        self.put(d, 0)
                        self.m[d + 2] = self.m[d + 3] = 0xFF
                        self.clear_orders(d, 3)
                        self.m[d + 0x15] = 0
                        out.append(d)
        return out

    def free_battalions(self):                                 # 245c:14d2 with 0x10
        out = []
        for q in range(0x7FC + 0x680 * self.side, 0x7FC + 0x680 * (self.side + 1), 13):
            if not self.m[q + 12] & 0x2C:
                self.put(q, 0); self.put(q + 3, 0)
                self.m[q + 9:q + 13] = bytes(4)
                out.append(q)
        return out

    def air_supply(self):                                      # 2ac2:07a8
        if self.rng.random(12):
            return
        a, t = self.staff, self.staff + 0x31
        self.put(t + 8, 0)
        planes = left = self.transports()
        if not planes:
            return
        worst, city, div = 999, 0, 0
        for c in self.priorities():                            # 2ac2:0628
            if c and self.m[c] and self.city_in_touch(c) and self.owner(c) == self.side:
                for have, need in zip((self.w(c + 0x17 + 2 * i) for i in range(3)), self.garrison_need(c)):
                    p = bs.muldiv(have, 100, need) if need else 0xFFFF
                    if p < worst:
                        worst, city = p, c
        if worst >= 20:
            city, worst = 0, 999
            for d in self.side_divisions(self.side):           # 2ac2:06ee
                if self.alive(d) and self.under_control(d):
                    for have, need in zip((self.w(d + 6 + 2 * i) for i in range(3)), self.need(d)):
                        p = bs.muldiv(have, 100, need) if need else 0xFFFF
                        if p < worst:
                            worst, div = p, d
            if worst >= 20:
                return
        at = self.town(city) if city else self.cell(div)
        self.m[t], self.m[t + 1] = at
        for i in range(3):
            lack = (60000 - self.w(city + 0x17 + 2 * i) if city else self.need(div)[i] - self.w(div + 6 + 2 * i)) & 0xFFFF
            want = min(lack, 30000) << 1
            store = self.w(a + 2 * i) // 3000
            left -= min(want // 3000, store, left, 20)
            self.put(t + 2 + 2 * i, store * 3000)              # a bug of the game: the whole store, not what the planes can carry
        if div:
            self.give(div, 0xFF, cell=at)
        self.put(t + 8, planes - min(left, planes))
        self.m[t + 10], self.m[t + 11] = 1, 7

    def garrison_need(self, c):                                # 245c:08fc
        need = [0, 0, 0]
        for q in range(c + 0x25, c + 0x43, 5):
            n = self.w(q + 1)
            if n:
                t = 0x3332 + 13 * self.m[q]
                k = 2 * self.m[t + 4]
                need = [min(v + (b * n & 0xFFFF), 60000) for v, b in zip(need, (self.w(0x3140 + k), self.m[t + 10], self.w(0x3150 + k)))]
        return need

    def spies(self):                                           # 2ac2:0a5a: the mission of the agents
        a, rnd = self.staff + 0x3D, self.rng.random
        if self.m[a + 2] != 0xFF:
            return
        kind, target = rnd(8), 0
        if kind in (0, 2, 3, 6):                               # against a city, 2ac2:0998
            for c in self.priorities():
                if c and self.owner(c) != self.side and (not target or rnd(3) == 0):
                    target = c
        else:                                                  # against a seen division, 2ac2:09f8
            for d in self.side_divisions(1 - self.side):
                if self.alive(d) and self.seen(d) and (not target or rnd(8) == 0):
                    target = d
        if target:
            self.put(a, target)
            self.m[a + 2], self.m[a + 3] = kind, 6

    # the commander of an army
    def army_turn(self):                                       # 2389:0b0e
        for g in self.goals(self.group):                       # 2389:0a20: reached and lost goals are struck out
            if self.m[g + 2] in (ATTACK, HOLD_CITY):
                c = self.city_at(self.m[g], self.m[g + 1])
                if not c or (self.owner(c) == self.side) == (self.m[g + 2] == ATTACK):
                    self.m[g + 2] = FREE
        if self.w(0x5E + 2 * self.side) == 0 and self.under_control(self.headquarters_of(self.side, self.group)) and any(self.priorities()):
            if self.m[self.army + 0x10] & 0x10 or all(self.m[g + 2] == FREE for g in self.goals(self.group)):
                self.choose_goals()

    def centre(self, group):                                   # 2983:000a
        at = [self.cell(d) for d in self.army_divisions(group) if self.alive(d)]
        return (sum(x for x, _ in at) // len(at), sum(y for _, y in at) // len(at)) if at else (20, 20)

    def men_for(self, c):                                      # 2983:00f8, 29df:09a4: divisions a city takes
        return ((self.m[c + 0x43] & 15) >> 1) + 1

    def able(self, group, city):                               # 2983:0102: enough battle divisions for one goal more
        need = self.men_for(city)
        for g in self.goals(group):
            if self.m[g + 2] != FREE:
                c = self.city_at(self.m[g], self.m[g + 1])
                need += self.men_for(c) if c else 0
        return sum(bool(self.alive(d)) for d in self.army_divisions(group)[:6]) >= need & 0xFF

    def choose_goals(self):                                    # 2983:04ca
        m, mine = self.m, self.goals(self.group)
        old = [tuple(m[g:g + 3]) for g in mine]
        for g in mine:
            m[g + 2] = FREE
        count = 0
        for city in self.priorities():                         # 2983:023a
            if count == 4:
                break
            if not city or any(m[g + 2] != FREE and self.city_at(m[g], m[g + 1]) == city for a in range(4) for g in self.goals(a)):
                continue
            best, near = None, 0xFF
            for a in range(4):
                if m[0x784 + 17 * (4 * self.side + a)] & 4 and self.able(a, city):
                    d = far(*self.town(city), *self.centre(a))
                    if d < near:
                        best, near = a, d
            if best == self.group:                             # a city nearer to another army is left to it
                m[mine[count]], m[mine[count] + 1] = self.town(city)
                m[mine[count] + 2] = HOLD_CITY if self.owner(city) == self.side else ATTACK
                count += 1
        if not count:
            self.hold_point(mine[0])
        new = [tuple(m[g:g + 3]) for g in mine]
        places = {o[:2] for o in old if o[2] != FREE}
        if any(n[2] != FREE and n[:2] not in places for n in new):
            for k, d in enumerate(self.army_divisions(self.group)):
                if self.under_control(d) and (k < 6 or m[d + 0xE] == FOLLOW):
                    self.clear_orders(d, 3)
            m[self.army + 0x10] &= 0xEF

    def hold_point(self, goal):                                # 2983:0360: a point in the quarter of the map beside its own one
        taken = set()
        for g in range(4):
            if self.m[0x784 + 17 * (4 * self.side + g)] & 4 and g != self.group:
                x, y = self.centre(g)
                taken.add((x // 20, y // 20))
        x, y = self.centre(self.group)
        a, b = x // 20 ^ 1, y // 20
        if (a, b) in taken:
            a, b = a ^ 1, b ^ 1
            if (a, b) in taken:
                return
        for _ in range(100):
            x = self.rng.random(20) + 20 * (a & 1)
            y = self.rng.random(20) + 20 * (b & 1)
            if self.land(x, y) not in (0, 1, 5):
                self.m[goal], self.m[goal + 1], self.m[goal + 2] = x, y, HOLD_POINT
                return

    # a division
    def division_turn(self):                                   # 2389:0b4c
        if self.under_control(self.me):
            if self.m[self.me + 0xE] != 0xFF:
                return True
            if self.m[self.army + 0x10] & 8 and any(self.m[g + 2] != FREE for g in self.goals(self.group)):
                self.decide()
        return False

    def decide(self):                                          # 29df:0db2
        if self.mean(self.me, 11) >= self.rng.random(10) + 80:
            return                                             # too tired
        k = self.m[0x6A]
        if not (self.engineers() if k == 6 else self.suppliers() if k == 7 else self.go_for_supplies() or self.go_to_goal() or self.attack()):
            chief = self.headquarters_of(self.side, self.group)
            if chief != self.me:
                self.give(self.me, FOLLOW, target=chief)

    def spare(self, c):                                        # 19df:0558
        return any(self.w(c + 0x17 + 2 * i) > self.w(c + 0x1D + 2 * i) for i in range(3))

    def lacks(self, c):                                        # 19df:0578
        return any(self.w(c + 0x17 + 2 * i) < self.w(c + 0x1D + 2 * i) for i in range(3))

    def nearest_city(self, test):                              # 29df:0598
        near, best = 0xFF, 0
        for c in CITIES:
            if self.m[c] and self.owner(c) == self.side and self.city_in_touch(c) and test(c):
                d = far(*self.town(c), *self.cell(self.me))
                if d < near:
                    near, best = d, c
        return best

    def is_goal(self, city):                                   # 29df:086a
        return any(self.m[g + 2] != FREE and self.city_at(self.m[g], self.m[g + 1]) == city for g in self.goals(self.group))

    def go_for_supplies(self):                                 # 29df:08ca: less than 20 % of something: a goal city with stocks
        if all(self.w(self.me + 6 + 2 * i) >= bs.muldiv(n, 20, 100) for i, n in enumerate(self.need(self.me))):
            return False
        city, kind = self.nearest_city(self.spare), SUPPLY_AT_CITY
        if not (city and self.is_goal(city)):
            kind = ATTACK_CITY                                 # stocks are taken from the enemy
            city = next((c for c in CITIES if self.owner(c) != self.side and any(self.w(c + 0x17 + 2 * i) for i in range(3)) and self.is_goal(c)), 0)
        if city:
            self.give(self.me, kind, cell=self.town(city))
        return bool(city)

    def go_to_goal(self):                                      # 29df:0a44
        m, hold = self.m, None
        for g in self.goals(self.group):
            if m[g + 2] == FREE:
                continue
            if m[g + 2] == HOLD_POINT:
                hold = m[g], m[g + 1]
                continue
            city = self.city_at(m[g], m[g + 1])
            units = self.army_divisions(self.group)[:6]
            sent = sum(1 for d in units if self.alive(d) and m[d + 0xE] != 0xFF and self.city_at(m[d + 0xC], m[d + 0xD]) == city)
            if sent < self.men_for(city):                      # 29df:09ae
                near, best = 0xFF, None
                for k, d in enumerate(units):
                    if self.alive(d) and m[d + 0xE] == 0xFF:
                        n = far(*self.town(city), *self.cell(d))
                        if n < near:
                            near, best = n, k
                if best == m[0x6A]:
                    self.give(self.me, ATTACK_CITY if m[g + 2] == ATTACK else DEFEND, cell=self.town(city))
                    return True
        if hold and hold != self.cell(self.me):
            self.give(self.me, GO, cell=hold)
            return True
        return False

    def attack(self):                                          # 29df:0bb6
        known = lambda d: self.seen(d) or self.hard
        near, enemy = 0xFF, 0
        for d in self.side_divisions(1 - self.side):           # the nearest known enemy inside the own zone
            if self.alive(d) and known(d) and self.zone(*self.cell(d)) == self.side:
                n = far(*self.cell(self.me), *self.cell(d))
                if n < near:
                    near, enemy = n, d
        if enemy:
            near, who = 0xFF, 0
            for d in self.side_divisions(self.side):           # only the nearest free division of the side goes
                if self.alive(d) and self.m[d + 0xE] == 0xFF:
                    n = far(*self.cell(enemy), *self.cell(d))
                    if n < near:
                        near, who = n, d
            if who == self.me:
                self.give(self.me, FIGHT, target=enemy)
                return True
        for g in self.goals(self.group):                       # a known enemy beside a goal
            if self.m[g + 2] != FREE:
                for c in self.cells(self.m[g], self.m[g + 1]):
                    d = self.division_at(*c)
                    if d and self.number(d) // 32 != self.side and known(d):
                        self.give(self.me, FIGHT, target=d)
                        return True
        return False

    def suppliers(self):                                       # 29df:074c: the Supply division
        source = self.nearest_city(self.spare)
        if self.poorer(self.me, (10, 10, 10)):
            city = source
        else:
            near, best = 0xFF, 0                               # 29df:06aa: the nearest division of the army below the average of the side
            part = self.side_percent(self.side)
            for d in self.army_divisions(self.group):
                if self.alive(d) and d != self.me and self.in_touch(d):
                    n = far(*self.cell(self.me), *self.cell(d))
                    if self.poorer(d, part) and n < near:
                        near, best = n, d
            if best:
                self.give(self.me, SUPPLY_DIVISION, target=best)
                return True
            city = self.nearest_city(self.lacks) or source
        if city:
            self.give(self.me, SUPPLY_AT_CITY, cell=self.town(city))
        return bool(city)

    def poorer(self, div, part):                               # 29df:063a
        return any((bs.muldiv(self.w(div + 6 + 2 * i), 100, n) if n else 0xFFFF) < p for i, (n, p) in enumerate(zip(self.need(div), part)))

    def engineers(self):                                       # 29df:03de
        slot = mm.QUEUE + 2 * (4 * self.side + self.group)
        stuck = self.w(slot)
        if stuck:
            self.put(slot, 0)
            if self.open_way(stuck):
                return True
        if self.open_way(self.army_divisions(self.group)[self.rng.random(8)]):
            return True
        for g in self.goals(self.group):                       # mines around own cities
            if self.m[g + 2] == HOLD_CITY:
                city = self.city_at(self.m[g], self.m[g + 1])
                for _ in range(10):
                    x = max((self.rng.random(7) + self.m[city + 0x15] & 0xFF) - 3, 0)
                    y = max((self.rng.random(7) + self.m[city + 0x16] & 0xFF) - 3, 0)
                    if x < 40 and y < 40 and self.land(x, y) not in (0, 1, 5, 10) and not self.mines(x, y, self.side) and (x, y) != self.cell(self.me):
                        self.give(self.me, MINES, cell=(x, y))
                        return True
        return False

    def open_way(self, div):                                   # 29df:033a: the first minefield or river on the way of a division
        if not self.alive(div):
            return False
        kind, goal = self.m[div + 0xE], self.target(div)
        if kind > 13 or goal[0] >= 40 or goal[1] >= 40 or kind in (1, 8, 10) and not self.city_at(*goal):
            return False
        if kind in (2, 9, 11, 12) and not self.alive(self.w(div + 0xC)):
            return False
        start = at = self.cell(div)
        self.dist = {goal: 0}
        self.free_field(div, goal, start)
        near = abs(at[0] - goal[0]), abs(at[1] - goal[1])      # 29df:021e
        while at != goal:
            best, cell = 0xFFFF, at
            for c in self.around_cell(*at):
                v = self.dist.get(c, 0xFFFF)
                if v < best or v == best and abs(c[0] - goal[0]) <= near[0] and abs(c[1] - goal[1]) <= near[1]:
                    best, cell = v, c
            at = cell
            if self.mines(*at, self.side):
                self.give(self.me, SWEEP, cell=at)
                return True
            if self.land(*at) == 5:
                self.give(self.me, BRIDGE, cell=at)
                return True
        return False

    def free_field(self, div, goal, start):                    # 29df:006e: like 42e6:00d8, but rivers cost as bridges, mines and units are ignored
        f, queue, i = self.dist, [goal], 0
        while i < len(queue):
            for c in self.around_cell(*queue[i]):
                if not self.land(*c):
                    continue
                if c == start:
                    return
                if c not in f:
                    land = self.land(*c)
                    cost = max([self.m[0x76 + 5 * (10 if land == 5 else land) + self.m[0x850A + self.cat(q)]] for q in self.chain(div)] or [0])
                    if cost != 0xFF:
                        f[c] = cost + f[queue[i]]
                        k = len(queue)
                        while f[c] < f[queue[k - 1]]:
                            k -= 1
                        queue.insert(k, c)
            i += 1
