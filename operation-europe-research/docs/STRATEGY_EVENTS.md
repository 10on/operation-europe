# Датированные события (#103)

Источник — таблица DS:0x7494 в main.exe (`0b33be2f…18e9df`), 108 записей; исполняет 1e57:0296 в 12:00. Правила — [STRATEGY.md](STRATEGY.md).

«Смещение» — начало текста в main.exe. Длинные тексты сокращены. Статус: `confirmed` — эффект проверен в живой игре на этой дате; `emulated` — функция проверена в Unicorn и в живой игре на другой дате либо только в Unicorn; `observed` — запись таблицы прочитана, это только текст.

| Дата | Кампания | Текст | Смещение | Функция | Эффект | Статус |
|---|---|---|---|---|---|---|
| 1940-05-10 | 1 | Germans have started an all-out attack on the Western Front. | 0x3f3f3 | — | только текст | `observed` |
| 1940-05-15 | 1 | Holland surrendered! Germany is out for all of Europe! | 0x3f430 | 1e57:0004 | ничего | `confirmed` |
| 1940-05-17 | 1 | German forces have occupied Brussels. | 0x3f467 | — | только текст | `observed` |
| 1940-05-21 | 1 | Allied forces have counter-attacked at Dunkirk. | 0x3f48d | — | только текст | `observed` |
| 1940-05-22 | 1 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:0018 | Ось: нельзя просить полки и дивизии | `confirmed` |
| 1940-05-24 | 1 | The German advance was halted! | 0x3f4bd | — | только текст | `observed` |
| 1940-05-27 | 1 | British-French forces have begun to withdraw from Dunkirk. | 0x3f4dc | 1e57:009c | мораль союзников −30..49 | `confirmed` |
| 1940-05-28 | 1 | Belgium and Leopold III have surrendered. | 0x3f517 | 1e57:0022 | Ось: снова можно просить полки и дивизии | `confirmed` |
| 1940-06-04 | 1 | British-French forces have completely withdrawn from Dunkirk. | 0x3f541 | — | только текст | `observed` |
| 1940-06-05 | 1 | German forces have launched a massive offensive into Somme. | 0x3f57f | — | только текст | `observed` |
| 1940-06-10 | 1 | Norway surrendered. Italy has declared war on Britain and France. | 0x3f5bb | — | только текст | `observed` |
| 1940-06-12 | 1 | Allied command has ordered defending units on the Maginot Line to withdraw. | 0x3f5fd | 1e57:009c | мораль союзников −30..49 | `confirmed` |
| 1940-06-14 | 1 | German forces have forced their way into Paris. | 0x3f649 | 1e57:009c | мораль союзников −30..49 | `confirmed` |
| 1940-06-18 | 1 | The 'Free France' movement was established. | 0x3f679 | — | только текст | `observed` |
| 1940-06-22 | — | France signed a cease-fire agreement with Germany. | 0x3f6a5 | — | только текст | `observed` |
| 1942-05-26 | 2 | German and Italian forces have started an offensive into northern Africa. | 0x3f6d8 | — | только текст | `observed` |
| 1942-05-28 | 2 | Mexico has declared war on the Axis powers. | 0x3f722 | 1e57:0004 | ничего | `confirmed` |
| 1942-05-30 | 2 | British forces air raided Klin. The Russian counter-attack at Volkhov was a failure. | 0x3f74e | — | только текст | `observed` |
| 1942-06-01 | 2 | The Royal British air force executed mass raids over Essen. | 0x3f7a3 | — | только текст | `observed` |
| 1942-06-05 | 2 | The Japanese navy was defeated at Midway. | 0x3f7df | — | только текст | `observed` |
| 1942-06-08 | 2 | Japanese troops began landing on the Aleutian Islands. | 0x3f809 | — | только текст | `observed` |
| 1942-06-11 | 2 | US-Russia sign Mutual Aid Agreement. | 0x3f840 | — | только текст | `observed` |
| 1942-06-12 | 2 | German-Italian forces blocked a British landing on Malta. | 0x3f865 | — | только текст | `observed` |
| 1942-06-16 | 2 | The Japanese have landed at Guadalcanal. | 0x3f89f | — | только текст | `observed` |
| 1942-06-27 | 2 | Britian-Russia sign Mutual Aid Agreement. | 0x3f8c8 | — | только текст | `observed` |
| 1942-06-28 | 2 | German forces have begun a summer offensive against Russia. | 0x3f8f2 | — | только текст | `observed` |
| 1942-07-01 | 2 | German troops have occupied Sebastopol. | 0x3f92e | — | только текст | `observed` |
| 1942-07-05 | — | German forces ordered to cancel the Tobruk offensive. | 0x3f956 | — | только текст | `observed` |
| 1943-07-05 | 3 | German troops took the offensive in the Kursk area. | 0x3f98c | — | только текст | `observed` |
| 1943-07-08 | 3 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:00dc | входят дивизии сценария Оси | `confirmed` |
| 1943-07-09 | 3 | Allies began landing on Sicily. | 0x3f9c0 | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1943-07-12 | 3 | Russian forces have made a massive offensive into Briansk in northern Kursk. | 0x3f9e0 | 1e57:0004 | ничего | `confirmed` |
| 1943-07-13 | 3 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:0006 | Ось: нельзя просить дивизии | `confirmed` |
| 1943-07-22 | 3 | Allied forces have occupied Palermo. | 0x3fa2d | — | только текст | `observed` |
| 1943-07-24 | 3 | US-British forces carried out heavy air raids on Hamburg. | 0x3fa52 | — | только текст | `observed` |
| 1943-07-25 | 3 | In Italy, the Fascist Regime collapsed, and Mussolini was arrested. | 0x3fa8c | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1943-07-28 | 3 | New Italian Prime Minister Badoglio declared that Italy will stay in the war. | 0x3fad0 | — | только текст | `observed` |
| 1943-07-29 | 3 | Japanese troops withdrew from the Aleutian Islands. | 0x3fb1e | — | только текст | `observed` |
| 1943-08-01 | 3 | Burma has declared its independence. | 0x3fb52 | — | только текст | `observed` |
| 1943-08-05 | 3 | Russian troops retook Orel. German troops in northern Kursk began to withdraw. | 0x3fb77 | — | только текст | `observed` |
| 1943-08-17 | 3 | German-Italian forces withdrew from Sicily. Russian troops recaptured Briansk. | 0x3fbc6 | — | только текст | `observed` |
| 1943-08-22 | 3 | German troops withdrew from Volkhov. | 0x3fc15 | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1943-08-23 | 3 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:000e | Ось: нельзя просить запасы и полки | `confirmed` |
| 1943-08-24 | 3 | Rome announced its inability to defend itself. | 0x3fc3a | — | только текст | `observed` |
| 1943-08-25 | 3 | Japanese forces were defeated on New Georgia Island. | 0x3fc69 | — | только текст | `observed` |
| 1943-09-03 | 3 | Italy has signed an armistice with the Allies. | 0x3fc9e | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1943-09-05 | — | German forces ordered to cancel Kursk offensive. | 0x3fccd | — | только текст | `observed` |
| 1944-06-06 | 4 | Allied forces began landing in Normandy. | 0x3fcfe | — | только текст | `observed` |
| 1944-06-07 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1944-06-08 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:00dc | входят дивизии сценария Оси | `confirmed` |
| 1944-06-08 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1944-06-09 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1944-06-10 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1944-06-11 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1944-06-12 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1944-06-13 | 4 | German forces began launching V-1 rockets. | 0x3fd27 | 1e57:0004 | ничего | `confirmed` |
| 1944-06-14 | 4 | US forces landed on Saipan. | 0x3fd52 | — | только текст | `observed` |
| 1944-06-19 | 4 | Japanese forces were defeated in a battle for the Marianas Islands. | 0x3fd6e | — | только текст | `observed` |
| 1944-06-20 | 4 | French troops occupied Elba Island. | 0x3fdb2 | — | только текст | `observed` |
| 1944-06-21 | 4 | Allied forces bombed industrial facilities near Berlin. | 0x3fdd6 | — | только текст | `observed` |
| 1944-06-22 | 4 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:00dc | входят дивизии сценария Оси | `confirmed` |
| 1944-06-23 | 4 | Russian forces started a massive offensive into White Russia. | 0x3fe0e | — | только текст | `observed` |
| 1944-06-26 | 4 | Fortified city of Cherbourg has capitulated. | 0x3fe4c | — | только текст | `observed` |
| 1944-07-08 | 4 | Japanese forces were crushed in Saipan. | 0x3fe79 | — | только текст | `observed` |
| 1944-07-11 | 4 | Russian forces have liberated Minsk. | 0x3fea1 | — | только текст | `observed` |
| 1944-07-15 | 4 | Italian government will return to Rome. | 0x3fec6 | — | только текст | `observed` |
| 1944-07-18 | 4 | Everyone in the Japanese Tojo cabinet has resigned. | 0x3feee | — | только текст | `observed` |
| 1944-07-20 | 4 | Hitler survived an assassination attempt. Russian forces have occupied Luberlin. | 0x3ff22 | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1944-07-24 | 4 | Russian forces have occupied Luberlin. | 0x3ff73 | 1e57:0140 | самолёты союзников +500 | `confirmed` |
| 1944-07-26 | 4 | US forces have occupied Pisa. | 0x3ff9a | — | только текст | `observed` |
| 1944-07-30 | 4 | Allied forces have occupied Avranches. | 0x3ffb8 | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1944-08-01 | 4 | There was an uprising in Warsaw. | 0x3ffdf | — | только текст | `observed` |
| 1944-08-02 | 4 | German forces have withdrawn from Finland. | 0x40000 | — | только текст | `observed` |
| 1944-08-06 | 4 | The German counter-attack at Avranches has failed. | 0x4002b | 1e57:0006 | Ось: нельзя просить дивизии | `confirmed` |
| 1944-08-09 | 4 | Allied forces have occupied Le Mans. | 0x4005e | 1e57:00d2 | мораль Оси −30..49; нельзя просить запасы и полки | `confirmed` |
| 1944-08-10 | 4 | Japanese troops in Guam were destroyed. | 0x40083 | — | только текст | `observed` |
| 1944-08-15 | 4 | Allied forces have landed in southern France. | 0x400ab | — | только текст | `observed` |
| 1944-08-16 | 4 | German troops in southern France have been ordered to pull-back. | 0x400d9 | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1944-08-19 | — | Uprising in Paris. German troops were ordered to withdraw from Normandy. | 0x4011a | — | только текст | `observed` |
| 1944-12-16 | 5 | German forces began a counter-offensive in the Ardennes. | 0x40163 | — | только текст | `observed` |
| 1944-12-21 | 5 | Japanese forces in Leyte were destroyed. | 0x4019c | 1e57:0004 | ничего | `confirmed` |
| 1944-12-22 | 5 | German troops occupied St. Vith. | 0x401c5 | 1e57:009c | мораль союзников −30..49 | `confirmed` |
| 1944-12-22 | 5 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:00dc | входят дивизии сценария Оси | `confirmed` |
| 1944-12-23 | 5 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1944-12-25 | 5 | Allied forces counter-attack near Dinan. German advance halted. | 0x401e6 | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1945-01-05 | 5 | German forces have launched a counter-offensive at Strausberg. | 0x40226 | — | только текст | `observed` |
| 1945-01-11 | 5 | Greek National Liberation Front has signed a cease-fire agreement with Britain. | 0x40265 | — | только текст | `observed` |
| 1945-01-12 | 5 | Russian forces began a massive offensive on the Eastern Front. | 0x402b5 | — | только текст | `observed` |
| 1945-01-14 | 5 | Russian forces have attacked Eastern Prussia. | 0x402f4 | — | только текст | `observed` |
| 1945-01-17 | 5 | Russian forces have occupied Warsaw. | 0x40322 | — | только текст | `observed` |
| 1945-01-18 | 5 | Polish provisional government has moved to Warsaw. | 0x40347 | — | только текст | `observed` |
| 1945-01-21 | — | German command has ordered a stop to the attack on the Ardennes. | 0x4037a | — | только текст | `observed` |
| 1945-04-16 | 6 | Russian forces have crossed the Nice River. | 0x403bb | — | только текст | `observed` |
| 1945-04-17 | 6 | German troops have surrendered at the Ruhr River. | 0x403e7 | 1e57:0004 | ничего | `confirmed` |
| 1945-04-18 | 6 | US forces were stopped before advancing into Prague. | 0x40419 | — | только текст | `observed` |
| 1945-04-19 | 6 | Allied forces have crossed the Po River and invaded Northern Italy (Trento area). | 0x4044e | — | только текст | `observed` |
| 1945-04-20 | 6 | Hitler celebrated his 57th birthday. | 0x404a0 | 1e57:002c | мораль Оси +30..49 | `confirmed` |
| 1945-04-20 | 6 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:010e | входят дивизии сценария союзников | `confirmed` |
| 1945-04-24 | 6 | Allied forces have freed Stuttgart. | 0x404c5 | — | только текст | `observed` |
| 1945-04-25 | 6 | US and Soviet forces have joined together at the Elbe River. | 0x404e9 | 1e57:0006 | Ось: нельзя просить дивизии | `confirmed` |
| 1945-04-28 | 6 | Mussolini has been executed. | 0x40526 | — | только текст | `observed` |
| 1945-05-01 | 6 | Allied forces have occupied Turin. | 0x40543 | — | только текст | `observed` |
| 1945-05-03 | 6 | The war in Burma has ended. | 0x40566 | — | только текст | `observed` |
| 1945-05-04 | 6 | They're rioting in Prague! | 0x40582 | — | только текст | `observed` |
| 1945-05-07 | 6 | US-British forces have entered Berlin. | 0x4059d | 1e57:0066 | мораль Оси −30..49 | `confirmed` |
| 1945-05-07 | 6 | Reinforcements will arrive soon. Try to hold on. | 0x4060d | 1e57:000e | Ось: нельзя просить запасы и полки | `confirmed` |
| 1945-05-13 | 6 | German troops in Bohemia have surrendered. | 0x405c4 | — | только текст | `observed` |
| 1945-05-16 | — | Hitler has committed suicide. | 0x405ef | — | только текст | `observed` |

Прочерк в столбце «Кампания» — дата вне сроков всех кампаний, такое событие не случится.
