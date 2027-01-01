import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyAnswer, buildRequest, makePending, canRewrite, newAdventure, parseAnswer, resumeStory, rewriteLast, turnCount } from './game.ts';
import {
  CHAPTER_TURNS, DIFFICULTIES, RULES, buildFate, lethalNow, moveQuests, mustEnd, openQuest, outcomeOf, powerList, questSlots, restoreCheckpoint, setDifficulty, settleQuests, threadsOf, togglePower, unfairDeath, usableCheckpoints,
} from './rules.ts';
import { COSTS, type Adventure, type Difficulty, type Quest, type World } from './types.ts';

const world: World = { setting: 'fantasy', settingText: '', tones: ['Episch'], toneText: '', wishes: '', arc: 'onbeperkt' };
const hero = { name: 'Fenna', className: 'Magiër', powers: 'wind en schaduw', looks: '', drive: ' mijn zusje ' };
const answer = (over: Record<string, any> = {}, changes: Record<string, any> = {}) =>
  parseAnswer({ title: 'T', narration: 'Je doet iets.', choices: ['a', 'b', 'c'], summary: 's', peril: '', changes: { hp: 0, ...changes }, ...over })!;
const judge = (outcome: string, risk = 'riskant', cost = 'geen') => ({ judgement: { plan: 'gewoon', risk, attribute: 'Wind', outcome, cost } });
const quest = { title: 'Red Mira', detail: 'voor de nacht', main: true, threat: 'Mira wordt verkocht.' };
function start(difficulty: Difficulty, arc: World['arc'] = 'onbeperkt'): Adventure {
  const a = newAdventure({ ...world, arc, difficulty }, hero, 1, 'adv');
  return applyAnswer(a, makePending('start', null, 1), answer({ attributes: [{ name: 'Wind', value: 4 }], heart: { want: 'Mira vinden', dear: 'Mira', fear: 'alleen zijn' } }, {
    addQuests: [quest], addTraits: [{ name: 'Windstoot', kind: 'kracht', detail: 'Blaast weg.' }, { name: 'Schaduwstap', kind: 'kracht', detail: 'Stap door schaduw.' }, { name: 'Zwak lichaam', kind: 'zwakte', detail: '' }],
  }), 2);
}
const play = (a: Adventure, over = {}, changes = {}, action = 'iets', powers: string[] = []) => applyAnswer(a, makePending('turn', action, 3, () => 0.5, powers), answer(over, changes), 4);

test('uitkomst: moeilijker en gevaarlijker is nooit beter', () => {
  const rank = { mislukt: 0, prijs: 1, gelukt: 2 };
  for (let roll = 1; roll <= 20; roll++)
    for (let v = 0; v <= 5; v++) {
      for (const d of DIFFICULTIES) {
        const x = (['veilig', 'riskant', 'wanhopig'] as const).map((r) => rank[outcomeOf(roll, v, r, d)]);
        assert.ok(x[0] >= x[1] && x[1] >= x[2]);
        assert.equal(outcomeOf(roll, v, 'kansloos', d), 'mislukt');
      }
      const y = DIFFICULTIES.map((d) => rank[outcomeOf(roll, v, 'riskant', d)]);
      assert.ok(y[0] >= y[1] && y[1] >= y[2]);
    }
});

test('sterven kan alleen na een waarschuwing', () => {
  const s = { ...start('meedogenloos').state, hp: 1 };
  for (const d of DIFFICULTIES) {
    assert.ok(!Object.values(lethalNow({ ...s, peril: 'gevaar' }, d)).some(Boolean));
    assert.ok(lethalNow({ ...s, peril: 'levensgevaar' }, d).wanhopig);
  }
  const fate = buildFate({ ...s, peril: 'levensgevaar' }, 1, 'normaal');
  assert.equal(fate.rows[0].wanhopig, 'dood');
  assert.equal(fate.rows[0].veilig, 'mislukt');
  const dead = answer(judge('dood', 'wanhopig')).judgement;
  assert.equal(unfairDeath({ ...s, peril: 'gevaar' }, 'normaal', dead), true);
  assert.equal(unfairDeath({ ...s, peril: 'levensgevaar' }, 'normaal', dead), false);
});

test('dood op normaal: één keer terug naar het checkpoint, daarna is het echt', () => {
  let a = start('normaal');
  assert.equal(a.checkpoints?.length, 1);
  a = play(a, { peril: 'levensgevaar' });
  a = play(a, { ...judge('dood', 'wanhopig'), gameOver: true }, {}, 'Ik spring in het vuur');
  assert.deepEqual([a.ended, a.died, a.state.hp], [true, true, 0]);
  assert.equal(resumeStory(a), a, 'een dode held kan niet gewoon verder');
  const back = restoreCheckpoint(a, usableCheckpoints(a)[0].id);
  assert.deepEqual([back.ended, back.died, turnCount(back), back.state.hp, back.checkpoints], [false, undefined, 0, 20, []]);
  const req = buildRequest(back, makePending('turn', 'x', 5), 'sonnet');
  assert.deepEqual(req.rewound, { how: 'Ik spring in het vuur' });
  let b = play(back, { peril: 'levensgevaar' });
  assert.equal(buildRequest(b, makePending('turn', 'x', 5), 'sonnet').rewound, undefined);
  b = play(b, { ...judge('dood', 'wanhopig'), gameOver: true });
  assert.equal(usableCheckpoints(b).length, 0);
});

test('checkpoints per moeilijkheid: vaak, na een quest, of nooit', () => {
  let easy = start('makkelijk');
  for (let i = 0; i < 5; i++) easy = play(easy);
  assert.deepEqual(easy.checkpoints?.map((c) => c.at), [0, 5]);
  let normal = start('normaal');
  for (let i = 0; i < 5; i++) normal = play(normal);
  assert.deepEqual(normal.checkpoints?.map((c) => c.at), [0]);
  normal = play(normal, {}, { endQuests: [{ title: 'Red Mira', result: 'half' }] });
  assert.deepEqual(normal.checkpoints?.map((c) => c.at), [6]);
  assert.equal(start('meedogenloos').checkpoints, undefined);
  // Bijna dood als de quest eindigt: het checkpoint komt zodra de held is opgeknapt.
  const low = play({ ...start('normaal'), state: { ...start('normaal').state, hp: 4 } }, {}, { endQuests: [{ title: 'Red Mira', result: 'mislukt' }] });
  assert.deepEqual(low.checkpoints?.map((c) => c.at), [0]);
  assert.deepEqual(play(low, {}, { heal: 'volledig' }).checkpoints?.map((c) => c.at), [2]);
  // Nooit bewaren in levensgevaar of met weinig leven.
  let bad = play(start('makkelijk'), { peril: 'levensgevaar' }, { endQuests: [{ title: 'Red Mira', result: 'gelukt' }] });
  assert.deepEqual(bad.checkpoints?.map((c) => c.at), [0]);
  assert.deepEqual(setDifficulty(easy, 'meedogenloos').checkpoints, []);
});

test('makkelijk: hetzelfde checkpoint werkt vaker, met vol leven', () => {
  let a = play(start('makkelijk'), { peril: 'levensgevaar' });
  a = play(a, { ...judge('dood', 'kansloos'), gameOver: true });
  const back = restoreCheckpoint(a, usableCheckpoints(a)[0].id);
  assert.equal(back.checkpoints?.length, 1);
  assert.equal(back.state.hp, back.state.maxHp);
});

test('geen quest blijft eeuwig open, ook niet als de verteller hem nooit afrondt', () => {
  for (const d of DIFFICULTIES) {
    let a = start(d);
    let t = 0;
    while (a.state.quests.some((q) => !q.done) && t < 60) {
      a = play(a, {}, { questSteps: [{ title: 'Red Mira', step: 'vooruit' }] });
      t++;
    }
    assert.ok(t <= CHAPTER_TURNS, `${d}: ${t}`);
    assert.equal(a.state.quests[0].result, 'verlopen');
    assert.equal(a.aftermath?.title, 'Red Mira');
    assert.equal(buildRequest(a, makePending('turn', 'x', 5), 'sonnet').aftermath?.result, 'verlopen');
    a = play(a);
    assert.equal(a.aftermath, undefined);
  }
});

test('treuzelen of falen laat de dreiging doorlopen', () => {
  let a = start('normaal');
  for (let i = 0; i < 3; i++) a = play(a);
  assert.equal(a.state.quests[0].danger, 1);
  a = play(a, judge('mislukt', 'riskant', 'verwonding'));
  assert.equal(a.state.quests[0].danger, 2);
  a = play(a, judge('mislukt', 'riskant', 'vertrouwen')); // kostte al iets blijvends
  assert.equal(a.state.quests[0].danger, 2);
  assert.equal(buildRequest(a, makePending('turn', 'x', 5), 'sonnet').avoidCost, 'vertrouwen');
});

test('hoogstens één hoofdquest en een paar zijquests', () => {
  let a = start('normaal');
  a = play(a, {}, { addQuests: [1, 2, 3].map((n) => ({ title: `Zij ${n}`, detail: '', main: n === 1, threat: '' })) });
  assert.deepEqual(a.state.quests.map((q) => [q.title, q.main]), [['Red Mira', true], ['Zij 1', false], ['Zij 2', false]]);
  assert.deepEqual(questSlots(a.state.quests, null), { main: false, side: 0 });
  assert.equal(openQuest([], { ...quest, main: false }, 0, 12).length, 1);
  assert.equal(questSlots(start('normaal', 'kort').state.quests, 12).side, 0);
});

test('oud avontuur met een stapel open quests loopt één voor één leeg', () => {
  const old: Quest[] = Array.from({ length: 7 }, (_, i) => ({ title: `Q${i}`, detail: '', done: false }));
  let q = settleQuests(old, 100, null);
  assert.equal(settleQuests(q, 101, null), q);
  const open: number[] = [];
  for (let turn = 100; turn < 120; turn++) {
    q = moveQuests(q, { steps: [], ends: [], failed: false }, turn, null, 'normaal').quests;
    open.push(q.filter((x) => !x.done).length);
  }
  assert.deepEqual(open.slice(0, 5), [7, 6, 5, 4, 3]);
  assert.equal(open.at(-1), 0);
});

test('vast einde: de hoofdquest loopt tot het einde van het verhaal en wordt niet eerder afgekapt', () => {
  const a = start('normaal', 'middel');
  const q = a.state.quests[0];
  assert.equal(q.deadline, 25);
  assert.equal(mustEnd(q, 26, 25, RULES.normaal.dangerMax), false);
  assert.equal(threadsOf([q], 24, 25, 'normaal')[0].phase, 'climax');
});

test('krachten aantikken: hooguit twee, handige voorop, en ze gaan mee in het verzoek', () => {
  let a = start('normaal');
  assert.equal(a.state.powersListed, true);
  assert.deepEqual(powerList(a).map((p) => p.name), ['Windstoot', 'Schaduwstap']);
  assert.deepEqual(powerList({ ...a, powerHints: ['schaduwstap'] }).map((p) => p.name), ['Schaduwstap', 'Windstoot']);
  assert.deepEqual(togglePower(['a', 'b'], 'c'), ['b', 'c']);
  assert.deepEqual(togglePower(['a', 'b'], 'a'), ['b']);
  const req = buildRequest(a, makePending('turn', 'weg', 3, () => 0.5, ['Windstoot', 'Bestaat niet']), 'sonnet');
  assert.deepEqual(req.powers?.map((p) => p.name), ['Windstoot']);
  a = play(a, {}, {}, 'weg', ['Schaduwstap']);
  assert.deepEqual(a.turns.at(-1)?.powers, ['Schaduwstap']);
  assert.deepEqual(powerList(a).map((p) => p.name), ['Schaduwstap', 'Windstoot']);
  assert.equal(buildRequest(newAdventure(world, hero), makePending('start', null), 'sonnet').listPowers, true);
});

test('personages krijgen een mening, een band en herinneringen', () => {
  let a = start('normaal');
  assert.deepEqual(a.hero.heart, { want: 'Mira vinden', dear: 'Mira', fear: 'alleen zijn' });
  assert.equal(a.hero.drive, 'mijn zusje');
  const c = (x: object) => ({ cast: [{ name: 'Bram', ...x }] });
  a = play(a, c({ wants: 'zijn herberg houden', opinion: 'Vindt je roekeloos.', bond: 'slechter', remember: 'Je brak zijn beste kruik.' }));
  assert.equal(a.cast?.[0].bond, -1);
  for (let i = 0; i < 4; i++) a = play(a, c({ remember: `moment ${i}` }));
  assert.deepEqual(a.cast?.[0].memories, ['moment 1', 'moment 2', 'moment 3']);
  a = play(a, c({ bond: 'gebroken' }));
  assert.equal(a.cast?.[0].bond, -3);
  assert.equal(a.cast?.[0].wants, 'zijn herberg houden');
});

test('schema: dezelfde waarden als de app kent, oordeel staat vóór de tekst', () => {
  const p = JSON.parse(readFileSync(new URL('../../rpg/schema.json', import.meta.url), 'utf8')).properties;
  assert.deepEqual(p.judgement.properties.cost.enum, [...COSTS]);
  const keys = Object.keys(p);
  assert.ok(keys.indexOf('judgement') < keys.indexOf('narration'));
  assert.deepEqual(p.changes.required, Object.keys(p.changes.properties));
  assert.deepEqual(p.cast.items.required, Object.keys(p.cast.items.properties));
});

test('laatste beurt herschrijven: stand van ervoor terug, zelfde actie, krachten en worp', () => {
  const a = play(start('normaal'), { cast: [{ name: 'Bram', wants: 'rust' }] });
  const p = makePending('turn', 'Overtuig Bram', 3, () => 0.9, ['Windstoot']);
  const sent = JSON.parse(JSON.stringify(buildRequest(a, p, 'opus')));
  const b = applyAnswer(a, p, answer({ ...judge('mislukt', 'riskant', 'kwijt'), narration: 'Bram knikt braaf.', cast: [{ name: 'Bram', bond: 'gebroken' }, { name: 'Nieuw', look: 'x' }] }, { hp: -4, endQuests: [{ title: 'Red Mira', result: 'mislukt' }] }), 4);
  assert.equal(canRewrite(b), true);
  const c = rewriteLast(b, sent, ' te braaf ')!;
  assert.deepEqual([c.state, c.summary, c.cast, c.costs, c.aftermath], [a.state, a.summary, a.cast, a.costs, undefined]);
  assert.equal(turnCount(c), 1);
  assert.deepEqual([c.pending?.action, c.pending?.roll, c.pending?.powers, c.pending?.rewrite], ['Overtuig Bram', p.roll, ['Windstoot'], { previous: 'Bram knikt braaf.', note: 'te braaf' }]);
  assert.notEqual(c.pending?.requestId, p.requestId);
  const again = buildRequest(c, c.pending!, 'opus');
  assert.deepEqual([again.fate, again.threads, again.pacing], [sent.fate, sent.threads, sent.pacing]);
  assert.equal(again.rewrite?.note, 'te braaf');
  // Een verkeerd of ontbrekend verzoek verandert niets, en de opening of een dode held kan niet.
  assert.equal(rewriteLast(b, null), null);
  assert.equal(rewriteLast(b, { ...sent, id: 'anders' }), null);
  assert.equal(canRewrite(start('normaal')), false);
  assert.equal(canRewrite({ ...b, ended: true, died: true }), false);
});

test('herschrijven: een checkpoint van die beurt vervalt en komt later terug', () => {
  const a = start('normaal');
  const p = makePending('turn', 'x', 3);
  const sent = JSON.parse(JSON.stringify(buildRequest(a, p, 'opus')));
  const b = applyAnswer(a, p, answer({}, { endQuests: [{ title: 'Red Mira', result: 'gelukt' }] }), 4);
  assert.deepEqual(b.checkpoints?.map((c) => c.at), [1]);
  const c = rewriteLast(b, sent)!;
  assert.deepEqual([c.checkpoints, c.checkpointOwed], [[], true]);
  assert.deepEqual(applyAnswer(c, c.pending!, answer(), 5).checkpoints?.map((x) => x.at), [1]);
});

test('keuzes tonen welke kracht ze gebruiken, alleen krachten die de held heeft', () => {
  const a = play(start('normaal'), { choices: ['Blaas', '', 'Praat', 'Sluip weg'], choicePowers: [['windstoot'], ['Schaduwstap'], [], ['Schaduwstap', 'Vliegen']] });
  const t = a.turns.at(-1)!;
  assert.deepEqual(t.choices, ['Blaas', 'Praat', 'Sluip weg']);
  assert.deepEqual(t.choicePowers, [['Windstoot'], [], ['Schaduwstap']]);
  assert.equal(play(a).turns.at(-1)!.choicePowers, undefined); // oude antwoorden zonder dit veld
  assert.equal(play(a, { choicePowers: 'kapot' }).turns.at(-1)!.choicePowers, undefined);
});
