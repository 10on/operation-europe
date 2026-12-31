"""The battle on the tactical map before it begins and what a player may do in it (hub #132, #136), in plain Python.

    f = Field(dgroup)                       # after 43ad:0204 (the lists of divisions) and with DS:0x2FA8 (who leads the battle himself)
    f.prepare_field(block)                  # 3673:1860, 3a96:0592: records of the regiments, the 14 x 14 cells of hexmap.dat, bunkers of the city
    f.position(q, x, y)                     # 3af1:04aa, 0324: a player puts a regiment down; may_stand() says where
    f.tell(q, "move", x, y)              # 3ec8:0e08, 08ba: an order of the menu; returns None or the text of the refusal

Checked against the game's code: tests/test_battle_player.py (Unicorn). Rules in words: docs/COMBAT.md.
"""
import battle_sim as bs
import tactical_battle as tb
from battle_sim import GARRISON, LISTS, MAP
from tactical_battle import ATTACK, EXIT, FORTS, GO, LAND, LEAVE, MARCH, STAND

NEW_LAND = 0xB4B6                                              # code of a cell in hexmap.dat -> code in memory
CANNOT, NO_TARGET, NOBODY = "We cannot move there!", "You must select a target.", "There are no units there."
NO_WAY_OUT, NO_RETREAT = "We cannot withdraw\nfrom there.", "We cannot withdraw!"


class Field(tb.Tactics):
    # the field
    def prepare_field(self, block):
        n = 0
        for i in range(18):                                    # 3673:1860, 17f0
            div = self.w(LISTS + 2 * i)
            if div:
                side = self.m[self.city_at(*self.here) + 0x43] >> 4 & 1 if div == GARRISON else self.number(div) // 32
                for q in self.chain(div):
                    r = 0xD0F8 + 10 * n
                    n += 1
                    self.m[q + 0xC] = self.m[q + 0xC] & 0x7F | side << 7
                    self.put(q + 7, r)
                    self.m[r:r + 9] = bytes((0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0, 0, STAND, 0))
        self.reset_field()
        self.lay(block)
        self.bunkers()

    def reset_field(self):                                           # 3a96:04e0
        m = self.m
        m[bs.RETREAT] = m[EXIT] = 0xFF
        for a in (0x3C9E, tb.ONE, 0x3DA4, 0x3DA6, 0x3DA2, 0x3DAA, 0x3DAC):
            self.put(a, 0)
        for i in range(196):
            m[tb.GRID + i] &= 0xFC
        m[0x3CA0:0x3CA2] = bytes(2)
        m[tb.KINDS:tb.KINDS + 18] = bytes(18)
        m[tb.TARGETS:tb.TARGETS + 36] = bytes(36)

    def lay(self, block):                                      # 3a96:00de: a bridge or a street of the field needs a bridge or a city on the map
        x, y = self.here
        whole = self.m[MAP + x + 40 * y] & 15 in (1, 10)
        for i, b in enumerate(block):
            k = b & 0x3F
            k = self.m[NEW_LAND + (k if k <= 0x2A else 0)]
            if not whole:
                k = {0x1F: 0x15, 0x20: 0x18}.get(k & 0x3F, k)
            self.m[LAND + i] = k | b & 0xC0

    def bunkers(self):                                         # 3a96:03ba: the walls of the city are shared by its bunkers
        city = self.city_at(*self.here)
        cells = [i for i in range(196) if self.m[LAND + i] == 1] if city else []
        walls = self.m[city + 0x23] if city else 0
        self.m[FORTS:FORTS + 30] = b"\xFF" * 30
        for k, i in enumerate(cells):
            self.m[FORTS + 3 * k:FORTS + 3 * k + 3] = bytes((i % 14, i // 14, walls // len(cells)))
        for k in range(walls % len(cells) if cells else walls):    # a mistake of the game: without bunkers it spoils the tables that follow
            self.m[FORTS + 3 * k + 2] = self.m[FORTS + 3 * k + 2] + 1 & 0xFF

    # deployment
    def position(self, q, x, y):
        if self.m[self.rec(q)] != 0xFF:                        # 3af1:0324: taken from its place
            self.clear(*self.at(q))
            self.m[self.rec(q)] = self.m[self.rec(q) + 1] = 0xFF
        if not self.may_stand(x, y, q):
            return "We can't position\nthere, sir!"
        self.put_down(q, x, y)
        return None

    # orders
    def obeys(self, q):                                        # 3ec8:0fca: whom the menu opens for
        return self.by_player(self.division_of(q)) and self.alive(q) and self.fights(q)

    def enemy_at(self, x, y, q):
        """The seen enemy in the cell; False if nobody is there, None for an own regiment."""
        t = self.regiment_at(x, y)
        if not t or self.side(t) != self.side(q) and not self.seen(t):
            return False
        return t if self.side(t) != self.side(q) else None

    def tell(self, q, kind, x=None, y=None):
        if kind == "defend":                                   # 3ec8:042a
            self.set_order(q, STAND, *self.at(q))
        elif kind == "withdraw":
            if self.only_leaver(q):
                self.m[EXIT] = 0xFF
            if not self.ways_out(q):
                return NO_RETREAT
            if not (self.passable(x, y, q) and self.may_leave(x, y, q)):
                self.note_exit(q)
                return NO_WAY_OUT
            self.set_order(q, LEAVE, x, y)
        else:
            why = self.aim_order(q, kind, x, y)
            if why:
                self.note_exit(q)
                return why
        self.m[self.rec(q) + 8] = 0
        self.note_exit(q)
        return None

    def aim_order(self, q, kind, x, y):                        # 3ec8:08ba
        t = self.enemy_at(x, y, q)
        if kind != "move":
            if t:
                self.follow(q, t, ATTACK if kind == "attack" else MARCH)
                self.m[self.rec(q) + 7] = (ATTACK if kind == "attack" else MARCH) | 0x80
                return None
            if t is None and (kind == "attack" or not self.seen(self.regiment_at(x, y))):      # blitz to an own seen regiment is a march to its cell
                return NO_TARGET
            if kind == "attack":                               # a bunker, for the side that attacks the city
                if self.m[LAND + x + 14 * y] & 0x3F != 1 or self.side(q) != self.side_of(self.slot(0, 0)):
                    return NOBODY
                self.set_order(q, ATTACK, x, y)
                return None
        if not self.passable(x, y, q) or kind == "move" and t is not False:
            return CANNOT
        self.set_order(q, GO if kind == "move" else MARCH, x, y)
        return None

    # the way out
    def may_leave(self, x, y, q):                              # 3ec8:000a
        z, div = self.zone(x, y), self.division_of(q)
        if self.busy(x, y) or not 0 < z < 9 or not (x in (0, 13) or y in (0, 13)):
            return False
        d = self.direction(div)
        if d != 9:
            return d == z - 1                                  # only where it came from
        c = self.neighbour(z - 1)
        return bool(c) and self.can_enter(*c, div) and (div == GARRISON or self.m[EXIT] in (z - 1, 0xFF))

    def ways_out(self, q):                                     # 3ec8:0c20
        return [(x, y) for y in range(14) for x in range(14) if self.passable(x, y, q) and self.may_leave(x, y, q)]

    def only_leaver(self, q):                                  # 3ec8:0cee
        return [p for p in self.chain(self.division_of(q)) if self.order(p) == LEAVE] == [q]

    def note_exit(self, q):                                    # 3ec8:0f54: a division in the cell of the battle leaves by one side only
        div = self.division_of(q)
        if div != GARRISON and self.direction(div) == 9:
            r = next((self.rec(p) for p in self.chain(div) if self.order(p) == LEAVE), None)
            self.m[EXIT] = 0xFF if r is None else self.zone(self.m[r + 5], self.m[r + 6]) - 1 & 0xFF

    # the leading battalion has fallen
    def new_leader(self, div):                                 # 3beb:000e: a player names the next one, the computer takes the strongest (0132)
        q = self.choose_leader(div) if self.by_player(div) else 0
        if q:
            self.m[q + 0xC] |= 1
        else:
            super().new_leader(div)

    def choose_leader(self, div):
        return 0                                               # nobody asked: as the computer does
