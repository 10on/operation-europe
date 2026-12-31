"""Movement on the strategic map and losses outside battles (hub #83) on a DGROUP image. Rules: docs/MOVEMENT.md.

    s = Movement(dgroup)
    s.march(div, into)                     # 42e6:0732: one turn of a division with a target; into: it may enter the target cell itself
    s.casualties(div, 100, 3, 15)          # 27c4:0b1c: mines, storms, raids
"""
import math

import battle_sim as bs
import strategy_model as st

QUEUE = 0x20A6                                                 # divisions without a way, one for each army
AT_DIVISION, AT_CITY = (2, 9, 11, 12), (1, 8, 10)              # kinds of orders whose target is a division / must be a city


class Movement(st.Strategy):
    def speed(self, div):                                      # 42e6:06ba: points a turn
        side, group = self.number(div) // 32, self.number(div) // 8 % 4
        n = (self.m[self.leader(side, group) + 0x13] + self.mean(div, 10) + self.mean(div, 9)) // 3
        return math.isqrt(max(n - self.mean(div, 11), 0)) + (0 if self.w(0x5E + 2 * side) else self.m[0x4B]) & 0xFF

    def target(self, div):                                     # 245c:02ea: cell of the current order
        kind = self.m[div + 0xE]
        if kind in AT_DIVISION:
            d = self.w(div + 0xC)
            return self.m[d + 2], self.m[d + 3]
        return self.m[div + 0xC], self.m[div + 0xD]

    def around_cell(self, x, y):
        for d in range(8):
            a, b = x + self.m[0x536C + d] - 1, y + self.m[0x5374 + d] - 1
            if 0 <= a < 40 and 0 <= b < 40:
                yield a, b

    def field(self, div, side, goal, start):                   # 42e6:00d8: Dijkstra from the goal until it touches the start
        f = {goal: 0}
        self.dist, queue, i = f, [goal], 0
        while i < len(queue):
            here = queue[i]
            for c in self.around_cell(*here):
                if not self.land(*c):
                    continue
                if c == start:
                    return True
                if c not in f:
                    cost = self.entry_cost(*c, div, side)
                    if cost != 0xFF:
                        f[c] = cost + f[here]
                        k = len(queue)
                        while f[c] < f[queue[k - 1]]:          # not before the head: its distance is not greater
                            k -= 1
                        queue.insert(k, c)
            i += 1
        return False

    def next_cell(self, at, to):                               # 27c4:1346
        near = abs(at[0] - to[0]), abs(at[1] - to[1])
        best, cell = 0xFFFF, None
        for c in self.around_cell(*at):
            v = self.dist.get(c, 0xFFFF)
            if v < best or v == best and abs(c[0] - to[0]) <= near[0] and abs(c[1] - to[1]) <= near[1]:
                best, cell = v, c
        return best, cell

    def unmark(self, div):                                     # 245c:0e2a
        self.m[div + 0x15] &= 0xFB
        self.m[bs.MAP + self.m[div + 2] + 40 * self.m[div + 3]] &= 0xCF

    def march(self, div, into=1):
        m, side = self.m, self.number(div) // 32
        speed = self.speed(div)
        self.add_byte(div + 0x14, speed, 99)
        here = lambda: (m[div + 2], m[div + 3])
        if not any(c != 0xFF and c <= m[div + 0x14] for c in (self.entry_cost(*q, div, side) for q in self.around_cell(*here()))):
            return self.save()
        ready = False
        while True:
            if not ready and m[div + 4] != 0xFF and max(abs(m[div + 4] - m[div + 2]), abs(m[div + 5] - m[div + 3])) >= 3:
                if self.field(div, side, (m[div + 4], m[div + 5]), here()):      # still far from the waypoint: a way to it only
                    ready = True
                else:
                    m[div + 4] = 0xFF
            if not ready:
                goal = self.target(div)
                if not self.field(div, side, goal, here()):
                    q = QUEUE + 2 * (4 * side + self.number(div) // 8 % 4)
                    if not self.w(q) or self.number(div) % 8 == 6:               # the Engineer division has priority
                        self.put(q, div)
                    m[div + 4] = 0xFF
                    return self.save()
                at = here()
                for _ in range(10):                            # the waypoint: ten cells ahead
                    if at == goal:
                        break
                    at = self.next_cell(at, goal)[1]
                m[div + 4], m[div + 5] = at
                ready = True
            old = here()
            self.dist[old] = 0xFFFF
            left, cell = self.next_cell(old, (m[div + 4], m[div + 5]))
            if left == 0xFFFF or not into and left == 0:
                return self.save()
            city, other = self.city_at(*cell), self.division_at(*cell)
            if city and self.owner(city) != side or other and self.number(other) // 32 != side:
                self.dist[cell] = 0xFFFF                       # look for another neighbour
                continue
            cost = self.entry_cost(*cell, div, side)
            m[div + 0x14] = min(max(cost, speed), m[div + 0x14])
            if m[div + 0x14] < cost or self.side_at(*cell) != 0xFF:
                return self.save()
            if not self.can_move(div):
                m[div + 0x14] = 0
                return self.save()
            self.unmark(div)
            m[div + 2], m[div + 3] = cell
            m[div + 0x14] -= cost
            self.mark(div)
            for q in self.chain(div):
                self.put(q + 5, min(self.w(q + 3), self.w(q + 5)))
            if m[bs.MAP + cell[0] + 40 * cell[1]] & 0xC0:
                self.mine(div, side, old)
                if not self.w(div):
                    return self.save()
            else:
                self.look(div, side)
            self.mark(div)
            self.move_fuel(div)
            if self.contact(div, side) or left == 0:
                return self.save()

    def contact(self, div, side):                              # 42e6:051e: a seen enemy beside stops the march
        for c in self.around_cell(self.m[div + 2], self.m[div + 3]):
            if self.side_at(*c) == 1 - side and self.seen(self.division_at(*c)):
                return True
        return False

    def mine(self, div, side, old):                            # 42e6:05a8
        if self.number(div) % 8 != 6:
            self.casualties(div, 100, 3, 15)
        self.m[bs.MAP + self.m[div + 2] + 40 * self.m[div + 3]] |= 0x80 if side else 0x40
        self.unmark(div)
        self.m[div + 2], self.m[div + 3] = old
        self.m[div + 0x14] = 0

    def look(self, div, side):                                 # 42e6:0368
        m = self.m
        sight = m[0xC124 + m[0x48]] // (1 if 5 <= m[0x47] < 20 else 2)
        nearest = 0xFF
        for n in range(32):
            e = bs.DIVISIONS + bs.DIV * (32 * (1 - side) + n)
            if not m[e + 0x15] & 4:
                continue
            d = max(abs(m[div + 2] - m[e + 2]), abs(m[div + 3] - m[e + 3]))
            if d < sight and self.under_control(div):
                for q in self.chain(e):
                    if self.rng.random(sight) >= d:
                        m[q + 12] |= 2
            if self.under_control(e):
                nearest = min(nearest, d)
        if nearest != 0xFF and not m[div + 0x15] & 0x20:
            for q in self.chain(div):
                if self.rng.random(sight) >= nearest:
                    m[q + 12] |= 2
                elif self.rng.random(10 * sight) == 0:
                    m[q + 12] &= 0xFD

    # losses outside battles
    def casualties(self, div, chance, least, spread, foot=False):
        """Every battalion loses least + random(spread) machines with `chance` %, else random(spread / 2); foot: infantry loses 6..15 times more."""
        m, side, army = self.m, self.number(div) // 32, self.number(div) // 8
        front, chief = self.army_division(side) == div, self.headquarters_of(side, army % 4) == div
        part = [self.percent(self.w(div + 6 + 2 * i), n) for i, n in enumerate(self.need(div))]
        for q in list(self.chain(div)):
            infantry = self.cat(q) == 0
            n = self.rng.random(spread) + least if self.rng.random(100) < chance else self.rng.random(spread >> 1)
            if foot and infantry:
                n *= self.rng.random(10) + 6
            n = min(n, self.w(q + 3))
            if not n:
                continue
            self.put(q + 3, self.w(q + 3) - n)
            lead = m[q + 12] & 1
            if lead:
                for p in ([self.post(side, k) for k in (1, 2, 3)] if front else []) + ([self.leader(side, army % 4)] if chief else []):
                    self.officer_hit(p, side)
                if self.rng.random(100) == 0 and self.under_control(div):
                    m[div + 0x15] &= 0xFD                      # radio
            if not self.w(q + 3):
                self.battalion_lost(q, div, side, army, lead, front, chief)
                continue
            self.add_byte(q + 11, 2 * math.isqrt(least))
            r = self.rng.random(5)
            self.less_byte(q + 9, (m[q + 11] // 20 + 1) * math.isqrt(n // 10 if infantry else n) + r)
            if not infantry:
                self.add_capped(q + 5, self.rng.random(n // 3), self.w(0x3130 + 2 * self.cat(q)))
        m[div + 0x14] = 0
        for i, (n, p) in enumerate(zip(self.need(div), part)):
            self.put(div + 6 + 2 * i, bs.muldiv(n, p, 100))
        return self.save()

    def percent(self, have, need):                             # 245c:09aa
        return min(bs.muldiv(have, 100, need), 999) if need else 999

    def battalion_lost(self, q, div, side, army, lead, front, chief):            # 245c:0428
        m = self.m
        p = div
        while self.w(p) != q:
            p = self.w(p)
        self.put(p, self.w(q))
        m[q + 12] &= 0xFB
        if self.w(div):
            if lead:                                           # 27c4:0ace
                m[min(self.chain(div), key=lambda k: m[0x838E + self.cat(k)]) + 12] |= 1
            return
        self.unmark(div)
        left = [d for d in range(bs.DIVISIONS + bs.DIV * 8 * army, bs.DIVISIONS + bs.DIV * 8 * (army + 1), bs.DIV) if m[d + 0x15] & 4]
        if left:
            if chief:
                m[left[0] + 0x15] |= 1
            return
        m[0x784 + 17 * army] &= 0xFB
        m[self.leader(side, army % 4) + 0x1C] = 0
        if front:                                              # 27c4:0a44
            for a in range(4 * side, 4 * side + 4):
                if m[0x784 + 17 * a] & 4:
                    m[0x784 + 17 * a] |= 2
                    break

    def officer_hit(self, p, side):                            # 27c4:086e
        m, rnd = self.m, self.rng.random
        if m[p + 0x1E] & 0x80:
            return
        well, hit = not m[p + 0x1E] & 0x40, None
        if m[p + 0x1C] & 4:
            if well and rnd(20) == 2:
                hit = "hurt"
            elif rnd(40) == 4:
                hit = "dead"
        if m[p + 0x1E] & 7 in (2, 3):
            if well and rnd(30) == 2:
                hit = "hurt"
            elif rnd(50) == 4:
                hit = "dead"
        if m[p + 0x1E] & 7 == 1 and self.w(0x5E + 2 * side) == 1:
            if well and rnd(40) == 2:
                hit = "now"
            elif rnd(60) == 4:
                m[p + 0x1E] |= 0x80
                return
        if hit == "hurt" and self.w(0x5A + 2 * side) == 1:     # the message shows the successor and puts the man back
            keep = m[p:p + 31]
            self.replace_officer(p)
            m[p:p + 31] = keep
        if hit in ("hurt", "now"):
            self.less_byte(p + 0x16, rnd(20) + 10)
            m[p + 0x1E] |= 0x40
        elif hit == "dead":
            self.replace_officer(p)


class Incidents(Movement):
    """208c:155c, every hour: random events of single campaigns (hub #103)."""
    def weak(self, div):                                       # 208c:05d8
        q = list(self.chain(div))
        if not q:
            return False
        if self.mean(div, 9) < self.rng.random(20) + 20 and self.mean(div, 11) > 50 - self.rng.random(20):
            return True
        return sum(self.w(p + 3) // (1 if self.cat(p) else 10) for p in q) < self.rng.random(20) + 20

    def partisans(self):                                       # 208c:06ba: Kursk, Normandy, Ardennes against the Axis
        if self.campaign in (2, 3, 4):
            for n in range(32):
                div = bs.DIVISIONS + bs.DIV * n
                if self.m[div + 0x15] & 4 and (n % 8 == 7 or self.weak(div)) and self.rng.random(100) == 0:
                    self.casualties(div, 10, 10, 5, True)
        return self.save()

    def fleet(self):                                           # 208c:0838: Normandy, the ten northern rows, clear or cloudy
        if self.campaign == 3 and self.m[0x48] < 2:
            for n in range(32):
                div = bs.DIVISIONS + bs.DIV * n
                if self.m[div + 0x15] & 4 and self.m[div + 3] < 10 and self.rng.random(50) == 0:
                    self.casualties(div, 20, 20, 5)
        return self.save()

    def rockets(self):                                         # 208c:0ab6: Normandy from June 13, 8:00..16:59, clear or cloudy, against seen Allies
        m = self.m
        if self.campaign == 3 and m[0x45] > 5 and (m[0x45] != 6 or m[0x46] > 12) and 8 <= m[0x47] <= 16 and m[0x48] < 2:
            for n in range(32, 64):
                div = bs.DIVISIONS + bs.DIV * n
                if m[div + 0x15] & 4 and self.seen(div) and self.rng.random(150 - 20 * self.level(1)) == 0:
                    self.casualties(div, 15, 30, 10)
        return self.save()
