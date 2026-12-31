"""Battle on the tactical map of main.exe with the orders of the computer, in plain Python (hub #104-#109).

    b = Tactics(dgroup)       # bytearray: 64 KB of DGROUP with the map of the battle prepared (after 3a96:0592)
    b.deploy(); b.fight()     # 3af1:0fa0, 3673:1676 and 3673:15e4: the whole battle when the computer leads both sides
    b.orders()                # 3c49:15de: only the orders of the computer for a round
    b.act(q)                  # 3673:0d2e: one tick of one regiment

The names of the methods carry the Ghidra address of the function they repeat. Rules in words: docs/BATTLE_AI.md, docs/COMBAT.md.
Checked against the game's code: tests/test_tactical_battle.py (Unicorn).
"""
import battle_sim as bs
import combat_model as cm
from battle_sim import CELL_X, CELL_Y, COMMAND, DESTROYED, GARRISON, LISTS, MAP, RETREAT, ROUND, WINNER

GRID, LAND = 0x3CA2, 0xCF00               # 14 x 14 bytes: who stands (bits 0-1: side + 1) and zone (bits 4-7: 1..8 edge, 9 centre); kind of land
SIDE_NO, SLOT_NO, KINDS, TARGETS, ONE, EXIT = 0x3C99, 0x3C9C, 0x3D68, 0x3D7A, 0x3DA0, 0x3DA8
FROM_X, FROM_Y, FORTS = 0x2FA4, 0x2FA5, 0x3DBE
GO, ATTACK, MARCH, LEAVE, STAND, NOTHING = range(6)          # orders, +7 of the battle record; bit 7: the goal is a regiment
FAR = 0xFFFF
FACE_FROM, FACE_TO = (2, 1, 3, 2, 3, 2, 0, 3), (3, 0, 2, 3, 2, 3, 1, 2)
nibble = lambda v: -(v & 7) if v & 8 else v


class Tactics(bs.Battle):
    # records and cells
    def rec(self, q):
        return self.w(q + 7)

    def at(self, q):
        r = self.rec(q)
        return self.m[r], self.m[r + 1]

    def alive(self, q):                                        # 3864:1794: on the map
        return not self.m[self.rec(q)] & 0x80 and bool(self.m[q + 0xC] & 4)

    def seen(self, q):                                         # 3864:1786
        return bool(self.m[q + 0xC] & 2)

    def side(self, q):                                         # 3864:000e
        return self.m[q + 0xC] >> 7

    def reach(self, q):
        return self.m[self.type(q) + 11]

    def needs_fuel(self, q):
        return self.m[self.type(q) + 10] != 0

    def order(self, q):                                        # 3864:1728
        return self.m[self.rec(q) + 7] & 0x7F

    def aimed(self, q):                                        # 3864:17f6
        return self.m[self.rec(q) + 7] >> 7

    def aim(self, q):
        return self.w(self.rec(q) + 5)

    def goal(self, q):
        r = self.rec(q)
        return self.m[r + 5], self.m[r + 6]

    def present(self, div):                                    # 3864:17ae
        return any(self.alive(q) for q in self.chain(div))

    def busy(self, x, y):                                      # 3864:1852
        return self.m[GRID + x + 14 * y] & 3 != 0

    def zone(self, x, y):
        return self.m[GRID + x + 14 * y] >> 4

    def land(self, x, y):                                      # 3808:034a
        return self.m[0xB31A + (self.m[LAND + x + 14 * y] & 0x3F)]

    def cost(self, x, y, q):                                   # 3a4a:0058
        return self.m[0x3DFE + 8 * self.land(x, y) + self.cat(q)]

    def passable(self, x, y, q):                               # 3808:036c
        return self.cost(x, y, q) != 0xFF

    def distance(self, a, b):                                  # 27c4:1424
        return max(abs(a[0] - b[0]), abs(a[1] - b[1]))

    def regiment_at(self, x, y):                               # 3808:0556
        for i in range(18):
            d = self.w(LISTS + 2 * i)
            for q in self.chain(d) if d else ():
                if self.at(q) == (x, y):
                    return q
        return 0

    def by_player(self, div):                                  # 3808:0534
        s = self.side_of(div)
        return self.w(COMMAND + 2 * s) != 0 and self.w(0x5E + 2 * s) == 1

    def fights(self, q):                                       # 3864:1906
        return self.arrived(self.division_of(q))

    # the way
    def around(self, x, y):                                    # 3808:04e8
        for d in range(4):
            a, b = x + self.m[0xB346 + d] - 1, y + self.m[0xB34A + d] - 1
            if 0 <= a < 14 and 0 <= b < 14:
                yield a, b

    def way(self, start, end, q, through=False):               # 3a4a:0110: field of costs from start; the search stops beside end
        self.field = far = [FAR] * 196
        first = start[0] + 14 * start[1]
        far[first] = 0
        queue, i, end = [first], 0, tuple(end)
        while i < len(queue):
            c = queue[i]
            for x, y in self.around(c % 14, c // 14):
                if (x, y) == end:
                    return True
                n = x + 14 * y
                if far[n] == FAR:
                    k = 0xFF if self.busy(x, y) and not through else self.cost(x, y, q)
                    if k != 0xFF:
                        v = far[n] = far[c] + k
                        j = len(queue)
                        while v < far[queue[j - 1]]:
                            j -= 1
                        queue.insert(j, n)
            i += 1
        return False

    def nearest(self, x, y):                                   # 3a4a:0088: the best step towards the start of the field and its cost
        best, cell = FAR, None
        for a, b in self.around(x, y):
            if self.field[a + 14 * b] < best:
                best, cell = self.field[a + 14 * b], (a, b)
        return best, cell

    def step_time(self, x, y, q):                              # 3808:03a4
        k = self.cost(x, y, q)
        if k == 0xFF:
            return 0xFF
        o, cat = self.commander(q), self.cat(q)
        speed = self.m[self.type(q) + 8] * (2 if cat == 0 else 1)
        base = max(self.m[0x3DFE + cat], 1)
        slow = int((100 - speed) / 3) * k * 10
        v = int(slow / (base * 10)) - (self.m[o + 0x1B] // 5 + self.m[o + 0x13]) // 20 - self.m[q + 10] // 20 + 3 + self.m[q + 11] // 20
        return max(5, min(int(v / 2), 250))

    # orders
    def set_order(self, q, kind, x, y):
        r = self.rec(q)
        self.m[r + 5], self.m[r + 6], self.m[r + 7], self.m[r + 2] = x, y, kind, 0xFF

    def stand(self, q, kind=STAND):                            # 3c49:0406
        self.set_order(q, kind, *self.at(q))

    def march(self, q, x, y):                                  # 3c49:08b0
        self.set_order(q, MARCH, x, y)

    def follow(self, q, target, kind=MARCH):
        r = self.rec(q)
        self.put(r + 5, target)
        self.m[r + 7], self.m[r + 2] = kind | 0x80, 0xFF

    def slot_of(self, div):
        for i in range(18):
            if self.w(LISTS + 2 * i) == div:
                return i

    def target_division(self, q):                              # 3c49:00ce
        t = self.w(TARGETS + 2 * self.slot_of(self.division_of(q)))
        return t if t and self.present(t) else 0

    def hit(self, a, d):                                       # 3808:0224
        v = a - d + 30
        return min(v, 99) if v >= 1 else 0 if v < -14 else 1

    def weapon(self, q, t):                                    # 3808:025e
        return self.m[self.type(q) + (5 if t and self.cat(t) == 3 else 6)]

    def armour(self, q):                                       # 3808:02b8
        return self.m[self.type(q) + 7]

    def pick(self, div, how, q):                               # 3c49:0148: 0 nearest, 1 most dangerous one that can be hurt, 2 weakest armour
        best, chosen, danger = FAR, 0, 0
        for e in self.chain(div):
            if not self.alive(e) or not self.seen(e):
                continue
            if how == 0:
                if self.way(self.at(e), self.at(q), q):
                    v = self.nearest(*self.at(q))[0]
                    if v < best:
                        best, chosen = v, e
            elif how == 1:
                threat = self.hit(self.weapon(e, q), self.armour(q))
                if danger < threat and self.hit(self.weapon(q, e), self.armour(e)) > 1 and self.way(self.at(e), self.at(q), q):
                    danger, chosen = threat, e
            else:
                v = self.armour(e)
                if v < best and self.way(self.at(e), self.at(q), q):
                    best, chosen = v, e
        return chosen

    def random_place(self, div):                               # 3c49:032c: somewhere in the zone where that division came from
        d, tries = self.direction(div), 0
        while True:
            tries += 1
            if tries > 5000:
                raise RuntimeError("no place in the zone: the game would hang")
            for y in range(5, 9) if d == 9 else range(14):
                for x in range(5, 9) if d == 9 else range(14):
                    if (d == 9 or self.zone(x, y) == d + 1) and self.passable(x, y, self.mover) and self.rng.random(100) < (15 if d == 9 else 30):
                        return x, y

    def hunt(self, div, how, q):                               # 3c49:0926, 0940, 095a, 08d6
        t = self.pick(div, how, q)
        if t:
            self.follow(q, t)
        else:
            self.mover = q
            self.march(q, *self.random_place(div))

    def way_out(self, x, y, d):                                # 3c49:0432: a cell of the edge through which the division may leave
        z = self.zone(x, y)
        if self.busy(x, y) or not 0 < z < 9 or (0 < x < 13 and 0 < y < 13):
            return False
        if d != 9:
            return d == z - 1
        cell = self.neighbour(z - 1)
        if not cell or self.division_at(*cell):
            return False
        div, city = self.slot(self.m[SIDE_NO], self.m[SLOT_NO]), self.city_at(*cell)
        if city and self.m[city + 0x43] >> 4 & 1 != self.side_of(self.w(LISTS + 18)):
            return False
        land = self.m[MAP + cell[0] + 40 * cell[1]]
        if any(self.m[0x76 + 5 * (land & 15) + self.m[0xB9E2 + self.cat(p)]] == 0xFF for p in self.chain(div)):
            return False
        if land & 0xC0 and land & (0x80 if self.side_of(div) else 0x40):
            return False
        return div == GARRISON or self.m[EXIT] in (z - 1, 0xFF)

    def leave_order(self, q):                                  # 3c49:06d6, 05ca
        div = self.division_of(q)
        d = self.direction(div)
        if d == 9 and div != GARRISON and not any(self.order(p) == LEAVE for p in self.chain(div)):
            self.m[EXIT] = 0xFF
        best, cell = FAR, None
        for y in range(14):
            for x in range(14):
                if self.passable(x, y, q) and self.way_out(x, y, d) and self.way((x, y), self.at(q), q):
                    v = self.nearest(*self.at(q))[0]
                    if v < best:
                        best, cell = v, (x, y)
        if not cell:
            return False
        self.set_order(q, LEAVE, *cell)
        if d == 9 and div != GARRISON:
            self.m[EXIT] = self.zone(*cell) - 1 & 0xFF
        return True

    def leave_or_stand(self, q):                               # 3c49:1320
        if not self.leave_order(q):
            self.stand(q)

    def kind(self, div, everybody):                            # 3c49:0768: 0 armour, 1 fast troops, 2 with artillery, 3 infantry, 4 no fighters
        n, c = 0, [0] * 6
        for q in self.chain(div):
            if not self.alive(q):
                continue
            n += 1
            if self.seen(q) or everybody:
                if self.reach(q) >= 2:
                    c[5] += 1
                elif self.m[self.type(q) + 8] < 0x3D or self.cat(q) != 3:
                    c[self.m[0xB9EA + self.cat(q)]] += 1
                else:
                    c[1] += 1
        if c[4]:
            return 4
        if c[5] and n - c[5] < 4:
            return 2
        if c[2] >= 2 * n // 3 or c[2] > 2:
            return 0
        return 1 if c[1] >= 2 * n // 3 or c[1] > 2 else 3

    def strength(self, i, everybody):                          # 3c49:0edc
        s = 0
        for k in range(9):
            d = self.slot(i, k)
            for q in self.chain(d) if d else ():
                if self.alive(q) and (everybody or self.seen(q) and self.fights(q)):
                    men = self.w(q + 3)
                    s += 1 if self.cat(q) in (5, 6, 7) else men // 10 + 1 if self.cat(q) == 0 else men
        return max(s & 0xFFFF, 1)

    def balance(self, div):                                    # 3c49:0fc4: 1 hopeless .. 5 overwhelming
        i = self.m[SIDE_NO]
        s = [self.strength(k, i == k) for k in range(2)]
        own, enemy = s[i], s[1 - i]
        ratio = max(s) // min(s)
        if ratio > 5:
            first = self.division_at(self.m[FROM_X], self.m[FROM_Y])
            if first:
                if first != div:
                    return 5 if enemy <= own else 1
                ratio = 5
        if own <= enemy:
            return 3 if ratio < 2 else 2 if ratio == 2 or div == GARRISON else 1
        return 3 if ratio < 2 else 4 if ratio == 2 else 5

    def spirit(self, div):                                     # 3c49:10f8: 1 leaves the battle .. 5; below zero it wraps to 5
        v, regs = self.balance(div), list(self.chain(div))
        mean = lambda f: (sum(self.m[q + f] for q in regs) & 0xFFFF) // max(len(regs), 1)
        nine, ten, tired = mean(9), mean(10), mean(11)
        v += -1 if nine < 20 else 2 if nine > 80 else 1 if nine > 60 else 0
        v += -1 if ten < 10 else 1 if ten > 60 else 0
        v -= 2 if tired > 80 else 1 if tired > 60 else 0
        side = self.side_of(div)
        o = self.post(side, 1) if div == GARRISON else self.leader(side, self.group(div))
        if o and not self.m[o + 0x1E] & 0x80:
            b = self.m[o + 0x15]
            v += -2 if b < 10 else -1 if b < 30 else 3 if b > 90 else 2 if b > 80 else 1 if b > 70 else 0
        return min(max(v & 0xFF, 1), 5)

    def choose_division(self, i, k):                           # 3c49:13be: whom the division fights
        p = TARGETS + 2 * (9 * i + k)
        if self.w(p) and self.present(self.w(p)):
            return
        self.put(p, 0)
        d = self.direction(self.slot(i, k))
        cell = lambda v: (self.m[v + 2], self.m[v + 3])
        if d == 9:
            if cell(self.slot(0, 0)) == (self.m[FROM_X], self.m[FROM_Y]):
                self.put(p, self.slot(0, 0))
        elif i == 1:
            for j in range(9):
                e = self.slot(0, j)
                if e and self.direction(e) in (self.m[0xBA2E + 2 * d], self.m[0xBA2F + 2 * d]):
                    self.put(p, e)
        else:
            for e in (self.slot(1, 0), self.slot(1, 1)):
                if cell(e) == self.here:
                    self.put(p, e)
                    break
        if not self.w(p):
            self.put(p, self.slot(1 - i, 0))

    def orders(self):                                          # 3c49:15de
        one = self.w(ONE)
        if one:
            div = self.division_of(one)
            self.m[SIDE_NO] = i = int(self.side_of(div) != self.side_of(self.slot(0, 0)))
            for k in range(9):
                if self.slot(i, k) == div:
                    self.m[SLOT_NO] = k
                    break
            self.command(one)
            self.put(ONE, 0)
            return
        for i in range(2):
            self.m[SIDE_NO] = i
            for k in range(9):
                self.m[SLOT_NO] = k
                div = self.slot(i, k)
                if div and not self.by_player(div) and self.arrived(self.division_of(self.w(div))):
                    self.division_orders(div)

    def division_orders(self, div):                            # 3c49:155e
        i, k = self.m[SIDE_NO], self.m[SLOT_NO]
        spirit = self.spirit(div) if self.w(div + 6) else 1
        self.m[KINDS + 9 * i + k] = self.kind(div, True) | spirit << 4
        self.choose_division(i, k)
        for q in self.chain(div):
            if self.alive(q):
                self.command(q)

    def command(self, q):                                      # 3c49:1334, 0e1a
        div = self.division_of(q)
        if self.needs_fuel(q) and not self.w(div + 8):
            return self.stand(q)
        state = self.m[KINDS + self.slot_of(div)]
        if not self.w(div + 6) or state & 15 == 4 or state >> 4 == 1:
            return self.leave_or_stand(q)
        t = self.target_division(q)
        if div == GARRISON:                                    # 3c49:12c6
            if t and self.reach(q) < 2 and self.spirit(t) < 3:
                return self.hunt(t, 0, q)
            return self.stand(q)
        if not t:
            return self.stand(q)
        way = self.m[0xBA1A + 5 * (state & 15) + self.kind(t, False)]
        if way == 0:
            self.hunt(t, 1, q)
        elif way == 1:
            self.hunt(t, 0, q)
        elif way == 2:
            self.hunt(t, 2, q)
        elif way == 3:
            self.guns_first(t, q)
        elif way == 4:
            self.support(q) if self.reach(q) > 1 else self.cover(q)
        elif way == 5 and not self.around_flank(t, q):
            self.hunt(t, 0, q)

    def guns_first(self, div, q):                              # 3c49:0b42, 0aa6
        for e in self.chain(div):
            if self.alive(e) and self.reach(e) >= 2 and self.passable(*self.at(e), q) and self.way(self.at(e), self.at(q), q):
                return self.follow(q, e, MARCH if self.cat(q) == 3 else ATTACK)
        self.hunt(div, 0, q)

    def support(self, q):                                      # 3c49:0d9e: artillery
        if not self.best_target(q):
            t = self.target_division(q)
            if t:
                self.mover = q
                return self.march(q, *self.random_place(t))
        self.stand(q)

    def cover(self, q):                                        # 3c49:0be8: the others stand before their artillery
        div = self.division_of(q)
        gun = next((p for p in self.chain(div) if self.alive(p) and self.reach(p) >= 2), 0)
        if not gun:
            return self.stand(q)
        d = self.direction(div)
        if d == 9:
            d = 7 - self.direction(self.target_division(q)) & 0xFF
        gx, gy = self.at(gun)
        best, cell = FAR, None
        for i in range(5):
            b = self.m[0xB9F2 + 5 * d + i & 0xFFFF]
            x, y = gx + nibble(b >> 4), gy + nibble(b & 15)
            if not (0 <= x < 14 and 0 <= y < 14):
                continue
            if (x, y) == self.at(q):
                return self.stand(q)
            if not self.busy(x, y) and self.way((x, y), self.at(q), q):
                v = self.nearest(b >> 4, b & 15)[0]            # the game measures from the offsets, not from the regiment
                if v < best:
                    best, cell = v, (x, y)
        if cell and self.passable(*cell, q) and self.way(cell, self.at(q), q):
            return self.march(q, *cell)
        self.stand(q)

    def around_flank(self, div, q):                            # 3c49:0974: to the edge where the target came from
        d = self.direction(div)
        if d == 9:
            d = self.m[EXIT]
        if d == 0xFF:
            return False
        best, cell = FAR, None
        for y in range(14):
            for x in range(14):
                if (x in (0, 13) or y in (0, 13)) and self.zone(x, y) == d + 1 and self.passable(x, y, q) and not self.busy(x, y) \
                        and self.way((x, y), self.at(q), q):
                    v = self.nearest(*self.at(q))[0]
                    if v < best:
                        best, cell = v, (x, y)
        if cell:
            self.march(q, *cell)
        return bool(cell)

    # what a regiment does in a tick
    def value(self, e, q):                                     # 3864:1424
        if self.aimed(q) and self.aim(q) == e:
            return 200
        a = self.hit(self.weapon(q, e), self.armour(e))
        if a < 5:
            return a
        v = (a >> 1) + self.hit(self.weapon(e, q), self.armour(q))
        return v + (50 if self.distance(self.at(e), self.at(q)) == 1 else 0) & 0xFF

    def best_target(self, q):                                  # 3864:14cc
        n, (x0, y0) = self.reach(q), self.at(q)
        best, chosen = 0, 0
        for y in range(y0 - n, y0 + n + 1):
            for x in range(x0 - n, x0 + n + 1):
                if 0 <= x < 14 and 0 <= y < 14 and self.busy(x, y):
                    e = self.regiment_at(x, y)
                    if e and self.alive(e) and self.side(e) != self.side(q) and self.seen(e):
                        v = self.value(e, q)
                        if best < v:
                            best, chosen = v, e
        return chosen

    def finished(self, q):                                     # 3864:15ec
        if self.order(q) == STAND:
            return False
        if self.order(q) == MARCH:
            return not self.alive(self.aim(q)) if self.aimed(q) else self.goal(q) == self.at(q)
        return True

    def again(self, q):                                        # 3864:1646: a new order after the old one
        div = self.division_of(q)
        if not self.w(div + 6):
            self.stand(q, NOTHING)
        elif not self.needs_fuel(q) or self.w(div + 8):
            if not self.by_player(div):
                if self.finished(q) and not self.over():
                    self.put(ONE, q)
                    self.orders()
                return
            if not self.finished(q):
                return
            self.stand(q)
        else:
            self.stand(q)
        self.m[self.rec(q) + 8] = 0

    def turn(self, q, face):                                   # 3673:020a
        self.m[self.rec(q) + 9] = 0 if self.cat(q) == 0 else face

    def face_cell(self, q, x, y):                              # 3673:0008
        a, b = self.at(q)
        return (2 if x < a else 3) if x != a else 0 if y < b else 1

    def face_unit(self, q, t):                                 # 3673:003e
        (x, y), (a, b) = self.at(q), self.at(t)
        if abs(y - b) <= abs(x - a):
            return 3 if x - a < 1 else 2
        return 1 if y - b < 1 else 0

    def act(self, q):                                          # 3673:0d2e
        order = self.order(q)
        if order == GO:
            if self.walk(q, self.m[self.rec(q) + 8]) == 3:
                self.again(q)
        elif order == ATTACK:
            self.attack(q)
        elif order == MARCH:
            self.march_on(q)
        elif order == LEAVE:
            if self.walk(q, self.m[self.rec(q) + 8]) == 3:
                self.go_off(q)
        elif order == STAND:
            self.stay(q)

    def wait_or_fire(self, q, t):
        """Fires at t if it is ready, else turns to it and goes on loading."""
        r = self.rec(q)
        if self.readiness(q) <= self.m[r + 8]:
            self.fire(q, t)
            return True
        if self.cat(q):
            self.turn(q, self.face_unit(q, t) if t else self.face_cell(q, *self.goal(q)))
        return False

    def attack(self, q):                                       # 3673:07cc
        n = self.m[self.rec(q) + 8]
        t = 0
        if self.aimed(q):
            t = self.aim(q)
            if not self.alive(t) or not self.seen(t):          # 3673:0164
                self.again(q)
            near = self.alive(t) and self.seen(t) and self.distance(self.at(t), self.at(q)) <= self.reach(q)
            if not near:
                if self.order(q) == ATTACK:
                    self.walk(q, n)
                return
        elif self.distance(self.at(q), self.goal(q)) > self.reach(q):
            self.walk(q, n)
            return
        if not self.wait_or_fire(q, t):
            self.m[self.rec(q) + 8] = n + 1 & 0xFF

    def march_on(self, q):                                     # 3673:0902
        n = self.m[self.rec(q) + 8]
        if not self.aimed(q) or self.alive(self.aim(q)):
            t = self.best_target(q)
            if t:
                if not self.wait_or_fire(q, t):
                    self.m[self.rec(q) + 8] = n + 1 & 0xFF
                return
            if self.walk(q, n) != 3:
                return
        self.again(q)

    def stay(self, q):                                         # 3673:0c86
        n = self.m[self.rec(q) + 8]
        if self.fights(q):
            t = self.best_target(q)
            if t and self.wait_or_fire(q, t):
                return
        if self.rng.random(10) < 2:
            self.look(q)
        if n < self.readiness(q):
            self.m[self.rec(q) + 8] = n + 1

    def look(self, q):                                         # 3a4a:03ca, 0310
        n, (x0, y0) = self.m[0x3DB6 + self.cat(q)], self.at(q)
        for y in range(y0 - n, y0 + n + 1):
            for x in range(x0 - n, x0 + n + 1):
                e = self.regiment_at(x, y) if 0 <= x < 14 and 0 <= y < 14 else 0
                if e and self.side(e) != self.side(q) and not self.seen(e):
                    chance = (6 - self.distance((x, y), (x0, y0)) & 0xFF) * 20 & 0xFF
                    chance = max(chance - {6: 30, 9: 20, 10: 10}.get(self.land(x, y), 0), 0)
                    chance = max(chance - {2: 10, 3: 15, 4: 30, 5: 25}.get(self.m[0x48], 0), 0)
                    if self.rng.random(100) < chance:
                        self.m[e + 0xC] |= 2

    def next_cell(self, q, n, goal):                           # 3673:0414, 0510: 1 wait, 3 shut in, or the cell
        times = [self.step_time(x, y, q) for x, y in self.around(*self.at(q)) if not self.busy(x, y)]
        best = min(times, default=0xFF)
        if best == 0xFF:
            return 3
        if n < best:
            return 1
        if self.way(goal, self.at(q), q) or self.way(goal, self.at(q), q, through=True):
            return self.nearest(*self.at(q))[1]
        return 0

    def walk(self, q, n):                                      # 3673:0572: 0 a step, 1 not yet, 2 new order, 3 arrived
        r = self.rec(q)
        for attempt in range(2):
            order, aimed = self.order(q), self.aimed(q)
            if order == MARCH and aimed and not self.alive(self.aim(q)):
                self.again(q)
                return 2
            goal = self.at(self.aim(q)) if order in (ATTACK, MARCH) and aimed else self.goal(q)
            if self.m[r + 2] == 0xFF:
                cell = self.next_cell(q, n, goal)
                if cell == 1:
                    self.m[r + 8] = n + 1 & 0xFF
                    return 1
                if cell == 0:
                    return 1
                if cell == 3:
                    self.again(q)
                    return 2
                self.m[r + 4] = cell[0] | cell[1] << 4
                self.m[r + 2] = self.step_time(*cell, q)
            if n < self.m[r + 2]:
                self.m[r + 8] = n + 1
                return 1
            x, y = self.m[r + 4] & 15, self.m[r + 4] >> 4
            done = self.step(q, x, y)
            if done == 2:
                self.again(q)
                return 2
            if done == 3:
                if (order in (GO, LEAVE) or order == MARCH and not aimed) and self.goal(q) == (x, y):
                    return 3
                return 0
        return 1

    def step(self, q, x, y):                                   # 3673:02ee: 1 occupied, 2 cannot, 3 done
        r = self.rec(q)
        if self.needs_fuel(q) and not self.w(self.division_of(q) + 8):
            return 2
        if self.busy(x, y):
            self.m[r + 2] = 0xFF
            return 2 if (self.at(self.aim(q)) if self.aimed(q) else self.goal(q)) == (x, y) else 1
        self.turn(q, self.face_cell(q, x, y))
        self.move(q, x, y)
        self.look(q)
        self.m[r + 8] = 0
        return 3

    def clear(self, x, y):                                     # 3864:176a
        self.m[GRID + x + 14 * y] &= 0xFC

    def occupy(self, q, x, y):                                 # 3864:0f1e
        r = self.rec(q)
        self.m[r], self.m[r + 1] = x, y
        self.m[GRID + x + 14 * y] = self.m[GRID + x + 14 * y] & 0xFC | self.side(q) + 1

    def move(self, q, x, y):                                   # 3864:1288
        old = self.at(q)
        self.occupy(q, x, y)
        self.clear(*old)

    # fire
    def fire(self, q, t):                                      # 3673:0742, 39f5:050e
        if not self.w(self.division_of(q) + 6):
            return self.again(q)
        if self.cat(q):
            self.turn(q, self.face_unit(q, t) if t else self.face_cell(q, *self.goal(q)))
        self.shot(q, t)
        if self.w(DESTROYED):
            if t:
                self.wipe_out(t)
            if not self.over():
                self.again(q)

    def shell_cost(self, t, q):                                # 3808:02d6
        if t:
            return self.ammo_cost(t, q)
        s = self.w(q + 3)
        return s & 0xFF if self.cat(q) else (s // 50 & 0xFF) or 1

    def shot(self, q, t):                                      # 3db6:0cc8
        s, r = self.side(q), self.rec(q)
        if (self.w(0x5A + 2 * s) == 1 or self.seen(q)) and self.reach(q) < 2:      # 3db6:0b0c: the flashes are drawn at random places
            for _ in range(min(self.shell_cost(t, q) // (15 if self.cat(q) else 3) + 1, 5)):
                self.rng.random(8); self.rng.random(10)
        x, y = self.at(t) if t else self.goal(q)
        forts = [FORTS + 3 * i for i in range(10)]
        end = next((i for i, p in enumerate(forts) if self.m[p] == 0xFF), 10)
        fort = next((p for p in forts[:end] if (self.m[p], self.m[p + 1]) == (x, y)), 0)
        city = not t or any((self.m[p], self.m[p + 1]) == (x, y) and self.m[p + 2] for p in forts[:end])
        self.less(self.division_of(q) + 6, self.shell_cost(t, q) // 3)
        T = self.regiment(t) if t else None
        n = cm.losses_tactical(T, self.regiment(q), self.rng, self.m[0x48], self.m[0x3E56 + self.land(x, y)], self.m[0x47], self.m[0x4B],
                               self.distance((x, y), self.at(q)), city)
        self.shots.append((q, t, n))
        self.put(DESTROYED, 0)
        if n and city:
            if fort:
                self.less_byte(fort + 2, n)
                self.less_byte(self.city_at(*self.here) + 0x23, n)
        elif n:
            before = self.w(t + 3)
            self.less(t + 3, n)
            self.lose_supplies(t, before)
            if self.w(t + 3) == 0:
                self.put(t + 5, 0)
                self.put(DESTROYED, 1)
                self.add_byte(q + 10, 1)
                self.add_byte(q + 9, 3)
            elif T.cat:
                k = self.rng.random(300)
                self.add_capped(t + 5, (T.skill * n & 0xFFFF) // (700 - k), self.w(bs.MAX_STRENGTH + 2 * T.cat))
        self.m[r + 8] = 0

    def wipe_out(self, t):                                     # 39f5:0390
        self.clear(self.m[self.rec(t)] & 0x7F, self.m[self.rec(t) + 1] & 0x7F)
        div, lead = self.division_of(t), self.m[t + 0xC] & 1
        self.unlink(t, div)
        if not self.m[div + 0x15] & 4:
            for f in (8, 6, 10):
                self.put(div + f, 0)
        else:
            if lead:                                           # 3beb:05a2
                self.m[0x3C9A], self.m[0x3C9B] = self.side_of(div), 0xFD if div == GARRISON else self.group(div)
                self.new_leader(div)
                for q in self.chain(div):
                    self.less_byte(q + 9, self.rng.random(3) + 2)
                if self.m[div + 0x15] & 1:
                    self.staff_hit(div)
            if self.present(div):
                return
            self.off(div)
        self.leave(div)

    def hit_officer(self, who, side, killed=True):             # 3beb:02dc, 0240
        r = self.rng.random(100)
        if r >= 10:
            return
        p = who()
        if not p or self.m[p + 0x1E] & 0x80 or self.m[p + 0x1E] & 8 and self.rng.random(100) < 50:
            return
        self.put(0x3C9E + 2 * side, 0)
        if r >= 5:
            self.m[p + 0x1E] |= 0x40
            saved = self.m[p:p + 31]
            self.replace_officer(p)                            # only for the text; the record comes back, the random number does not
            self.m[p:p + 31] = saved
            return
        if p != self.post(side, 1):                            # 0240 looks who he is, not in what post he was hit
            self.replace_officer(p)
        else:
            self.m[p + 0x1E] |= 0x80
        self.put(0x3DAA + 2 * side, 1)

    def off(self, div):                                        # the last regiment is gone: 3673:0a42, 39f5:0390
        if div != GARRISON:
            if self.direction(div) == 9:
                self.m[RETREAT] = self.m[EXIT]
            return
        city = self.city_at(*self.here)
        n = sum(1 for q in self.chain(div) if self.m[q + 0xC] & 4 and self.m[self.rec(q)] & 0x80)
        r = self.rng.random(n * 10 + 41)
        for f in (0x19, 0x1B, 0x17):
            self.less(city + f, bs.muldiv(self.w(city + f), r, 100))
        for i in range(6):
            self.put(city + 0x26 + 5 * i, 0)

    def go_off(self, q):                                       # 3673:0a42
        div, r = self.division_of(q), self.rec(q)
        if self.direction(div) == 9:
            x, y = self.neighbour(self.zone(*self.goal(q)) - 1) or self.here
            mine = 0x80 if self.side_of(div) else 0x40
            if self.m[MAP + x + 40 * y] & 0xC0 and not self.m[MAP + x + 40 * y] & mine:
                return self.on_mines(q, div, MAP + x + 40 * y, mine)
        self.clear(*self.at(q))
        self.m[r] |= 0x80
        self.m[r + 1] |= 0x80
        if not self.present(div):
            self.off(div)
            self.leave(div)

    def on_mines(self, q, div, cell, mine):                    # 3673:09bc, 3eab:00c8
        self.m[q + 0xC] |= 2
        before = self.w(q + 3)
        n = sum(self.rng.random(100) < 10 for _ in range(before))
        self.put(DESTROYED, 0)
        if n:
            self.less(q + 3, n)
            self.lose_supplies(q, before)
            if self.w(q + 3) == 0:
                self.put(q + 5, 0)
                self.put(DESTROYED, 1)
            elif self.cat(q):
                self.add_capped(q + 5, self.rng.random(n // 2), self.w(bs.MAX_STRENGTH + 2 * self.cat(q)))
        self.m[self.rec(q) + 8] = 0
        if self.w(DESTROYED):
            self.wipe_out(q)
        self.m[cell] |= mine
        self.m[EXIT] = 0xFF
        if self.present(div):
            for p in self.chain(div):
                if self.order(p) == LEAVE:
                    self.again(p)

    # the battle
    def tick(self):                                            # 3673:0e32, 0df6
        for i in range(18):
            div = self.w(LISTS + 2 * i)
            q = self.w(div) if div else 0
            while q:
                if self.alive(q):
                    self.act(q)
                    if self.over():
                        return False
                q = self.w(q)
        return True

    def fight(self):                                           # 3673:15e4 when the computer leads both sides
        self.tire_commanders()
        for self.m[ROUND] in range(10):
            if self.over():
                break
            if any(d and not self.by_player(d) for d in (self.w(LISTS + 2 * i) for i in range(18))):
                self.orders()
            if not all(self.tick() for _ in range(50)):
                break
        else:
            self.m[ROUND] = 10
            self.m[WINNER] = 0xFF
            if self.m[MAP + self.here[0] + 40 * self.here[1]] & 15 == 1:
                self.garrison_back()
            self.results()
            return self.save()
        self.finish()
        return self.save()

    def save(self):
        self.m[bs.gr.STATE_DS:bs.gr.STATE_DS + 4] = self.rng.state.to_bytes(4, "little")
        return self

    # deployment
    def may_stand(self, x, y, q):                              # 3af1:0350
        d = self.direction(self.division_of(q))
        return not self.busy(x, y) and self.zone(x, y) == (9 if d == 9 else d + 1) and self.passable(x, y, q)

    def first_face(self, q):                                   # 3af1:01fc
        d = self.direction(self.division_of(q))
        if d != 9:
            return FACE_TO[d]
        came = (self.m[FROM_X], self.m[FROM_Y])
        return next((FACE_FROM[i] for i in range(8) if self.neighbour(i) == came), 9)

    def put_down(self, q, x, y):                               # 3af1:0c5a
        r = self.rec(q)
        self.m[r + 5], self.m[r + 6], self.m[r + 7], self.m[r + 8] = x, y, STAND, 0
        self.turn(q, self.first_face(q))
        self.occupy(q, x, y)

    def place_centre(self, q):                                 # 3af1:0bbe
        for y in range(5, 9):
            for x in range(5, 9):
                if self.rng.random(10) < 2 and self.may_stand(x, y, q):
                    return x, y
        return self.anywhere(q)

    def anywhere(self, q):
        for _ in range(5000):
            for x in range(14):
                for y in range(14):
                    if self.may_stand(x, y, q) and self.rng.random(10) == 0:
                        return x, y
        raise RuntimeError("no place for the regiment: the game would hang")

    def place_front(self, q):                                  # 3af1:0846: the defender, against the side of the main attack
        d = self.direction(self.slot(0, 0))
        dx, dy, x0, y0 = (self.m[0xB854 + 4 * d + i] for i in range(4))
        cells = [(x0 + i * dx & 0xFF, y0 + j * dy & 0xFF) for j in range(4) for i in range(4)] if d in (1, 6) else \
            [(x0 + i * dx & 0xFF, y0 + j * dy & 0xFF) for i in range(4) for j in range(4)]
        town = lambda x, y: self.m[LAND + x + 14 * y] & 0x3F == 1
        front = [c for c in cells if self.m[0xB790 + c[0] + 14 * c[1]] >> d & 1]
        for c in front:
            if town(*c) and self.may_stand(*c, q):
                return c
        for c in front:
            if self.rng.random(10) < 3 and self.may_stand(*c, q):
                return c
        for y in range(14):
            for x in range(14):
                if town(x, y) and self.may_stand(x, y, q):
                    return x, y
        return self.anywhere(q)

    def place_edge(self, q):                                   # 3af1:0804, 06d6
        d = self.direction(self.division_of(q))
        table = 0xB770 + (0 if self.reach(q) > 1 else 16) + (8 if d in (0, 2, 5, 7) else 0)
        for i in range(8):
            key = d << 4 & 0xFF | self.m[table + i]
            for y in range(14):
                for x in range(14):
                    if self.m[0xB6AC + x + 14 * y] == key and self.may_stand(x, y, q):
                        return x, y
        raise RuntimeError("no place at the edge: the game takes a random cell")

    def deploy(self):                                          # 3af1:0fa0, 0f2c
        for i in range(2):
            self.m[SIDE_NO] = i
            self.m[0x3C9A] = self.side_of(self.slot(i, 0))
            for k in range(9):
                div = self.slot(i, k)
                if div:
                    self.m[SLOT_NO] = k
                    self.deploy_division(div)
        return self

    def deploy_division(self, div):                            # 3af1:0e4e
        d = self.direction(div)
        if d == 9 and any(self.reach(q) > 1 for q in self.chain(div)):
            return self.deploy_guns(div)
        for q in self.chain(div):
            if self.at(q)[0] == 0xFF:
                if d != 9:
                    c = self.place_edge(q)
                elif div == GARRISON or self.number(div) % 8 not in (6, 7):
                    c = self.place_front(q)
                else:
                    c = self.place_centre(q)
                self.put_down(q, *c)

    def deploy_guns(self, div):                                # 3af1:0cbc: artillery first, the others before it
        gun = None
        for q in self.chain(div):
            if self.reach(q) > 1:
                if self.at(q)[0] == 0xFF:
                    self.put_down(q, *self.place_centre(q))
                gun = self.at(q)
        z = 7 - self.direction(self.division_at(self.m[FROM_X], self.m[FROM_Y])) & 0xFF
        for q in self.chain(div):
            if self.at(q)[0] == 0xFF and self.reach(q) == 1:
                for i in range(5):
                    b = self.m[0xB874 + 5 * z + i & 0xFFFF]
                    x, y = gun[0] + nibble(b >> 4), gun[1] + nibble(b & 15)
                    if 0 <= x < 14 and 0 <= y < 14 and self.may_stand(x, y, q):
                        break
                else:
                    x, y = self.place_centre(q)
                self.put_down(q, x, y)
