// De spelregels van de app: avontuur maken, verzoek opbouwen en het antwoord van de verteller
// veilig toepassen. De app is baas over de staat; Claude stelt alleen wijzigingen voor.
import { DEFAULT_LANG, langOf, t, textLengthKey, arcKey, type Key, type Lang } from '../i18n.ts';
import { parseSound, planSound, wordCount, currentAmbience, currentMood } from './sound.ts';
import {
  MAX_POWERS_PICKED, DEFAULT_DIFFICULTY, LASTING, RISKS, RULES, addCheckpoint, avoidCost, buildFate, checkpointDue, difficultyOf, moveQuests, openQuest, perilOf, questSlots, scaleDamage, settleQuests, threadsOf,
} from './rules.ts';
import { COSTS } from './types.ts';
import type { Adventure, Aftermath, Answer, Arc, Attribute, CanonUpdate, Canon, BondChange, CastMember, CastUpdate, Cost, Difficulty, EndPlan, GameState, Heal, Heart, Judgement, PersonStatus, QuestResult, Place, Regen, TextLength, Trait, Hero, Pending, Picture, PictureKind, Turn, TurnRequest, World } from './types.ts';

export type Setting = { id: string; label: string; hint: string; classes: string[] };

const SETTING_IDS = ['fantasy', 'superhelden', 'scifi', 'horror', 'apocalyps', 'noir', 'modern', 'eigen'] as const;

/** Een setting met de teksten in de gekozen taal (de woordenlijst staat in src/i18n.ts). */
export function settingView(id: string, lang: Lang = DEFAULT_LANG): Setting {
  const known = (SETTING_IDS as readonly string[]).includes(id) ? id : 'eigen';
  return {
    id: known,
    label: t(lang, `setting.${known}.label` as Key),
    hint: t(lang, `setting.${known}.hint` as Key),
    classes: t(lang, `setting.${known}.classes` as Key).split('|'),
  };
}

/** De settings voor de keuzetegels, in de gekozen taal. */
export function settingsList(lang: Lang = DEFAULT_LANG): Setting[] {
  return SETTING_IDS.map((id) => settingView(id, lang));
}

/** Nederlandse versie: wat de app vroeger gebruikte (en wat oude tests verwachten). */
export const SETTINGS: Setting[] = settingsList('nl');

/**
 * Tonen worden als Nederlandse id bewaard (zo blijven oude avonturen kloppen); de naam die de speler leest
 * komt uit de woordenlijst.
 */
export const TONES = ['Humoristisch', 'Episch', 'Rauw', 'Duister', 'Absurd', 'Gezellig', 'Eigen toon'];
export const OWN_TONE = 'Eigen toon';
const TONE_KEYS: Record<string, Key> = {
  Humoristisch: 'tone.humoristisch',
  Episch: 'tone.episch',
  Rauw: 'tone.rauw',
  Duister: 'tone.duister',
  Absurd: 'tone.absurd',
  Gezellig: 'tone.gezellig',
  'Eigen toon': 'tone.eigen',
};

/** Naam van een toon in de gekozen taal (onbekende tonen blijven zoals ze zijn). */
export function toneLabel(tone: string, lang: Lang = DEFAULT_LANG): string {
  const key = TONE_KEYS[tone];
  return key ? t(lang, key) : tone;
}

/** Lengte van de verteltekst per beurt. De woordaantallen staan in rpg/lib.mjs (daar wordt het verzoek geschreven). */
export const TEXT_LENGTHS: { id: TextLength }[] = [{ id: 'kort' }, { id: 'normaal' }, { id: 'uitgebreid' }];
export const DEFAULT_TEXT_LENGTH: TextLength = 'normaal';
export const textLengthLabel = (id: TextLength, lang: Lang = DEFAULT_LANG) => t(lang, textLengthKey(id, 'label'));
export const textLengthHint = (id: TextLength, lang: Lang = DEFAULT_LANG) => t(lang, textLengthKey(id, 'hint'));

/** Hoe lang een avontuur duurt (in beurten) voor de verteller toewerkt naar een einde. Onbeperkt = jij bepaalt. */
export const ARCS: { id: Arc; turns: number | null }[] = [
  { id: 'kort', turns: 12 },
  { id: 'middel', turns: 25 },
  { id: 'lang', turns: 50 },
  { id: 'onbeperkt', turns: null },
];
export const DEFAULT_ARC: Arc = 'middel';
export const arcLabel = (id: Arc, lang: Lang = DEFAULT_LANG) => t(lang, arcKey(id, 'label'));
export const arcHint = (id: Arc, lang: Lang = DEFAULT_LANG) => t(lang, arcKey(id, 'hint'));
export const difficultyLabel = (id: Difficulty, lang: Lang = DEFAULT_LANG) => t(lang, `difficulty.${id}.label` as Key);
export const difficultyHint = (id: Difficulty, lang: Lang = DEFAULT_LANG) => t(lang, `difficulty.${id}.hint` as Key);

/** Aantal beurten tot het einde, of null als het avontuur onbeperkt is (ook bij oude avonturen zonder keuze). */
export function arcTurns(arc: Arc | undefined): number | null {
  return ARCS.find((a) => a.id === arc)?.turns ?? null;
}

/** Nummer van de beurt waarop het einde komt: eerst wat de speler tijdens het spelen koos, anders de lengte van het startscherm. */
export function endTotal(adv: Adventure): number | null {
  return adv.endPlan ? adv.endPlan.total : arcTurns(adv.world.arc);
}

/** Hoeveel beurten er nog te spelen zijn, de eindbeurt meegeteld (0 = het einde is nu aan de beurt). null = onbeperkt. */
export function turnsLeft(adv: Adventure): number | null {
  const total = endTotal(adv);
  return total === null ? null : Math.max(0, total - turnCount(adv));
}

export const MAX_TURNS_MORE = 99;

/** De actie die de app zelf verstuurt als de speler een afgesloten verhaal toch voortzet. */
export const RESUME_ACTION = t('nl', 'action.resume');
export const resumeAction = (lang: Lang = DEFAULT_LANG) => t(lang, 'action.resume');

/** Kortste voortzetting met een nieuw einde: minder dan dit is geen hoofdstuk meer. */
export const MIN_RESUME_TURNS = 3;
export const RESUME_NOTE_MAX = 400;

/** Wat de speler kan opgeven als hij een afgesloten verhaal voortzet: hoe het verder moet en hoeveel beurten hij nog wil (null of weg = onbeperkt). */
export type ResumeOptions = { note?: string; turns?: number | null };

/** De tekst waarmee de speler zegt hoe het verder moet: één regel, niet te lang. Leeg = niets opgegeven. */
export const cleanResumeNote = (note: string | undefined): string => (note ?? '').replace(/\s+/g, ' ').trim().slice(0, RESUME_NOTE_MAX);

/**
 * Een afgesloten verhaal toch voortzetten: standaard zonder vast einde (de speler kan er later weer een kiezen), of met
 * `turns` beurten erna waarna de verteller weer afsluit (de beurt waarmee het nieuwe hoofdstuk opent telt niet mee).
 * `note` zegt hoe het verder moet. Een gevallen held komt terug met de helft van zijn leven; de verteller bedenkt hoe dat in het verhaal kan.
 */
export function resumeStory(adv: Adventure, opts: ResumeOptions = {}, now = Date.now()): Adventure {
  if (!adv.ended || adv.died) return adv; // een gestorven held komt alleen terug via een checkpoint
  const died = adv.state.hp <= 0;
  const at = turnCount(adv);
  const hp = died ? Math.max(1, Math.ceil(adv.state.maxHp / 2)) : adv.state.hp;
  const note = cleanResumeNote(opts.note);
  const more = typeof opts.turns === 'number' && Number.isFinite(opts.turns) ? Math.min(MAX_TURNS_MORE, Math.max(MIN_RESUME_TURNS, Math.round(opts.turns))) : null;
  const endPlan: EndPlan = { total: more === null ? null : at + 1 + more, from: at };
  return { ...adv, ended: false, state: { ...adv.state, hp }, endPlan, resumed: { at, died, ...(note ? { note } : {}) }, error: null, updatedAt: now };
}

/** De speler kiest hoeveel beurten hij nog wil spelen (1 = de volgende beurt is het einde). null = onbeperkt. */
export function setTurnsLeft(adv: Adventure, more: number | null, now = Date.now()): Adventure {
  const from = turnCount(adv);
  if (more === null) return { ...adv, endPlan: { total: null, from }, updatedAt: now };
  const n = Math.min(MAX_TURNS_MORE, Math.max(1, Math.round(more)));
  return { ...adv, endPlan: { total: from + n, from }, updatedAt: now };
}

export const START_HP = 20;
export const START_GOLD = 10;
export const XP_PER_LEVEL = 100;
/** Goud per beurt en in totaal: ruim genoeg voor een loterijwinst of een schat, maar nog veilig te tellen en te tonen. */
export const MAX_GOLD_CHANGE = 1_000_000_000;
export const MAX_GOLD = 9_999_999_999;
const MAX_INVENTORY = 30;
const MAX_QUESTS = 30;
const MAX_TRAITS = 30;
const MAX_ATTRIBUTES = 8;
const RECENT_TURNS = 6;
const MAX_CAST = 40;
const MAX_PLACES = 30;
const MAX_FACTS = 30;
const EARLIER_PICTURES = 12;

/** Heling als deel van het maximale leven (minstens 1 en nooit meer dan het maximum). */
const HEAL_SHARE: Record<Exclude<Heal, ''>, number> = { klein: 0.25, groot: 0.6, volledig: 1 };
/** Zelfherstel per beurt zonder schade, als deel van het maximale leven. */
const REGEN_SHARE: Record<Regen, number> = { traag: 0.1, snel: 0.25 };

/** Hoeveel leven een heling oplevert bij dit maximum. */
export function healAmount(heal: Heal, maxHp: number): number {
  if (!heal) return 0;
  return heal === 'volledig' ? maxHp : Math.max(1, Math.ceil(maxHp * HEAL_SHARE[heal]));
}

/** Hoeveel leven het zelfherstel van een held per rustige beurt oplevert. */
export function regenAmount(regen: Regen | undefined, maxHp: number): number {
  return regen ? Math.max(1, Math.round(maxHp * REGEN_SHARE[regen])) : 0;
}

const healOf = (v: unknown): Heal => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s === 'klein' || s === 'groot' || s === 'volledig' ? s : '';
};
const regenOf = (v: unknown): '' | 'geen' | Regen => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s === 'geen' || s === 'traag' || s === 'snel' ? s : '';
};

/** Bedrag met duizendtalscheiding: 1000000 -> "1.000.000" (Nederlands) of "1,000,000" (Engels). */
export function formatGold(n: number, lang: Lang = DEFAULT_LANG): string {
  const v = Math.round(Number.isFinite(n) ? n : 0);
  return String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'en' ? ',' : '.').replace(/^/, v < 0 ? '-' : '');
}

export function settingOf(id: string, lang: Lang = DEFAULT_LANG): Setting {
  return settingView(id, lang);
}

/** Kort label voor lijsten: "Superhelden · Humoristisch + Rauw". */
export function worldLabel(w: World, lang: Lang = DEFAULT_LANG): string {
  const s = settingOf(w.setting, lang).label;
  const tones = w.tones.filter(Boolean).map((x) => toneLabel(x, lang)).join(' + ');
  return tones ? `${s} · ${tones}` : s;
}

/** Toon kiezen: aan/uit, maximaal 2 (de oudste valt af). */
export function toggleTone(current: string[], tone: string): string[] {
  if (current.includes(tone)) return current.filter((t) => t !== tone);
  return [...current, tone].slice(-2);
}

/** Wat ontbreekt er nog om te kunnen beginnen? null = alles goed. */
export function worldProblem(w: World, lang: Lang = DEFAULT_LANG): string | null {
  if (!w.setting) return t(lang, 'problem.setting');
  if (w.setting === 'eigen' && !w.settingText.trim()) return t(lang, 'problem.ownWorld');
  if (!w.tones.length) return t(lang, 'problem.tone');
  if (w.tones.includes(OWN_TONE) && !w.toneText.trim()) return t(lang, 'problem.ownTone');
  return null;
}

export function heroProblem(h: Hero, lang: Lang = DEFAULT_LANG): string | null {
  if (!h.name.trim()) return t(lang, 'problem.heroName');
  if (!h.className.trim()) return t(lang, 'problem.heroClass');
  return null;
}

export function newId(now = Date.now(), rand: () => number = Math.random): string {
  return `${now.toString(36)}-${Math.floor(rand() * 36 ** 5).toString(36).padStart(5, '0')}`;
}

export function rollD20(rand: () => number = Math.random): number {
  return Math.min(20, Math.max(1, Math.floor(rand() * 20) + 1));
}

export function initialState(): GameState {
  return { hp: START_HP, maxHp: START_HP, gold: START_GOLD, xp: 0, level: 1, location: '', attributes: [], inventory: [], quests: [], traits: [], peril: 'rustig' };
}

export function newAdventure(world: World, hero: Hero, now = Date.now(), id = newId(now)): Adventure {
  return {
    id,
    title: hero.name.trim() || t(langOf(world.lang), 'home.new.title'),
    createdAt: now,
    updatedAt: now,
    world: {
      setting: world.setting,
      settingText: world.setting === 'eigen' ? world.settingText.trim() : '',
      tones: [...world.tones],
      toneText: world.tones.includes(OWN_TONE) ? world.toneText.trim() : '',
      wishes: world.wishes.trim(),
      textLength: world.textLength ?? DEFAULT_TEXT_LENGTH,
      arc: world.arc ?? DEFAULT_ARC,
      difficulty: world.difficulty ?? DEFAULT_DIFFICULTY,
      ...(world.lang ? { lang: world.lang } : {}),
    },
    hero: { name: hero.name.trim(), className: hero.className.trim(), powers: hero.powers.trim(), looks: hero.looks.trim(), ...(hero.drive?.trim() ? { drive: hero.drive.trim() } : {}) },
    state: initialState(),
    summary: '',
    turns: [],
    pending: null,
    error: null,
    ended: false,
  };
}

/** Een nieuwe beurt klaarzetten (nog niet verstuurd). */
export function makePending(kind: 'start' | 'turn', action: string | null, now = Date.now(), rand: () => number = Math.random, powers: string[] = []): Pending {
  return { requestId: newId(now, rand), kind, action, roll: rollD20(rand), startedAt: now, posted: false, dispatched: false, ...(powers.length ? { powers } : {}) };
}

/** Het verzoek voor de workflow: alles wat de verteller nodig heeft, want die onthoudt zelf niets. */
/** De taal waarin dit avontuur verteld wordt (oude avonturen zonder keuze: Nederlands). */
export const storyLang = (adv: Adventure): Lang => langOf(adv.world.lang);

export function buildRequest(adv: Adventure, pending: Pending, model: string, lang: Lang = storyLang(adv), sound = false): TurnRequest {
  const w = adv.world;
  const world = {
    ...w,
    setting: settingOf(w.setting, lang).label,
    tones: w.tones.filter((x) => x !== OWN_TONE).map((x) => toneLabel(x, lang)),
  };
  const turn = pending.kind === 'start' ? 0 : turnCount(adv) + 1;
  const total = endTotal(adv);
  const difficulty = difficultyOf(adv);
  const quests = settleQuests(adv.state.quests, turn, total);
  const picked = (pending.powers ?? []).map((n) => (adv.state.traits ?? []).find((x) => same(x.name, n))).filter((x): x is Trait => !!x);
  const avoid = avoidCost(adv.costs);
  return {
    id: pending.requestId,
    rules: 2,
    difficulty,
    ...(pending.kind === 'turn' ? { fate: buildFate(adv.state, pending.roll, difficulty) } : {}),
    threads: threadsOf(quests, turn, total, difficulty),
    slots: questSlots(quests, total),
    ...(adv.aftermath && adv.aftermath.at === turnCount(adv) ? { aftermath: adv.aftermath } : {}),
    ...(avoid ? { avoidCost: avoid } : {}),
    ...(picked.length ? { powers: picked } : {}),
    ...(pending.rewrite ? { rewrite: pending.rewrite } : {}),
    ...(adv.state.powersListed ? {} : { listPowers: true }),
    ...(adv.rewound && adv.rewound.at === turnCount(adv) ? { rewound: { how: adv.rewound.how } } : {}),
    createdAt: new Date(pending.startedAt).toISOString(),
    kind: pending.kind,
    model,
    lang,
    world,
    // Oude looks met een kostuum (van vóór de nieuwe regels) eerst opschonen, anders herhaalt de verteller ze.
    hero: adv.hero.heroLook ? { ...adv.hero, heroLook: defuse(adv.hero.heroLook) } : adv.hero,
    state: adv.state,
    summary: adv.summary,
    cast: castForRequest(adv.cast ?? []),
    ...(adv.canon ? { canon: adv.canon } : {}),
    recent: adv.turns.slice(-RECENT_TURNS).map((t) => {
      const picture = drawnPrompt(t);
      return { action: t.action, narration: t.narration, ...(picture ? { picture } : {}), ...(t.powers?.length ? { powers: t.powers } : {}) };
    }),
    ...(adv.cast === undefined && pending.kind === 'turn' ? { earlierPictures: earlierPictures(adv) } : {}),
    action: pending.action,
    roll: pending.roll,
    // Beurt die nu geschreven wordt (de opening is 0) en de gekozen lengte, zodat de verteller naar een einde kan toewerken.
    pacing: { turn, total, from: adv.endPlan?.from ?? 0 },
    ...(pending.kind === 'turn' && adv.resumed && adv.resumed.at === turnCount(adv) ? { resumed: { died: adv.resumed.died, ...(adv.resumed.note ? { note: adv.resumed.note } : {}) } } : {}),
    ...(sound ? { sound: { ambience: currentAmbience(adv.turns), mood: currentMood(adv.turns) } } : {}),
  };
}

/** Kan de laatste beurt herschreven worden? Niet de opening, en niet als de held stierf (dan is er het checkpoint). */
export function canRewrite(adv: Adventure): boolean {
  const last = adv.turns[adv.turns.length - 1];
  return !!last?.action && !adv.pending && !adv.error && !adv.ended;
}

/**
 * Laatste beurt laten herschrijven. De stand van vóór die beurt staat niet op de telefoon, maar wel in het verzoek dat de app
 * toen verstuurde (`sent`). Zelfde actie, zelfde krachten en dezelfde worp: het verhaal verandert, het geluk niet.
 * Geeft null als het verzoek niet bij de laatste beurt hoort.
 */
export function rewriteLast(adv: Adventure, sent: unknown, note = '', now = Date.now(), rand: () => number = Math.random): Adventure | null {
  const r = sent as Partial<TurnRequest> | null;
  const last = adv.turns[adv.turns.length - 1];
  if (!canRewrite(adv) || !r || r.id !== last.id || r.kind !== 'turn' || !r.state?.attributes || !r.hero || typeof r.roll !== 'number') return null;
  const at = turnCount(adv); // nummer van de beurt die verdwijnt
  // Wie niet in de scène zat ging zonder binnenkant mee in het verzoek: die komt uit wat de app nu weet.
  const cast = r.cast?.map((c) => {
    const known = c.wants || c.fears || c.secret || c.memories ? undefined : adv.cast?.find((x) => same(x.name, c.name));
    if (!known) return c;
    const { wants, fears, secret, memories } = known;
    return { ...c, ...(wants ? { wants } : {}), ...(fears ? { fears } : {}), ...(secret ? { secret } : {}), ...(memories ? { memories } : {}) };
  });
  const kept = adv.checkpoints?.filter((c) => c.at < at);
  const failed = last.judgement && (last.judgement.outcome === 'mislukt' || last.judgement.plan === 'onmogelijk');
  const { aftermath: _a, checkpointOwed, ...rest } = adv;
  const text = note.trim().slice(0, 400);
  return {
    ...rest,
    hero: { ...adv.hero, ...r.hero },
    state: r.state,
    summary: r.summary ?? adv.summary,
    cast,
    canon: r.canon,
    ...(r.aftermath ? { aftermath: r.aftermath } : {}),
    turns: adv.turns.slice(0, -1),
    ...(kept ? { checkpoints: kept } : {}),
    // Verdween er een checkpoint mee, dan komt er een nieuw zodra het weer kan.
    ...(checkpointOwed || (kept && kept.length < adv.checkpoints!.length) ? { checkpointOwed: true } : {}),
    ...(adv.costs ? { costs: failed ? adv.costs.slice(0, -1) : adv.costs } : {}),
    pending: { ...makePending('turn', last.action, now, rand, last.powers), roll: r.roll, rewrite: { previous: last.narration, ...(text ? { note: text } : {}) } },
    error: null,
    updatedAt: now,
  };
}

/** Zoveel personages krijgen hun binnenkant mee (wat ze willen, vrezen, onthouden): de metgezellen en wie het laatst iets deed. */
const INNER_CAST = 6;

/** De cast voor de verteller. Iedereen houdt zijn mening over de held; de rest van de binnenkant alleen voor wie er nu toe doet. */
function castForRequest(cast: CastMember[]): CastMember[] {
  const alive = cast.map((c, i) => ({ c, i })).filter((x) => x.c.status !== 'dood');
  const near = new Set([...alive.filter((x) => x.c.companion), ...alive.filter((x) => !x.c.companion).reverse()].slice(0, INNER_CAST).map((x) => x.i));
  return cast.map((c, i) => {
    const out: CastMember = { ...c, look: defuse(c.look) };
    if (!near.has(i)) {
      delete out.wants;
      delete out.fears;
      delete out.secret;
      delete out.memories;
    }
    return out;
  });
}

/** De prompt van het beeld dat bij een beurt echt gemaakt is (of wordt). */
function drawnPrompt(t: Turn): string {
  return t.image && t.image.status !== 'failed' ? t.image.prompt : '';
}

/** Beeldprompts van vóór de laatste beurten (oudste eerst), voor oude avonturen zonder cast. */
function earlierPictures(adv: Adventure): string[] {
  const older = adv.turns.slice(0, Math.max(0, adv.turns.length - RECENT_TURNS));
  return older.map(drawnPrompt).filter(Boolean).slice(-EARLIER_PICTURES);
}

const statusOf = (v: unknown): '' | PersonStatus => {
  const x = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return x === 'levend' || x === 'dood' || x === 'vermist' ? x : '';
};
const yesNo = (v: unknown): '' | 'ja' | 'nee' => {
  const x = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return /^(ja|yes|true)$/.test(x) ? 'ja' : /^(nee|no|false)$/.test(x) ? 'nee' : '';
};

/**
 * Voegt nieuwe of veranderde bijpersonen samen met de bestaande cast. Zelfde naam (ook "de waard" =
 * "Bram de waard", zie matchName) = bijwerken; een lege tekst laat het oude staan. Wie net veranderd is komt achteraan, zodat bij
 * een volle lijst de langst ongenoemde valt; doden en metgezellen blijven zo lang mogelijk staan.
 */
export function mergeCast(cast: CastMember[], updates: CastUpdate[], heroName = ''): CastMember[] {
  const list = cast.map((c) => ({ ...c }));
  for (const u of updates) {
    const name = u.name.trim();
    if (!name || (heroName && same(name, heroName))) continue;
    const i = matchName(list.map((c) => c.name), name);
    const next: CastMember = i >= 0 ? { ...list[i] } : { name, look: '' };
    if (u.look?.trim()) next.look = u.look.trim();
    const status = statusOf(u.status);
    if (status === 'levend') delete next.status;
    else if (status) next.status = status;
    if (u.home?.trim()) next.home = u.home.trim();
    if (u.role?.trim()) next.role = u.role.trim();
    if (u.note?.trim()) next.note = u.note.trim();
    const mee = yesNo(u.companion);
    if (mee === 'ja') next.companion = true;
    else if (mee === 'nee') delete next.companion;
    if (u.wants?.trim()) next.wants = u.wants.trim();
    if (u.fears?.trim()) next.fears = u.fears.trim();
    if (u.secret?.trim()) next.secret = u.secret.trim();
    if (u.opinion?.trim()) next.opinion = u.opinion.trim();
    if (u.bond) next.bond = u.bond === 'gebroken' ? -3 : Math.min(3, Math.max(-3, (next.bond ?? 0) + (u.bond === 'beter' ? 1 : -1)));
    if (u.remember?.trim()) next.memories = [...(next.memories ?? []), u.remember.trim()].slice(-3);
    if (next.status === 'dood') delete next.companion; // een dode reist niet mee
    if (i >= 0) list.splice(i, 1);
    list.push(next);
  }
  while (list.length > MAX_CAST) {
    const drop = list.findIndex((c) => c.status !== 'dood' && !c.companion);
    list.splice(drop >= 0 ? drop : 0, 1);
  }
  return list;
}

/** Voegt de wijzigingen van de verteller toe aan het canon-blad (plekken en feiten, tijd van de dag). */
export function mergeCanon(canon: Canon | undefined, u: CanonUpdate): Canon {
  const places = (canon?.places ?? []).map((p) => ({ ...p }));
  for (const p of u.places) {
    const i = matchName(places.map((x) => x.name), p.name);
    const name = i >= 0 ? places[i].name : p.name;
    if (i >= 0) places.splice(i, 1);
    places.push({ name, detail: p.detail });
  }
  const facts = [...(canon?.facts ?? [])];
  for (const f of u.forgetFacts) {
    const i = matchIndex(facts, f);
    if (i >= 0) facts.splice(i, 1);
  }
  for (const f of u.facts) if (!facts.some((x) => squash(x) === squash(f))) facts.push(f);
  return { places: places.slice(-MAX_PLACES), facts: facts.slice(-MAX_FACTS), time: u.time || canon?.time || '' };
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const int = (v: unknown, lo: number, hi: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0;
  return Math.min(hi, Math.max(lo, n));
};
const oneOf = <X extends string>(v: unknown, list: readonly X[], or: X): X => (list.includes(v as X) ? (v as X) : or);

/** Het oordeel van de verteller over de actie. Een risico zonder uitkomst (of andersom) telt als een gewone actie. */
function parseJudgement(v: any): Judgement {
  const j = v && typeof v === 'object' ? v : {};
  return {
    risk: oneOf(j.risk, ['geen', ...RISKS] as const, 'geen'),
    plan: oneOf(j.plan, ['slim', 'gewoon', 'slecht', 'onmogelijk'] as const, 'gewoon'),
    attribute: str(j.attribute, 40),
    outcome: oneOf(j.outcome, ['geen', 'gelukt', 'prijs', 'mislukt', 'dood'] as const, 'geen'),
    cost: oneOf(j.cost, COSTS, 'geen'),
  };
}
const RESULTS = ['gelukt', 'half', 'mislukt', 'verlopen'] as const;

/** Keuzes met hun krachten. Samen ingelezen, zodat een lege keuze de krachten niet laat verschuiven. */
function parseChoices(choices: unknown, powers: unknown): { choices: string[]; choicePowers: string[][] } {
  const p = Array.isArray(powers) ? powers : [];
  const pairs = (Array.isArray(choices) ? choices : [])
    .map((c, i) => ({ c: str(c, 80), p: strList(Array.isArray(p[i]) ? p[i] : [], MAX_POWERS_PICKED, 40) }))
    .filter((x) => x.c)
    .slice(0, 3);
  return { choices: pairs.map((x) => x.c), choicePowers: pairs.map((x) => x.p) };
}
const strList = (v: unknown, max: number, len: number): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : [];

/** Maakt van het ruwe antwoord een veilig Answer, of null als er geen verhaal in staat. */
export function parseAnswer(raw: unknown): Answer | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, any>;
  const narration = typeof a.narration === 'string' ? a.narration.replace(/\r/g, '').trim().slice(0, 4000) : '';
  if (!narration) return null;
  const ch = a.changes && typeof a.changes === 'object' ? a.changes : {};
  const heart = a.heart && typeof a.heart === 'object' ? a.heart : {};
  const img = a.image && typeof a.image === 'object' ? a.image : {};
  const cn = a.canon && typeof a.canon === 'object' ? a.canon : {};
  return {
    title: str(a.title, 60),
    narration,
    ...parseChoices(a.choices, a.choicePowers),
    judgement: parseJudgement(a.judgement),
    peril: perilOf(a.peril),
    heart: { want: str(heart.want, 120), dear: str(heart.dear, 120), fear: str(heart.fear, 120) },
    powerHints: strList(a.powerHints, 4, 40),
    attributes: Array.isArray(a.attributes)
      ? a.attributes
          .map((x: any): Attribute => ({ name: str(x?.name, 30), value: int(x?.value, 0, 5) }))
          .filter((x: Attribute) => x.name)
          .slice(0, 6)
      : [],
    changes: {
      hp: int(ch.hp, -10, 10),
      heal: healOf(ch.heal),
      regen: regenOf(ch.regen),
      gold: int(ch.gold, -MAX_GOLD_CHANGE, MAX_GOLD_CHANGE),
      xp: int(ch.xp, 0, 30),
      addItems: strList(ch.addItems, 6, 40),
      removeItems: strList(ch.removeItems, 6, 40),
      addQuests: Array.isArray(ch.addQuests)
        ? ch.addQuests.map((q: any) => ({ title: str(q?.title, 60), detail: str(q?.detail, 120), main: !!q?.main, threat: str(q?.threat, 160) })).filter((q: { title: string }) => q.title).slice(0, 3)
        : [],
      questSteps: Array.isArray(ch.questSteps)
        ? ch.questSteps.map((q: any) => ({ title: str(q?.title, 60), step: oneOf(q?.step, ['vooruit', 'dreiging'] as const, 'vooruit') })).filter((q: { title: string }) => q.title).slice(0, 6)
        : [],
      endQuests: Array.isArray(ch.endQuests)
        ? ch.endQuests.map((q: any) => ({ title: str(q?.title, 60), result: oneOf(q?.result, RESULTS, 'gelukt') })).filter((q: { title: string }) => q.title).slice(0, 5)
        : [],
      completeQuests: strList(ch.completeQuests, 5, 60),
      location: str(ch.location, 60),
      addTraits: Array.isArray(ch.addTraits)
        ? ch.addTraits
            .map((t: any): Trait => ({
              name: str(t?.name, 40),
              kind: /^(zwakte|weakness)$/i.test(str(t?.kind, 20)) ? 'zwakte' : 'kracht',
              detail: str(t?.detail, 140),
            }))
            .filter((t: Trait) => t.name)
            .slice(0, 8)
        : [],
      removeTraits: strList(ch.removeTraits, 4, 40),
    },
    summary: typeof a.summary === 'string' ? a.summary.trim().slice(0, 1500) : '',
    gameOver: !!a.gameOver,
    image: {
      show: !!img.show,
      kind: img.kind === 'action' || img.kind === 'character' ? img.kind : 'scene',
      prompt: str(img.prompt, 800),
      fallback: str(img.fallback, 400),
    },
    heroLook: str(a.heroLook, 400),
    portrait: str(a.portrait, 600),
    cast: Array.isArray(a.cast)
      ? a.cast
          .map((x: any): CastUpdate => ({
            name: str(x?.name, 40),
            look: str(x?.look, 300),
            status: statusOf(x?.status),
            home: str(x?.home, 60),
            role: str(x?.role, 60),
            note: str(x?.note, 120),
            companion: yesNo(x?.companion),
            wants: str(x?.wants, 120),
            fears: str(x?.fears, 120),
            secret: str(x?.secret, 120),
            opinion: str(x?.opinion, 120),
            bond: oneOf<BondChange>(x?.bond, ['', 'beter', 'slechter', 'gebroken'], ''),
            remember: str(x?.remember, 120),
          }))
          .filter((x: CastUpdate) => x.name && (x.look || x.status || x.home || x.role || x.note || x.companion || x.wants || x.fears || x.secret || x.opinion || x.bond || x.remember))
          .slice(0, 20)
      : [],
    canon: {
      places: Array.isArray(cn.places)
        ? cn.places
            .map((p: any): Place => ({ name: str(p?.name, 50), detail: str(p?.detail, 160) }))
            .filter((p: Place) => p.name && p.detail)
            .slice(0, 12)
        : [],
      facts: strList(cn.facts, 8, 160),
      forgetFacts: strList(cn.forgetFacts, 8, 160),
      time: str(cn.time, 60),
    },
    sound: parseSound(a.sound),
  };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const squash = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const words = (s: string) => squash(s).split(' ').filter((w) => w.length > 2);

/**
 * Zoekt welk item van de lijst de verteller bedoelt. Eerst letterlijk (hoofdletters, leestekens en accenten tellen niet),
 * dan "de ene tekst zit in de andere", dan genoeg gedeelde woorden. Bij twijfel (twee even goede) geen match.
 */
export function matchIndex(names: string[], target: string): number {
  const t = squash(target);
  if (!t) return -1;
  const sq = names.map(squash);
  const exact = sq.findIndex((n) => n === t);
  if (exact >= 0) return exact;
  const inside = sq.map((n, i) => (n.length >= 4 && (n.includes(t) || t.includes(n)) ? i : -1)).filter((i) => i >= 0);
  if (inside.length === 1) return inside[0];
  if (inside.length > 1) return -1; // meerdere kandidaten: liever niets doen dan de verkeerde afvinken
  const tw = words(target);
  if (!tw.length) return -1;
  const scored = names
    .map((n, i) => {
      const nw = words(n);
      if (!nw.length) return { i, score: 0 };
      const shared = tw.filter((w) => nw.includes(w)).length;
      return { i, score: shared / Math.max(tw.length, nw.length) };
    })
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return -1;
  return scored.length === 1 || scored[0].score > scored[1].score ? scored[0].i : -1;
}

const NAME_STOP = new Set(['de', 'het', 'een', 'van', 'der', 'den', 'ter', 'te', 'op']);
const nameTokens = (s: string) => squash(s).split(' ').filter((w) => w && !NAME_STOP.has(w));

/**
 * Zoekt dezelfde persoon, plek of spullen in een lijst: letterlijk (hoofdletters, leestekens en accenten tellen niet),
 * anders als alle woorden van de ene naam in de andere zitten ("de waard" in "Bram de waard", "zwaard" in "Roestig zwaard").
 * Een stuk van een woord telt nooit ("Anna" is niet "Annabel", "Plek 1" niet "Plek 10"). Bij twijfel (meer kandidaten) geen match.
 */
export function matchName(names: string[], target: string): number {
  const t = squash(target);
  if (!t) return -1;
  const exact = names.findIndex((n) => squash(n) === t);
  if (exact >= 0) return exact;
  const tt = nameTokens(target);
  if (!tt.length) return -1;
  const hits = names
    .map((n, i) => {
      const nt = nameTokens(n);
      return nt.length && (tt.every((w) => nt.includes(w)) || nt.every((w) => tt.includes(w))) ? i : -1;
    })
    .filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

/** Quest met de hand afvinken (zelfde gevolgen als wanneer de verteller hem afrondt). */
export function finishQuestByHand(adv: Adventure, title: string, now = Date.now()): Adventure {
  if (!adv.state.quests.some((q) => !q.done && same(q.title, title))) return adv;
  const quests = adv.state.quests.map((q) => (!q.done && same(q.title, title) ? { ...q, done: true } : q));
  return { ...adv, state: { ...adv.state, quests }, updatedAt: now };
}

/** Kracht of zwakte met de hand weghalen van het heldenscherm. */
export function dropTraitByHand(adv: Adventure, name: string, now = Date.now()): Adventure {
  const traits = adv.state.traits ?? [];
  if (!traits.some((t) => same(t.name, name))) return adv;
  return { ...adv, state: { ...adv.state, traits: traits.filter((t) => !same(t.name, name)) }, updatedAt: now };
}

/** Past het antwoord toe op het avontuur. De app bewaakt de grenzen. images = mogen er beelden gemaakt worden? */
export function applyAnswer(adv: Adventure, pending: Pending, answer: Answer, now = Date.now(), images = false, lang: Lang = storyLang(adv)): Adventure {
  const s = adv.state;
  const c = answer.changes;
  const notes: string[] = [];
  const j = answer.judgement;
  const difficulty = difficultyOf(adv);
  const turnNo = pending.kind === 'start' ? 0 : turnCount(adv) + 1;
  const total = endTotal(adv);
  const died = j.outcome === 'dood';
  const failed = died || j.outcome === 'mislukt' || j.plan === 'onmogelijk';

  // Leven, goud, ervaring en level.
  const xp = s.xp + c.xp;
  const level = 1 + Math.floor(xp / XP_PER_LEVEL);
  const levelsUp = Math.max(0, level - s.level);
  const maxHp = s.maxHp + levelsUp * 2;
  // Schade en heling: een heling is een maat (klein/groot/volledig) die de app zelf uitrekent, zodat herstel niet
  // afhangt van het getal dat de verteller kiest. Een heling vervangt een positieve hp-wijziging; schade telt gewoon mee.
  const regen: Regen | undefined = c.regen === 'geen' ? undefined : c.regen === 'traag' || c.regen === 'snel' ? c.regen : s.regen;
  const damage = scaleDamage(c.heal ? Math.min(c.hp, 0) : c.hp, difficulty);
  let hp = Math.min(maxHp, Math.max(0, s.hp + damage) + levelsUp * 2 + healAmount(c.heal, maxHp));
  // Zelfherstel van de held: alleen op een beurt zonder schade of heling, niet bij de start en niet als het verhaal klaar is.
  if (regen && pending.kind === 'turn' && !c.heal && c.hp >= 0 && hp > 0 && !answer.gameOver) {
    hp = Math.min(maxHp, hp + regenAmount(regen, maxHp));
  }
  // Sterven kan alleen als de uitkomst dat zei (en de held gewaarschuwd was). Anders blijft hij op het randje staan,
  // en is dat zelf de waarschuwing.
  const edge = !died && s.hp + damage <= 0;
  if (died) hp = 0;
  else hp = Math.max(1, hp);
  if (levelsUp) notes.push(t(lang, 'note.level', { n: level }));
  const gold = Math.min(MAX_GOLD, Math.max(0, s.gold + c.gold));

  // Spullen.
  let itemsGained = 0;
  let inventory = [...s.inventory];
  for (const item of c.removeItems) {
    const i = matchName(inventory, item); // ook "zwaard" voor "Roestig zwaard": anders blijft de tas vol met kwijte spullen
    if (i >= 0) {
      notes.push(`− ${inventory[i]}`);
      inventory.splice(i, 1);
    }
  }
  for (const item of c.addItems) {
    if (inventory.length >= MAX_INVENTORY) break;
    inventory.push(item);
    itemsGained++;
    notes.push(`+ ${item}`);
  }

  // Quests: vooruitgang, dreiging en altijd een einde (gelukt, half, mislukt of verlopen).
  const settled = settleQuests(s.quests, turnNo, total);
  const openAt = settled.map((q, i) => (q.done ? -1 : i)).filter((i) => i >= 0);
  const find = (title: string) => openAt[matchIndex(openAt.map((i) => settled[i].title), title)] ?? -1;
  const ends = [...c.endQuests, ...c.completeQuests.map((title) => ({ title, result: 'gelukt' as QuestResult }))].map((e) => ({ index: find(e.title), result: e.result }));
  const moved = moveQuests(
    settled,
    { steps: c.questSteps.map((x) => ({ index: find(x.title), step: x.step })), ends, failed: failed && !LASTING.includes(j.cost) },
    turnNo,
    total,
    difficulty,
  );
  let quests = moved.quests;
  let questsDone = 0;
  for (const q of moved.ended) {
    if (q.result === 'gelukt' || q.result === 'half') questsDone++;
    notes.push(t(lang, q.result === 'half' ? 'note.questHalf' : q.result === 'mislukt' ? 'note.questFailed' : q.result === 'verlopen' ? 'note.questExpired' : 'note.questDone', { title: q.title }));
  }
  for (const q of c.addQuests) {
    if (quests.some((x) => same(x.title, q.title))) continue;
    const before = quests.length;
    quests = openQuest(quests, q, turnNo, total);
    if (quests.length > before) notes.push(t(lang, 'note.questNew', { title: q.title }));
  }
  if (quests.length > MAX_QUESTS) {
    // Oude afgeronde quests eerst laten vallen.
    const open = quests.filter((q) => !q.done);
    const done = quests.filter((q) => q.done);
    quests = [...done.slice(Math.max(0, done.length - (MAX_QUESTS - open.length))), ...open];
  }
  const big = moved.ended.find((q) => q.main) ?? moved.ended[0];
  const aftermath: Aftermath | undefined = big ? { title: big.title, result: big.result ?? 'gelukt', threat: big.threat ?? '', at: turnNo } : undefined;

  const location = c.location || s.location;
  if (c.location && !same(c.location, s.location)) notes.push(t(lang, 'note.location', { name: c.location }));

  // Verborgen eigenschappen: bij de start gemaakt; later alleen nieuwe erbij (bv. bij een nieuwe kracht), bestaande blijven.
  const attributes = s.attributes.length
    ? [...s.attributes, ...answer.attributes.filter((a, i, all) => !s.attributes.some((x) => same(x.name, a.name)) && all.findIndex((y) => same(y.name, a.name)) === i)].slice(0, MAX_ATTRIBUTES)
    : answer.attributes;

  // Krachten en zwaktes die het verhaal geeft of afneemt (zichtbaar op het heldenscherm).
  let traitsNew = 0;
  let traits = (s.traits ?? []).map((t) => ({ ...t }));
  for (const name of c.removeTraits) {
    const i = matchIndex(traits.map((t) => t.name), name);
    if (i >= 0) {
      notes.push(t(lang, traits[i].kind === 'zwakte' ? 'note.weaknessLost' : 'note.powerLost', { name: traits[i].name }));
      traits.splice(i, 1);
    }
  }
  for (const tr of c.addTraits) {
    const i = traits.findIndex((x) => same(x.name, tr.name));
    if (i >= 0) {
      traits[i] = tr; // zelfde naam: beschrijving bijwerken (kracht groeit), geen melding
      continue;
    }
    traits.push(tr);
    if (tr.kind === 'kracht') traitsNew++;
    // Beginkrachten zijn geen nieuws: die staan gewoon klaar als knop.
    if (s.powersListed) notes.push(t(lang, tr.kind === 'zwakte' ? 'note.weaknessNew' : 'note.powerNew', { name: tr.name }));
  }
  traits = traits.slice(-MAX_TRAITS);

  const ended = answer.gameOver || died;

  // Geluid: de keuze van de verteller plus wat de app uit de staat haalt (schade, genezing, dood, level, spullen).
  const sound = planSound(
    answer.sound,
    {
      kind: pending.kind,
      words: wordCount(answer.narration),
      damaged: damage < 0,
      healed: !!c.heal && hp > Math.max(0, s.hp + damage),
      died: hp <= 0,
      ended,
      levelUp: levelsUp > 0,
      newTrait: traitsNew > 0,
      questDone: questsDone > 0,
      itemGained: itemsGained > 0,
      goldGained: gold > s.gold,
    },
    adv.turns[adv.turns.length - 1],
  );

  const im = answer.image;
  const scene = im.prompt ? { kind: im.kind as PictureKind, prompt: im.prompt, fallback: im.fallback } : undefined;
  const turn: Turn = {
    id: pending.requestId,
    action: pending.action,
    narration: answer.narration,
    choices: ended ? [] : answer.choices,
    // Alleen krachten die de held echt heeft, met precies de naam van de knop.
    ...(!ended && answer.choicePowers.some((p) => p.length)
      ? { choicePowers: answer.choicePowers.map((p) => p.map((n) => traits.find((x) => x.kind === 'kracht' && same(x.name, n))?.name).filter((n): n is string => !!n)) }
      : {}),
    notes,
    at: now,
    sound,
    ...(pending.powers?.length ? { powers: pending.powers } : {}),
    ...(pending.kind === 'turn' ? { judgement: j } : {}),
    ...(scene ? { scene } : {}),
    ...(scene && images && (im.show || pending.kind === 'start') ? { image: newPicture(`${pending.requestId}-beeld`, scene, now) } : {}),
  };

  const old = adv.hero.heart;
  const heart: Heart = { want: answer.heart.want || old?.want || '', dear: answer.heart.dear || old?.dear || '', fear: answer.heart.fear || old?.fear || '' };
  const hero: Hero = {
    ...adv.hero,
    ...(answer.heroLook ? { heroLook: answer.heroLook } : {}),
    ...(heart.want || heart.dear || heart.fear ? { heart } : {}),
  };
  const portraitPrompt = pending.kind === 'start' && answer.portrait ? answer.portrait : '';
  const portrait =
    portraitPrompt && images
      ? newPicture(`${adv.id}-portret`, { kind: 'portrait', prompt: portraitPrompt, fallback: `head and shoulders portrait of ${hero.heroLook || 'a person in a casual jacket'}, calm expression, plain softly lit background` }, now)
      : adv.portrait;

  const peril = edge ? 'levensgevaar' : answer.peril || s.peril || 'rustig';
  const state: GameState = { hp, maxHp, gold, xp, level, location, attributes, inventory, quests, traits, ...(regen ? { regen } : {}), peril, powersListed: true };
  const costs: Cost[] = failed ? [...(adv.costs ?? []), j.cost].slice(-3) : (adv.costs ?? []);
  const { aftermath: _old, ...rest } = adv;
  const next: Adventure = {
    ...rest,
    hero,
    ...(portrait ? { portrait } : {}),
    title: pending.kind === 'start' && answer.title ? answer.title : adv.title,
    state,
    summary: answer.summary || adv.summary,
    turns: [...adv.turns, turn],
    cast: mergeCast(adv.cast ?? [], answer.cast, hero.name),
    canon: mergeCanon(adv.canon, answer.canon),
    pending: null,
    error: null,
    ended,
    ...(died ? { died: true } : {}),
    ...(aftermath && !ended ? { aftermath } : {}),
    costs,
    powerHints: answer.powerHints,
    updatedAt: now,
  };
  const save = checkpointDue(next, difficulty, turnNo, { start: pending.kind === 'start', questEnded: moved.ended.length > 0, rested: c.heal === 'volledig' });
  if (save) return addCheckpoint(next, difficulty, turnNo, location || next.title);
  return moved.ended.length > 0 && !ended && RULES[difficulty].checkpoints > 0 ? { ...next, checkpointOwed: true } : next;
}

/** Zichtbare tekst van de laatste beurt in de lijst ("Beurt 12"). */
export function turnCount(adv: Adventure): number {
  return adv.turns.filter((t) => t.action !== null).length;
}

/** "zojuist", "5 min geleden", "gisteren", "3 dagen geleden" (of "just now", "5 min ago", ...). */
export function ago(ts: number, now = Date.now(), lang: Lang = DEFAULT_LANG): string {
  const min = Math.round((now - ts) / 60000);
  if (min < 2) return t(lang, 'ago.now');
  if (min < 60) return t(lang, 'ago.minutes', { n: min });
  const h = Math.round(min / 60);
  if (h < 24) return t(lang, 'ago.hours', { n: h });
  const d = Math.round(h / 24);
  if (d === 1) return t(lang, 'ago.yesterday');
  if (d < 14) return t(lang, 'ago.days', { n: d });
  return t(lang, 'ago.weeks', { n: Math.round(d / 7) });
}

/** Splitst de verteltekst in alinea's. */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
}

// ---------- beelden ----------

/** Beelden zijn vierkant en maximaal 512x512, gemaakt met het goedkoopste model. */
export const IMAGE_SIZE = 512;
export const DEFAULT_IMAGE_LIMIT = 150;

const STYLES: Record<string, string> = {
  fantasy: 'painterly fantasy illustration, rich warm colors, cinematic lighting',
  superhelden: 'dynamic comic book art, bold ink lines, vivid colors, cinematic lighting',
  scifi: 'cinematic sci-fi concept art, moody lighting, detailed',
  horror: 'dark atmospheric horror illustration, muted colors, eerie lighting',
  apocalyps: 'gritty post-apocalyptic concept art, dusty light, muted colors',
  noir: 'film noir illustration, high contrast, rain, neon reflections',
  modern: 'semi-realistic digital illustration, natural light',
  eigen: 'painterly digital illustration, cinematic lighting',
};

/** Prompt + vaste stijl per setting, zodat alle beelden van een avontuur bij elkaar passen. */
/**
 * Haalt superheldenwoorden uit een beeldprompt. Het filter van Cloudflare weigert alles wat op een
 * superheld lijkt (kostuum, embleem, cape, masker, "speedster"); een held in een gewone jas komt wel door.
 * Getest: "young man in a red suit with lightning emblem" → geweigerd, "young man in a red jacket" → goed.
 */
export function defuse(prompt: string): string {
  return prompt
    .replace(/\b(?:with|and|bearing|featuring)\s+(?:a|an|the)?\s*(?:[\w-]+\s+){0,3}(?:emblems?|insignias?|logos?|symbols?|crests?)(?:\s+on\s+(?:his|her|their|the)\s+\w+)?/gi, '')
    .replace(/\b(?:[\w-]+\s+){0,2}(?:emblems?|insignias?|logos?|symbols?)\b/gi, '')
    .replace(/\b(?:full-body\s+|skin-?tight\s+|form-fitting\s+)?(?:speed(?:ster)?\s+|super-?hero\s+)?(?:suits?|costumes?|spandex|bodysuits?|uniforms?)\b/gi, 'jacket')
    .replace(/\b(?:super-?\s?heroe?s?|speedsters?|vigilantes?|super-?villains?)\b/gi, 'person')
    .replace(/\b(?:capes?|cloaks?)\b/gi, 'scarf')
    .replace(/\b(?:masked|caped|costumed|hooded crime-fighting)\s+/gi, '')
    .replace(/\b(?:masks?|cowls?|domino masks?)\b/gi, 'sunglasses')
    .replace(/\b(?:a|an)\s+person\b/gi, 'a young person')
    .replace(/\s+([,.])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const PLACE_WORLD: Record<string, string> = {
  fantasy: 'a medieval fantasy world',
  superhelden: 'a modern big city',
  scifi: 'a futuristic sci-fi world',
  horror: 'an eerie, quiet town',
  apocalyps: 'a ruined post-apocalyptic land',
  noir: 'a rainy 1940s city',
  modern: 'a modern town',
  eigen: 'a storybook world',
};

/** Laatste vangnet: een sfeerbeeld van de plek, zonder personen. Komt vrijwel altijd door het filter. */
export function placePrompt(setting: string, location: string): string {
  const where = location.trim() ? `${location.trim()}, ` : '';
  return `Atmospheric wide establishing shot of ${where}in ${PLACE_WORLD[setting] ?? PLACE_WORLD.eigen}, empty, no people, soft light`;
}

/**
 * Volgorde van pogingen als het filter weigert: de prompt zelf, dan maximaal 3 andere:
 * de opgeschoonde prompt, de opgeschoonde reserve (alleen de plek), en een sfeerbeeld van de plek.
 */
export function promptAttempts(pic: { kind?: string; prompt: string; fallback: string }, setting = 'eigen', location = ''): string[] {
  const list = [pic.prompt, defuse(pic.prompt), defuse(pic.fallback)];
  if (pic.kind !== 'portrait') list.push(placePrompt(setting, location));
  const clean = list.map((x) => x.trim()).filter(Boolean);
  return clean.filter((x, i) => clean.indexOf(x) === i);
}

export function styledPrompt(setting: string, prompt: string): string {
  const style = STYLES[setting] ?? STYLES.eigen;
  return `${prompt.trim().replace(/[.\s]+$/, '')}. ${style}, no text, no lettering, no watermark`;
}

export function newPicture(id: string, scene: { kind: PictureKind; prompt: string; fallback: string }, now = Date.now()): Picture {
  return { id, kind: scene.kind, prompt: scene.prompt, fallback: scene.fallback || scene.prompt, status: 'pending', at: now };
}

/** Alle beelden van een avontuur, oudste eerst (portret voorop). */
export function picturesOf(adv: Adventure): Picture[] {
  const list: Picture[] = [];
  if (adv.portrait) list.push(adv.portrait);
  for (const t of adv.turns) if (t.image) list.push(t.image);
  return list;
}

export function findPicture(adv: Adventure, id: string): Picture | null {
  return picturesOf(adv).find((p) => p.id === id) ?? null;
}

/** Werkt één beeld bij (portret of beeld van een beurt). */
export function updatePicture(adv: Adventure, id: string, patch: Partial<Picture>): Adventure {
  if (adv.portrait?.id === id) return { ...adv, portrait: { ...adv.portrait, ...patch } };
  return { ...adv, turns: adv.turns.map((t) => (t.image?.id === id ? { ...t, image: { ...t.image, ...patch } } : t)) };
}

/** "Toon scène": vraagt een beeld van een beurt die er nog geen had (of opnieuw na een fout). */
export function requestPicture(adv: Adventure, turnId: string, now = Date.now()): Adventure {
  return {
    ...adv,
    turns: adv.turns.map((t) => {
      if (t.id !== turnId || !t.scene) return t;
      if (t.image && t.image.status !== 'failed') return t;
      return { ...t, image: newPicture(`${t.id}-beeld`, t.scene, now) };
    }),
  };
}

/** Portret opnieuw proberen (of alsnog maken). */
export function requestPortrait(adv: Adventure, now = Date.now()): Adventure {
  if (!adv.portrait || adv.portrait.status !== 'failed') return adv;
  return { ...adv, portrait: { ...adv.portrait, status: 'pending', error: undefined, at: now } };
}

/** Dag van het gratis Cloudflare-tegoed (dat begint om 00:00 UTC opnieuw). */
export function quotaDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export type ImageCounter = { day: string; count: number; exhausted: boolean };

export function imagesUsed(c: ImageCounter | null | undefined, now = Date.now()): ImageCounter {
  const day = quotaDay(now);
  return c && c.day === day ? c : { day, count: 0, exhausted: false };
}

export function canMakeImage(c: ImageCounter | null | undefined, limit: number, now = Date.now()): boolean {
  const u = imagesUsed(c, now);
  return !u.exhausted && u.count < limit;
}
