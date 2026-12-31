"""How main.exe carries out the air force and the agents' missions every hour (1f43:1452, 1e8e:0ae4) on a DGROUP image.
The decisions are in strategic_ai.py; rules: docs/AIR.md. Screen, sound and messages are left out.

    a = Air(dgroup)
    a.air_hour()        # air strike, airborne landing, air supply of both sides
    a.special_hour()    # the mission of the agents of both sides
"""
import math

import battle_sim as bs
import order_model as om

SIDE = 0xC756                                                  # side whose air force is at work
VIEW, VIEWER, VIEW_X, VIEW_Y = 0x2F90, 0x2F91, 0x2F92, 0x2F94
RECORD = lambda side: 0x21A + 65 * side
STRIKE, AIRBORNE, SUPPLY, SPECIAL = 0x23, 0x29, 0x31, 0x3D      # parts of the record of a side
CAN_AIRBORNE, CAN_SUPPLY = 0x10, 8                              # bits of DS:0x56 + side


class Air(om.Orders):
    # shared
    def night(self):                                           # 1b73:0178
        return not 5 <= self.m[0x47] <= 19

    def efficiency(self, side, post):                          # 1e8e:0000: officer 1..3 of the side's staff
        m, p = self.m, self.post(side, post)
        return min((m[p + 0x13] + m[p + 0x14] + m[p + 0x15] + m[p + 0x1B]) >> 2, m[p + 0x16])

    def experience(self, side, post):                          # 1e8e:002c
        self.add_byte(self.post(side, post) + 0x1B, 1)

    def look_at(self, x, y):                                   # 25c4:13f6 -> 135e: the map scrolls only for a shown side
        side = self.m[SIDE]
        viewer = side if self.w(0x5A + 2 * side) == 1 else 1 - side
        if self.w(0x5A + 2 * viewer):
            self.m[VIEW], self.m[VIEWER] = 0xFF, viewer
            self.put(VIEW_X, (x & 0xFC) - 4)
            self.put(VIEW_Y, (y & 0xFC) - 4)

    def drop_moment(self, y):
        """The plane flies the screen from line 348 to 84; the load leaves 32 lines below the target's line. None: never."""
        line = ((y - self.w(VIEW_Y)) * 24 + 84 - 32) & 0xFFFF
        return line if 84 <= line <= 348 else None

    def ready(self, part, planes):                             # 1f43:0390, 0f46, 0ce8: delay, tries and weather (01da)
        """part: address of the delay byte, the tries byte follows. 1 flies now, 0 waits; cancels by clearing `planes`."""
        m = self.m
        self.less_byte(part + 1, 1)
        self.less_byte(part, 1)
        if m[part]:
            return False
        if m[0x48] <= 1:
            return True
        if m[part + 1]:
            m[part] = 1                                        # postponed for an hour
        else:
            self.put(planes, 0)
        return False

    def flak(self, x, y, base):                                # 1f43:028a: planes lost on the way
        side, rnd = self.m[SIDE], self.rng.random
        n = ((self.m[0x4B] >> 1) * (base & 0xFF) if self.w(0x5E + 2 * side) == 1 else base & 0xFF) + 1
        lost = rnd(n) + 1 if self.efficiency(side, 3) < 70 else 0
        if not self.night():
            lost += rnd(n) + 1
        if self.m[RECORD(side) + 0x16] <= 60:
            lost += rnd(n) + 1
        div = self.division_at(x, y)
        if div and self.number(div) // 32 != side:
            lost += rnd(n)
        city = self.city_at(x, y)
        if city and self.owner(city) != side:
            lost += rnd(n)
        return lost

    def back_home(self, planes, pool):                         # pool: +0x10 bombers, +0x12 transports
        side = self.m[SIDE]
        if planes:
            self.experience(side, 3)
            self.put(RECORD(side) + pool, self.w(RECORD(side) + pool) + planes)

    # air strike
    def bombing(self):                                         # 1f43:0596
        m, side = self.m, self.m[SIDE]
        s = RECORD(side)
        x, y, planes = m[s + STRIKE], m[s + STRIKE + 1], self.w(s + STRIKE + 2)
        self.less(s + 0xC, planes)
        planes = max(planes - self.flak(x, y, min(planes, 20) // 7), 0)
        self.look_at(x, y)
        if self.drop_moment(y) is not None and planes:
            self.bomb(x, y, planes)
        self.back_home(planes, 0x10)
        self.put(s + STRIKE + 2, 0)

    def bomb(self, x, y, planes):                              # 1f43:0450
        side, rnd = self.m[SIDE], self.rng.random
        skill, night = self.efficiency(side, 3), self.night()
        div, city = self.division_at(x, y), self.city_at(x, y)
        if not div and not city:
            return
        cover = self.m[0x32DA + (self.m[bs.MAP + x + 40 * y] & 15)] // 6 if div else 0
        if city:
            cover = self.m[city + 0x23] // 15
        root = math.isqrt(planes)
        power = ((skill // 10 + planes & 0xFFFF) // (cover + night + 1) * root) & 0xFFFF
        if div:
            self.casualties(div, rnd(60) + 40, power, planes)
        if city:
            share = rnd(2) + 1
            stock = ((root * skill & 0xFFFF) * planes & 0xFFFF) // (1 + night) // share
            fort = (planes // 5 * planes & 0xFFFF) // (1 + night)
            self.raid_city(city, 90, power, planes, False, fort, stock)

    def raid_city(self, city, chance, least, spread, foot=False, fort=0, stock=0):     # 27c4:10cc
        m, rnd = self.m, self.rng.random
        if least:
            for r in range(city + 0x25, city + 0x43, 5):
                count = self.w(r + 1)
                if not count:
                    continue
                cat = m[0x3336 + 13 * m[r]]
                n = rnd(spread) + least if rnd(100) < chance else rnd(spread >> 1)
                if foot and not cat:
                    n *= rnd(10) + 6
                n = min(n & 0xFFFF, count)
                self.put(r + 1, count - n)
                if n and cat:                                  # a part of the destroyed machines can be repaired
                    self.add_capped(r + 3, rnd(n // 3), self.w(0x3130 + 2 * cat))
        if stock:
            for offset in (0x19, 0x17, 0x1B):
                self.less(city + offset, rnd(stock) + stock & 0xFFFF)
        if fort:
            a = city + 0x23
            m[a] -= min(m[a], rnd(fort) + fort & 0xFFFF)

    # airborne landing
    def landing_prepared(self):                                # 1f43:0c9c
        side = self.m[SIDE]
        for d in self.side_divisions(side):
            if self.m[d + 0x15] & 0x10:
                return bool(self.m[0x784 + 17 * (self.number(d) // 8)] & 4)
        return True

    def may_land(self, x, y):                                  # 1f43:089a
        land = self.m[bs.MAP + x + 40 * y] & 15
        if land == 1:
            return self.owner(self.city_at(x, y)) == self.m[SIDE]
        return land not in (0, 5, 6, 8, 10)

    def cancel_landing(self):                                  # 1f43:0c22: the prepared troops are gone
        m, side = self.m, self.m[SIDE]
        self.put(RECORD(side) + AIRBORNE + 4, 0)
        for d in self.side_divisions(side):
            if m[d + 0x15] & 0x10:
                m[d + 0x15] = 0
        for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):
            if m[q + 0xC] & 0x10:
                m[q + 0xC] = 0

    def airborne_ready(self):                                  # 1f43:0ce8
        side = self.m[SIDE]
        t = RECORD(side) + AIRBORNE
        if not self.w(t + 4):
            return False
        self.less_byte(t + 7, 1)
        if not self.landing_prepared() or not self.may_land(self.m[t], self.m[t + 1]):
            self.cancel_landing()
            return False
        self.less_byte(t + 6, 1)
        if self.m[t + 6]:
            return False
        if self.m[0x48] <= 1:
            return True
        if self.m[t + 7]:
            self.m[t + 6] = 1
        else:
            self.cancel_landing()
        return False

    def form_airborne(self, side, x, y):                       # 1f43:0722
        m, rnd = self.m, self.rng.random
        units = self.side_divisions(side)
        div = next((d for d in units if m[d + 0x15] & 0x10), None)
        if div is None:
            div = units[0] + 32 * bs.DIV
        else:
            self.put(div, 0)
            m[div + 2], m[div + 3], m[div + 0x14], m[div + 0x15] = x, y, 0, 6
            self.clear_orders(div, 3)
        cell = bs.MAP + x + 40 * y
        ground = m[cell]
        for q in range(0x7FC + 0x680 * side, 0x7FC + 0x680 * (side + 1), 13):
            if m[q + 0xC] & 0x10:
                self.join(q, div)
                for field, base in ((9, 75), (10, 60), (11, 25)):
                    m[q + field] = base - rnd(21) & 0xFF
                m[q + 0xC] = m[q + 0xC] & 1 | 4
        m[cell] = ground
        strength = 5 * sum(self.w(q + 3) for q in self.chain(div))
        need = self.need(div)
        a = rnd(11)
        self.put(div + 6, min(a * rnd(21) + strength & 0xFFFF, need[0]))
        self.put(div + 8, 0)
        a = rnd(21)
        self.put(div + 10, min(a * rnd(21) + strength & 0xFFFF, need[2]))
        return div

    def land_division(self, div, extra):                       # 1f43:0954; True: the division is on the map
        m, side = self.m, self.number(div) // 32
        x, y = m[div + 2], m[div + 3]
        # 1f43:08f6 (scatter of the landing) always returns 0: the division comes down on the target
        cell = bs.MAP + x + 40 * y
        flags = m[div + 0x15]
        m[div + 0x15] &= 0xFB
        other = self.division_at(x, y)
        m[div + 0x15] = flags
        strength = sum(self.w(q + 3) for q in self.chain(div)) & 0xFFFF
        ground = m[cell]
        if not other:
            self.mark(div)
            if not ground & 0xC0:                              # free ground
                self.casualties(div, 90, extra >> 1, strength // 100)
                m[cell] = ground
                return bool(m[div + 0x15] & 4)
            self.casualties(div, 90, strength // 10 + extra & 0xFFFF, strength // 40)
            m[cell] = ground | (0x40 if self.number(div) // 32 == 0 else 0x80)        # the mines are now known
        else:
            if self.number(other) // 32 != side:
                self.mark(div)
                self.casualties(div, 90, strength // 3 + extra & 0xFFFF, strength // 40)
                m[cell] = ground
                if self.w(div):
                    m[self.w(div) + 0xC] |= 2
                    m[self.w(other) + 0xC] |= 2
            flags = m[div + 0x15]
            m[div + 0x15] &= 0xFB
            self.mark(other)
            m[div + 0x15] = flags
        if self.w(div):
            for d in range(8):                                 # a free cell beside
                nx, ny = x + m[0x536C + d] - 1 & 0xFF, y + m[0x5374 + d] - 1 & 0xFF
                if nx < 40 and ny < 40 and self.side_at(nx, ny) == 0xFF and not m[bs.MAP + nx + 40 * ny] & 0xC0 and self.may_land(nx, ny):
                    m[div + 2], m[div + 3] = nx, ny
                    break
            else:                                              # nowhere to go: the battalions are lost
                for q in self.chain(div):
                    m[q + 0xC] &= 0xFB
                m[div + 0x15] &= 0xFB
        return bool(m[div + 0x15] & 4)

    def paradrop(self):                                        # 1f43:0dbc
        m, side = self.m, self.m[SIDE]
        s = RECORD(side)
        t = s + AIRBORNE
        x, y = m[t], m[t + 1]
        sent = planes = self.w(t + 4)
        self.look_at(x, y)
        self.less(s + 0xE, planes)
        self.less(s + 0x14, self.w(t + 2))
        planes = max(planes - self.flak(x, y, min(planes, 89) // 30), 0)
        moment = self.drop_moment(y)
        if moment is not None and (planes or moment > 276):
            div = self.form_airborne(side, x, y)
            if self.land_division(div, (self.w(t + 4) - planes) * 10 & 0xFFFF):
                self.mark(div)
        self.back_home(planes, 0x12)
        self.cancel_landing()
        self.put(t + 4, 0)

    # air supply
    def cargo_lost(self, amount, t):                           # 1f43:0fbc: random parts of fuel, ammunition and food
        stock = [self.w(t + 2 + 2 * i) for i in range(3)]
        while amount and any(stock):
            for i in range(3):
                n = min(self.rng.random(amount + 1), stock[i])
                stock[i] -= n
                amount = amount - n & 0xFFFF
        for i, v in enumerate(stock):
            self.put(t + 2 + 2 * i, v)

    def deliver_to(self, t, field, i, cap):                    # 19f6:0060: what does not fit stays aboard
        old = self.w(field)
        self.add_capped(field, self.w(t + 2 + 2 * i), cap)
        self.put(t + 2 + 2 * i, self.w(t + 2 + 2 * i) + old - self.w(field))

    def air_drop(self):                                        # 1f43:108c
        m, side = self.m, self.m[SIDE]
        s = RECORD(side)
        t = s + SUPPLY
        x, y, planes = m[t], m[t + 1], self.w(t + 8)
        self.less(s + 0xE, planes)
        for i in range(3):
            self.less(s + 2 * i, self.w(t + 2 + 2 * i))
        planes = max(planes - self.flak(x, y, min(planes, 29) // 10), 0)
        self.cargo_lost((self.w(t + 8) - planes) * 3000 & 0xFFFF, t)
        self.look_at(x, y)
        moment = self.drop_moment(y)
        if moment is not None and (planes or moment > 276):
            div = self.division_at(x, y)
            if div:
                for i, cap in enumerate(self.need(div)):
                    self.deliver_to(t, div + 6 + 2 * i, i, cap)
            city = self.city_at(x, y)
            if city:
                for i in range(3):
                    self.deliver_to(t, city + 0x17 + 2 * i, i, 60000)
        for i in range(3):                                     # the rest comes back
            self.add_capped(s + 2 * i, self.w(t + 2 + 2 * i), 60000)
        self.back_home(planes, 0x12)
        self.put(t + 8, 0)

    def air_hour(self):                                        # 1f43:1452
        m = self.m
        for side in range(2):
            m[SIDE] = side
            s = RECORD(side)
            if self.w(s + STRIKE + 2) and self.ready(s + STRIKE + 4, s + STRIKE + 2):
                self.bombing()
            if self.airborne_ready():
                self.paradrop()
                m[0x56 + side] &= ~CAN_AIRBORNE & 0xFF
            if self.w(s + SUPPLY + 8) and self.ready(s + SUPPLY + 10, s + SUPPLY + 8):
                self.air_drop()
                m[0x56 + side] &= ~CAN_SUPPLY & 0xFF
        m[SIDE] = 2
        return self.save()

    # agents
    def target_stands(self, side, a):                          # 1e8e:0a78
        kind, target = self.m[a + 2], self.w(a)
        if kind > 7:
            return False
        if kind in (0, 2, 3, 6):
            return self.owner(target) == 1 - side
        return bool(self.m[target + 0x15] & 4) and self.seen(target)

    def special_hour(self):                                    # 1e8e:0ae4
        m = self.m
        for side in range(2):
            a = RECORD(side) + SPECIAL
            if m[a + 2] == 0xFF:
                continue
            if self.target_stands(side, a):
                m[a + 3] = m[a + 3] - 1 & 0xFF
                if m[a + 3]:
                    continue
                (self.raid_on_city, self.raid_on_division, self.sabotage_city, self.cut_radio_of_city, self.cut_radio_of_division,
                 self.kill_commanders, self.watch_city, self.watch_division)[m[a + 2]](side, self.w(a))
            m[a + 2] = 0xFF
        return self.save()

    def succeeds(self, side, rule):
        roll = self.rng.random(100)
        return roll < rule(self.efficiency(side, 2))

    def raid_on_city(self, side, city):                        # 1e8e:028c
        if self.succeeds(side, lambda e: e >> 2):
            self.raid_city(city, 30, 3, 15, True, 0, 1000)
            self.experience(side, 2)

    def raid_on_division(self, side, div):                     # 1e8e:036a
        if self.succeeds(side, lambda e: e >> 2):
            self.casualties(div, 30, 3, 15, True)
            self.experience(side, 2)

    def sabotage_city(self, side, city):                       # 1e8e:044c
        if self.succeeds(side, lambda e: e // 3):
            self.raid_city(city, 10, 2, 5, False, 5, 5000)
            self.experience(side, 2)

    def cut_radio_of_city(self, side, city):                   # 1e8e:052c
        if self.succeeds(side, lambda e: e >> 1):
            self.m[city + 0x43] &= 0xDF
            self.experience(side, 2)

    def cut_radio_of_division(self, side, div):                # 1e8e:0614
        if self.succeeds(side, lambda e: e >> 1):
            self.m[VIEW] = self.m[VIEWER] = 0xFF
            self.m[div + 0x15] &= 0xFD
            self.experience(side, 2)

    def kill_commanders(self, side, div):                      # 1e8e:06f8: only against headquarters divisions
        m, rnd = self.m, self.rng.random
        if not self.succeeds(side, lambda e: e // 10):
            return
        other, group, hit = 1 - side, self.number(div) // 8 % 4, False
        if self.headquarters_of(self.number(div) // 32, group) == div:
            p = self.leader(other, group)
            if not m[p + 0x1E] & 0x80:
                self.replace_officer(p)
                hit = True
        if self.army_division(other) == div:
            for post in (3, 2):
                p = self.post(other, post)
                if rnd(10) == 4 and not m[p + 0x1E] & 0x80:
                    self.replace_officer(p)
                    hit = True
            p = self.post(other, 1)
            if rnd(20) == 4:
                m[p + 0x1E] |= 0x80                            # the commander of the side, no successor
                hit = True
        if hit:
            self.experience(side, 2)
            for q in self.chain(div):
                self.less_byte(q + 9, rnd(20) + 30)

    def watch_city(self, side, city):                          # 1e8e:0910
        if self.succeeds(side, lambda e: e):
            self.m[city + 0x43] |= 0x40
            self.experience(side, 2)

    def watch_division(self, side, div):                       # 1e8e:09b8
        if self.succeeds(side, lambda e: e):
            for q in self.chain(div):
                self.m[q + 0xC] |= 2
            self.m[VIEW] = self.m[VIEWER] = 0xFF
            self.m[div + 0x15] |= 0x20
            self.experience(side, 2)
