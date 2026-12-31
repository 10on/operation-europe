# Симулятор без браузера (#131)

`tools/simulate.mjs` играет кампанию теми же правилами, что и страница (`src/engine/play.ts`). Запускать в папке `port/`.

## Прогон

```
node tools/simulate.mjs run orders.json out
```

Печатает сводку, в `out/` кладёт `state-NNNNN.json` (состояние через столько часов), `summary.txt` и `end.json` (сохранение). Без папки только печатает.

```json
{
  "campaign": 1, "human": ["Axis"], "seed": 7, "difficulty": 2, "weather": "Clear", "hours": 48, "every": 6,
  "steps": [
    { "hour": 0, "orders": [
      { "division": 0, "kind": "go", "x": 30, "y": 4 },
      { "division": 1, "kind": "attack unit", "target": 40 },
      { "army": 2, "kind": "rest" },
      { "army": 3, "free": true },
      { "army": 3, "slot": 0, "x": 22, "y": 17 }
    ] },
    { "hour": 1, "wait": 12 }
  ]
}
```

| Поле | Смысл | Если нет |
|---|---|---|
| `campaign` | 1..6 | обязательно |
| `human` | какие стороны получают приказы из файла | обе ведёт компьютер |
| `seed` | начало случайных чисел, 0..65535; тот же файл всегда даёт ту же игру | 1 |
| `mapBattles` | `true`: бои, которые никто не ведёт сам, идут по правилам карты, как в новой игре оригинала; без него они автоматические | `false` |
| `watched` | `true`: окно карты идёт к цели налёта, даже если обе стороны ведёт компьютер (в оригинале — нет, см. `DESIGN.md`) | `false` |
| `difficulty` | 0..4 | 2 |
| `weather` | погода, которая не меняется | как в игре |
| `start` | содержимое `end.json`: продолжить с этого места | начало кампании |
| `hours` | сколько часов играть | до конца |
| `every` | через сколько часов записывать состояние | 1 |
| `battles` | бои, которые ведёт игрок, см. ниже | все бои автоматические |
| `lastBattle` | остановиться после боя с этим номером | играть дальше |
| `steps` | что делать в час с этим номером от начала прогона | ничего |

Приказы: `division` — номер 0..63 из состояния (`id`), `kind` — `go`, `attack city`, `attack unit`, `defend`, `lay mines`, `sweep mines`, `build bridge`, `blow bridge`, `load in city`, `load from unit`, `repair in city`, `repair from unit`, `follow`, `rest`; цель — клетка `x`, `y` или дивизия `target`. `army` вместо `division` — приказ всей армии, `free` — армия действует сама, `slot` — её цель. `wait` — ждать 1..24 часа. Отказы попадают в сводку с причиной.

## Команды штаба

В список `orders` часа можно ставить и команды остального меню игры (`src/engine/commands.ts`). Город — номер в `cities`, дивизия — `id`, офицер — номер 0..19 своей стороны.

```json
{ "campaign": 1, "human": ["Allies"], "seed": 1, "hours": 40, "steps": [
  { "hour": 0, "orders": [
    { "do": "reserve", "city": 5, "ammunition": 100, "fuel": 200, "food": 300 },
    { "do": "reorganize", "division": 32, "with": { "city": 5 }, "first": [[119, 600], [119, 600], [120, 63], [126, 53]], "second": [[119, 750]], "leaders": [0, 0], "supplies": { "food": 500 } } ] },
  { "hour": 2, "orders": [ { "do": "ask supplies", "city": 5 } ] },
  { "hour": 4, "orders": [ { "division": 32, "kind": "load in city", "x": 22, "y": 3 }, { "do": "ask battalion", "city": 5, "type": 119 } ] }
] }
```

| `do` | Поля | Тратит час |
|---|---|---|
| `reserve` | `city`, `ammunition`, `fuel`, `food`: сколько город бережёт для гарнизона | нет |
| `reorganize` | `division`, `with` (`city` или `division`), `first`, `second` — пары [тип, число], `leaders` — места штабных батальонов в этих списках, `supplies` — запасы к дивизии (меньше 0 — обратно) | да |
| `ask supplies`, `ask battalion`, `ask regiment` | `city`; `city`, `type`; `division`, `arm` | да |
| `withdraw` | `what`: `supplies`, `battalion`, `regiment`, `air strike`, `airdrop`, `airlift`, `special mission` | нет |
| `appoint`, `leave` | `officer`, `place`; `officer`, `days` | нет |
| `move headquarters` | `division`, можно `battalion` | от 1 часа |
| `air strike` | `x`, `y`, `how`: `carpet bombing`, `attack sortie`, `strafing` | да |
| `airdrop` | `division`, `men` (по батальонам), `post`, `x`, `y`, `hours` | да |
| `airlift` | `ammunition`, `fuel`, `food`, `x`, `y`, `hours` | да |
| `special mission` | `kind`: `recon`, `cut`, `sabotage`, `raid`, `assassinate`; `city` или `division` | да |

По одному примеру на остальные команды, Нормандия, союзники (`campaign` 4, `human` `["Allies"]`); `reorganize` — в файле выше:

```json
[
  {"do": "reserve", "city": 5, "ammunition": 100, "fuel": 200, "food": 300},
  {"do": "ask supplies", "city": 5},
  {"do": "ask battalion", "city": 5, "type": 62},
  {"do": "ask regiment", "division": 36, "arm": "infantry"},
  {"do": "appoint", "officer": 6, "place": "operations"},
  {"do": "leave", "officer": 8, "days": 3},
  {"do": "move headquarters", "division": 33},
  {"do": "air strike", "x": 18, "y": 2, "how": "carpet bombing"},
  {"do": "airdrop", "division": 36, "men": [600, 600, 600], "x": 12, "y": 12, "hours": 12},
  {"do": "airlift", "ammunition": 3000, "fuel": 0, "food": 3000, "x": 12, "y": 2, "hours": 12},
  {"do": "special mission", "kind": "recon", "city": 0},
  {"do": "withdraw", "what": "supplies"}
]
```

Пополнение запасов — приказы `load in city` и `load from unit`. Сколько взять, говорит поле приказа `load`: `{ "ammunition": 500, "fuel": 1000, "food": -200 }`, меньше нуля — отдать; лишнее отбрасывается. Без поля запасы делят офицеры, как у компьютера. Команда, которая тратит час, должна быть последней: после неё приказы до следующего часа не принимаются. Отказ советника авиации или спецотряда тоже может стоить часа.

В состоянии: `supplied` дивизии (процент полной загрузки), `reserve` города, `planned` стороны (заявки, вылеты, спецзадание). `diff` сравнивает их вместе с остальным.

## Бой под командой игрока

```json
{
  "campaign": 1, "human": ["Allies"], "seed": 3, "lastBattle": 1,
  "battles": { "1": {
    "lead": ["Allies"],
    "place": [ { "battalion": 2814, "x": 9, "y": 7 } ],
    "rounds": { "1": [ { "battalion": 2814, "kind": "move", "x": 7, "y": 7 } ], "2": [ { "battalion": 2814, "kind": "defend" } ] }
  } }
}
```

Ключ в `battles` — номер боя по счёту среди тех, которые игрок может вести. Боя нет в списке — его ведут офицеры. Чтобы провести один бой с нужного места, возьмите `start` из сохранения, сделанного перед боем или в бою, и `lastBattle: 1`.

| Поле боя | Смысл | Если нет |
|---|---|---|
| `lead` | кто ведёт бой сам | все, кого спрашивают |
| `place` | места полков до боя, клетки 0..13 | расставляет компьютер |
| `rounds` | приказы в начале раунда: `move`, `attack`, `blitz`, `defend`, `withdraw` | полки действуют по прежнему приказу |

`battalion` — `id` полка из `battle-NN-round-00.json`. В папку пишется `battle-НН-round-РР.json`: состояние поля до боя (00) и после каждого раунда. В сводке — кто стрелял и сколько потеряно. `diff` сравнивает и эти файлы:

```
node tools/simulate.mjs diff out/battle-01-round-01.json out2/battle-01-round-01.json
```

## Сравнение

```
node tools/simulate.mjs diff out/state-00006.json game.json
```

Печатает каждое отличающееся поле: `/cities/Sedan/stock/fuel: 100 | 90`. Код возврата 1, если отличия есть. Города сравниваются по имени, дивизии — по `id`.

## Как расширять

- **Правила** — классы в `src/engine/rules/`, каждый продолжает предыдущий; ход целиком — `Turn` в `turn.ts`. Игрок и компьютер пишут в одни и те же байты приказа.
- **Бой** — `Play.offers`, `Play.lead()`, `Play.battle`, `Play.leaveBattle()`; приказы игрока — `Battlefield.order()`, приказы компьютера — `Tactics.orders()`.
- **Действия игрока** — методы `Play` рядом с `order()`; новое поле приказа разбирается в `simulate()`.
- **Состояние** — `Play.state()`; новое поле сразу участвует в сравнении.
