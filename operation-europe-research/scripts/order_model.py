"""How a division carries out its order in main.exe (42dc:0006, hub #97, #98) on a DGROUP image. Rules: docs/STRATEGIC_AI.md.

    o = Orders(dgroup); o.execute()      # the division DS:0x6C; o.battle: (from, target) when a battle starts
"""
import battle_sim as bs
import strategic_ai as ai

INTO = 0xC100                                                  # word by kind of order: 1 = the march ends on the target cell, 0 = beside it


class Orders(ai.Commander):
    battle = None
    attacks = staticmethod(lambda div, goal: True)             # the answer of a player to "attack?" (4131:018d)

    def execute(self):
        div = self.me
        kind, goal = self.m[div + 0xE], self.target(div)
        if not self.valid(div):
            self.clear_orders(div, 3)
            return
        do = (self.go, self.attack_city, self.attack_unit, self.defend, self.lay_mines, self.sweep, self.build_bridge, self.blow_bridge,
              self.from_city, self.from_unit, self.repair_city, self.repair_unit, self.follow, self.relax)[kind]
        if not do(div, goal):                                  # not there yet
            if self.count_down(0):
                self.m[div + 0xF] = 200                        # leaving a prepared position takes hours as well
            if self.count_up((99 - self.mean(div, 9)) // 35 + 1):
                self.march(div, self.w(INTO + 2 * kind))

    def valid(self, div):                                      # 245c:02ea
        kind, goal = self.m[div + 0xE], self.target(div)
        if kind > 13 or goal[0] >= 40 or goal[1] >= 40:
            return False
        if kind in (1, 8, 10):
            return bool(self.city_at(*goal))
        return kind not in (2, 9, 11, 12) or bool(self.alive(self.w(div + 0xC)))

    # Byte +0xF of a division: 255 new order, 201..  hours before it leaves, 200 on the way, 1..99 hours of preparation left, 0 ready.
    def count_down(self, hours):                               # 42e6:0c3e
        a = self.me + 0xF
        if 0 < self.m[a] < 100:
            self.m[a] -= 1
        if self.m[a] in (200, 255):
            self.m[a] = hours & 0xFF
        return self.m[a] == 0

    def count_up(self, hours):                                 # 42e6:0c00
        a = self.me + 0xF
        if 99 < self.m[a] < 200:
            self.m[a] += 1
        if self.m[a] == 255:
            self.m[a] = 200 - hours & 0xFF
        return self.m[a] == 200

    def beside(self, div, goal):                               # 42e6:0a92: the target cell itself counts
        return ai.far(*self.cell(div), *goal) <= 1

    def hours(self, base, parts, tired=19, extra=0):
        """Hours of preparation: base + fatigue / 19 - (leadership of the commander, experience, ...) / n +- chance."""
        s = self.side
        luck = self.rng.random(self.m[0x4B] + 1 if self.w(0x5E + 2 * s) == 1 else 3)
        return self.mean(self.me, 11) // tired - parts - extra + luck + base & 0xFF

    def chief(self):                                           # 245c:01c4: the army's commander, or the front's while the army is led by hand
        return self.leader(self.side, self.group) if self.m[self.army + 0x10] & 8 else self.post(self.side, 1)

    def battle_hours(self, n):                                 # 4131:01e8 city, 65; 4131:03b2 division, 60
        d, p = self.me, self.chief()
        return self.hours(6, (self.m[p + 0x13] + self.mean(d, 10) + self.mean(d, 9)) // n, extra=self.m[p + 0x15] // 80)

    def machines(self, div, arms):                             # 245c:0596
        return sum(self.w(q + 3) for q in self.chain(div) if self.cat(q) == arms) & 0xFFFF

    def work_hours(self, base, n, k):                          # 419e:0002, 021a, 4131:0596: engineers
        d, p = self.me, self.chief()
        return self.hours(base, (self.m[p + 0x13] + self.mean(d, 10)) // n, extra=self.machines(d, 5) // k if k else 0)

    # the orders; False: the division has to march
    def go(self, div, goal):                                   # 42ca:0002
        if self.cell(div) != goal:
            return False
        self.drop_order(div)
        return True

    def attack_city(self, div, goal):                          # 4131:028a
        city = self.city_at(*goal)
        if self.owner(city) == self.side:
            self.drop_order(div)
            return True
        if not self.beside(div, goal):
            return False
        if self.count_down(self.battle_hours(65)):
            if self.side_at(*goal) == 0xFF and not sum(self.w(city + 0x26 + 5 * i) for i in range(6)) & 0xFFFF:
                self.m[city + 0x43] ^= 0x10                    # an empty city is entered without a battle
                self.march(div, 1)
                if self.side_at(*goal) == self.side:
                    self.drop_order(div)
                    for s in range(2):                         # 290a:06d2: both computers think again
                        if self.w(0x5E + 2 * s) != 1 and self.w(0x2052 + 42 * s):
                            for g in range(4):
                                self.m[0x784 + 17 * (4 * s + g)] |= 0x10
                else:
                    self.m[city + 0x43] ^= 0x10
            else:
                self.start_battle(div, goal)
        return True

    def known_target(self, div, goal):                         # 42e6:0b38
        other = self.w(div + 0xC) if self.m[div + 0xE] in (2, 9, 11, 12) else self.division_at(*goal)
        if self.w(0x5E + 2 * self.side) == 1 or self.m[0x4B] < 2:
            if not (self.under_control(other) if self.number(other) // 32 == self.side else self.seen(other)):
                self.drop_order(div)
                return 0
        return other

    def attack_unit(self, div, goal):                          # 4131:044c
        if self.known_target(div, goal):
            if not self.beside(div, goal):
                return False
            if self.count_down(self.battle_hours(60)):
                self.start_battle(div, goal)
        return True

    def start_battle(self, div, goal):                         # 4131:00fe, 000c
        if not self.can_move(div) or not self.w(div + 6):      # no fuel, no ammunition
            self.drop_order(div)
            return
        if self.w(0x5E + 2 * self.side) == 1 and not self.m[self.w(0x68) + 0x10] & 8 and self.under_control(div):
            if self.attacks(div, goal):                        # a player decides himself; "no" changes nothing, the game asks again next hour
                self.begin_battle(div, goal)
            return
        if self.mean(div, 11) >= self.rng.random(30) + 70:     # 4131:000c: too tired
            self.drop_order(div)
            return
        for c in self.cells(*goal):                            # waits until every own division beside the target is ready
            d = self.division_at(*c)
            if d and self.number(d) // 32 == self.side and self.m[d + 0xE] in (1, 2) and self.m[d + 0xF]:
                return
        d = self.division_at(*goal)                            # a dug-in enemy four times as strong is left alone
        if d and self.m[d + 0xE] == 3 and self.m[d + 0xF] == 0 and (self.strength(d) + 1 & 0xFFFF) // (self.strength(div) + 1 & 0xFFFF) > 3:
            return
        self.begin_battle(div, goal)

    def begin_battle(self, div, goal):
        self.battle = self.cell(div), goal
        self.m[0x2FA4], self.m[0x2FA5] = self.cell(div)
        self.m[0x2FA2], self.m[0x2FA3] = goal
        self.put(0x2F8E, 1)

    def strength(self, div):                                   # 1b73:011e
        return sum((self.w(q + 3) // 10 + 1) * self.arms_power(q) for q in self.chain(div)) & 0xFFFF

    def arms_power(self, q):                                   # 1b73:006e: a tank is worth fifty to a hundred infantrymen
        cat, flags = self.cat(q), self.m[self.type(q) + 0xC]
        if cat == 3:
            return 10 if flags & 0x10 else 100 if flags & 8 else 50
        if cat == 4:
            return 100 if flags & 8 else 30
        return (1, 10, 30, 0, 0, 3, 2, 2)[cat] if cat < 8 else 0

    def defend(self, div, goal):                               # 4131:0550, 0508
        if self.cell(div) != goal:
            return False
        self.count_down(self.mean(div, 11) // 30 - (self.mean(div, 10) + self.m[self.chief() + 0x13]) // 55 + 4)
        return True

    def work(self, div, goal, hours, done):
        if not self.beside(div, goal):
            return False
        if self.count_down(self.work_hours(*hours)) and self.side_at(*goal) == 0xFF:
            done(bs.MAP + goal[0] + 40 * goal[1])
            self.drop_order(div)
        return True

    def lay_mines(self, div, goal):                            # 419e:00a8
        def done(a):
            self.m[a] |= 0x80 if self.side else 0x40
        if self.mines(*goal, self.side) or self.cell(div) == goal:
            self.drop_order(div)
            return True
        return self.work(div, goal, (8, 45, 96), done)

    def sweep(self, div, goal):                                # 419e:0172: mines of both sides
        if self.mines(*goal, self.side):
            if not self.beside(div, goal):
                return False
            if not self.count_down(self.work_hours(8, 45, 96)):
                return True
            self.m[bs.MAP + goal[0] + 40 * goal[1]] &= 0x3F
        self.drop_order(div)
        return True

    def build_bridge(self, div, goal):                         # 419e:02c0
        def done(a):
            self.m[a] = self.m[a] & 0xF0 | 10
        if self.land(*goal) != 5:
            self.drop_order(div)
            return True
        return self.work(div, goal, (10, 35, 80), done)

    def blow_bridge(self, div, goal):                          # 4131:061a
        if self.land(*goal) != 10 or self.cell(div) == goal:
            self.drop_order(div)
            return True
        return self.work(div, goal, (5, 45, 0), lambda a: self.bridge_lost(*goal))

    def own_city(self, div, goal):                             # 42e6:0ae8
        city = self.city_at(*goal)
        if self.owner(city) != self.side:
            self.drop_order(div)
            return 0
        return city

    def from_city(self, div, goal):                            # 41f4:0ca6
        city = self.own_city(div, goal)
        return self.load(div, goal, city, city=city)

    def from_unit(self, div, goal):                            # 41f4:0d06
        other = self.known_target(div, goal)
        return self.load(div, goal, other, other=other)

    def load(self, div, goal, source, **what):
        if source:
            if not self.beside(div, goal):
                return False
            if not self.count_down(self.transfer_hours(div)):
                return True
            self.transfer(div, **what)
        self.drop_order(div)                                   # without a source it is dropped twice, the postponed one as well
        return True

    def repair_city(self, div, goal):                          # 419e:03c2
        if not self.machines(div, 6):
            self.drop_order(div)
            return True
        city = self.own_city(div, goal)
        return self.repair(div, goal, city, range(city + 0x25, city + 0x43, 5), 1)

    def repair_unit(self, div, goal):                          # 419e:04a0
        if not self.machines(div, 6):
            self.drop_order(div)
            return True
        other = self.known_target(div, goal)
        return self.repair(div, goal, other, [q + 2 for q in self.chain(other)] if other else [], 0)

    def repair(self, div, goal, source, records, garrison):
        if not source:
            return True
        if not self.beside(div, goal):
            return False
        self.m[div + 0xF] = 0
        left, done = self.machines(div, 6) // 10 + 1, False    # machines an hour; 419e:0364
        for r in records:
            n, broken = self.w(r + 1), self.w(r + 3)
            if (n or not garrison) and left and broken:
                k = min(min(left, broken) + n, self.w(0x3130 + 2 * self.m[0x3336 + 13 * self.m[r]])) - n
                self.put(r + 3, broken - k)
                self.put(r + 1, n + k)
                left, done = left - k & 0xFFFF, True
        if not done:
            self.drop_order(div)
        return True

    def follow(self, div, goal):                               # 42ca:004a
        if self.known_target(div, goal):
            return self.beside(div, goal)
        self.drop_order(div)
        return True

    def relax(self, div, goal):                                # 42ca:00ac: rests until a rested battalion is found
        if self.cell(div) != goal:
            return False
        if self.count_down((99 - self.m[self.chief() + 0x14]) // 30 + 1) and self.m[div + 0x12] != 0xFF:
            for q in self.chain(div):
                if self.rng.random(15) > self.m[q + 11]:
                    self.drop_order(div)
                    break
        return True
