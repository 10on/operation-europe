"""Supply of main.exe in plain Python (hub #91): works on a DGROUP image like battle_sim.py. Rules: docs/SUPPLY.md.

    s = Supply(dgroup)
    s.upkeep()              # 21e5:0606, every hour: food, fatigue, morale, radio, encirclement
    s.day_income()          # 1e47:003a, 00:00: stores of both sides
    s.move_fuel(div)        # 42e6:02e4, one hex
    s.transfer(div, city)   # 41f4:0bda / 0b22, computer's division takes supplies from a city / fills another division
"""
import battle_sim as bs

ORDER_REST, ORDER_ATTACK_CITY, ORDER_ATTACK_DIV = 13, 1, 2


class Supply(bs.Battle):
    def skill_level(self, side):
        """Difficulty of a player's side; 2 for the computer."""
        return self.m[0x4B] if self.w(0x5E + 2 * side) == 1 else 2

    def divisions(self):
        for n in range(64):
            div = bs.DIVISIONS + bs.DIV * n
            if self.m[div + 0x15] & 4:
                yield n, div

    def around(self, div):
        for d in range(8):
            x = self.m[div + 2] + self.m[0x536C + d] - 1 & 0xFF
            y = self.m[div + 3] + self.m[0x5374 + d] - 1 & 0xFF
            if x < 40 and y < 40:
                yield x, y

    def owner(self, city):                                     # 245c:01b8
        return self.m[city + 0x43] >> 4 & 1

    def side_at(self, x, y):                                   # 245c:0e42
        b = self.m[bs.MAP + x + 40 * y]
        return 0xFF if not b & 0x30 else int(not b & 0x10)

    def land(self, x, y):
        return self.m[bs.MAP + x + 40 * y] & 15

    def mean(self, div, field):                                # 245c:04fa morale, 052e experience, 0562 fatigue
        v = [self.m[q + field] for q in self.chain(div)]
        return sum(v) // len(v) if v else 0

    # orders
    def clear_orders(self, div, which):                        # 245c:020a
        for bit, a in ((1, div + 0xC), (2, div + 0x10)):
            if which & bit:
                self.m[a + 2] = self.m[a + 3] = 0xFF
        self.m[div + 4], self.m[div + 0x14] = 0xFF, 0

    def drop_order(self, div):                                 # 245c:02b4: the postponed order becomes the current one
        if self.m[div + 0x12] == 0xFF:
            self.clear_orders(div, 3)
        else:
            self.m[div + 0xC:div + 0x10] = self.m[div + 0x10:div + 0x14]
            self.clear_orders(div, 2)

    def give_order(self, div, kind, target=None, cell=None):   # 245c:024c with "postpone the current order"
        self.m[div + 0x10:div + 0x14] = self.m[div + 0xC:div + 0x10]
        self.clear_orders(div, 1)
        if target:
            self.put(div + 0xC, target)
        else:
            self.m[div + 0xC], self.m[div + 0xD] = cell
        self.m[div + 0xE], self.m[div + 0xF] = kind, 0xFF

    def rest(self, div, cell):                                 # 21e5:02c8
        if self.m[div + 0xE] != ORDER_REST:
            if self.m[div + 0x12] != 0xFF:
                self.drop_order(div)
            self.give_order(div, ORDER_REST, cell=cell)

    # hourly
    def upkeep(self):                                          # 21e5:0606
        for n, div in self.divisions():
            side = n // 32
            k = self.skill_level(side)
            m = self.m
            if not m[div + 0x15] & 2 and self.rng.random(10 * k + 24) == 6:
                m[div + 0x15] |= 2                             # radio repaired
            if m[div + 0x15] & 0x20 and self.rng.random(20 * (k + 5)) == 8:
                m[div + 0x15] &= 0xDF
            self.less(div + 10, self.food_per_hour(div))
            for q in self.chain(div):
                self.life(div, q, k)
            self.initiative(div, side, n % 8, n // 8 % 4)
        return self.save()

    def food_per_hour(self, div):
        """Men / 30, mechanized / 6, armour and tanks / 9 ...: at least 1 for each of the 8 arms, even if the division has none."""
        men = [0] * 8
        for q in self.chain(div):
            men[self.cat(q)] += self.w(q + 3)
        return sum(max((n & 0xFFFF) // max(self.w(0x7E18 + 2 * c), 1), 1) for c, n in enumerate(men))

    def life(self, div, q, k):
        m, food = self.m, self.w(div + 10)
        order, timer = m[div + 0xE], m[div + 0xF]
        if order == 0xFF:
            self.less_byte(q + 11, self.rng.random(5 - k) + 3)
        elif timer >= 100:
            self.add_byte(q + 11, 1)
        elif order == ORDER_REST and food:
            self.less_byte(q + 11, self.rng.random(2 * (5 - k)) + 8)
            self.less_byte(q + 9, 1)
        else:
            self.add_byte(q + 11, 2)
        if food == 0:
            self.add_byte(q + 11, 2)
            self.less_byte(q + 9, 1)
        elif m[q + 9] >= m[q + 11]:
            self.add_byte(q + 9, self.rng.random(3) + 1)
        else:
            self.less_byte(q + 9, self.rng.random(3) + 2)
        if m[self.type(q) + 9] and self.w(div + 8) == 0:
            self.less_byte(q + 9, 1)
        if self.w(div + 6) == 0:
            self.less_byte(q + 9, 1)
        if m[q + 9] < self.mean(div, 9):
            self.add_byte(q + 9, 1)
        else:
            self.less_byte(q + 9, 1)

    def initiative(self, div, side, number, group):            # 21e5:02fc
        m = self.m
        if self.w(0x5E + 2 * side) == 1 and not m[0x784 + 17 * (4 * side + group)] & 8:
            return
        here, quiet = (m[div + 2], m[div + 3]), True
        for x, y in self.around(div):
            city = self.city_at(x, y)
            if city:
                if self.owner(city) == side:
                    break
                quiet = False
            other = self.division_at(x, y)
            if other:
                if self.number(other) // 32 == side:
                    break
                quiet = False
        if quiet:
            for q in self.chain(div):
                if self.rng.random(20) + 60 <= m[q + 11]:
                    return self.rest(div, here)
        else:
            for q in self.chain(div):
                if self.rng.random(10) + 80 > m[q + 11]:
                    continue
                if self.land(*here) == 1 or m[q + 11] == 99:
                    return self.rest(div, here)
                for x, y in self.around(div):
                    if self.side_at(x, y) == 0xFF and self.entry_cost(x, y, div, side) != 0xFF:
                        city = self.city_at(x, y)
                        if not city or self.owner(city) == side:
                            return self.rest(div, (x, y))
                return self.rest(div, here)
        if number > 5 or m[div + 0x12] != 0xFF or self.rng.random(2):
            return
        for x, y in self.around(div):
            city = self.city_at(x, y)
            if city and self.owner(city) != side:
                self.give_order(div, ORDER_ATTACK_CITY, cell=(m[city + 0x15], m[city + 0x16]))
                break
        if self.land(*here) != 1:
            for x, y in self.around(div):
                if self.side_at(x, y) == 1 - side:
                    other = self.division_at(x, y)
                    if self.seen(other):
                        return self.give_order(div, ORDER_ATTACK_DIV, target=other)

    def seen(self, div):                                       # 245c:04de
        return bool(self.m[div + 0x15] & 0x20) or any(self.m[q + 0xC] & 2 for q in self.chain(div)) if div else False

    def entry_cost(self, x, y, div, side):                     # 42e6:0008
        if self.mines(x, y, side) or self.side_at(x, y) == side:
            return 0xFF
        v = max([self.m[0x76 + 5 * self.land(x, y) + self.m[0xC11C + self.cat(q)]] for q in self.chain(div)] or [0])
        return v if v == 0xFF else v * self.m[0x49] & 0xFF

    def day_income(self):                                      # 1e47:003a
        for s in range(2):
            p = 0x21A + 65 * s
            self.m[0x56 + s] |= 0x18
            for have, coming, top in ((12, 16, 9999), (14, 18, 999)):
                self.add_capped(p + have, self.w(p + coming), top)
                self.put(p + coming, 0)
            for i in range(3):                                 # ammo, fuel, food of the side's store
                self.add_capped(p + 2 * i, 10 * self.w(p + 6 + 2 * i) & 0xFFFF, 60000)
        return self.save()

    def move_fuel(self, div):                                  # 42e6:02e4: hex size in km / range of the type, per 100 machines
        way = 1000 * self.m[0x49]
        for q in self.chain(div):
            reach = self.m[self.type(q) + 9]
            if reach:
                self.less(div + 8, max((way // min(reach, way) * self.w(q + 3) & 0xFFFF) // 100, 1))

    def can_move(self, div):                                   # 42e6:0288
        return bool(self.w(div + 8)) or not any(self.m[self.type(q) + 9] for q in self.chain(div))

    def need(self, div):                                       # 245c:072c: full load of ammo, fuel, food
        need = [0, 0, 0]
        for q in self.chain(div):
            c, n = self.cat(q), self.w(q + 3)
            for i, one in enumerate((self.w(0x3140 + 2 * c), self.m[self.type(q) + 10], self.w(0x3150 + 2 * c))):
                need[i] = need[i] + one * n & 0xFFFF
        return need

    def transfer_hours(self, div):                             # 41f4:0c76
        return self.mean(div, 11) // 24 - (self.mean(div, 10) >> 5) + 4 & 0xFF

    def side_percent(self, side):                              # 245c:0b3c: stocks of the army and the spare stocks of cities, % of need
        have, need = [0, 0, 0], [0, 0, 0]
        for n, div in self.divisions():
            if n // 32 == side and self.m[0x784 + 17 * (n // 8)] & 4:
                for i, v in enumerate(self.need(div)):
                    need[i] += v
                    have[i] += self.w(div + 6 + 2 * i)
        for c in range(0x1A7C, 0x1A7C + 21 * 0x44, 0x44):
            if self.m[c] and self.owner(c) == side:
                for i in range(3):
                    have[i] += max(self.w(c + 0x17 + 2 * i) - self.w(c + 0x1D + 2 * i), 0)
        return [min(100 * h // n, 999) if n else 999 for h, n in zip(have, need)]

    def goal(self, div, side, city):                           # 41f4:0982: the load a computer's division wants
        if self.number(div) % 8 != 7:
            part = [min(p + 30, 100) for p in self.side_percent(side)]
        elif city:                                             # the Supply division takes all when the city has more than it needs
            part = [100 if self.w(city + 0x17 + 2 * i) > self.w(city + 0x1D + 2 * i) else 10 for i in range(3)]
        else:
            part = [10] * 3
        return [bs.muldiv(n, p, 100) for n, p in zip(self.need(div), part)]

    def transfer(self, div, city=0, other=0):                  # 41f4:0bda with a city, 0b22 with another division
        side = self.number(div) // 32
        own, full, want = [self.w(div + 6 + 2 * i) for i in range(3)], self.need(div), self.goal(div, side, city)
        if city:
            at, room, spare = city + 0x17, [60000] * 3, [self.w(city + 0x1D + 2 * i) for i in range(3)]
        else:
            at, room, spare = other + 6, self.need(other), self.goal(other, side, 0)
        # Lots of 100 until one side reaches its goal, so it may overshoot by 99: the game has lots of 10 and 1 (41f4:04ca)
        # but compares the difference with a wrong sign and never uses them.
        for i in range(3):
            a, b, way = own[i], self.w(at + 2 * i), 0
            while True:
                if way >= 0 and a < want[i] and b > spare[i]:
                    way, n = 1, min(100, full[i] - a, b)
                elif way <= 0 and a > want[i] and b < spare[i]:
                    way, n = -1, -min(100, a, room[i] - b)
                else:
                    break
                a, b = a + n, b - n
            self.put(div + 6 + 2 * i, a)
            self.put(at + 2 * i, b)
        return self.save()

    def save(self):
        self.m[bs.gr.STATE_DS:bs.gr.STATE_DS + 4] = self.rng.state.to_bytes(4, "little")
        return self


class Headquarters(Supply):
    """Requests to the supreme command (2270:08e0) and reinforcements of the scenario (2270:0c32), every hour."""

    EDGES = 0x1FA                                              # words of a side: SW, S, SE, W, E, NW, N, NE edge is its own

    def power(self, kind, n):                                  # 2270:0c76
        t = 0x3332 + 13 * kind
        return sum(self.m[t + 5:t + 8]) // 30 * (self.m[t + 8] // 10) * (n // 10)

    def zones(self):                                           # 2270:0d8e: map 10 x 10, whose forces are stronger within 4 squares
        def word(v):
            return (v + 0x8000 & 0xFFFF) - 0x8000
        forces = []
        for n in range(64):
            div = bs.DIVISIONS + bs.DIV * n
            p = sum(self.power(self.m[q + 2], self.w(q + 3)) for q in self.chain(div)) if self.m[div + 0x15] & 4 else 0
            forces.append((word(-p if n >= 32 else p), self.m[div + 2] >> 2, self.m[div + 3] >> 2))
        for c in range(0x1A7C, 0x1A7C + 21 * 0x44, 0x44):
            p = sum(self.power(self.m[q], self.w(q + 1)) for q in range(c + 0x25, c + 0x43, 5)) if self.m[c] else 0
            forces.append((word(-p if self.owner(c) else p), self.m[c + 0x15] >> 2, self.m[c + 0x16] >> 2))
        for y in range(10):
            for x in range(10):
                total = 0
                for p, px, py in forces:
                    if p:
                        v = word((5 - min(max(abs(x - px), abs(y - py)), 5)) * p)
                        total = min(max(word(total + (abs(v) // 5 if v > 0 else -(abs(v) // 5))), -20000), 20000)
                self.put(0x26F6 + 20 * y + 2 * x, total & 0xFFFF)
        return self.save()

    def zone(self, x, y):                                      # 245c:0f14: whose forces prevail around, map DS:0x26F6
        v = self.w(0x26F6 + (y >> 2) * 20 + (x >> 2) * 2)
        return 0xFF if v == 0 else int(v >= 0x8000)

    def entrances(self, side):
        """245c:1208 + 1152: the first real cell of every line seen from the side's own edges, if it is free, in the side's zone,
        without mines and not a city or a river. Supplies and new divisions come in through these cells."""
        found = set()
        up, down, half1, half2, full = range(40), range(39, 0, -1), range(20), range(20, 40), range(40)
        row, col = (lambda i, j: (j, i)), (lambda i, j: (i, j))
        looks = ([(row, half2, up), (col, half1, down)], [(col, full, down)], [(col, half2, down), (row, half2, down)],
                 [(row, full, up)], [(row, full, down)], [(row, half1, up), (col, half1, up)], [(col, full, up)],
                 [(col, half2, up), (row, half1, down)])
        for i, look in enumerate(looks):
            if self.w(self.EDGES + 16 * side + 2 * i) != 1:
                continue
            for at, lines, way in look:
                for line in lines:
                    for step in way:
                        x, y = at(line, step)
                        land = self.land(x, y)
                        if land == 0:
                            continue
                        if land not in (1, 5) and self.zone(x, y) == side and self.side_at(x, y) == 0xFF and not self.m[bs.MAP + x + 40 * y] & 0xC0:
                            found.add((y, x))
                        break
        return sorted(found)                                   # the game goes row by row

    def entrance(self, side):                                  # 2270:000e
        cells = self.entrances(side)
        at = None
        for y, x in cells:
            if at is None or self.rng.random(len(cells)) == 0:
                at = x, y
        return at

    def requests(self):                                        # 2270:08e0
        for side in range(2):
            now = 0x142 + 13 * side
            if self.m[now + 3] != 0xFF:
                self.less_byte(now + 4, 1)
                if self.m[now + 4] == 0:
                    self.deliver(side, now)
                    if self.m[now + 3] == 2:
                        self.forget(side)
                    self.m[now + 3] = 0xFF
            for slot in range(0x231 + 65 * side, 0x23D + 65 * side, 4):
                kind = self.m[slot + 3]
                if kind == 0xFF or self.rng.random(6):
                    continue
                if kind == 0:
                    chance = 10 * self.m[now + 11]
                elif kind == 1:
                    chance = bs.muldiv(10 * self.m[now + 12], 10 * self.m[0x15C + self.m[slot + 2]], 100) // 10
                else:
                    chance = bs.muldiv(3 * self.m[now + 12], 10 * self.m[0x7E5C + self.m[slot + 2]], 100) // 10
                if self.w(now + 5 + 2 * kind) == 1 and self.m[now + 3] == 0xFF and self.rng.random(1000) & 0xFF < chance:
                    self.m[now:now + 4] = self.m[slot:slot + 4]
                    hours = self.m[0x7E4C + kind]
                    self.m[now + 4] = self.rng.random(2 * hours) + hours & 0xFF
                else:
                    if self.w(0x5A + 2 * side) == 1:
                        self.rng.random(7)                         # 2270:04f0: one of the texts of the refusal for a player
                    if kind == 2:
                        self.forget(side)
                self.m[slot + 3] = 0xFF
                break
        return self.save()

    def forget(self, side):                                    # 2270:0242: the asked division is not formed
        for d in range(32):
            self.m[bs.DIVISIONS + bs.DIV * (32 * side + d) + 0x15] &= 0xF7
        for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):
            self.m[q + 12] &= 0xF7

    def deliver(self, side, now):                              # 2270:036e
        kind, city = self.m[now + 3], self.w(now)
        if kind < 2:
            if self.owner(city) != side or not self.entrances(side):
                return
            if kind == 0:                                      # 2270:05ac
                for i in range(3):
                    self.add_capped(city + 0x17 + 2 * i, self.rng.random(30001) + 10000, 60000)
            else:
                self.recruits(side, city, self.m[now + 2])
        elif kind == 2:
            asked = [d for d in range(32) if self.m[bs.DIVISIONS + bs.DIV * (32 * side + d) + 0x15] & 8]
            if not asked or not self.m[0x784 + 17 * (4 * side + asked[0] // 8)] & 4:
                return
            at = self.entrance(side)
            if at:
                self.new_division(side, asked[0], at)

    def recruits(self, side, city, kind):                      # 2270:01dc, 06bc: a regiment of the garrison grows or a new one starts
        t = 0x3332 + 13 * kind
        top = self.w(0x3130 + 2 * self.m[t + 4])
        for q in range(city + 0x25, city + 0x25 + 30, 5):
            if self.w(q + 1) == 0 or self.m[q] == kind and self.w(q + 1) < top:
                break
        else:
            return
        self.m[q] = kind
        if self.w(q + 1) == 0:
            self.put(q + 3, 0)
        n = top // (max(self.m[t + 5], self.m[t + 6]) // 20 + 1) + ((5 - self.m[0x4B]) * 6 if self.w(0x5E + 2 * side) == 1 else 18)
        self.add_capped(q + 1, self.rng.random(n // 3) + (n >> 1), top)

    def appear(self, div, at):
        self.m[div + 2], self.m[div + 3] = at

    def mark(self, div):                                       # 245c:0dd6
        if not self.w(div):
            return
        self.m[div + 0x15] |= 4
        a, side = bs.MAP + self.m[div + 2] + 40 * self.m[div + 3], self.number(div) // 32
        self.m[a] = self.m[a] & 0xCF | (0x20 if side else 0x10)

    def join(self, q, div):                                    # 245c:03ac: regiments stand in the order of their arms
        p = div
        while self.w(p) and self.cat(self.w(p)) <= self.cat(q):
            p = self.w(p)
        self.put(q, self.w(p))
        self.put(p, q)
        self.m[q + 12] |= 4
        self.mark(div)
        self.m[0x784 + 17 * (self.number(div) // 8)] |= 4

    def new_division(self, side, d, at):                       # 2270:0876, 009a
        div = bs.DIVISIONS + bs.DIV * (32 * side + d)
        army = 0x774 + 17 * (4 * side + d // 8)
        self.appear(div, at)
        self.put(div, 0)
        self.m[div + 0x15] = 6 if self.m[army + 0x10] & 4 else 7
        self.clear_orders(div, 3)
        for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):
            if self.m[q + 12] & 8:
                self.m[q + 12] = 4
                self.join(q, div)
        self.m[self.w(div) + 12] |= 1
        for i, n in enumerate(self.need(div)):
            self.put(div + 6 + 2 * i, bs.muldiv(n, self.rng.random(50) + 30, 100))
        self.mark(div)

    def scheduled(self):                                       # 2270:0c32, 0ada: divisions of the scenario, one army at a time
        for side in range(2):
            if not self.m[0x56 + side] & 0x20 or self.m[0x43] & 0x7F == 3 and side == 1 and self.m[0x48] > 1:
                continue                                       # Normandy: the Allies land only in clear or cloudy weather
            self.army_arrives(side)
        return self.save()

    def army_arrives(self, side):
        for g in range(4):
            army, came = 0x774 + 17 * (4 * side + g), False
            for d in range(8):
                div = bs.DIVISIONS + bs.DIV * (32 * side + 8 * g + d)
                if self.m[div + 0x15] & 0x40:
                    at = self.entrance(side)
                    if not at:
                        return
                    self.appear(div, at)
                    for i in range(4):
                        self.m[army + 4 * i + 2] = 0xFF
                    self.m[army + 0x10] = self.m[army + 0x10] & 0xFE | 4
                    self.m[div + 0x15] = self.m[div + 0x15] & 0xBF | 4
                    self.clear_orders(div, 3)
                    for q in self.chain(div):
                        self.m[q + 12] = self.m[q + 12] & 0xDF | 4
                    self.mark(div)
                    came = True
            if came:
                break
        self.m[0x56 + side] &= 0xDF


class Reorganization(Headquarters):
    """Menu "Organize" (30b3:1f4e), a player's action only: battalions of two units, or of a unit and a garrison, are put
    together and dealt out again. Names of the game: division record = Regiment, regiment record = Battalion."""

    def kind(self, div):                                       # 1b73:002e, 003a, 004a, 0056
        g = self.number(div) % 8
        return "line" if g < 6 else "repair" if g == 6 else "supply"

    def slots(self, div):                                      # most battalions of a unit
        return 6 if self.number(div) % 8 < 4 else 4

    def in_touch(self, div):                                   # 245c:0f2c: has radio, or stands beside someone who has
        if self.m[div + 0x15] & 2:
            return True
        side = self.number(div) // 32
        for x, y in [*self.around(div), (self.m[div + 2], self.m[div + 3])]:
            city, other = self.city_at(x, y), self.division_at(x, y)
            if city and self.owner(city) == side and self.m[city + 0x43] & 0x20:
                return True
            if other and self.number(other) // 32 == side and self.m[other + 0x15] & 2:
                return True
        return False

    def headquarters_of(self, side, army):                     # 245c:0c46
        for d in range(8):
            div = bs.DIVISIONS + bs.DIV * (32 * side + 8 * army + d)
            if self.m[div + 0x15] & 5 == 5:
                return div
        return 0

    def under_control(self, div):                              # 245c:0fc4
        side, army = divmod(self.number(div) // 8, 4)
        chief = next((self.headquarters_of(side, a) for a in range(4) if self.m[0x784 + 17 * (4 * side + a)] & 6 == 6), 0)
        return div == chief or all(self.in_touch(d) for d in (chief, self.headquarters_of(side, army), div))

    def partners(self, div):                                   # 30b3:0cae
        side = self.number(div) // 32
        out = []
        for x, y in self.around(div):
            other = self.division_at(x, y)
            if other and self.number(other) // 32 == side and self.under_control(other) and self.kind(other) == self.kind(div):
                out.append(other)
        return out

    def candidates(self, side):                                # 30b3:0bd2: own city around or below, or a neighbour of the same kind
        out = []
        for n, div in self.divisions():
            if n // 32 != side or not self.under_control(div):
                continue
            cells = [*self.around(div), (self.m[div + 2], self.m[div + 3])]
            cities = [c for c in (self.city_at(x, y) for x, y in cells) if c and self.owner(c) == side]
            others = [d for d in (self.division_at(x, y) for x, y in cells[:-1]) if d and self.number(d) // 32 == side and self.kind(d) == self.kind(div)]
            if cities or others:
                out.append(div)
        return out

    def pool(self, div, city=0, other=0):
        """30b3:14e6 / 156c: kinds with their totals, means of morale, experience and fatigue; the garrison's arms which can't be used."""
        total, order, rest = {}, [], []

        def add(kind, n, values):
            if kind not in total:
                total[kind] = [0, 0, 0, 0]
                order.append(kind)
            for i, v in enumerate((n, *values)):
                total[kind][i] += v
        for d in filter(None, (div, other)):
            for q in self.chain(d):
                n = self.w(q + 3)
                add(self.m[q + 2], n, [self.m[q + f] * n for f in (9, 10, 11)])
        if city:
            now, full = self.m[city + 0x23], self.m[city + 0x24]
            for q in range(city + 0x25, city + 0x43, 5):
                n, c = self.w(q + 1), self.m[0x3336 + 13 * self.m[q]]
                if n == 0:
                    continue
                if {"line": c < 5, "repair": c == 5, "supply": c > 5}[self.kind(div)]:
                    morale = min(99, bs.muldiv(n, 100, self.w(0x3130 + 2 * c) * 3 & 0xFFFF))
                    tired = min(99, 100 - bs.muldiv(now, 100, full) & 0xFFFF)
                    add(self.m[q], n, [morale * n, now * n, tired * n])
                else:
                    rest.append((self.m[q], n))
        table = {k: (total[k][0], *(v // max(total[k][0], 1) & 0xFF for v in total[k][1:])) for k in order}
        return table, rest

    def reorganize(self, div, first, second, city=0, other=0):
        """30b3:1b4e: `first` for the unit, `second` for the other unit or the garrison: lists of (kind, number), everything must
        be dealt out. Damaged arms are lost. The player may then move supplies and choose the headquarters battalions."""
        side = self.number(div) // 32
        table, rest = self.pool(div, city, other)
        have = [0, 0, 0]
        for unit, battalions in ((div, first), (other, second)):
            if not unit:
                break
            for i in range(3):
                have[i] += self.w(unit + 6 + 2 * i)
            for q in list(self.chain(unit)):
                self.m[q + 12] &= 0xFB
            self.put(unit, 0)
            free = []
            for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):      # 245c:14d2
                if not self.m[q + 12] & 0x3C:
                    self.put(q, 0); self.put(q + 3, 0)
                    self.m[q + 9:q + 13] = bytes(4)
                    free.append(q)
            for q, (kind, n) in zip(free, [b for b in battalions if b[1]]):
                self.m[q + 2] = kind
                self.put(q + 3, n); self.put(q + 5, 0)
                self.m[q + 9:q + 12] = bytes(table[kind][1:])
                self.join(q, unit)
        if city:
            for i in range(3):
                have[i] += self.w(city + 0x17 + 2 * i)
            q = city + 0x25
            for kind, n in [b for b in [*second, *rest] if b[1]]:
                self.m[q] = kind
                self.put(q + 1, n); self.put(q + 3, 0)
                q += 5
            for q in range(q, city + 0x43, 5):
                self.put(q + 1, 0)
        for i, need in enumerate(self.need(div)):
            mine = min(need, have[i])
            self.put(div + 6 + 2 * i, mine)
            if other:
                self.put(other + 6 + 2 * i, have[i] - mine)
            else:
                self.put(city + 0x17 + 2 * i, min(have[i] - mine, 60000))


class Computer(Reorganization):
    """What the computer does with reserves in its turn (2ac2:15f4): DS:0x62 is the side."""

    def city_in_touch(self, city):                             # 245c:101a
        side = self.owner(city)
        if not self.m[city + 0x43] & 0x20:
            x0, y0 = self.m[city + 0x15], self.m[city + 0x16]
            near = [(x0 + self.m[0x536C + d] - 1 & 0xFF, y0 + self.m[0x5374 + d] - 1 & 0xFF) for d in range(8)] + [(x0, y0)]
            units = [self.division_at(x, y) for x, y in near if x < 40 and y < 40]
            if not any(d and self.number(d) // 32 == side and self.m[d + 0x15] & 2 for d in units):
                return False
        chief = next((self.headquarters_of(side, a) for a in range(4) if self.m[0x784 + 17 * (4 * side + a)] & 6 == 6), 0)
        return self.in_touch(chief)

    def own_cities(self):
        return [c for c in range(0x1A7C, 0x1A7C + 21 * 68, 68) if self.m[c] and self.owner(c) == self.m[0x62] and self.city_in_touch(c)]

    def reserves(self):                                        # 2ac2:093c: a city keeps the full load of its garrison
        for c in self.own_cities():
            need = [0, 0, 0]
            for q in range(c + 0x25, c + 0x43, 5):
                n = self.w(q + 1)
                if n:
                    t = 0x3332 + 13 * self.m[q]
                    k = 2 * self.m[t + 4]
                    need = [min(a + (b * n & 0xFFFF), 60000) for a, b in zip(need, (self.w(0x3140 + k), self.m[t + 10], self.w(0x3150 + k)))]
            for i in range(3):
                self.put(c + 0x1D + 2 * i, need[i])
        return self.save()

    def refill(self):                                          # 2ac2:1494, 13fa: garrisons bring battalions beside them up to strength
        for c in self.own_cities():
            x0, y0 = self.m[c + 0x15], self.m[c + 0x16]
            for d in range(9):
                x, y = (x0 + self.m[0x536C + d] - 1 & 0xFF, y0 + self.m[0x5374 + d] - 1 & 0xFF) if d < 8 else (x0, y0)
                if x >= 40 or y >= 40 or self.side_at(x, y) != self.m[0x62]:
                    continue
                for q in self.chain(self.division_at(x, y)):
                    for g in range(c + 0x25, c + 0x43, 5):
                        if self.w(g + 1) and self.m[g] == self.m[q + 2]:
                            n = min(self.w(0x3130 + 2 * self.cat(q)) - self.w(q + 3) & 0xFFFF, self.w(g + 1))
                            self.put(q + 3, self.w(q + 3) + n)
                            self.put(g + 1, self.w(g + 1) - n)
        return self.save()

    def ask(self):                                             # 2ac2:13ca: up to three applications to the supreme command
        side = self.m[0x62]
        now, slot = 0x142 + 13 * side, 0x231 + 65 * side
        if self.m[now + 3] == 0xFF or self.m[now + 4] < 6:
            free = [self.m[slot + 4 * k + 3] == 0xFF and self.m[now + 3] != k for k in range(3)]
            if free[0]:
                towns = [c for c in range(0x1A7C, 0x1A7C + 21 * 68, 68)
                         if self.m[c] and self.owner(c) == side and min(self.w(c + 0x17), self.w(c + 0x19), self.w(c + 0x1B)) < 50000]
                if towns:
                    self.apply(slot, towns[self.rng.random(len(towns))], 0xFF, 0)
            if free[1]:
                self.ask_battalion(side, slot)
            if free[2]:
                self.ask_regiment(side, slot)
        return self.save()

    def apply(self, slot, city, what, kind):
        self.put(slot + 4 * kind, city)
        self.m[slot + 4 * kind + 2], self.m[slot + 4 * kind + 3] = what, kind

    def available(self, side, arms):                           # 245c:10a2: types of the nation in production, not marked as unavailable
        date = self.m[0x44] * 16 + self.m[0x45]
        return [i for i in range(0x9E) for t in [0x3332 + 13 * i] if self.m[t + 2] & self.m[0x13E + side] and self.m[t + 4] == arms
                and self.m[t + 3] <= date and not self.m[t + 12] & 1]

    def shortage(self, side):                                  # 2ac2:0ed4: Supply, Engineer, Repair battalions weaker than full on average
        count, men = [0] * 8, [0] * 8                          # garrisons of BOTH sides are added to the men, a bug of the game
        for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):
            if self.m[q + 12] & 4:
                count[self.cat(q)] += 1; men[self.cat(q)] += self.w(q + 3)
        for c in range(0x1A7C, 0x1A7C + 21 * 68, 68):
            for q in range(c + 0x25, c + 0x43, 5) if self.m[c] else ():
                if self.w(q + 1):
                    men[self.m[0x3336 + 13 * self.m[q]]] += self.w(q + 1)
        return next((a for a in (7, 5, 6) if count[a] and (men[a] & 0xFFFF) // count[a] < self.w(0x3130 + 2 * a)), None)

    def ask_battalion(self, side, slot):                       # 2ac2:1064, 0dca
        arms = self.shortage(side) if self.rng.random(3) == 0 else None
        if arms is None:
            arms = self.m[0x8512 + self.rng.random(5)]
        kinds = self.available(side, arms)
        i = self.rng.random(len(kinds))
        kind, city = kinds[i], 0
        towns = [c for c in (self.w(0x2052 + 2 * (21 * side + k)) for k in range(21)) if c and self.m[c] and self.owner(c) == side
                 and any(self.w(q + 1) == 0 or self.m[q] == kind for q in range(c + 0x25, c + 0x43, 5))]
        for c in towns:                                        # the last lucky one; the list and city +0x43 go from the rear to the front
            p = 18 * ((self.m[c + 0x43] & 15) + 1)
            if self.rng.random(100) < (100 - p if self.m[0x3336 + 13 * kind] in (5, 6, 7) else p) & 0xFF:
                city = c
        if city:
            self.apply(slot, city, kind, 1)

    def draw_battalion(self, q, wish, second):                 # 2ac2:10f8: type and size of a new battalion
        arms = {0: (0, 0), 1: (1, 1), 2: (3, 2), 3: (4, 0), 4: (5, 5), 5: (7, 6)}[wish][second]
        while True:
            kind = self.rng.random(0x9E)
            t = 0x3332 + 13 * kind
            if self.m[0x15C + kind] and self.m[t + 4] == arms and self.m[0x13E + self.m[0x62]] & self.m[t + 2] and self.rng.random(100) < self.m[0x15C + kind]:
                break
        top = self.w(0x3130 + 2 * arms)
        n = top // (max(self.m[t + 5], self.m[t + 6]) // 20 + 1) + 18
        self.m[q + 2] = kind
        self.put(q + 3, min(self.rng.random(n // 3) + (n >> 1), top)); self.put(q + 5, 0)

    def ask_regiment(self, side, slot):                        # 2ac2:1244
        units, battalions = [], []
        for d in range(32):                                    # 245c:154e: free records of living armies
            div = bs.DIVISIONS + bs.DIV * (32 * side + d)
            if self.m[0x784 + 17 * (4 * side + d // 8)] & 4 and not self.m[div + 0x15] & 0x54:
                self.put(div, 0)
                self.m[div + 2] = self.m[div + 3] = 0xFF
                self.clear_orders(div, 3)
                self.m[div + 0x15] = 0
                units.append(div)
        if not units:
            return
        for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):          # 245c:14d2
            if not self.m[q + 12] & 0x34:
                self.put(q, 0); self.put(q + 3, 0)
                self.m[q + 9:q + 13] = bytes(4)
                battalions.append(q)
        if not battalions:
            return
        div = units[self.rng.random(len(units))]
        g = self.number(div) % 8
        wish = 4 if g == 6 else 5 if g == 7 else self.rng.random(4)
        self.m[div + 0x15] = 8
        most, level = self.m[0x3128 + g], self.m[0x4B]
        for i, q in enumerate(battalions):
            if i >= most or self.rng.random(most + level) == 0 and i >= 2:
                break
            self.draw_battalion(q, wish, self.rng.random(2))
            self.m[q + 9] = self.rng.random(20) + 20 * level & 0xFF
            self.m[q + 10] = self.rng.random(20) + 20 * level & 0xFF
            self.m[q + 11] = self.rng.random(10)
            self.m[q + 12] = 8
        self.apply(slot, 0, wish, 2)
