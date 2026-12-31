// The readable part of the collection of strategies: README.md and a file for every side with the plan, the course of the game and the risks.
//   node tools/notes.mjs seeds [part of a name]     plays the strategies on seeds 1..8 and keeps the results in results.json
//   node tools/notes.mjs                            writes the notes from index.json, results.json and the recorded games
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readCampaign } from "./simulate.mjs";
import { collection, games, HOME } from "./strategies.mjs";

const NAMES = ["", "Франция, 1940", "Северная Африка, 1942", "Курск, 1943", "Нормандия, 1944", "Арденны, 1944", "Берлин, 1945"];
const SIDE = { Axis: "Ось", Allies: "Союзники" }, CLASS = { outstanding: "лучшая (прохождение)", strong: "сильная", average: "средняя", weak: "слабая", suicidal: "самоубийственная: быстрые потери", starving: "самоубийственная: без снабжения", beheaded: "самоубийственная: гибель командующего" };
const IDEA = {
  outstanding: "лучшая из найденных: свои цели у каждой армии либо одна из простых стратегий, если та выигрывает чаще", strong: "все армии действуют сами с одними целями — городами победы; штаб просит полки, батальоны и запасы и посылает бомбардировщики",
  average: "все армии действуют сами, цели — города победы; штаб ничего не делает", weak: "никто не двигается, каждый полк обороняется на своём месте",
  suicidal: "все идут на ближайшего противника, полк командующего тоже; запасы никто не пополняет", starving: "все ходят между двумя дальними городами и не пополняют запасы",
  beheaded: "полк командующего один атакует ближайшего противника, остальные уходят от него",
};
const REASON = { "the cities are taken": "города взяты", "the last day has come": "вышел срок", "the commander has fallen": "погиб командующий" };
const TRIED = { "1-allies-outstanding": 2336 };                             // all games of 30.12.2026 with the present rules: searches, hunts for the Army Commander, defences, battles on the map
// best.mjs of 30.12.2026: how many of the seeds 1..24 the strategy of the walkthrough wins
const OF_24 = { "1-axis-outstanding": 21, "2-allies-outstanding": 17, "2-axis-outstanding": 1, "3-allies-outstanding": 22, "3-axis-outstanding": 1, "4-allies-outstanding": 2, "4-axis-outstanding": 1, "5-allies-outstanding": 22, "5-axis-outstanding": 17, "6-allies-outstanding": 20, "6-axis-outstanding": 4 };
const RESULTS = new URL("results.json", HOME), results = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, "utf8")) : {};
const all = collection();

if (process.argv[2] === "seeds") {
  const jobs = all.filter((e) => e.name.includes(process.argv[3] ?? "")).flatMap((e) => [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => ({ of: e.name, campaign: e.campaign, side: e.side, strategy: e.strategy, seed, options: { checked: true } })));
  const out = await games(jobs);
  for (const [i, j] of jobs.entries()) for (const text of out[i].wrong) { console.log(`DEFECT ${j.of} seed ${j.seed}, hour ${text}`); process.exitCode = 1; }
  for (const [i, j] of jobs.entries()) (results[j.of] ??= [])[j.seed - 1] = { seed: j.seed, winner: out[i].winner, reason: out[i].reason, date: out[i].date, hours: out[i].hours, own: out[i].own, enemy: out[i].enemy };
  writeFileSync(RESULTS, `{\n${Object.keys(results).sort().map((k) => `${JSON.stringify(k)}:[\n${results[k].map((r) => JSON.stringify(r)).join(",\n")}]`).join(",\n")}\n}\n`);
}

const day = (date) => date.split("-").reverse().join(".");
const wins = (e) => results[e.name] ? `${results[e.name].filter((r) => r.winner === e.side).length} из ${results[e.name].length}` : "—";
const cell = (e) => `| ${CLASS[e.class]} | ${e.won ? "победа" : "поражение"}: ${REASON[e.result.reason]} | ${day(e.result.date)}, ход (час) ${e.hours} | ${e.seed} | ${wins(e)} | \`${e.name}\` |`;

const walks = all.filter((e) => e.class === "outstanding"), chronicle = Object.fromEntries((await games(walks.map((e) => ({ name: e.name, chronicle: true })))).map((g, i) => [walks[i].name, g]));
const written = [];
for (const [campaign, side] of all.map((e) => [e.campaign, e.side]).filter(([c, s], i, l) => l.findIndex(([d, t]) => c === d && s === t) === i)) {
  const list = all.filter((e) => e.campaign === campaign && e.side === side), best = list.find((e) => e.class === "outstanding"), c = readCampaign(campaign), city = (i) => c.cities[i].name;
  const { places } = c.victory, need = places.anyOf.map((l) => l.map(city).join(" и ")).join(" либо ") + (places.threeOf ? ` и три города из ${places.threeOf.map(city).join(", ")}` : "");
  const lines = [`# Кампания ${campaign}: ${NAMES[campaign]}. ${SIDE[side]}`, "", `Цель: ${places.winner === side ? `взять ${need} до последнего дня` : `не дать противнику взять ${need} до последнего дня`}.`, ""];
  if (best && !best.won) lines.push(`**Победа за эту сторону не найдена.** Перебрано игр: ${TRIED[best.name] ?? "—"}, на разных зёрнах; ниже — лучшая из них. Что победа невозможна, не доказано.`, "");
  if (best) {
    const { news, ...last } = chronicle[best.name], seen = {};
    const count = (kind, s) => news.filter((n) => n.kind === kind && n.side === s).length, foe = side === "Axis" ? "Allies" : "Axis", goals = best.strategy;
    const line = (n) => n.kind === "city" ? `${n.text.split(" is held")[0]} переходит к стороне «${SIDE[n.side]}»` : null;
    lines.push("## План", "",
      ...typeof goals === "string" ? [`Стратегия «${CLASS[goals]}»: ${IDEA[goals]}. Она выигрывает не реже других опробованных.`, ""] : [0, 1, 2, 3].map((a) => goals[a] ? `- Армия ${a + 1} действует сама; цели по порядку: ${goals[a].map(city).join(", ")}.` : goals.hold ? `- Армия ${a + 1} держит ${goals.hold.map(city).join(", ")}: полк в городе, ${goals.ring} вокруг, остальные бьют противника рядом.` : `- Армия ${a + 1} стоит и обороняется на своих местах.`),
      goals === "strong" || goals.staff ? "- Штаб каждые 3 часа: удар бомбардировщиков по самому сильному противнику у целей, затем заявки на новые полки, запасы и батальоны." : "- Штаб заявок и вылетов не делает; пополнение идёт по расписанию кампании.",
      "- Командующий не выделяется: его полк действует вместе со своей армией.", "",
      "## Ход игры", "", `Зерно ${best.seed}, сложность и погода обычные. ${REASON[best.result.reason][0].toUpperCase()}${REASON[best.result.reason].slice(1)}: ${day(best.result.date)}, ${best.won ? "победа" : "поражение"} на ${best.hours}-м часу.`, "",
      `Атак: своих ${count("battle", side)}, противника ${count("battle", foe)}. Прибыло полков: своих ${count("arrived", side)}, противника ${count("arrived", foe)}. Потеряно: своих ${count("lost", side)}, противника ${count("lost", foe)}. В конце на карте ${last[side]} против ${last[foe]}.`, "",
      ...news.filter((n) => line(n) && !((seen[n.text] = (seen[n.text] ?? 0) + 1) > 1)).slice(0, 30).map((n) => `- ${n.when.replace(/^(\d+)-(\d+)-(\d+)/, "$3.$2.$1")}: ${line(n)}.`), "",
      "Повторные переходы городов опущены.", "",
      "## Риски", "", results[best.name] ? `Те же цели на зёрнах 1–8 дают победу в ${wins(best)} игр.${OF_24[best.name] ? ` На зёрнах 1–24 — ${OF_24[best.name]} из 24${OF_24[best.name] < 4 ? ": победа редкая, зерно выбрано" : ""}.` : ""} Поражения: ${results[best.name].filter((r) => r.winner !== side).map((r) => `зерно ${r.seed} — ${REASON[r.reason]}, ${day(r.date)}`).join("; ") || "нет"}. Гарантию даёт только запись с зерном ${best.seed}.` : "На других зёрнах не проверено.", "");
  }
  lines.push("## Все стратегии стороны", "", "| Класс | Итог записи | Когда | Зерно | Побед на зёрнах 1–8 | Файл |", "|---|---|---|---|---|---|", ...list.map(cell), "", ...list.map((e) => `- \`${e.name}\`: ${IDEA[e.class] ?? e.idea}.`), "",
    "Повторить: `node port/tools/strategies.mjs replay " + `${campaign}-${side.toLowerCase()}` + "` из корня проекта.", "");
  const file = `${campaign}-${side.toLowerCase()}.md`;
  writeFileSync(new URL(file, HOME), lines.join("\n"));
  written.push([file, campaign, side, best, list.length]);
}
writeFileSync(new URL("README.md", HOME), `# Прохождения и стратегии

Записанные игры всех кампаний против компьютера. Каждый файл \`*.json\` — приказы по часам для \`port/tools/simulate.mjs\`; список с ожидаемыми итогами — \`index.json\`, прогоны на зёрнах 1–8 — \`results.json\`.

Все команды — из корня проекта:

- проверить все записи: \`node port/tools/strategies.mjs replay\`; одну — добавить часть имени, например \`1-axis-outstanding\`;
- повторить прогоны на восьми зёрнах: \`node port/tools/notes.mjs seeds [часть имени]\`;
- найти новые цели: \`node port/tools/strategies.mjs search <кампания> <Axis|Allies> <зерно> <попыток>\`;
- записать игру: \`node port/tools/strategies.mjs record <кампания> <сторона> <класс> <зерно> <стратегия или цели>\`;
- переписать эти заметки: \`node port/tools/notes.mjs\`.

| Кампания | Сторона | Прохождение | Когда | Зерно | Побед на зёрнах 1–8 | Стратегий |
|---|---|---|---|---|---|---|
${written.map(([file, c, s, b, n]) => `| ${c}. ${NAMES[c]} | [${SIDE[s]}](${file}) | ${b ? b.won ? `победа, ${REASON[b.result.reason]}` : "поражение" : "нет"} | ${b ? `${day(b.result.date)}, час ${b.hours}` : "—"} | ${b?.seed ?? "—"} | ${b ? wins(b) : "—"} | ${n} |`).join("\n")}

Игра против компьютера проверена на порте. Сам порт сверен с живой игрой байт в байт: ходы и бои подряд (опыты LIVE-130, BATTLE-138), партии каталога час в час (SITU-149-20261230). Прохождение за Ось во Франции сыграно в оригинале до победы (WALK-148-20261230). Остальные записи в оригинале целиком не проигрывались.
`);
// the outcomes of the runs on seeds 1..8, all strategies of a side together
const rows = written.map(([file, c, s]) => {
  const mine = Object.entries(results).filter(([k]) => k.startsWith(file.replace(".md", "-"))), runs = mine.flatMap(([, l]) => l), of = (win, reason) => runs.filter((r) => (r.winner === s) === win && r.reason === reason).length;
  const top = mine.map(([k, l]) => [k.split("-")[2], l.filter((r) => r.winner === s).length]).sort((a, b) => b[1] - a[1])[0], hours = runs.map((r) => r.hours).sort((a, b) => a - b);
  return `| ${c}. ${NAMES[c]} | ${SIDE[s]} | ${runs.length} | ${runs.filter((r) => r.winner === s).length} | ${["the cities are taken", "the last day has come"].map((x) => of(true, x)).join(" / ")} | ${["the cities are taken", "the last day has come", "the commander has fallen"].map((x) => of(false, x)).join(" / ")} | ${hours[0]}–${hours.at(-1)} | ${top[1] ? `${CLASS[top[0]].split(/[ :]/)[0]}, ${top[1]} из 8` : "—"} |`;
});
writeFileSync(new URL("OUTCOMES.md", HOME), `# Итоги партий по сторонам

Семь стратегий каждой стороны, зёрна 1–8. Таблицу пишет \`node port/tools/notes.mjs\` из \`results.json\`; разбор — [ANALYSIS.md](ANALYSIS.md).

| Кампания | Сторона | Партий | Побед | Победы: города / срок | Поражения: города / срок / командующий | Часов | Лучшая стратегия |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}
`);
console.log(`${written.length} sides`);
