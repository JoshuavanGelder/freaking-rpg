# Freaking RPG — werkafspraken voor Claude

Android-app (Expo SDK 57, React Native 0.86, React 19.2, TypeScript): tekstavontuur met Claude als verteller.
Eigenaar: Joshua van Gelder (Nederlands; antwoord in het Nederlands). Zusterproject van `JoshuavanGelder/freaking-dj`;
de techniek (GitHub-branch + workflow + warme runner + APK via Releases) komt daar vandaan.

## Werkwijze met Joshua
- Joshua werkt vanaf zijn telefoon (Galaxy S25) + GitHub. Geen afhankelijkheid van een desktop.
- Hij installeert de APK uit GitHub Releases. Elke push naar `main` = nieuwe build + release `build-N`.
- Kort en concreet rapporteren; na een push eerst de snelle `checks`-job bekijken, de APK-build duurt ~10 min.

## Wensen van Joshua (vast)
- Gratis, op zijn eigen Claude-abonnement (setup-token in GitHub Actions), losse Android-app.
- Setting en toon kiest hij zelf bij de start (1 of 2 tonen, of eigen woorden). Superhelden is een setting.
- **Geen kansberekening zichtbaar**: geen dobbelstenen, eigenschappen, cijfers of moeilijkheden in de UI of
  verteltekst. Eigenschappen maakt Claude per held (een speedster heeft andere dan een ringdrager) en blijven verborgen.
  Zichtbaar mag: leven, goud, level, tas, quests.
- Beelden: max. 512×512, goedkoopste model/laagste instelling (FLUX.2 klein 4B), ook actiemomenten (vuurbal → op het plaatje).
- **Toetsenbord (altijd controleren)**: elk invoerveld moet zichtbaar blijven als het telefoontoetsenbord open is.
  Android edge-to-edge krimpt het venster niet mee. Oplossing in `src/keyboard.ts`: `KeyboardAvoidingView` (padding)
  rond alle schermen in `App.tsx`, en `Screen`/`Field` in `ui.tsx` scrollen het actieve veld boven het toetsenbord.
  Nieuw scherm of veld: gebruik `Screen` + `Field` (of `useKeyboardReveal` bij een eigen ScrollView); invoer buiten
  een ScrollView onderaan het scherm zetten (zoals de actiebalk in Story). Bij elke wijziging aan invoer nalopen.
- **Invoer mag nooit resetten** bij wisselen tussen schermen (stap 1 ↔ 2, verhaal ↔ held): gebruik `useDraft`
  uit `src/drafts.ts` (bewaard in AsyncStorage `frpg-drafts-v1`, los van de grote staat).
- Ontwerp: donker en warm (`#15120F`), oranje accent `#FF7A3D`, Archivo Black / Archivo, verhaal in Literata.
  Ontwerp-artifact: "Freaking RPG – App-ontwerp" op claude.ai.

## Taal (Nederlands / Engels)
- **Twee talen, twee niveaus.** De *app-taal* (`settings.lang`, Instellingen → Taal / Language, standaard Nederlands) bepaalt alle schermteksten.
  De *verhaaltaal* staat **per avontuur** (`world.lang`): Joshua kiest hem bij de start (stap 1, "Taal van het verhaal", begint met de
  app-taal) en hij verandert niet meer. Oude avonturen zonder `world.lang` blijven Nederlands (`storyLang`, `langOf`).
- **Elke tekst die de speler leest staat in `src/i18n.ts`, in beide talen** (`nl` en `en` hebben dezelfde sleutels, anders geeft tsc een fout;
  `src/i18n.test.ts` controleert ook de `{plaatsvervangers}`). In React: `const { t, tn, lang } = useT()` (`src/lang.ts`); buiten React
  (services, beurten, beeldenwachtrij): `tt('sleutel')`. Spellogica krijgt `lang` als laatste parameter met standaard `'nl'`
  (`ago`, `formatGold`, `worldLabel`, `worldProblem`, ...). Meervoud: sleutels `x.one` / `x.other` met `tn('x', n)`.
  Nooit een tekst hard in een scherm zetten, ook geen `accessibilityLabel` of `Alert`.
- Opgeslagen waarden blijven Nederlandse id's (toon-namen, `kracht`/`zwakte`, `klein`/`groot`/`volledig`, `levend`/`dood`/`vermist`, `ja`/`nee`,
  setting-id's): alleen de weergave wordt vertaald (`toneLabel`, `settingView`, `trait.*`). Zo blijven oude avonturen en het schema kloppen.
- De app zet `lang` in elk verzoek (`buildRequest`, uit `storyLang(adv)`); `rpg/lib.mjs` (`languageLines`) zet een sectie **Language** bovenaan het bericht en
  `rpg/prompt.md` + `rpg/schema.json` zeggen "story language" in plaats van "Dutch". Meldingen van de workflow (`msg`, `classify(..., lang)`) volgen de
  taal van het verzoek. Beeldprompts blijven altijd Engels.
- **Eenvoudig Engels** (`SIMPLE_ENGLISH` in `rpg/lib.mjs`, wens van Joshua, jan 2027): hij speelt graag in het Engels, maar het is niet zijn moedertaal. Alledaagse
  woorden (±B1), korte hele zinnen, duidelijk wie wat doet, het belangrijkste niet alleen tussen de regels. Alleen voor Engelse verhalen.
- Een nieuwe taal toevoegen: `Lang` + `LANGS` + `localeOf` in `i18n.ts`, een derde woordenlijst met dezelfde sleutels, en `MSG` in `rpg/lib.mjs`.

## Claude via zijn abonnement (géén API-key)
- De app zet een beurt in branch `rpg-data` (`requests/<id>.json`) en start `.github/workflows/rpg.yml`
  (workflow_dispatch, run-name `RPG <id>`). Warme verteller: `request_id=standby` (run-name `RPG standby`),
  `rpg/standby.mjs` blijft 10 min na de laatste beurt klaarstaan. Vangnet in de app: na 75 s alsnog een losse run.
- `rpg/handle.mjs` draait `claude -p` met `rpg/prompt.md` als systeemprompt en `rpg/schema.json` als `--json-schema`,
  geen tools, `--effort low` (opening: medium; niet voor haiku), lege werkmap. Schrijft `responses/<id>.json` met `status`
  ok | limiet | token | fout.
- De verteller onthoudt niets: elk verzoek bevat wereld, held, staat, samenvatting (≤120 woorden, door Claude
  bijgewerkt), de laatste 6 beurten (met de prompt van het beeld als er een gemaakt is), de cast en het canon-blad, de actie en een
  verborgen d20-worp van de app.
- **Cast** (`adv.cast`): terugkerende bijpersonen: vast Engels uiterlijk (met leeftijd, zoals `heroLook` voor de held) plus wat het
  verhaal niet mag vergeten: `status` (levend = ontbreekt, dood, vermist), `home`, `role`, `note`, `companion`. De verteller
  geeft nieuwe/veranderde personen terug in `cast` (lege tekst = ongewijzigd); `mergeCast` voegt samen op naam (`matchName`: hele
  woorden, "de waard" = "Bram de waard", nooit "Anna" = "Annabel"; held niet), zet wie net veranderde achteraan en laat bij meer dan 40
  eerst de langst ongenoemde vallen (doden en metgezellen het laatst). Doden krijgen geen uiterlijk in het verzoek. Oude avonturen
  (`cast` undefined) sturen eenmalig `earlierPictures` mee (max. 12 eerdere beeldprompts) zodat de verteller de looks vastlegt;
  eerste beschrijving wint (aanleiding: Maren werd van oud vrouwtje ineens jong).
- **Canon-blad** (`adv.canon {places, facts, time}`, `mergeCanon`): vaste plekken (naam + één zin: uiterlijk, wie er woont), blijvende
  feiten (beloftes, schulden, geheimen, vijanden; `forgetFacts` haalt er weer een weg) en het moment van de dag. Samen met de cast
  gaat het in elk verzoek mee en wint het van de samenvatting (die alleen nog de verhaallijn bevat, ≤120 woorden). Prompt: "The dead
  stay dead" (een terugkeer alleen als wereld en toon het toelaten én het verhaal er een duidelijke gebeurtenis van maakt),
  woonplaatsen blijven vast tot het verhaal iemand verhuist, de tijd van de dag moet kloppen. Oude avonturen (`canon` undefined) laten
  de verteller het blad eenmalig opbouwen uit samenvatting en recente beurten. Aanleiding: een dode man stond ineens weer op en een
  personage woonde ineens in een ander huis.
- **Nadenkstand en verbruik**: `effortFor` in `rpg/lib.mjs`: opening en gewone beurten `medium`, belangrijke beurten (`keyMoment`: climax, levensgevaar,
  nasleep, slot, verder na einde of checkpoint) `high`, haiku zonder instelling, oude app-versies `low`. Gemeten dec 2026 op Opus, 5 scènes × 3 standen:
  low ±20 s, medium ±21 s, high ±26 s; kwaliteitsverschil klein. Joshua speelt op Opus en komt nooit aan zijn limiet: wachttijd telt, verbruik niet. `handle.mjs` zet `effort` en `usage`
  (tokens uit `claude -p`, kosten = schatting tegen API-prijzen) in het antwoord en als `::notice` in de workflow. De app bewaart de
  laatste 40 (`usageLog`, `src/logic/usage.ts`) en toont gemiddelden per soort beurt bij Instellingen → Verbruik per beurt.

## Spellogica (`src/logic/game.ts`, getest)
- `parseAnswer` maakt het antwoord veilig (grenzen: leven ±10 per beurt, xp 0–30, max 6 eigenschappen 0–5, goud ±1 miljard per beurt
  en max. 9.999.999.999 in totaal; `formatGold` toont bedragen met punten). Aanleiding: een miljoen in een modern verhaal werd
  afgekapt op 9999. De prompt laat het geldbedrag meeschalen met de wereld (munten in fantasy, euro's in modern).
- `applyAnswer`: de app past toe; spullen kwijtraken gaat via `matchName` ("zwaard" haalt "Roestig zwaard" weg); eigenschappen bij de start, later alleen nieuwe erbij (max. 8, bestaande nooit anders);
  level = 1 + xp/100 (+2 max leven per level);
  0 leven of `gameOver` = einde. Zichtbare notities: spullen, quests, locatie, level, krachten (geen cijfers van worpen).
- **Tas** = alleen wat de held bij zich kan dragen. Voertuigen, dieren, gebouwen en personen horen in `canon`; staat er zoiets in de tas, dan haalt de verteller het weg
  (prompt: Items en Bag check). Aanleiding: "Vale's black van" zat twintig beurten lang in de tas.
- **Heling** (`changes.heal`, `healAmount` in game.ts): de verteller kiest een maat, de app rekent het leven uit
  (klein 25%, groot 60%, volledig 100% van max-leven). `changes.hp` is alleen nog schade. Veilig rusten of een echte
  genezer = volledig. Aanleiding: de verteller koos zelf kleine getallen, waardoor je zelden volledig herstelde.
  Een heling vervangt een positieve hp; schade in dezelfde beurt telt eerst (op 0 geklemd, daarna heling).
- **Zelfherstel** (`changes.regen` → `state.regen`, `regenAmount`): optioneel per held, alleen als het verhaal het
  rechtvaardigt (regenererende held, trol, vampier, helende magie). `traag` = 10%, `snel` = 25% van max-leven per beurt
  zonder schade of heling; niet bij de start, niet bij game over. `geen` haalt het weg. Staat in het verzoek als
  `natural regeneration (regen)`.
- **Lengte** (`world.textLength`, `world.arc`, gekozen op het startscherm, opgeslagen per avontuur): tekst per beurt kort
  (max. 70 woorden) / normaal (max. 120, standaard) / uitgebreid (max. 200): een plafond, geen doel; kleine acties (eten, rusten,
  rondkijken) krijgen 1–3 zinnen (prompt: Size the text to the moment, aanleiding: een hap eten kreeg een hele pagina); avontuur kort (±12 beurten) / middel (±25,
  standaard) / lang (±50) / onbeperkt (de speler beslist). De woordaantallen en eindregels staan in `rpg/lib.mjs`
  (`NARRATION`, `pacingLines`); het verzoek bevat `pacing {turn, total}` (opening = 0). Bij beurt ≥ total zegt het
  verzoek "THE END IS DUE" en eindigt de verteller met `gameOver: true`; bij onbeperkt rondt hij nooit zelf af.
  Oude avonturen (zonder `arc`) zijn onbeperkt en krijgen normale tekstlengte. Aanleiding: verhalen voelden langdradig.
  **Einde tijdens het spelen** (`adv.endPlan {total, from}`, `setTurnsLeft`, `turnsLeft`, `endTotal` in game.ts): het aantal
  beurten tot het einde staat **nooit in de standaardweergave** (afleidend van het verhaal). Het icoon "scroll" rechtsboven in Story
  opent een paneel met "Einde: nog N beurten" en de keuze (Afsluiten = volgende beurt is het einde, 3/5/10/20, stepper,
  Onbeperkt; bewust zonder tekstveld; `TurnsPicker` in StoryScreen). Overschrijft de lengte van het startscherm, werkt ook bij
  onbeperkte of oude avonturen. `pacing.from` laat de verteller vanaf dat moment een slotstuk bouwen (geen reset).
  **Het hele verhaal past bij het aantal beurten** (`pacingLines`, `END_GRACE` = 2 in `rpg/lib.mjs`): niet pas bij de laatste beurten afbouwen,
  maar vanaf de opening. De opening bepaalt de grootte van het verhaal (hoofdmissie en probleem van de wereld passen in N beurten);
  elk verzoek zegt "K turns left after this one" en eist dat elke missie, quest of draad die hij start of voortzet daarin past
  (nieuwe missie hooguit ± K−2 beurten, klein van opzet, geen opvulling; past de lopende missie niet meer, dan meteen inkorten). Bij
  ≤ 3 beurten klimaat en mag hij vroeg afsluiten als de missie al af is; de eindbeurt maakt een lopende missie af in plaats van
  hem af te kappen. Staat het beslissende moment er echt middenin, dan mag het einde 1 of 2 beurten schuiven (nooit verder dan
  `total + END_GRACE`: dan "NO EXTRA TURNS LEFT"); afsluiten blijft de standaard. Kiest Joshua tijdens het spelen een nieuw einde
  (`pacing.from`), dan stemt de verteller het hele restant daarop af. In `summary` houdt hij één zin over hoofddoel, afloop en wat er nog
  voor nodig is. Aanleiding: nog midden in een missie met 1 beurt over; Joshua voegde zelf 3 beurten toe.
  **Slot in twee stappen** (`endingPart` in `rpg/lib.mjs`, regels 2): is het einde er en loopt de hoofdquest nog, dan is de beurt eerst alleen het beslissende moment
  (`gameOver` false, keuzes over hoe je afsluit); de beurt erna is de slotscène, met een ruimer plafond (120/220/320 woorden). Kan dus 1 of 2 beurten langer duren, nooit
  voorbij `total + END_GRACE`. Aanleiding: in het verhaal van Josggadgetboy zaten climax én epiloog samen in 119 woorden; dat voelde abrupt.
  **Toch doorgaan** (`resumeStory(adv, {note, turns})`, `resume(id, opts)` in turns.tsx): op de eindkaart; zet `ended` terug, een
  gevallen held (0 leven) komt terug met half leven, en de app start meteen een beurt. Optioneel (alles mag leeg): een tekst
  "Hoe wil je verder?" (`note`, ≤ 400 tekens, wordt de actie in het verhaal én `resumed.note` in het verzoek: de verteller ziet het
  als wens voor de richting van het nieuwe hoofdstuk) en een aantal beurten (min. `MIN_RESUME_TURNS` = 3, `TurnsPicker`; standaard
  Onbeperkt = geen vast einde). De hervatbeurt zelf telt niet mee: `endPlan.total = gespeeld + 1 + n`. Invoer op de eindkaart is een
  `Field` in de Story-ScrollView (`useKeyboardReveal` + `RevealCtx`), concept via `useDraft` (`doorgaan-<id>`). Alleen die eerste
  beurt krijgt `resumed {died, note?}` in het verzoek (prompt: Continuing after an ending).
- **Krachten en zwaktes uit het verhaal** (`state.traits`, zichtbaar op het heldenscherm onder Joshua's eigen tekst,
  zonder cijfers): verteller geeft `changes.addTraits` (naam, kracht|zwakte, korte uitleg) en `removeTraits`; zelfde
  naam = bijwerken. Bij een nieuwe kracht mag hij één nieuwe verborgen eigenschap toevoegen. Oude avonturen
  (`traits` undefined) vragen de verteller eenmalig alles aan te vullen wat het verhaal al gaf (aanleiding: wind- en
  schaduwkrachten die niet op het heldenscherm stonden).

- **Afronden en kwijtraken** (`matchIndex` in game.ts): `completeQuests` en `removeTraits` matchen niet meer alleen letterlijk maar ook op bijna-gelijke tekst (leestekens/accenten negeren, de ene tekst in de andere, genoeg gedeelde woorden; bij twijfel tussen twee geen match). De verteller moet elke beurt open quests en krachten naast het verhaal leggen (prompt: Bookkeeping check). Op het heldenscherm kan Joshua met de hand een quest afvinken (`finishQuestByHand`) en een kracht/zwakte weghalen (`dropTraitByHand`), met bevestiging. Aanleiding: quest niet afgevinkt en 'Zwarte vlam' bleef staan in het askroon-verhaal.

## Regels die het verhaal gewicht geven (`src/logic/rules.ts`, getest in `rules.test.ts`)
Aanleiding (dec 2026): Joshua miste "hart", vond de verteller te meegaand en de eeuwig doorlopende quests het doodst. Gemeten over 279 beurten:
de held ging nooit dood, mislukken kostte meestal alleen wat leven, en een actie zonder worp mislukte nooit.
- **Moeilijkheid** (`world.difficulty`: makkelijk / normaal / meedogenloos; oude avonturen = normaal). Gekozen op het startscherm, tijdens het spelen
  te wijzigen in het paneel achter het scroll-icoon. Alle getallen staan in `RULES` (bonus op de worp, schade, dreiging, checkpoints, wanneer dodelijk).
- **Uitkomst vooraf** (`buildFate`): de app maakt per eigenschap en risico een tabel (gelukt / prijs / mislukt / dood); de verteller beoordeelt alleen het plan
  en het risico (`judgement`, staat in het schema vóór `narration`) en vertelt die uitkomst. Een slecht plan schuift het risico een stap op.
- **De dood** kan alleen als `state.peril` aan het eind van de vórige beurt `levensgevaar` was (rode regel boven de invoer). Laat de verteller de held zonder
  waarschuwing sterven, dan weigert de app het antwoord (`unfairDeath`). 0 leven zonder uitkomst `dood` wordt 1 leven + levensgevaar.
- **Checkpoints** (`adv.checkpoints`, idee van Joshua): makkelijk = 2 bewaard, elke 5 beurten, na een quest of volledige rust, onbeperkt bruikbaar, vol leven;
  normaal = 1, bij de start en als een quest eindigt, werkt één keer; meedogenloos = geen. Nooit bij weinig leven of levensgevaar. `restoreCheckpoint` kapt de
  latere beurten af. Een dode held (`adv.died`) kan niet via "Toch doorgaan" verder.
- **Quests eindigen altijd** (`moveQuests`): 1 hoofdquest + max. 2 zijquests, hoofdquest max. 15 beurten (bij een vast einde tot het einde), zijquest 7. Vooruitgang en
  dreiging zijn verborgen; dreiging tikt bij mislukken en na 3 beurten stilstand. Moet hij eindigen, dan zegt het verzoek END IT NOW; doet de verteller het
  niet, dan sluit de app hem als `verlopen`. Daarna één beurt nasleep (`adv.aftermath`). Onbeperkt = een reeks hoofdstukken.
- **Laatste beurt herschrijven** (`rewriteLast`, `rewrite` in turns.tsx; knop in het paneel achter het scroll-icoon, `RewriteCard`): de stand van vóór de beurt komt uit
  `requests/<id>.json` op `rpg-data` (turn.id = verzoek-id). Zelfde actie, krachten en worp; verzoek krijgt `rewrite {previous, note?}`. Niet voor de opening of een dode held.
  Aanleiding: Tess gaf bij een worp van 19 meteen toe en haar dilemma verdween door een handig nieuw feit. Daarom ook in de prompt bij `gelukt`: mensen blijven wie ze zijn,
  en een moeilijke keuze blijft moeilijk.
- **Hart**: `hero.drive` (eigen woorden) → `hero.heart {want, dear, fear}`; cast heeft `wants, fears, secret, opinion, bond (-3..3), memories (3)`. Zichtbaar op het
  heldenscherm: hart en meningen; nooit `secret`, `wants`, `bond`.
- **Krachten aantikken**: knoppen boven de invoer (max. 2, `powerList`, `powerHints` voorop), typen mag erbij. Beginkrachten komen als losse krachten in `traits`. Elke voorgestelde keuze toont
  welke kracht hij gebruikt (`choicePowers`, regel "Kracht: ...") en die gaat bij het aantikken mee als gekozen kracht (wens van Joshua, jan 2027).
- **Oude app-versies**: verzoeken zonder `rules: 2` gebruiken `rpg/v1/` (prompt + schema). Weghalen mag zodra niemand een oude APK gebruikt.

## Beelden (`src/pictures.tsx`, `src/services/images.ts`, `src/services/files.ts`)
- De app roept Joshua's eigen Cloudflare Worker `claudia-image-mcp` (= zijn Images-koppeling) direct aan via JSON-RPC
  `tools/call generate_image` met `model: klein`, 512×512. URL (`…workers.dev/mcp/<SECRET>`) in SecureStore; testen
  met `tools/list` (kost geen tegoed). Geen Cloudflare-token nodig.
- Verteller levert per beurt `image {show, kind, prompt, fallback}`, bij de start `heroLook` en `portrait`.
  De app plakt een stijl per setting erachter (`styledPrompt`). Filterfout 3030 → één poging met `fallback`
  (alleen de plek, geen personen). Getest: het filter weigert alles wat op een superheld lijkt (kostuum, embleem,
  cape, masker, "speedster"); helden dus in gewone kleding met krachten als effecten (snelheidsstrepen, gloed).
  Netwerkfout (app op achtergrond) → wachten tot de app voorop staat en max. 2 keer opnieuw.
  Vangnet in de app: `defuse()` haalt kostuumwoorden uit elke prompt; pogingen = prompt + max. 3 andere:
  defuse(prompt), defuse(fallback), sfeerbeeld van de plek zonder personen (`placePrompt`, niet bij portret) (`promptAttempts`). Ook de `heroLook` in het verzoek gaat eerst door `defuse`.
- Wachtrij: één beeld tegelijk, portret eerst, hervat na herstart; bestanden in `Paths.document/frpg-beelden`
  (expo-file-system); dagteller per UTC-dag (`imageCounter`), max. per dag instelbaar (standaard 150).

## Geluid (`src/services/sound.ts`, `src/logic/sound.ts`, `src/logic/soundTags.ts`, `src/storysound.ts`)
- **Alles zelf gemaakt en gratis**: geen externe geluidsbestanden of accounts. `rpg/sounds.json` is de enige bron van waarheid
  (32 effecten voor de verteller, 7 automatische, 4 app-geluiden, 15 achtergronden, 5 muziekstemmingen, varianten per setting).
  `python3 scripts/sounds/build.py [namen]` (numpy, scipy, ffmpeg) synthetiseert alles naar `assets/sounds/*.ogg` (±4 MB) en
  schrijft `src/soundFiles.ts` (Metro heeft vaste require-paden; `metro.config.js` voegt `ogg` toe aan de assetExts).
  Nieuw geluid: in `sounds.json`, generator (`effects.py`/`ambience.py`/`music.py`), `soundTags.ts`, `rpg/schema.json` en
  `rpg/prompt.md` zetten; `src/logic/sound.test.ts` faalt als die niet gelijk lopen of een bestand ontbreekt.
- Variant per setting heet `tag__setting` (bv. `gunshot__scifi`; nooit `@` in bestandsnamen). `sfxFile(tag, setting)` valt terug op het standaardgeluid.
- **Verteller kiest** per beurt `sound {ambience, mood, sfx[≤2]}` (leeg = ongewijzigd, `stop` = achtergrond uit). De **app voegt zelf toe**
  wat uit de verborgen staat volgt (schade, heling, dood, level, goud, spullen, quest), zie `planSound`; kleine beurten (≤45 woorden) houden het stil.
  Oude antwoorden zonder `sound` blijven werken. Instellingen → Geluid: aan/uit, volumes, trillen; muziek staat standaard uit.
- `rpg/lib.mjs` (`soundLines`) zegt de verteller wat er nu speelt, of dat het geluid uit staat (dan leeg laten).
- Ik kan niet luisteren: het controleren is objectief (piek, RMS, geen clipping, naadloze lussen op de gedecodeerde ogg).

## Bouwen en controleren (sandbox zonder npm)
- `npm install` werkte in dec 2026 wel in de sandbox (dan ook de echte `tsc` en een webversie voor schermafbeeldingen); zo niet: node 22, `tsc`, python3.
- Tests: `npm test` (node --experimental-strip-types). Logica-bestanden importeren elkaar met `.ts`-extensie.
- Typecheck lokaal: `./scripts/typecheck-local.sh` (stubs in `scripts/typecheck-stubs.d.ts`).
- **Pakketversies staan vast** in `package.json` (passend bij Expo SDK 57). Met `*` haalde de bouw in december 2026 SDK 58-onderdelen op en mislukte hij in
  "Versies afstemmen". Bij een nieuwe Expo-versie alles tegelijk ophogen.
- CI `android.yml`: job `checks` (tests, expo install --fix, tsc) en job `build` (prebuild, Gradle, release).

## Architectuur
- `App.tsx`: fonts, providers, eigen route-stack (home, new, hero, story, sheet, settings).
- `src/store.tsx`: avonturen + instellingen in AsyncStorage (`frpg-state-v1`). GitHub-token in SecureStore.
- `src/turns.tsx`: lopende beurten (versturen, warme verteller, pollen, toepassen), hervat na herstart.
- `src/services/github.ts`: branch `rpg-data`, workflow `rpg.yml`. `src/services/status.ts`: statuspagina Claude.
- `src/pictures.tsx`: beeldenwachtrij; `src/picture-view.tsx`: beeldvak + volledig scherm.
- Story: het beeld van een beurt staat onder de verteltekst; de 3 keuzes zijn ingeklapt achter een knop met chevron en gaan bij elke nieuwe beurt weer dicht.
- `src/screens/`: Home, New (wereld en toon), Hero (personage), Story (verhaal + wachtstand + beelden), Sheet (held + portret),
  Gallery, Settings.
