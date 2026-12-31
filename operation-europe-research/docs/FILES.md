# Все файлы игры (#111)

43 файла мастер-копии `private/game-dos/`. Размеры и SHA-256 — `artifacts/inventory.json`. Статус относится к назначению и формату вместе.

| Файл | Что это | Формат | Где используется | Статус |
|---|---|---|---|---|
| `koei.com` | запускает по очереди fmdrv, open, main, end | программа | запуск игры | `confirmed` (DUP-118) |
| `koei.exe` | при запуске `koei` не открывался | программа | — | `unknown` |
| `open.exe` | заставка | программа | до меню | observed |
| `main.exe` | игра | программа; [README](../README.md) | всё время | confirmed |
| `end.exe` | финальные титры; в этой поставке зависает на старте | программа | [GRAPHICS.md](GRAPHICS.md) | confirmed |
| `fmdrv.com` | звуковой драйвер, INT 66h | резидентная программа | загружается до игры | observed |
| `opengrp.npk` | 30 картинок заставки | [картинки Koei](GRAPHICS.md), с таблицей | open.exe | confirmed |
| `mopengrp.dat` | маски взрыва и снарядов заставки | 1 бит, [GRAPHICS.md](GRAPHICS.md) | open.exe | observed |
| `endgrp.npk` | 7 слайдов победы, дальше мусор сборки | картинки Koei | main.exe (190d:0126); end.exe читает последние 9 байт | observed |
| `mendgrp.dat` | самолёт, 8 кадров 256×64 | 1 бит, строка 32 байта | имя есть в end.exe, чтения нет | observed |
| `koeilogo.fnt` | знак и надписи KOEI | 1 бит, 4 детали, [GRAPHICS.md](GRAPHICS.md) | open.exe; main.exe при выходе (3597:0b8c); end.exe | observed |
| `scesel.dat` | страница меню и картинки кампаний | картинки Koei | выбор кампании, 16db:1700; имя есть и в open.exe | confirmed |
| `scedata` | кампании: тексты, даты, силы, города | [SCEDATA_FORMAT.md](SCEDATA_FORMAT.md) | начало новой игры, итог | confirmed |
| `mapinf.dat` | местность клеток | [MAPINF_FORMAT.md](MAPINF_FORMAT.md) | загрузка кампании | confirmed |
| `mappno.dat` | номера тайлов карты | [MAPPNO_FORMAT.md](MAPPNO_FORMAT.md) | загрузка кампании | confirmed |
| `hexdisp.dat` | номер поля боя для клетки | байт на клетку | загрузка кампании; бой на карте | confirmed |
| `hexmap.dat` | поля боя 14×14 | [HEXMAP_FORMAT.md](HEXMAP_FORMAT.md) | бой на карте | confirmed |
| `bigmap.dat` | тайлы карты Aerial | [GRAPHICS.md](GRAPHICS.md) | стратегическая карта | observed |
| `midmap.dat` | тайлы карты Field | GRAPHICS.md | стратегическая карта | confirmed |
| `hexfont.dat` | тайлы поля боя | GRAPHICS.md | бой на карте, кампании 1–4 и 6 | confirmed |
| `hexfonts.dat` | зимние тайлы поля боя | GRAPHICS.md | бой на карте, Арденны | observed |
| `hexunit.dat` | значки полков, взрывы | [HEXUNIT_FORMAT.md](HEXUNIT_FORMAT.md) | бой на карте | confirmed |
| `arms.sil` | силуэты техники | GRAPHICS.md | окна сведений, запроса и боя | confirmed |
| `face.dat` | портреты | GRAPHICS.md | main.exe — везде, где есть офицер; end.exe | confirmed |
| `event.dat` | картинки событий | GRAPHICS.md, таблица показа | 2707:03e4 | confirmed |
| `sceend.dat` | фотографии итога; 6 наград никто не читает | картинки Koei | конец кампании, 190d:0126 | confirmed |
| `mgamen.dat` | меню, рамка карты, панель, шапки кампаний | картинки Koei | рабочий экран, 2707:009e–020c | confirmed |
| `msgrp.dat` | окно числа, YES и NO, окно дележа запасов | 4 плоскости, 6 деталей, [GRAPHICS.md](GRAPHICS.md) | 15a8:060e, 30b3:0332, 41f4:0222 | confirmed |
| `emsg.16p` | японские знаки 16×16 | [MSG_FORMAT.md](MSG_FORMAT.md) | имя есть только в end.exe | observed |
| `emsg`, `msg`, `msg.16p` | копия emsg.16p и японский шрифт | MSG_FORMAT.md | имён нет ни в одной программе: не используются | inferred |
| `install.exe`, `install.sys`, `install.bat` | установка | — | не игра | observed |
| `bootdisk.bat`, `bootdsk.bat`, `boothelp.bat`, `readme.bat`, `a_exec.bat`, `c_fig.sys` | загрузочная дискета и справка | текст | не игра | observed |
| `disk-1.ver`, `disk-2.ver` | метки дискет | текст | установка | inferred |

В `main.exe` есть ещё два имени без файлов: `DCOM.OVL` и `BMP.DAT`. `SAVEDATA` игра создаёт сама ([SAVEDATA_FORMAT.md](SAVEDATA_FORMAT.md)).

## Данные внутри `main.exe`

| Что | Где | Документ |
|---|---|---|
| палитры | DS:0x5066–0x5305 | [GRAPHICS.md](GRAPHICS.md) |
| типы полков, 130 × 13 байт | DS:0x3332 | [UNIT_TYPES.md](UNIT_TYPES.md) |
| начала силуэтов | DS:0x2FEA | GRAPHICS.md |
| погодные таблицы движения | файл 0x40640 | [TERRAIN.md](TERRAIN.md) |
| тексты интерфейса и событий | DGROUP | [STRATEGY_EVENTS.md](STRATEGY_EVENTS.md) |
| шрифт 8×16 и мелкие цифры | DS:0x3EEC, 0x3BB0, 0x3BF2 | [FONTS.md](FONTS.md) |
| музыка (19) и эффекты (16) | 4d91:0000, 4d91:7bba | [SOUND.md](SOUND.md) |
| сообщения игры, 125 штук | указатели DS:0xBC98, тексты с файла 0x42050; берёт 412c:000c | [TEXTS.md](TEXTS.md) |

## Не разобрано

Хвост `scesel.dat` (1024 байта): кода, который его читает, нет.
