"""Hours and days of the strategic mode of main.exe (hub #82, #84, #85, #86, #103) on a DGROUP image. Rules: docs/STRATEGY.md.

    s = Strategy(dgroup)
    s.next_turn()          # 1977:0438: the next division of the hour; a new hour, day, month when all 64 are done
    s.winner()             # 1977:0296: (side, reason) or None
    s.weather()            # 1f43:000e, every hour
    s.officers_heal()      # 21e5:009c, every hour
    s.cities_repair()      # 21e5:01a4, every hour
    s.storm()              # 208c:0402, every hour
    s.noon()               # 1e47:0004, 12:00: wounded officers
    s.events(table)        # 1e57:0296, 12:00: dated events
"""
import battle_sim as bs
import supply_model as sm

COMMANDER, ARMIES, PLACES, DATE = range(4)                     # DS:0x2F83, why the game is over
CITY = lambda n: 0x1A7C + 68 * n
END = ((0, 6, 22, 1), (2, 7, 5, 1), (3, 9, 5, 1), (4, 8, 19, 1), (5, 1, 21, 1), (5, 5, 16, 0))     # year-1940, month, day, winner


def places_won(campaign, axis):
    """1977:011a: the side which has taken what it needs; axis(n): city n belongs to side 0."""
    if campaign == 0:                                          # Sedan and (San Michel or Rethel)
        return 0 if axis(9) and (axis(0) or axis(1)) else None
    if campaign == 1:                                          # Tobruk, or Sidi Rezegh and Belhamed
        return 0 if axis(10) or axis(12) and axis(13) else None
    if campaign == 2:                                          # Belgorod and (Oboyan or Prokhorovka)
        return 0 if axis(8) and (axis(5) or axis(10)) else None
    if campaign == 3:                                          # 3 of Vierville, Arromanches, Courseulles, Lion-sur-Mer; Caen, Bayeux, St. Lo
        return 0 if sum(map(axis, (5, 10, 12, 14))) >= 3 and axis(16) and axis(6) and axis(0) else None
    if campaign == 4:                                          # Bastogne
        return 0 if axis(0) else None
    if campaign == 5:                                          # Frankfurt and Strausberg
        return 1 if not axis(6) and not axis(0) else None


class Strategy(sm.Computer):
    @property
    def campaign(self):
        return self.m[0x43] & 0x7F

    # 1977:0438
    def month_days(self, year, month):                         # 1977:02fa, 02ba
        y = year + 1940
        return self.m[0x5177 + month] + (month == 2 and y % 4 == 0 and (y % 100 != 0 or y % 400 == 0))

    def shuffle(self):                                         # 1977:0328: 100 swaps
        for _ in range(100):
            a, b = 0x2012 + self.rng.random(64), 0x2012 + self.rng.random(64)
            self.m[a], self.m[b] = self.m[b], self.m[a]

    def next_turn(self):
        m = self.m
        m[0x2011] = m[0x2011] + 1 & 0xFF
        if m[0x2011] >= 64:
            m[0x47] += 1
            if m[0x47] >= 24:
                m[0x47] = 0
                m[0x46] += 1
                if m[0x46] > self.month_days(m[0x44], m[0x45]):
                    m[0x46] = 1
                    m[0x45] += 1
                    if m[0x45] > 12:
                        m[0x45] = 1
                        m[0x44] += 1
                if m[0x46] == 1:
                    m[0x2F8C] |= 1                             # new month: new types of arms
            if m[0x47] in (0, 12):
                m[0x2F8C] |= 2
            m[0x2F8C] |= 4
            self.less_byte(0x58, 1)                            # hours the players wait
            self.less_byte(0x59, 1)
            self.shuffle()
            m[0x2011] = 0
        n = m[0x2012 + m[0x2011]]
        side, army, division = n >> 5, n >> 3 & 3, n & 7
        m[0x62], m[0x66], m[0x6A] = side, army, division
        self.put(0x64, 0x21A + 65 * side)
        self.put(0x68, 0x774 + 17 * (4 * side + army))
        self.put(0x6C, bs.DIVISIONS + bs.DIV * n)
        return self.save()

    def winner(self):
        """Later tests overwrite earlier ones, so the date beats the places, the places beat the armies."""
        win = None
        for side in range(2):                                  # 1977:005c
            if self.w(0x5A + 2 * side) == 1 and self.m[self.post(side, 1) + 0x1E] & 0x80:
                win = 1 - side, COMMANDER
        for side in range(2):
            if not any(self.m[0x774 + 17 * (4 * side + a) + 0x10] & 4 for a in range(4)):
                win = 1 - side, ARMIES
        side = places_won(self.campaign, lambda n: not self.m[CITY(n) + 0x43] & 0x10)
        if side is not None:
            win = side, PLACES
        year, month, day, side = END[self.campaign]
        if self.m[0x44] >= year and self.m[0x45] >= month and self.m[0x46] >= day:     # 1977:0100 compares one by one, not as a date
            win = side, DATE
        return win

    def weather(self):
        """A change is drawn with 1 chance of 4; DS:0xAE: percents of the next weather by season and weather."""
        if self.rng.random(4) == 0:
            season = self.m[0x7A73 + self.m[0x45]]
            row = 0xAE + 6 * (6 * season + self.m[0x48])
            left = self.rng.random(100) + 1
            for kind in range(6):
                left -= min(left, self.m[row + kind])
                if left == 0:
                    if kind != self.m[0x48]:
                        self.m[0x48] = kind
                        self.m[0x76:0x76 + 55] = self.m[self.costs(kind):self.costs(kind) + 55] if self.costs else self.m[0x76:0x76 + 55]
                    break
        return self.save()

    costs = None                                               # tables of march costs are in the code segment 3A64, see terrain_tables.py

    def level(self, side):
        return self.m[0x4B] if self.w(0x5E + 2 * side) == 1 else 2

    def officers_heal(self):
        for i in range(40):
            p, side = 0x29C + 31 * i, i // 20
            m = self.m
            if m[p + 0x12] == 0xFF:
                continue
            if m[p + 0x1E] & 0x40:                             # ill or wounded
                if self.rng.random(24 + 10 * self.level(side)) == 2:
                    m[p + 0x1E] &= 0xBF
                else:
                    self.less_byte(p + 0x16, 10 - m[p + 0x17] // 10)
                if m[p + 0x16] == 0:
                    if m[p + 0x1E] & 0x80:
                        m[p + 0x16] = 1
                    elif m[p + 0x1E] & 7 == 1:                 # the army commander dies: the game ends for a player's side
                        m[p + 0x1E] |= 0x80
                    else:
                        self.replace_officer(p)
            self.add_byte(p + 0x16, 1 if m[p + 0x1C] & 4 else 3 if m[p + 0x1C] >> 3 else 2, m[p + 0x17])
        return self.save()

    def cities_repair(self):
        for n in range(21):
            c = CITY(n)
            if self.m[c]:
                d = self.level(self.owner(c))
                self.add_byte(c + 0x23, self.rng.random(5 - d) + 1, self.m[c + 0x24])
                if not self.m[c + 0x43] & 0x20 and self.rng.random(24 + 10 * d) == 6:
                    self.m[c + 0x43] |= 0x20                   # radio works again
                if self.m[c + 0x43] & 0x40 and self.rng.random(20 * (d + 6)) == 8:
                    self.m[c + 0x43] &= 0xBF
        return self.save()

    def storm(self):
        if self.m[0x48] == 5:
            great = self.campaign == 3 and self.m[0x45] > 6 and self.m[0x45] < 10
            for y in range(40):
                for x in range(40):
                    if self.land(x, y) == 10 and self.side_at(x, y) == 0xFF and self.rng.random(70 if great else 100) == 8:
                        self.bridge_lost(x, y)
            for n in range(21):
                c = CITY(n)
                if self.m[c] and self.rng.random(50 if great else 80) == 0:
                    self.less_byte(c + 0x23, self.rng.random(10) + (5 if great else 3))
        return self.save()

    def bridge_lost(self, x, y):                               # 245c:0da6
        a = bs.MAP + x + 40 * y
        self.m[a] = self.m[a] & 0xF0 | 5

    def noon(self):
        for p in range(0x29C, 0x29C + 40 * 31, 31):
            if self.m[p + 0x1C] >> 3:
                self.m[p + 0x1C] = (self.m[p + 0x1C] >> 3) - 1 << 3
        return self.save()

    # dated events
    def morale(self, side, sign):
        for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):
            n = self.rng.random(20) + 30
            self.add_byte(q + 9, n) if sign > 0 else self.less_byte(q + 9, n)

    def arrival(self, side):
        if any(self.m[0x774 + 17 * (4 * side + a) + 0x10] & 1 for a in range(4)):
            self.m[0x56 + side] |= 0x20

    def effect(self, code):
        """What the function of an event (offset in segment 1e57) does; 0x147, 0x149, 0x14B: side 0 may ask for supplies, battalions, regiments."""
        if code == 0x06:
            self.put(0x14B, 0)
        elif code in (0x0E, 0xD2):
            if code == 0xD2:
                self.morale(0, -1)
            self.put(0x147, 0); self.put(0x149, 0)
        elif code == 0x18:
            self.put(0x149, 0); self.put(0x14B, 0)
        elif code == 0x22:
            self.put(0x149, 1); self.put(0x14B, 1)
        elif code == 0x2C:
            self.morale(0, 1)
        elif code == 0x66:
            self.morale(0, -1)
        elif code == 0x9C:
            self.morale(1, -1)
        elif code == 0xDC:
            self.arrival(0)
        elif code == 0x10E:
            self.arrival(1)
        elif code == 0x140:
            self.add_capped(0x267, 500, 3000)

    def events(self, table=0x7494):
        while self.m[table] != 0xFF:
            if (self.m[table] >> 4, self.m[table] & 15, self.m[table + 1]) == tuple(self.m[0x44:0x47]) and self.w(table + 8):
                self.effect(self.w(table + 6))
            table += 12
        return self.save()
