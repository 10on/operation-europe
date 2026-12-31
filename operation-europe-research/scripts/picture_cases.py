"""Cases for battle_capture.py --invoke picture_cases:pictures:0: every picture of event.dat shown by the game's own 2707:03e4, silhouettes by 1a04:0602 (hub #114, #115, #224)."""
import struct

from graphics import load
from koei_pic import SectorFile


def pictures(image, first):
    """From picture number `first` on: --invoke picture_cases:pictures:FIRST."""
    m = bytearray(image)
    m[0x5A:0x5C] = b"\1\0"                                    # side 0 is a person: the picture is shown to it
    m[0x4E:0x50] = b"\1\0"
    for sector, _ in SectorFile.parse(load("event.dat"), False).pictures[first:]:
        yield f"event-{sector:03d}", bytes(m), (0x2707, 0x3E4, dict(AX=sector, DX=0x2000), (0, 0)), "picture"   # empty callback


def silhouettes(image, step):
    """Every `step`-th silhouette of arms.sil drawn by 1a04:0602(x in bytes, y, colour; type on the stack)."""
    for t in range(0, 130, step):
        yield f"type-{t:03d}", bytes(image), (0x1A04, 0x602, dict(AX=2, DX=0x90, BX=7), (t,)), "after"


def interface(image, campaign):
    """Every element of mgamen.dat and msgrp.dat drawn by its own function, one after another on the same screen (hub #115)."""
    def case(name, target, regs, *words):
        m = bytearray(image)
        for at, value in words:
            m[at:at + 2] = struct.pack("<H", value)
        return name, bytes(m), (*target, regs, ()), "after"
    yield case("menu-bar", (0x2707, 0x20C), dict(), (0x2F98, 0))
    yield case("panel", (0x2707, 0x9E), dict(), (0x2F9A, 0))
    yield case("frame-0", (0x2707, 0x15A), dict(AX=0), (0x2F96, 0xFF))
    yield case("frame-1", (0x2707, 0x15A), dict(AX=1), (0x2F96, 0xFF))
    place = (0x4514, 8), (0x4516, 120)                         # x in bytes, y
    yield case("calculator", (0x15A8, 0x60E), dict(), *place)
    yield case("yes-down", (0x15A8, 0x5C6), dict(AX=1), *place)
    yield case("no-down", (0x15A8, 0x5C6), dict(AX=2), *place)
    yield case("share", (0x30B3, 0x332), dict(AX=0x7BEC, BX=0x7BEC), (0x9722, 4), (0x9724, 240))


def font(image, campaign):
    """Every glyph of the font printed by the game's own 1480:0484 in three colour modes (hub #116)."""
    import fonts as tf
    m = bytearray(image)
    word = lambda at, v: m.__setitem__(slice(at, at + 2), struct.pack("<H", v))
    text = tf.sample().encode("latin1") + b"\0"
    m[tf.BUFFER:tf.BUFFER + len(text)] = text
    for at, v in ((0x3ECA, tf.X), (0x3ECC, tf.Y), (0x3ECE, tf.X), (0x3ED0, 78), (0x3ED6, 16), (0x3ED8, 0), (0x3EE8, 0)):
        word(at, v)
    m[0x3EDA:0x3EDD] = bytes([0, 7, 0])                         # mode, colour, background
    yield "font", bytes(m), (0x1480, 0x484, dict(BX=tf.BUFFER, DX=0), ()), "after"
    for i, n in enumerate((12345, 6789, 6780)):                 # small digits of the maps, then the rotated ones of the vertical scale
        yield f"small-{i}", bytes(m), (0x25C4, 0x12A, dict(AX=tf.SMALL[0], DX=tf.SMALL[1] + 10 * i, BX=n), ()), "after"
    m[0x49] = 0xFF
    for i, n in enumerate((1234, 5678, 9870)):
        yield f"turned-{i}", bytes(m), (0x25C4, 0x224, dict(AX=tf.TURNED[0] + 20 * i, DX=tf.TURNED[1], BX=0), (n, 7)), "after"
