// Pure hulpfuncties voor de verteller-workflow (getest met node --test rpg/lib.test.mjs).

export const MODELS = ['sonnet', 'opus', 'haiku'];

/** Alleen veilige ids: letters, cijfers en streepjes. */
export function validId(id) {
  return typeof id === 'string' && /^[a-z0-9-]{4,48}$/i.test(id);
}

/** Taal van het verzoek: alles wat geen 'en' is blijft Nederlands (oude verzoeken hebben geen taal). */
export const langOf = (r) => (r?.lang === 'en' ? 'en' : 'nl');

/** Meldingen van de verteller-workflow in de taal van het verzoek. */
const MSG = {
  nl: {
    ok: 'Klaar',
    limit: 'Je Claude-limiet is op.',
    token: 'Het Claude-token werkt niet (verlopen of ongeldig). Maak een nieuw token met scripts/claude-token.sh.',
    unusable: (short) => `De verteller gaf geen bruikbaar antwoord: ${short}`,
    notFound: 'Verzoek niet gevonden in de rpg-data-branch.',
    noToken: 'Er is nog geen Claude-token: zet het secret CLAUDE_CODE_OAUTH_TOKEN in de repo (maak het met scripts/claude-token.sh).',
    badJson: 'Het verzoek is geen geldige JSON.',
    cannotStart: (why) => `Claude Code kon niet starten: ${why}`,
  },
  en: {
    ok: 'Done',
    limit: 'Your Claude limit is used up.',
    token: 'The Claude token does not work (expired or invalid). Create a new token with scripts/claude-token.sh.',
    unusable: (short) => `The narrator gave no usable answer: ${short}`,
    notFound: 'Request not found in the rpg-data branch.',
    noToken: 'There is no Claude token yet: set the secret CLAUDE_CODE_OAUTH_TOKEN in the repo (create it with scripts/claude-token.sh).',
    badJson: 'The request is not valid JSON.',
    cannotStart: (why) => `Claude Code could not start: ${why}`,
  },
};

/** Melding in de gegeven taal ('nl' of 'en'). */
export const msg = (lang, key, arg) => {
  const m = (MSG[lang] ?? MSG.nl)[key];
  return typeof m === 'function' ? m(arg) : m;
};

const clean = (v, max = 600) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Lengte van de verteltekst per beurt, zoals de speler hem kiest. */
const NARRATION = {
  kort: 'at most 70 words, one or two short paragraphs (the ceiling for big moments). Brief and punchy: what happens and what the player decides, nothing more',
  normaal: 'at most 120 words (the ceiling for big moments)',
  uitgebreid: 'at most 200 words (the ceiling for big moments), room for atmosphere and detail when the moment deserves it',
};

/** De slotscène mag langer zijn dan een gewone beurt: daar moet alles landen. */
const CLOSING = { kort: 120, normaal: 220, uitgebreid: 320 };

/**
 * Welk deel van het slot is deze beurt (alleen nieuwe regels, met een vast einde)?
 * - 'beslissing': het einde is er, maar de hoofdquest loopt nog. Eerst het beslissende moment, het slot komt de beurt erna.
 * - 'slot': de hoofdquest is beslist (of er is geen tijd meer): de slotscène.
 */
export function endingPart(r) {
  const total = Number(r.pacing?.total);
  if (r.rules !== 2 || r.kind === 'start' || !(total > 0)) return null;
  const left = total - r.pacing.turn;
  const open = (r.threads ?? []).some((q) => q.main);
  if (left <= -END_GRACE) return 'slot';
  if (left <= 0) return open ? 'beslissing' : 'slot';
  return left <= 2 && !open && r.aftermath ? 'slot' : null;
}

/** Hoeveel beurten het einde mag schuiven als het beslissende moment er echt nog middenin zit (nooit verder). */
export const END_GRACE = 2;

/** Regels over de lengte van het avontuur: waar staan we en moet het einde nu komen? Het aantal beurten is een richtlijn, geen muur. */
export function pacingLines(r) {
  const v2 = r.rules === 2;
  const total = Number(r.pacing?.total);
  const turn = Number.isInteger(r.pacing?.turn) ? r.pacing.turn : 0;
  const lines = ['## Story length'];
  if (!(total > 0) && v2) {
    lines.push('- no fixed length: the player decides when the adventure stops. It is a series of chapters: every main quest gets a real ending soon (see its turns left), then an aftermath, then something new. Never one endless thread, and do not set gameOver yourself.');
    return lines;
  }
  if (!(total > 0)) {
    lines.push('- no fixed length: the player decides when the story ends. Do not wrap the story up or end it on your own (unless the hero dies); keep opening new possibilities.');
    return lines;
  }
  lines.push(`- the player chose a story of about ${total} turns, ending with a real conclusion. The number is a guide, not a wall: the story must land well, never be cut off in the middle of something.`);
  if (r.kind === 'start') {
    lines.push(`- this is the opening. Plan the whole arc now for exactly ${total} turns (see "Story length and ending"): size the main mission and the problem of the world to what fits in ${total} turns, so the main goal is reached and concluded by turn ${total}. Do not start something bigger than that.`);
    return lines;
  }
  const left = total - turn;
  // De speler kan het einde ook tijdens het spelen kiezen ("nog 10 beurten"): dan telt de voortgang vanaf dat moment.
  const from = Number.isInteger(r.pacing?.from) && r.pacing.from > 0 ? Math.min(r.pacing.from, total - 1) : 0;
  lines.push(`- this is turn ${turn} of about ${total}.`);
  if (from > 0) lines.push(`- the player decided at turn ${from} that the story should end at turn ${total}. Shape a final arc from where the story stands now: use what is already in play (open quests, enemies, allies) rather than starting over.`);
  const last = total + END_GRACE;
  const part = endingPart(r);
  if (part === 'beslissing') {
    lines.push('- THE DECISIVE MOMENT IS NOW, THE ENDING IS THE NEXT TURN. Play out the deciding scene of the main quest in this turn and answer its question (put it in `endQuests`, with the honest result). Give this moment the whole turn: stop right after it is decided, with the first breath afterwards. No time skip, no epilogue, no "at sunrise": that is for the next turn.');
    lines.push('- gameOver stays false (unless the hero dies). The 3 choices are about how the hero wants to close this: who to go to, what to say, what to do with what is left. No new threat and no new quest.');
    return lines;
  }
  if (part === 'slot') {
    const words = CLOSING[r.world?.textLength] ?? CLOSING.normaal;
    const open = (r.threads ?? []).some((q) => q.main);
    lines.push(`- THE ENDING: this turn is the closing scene and sets gameOver to true. It may be longer than a normal turn: up to ${words} words. ${open ? 'NO EXTRA TURNS LEFT: first bring the main quest to its conclusion, then give at least half of the text to what comes after.' : 'The main quest has been decided; do not replay it.'}`);
    lines.push('- Take the time to land: follow what the player just did, let the people who mattered each have one moment with the hero, show what it cost and what has changed, touch what the hero wanted and feared, and close on one quiet image. Close the quests that are still open. No cliffhanger, no list of outcomes, no choices.');
    return lines;
  }
  if (left <= -END_GRACE) {
    lines.push(`- THE END IS DUE, NO EXTRA TURNS LEFT: this turn must be the ending. Bring whatever is still open to its conclusion right now, compressing it if needed (a time skip, "by the time ..."), close the open quests, write a satisfying final scene in the tone and set gameOver to true. No cliffhanger, no choices needed.`);
  } else if (left <= 0) {
    lines.push('- THE END IS DUE: this turn should be the ending. Resolve the main thread. If the hero is in the middle of the mission, finish it in this turn by compressing what is left (a time skip, "by the time ...") instead of cutting it off. Close the open quests, write a satisfying final scene in the tone and set gameOver to true. No new cliffhanger, no choices needed.');
    lines.push(`- Ending now is the default and never padding. Only if the decisive moment is literally unfolding right now and would be spoiled by compressing it, you may play it out in one more turn (gameOver false); the story ends at turn ${last} at the latest.`);
  } else if (left === 1) {
    lines.push('- this turn is the final confrontation or decision, so the mission the hero is on must reach its decisive moment now. The next turn is the ending.');
  } else if (left <= 3) {
    lines.push('- you are in the climax: wrap up open threads and head for the final confrontation; no new big threads.');
    lines.push(`- Check the main mission: count the scenes it still needs. If that is more than ${left - 1}, compress (skip travel, merge steps). If it is already resolved, you may end the story now with a closing scene (gameOver true) instead of padding.`);
  }
  // Elke beurt, niet pas aan het einde: het hele verhaal en elke missie worden op het aantal beurten dat er nog is afgestemd.
  if (left > 0) {
    lines.push(`- ${left} turn${left === 1 ? '' : 's'} left after this one (the ending is turn ${total}). Fit the whole story to that number, from now on and not only near the end: every mission, quest and plot thread you start or continue must be finished within the turns that are left.`);
    if (left > 1) lines.push(`- Before you open a new mission or thread, count: with ${left} turns left it may take at most about ${Math.max(1, left - 2)} turns, so it is done in time and the main goal is still reached by turn ${total}. Size its scope to that (a short job of two or three scenes, not a long campaign), skip travel and filler, and do not start anything that cannot finish in time. If the mission the hero is on needs more scenes than remain, compress it now instead of at the end.`);
  }
  return lines;
}

/** Vertrouwen van -3 tot 3, in woorden. */
const BOND = ['broken, will not help', 'hostile or deeply hurt', 'wary', 'neutral', 'friendly', 'loyal', 'would go through fire for the hero'];

const DIFFICULTY = {
  makkelijk: 'easy: fair and forgiving, but failure still changes something. The hero can die in a desperate spot; the player then goes back to a checkpoint',
  normaal: 'normal: bad plans end badly, failure costs something that stays, death is possible after a warning',
  meedogenloos: 'merciless: enemies are clever, chances do not come back, prices are high, and dead is dead. Still fair: danger is always visible first',
};
const OUTCOMES = new Set(['gelukt', 'prijs', 'mislukt', 'dood']);

/** De vooraf bepaalde uitkomst: een tabel waaruit de verteller alleen de juiste rij en kolom kiest. */
export function fateLines(r) {
  const lines = ['## Outcome of this turn (decided already; never mention it)'];
  lines.push(`- difficulty: ${DIFFICULTY[r.difficulty] ?? DIFFICULTY.normaal}`);
  if (r.kind === 'start') {
    lines.push('- this is the opening: judgement is plan gewoon, risk geen, outcome geen, cost geen.');
    return lines;
  }
  const cell = (v) => (OUTCOMES.has(v) ? v : 'mislukt');
  lines.push('- judge the plan and the risk first, then read the outcome here. Row = attribute, column = risk (the plan already counted):');
  for (const row of r.fate?.rows ?? []) {
    lines.push(`  - ${clean(row.attribute, 40) || '(nothing fits: attribute "")'}: veilig -> ${cell(row.veilig)} | riskant -> ${cell(row.riskant)} | wanhopig -> ${cell(row.wanhopig)} | kansloos -> ${cell(row.kansloos)}`);
  }
  lines.push('- risk geen -> outcome geen. plan onmogelijk -> risk geen, outcome mislukt.');
  if (!r.fate?.lethal || !Object.values(r.fate.lethal).some(Boolean)) lines.push('- the hero cannot die this turn, whatever happens.');
  if (r.avoidCost) lines.push(`- the last failure cost "${clean(r.avoidCost, 20)}": if this turn costs something, make it a different cost.`);
  lines.push(`- danger at this moment (end of the last turn): ${clean(r.state?.peril, 20) || 'rustig'}`);
  return lines;
}

const PHASE = { begin: 'beginning', midden: 'middle', climax: 'climax: the decisive scene is now or next turn' };
const PRESSURE = { laag: 'low', oplopend: 'rising: show the threat', hoog: 'high: one more setback and the threat comes true', nu: 'full: THE THREAT COMES TRUE NOW' };

/** Open quests met hun levensloop, vrije plekken en de nasleep van een quest die net eindigde. */
export function questLines(r) {
  const lines = ['## Quests (each one ends soon; the player never sees phase, pressure or turns)'];
  const threads = r.threads ?? [];
  for (const q of threads) {
    const now = q.phase === 'nu';
    lines.push(`- ${q.main ? 'MAIN' : 'side'} "${clean(q.title, 80)}" (${clean(q.detail, 140)}) | ${now ? 'END IT NOW: answer its question this turn and put it in endQuests' : `phase: ${PHASE[q.phase] ?? PHASE.begin}; at most ${q.turnsLeft} more turns`} | pressure: ${PRESSURE[q.pressure] ?? PRESSURE.laag}${clean(q.threat, 200) ? ` | if the hero fails or is too late: ${clean(q.threat, 200)}` : ''}`);
  }
  if (!threads.length) lines.push('- none open');
  const main = !!r.slots?.main;
  const side = Number(r.slots?.side) || 0;
  if (r.aftermath) {
    lines.push('- no new quest this turn (aftermath).');
    lines.push('');
    lines.push('## Aftermath');
    lines.push(`- "${clean(r.aftermath.title, 80)}" just ended: ${clean(r.aftermath.result, 20)}.${r.aftermath.result === 'mislukt' || r.aftermath.result === 'verlopen' ? ` The threat came true: ${clean(r.aftermath.threat, 200) || 'show what was lost'}. It stays that way.` : ''} Show what has changed and how the people involved react.`);
  } else if (main || side > 0) {
    lines.push(`- free slots: ${[main ? 'one main quest (open a fresh one soon, born from consequences, people or the heart of the hero)' : '', side > 0 ? `${side} side quest${side > 1 ? 's' : ''} (only if it comes up naturally)` : ''].filter(Boolean).join(', ')}.`);
  } else lines.push('- no free slots: do not add a quest.');
  return lines;
}

/** Eén personage voor de verteller: wie het is, of die leeft, waar die woont. Doden krijgen geen uiterlijk (kost tokens en hoeft niet). */
function castLine(c) {
  const dead = c.status === 'dood';
  const parts = [];
  if (dead) parts.push('DEAD, stays dead');
  else if (c.status === 'vermist') parts.push('status: missing');
  else parts.push('status: alive');
  if (clean(c.role, 80)) parts.push(`role: ${clean(c.role, 80)}`);
  if (clean(c.home, 80)) parts.push(`home: ${clean(c.home, 80)}`);
  if (clean(c.note, 160)) parts.push(`note: ${clean(c.note, 160)}`);
  if (c.companion && !dead) parts.push('travels with the hero');
  if (!dead) {
    if (clean(c.wants, 160)) parts.push(`wants: ${clean(c.wants, 160)}`);
    if (clean(c.fears, 160)) parts.push(`fears: ${clean(c.fears, 160)}`);
    if (clean(c.secret, 160)) parts.push(`secret (the hero does not know this unless the story revealed it): ${clean(c.secret, 160)}`);
    if (clean(c.opinion, 160)) parts.push(`opinion of the hero: ${clean(c.opinion, 160)}`);
    if (Number.isInteger(c.bond)) parts.push(`trust: ${BOND[Math.min(3, Math.max(-3, c.bond)) + 3]}`);
    const mem = (c.memories ?? []).map((m) => clean(m, 160)).filter(Boolean);
    if (mem.length) parts.push(`remembers: ${mem.join(' / ')}`);
  }
  const look = dead ? '' : clean(c.look, 400) || '(look not described yet: give one when they appear in a picture)';
  return `- ${clean(c.name, 60)}: ${look ? `${look} | ` : ''}${parts.join(' | ')}`;
}

/** Engels is niet Joshua's moedertaal: hij speelt graag in het Engels, maar de tekst moet meteen binnenkomen. */
const SIMPLE_ENGLISH = [
  '- **simple English**: English is not the player\'s first language. He should get every sentence at first read, without a dictionary and without reading it twice. This goes for everything he reads, also the choices. It goes before style, and it also holds when earlier turns are written in harder English:',
  '  - everyday words (about B1 level): "holds on to", not "grips"; "walks slowly", not "trudges"; "metal door", not "grille". If a special word is really needed for an object, make clear in the same sentence what it is or does.',
  '  - short, complete sentences with one idea each, in the order things happen. No loose fragments, no clever shortcuts, no idioms or wordplay, few metaphors.',
  '  - always clear who does or says something: use the name when "he", "she" or "it" could be two people or things.',
  '  - say the important thing plainly. When someone reacts, make clear what they feel or want and why; do not leave the key point only between the lines.',
  '  - do not fill up the text with explanation: fewer things per turn, told clearly. Simple is not childish: keep the tension, the humour and the feeling, and let people talk like real people.',
];

/** De taal waarin de speler dit avontuur leest. Bij een wissel midden in een verhaal blijft het oude gewoon staan. */
export function languageLines(r) {
  const en = langOf(r) === 'en';
  const name = en ? 'English' : 'Dutch';
  return [
    '## Language',
    `- story language: ${name}`,
    `- write everything the player reads in ${name}: narration, the 3 choices, title, item, quest and trait names and texts, location, summary, cast roles, homes and notes, canon places, facts and time, and the names of new attributes. Picture prompts (image, heroLook, portrait, cast looks) stay English.`,
    `- earlier text may be in the other language (summary, quests, names, canon): keep it as it is, copy names exactly as written when you refer to them (completeQuests, removeTraits, forgetFacts, cast names), but write everything new in ${name}. You may restate the summary in ${name}.`,
    ...(en && r.rules === 2 ? SIMPLE_ENGLISH : []),
  ];
}

/** Geluid: aan (met wat er nu klinkt) of uit, zodat de verteller geen tags verspilt als de speler geen geluid wil. */
export function soundLines(r) {
  const lines = ['## Sound'];
  if (!r.sound || typeof r.sound !== 'object') {
    lines.push('- sound is off: return empty strings for sound.ambience and sound.mood and an empty list for sound.sfx.');
    return lines;
  }
  const now = (v) => (clean(v, 40) || 'none');
  lines.push(`- sound is on (see "Sound" in your instructions). Now playing: ambience ${now(r.sound.ambience)}, music mood ${now(r.sound.mood)}.`);
  lines.push(r.kind === 'start'
    ? '- this is the opening: choose the ambience of the first place and the mood.'
    : '- keep ambience and mood as an empty string unless the place or the feeling changes.');
  return lines;
}

/** Maakt van het verzoek (JSON van de app) een leesbaar bericht voor Claude. */
export function renderRequest(r) {
  const w = r.world ?? {};
  const h = r.hero ?? {};
  const s = r.state ?? {};
  const lines = [];
  const v2 = r.rules === 2; // verzoeken van oudere app-versies houden de oude regels (rpg/v1)
  lines.push(`# Turn type: ${r.kind === 'start' ? 'start (new adventure)' : 'turn'}`);
  lines.push('');
  lines.push(...languageLines(r));
  lines.push('');
  lines.push('## World');
  lines.push(`- setting: ${clean(w.setting) || 'free choice'}`);
  if (clean(w.settingText)) lines.push(`- the player's own world description: ${clean(w.settingText)}`);
  lines.push(`- tone(s): ${(w.tones ?? []).map((t) => clean(t, 60)).filter(Boolean).join(' + ') || 'free choice'}`);
  if (clean(w.toneText)) lines.push(`- the player's own tone description: ${clean(w.toneText)}`);
  if (clean(w.wishes)) lines.push(`- the player's wishes: ${clean(w.wishes)}`);
  lines.push(`- narration length per turn: ${NARRATION[w.textLength] ?? NARRATION.normaal}`);
  lines.push('- that is a ceiling, not a target: small actions (eating, resting, looking around, a short exchange) get one to three short sentences (see "Size the text to the moment")');
  lines.push('');
  lines.push('## Hero');
  lines.push(`- name: ${clean(h.name, 80) || 'onbekend'}`);
  lines.push(`- class or role: ${clean(h.className, 80) || 'free choice'}`);
  if (clean(h.powers)) lines.push(`- powers and weaknesses (player's words): ${clean(h.powers)}`);
  if (clean(h.looks)) lines.push(`- appearance (player's words): ${clean(h.looks)}`);
  if (v2 && clean(h.drive)) lines.push(`- what the hero fights for (player's words): ${clean(h.drive)}`);
  if (v2 && r.kind !== 'start') {
    const heart = [['wants', h.heart?.want], ['cannot bear to lose', h.heart?.dear], ['fears', h.heart?.fear]].filter((x) => clean(x[1], 160));
    lines.push(`- heart: ${heart.length ? heart.map(([k, v]) => `${k}: ${clean(v, 160)}`).join(' | ') : 'not known yet (older adventure): fill in heart now from the story so far'}`);
  }
  if (clean(h.heroLook)) lines.push(`- heroLook for pictures (reuse it): ${clean(h.heroLook)}`);
  lines.push('');
  // De staat gaat altijd mee, ook bij de start: anders verzint de verteller zelf hoeveel geld de held heeft.
  lines.push(r.kind === 'start'
    ? '## Starting state (the truth; never show numbers to the player)'
    : '## Hidden state (the truth; never show numbers to the player)');
  lines.push(`- hit points: ${s.hp ?? '?'} of ${s.maxHp ?? '?'}`);
  lines.push(`- natural regeneration (regen): ${s.regen === 'traag' || s.regen === 'snel' ? s.regen : 'none'}`);
  lines.push(`- gold: ${s.gold ?? 0}`);
  lines.push(`- level: ${s.level ?? 1}`);
  lines.push(`- location: ${clean(s.location, 120) || 'unknown'}`);
  const attrs = (s.attributes ?? []).map((a) => `${clean(a.name, 40)} ${a.value}`).join(', ');
  lines.push(`- attributes: ${attrs || 'none yet'}`);
  lines.push(`- inventory: ${(s.inventory ?? []).map((x) => clean(x, 60)).join(', ') || 'empty'}`);
  if (r.kind !== 'start') {
    const traits = Array.isArray(s.traits) ? s.traits.filter((t) => clean(t?.name, 60)) : null;
    if (!traits) {
      lines.push('- powers and weaknesses gained in the story: not recorded yet (older adventure: add every power or weakness the story already gave the hero in addTraits now)');
    } else {
      const fmt = (t) => `${clean(t.name, 60)} (${t.kind === 'zwakte' ? 'weakness' : 'power'}${clean(t.detail, 160) ? `: ${clean(t.detail, 160)}` : ''})`;
      lines.push(`- powers and weaknesses gained in the story: ${traits.length ? traits.map(fmt).join('; ') : 'none'}`);
    }
  }
  if (v2 && r.listPowers) lines.push('- the starting powers are not listed as separate powers yet: add them in addTraits now (3-6 usable powers, plus weaknesses).');
  if (v2) {
    lines.push('');
    lines.push(...questLines(r));
  }
  const open = v2 ? [] : (s.quests ?? []).filter((q) => !q.done);
  if (!v2) lines.push(`- open quests: ${open.length ? open.map((q) => `"${clean(q.title, 80)}" (${clean(q.detail, 120)})`).join('; ') : 'none'}`);
  lines.push('');
  lines.push(...pacingLines(r));
  lines.push('');
  if (r.resumed) {
    lines.push('## The story had ended and the player chose to continue');
    lines.push(`- The last turn below was the ending${r.resumed.died ? ', and the hero fell' : ''}. The player does not want the story to stop there. Continue it now (see "Continuing after an ending").`);
    if (r.resumed.died) lines.push('- The hero is alive again in the state (hit points are what they have now). Explain in the story how they got back.');
    if (clean(r.resumed.note, 500)) lines.push(`- The player says how they want it to go on: "${clean(r.resumed.note, 500)}". This is also the player's action below. Treat it as a wish for the direction of the new chapter, not a literal command: make it happen as far as the world, the hero's state and the tone allow, and keep everything consistent with the cast, places and facts.`);
    lines.push('');
  }
  if (v2 && r.rewound) {
    lines.push('## Back at a checkpoint');
    lines.push(`- The hero died later on${clean(r.rewound.how, 200) ? ` (their last action: "${clean(r.rewound.how, 200)}")` : ''} and the player went back to this point. Those turns never happened: do not mention them, and let things run differently.`);
    lines.push('');
  }
  if (v2 && r.rewrite && clean(r.rewrite.previous)) {
    lines.push('## Rewrite this turn');
    lines.push(`- The player rejected your previous version of this turn. What was wrong according to them: ${clean(r.rewrite.note, 500) ? `"${clean(r.rewrite.note, 500)}"` : '(not said: check it for people out of character, contradictions and convenient solutions)'}`);
    lines.push(`- The rejected version (it never happened, do not reuse it): "${clean(r.rewrite.previous, 2500)}"`);
    lines.push('');
  }
  if (r.kind !== 'start') {
    const cast = (r.cast ?? []).filter((c) => clean(c?.name, 60));
    lines.push('## Cast (recurring characters: fixed look, status, home. Reuse looks word for word in pictures, keep the narration consistent)');
    if (cast.length) for (const c of cast) lines.push(castLine(c));
    else lines.push('- nobody yet');
    lines.push('');
    if (r.canon) {
      const places = (r.canon.places ?? []).filter((p) => clean(p?.name, 60));
      lines.push('## Places (fixed facts about recurring places: keep every description consistent)');
      if (places.length) for (const p of places) lines.push(`- ${clean(p.name, 60)}: ${clean(p.detail, 200)}`);
      else lines.push('- none yet');
      lines.push('');
      const facts = (r.canon.facts ?? []).map((f) => clean(f, 200)).filter(Boolean);
      lines.push('## Lasting facts (promises, debts, secrets, enemies, deals: do not forget or contradict)');
      if (facts.length) for (const f of facts) lines.push(`- ${f}`);
      else lines.push('- none yet');
      lines.push('');
      lines.push('## Time');
      lines.push(`- ${clean(r.canon.time, 80) || 'not set yet'}`);
      lines.push('');
    } else {
      lines.push('## Canon not recorded yet (older adventure: build it now)');
      lines.push('- Fill `cast` with every recurring character from the summary and recent turns (also those who died, with status "dood" and how), their homes and roles, `canon.places` with the places that matter (homes, bases), `canon.facts` with lasting promises, debts and enemies, and `canon.time`. First description wins.');
      lines.push('');
    }
    const earlier = (r.earlierPictures ?? []).map((p) => clean(p, 600)).filter(Boolean);
    if (earlier.length) {
      lines.push('## Earlier pictures (oldest first; this adventure has no cast yet, build it now)');
      for (const p of earlier) lines.push(`- ${p}`);
      lines.push('');
    }
    lines.push('## Story so far');
    lines.push(clean(r.summary, 2000) || '(nothing yet)');
    lines.push('');
    const recent = r.recent ?? [];
    if (recent.length) {
      lines.push('## Recent turns (oldest first)');
      for (const t of recent) {
        if (clean(t.action)) lines.push(`Player${v2 && t.powers?.length ? ` (with ${t.powers.map((p) => clean(p, 40)).join(' + ')})` : ''}: ${clean(t.action)}`);
        lines.push(`Narrator: ${clean(t.narration, 1500)}`);
        if (clean(t.picture)) lines.push(`Picture shown: ${clean(t.picture)}`);
        lines.push('');
      }
    }
    lines.push('## The player does now');
    lines.push(clean(r.action, 500) || '(waits and looks around)');
    if (v2 && r.powers?.length) {
      lines.push('');
      lines.push('## Powers the player selected for this action');
      for (const p of r.powers) lines.push(`- ${clean(p.name, 60)}${clean(p.detail, 160) ? `: ${clean(p.detail, 160)}` : ''}`);
    }
    lines.push('');
  }
  lines.push(...soundLines(r));
  lines.push('');
  if (v2) {
    lines.push(...fateLines(r));
    return lines.join('\n');
  }
  lines.push(`## Hidden d20 roll for this turn: ${Number.isInteger(r.roll) ? r.roll : 10}`);
  lines.push('Use it only if the action is risky. Never mention it.');
  return lines.join('\n');
}

const LIMIT_RE = /usage limit|limit reached|hit your (?:usage )?limit|you've reached your|rate[_ ]limit|out of (?:extra )?usage|weekly limit|session limit/i;
const AUTH_RE = /invalid (?:api key|bearer token|oauth token)|oauth token (?:has )?expired|authentication[_ ]error|please run \/login|not logged in|could not resolve authentication|401\b|token (?:is )?(?:invalid|expired|revoked)/i;

/** Maakt van de melding van Claude Code een leesbare resettijd, als die erin staat. */
export function parseReset(text, timeZone = 'Europe/Amsterdam', lang = 'nl') {
  if (!text) return null;
  const epoch = text.match(/\|(\d{10,13})\b/);
  if (epoch) {
    const n = Number(epoch[1]);
    const d = new Date(epoch[1].length === 13 ? n : n * 1000);
    return d.toLocaleString(lang === 'en' ? 'en-GB' : 'nl-NL', { timeZone, weekday: 'long', hour: '2-digit', minute: '2-digit' });
  }
  const resets = text.match(/resets?\s+(?:at\s+|on\s+)?([^\n·.|]{2,40})/i);
  if (resets) return resets[1].trim();
  const again = text.match(/try again (?:at|after|in)\s+([^\n.]{2,40})/i);
  if (again) return again[1].trim();
  return null;
}

/**
 * Bepaalt de uitkomst van een run.
 * out = geparste JSON-uitvoer van `claude -p --output-format json` (of null),
 * raw = ruwe stdout+stderr, code = exitcode.
 */
export function classify(out, raw, code, lang = 'nl') {
  const text = [out && typeof out.result === 'string' ? out.result : '', raw || ''].join('\n');
  const failed = code !== 0 || !out || out.is_error === true || (out.subtype && out.subtype !== 'success');
  if (!failed && out && isAnswer(out.structured_output)) {
    return { status: 'ok', message: msg(lang, 'ok'), resetAt: null, answer: out.structured_output };
  }
  if (!failed && out && typeof out.result === 'string') {
    const answer = extractJson(out.result);
    if (answer) return { status: 'ok', message: msg(lang, 'ok'), resetAt: null, answer };
  }
  if (LIMIT_RE.test(text)) {
    return { status: 'limiet', message: msg(lang, 'limit'), resetAt: parseReset(text, undefined, lang), answer: null };
  }
  if (AUTH_RE.test(text)) {
    return {
      status: 'token',
      message: msg(lang, 'token'),
      resetAt: null,
      answer: null,
    };
  }
  const short = (out && typeof out.result === 'string' && out.result) || (raw || '').trim().split('\n').slice(-3).join(' ');
  return { status: 'fout', message: msg(lang, 'unusable', String(short).slice(0, 300)), resetAt: null, answer: null };
}

function isAnswer(o) {
  return !!o && typeof o === 'object' && typeof o.narration === 'string' && o.narration.trim().length > 0;
}

/** Verbruik van één beurt uit de JSON-uitvoer van `claude -p` (tokens; de kosten zijn een schatting tegen API-prijzen). */
export function pickUsage(out) {
  if (!out || typeof out !== 'object') return null;
  const u = out.usage && typeof out.usage === 'object' ? out.usage : null;
  if (!u) return null;
  const n = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);
  const cost = Number(out.total_cost_usd);
  return {
    input: n(u.input_tokens),
    output: n(u.output_tokens),
    cacheRead: n(u.cache_read_input_tokens),
    cacheWrite: n(u.cache_creation_input_tokens),
    costUsd: Number.isFinite(cost) ? Math.round(cost * 10000) / 10000 : null,
    apiMs: n(out.duration_api_ms),
    numTurns: n(out.num_turns),
  };
}

/** Hoe hard de verteller nadenkt: medium, en high op belangrijke momenten. Oude app-versies low, haiku kent het niet. */
export function effortFor(model, r) {
  if (model === 'haiku') return null;
  if (r.kind === 'start') return 'medium';
  if (r.rules !== 2) return 'low';
  return keyMoment(r) ? 'high' : 'medium';
}

/** Beurten waarin veel tegelijk goed moet gaan: beslissende scène, levensgevaar, nasleep, slot, en verdergaan na een einde of checkpoint. */
export function keyMoment(r) {
  const p = r.pacing ?? {};
  return (
    (r.threads ?? []).some((q) => q.phase === 'climax' || q.phase === 'nu') ||
    r.state?.peril === 'levensgevaar' ||
    !!r.aftermath || !!r.resumed || !!r.rewound || !!r.rewrite ||
    (p.total > 0 && p.turn >= p.total - 1)
  );
}

/** Haalt het eerste JSON-object uit een tekst (fallback als er geen structured_output is). */
export function extractJson(text) {
  if (typeof text !== 'string') return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(body.slice(start, end + 1));
    return isAnswer(obj) ? obj : null;
  } catch {
    return null;
  }
}

/** Laatste regel van stdout die geldige JSON is (claude -p --output-format json schrijft één object). */
export function parseCliOutput(stdout) {
  const t = (stdout || '').trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    for (const l of t.split('\n').reverse()) {
      try {
        const o = JSON.parse(l);
        if (o && typeof o === 'object') return o;
      } catch {
        /* volgende */
      }
    }
    return null;
  }
}

/**
 * Welke verzoeken moet de warme verteller nog doen? Die zonder antwoord, niet ouder dan maxAgeMs,
 * oudste eerst. requests = [{ id, createdAt }], responded = Set van ids.
 */
export function pendingIds(requests, responded, now, maxAgeMs = 15 * 60 * 1000) {
  return requests
    .filter((r) => validId(r.id) && r.id !== 'standby' && !responded.has(r.id))
    .filter((r) => {
      const t = Date.parse(r.createdAt);
      return Number.isFinite(t) && now - t <= maxAgeMs;
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .map((r) => r.id);
}
