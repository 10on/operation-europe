"""One hour of the strategic mode of main.exe as a whole (hub #125) on a DGROUP image: the main loop 1977:03dc around all other models.

    g = Game(dgroup)
    while not g.winner(): g.turn()     # 1977:04b0: the turn of the next division, its battle and the clock

Where the game asks a player, the methods ask_* are called; here they answer like the computer or "no".
"""
import battle_sim as bs
import air_model

FLAGS, BATTLE = 0x2F8C, 0x2F8E                                 # 1 new month, 2 midnight or noon, 4 new hour; a battle has been started


class Game(air_model.Air):
    """march_costs: six tables of 55 bytes by weather, main.exe file offset 0x40640 (scripts/terrain_tables.py)."""
    def __init__(self, mem, march_costs=None):
        super().__init__(mem)
        self.march_costs = march_costs

    def weather(self):
        before = self.m[0x48]
        super().weather()
        if self.m[0x48] != before and self.march_costs:
            self.m[0x76:0x76 + 55] = self.march_costs[55 * self.m[0x48]:55 * self.m[0x48] + 55]

    def turn(self):
        m = self.m
        n = m[0x2012 + m[0x2011]]
        self.now(n)
        self.tidy()
        m[0x56 + self.side] |= 0x80                            # 1d9b:0934: the opening speech
        if m[FLAGS] & 2:                                       # 1e47:00e0
            if m[0x47] == 0:
                self.day_income()
            elif m[0x47] == 12:
                self.noon()
                self.events()
        if m[FLAGS] & 4:
            self.weather()                                     # 1e8e:0b4a
            self.air_hour()
            self.special_hour()
            self.incidents()
            self.zones()                                       # 2270:0efc
            self.requests()
            self.scheduled()
        m[FLAGS] = 0
        self.put(BATTLE, 0)
        for i in range(3):
            self.put(0x6E + 2 * i, self.post(self.side, i + 1))
        self.put(0x74, self.leader(self.side, self.group))
        if self.orders():
            self.execute()
        if self.w(BATTLE):
            self.fight()
        self.next_turn()

    def now(self, n):
        side, army = n >> 5, n >> 3 & 3
        self.m[0x62], self.m[0x66], self.m[0x6A] = side, army, n & 7
        self.put(0x64, 0x21A + 65 * side)
        self.put(0x68, 0x774 + 17 * (4 * side + army))
        self.put(0x6C, bs.DIVISIONS + bs.DIV * n)

    def tidy(self):
        m = self.m
        everyone = range(bs.DIVISIONS, bs.DIVISIONS + 64 * bs.DIV, bs.DIV)
        for d in everyone:
            if self.alive(d):
                if self.side_at(*self.cell(d)) != self.number(d) // 32:
                    self.mark(d)
                for i, n in enumerate(self.need(d)):           # nobody carries more than the full load
                    a = d + 6 + 2 * i
                    if self.w(a) and self.percent(self.w(a), n) > 100:
                        self.put(a, n)
        for y in range(40):
            for x in range(40):
                side = self.side_at(x, y)
                if side != 0xFF:
                    d = self.division_at(x, y)
                    if not d or self.number(d) // 32 != side:
                        m[bs.MAP + x + 40 * y] &= 0xCF
        for side in range(2):
            if not self.army_division(side):
                self.first_army(side)
            for g in range(4):
                a = 0x774 + 17 * (4 * side + g)
                if m[a + 0x10] & 4 and not self.headquarters_of(side, g):
                    self.first_division(side, g)
                for d in self.units(side, g):
                    if self.alive(d) and self.w(d) and not any(m[q + 12] & 1 for q in self.chain(d)):
                        m[min(self.chain(d), key=lambda k: m[0x838E + self.cat(k)]) + 12] |= 1
        for side in range(2):
            for g in range(4):
                there = False
                for d in self.units(side, g):
                    if self.alive(d):
                        if self.w(d):
                            there = True
                        else:
                            m[d + 0x15] &= 0xFB
                if not there:
                    m[0x784 + 17 * (4 * side + g)] &= 0xFB
        for d in everyone:
            if self.alive(d):
                for q in self.chain(d):
                    m[q + 12] |= 4

    def units(self, side, g):
        first = bs.DIVISIONS + bs.DIV * 8 * (4 * side + g)
        return range(first, first + 8 * bs.DIV, bs.DIV)

    def first_army(self, side):                                # 27c4:0a44
        a = next((a for a in range(0x784 + 68 * side, 0x784 + 68 * side + 68, 17) if self.m[a] & 4), None)
        if a:
            self.m[a] |= 2

    def first_division(self, side, g):                         # 27c4:0a78
        d = next((d for d in self.units(side, g) if self.alive(d)), None)
        if d:
            self.m[d + 0x15] |= 1

    # 208c:155c
    def incidents(self):
        self.storm()
        self.partisans()
        self.fleet()
        self.rockets()
        self.scenes()
        self.invitation()
        self.visitor()
        self.refuse()
        self.officers_heal()
        self.cities_repair()
        self.upkeep()

    def with_officer(self, p):                                 # 245c:0ce6: the division an officer is with
        m, side = self.m, 0 if self.m[p + 0x12] & self.m[0x13E] else 1
        if m[p + 0x1E] & 7:
            return self.army_division(side)
        return self.headquarters_of(side, m[p + 0x1C] & 3) if m[p + 0x1C] & 4 else 0

    def quiet(self, d):                                        # 208c:000e: in a city, no enemy in sight beside it, not in the enemy's zone
        side = self.number(d) // 32
        x, y = self.cell(d)
        return (not any(self.side_at(*c) == 1 - side and self.seen(self.division_at(*c)) for c in self.around(d))
                and self.land(x, y) == 1 and self.zone(x, y) != 1 - side)

    def scenes(self):                                          # 208c:0f3e, 0ef6: a party for tired troops, only for a player
        m = self.m
        for side in range(2):
            d = self.army_division(side) if self.w(0x5A + 2 * side) == 1 else 0
            if not d or self.land(*self.cell(d)) != 1 or self.rng.random(30) != 3:
                continue
            officers = [p for p in range(0x29C + 620 * side, 0x29C + 620 * side + 620, 31) if m[p + 0x12] != 0xFF and self.with_officer(p) == d]
            troops = list(self.chain(d))
            if not any(m[p + 0x1E] & 0x40 for p in officers) and not any(m[q + 11] >= 70 for q in troops):    # 208c:0c4e
                continue
            kind, chief = self.rng.random(6) >> 1, self.post(side, 1) + 0x14
            change = self.add_byte if kind == 1 or kind == 2 and side == 1 else self.less_byte
            if kind != 1:                                      # 208c:0db8, 0e0e, 0e4e
                change(chief, self.rng.random(10) + 1)
            for q in troops:
                change(q + 9, self.rng.random(30) + 20)
            for p in officers:                                 # 208c:0d50
                m[p + 0x1E] &= 0xBF
                m[p + 0x16] = m[p + 0x17]
            for q in troops:
                m[q + 11] = 0

    def invitation(self):                                      # 208c:1250: Ardennes, a player of the Axis at 15:00; the answer here is no
        m, p, d = self.m, self.post(0, 1), self.army_division(0)
        if (m[0x43] & 0x7F == 4 and self.w(0x5E) == 1 and m[0x47] == 15 and not m[0x56] & 1 and m[0x48] <= 1
                and m[p + 0x14] >= 70 and m[p + 0x16] >= 70 and m[p + 0x1B] >= 50 and d and self.quiet(d)):
            m[0x56] |= 3

    def visitor(self):                                         # 208c:02c2, 012e: abilities of the Army Commander rise, once a game
        m = self.m
        for side in range(2):
            if self.w(0x5A + 2 * side) != 1 or m[0x56 + side] & 4 or m[0x48]:
                continue
            p, d = self.post(side, 1), self.army_division(side)
            if m[p + 0x16] < 30 or m[p + 0x1E] & 0x40 or not d or not self.in_touch(d) or not self.quiet(d) or self.rng.random(70) != 1:
                continue
            self.rng.random(3)
            for k in (0x13, 0x14, 0x15, 0x18, 0x19, 0x1A):
                self.add_byte(p + k, self.rng.random(10))
            m[0x56 + side] |= 4

    def refuse(self):                                          # 208c:13f2: tired out or without fuel a division led by hand gives up its order
        for side in range(2):
            for g in range(4):
                if not self.m[0x784 + 17 * (4 * side + g)] & 8:
                    for d in self.units(side, g):
                        if self.alive(d) and self.under_control(d) and self.m[d + 0xE] not in (13, 0xFF):
                            if self.mean(d, 11) > 90:
                                self.drop_order(d)
                            if self.need(d)[1] and not self.w(d + 8):
                                self.drop_order(d)

    # 43ad:0766, 3fe9:1420, 4424:06be
    def fight(self):
        self.gather()
        self.command()
        self.save()
        self.rng = bs.Battle(self.m).run().rng                 # apart: `group` means another thing there
        self.aftermath()
        self.save()

    def gather(self):
        m, (x, y) = self.m, self.here
        hit = self.division_at(x, y)
        if hit:                                                # 43ad:0606: an attack wears out who is not dug in
            tired, sad = {3: (2, 0), 13: (4, 6)}.get(m[hit + 0xE], (3, 4)) if m[hit + 0xF] == 0 else (3, 4)
            for q in self.chain(hit):
                self.add_byte(q + 11, tired)
                self.less_byte(q + 9, sad)
        for i in range(18):                                    # 43ad:0204
            self.put(bs.LISTS + 2 * i, 0)
        lists = [[], [bs.GARRISON] if self.garrison() else []]
        if hit:
            lists[1].append(hit)
        first = self.division_at(m[0x2FA4], m[0x2FA5])
        lists[0].append(first)
        side = self.number(first) // 32
        for d in range(8):
            c = self.neighbour(d)
            other = self.division_at(*c) if c else 0
            if other and other != first:
                lists[self.number(other) // 32 != side].append(other)
        for k, divisions in enumerate(lists):
            for i, d in enumerate(divisions):
                self.put(bs.LISTS + 18 * k + 2 * i, d)

    def garrison(self):                                        # 43ad:00f8, 000e: the battalions of a city stand up as a division
        m, city = self.m, self.city_at(*self.here)
        if not city:
            return False
        g, found = bs.GARRISON, False
        self.put(g, 0)
        for i in range(6):
            q = 0xE61A + 13 * i
            if self.garrison_battalion(city, i, q):
                self.put(q, self.w(g))
                self.put(g, q)
                found = True
        if found:
            m[g + 2], m[g + 3] = self.here
            ammo, fuel, _ = self.need(g)
            ammo, fuel = min(ammo, self.w(city + 0x17)), min(fuel, self.w(city + 0x19))
            self.put(g + 6, ammo); self.put(g + 8, fuel)
            self.less(city + 0x17, ammo); self.less(city + 0x19, fuel)
            m[g + 0xC:g + 0x10] = bytes((*self.here, 3, 0))
            m[g + 0x15] = 6
            m[self.w(g) + 12] |= 1
        return found

    def command(self):                                         # 43ad:0434: does the Army Commander lead the battle himself
        for side in range(2):
            self.put(bs.COMMAND + 2 * side, 0)
        for k in range(2):
            for i in range(9):
                d = self.w(bs.LISTS + 18 * k + 2 * i)
                if d:
                    side = self.owner(self.city_at(*self.here)) if d == bs.GARRISON else self.number(d) // 32
                    if self.w(0x5E + 2 * side) == 0:
                        if self.rng.random(100) < 50:
                            self.put(bs.COMMAND + 2 * side, 1)
                        break
                    if self.may_lead(side, k) and (d == bs.GARRISON or not self.m[self.army_of(d) + 0x10] & 8):
                        self.put(bs.COMMAND + 2 * side, int(self.ask_lead(side)))
                        break

    def army_of(self, d):
        return 0x774 + 17 * (self.number(d) // 8)

    def may_lead(self, side, k):                               # 43ad:03bc
        return self.w(0x5A + 2 * side) == 1 and any(
            self.city_in_touch(self.city_at(*self.here)) if d == bs.GARRISON else self.under_control(d)
            for i in range(9) for d in [self.w(bs.LISTS + 18 * k + 2 * i)] if d)

    def ask_lead(self, side):
        return False

    def aftermath(self):
        m, here = self.m, self.here
        for side in range(2):                                  # 4424:038c
            for g in range(4):
                a = 0x784 + 17 * (4 * side + g)
                if not m[a] & 5:
                    p = self.leader(side, g)
                    if p:
                        m[p + 0x1C] = 0
                if m[a] & 4 and not self.headquarters_of(side, g):
                    self.first_division(side, g)
            if not any(m[0x784 + 17 * (4 * side + g)] & 6 == 6 for g in range(4)):
                self.first_army(side)
        # 4424:0090: the defender gives way, the attacker takes the cell
        way = m[bs.RETREAT]
        city = self.city_at(*here)
        if way != 0xFF:
            d = self.division_at(*here)
            if d:
                self.unmark(d)
                m[d + 2], m[d + 3] = self.neighbour(way)
                self.mark(d)
                m[d + 0x14] = 0
        first = self.w(bs.LISTS)
        if first and self.side_at(*here) == 0xFF and (not city or self.owner(city) == self.number(first) // 32) and self.passable(here, first):
            self.unmark(first)
            m[first + 2], m[first + 3] = here
            self.mark(first)
            m[first + 0x14] = 0
        won = m[bs.WINNER]
        if won != 0xFF:                                        # 4424:025a: experience of command
            k = not self.w(bs.LISTS)
            groups = {self.number(d) // 8 % 4 for i in range(9) for d in [self.w(bs.LISTS + 18 * k + 2 * i)] if d and d != bs.GARRISON}
            for p in [self.post(won, 1)] if self.w(bs.COMMAND + 2 * won) else [self.leader(won, g) for g in sorted(groups)]:
                if p and not m[p + 0x1E] & 0x80:
                    self.add_byte(p + 0x1B, 1)
            for side, change in ((won, self.add_byte), (1 - won, self.less_byte)):         # 4424:01be: everyone hears of it
                for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):
                    if m[q + 12] & 4:
                        change(q + 9, self.rng.random(3) + 3)
        if way != 0xFF:                                        # 4424:04ac
            for c in (here, self.neighbour(way)):
                d = self.division_at(*c)
                if d and m[self.army_of(d) + 0x10] & 8 and m[d + 0x12] != 0xFF:
                    self.drop_order(d)

    def garrison_battalion(self, city, i, q):                  # 43ad:000e: up to one full battalion of the kind
        m, p = self.m, city + 0x25 + 5 * i
        if not self.w(p + 1):
            return False
        top = self.w(bs.MAX_STRENGTH + 2 * m[0x3336 + 13 * m[p]])
        n = min(self.w(p + 1), top)
        self.put(q, 0)
        m[q + 2] = m[p]
        self.put(q + 3, n)
        self.put(q + 5, 0)
        self.put(p + 1, self.w(p + 1) - n)
        m[q + 9] = min(bs.muldiv(n, 100, top), 99)
        m[q + 10] = m[city + 0x23]
        m[q + 11] = 100 - bs.muldiv(m[city + 0x23], 100, m[city + 0x24]) & 0xFF
        m[q + 12] = 6 if m[city + 0x43] & 0x40 else 4
        return True

    def passable(self, c, div):                                # 4424:000e
        row = 5 * self.land(*c)
        return bool(self.w(div)) and all(self.m[0x76 + row + self.m[0xC250 + self.cat(q)]] != 0xFF for q in self.chain(div))
