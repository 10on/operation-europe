"""Cases for battle_capture.py --invoke strategy_cases:cases:N: the strategic functions of the game called on changed states (hub #74-#79, #82, #84-#86).

cases(image, campaign) yields (name, image, (segment, offset) Ghidra or None for the next turn, show): show = let the final screen appear."""
import itertools
import random

import strategy_model as st

PLACES = ((9, 0, 1), (10, 12, 13), (8, 5, 10), (5, 10, 12, 14, 16, 6, 0), (0,), (6, 0))
CHECK, WEATHER, EVENTS, HEAL, REPAIR = (0x1977, 0x296), (0x1F43, 0x0E), (0x1E57, 0x296), (0x21E5, 0x9C), (0x21E5, 0x1A4)


def cases(image, campaign):
    all_ = [(n, bytes(m), t) for n, m, t, _ in build(image, campaign)]
    for n, m, t in all_:
        if t != CHECK:
            n0 = 8 if t == EVENTS else 4                            # no player: no messages waiting for a key
            m = m[:0x5A] + bytes(n0) + m[0x5A + n0:]
        yield n, m, t, False
    # the final screen ends the program, so it is the last case: another reason in each campaign
    want = {0: 'last-day', 2: 'commander-0-dead', 4: 'armies-1-gone'}.get(campaign)
    n, m, t = next(c for c in all_ if c[0] == want) if want else next(c for c in all_ if c[0].startswith('axis') and expect(bytearray(c[1]), c[2]))
    yield n + '-screen', m, t, True


def screen(image, what):
    """One final screen: what = CAMPAIGN/CASE, CASE 'places' = the first set of places that wins."""
    campaign, name = what.split("/")
    for n, m, t, _ in build(image, int(campaign)):
        if n == name or name == "places" and n.startswith("axis") and expect(bytearray(m), t):
            yield n, m, t, True
            return


def build(image, campaign):
    r = random.Random(campaign)
    places = PLACES[campaign]
    year, month, day, last = st.END[campaign]

    def state(axis=None, date=None, dead=(), gone=(), player=(1, 1)):
        m = bytearray(image)
        m[0x44], m[0x45], m[0x46] = year, month, day - 1
        if date:
            m[0x44], m[0x45], m[0x46] = date
        for n in places:
            c = st.CITY(n) + 0x43
            m[c] = m[c] & 0xEF | (0 if n in (axis if axis is not None else (places if last == 0 else ())) else 0x10)
        s = st.Strategy(m)
        for side in (0, 1):
            m[0x5A + 2 * side] = player[side]
            for a in range(4):
                if side in gone:
                    m[0x784 + 17 * (4 * side + a)] &= 0xFB
            p = s.post(side, 1) + 0x1E
            m[p] = m[p] & 0x7F | (0x80 if side in dead else 0)
        return m
    yield "day-before-last", state(), CHECK, False
    yield "last-day", state(date=(year, month, day)), CHECK, True
    if campaign == 3:
        beach, inland = places[:4], places[4:]
        sets = [beach[:k] + inland for k in range(5)] + [beach[1:] + inland] + [beach + tuple(x for x in inland if x != miss) for miss in inland] + [beach, inland]
    else:
        sets = [c for k in range(len(places) + 1) for c in itertools.combinations(places, k)]
    won = [x for x in sets if st.places_won(campaign, lambda n: n in x) is not None]
    for x in sets:
        yield "axis-holds-" + ("-".join(map(str, x)) or "none"), state(x), CHECK, x == won[0]
    if campaign == 1:                                          # the briefing names Bir el Hormat (5), the code tests Belhamed (13)
        m = state((12,))
        m[st.CITY(5) + 0x43] &= 0xEF
        yield "briefing-rezegh-and-hormat", m, CHECK, False
    for side in (0, 1):
        yield f"commander-{side}-dead", state(dead=(side,)), CHECK, True
        yield f"commander-{side}-dead-computer", state(dead=(side,), player=(0, 0)), CHECK, False
        yield f"armies-{side}-gone", state(gone=(side,)), CHECK, True
    yield "both-armies-gone", state(gone=(0, 1)), CHECK, False
    yield "both-commanders-dead", state(dead=(0, 1)), CHECK, False
    yield "places-and-last-day", state(won[0], (year, month, day)), CHECK, False
    yield "places-and-armies-of-winner-gone", state(won[0], gone=(1 - last,)), CHECK, False
    for k in range(4):
        m = state()
        m[0x48] = r.randrange(6)
        m[0xC6F4:0xC6F8] = r.randbytes(4)
        yield f"weather-{k}", m, WEATHER, False
    rows = []
    i = 0x7494
    start = image[0x44] * 16 + image[0x45]
    while image[i] != 0xFF:
        if start <= image[i] <= year * 16 + month and image[i + 8] | image[i + 9] and bytes(image[i:i + 2]) not in [bytes(image[k:k + 2]) for k in rows]:
            rows.append(i)
        i += 12
    for i in rows:
        yield f"event-{image[i] & 15:02d}-{image[i + 1]:02d}", state(date=(image[i] >> 4, image[i] & 15, image[i + 1])), EVENTS, False
    for k in range(3):
        m = state(date=(year, month, r.choice((28, 30, 31))))
        m[0x2011], m[0x47], m[0x2F8C] = 63, (23, 11, 6)[k], 0
        yield f"hour-{m[0x47]}", m, None, False
    m = state()
    for p in range(0x29C, 0x29C + 1240, 31):
        m[p + 0x1E] |= r.choice((0, 0x40)); m[p + 0x16] = r.randrange(1, 40)
    yield "officers", m, HEAL, False
    m = state()
    for n in range(21):
        m[st.CITY(n) + 0x23] //= 2; m[st.CITY(n) + 0x43] &= 0xDF
    yield "cities", m, REPAIR, False


def expect(m, target):
    """The same by the model: changed image and (side, reason) of the check."""
    s = st.Strategy(m)
    if target == CHECK:
        return s.winner()
    {None: s.next_turn, WEATHER: s.weather, EVENTS: s.events, HEAL: s.officers_heal, REPAIR: s.cities_repair}[target]()
