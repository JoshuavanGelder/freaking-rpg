// De regels die het verhaal gewicht geven: moeilijkheid, uitkomst vooraf, de dood, checkpoints en quests met een einde.
// Pure logica (getest). De app beslist; de verteller vertelt. Niets hiervan is als getal zichtbaar voor de speler.
import type {
  Adventure, Attribute, Checkpoint, Cost, Difficulty, Fate, FateRow, GameState, Judgement, Outcome, Peril, Quest, QuestResult, Risk, Thread, Trait,
} from './types.ts';

export const DIFFICULTIES: Difficulty[] = ['makkelijk', 'normaal', 'meedogenloos'];
export const DEFAULT_DIFFICULTY: Difficulty = 'normaal';
export const difficultyOf = (adv: Pick<Adventure, 'world'>): Difficulty =>
  DIFFICULTIES.includes(adv.world.difficulty as Difficulty) ? (adv.world.difficulty as Difficulty) : DEFAULT_DIFFICULTY;

type Rules = {
  bonus: number; // telt op bij de worp
  damage: number; // schade maal dit
  dangerMax: number; // zoveel tikken en de dreiging van een quest wordt waar
  checkpoints: number; // hoeveel er bewaard blijven (0 = dood is dood)
  reuse: boolean; // mag je vaker naar hetzelfde checkpoint?
  every: number; // ook zonder afgeronde quest na zoveel beurten (0 = nooit)
  /** Tot welk deel van het leven een mislukking dodelijk is, per risico (alleen na een waarschuwing). -1 = nooit. */
  lethalAt: Record<Risk, number>;
};

export const RULES: Record<Difficulty, Rules> = {
  makkelijk: { bonus: 3, damage: 0.6, dangerMax: 6, checkpoints: 2, reuse: true, every: 5, lethalAt: { veilig: -1, riskant: -1, wanhopig: 0.25, kansloos: 0.5 } },
  normaal: { bonus: 0, damage: 1, dangerMax: 5, checkpoints: 1, reuse: false, every: 0, lethalAt: { veilig: -1, riskant: 0.15, wanhopig: 0.5, kansloos: 1 } },
  meedogenloos: { bonus: -2, damage: 1.4, dangerMax: 4, checkpoints: 0, reuse: false, every: 0, lethalAt: { veilig: -1, riskant: 0.3, wanhopig: 1, kansloos: 1 } },
};

// ---------- uitkomst vooraf ----------

/** Vanaf welk totaal (worp + eigenschap + moeilijkheid) iets lukt, en vanaf welk totaal het lukt met een prijs. */
const NEED: Record<Exclude<Risk, 'kansloos'>, [number, number]> = { veilig: [8, 4], riskant: [14, 9], wanhopig: [18, 13] };
export const RISKS: Risk[] = ['veilig', 'riskant', 'wanhopig', 'kansloos'];

export function outcomeOf(roll: number, value: number, risk: Risk, difficulty: Difficulty): Exclude<Outcome, 'dood'> {
  if (risk === 'kansloos' || roll <= 1) return 'mislukt';
  if (roll >= 20) return 'gelukt';
  const total = roll + value + RULES[difficulty].bonus;
  const [full, price] = NEED[risk];
  return total >= full ? 'gelukt' : total >= price ? 'prijs' : 'mislukt';
}

/** Kan de held deze beurt sterven als het misgaat? Alleen als de vorige beurt hem duidelijk waarschuwde. */
export function lethalNow(s: GameState, difficulty: Difficulty): Record<Risk, boolean> {
  const share = s.maxHp > 0 ? s.hp / s.maxHp : 0;
  const at = RULES[difficulty].lethalAt;
  const can = (r: Risk) => s.peril === 'levensgevaar' && share <= at[r];
  return { veilig: can('veilig'), riskant: can('riskant'), wanhopig: can('wanhopig'), kansloos: can('kansloos') };
}

/** De uitkomst per eigenschap en risico. De verteller kiest alleen wélke rij en kolom bij de actie horen. */
export function buildFate(s: GameState, roll: number, difficulty: Difficulty): Fate {
  const lethal = lethalNow(s, difficulty);
  const row = (a: Attribute): FateRow => {
    const cell = (risk: Risk): Outcome => {
      const o = outcomeOf(roll, a.value, risk, difficulty);
      return o === 'mislukt' && lethal[risk] ? 'dood' : o;
    };
    return { attribute: a.name, veilig: cell('veilig'), riskant: cell('riskant'), wanhopig: cell('wanhopig'), kansloos: cell('kansloos') };
  };
  return { rows: [...s.attributes.map(row), row({ name: '', value: 1 })], lethal };
}

/** Een dood die de regels niet toelaten (geen waarschuwing vooraf): dan telt het antwoord niet en mag de beurt opnieuw. */
export function unfairDeath(s: GameState, difficulty: Difficulty, j: Judgement): boolean {
  return j.outcome === 'dood' && (j.risk === 'geen' || !lethalNow(s, difficulty)[j.risk]);
}

export function scaleDamage(hp: number, difficulty: Difficulty): number {
  return hp < 0 ? Math.min(-1, Math.round(hp * RULES[difficulty].damage)) : hp;
}

// ---------- quests met een einde ----------

/** Een hoofdstuk in een onbeperkt of lang avontuur duurt hooguit zoveel beurten. */
export const CHAPTER_TURNS = 15;
const SIDE_TURNS = 7;
const STALL = 3; // zoveel beurten niets doen en de dreiging tikt door

export const maxSide = (total: number | null): number => (total === null || total > 30 ? 2 : total > 14 ? 1 : 0);

function lifeOf(main: boolean, turn: number, total: number | null): number {
  const left = total === null ? Infinity : Math.max(1, total - turn);
  if (!main) return Math.min(SIDE_TURNS, Math.max(1, left - 1));
  return total !== null && total <= 30 ? left : Math.min(CHAPTER_TURNS, left);
}

function begin(q: Quest, main: boolean, turn: number, total: number | null, life = lifeOf(main, turn, total)): Quest {
  const size = main ? Math.min(5, Math.max(2, Math.round(life / 3))) : 3;
  return { ...q, main, born: turn, deadline: turn + life, progress: 0, size, danger: 0, movedAt: turn };
}

/**
 * Quests van vóór de levensloop krijgen er nu een. Staan er te veel open, dan lopen de oudste zijquests één voor één af,
 * zodat een oud avontuur niet eindeloos met alles tegelijk blijft slepen.
 */
export function settleQuests(quests: Quest[], turn: number, total: number | null): Quest[] {
  if (quests.every((q) => q.done || q.born !== undefined)) return quests;
  let hasMain = quests.some((q) => !q.done && q.main);
  let extra = quests.filter((q) => !q.done).length - (hasMain ? 0 : 1) - (hasMain ? 1 : 0) - maxSide(total);
  let n = 0;
  return quests.map((q) => {
    if (q.done || q.born !== undefined) return q;
    if (!hasMain) {
      hasMain = true;
      return begin(q, true, turn, total);
    }
    return extra-- > 0 ? begin(q, false, turn, total, ++n) : begin(q, false, turn, total);
  });
}

export const questSlots = (quests: Quest[], total: number | null) => {
  const open = quests.filter((q) => !q.done);
  return { main: !open.some((q) => q.main), side: Math.max(0, maxSide(total) - open.filter((q) => !q.main).length) };
};

/** Moet deze quest in deze beurt eindigen? Bij een avontuur met een vast einde regelt dat einde de hoofdquest. */
export function mustEnd(q: Quest, turn: number, total: number | null, dangerMax: number): boolean {
  if (q.done || q.deadline === undefined) return false;
  if ((q.danger ?? 0) >= dangerMax) return true;
  if (q.main && total !== null && q.deadline >= total) return false;
  return turn >= q.deadline;
}

/** Open quests in woorden voor de verteller: hoe ver, hoeveel druk, hoeveel tijd. */
export function threadsOf(quests: Quest[], turn: number, total: number | null, difficulty: Difficulty): Thread[] {
  const max = RULES[difficulty].dangerMax;
  return quests
    .filter((q) => !q.done)
    .map((q) => {
      const left = Math.max(0, (q.deadline ?? turn) - turn);
      const now = mustEnd(q, turn, total, max);
      const danger = q.danger ?? 0;
      const share = (q.progress ?? 0) / Math.max(1, q.size ?? 3);
      return {
        title: q.title,
        detail: q.detail,
        main: !!q.main,
        threat: q.threat ?? '',
        phase: now ? 'nu' : left <= 2 || share >= 0.99 ? 'climax' : share >= 0.5 || (q.born !== undefined && turn - q.born > left) ? 'midden' : 'begin',
        pressure: danger >= max ? 'nu' : danger >= max - 1 ? 'hoog' : danger >= max / 2 ? 'oplopend' : 'laag',
        turnsLeft: left,
      } as Thread;
    });
}

export type QuestMove = {
  steps: { index: number; step: 'vooruit' | 'dreiging' }[];
  ends: { index: number; result: QuestResult }[];
  failed: boolean; // de actie mislukte zonder dat er iets anders blijvend veranderde
};

/** Eén beurt verder: vooruitgang, dreiging die doorloopt en quests die eindigen (ook als de verteller dat vergat). */
export function moveQuests(quests: Quest[], m: QuestMove, turn: number, total: number | null, difficulty: Difficulty): { quests: Quest[]; ended: Quest[] } {
  const max = RULES[difficulty].dangerMax;
  const ended: Quest[] = [];
  const next = quests.map((q0, i) => {
    if (q0.done) return q0;
    const due = mustEnd(q0, turn, total, max);
    const end = m.ends.find((e) => e.index === i);
    if (end || due) {
      const q: Quest = { ...q0, done: true, result: end?.result ?? 'verlopen' };
      ended.push(q);
      return q;
    }
    const q: Quest = { ...q0 };
    const mine = m.steps.filter((s) => s.index === i);
    const forward = mine.some((s) => s.step === 'vooruit');
    if (forward) {
      q.progress = Math.min(q.size ?? 3, (q.progress ?? 0) + 1);
      q.movedAt = turn;
    }
    let tick = mine.some((s) => s.step === 'dreiging') || (m.failed && !!q.main);
    if (!forward && turn - (q.movedAt ?? turn) >= STALL) {
      tick = true;
      q.movedAt = turn;
    }
    if (tick) q.danger = Math.min(max, (q.danger ?? 0) + 1);
    return q;
  });
  return { quests: next, ended };
}

/** Nieuwe quest erbij, als er plek is (één hoofdquest, een paar zijquests). */
export function openQuest(quests: Quest[], q: { title: string; detail: string; main: boolean; threat: string }, turn: number, total: number | null): Quest[] {
  const slots = questSlots(quests, total);
  const main = q.main ? slots.main : slots.main && slots.side === 0;
  if (!main && slots.side === 0) return quests;
  return [...quests, begin({ title: q.title, detail: q.detail, done: false, ...(q.threat ? { threat: q.threat } : {}) }, main, turn, total)];
}

// ---------- gevolgen ----------

/** Gevolgen die al iets blijvends zijn; bij de andere tikt de dreiging mee, zodat een mislukking altijd iets verandert. */
export const LASTING: Cost[] = ['kwijt', 'vertrouwen', 'gescheiden', 'kans'];

/** Was de vorige mislukking alleen een verwonding, dan moet de volgende iets anders kosten. */
export const avoidCost = (costs: Cost[] | undefined): Cost | undefined => {
  const last = costs?.[costs.length - 1];
  return last && last !== 'geen' ? last : undefined;
};

// ---------- checkpoints ----------

/** Moment om te bewaren? Nooit met weinig leven of midden in levensgevaar: dan zou je vast komen te zitten. */
export function checkpointDue(adv: Adventure, difficulty: Difficulty, at: number, ev: { start: boolean; questEnded: boolean; rested: boolean }): boolean {
  const r = RULES[difficulty];
  const s = adv.state;
  if (!r.checkpoints || adv.ended || s.hp < s.maxHp / 2 || s.peril === 'levensgevaar') return false;
  if (ev.start || ev.questEnded || adv.checkpointOwed) return true;
  const last = adv.checkpoints?.[adv.checkpoints.length - 1];
  if (!last && !adv.checkpoints) return true; // avontuur van vóór de checkpoints: meteen het eerste
  if (!r.every) return false;
  return ev.rested || at - (last?.at ?? 0) >= r.every;
}

export function addCheckpoint(adv: Adventure, difficulty: Difficulty, at: number, label: string): Adventure {
  const cp: Checkpoint = {
    id: `cp-${at}-${adv.turns.length}`,
    at,
    turns: adv.turns.length,
    label,
    state: adv.state,
    summary: adv.summary,
    hero: adv.hero,
    ...(adv.cast ? { cast: adv.cast } : {}),
    ...(adv.canon ? { canon: adv.canon } : {}),
    ...(adv.aftermath ? { aftermath: adv.aftermath } : {}),
    ...(adv.powerHints ? { powerHints: adv.powerHints } : {}),
  };
  const { checkpointOwed: _o, ...rest } = adv;
  return { ...rest, checkpoints: [...(adv.checkpoints ?? []).filter((c) => c.at !== at), cp].slice(-RULES[difficulty].checkpoints) };
}

/** Checkpoints waar de gestorven held nu heen kan, nieuwste eerst. */
export function usableCheckpoints(adv: Adventure): Checkpoint[] {
  if (!RULES[difficultyOf(adv)].checkpoints) return [];
  return [...(adv.checkpoints ?? [])].reverse();
}

/** Zet het verhaal terug. Alles wat na het checkpoint gebeurde verdwijnt; de verteller weet alleen dat het niet hetzelfde mag lopen. */
export function restoreCheckpoint(adv: Adventure, id: string, now = Date.now()): Adventure {
  const cp = adv.checkpoints?.find((c) => c.id === id);
  if (!cp || !adv.died) return adv;
  const r = RULES[difficultyOf(adv)];
  const how = adv.turns[adv.turns.length - 1]?.action ?? '';
  const { died: _d, aftermath: _a, rewound: _r, resumed: _s, powerHints: _p, costs: _c, checkpointOwed: _o, ...rest } = adv;
  return {
    ...rest,
    hero: cp.hero,
    state: r.reuse ? { ...cp.state, hp: cp.state.maxHp } : cp.state,
    summary: cp.summary,
    cast: cp.cast,
    canon: cp.canon,
    ...(cp.aftermath ? { aftermath: cp.aftermath } : {}),
    ...(cp.powerHints ? { powerHints: cp.powerHints } : {}),
    turns: adv.turns.slice(0, cp.turns),
    checkpoints: (adv.checkpoints ?? []).filter((c) => c.at < cp.at || (r.reuse && c.id === cp.id)),
    ...(adv.endPlan ? { endPlan: { ...adv.endPlan, from: Math.min(adv.endPlan.from, cp.at) } } : {}),
    rewound: { at: cp.at, how },
    pending: null,
    error: null,
    ended: false,
    updatedAt: now,
  };
}

/** Moeilijkheid tijdens het spelen wijzigen. Bij meedogenloos vervallen de checkpoints. */
export function setDifficulty(adv: Adventure, difficulty: Difficulty, now = Date.now()): Adventure {
  const keep = RULES[difficulty].checkpoints;
  const { checkpoints, ...rest } = adv;
  return { ...rest, world: { ...adv.world, difficulty }, ...(checkpoints ? { checkpoints: keep ? checkpoints.slice(-keep) : [] } : {}), updatedAt: now };
}

// ---------- krachten ----------

export const MAX_POWERS_PICKED = 2;
const norm = (s: string) => s.trim().toLowerCase();

/** Krachten om aan te tikken: wat de verteller nu handig vindt voorop, dan wat je laatst gebruikte, dan de rest. */
export function powerList(adv: Adventure): Trait[] {
  const all = (adv.state.traits ?? []).filter((t) => t.kind === 'kracht');
  const recent = adv.turns.slice(-8).reverse().flatMap((t) => t.powers ?? []);
  const order = [...(adv.powerHints ?? []), ...recent].map(norm);
  const rank = (t: Trait) => {
    const i = order.indexOf(norm(t.name));
    return i < 0 ? order.length : i;
  };
  return all.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map((x) => x.t);
}

/** Aantikken: aan of uit, hooguit twee tegelijk (de oudste valt af). */
export function togglePower(picked: string[], name: string): string[] {
  return picked.includes(name) ? picked.filter((p) => p !== name) : [...picked, name].slice(-MAX_POWERS_PICKED);
}

export const perilOf = (v: unknown): '' | Peril => (v === 'rustig' || v === 'gevaar' || v === 'levensgevaar' ? v : '');
