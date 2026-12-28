import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTRACT_VERSION } from '../src/index.js';
import { AnswerSchema, CONTRACT_VERSION_V2, ChainRowSchema, ChainSchema, ConclusionRowSchema, ConclusionSchema, ConclusionsRequestSchema, countIndependent, ClaimDraftSchema, ClaimSchema, DEFAULT_RULES, DriverMapSchema, EnvelopeV2Schema, PageDraftSchema, PageSchema, PutBackRequestSchema, QuestionDraftSchema, QuestionSchema, RoundSchema, PutBackResultSchema, ReadDraftResultSchema, ReadSourceRequestSchema, RulesSchema, SearchResultSchema, SourceSchema, StateChangeSchema, TakeQuestionResultSchema, UnfinishedSchema, V2_PORTS, claimsToReview, confidenceOf, driveIsBacked, isComparable, latestSame, saysTheSame, saysTheSameAgainstMore, saysTheSameWithLess, uncertaintyOf, type Backing, type Claim, type PageDraft } from '../src/v2/index.js';
import { SYNTHETIC_NOTICE, createDemo } from '../src/v2/demo.js';

const demo = createDemo();
const ok = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) => schema.safeParse(value).success;
const claim = (kind: Claim['kind']) => structuredClone(demo.moments.at(-1)!.claims.find(item => item.kind === kind && item.state === 'standing')!);
const draft: PageDraft = { kind: 'report', title: 'r', identity: { key: 'r', aliases: [] }, now: ['s1'], sentences: [{ id: 's1', text: 't', cites: [demo.claims[0]!.supports[0]!], claim: null }], sections: [], unknowns: [], answer: null };

test('v2 sits beside v1 and does not change its version', () => {
  assert.equal(CONTRACT_VERSION, '1.0.0'); assert.equal(CONTRACT_VERSION_V2, '2.0.0');
  assert.equal(ok(EnvelopeV2Schema(DriverMapSchema), { contractVersion: '2.0.0', requestId: 'r', effectiveScope: { projectId: 'p', spaceId: 's' }, observedAt: demo.now, data: demo.map, warnings: [] }), true);
});

test('all four switches that relax a check default to the strict value', () => {
  const { conflicts: _conflicts, staleBasis: _staleBasis, doubtful: _doubtful, reviewerModel: _reviewerModel, ...unset } = DEFAULT_RULES;
  const rules = RulesSchema.parse(unset);
  assert.deepEqual([rules.conflicts, rules.staleBasis, rules.doubtful, rules.reviewerModel], ['escalate', 'hide', 'escalate', 'must_differ']);
});

test('the demo is synthetic, valid, and every passage and claim it points at is in it', () => {
  assert.match(demo.notice, /synthetic/);
  for (const source of demo.sources) { SourceSchema.parse(source); assert.deepEqual(source.record.limitations, [SYNTHETIC_NOTICE]); }
  for (const item of [...demo.claims, ...demo.moments.flatMap(moment => moment.claims)]) ClaimSchema.parse(item);
  for (const page of demo.pages) PageSchema.parse(page);
  for (const question of demo.questions) QuestionSchema.parse(question);
  for (const round of demo.rounds) RoundSchema.parse(round); UnfinishedSchema.parse(demo.unfinished);
  for (const change of demo.changes) StateChangeSchema.parse(change);
  for (const map of [demo.map, ...demo.moments.map(moment => moment.map)]) DriverMapSchema.parse(map);
  RulesSchema.parse(demo.rules);
  const passages = new Set(demo.sources.flatMap(source => source.passages.map(item => `${source.record.ref.versionId}#${item.id}`)));
  const cites = demo.claims.flatMap(item => [...item.supports, ...item.opposes, ...(item.view ? [item.view.saidIn] : [])]).concat(demo.pages.flatMap(page => page.sentences.flatMap(sentence => sentence.cites)));
  for (const cite of cites) assert.ok(passages.has(`${cite.sourceRef.versionId}#${cite.passage}`), cite.passage);
  const claims = new Set(demo.claims.map(item => `${item.id}/${item.version}`));
  for (const ref of [...demo.claims.flatMap(item => item.because), ...demo.pages.flatMap(page => page.sentences.flatMap(item => item.claim ? [item.claim] : [])), ...demo.pages.flatMap(page => page.answer ? [page.answer] : []), ...demo.changes.map(change => change.claim), ...demo.rounds.flatMap(round => round.changes.flatMap(change => change.claim ? [change.claim] : [])), ...demo.moments.flatMap(moment => moment.map.edges.map(edge => edge.claim))])
    assert.ok(claims.has(`${ref.id}/${ref.version}`));
});

test('the demo keeps its own rules: nothing is learned before it is published, and every line would pass the gate', () => {
  const publishedAt = new Map(demo.sources.map(source => [source.record.ref.versionId, source.features.publishedAt!]));
  for (const item of demo.claims) {
    for (const cite of [...item.supports, ...item.opposes, ...(item.view ? [item.view.saidIn] : [])]) assert.ok(publishedAt.get(cite.sourceRef.versionId)! <= item.times.learned.slice(0, 10), item.text);
    assert.equal(driveIsBacked(item, countIndependent(item.supports, demo.sources).traced), true, item.text);
  }
  for (const state of ['standing', 'contested', 'needs_review', 'replaced'] as const) {
    const settled = demo.claims.filter(item => item.state === state).map(item => item.version).sort();
    const latest = new Map(demo.changes.map(change => [change.claim.version, change.to]));
    assert.ok(settled.length > 0, state); assert.deepEqual([...latest].filter(([, to]) => to === state).map(([version]) => version).sort(), settled, 'the last change of a claim is the state it is in');
  }
});

test('the demo counts independent sources and confidence the way its own rules say', () => {
  const byVersion = new Map(demo.sources.map(source => [source.record.ref.versionId, source]));
  const claims = new Map(demo.claims.map(item => [item.version, item]));
  const behind = (item: Claim): Claim['supports'] => item.supports.concat(item.because.flatMap(ref => behind(claims.get(ref.version)!)));
  const isReasoned = (item: Claim) => item.kind === 'explanation' || item.kind === 'forecast';
  for (const item of demo.claims.filter(entry => entry.kind !== 'view')) {
    const traced = new Set<string>(), firstHand = new Set<string>(); let untraced = 0;
    for (const cite of isReasoned(item) ? behind(item) : item.supports) {
      const source = byVersion.get(cite.sourceRef.versionId)!, heardFrom = source.passages.find(passage => passage.id === cite.passage)!.heardFrom;
      if (!heardFrom) { untraced = 1; continue; }
      const speaker = JSON.stringify(heardFrom);
      traced.add(speaker);
      if ((source.features.kind === 'original_document' || source.features.kind === 'data') && speaker === JSON.stringify({ name: source.features.publisher })) firstHand.add(speaker);
    }
    assert.equal(item.independent, traced.size + untraced, item.text);
    const leansOn = item.kind === 'explanation' ? item.because.map(ref => claims.get(ref.version)!.confidence) : [];
    if (item.confidence !== null) assert.equal(item.confidence, confidenceOf({ leansOn, traced: traced.size, firstHand: firstHand.size, opposition: item.opposes.length ? 'noted' : 'none', rivalsAgree: false, expired: false, searchedAgainst: item.searchedAgainst !== null }, demo.rules.confidence), item.text);
  }
});

test('confidence follows the table, one step at a time', () => {
  const best: Backing = { traced: 2, firstHand: 1, opposition: 'none', rivalsAgree: false, expired: false, searchedAgainst: true, leansOn: [] };
  const of = (change: Partial<Backing>) => confidenceOf({ ...best, ...change }, DEFAULT_RULES.confidence);
  assert.equal(of({}), 'high');
  assert.equal(of({ searchedAgainst: false }), 'medium', 'nothing is high before someone looked for the opposite');
  assert.equal(of({ expired: true }), 'medium'); assert.equal(of({ firstHand: 0 }), 'medium');
  assert.equal(of({ traced: 1 }), 'medium', 'one first-hand source is enough for medium');
  assert.equal(of({ traced: 1, firstHand: 0 }), 'low');
  assert.equal(of({ opposition: 'noted' }), 'high', 'opposition that does not say how it counted moves nothing');
  assert.equal(of({ opposition: 'weighty' }), 'medium', 'one step, not straight to low');
  assert.equal(of({ opposition: 'weighty', searchedAgainst: false }), 'low');
  assert.equal(of({ traced: 0, firstHand: 0, opposition: 'weighty' }), 'low');
  assert.equal(of({ traced: 1, firstHand: 0, rivalsAgree: true }), 'medium');
  assert.equal(of({ searchedAgainst: false, rivalsAgree: true }), 'medium', 'rivals agreeing lifts low only');
  assert.equal(of({ leansOn: ['high', 'medium'] }), 'medium', 'an explanation is no surer than the weakest claim under it');
  assert.equal(of({ leansOn: ['high', 'low'] }), 'low'); assert.equal(of({ leansOn: ['high', null] }), 'low', 'a forecast or a view under it counts as low');
  assert.equal(of({ traced: 1, firstHand: 0, rivalsAgree: true, leansOn: ['low'] }), 'low', 'rivals agreeing does not lift it past that');
  assert.equal(of({ traced: 0, firstHand: 0, leansOn: ['high'] }), 'low', 'and strong claims under it do not lift it');
  assert.deepEqual([uncertaintyOf('high'), uncertaintyOf('medium'), uncertaintyOf('low'), uncertaintyOf(null)], [1, 2, 3, 3]);
});

test('a claim needs a passage behind it; a view needs the source where it was said', () => {
  assert.equal(ok(ClaimSchema, { ...claim('drives'), supports: [], drives: { ...claim('drives').drives!, statedIn: null } }), false);
  assert.equal(ok(ClaimSchema, claim('view')), true);
  assert.equal(ok(ClaimSchema, { ...claim('view'), view: { saidBy: 'x' } }), false);
  assert.equal(ok(ClaimSchema, { ...claim('drives'), extra: 1 }), false);
});

test('an explanation may stand on other claims alone, but on something', () => {
  const base = claim('explanation');
  assert.deepEqual([base.supports.length, ok(ClaimSchema, base)], [0, true]);
  assert.equal(ok(ClaimSchema, { ...base, because: [] }), false);
  assert.equal(ok(ClaimSchema, { ...claim('number'), supports: [], because: base.because }), false, 'a number cannot');
});

test('the gate needs a passage that says so or two sources for a direction; a published claim that lost one still reads', () => {
  const base = claim('drives'), unstated = { ...base.drives!, statedIn: null }, plain = (direction: 'pushes' | 'holds_back' | 'moves_together' | 'comes_before') => ({ drives: { ...unstated, direction } });
  for (const direction of ['pushes', 'holds_back'] as const) assert.deepEqual([driveIsBacked(plain(direction), 1), driveIsBacked(plain(direction), 2)], [false, true]);
  for (const direction of ['moves_together', 'comes_before'] as const) assert.equal(driveIsBacked(plain(direction), 1), true);
  assert.equal(driveIsBacked(base, 1), true);
  assert.equal(ok(ClaimSchema, { ...base, drives: unstated, independent: 0, confidence: 'low', state: 'needs_review' }), true);
  const [from] = base.supports, at = (...passages: string[]) => passages.map(passage => ({ ...from!, passage })), other = demo.claims.find(item => item.supports[0]!.sourceRef.objectId !== from!.sourceRef.objectId)!.supports[0]!, elsewhere = { ...other, passage: 'p2' };
  const stated = (statedIn: Claim['supports']) => ok(ClaimSchema, { ...base, supports: [...at('p1', 'p2', 'p3'), elsewhere], drives: { ...base.drives!, statedIn } });
  assert.deepEqual([stated(at('p2')), stated(at('p2', 'p3'))], [true, true], 'one passage, or two that follow each other');
  assert.deepEqual([stated(at('p9')), stated(at('p1', 'p3')), stated(at('p2', 'p2')), stated([...at('p1'), elsewhere]), stated(at('p1', 'p2', 'p3')), stated([])], [false, false, false, false, false, false]);
  assert.equal(ok(ClaimSchema, { ...base, drives: { ...base.drives!, to: base.drives!.from } }), false);
});

test('a replaced claim names what replaced it; one that is settled may have a successor and keep its state; one in force has none', () => {
  const base = claim('drives'), other = { id: base.id, version: demo.question.id };
  for (const replacedWhy of ['was_wrong', 'has_changed', 'more_support', 'more_opposition', 'less_support']) assert.equal(ok(ClaimSchema, { ...base, state: 'replaced', replacedBy: other, replacedWhy }), true, replacedWhy);
  assert.equal(ok(ClaimSchema, { ...base, state: 'replaced', replacedBy: other }), false);
  assert.equal(ok(ClaimSchema, { ...base, state: 'replaced' }), false);
  assert.equal(ok(ClaimSchema, { ...base, replacedWhy: 'was_wrong' }), false);
  const next = { replacedBy: other, replacedWhy: 'has_changed' }, forecast = claim('forecast');
  for (const state of ['standing', 'contested', 'needs_review']) assert.deepEqual([ok(ClaimSchema, { ...base, state }), ok(ClaimSchema, { ...base, ...next, state })], [true, false], state);
  assert.equal(ok(ClaimSchema, { ...base, ...next, state: 'withdrawn' }), true);
  assert.equal(ok(ClaimSchema, { ...forecast, ...next, state: 'came_false', judgedBy: forecast.reviewedBy }), true);
  assert.equal(ok(V2_PORTS.claims.result, { claims: [base, { ...forecast, ...next, state: 'came_false', judgedBy: forecast.reviewedBy }], nextCursor: null }), true, 'and the whole list still opens');
});

test('the list of claims says for which question each was taken in, for none, or nothing of it, and these are three things', () => {
  const claims = demo.claims.slice(0, 3), refs = claims.map(({ id, version }) => ({ id, version })), foundFor = refs.map((claim, i) => ({ claim, questionId: i ? demo.question.id : null }));
  const read = (more: object) => V2_PORTS.claims.result.safeParse({ claims, nextCursor: null, ...more });
  assert.deepEqual(read({ foundFor }).data!.foundFor, foundFor); assert.equal('foundFor' in read({}).data!, false, 'a service from before there was this cell');
  for (const wrong of [null, foundFor.slice(1), [...foundFor, foundFor[0]!], [...foundFor].reverse(), foundFor.map(({ claim }) => ({ claim })), foundFor.map(({ claim, questionId }) => ({ claim: { ...claim, version: demo.question.id }, questionId }))]) assert.equal(read({ foundFor: wrong }).success, false, JSON.stringify(wrong));
  assert.deepEqual(read({ claims: [], foundFor: [] }).data!.foundFor, []);
  const { data } = V2_PORTS.claims.result.safeParse({ claims: demo.claims, foundFor: demo.foundFor, nextCursor: null }); assert.ok(data!.foundFor!.every(({ questionId }) => demo.questions.some(({ id }) => id === questionId)));
  for (const { claim, questionId } of demo.rounds.flatMap(round => round.changes)) if (claim) assert.equal(demo.foundFor.find(line => line.claim.version === claim.version && line.claim.id === claim.id)!.questionId, questionId);
});

test('more support means the same words: nothing a reader would act on may differ', () => {
  const pairs = demo.claims.filter(item => item.replaces).map(item => [demo.claims.find(old => old.version === item.replaces!.claim.version)!, item] as const);
  assert.deepEqual(new Set(pairs.map(([, after]) => after.replaces!.why)), new Set(['was_wrong', 'has_changed', 'more_support']));
  for (const [before, after] of pairs) assert.deepEqual([before.replacedBy, before.replacedWhy, saysTheSame(before, after)], [{ id: after.id, version: after.version }, after.replaces!.why, after.replaces!.why === 'more_support'], after.text);
  const [before, after] = pairs.find(([, item]) => item.replaces!.why === 'more_support')!;
  assert.ok(after.supports.length > before.supports.length);
  for (const change of [{ text: 'x' }, { scope: 'x' }, { times: { ...after.times, due: '2027-01-01' } }, ...[{ weight: 1 as const }, { direction: 'pushes' as const }, { to: before.drives!.from }].map(drives => ({ drives: { ...after.drives!, ...drives } }))])
    assert.equal(saysTheSame(before, { ...after, ...change }), false, JSON.stringify(change));
  const number = claim('number'), forecast = claim('forecast'), view = claim('view');
  for (const change of [{ value: 11 }, { period: { from: '2026-07-01', to: '2026-09-29' } }]) assert.equal(saysTheSame(number, { ...number, number: { ...number.number!, ...change } }), false);
  assert.equal(saysTheSame(forecast, { ...forecast, forecast: { ...forecast.forecast!, countsAsTrue: 'x' } }), false);
  for (const change of [{ saidBy: 'x' }, { saidIn: before.supports[0]! }]) assert.equal(saysTheSame(view, { ...view, view: { ...view.view!, ...change } }), false);
  assert.equal(saysTheSame(before, { ...after, drives: { ...after.drives!, statedIn: null } }), false);
  assert.deepEqual([[], forecast.angles.map(angle => ({ ...angle, objectId: demo.question.id })), forecast.angles.map(angle => ({ ...angle, versionId: demo.question.id }))].map(angles => saysTheSame(forecast, { ...forecast, angles })), [false, false, true], 'a page may have a newer version');
  const page = (objectId: string) => ({ drives: { ...after.drives!, from: { ...after.drives!.from, pageRef: { ...after.drives!.from.pageRef!, objectId } } } });
  assert.equal(saysTheSame(before, { ...after, ...page(demo.question.id) }), false, 'the same name on another page is another thing');
  assert.equal(saysTheSame(forecast, { ...forecast, forecast: { ...forecast.forecast!, ourOdds: null } }), false);
});

test('a forecast that someone else, or another model, proposes again is a new one, so nobody judges their own', () => {
  const first = claim('forecast'), by = first.proposedBy, other = first.reviewedBy!;
  const same = (item: Claim, proposedBy: Claim['proposedBy']) => saysTheSame(item, { ...item, proposedBy });
  assert.notEqual(by.principalId, other.principalId);
  assert.deepEqual([same(first, { ...by }), same(first, { ...by, principalId: other.principalId }), same(first, { ...by, model: other.model }), same(first, { ...by, kind: 'human' })], [true, false, false, false]);
  for (const kind of ['drives', 'number', 'view', 'explanation'] as const) assert.equal(same(claim(kind), other), true, `${kind}: nobody is ever scored on it`);
});

test('more support means more: no support is lost, and neither the opposition nor what it leans on moves', () => {
  const before = { ...claim('explanation'), supports: demo.claims[0]!.supports.slice(0, 2), opposes: demo.claims[0]!.supports.slice(0, 1) }, [one, two] = before.supports, other = demo.claims.at(-1)!.supports[0]!;
  assert.equal(before.supports.length, 2); assert.ok(before.because.length > 1);
  const same = (change: Partial<Claim>) => saysTheSame(before, { ...before, ...change });
  assert.deepEqual([same({}), same({ supports: [other, two!, one!] }), same({ because: [...before.because].reverse() })], [true, true, true], 'one more, in any order');
  assert.deepEqual([same({ supports: [one!] }), same({ supports: [one!, other] }), same({ supports: [one!, { ...two!, passage: 'p999' }] })], [false, false, false], 'one fewer, or another one instead');
  assert.deepEqual([same({ opposes: [] }), same({ opposes: [other] }), same({ opposes: [...before.opposes, other] })], [false, false, false], 'opposition that went, changed or grew');
  const against = (change: Partial<Claim>, from = before) => saysTheSameAgainstMore(from, { ...from, ...change }), more = { opposes: [...before.opposes, other] };
  assert.deepEqual([against(more), against({ ...more, supports: [...before.supports, other] }), against({ opposes: [other] }, { ...before, opposes: [] })], [true, true, true], 'the same words with more against them');
  assert.deepEqual([against({}), against({ opposes: [] }), against({ opposes: [other] }), against({ ...more, supports: [one!] }), against({ ...more, text: 'x' }), against({ ...more, because: before.because.slice(1) })], [false, false, false, false, false, false], 'and nothing else moved');
  const less = (change: Partial<Claim>, from = before) => saysTheSameWithLess(from, { ...from, ...change }), fewer = { supports: [one!] };
  assert.deepEqual([less(fewer), less({ supports: [two!] })], [true, true], 'the same words with less behind them');
  assert.deepEqual([less({}), less({ supports: [other] }), less({ supports: [one!, other] }), less({ supports: [...before.supports, other] })], [false, false, false, false], 'something went and nothing is new');
  assert.equal(less({ supports: [] }), true, 'an explanation may be left with the claims it leans on');
  assert.deepEqual([[], [one!]].map(supports => ok(ClaimSchema, { ...claim('drives'), drives: { ...claim('drives').drives!, statedIn: null }, supports })), [false, true], 'nothing else may');
  assert.deepEqual([less({ ...fewer, opposes: [] }), less({ ...fewer, ...more }), less({ ...fewer, text: 'x' }), less({ ...fewer, because: before.because.slice(1) })], [false, false, false, false], 'and nothing else moved');
  assert.deepEqual([same(fewer), against(fewer)], [false, false]);
  assert.deepEqual([same({ because: before.because.slice(1) }), same({ because: [...before.because, demo.claims[0]!] }), same({ because: [{ ...before.because[0]!, id: demo.question.id }, ...before.because.slice(1)] })], [false, false, false], 'other claims underneath');
  const newer = { because: [{ ...before.because[0]!, version: demo.question.id }, ...before.because.slice(1)] };
  assert.deepEqual([same(newer), against({ ...more, ...newer }), less({ ...fewer, ...newer })], [true, true, true], 'the same claims, one of them in another version');
});

test('what leans on a claim is judged by its latest version, however often it only gained support', () => {
  const plain = claim('drives'), reasoned = claim('explanation');
  const make = (base: Claim, name: string, version: number, change: Partial<Claim> = {}): Claim => ({ ...base, id: name, version: String(version), replaces: null, ...change });
  const ref = (name: string, version = 1) => ({ id: name, version: String(version) });
  const gives = (name: string, version: number, why: NonNullable<Claim['replacedWhy']>): Partial<Claim> => ({ state: 'replaced', replacedBy: ref(name, version), replacedWhy: why });
  const names = (claims: Claim[]) => claimsToReview(claims).map(item => `${item.id}/${item.version}`);
  const answer = make(reasoned, 'answer', 1, { because: [ref('roof')] }), above = make(reasoned, 'above', 1, { because: [ref('answer')] }), aside = make(reasoned, 'aside', 1, { because: [ref('water')] }), water = make(plain, 'water', 1);
  const first = make(plain, 'roof', 1, gives('roof', 2, 'more_support')), rest = [answer, above, aside, water];

  const grown = [first, make(plain, 'roof', 2), ...rest];
  assert.deepEqual([names(grown), latestSame(ref('roof'), grown)!.version], [[], '2'], 'more support alone asks nobody to look again');
  const wrong = [first, make(plain, 'roof', 2, gives('roof', 3, 'was_wrong')), make(plain, 'roof', 3), ...rest];
  assert.equal(latestSame(ref('roof'), wrong)!.version, '2', 'version 3 says something else');
  assert.deepEqual(names(wrong), ['answer/1', 'above/1'], 'version 3 overturns version 2, so what leans on version 1 is looked at, and so is what leans on that');
  assert.deepEqual(names([...wrong].reverse()), ['above/1', 'answer/1'], 'in any order');
  for (const state of ['contested', 'needs_review'] as const) assert.deepEqual(names(wrong.map(item => item === answer ? { ...answer, state } : item)), ['answer/1', 'above/1'], state);
  const longer = [first, make(plain, 'roof', 2, gives('roof', 3, 'more_support')), make(plain, 'roof', 3, gives('roof', 4, 'more_support'))];
  assert.deepEqual(names([...longer, make(plain, 'roof', 4), ...rest]), []);
  assert.deepEqual(names([...longer, make(plain, 'roof', 4, gives('roof', 5, 'has_changed')), make(plain, 'roof', 5), ...rest]), ['answer/1', 'above/1'], 'any number of versions in between');

  for (const [state, hit] of [['withdrawn', true], ['came_false', true], ['came_true', false], ['contested', false], ['needs_review', false]] as const)
    assert.deepEqual(names([first, make(plain, 'roof', 2, { state }), ...rest]), hit ? ['answer/1', 'above/1'] : [], state);
  assert.deepEqual(names([first, make(plain, 'roof', 2, { ...gives('roof', 3, 'more_support'), state: 'withdrawn' }), make(plain, 'roof', 3), ...rest]), ['answer/1', 'above/1'], 'a withdrawn version is not passed over');
  assert.deepEqual(names([make(plain, 'roof', 1, gives('roof', 2, 'more_opposition')), make(plain, 'roof', 2, { state: 'contested' }), ...rest]), ['answer/1', 'above/1'], 'more against it is a reason to look again');
  assert.deepEqual(names([make(plain, 'roof', 1, gives('roof', 2, 'less_support')), make(plain, 'roof', 2), ...rest]), ['answer/1', 'above/1'], 'so is less behind it');
  const cameTrue = (why: NonNullable<Claim['replacedWhy']>, then: Partial<Claim> = {}) => [make(plain, 'roof', 1, { ...gives('roof', 2, why), state: 'came_true' }), make(plain, 'roof', 2, then), ...rest];
  assert.deepEqual(names(cameTrue('more_support')), [], 'more behind a forecast that came true asks nobody to look again');
  assert.deepEqual(names(cameTrue('more_support', gives('roof', 3, 'was_wrong'))), ['answer/1', 'above/1'], 'until the version with more behind it is put right');
  for (const why of ['was_wrong', 'has_changed', 'more_opposition', 'less_support'] as const) assert.deepEqual(names(cameTrue(why)), ['answer/1', 'above/1'], `came true and replaced: ${why}`);
  assert.deepEqual(names([first, ...rest]), ['answer/1', 'above/1'], 'a version that is not there holds nothing up');
  assert.equal(latestSame(ref('roof'), [first]), null);
});

test('claims that lean on each other in a ring do not go on for ever, and only claims in force are looked at', () => {
  const reasoned = claim('explanation'), ref = (id: string) => ({ id, version: '1' });
  const make = (id: string, because: string[], change: Partial<Claim> = {}): Claim => ({ ...reasoned, ...ref(id), because: because.map(ref), ...change });
  const ring = [make('a', ['b']), make('b', ['a', 'c'])];
  assert.deepEqual(claimsToReview([...ring, make('c', ['c'])]), []);
  assert.deepEqual(claimsToReview([...ring, make('c', [], { state: 'withdrawn' })]), [ref('a'), ref('b')]);
  const settled = [make('d', ['c'], { state: 'came_true' }), make('e', ['d']), make('f', ['c'], { state: 'withdrawn' })];
  assert.deepEqual(claimsToReview([make('c', [], { state: 'withdrawn' }), ...settled]), [], 'a forecast that came true stays so, whatever it once leaned on');
  const swallowed = (id: string, by: string) => make(id, [], { state: 'replaced', replacedBy: ref(by), replacedWhy: 'more_support' });
  assert.deepEqual(claimsToReview([make('a', ['x']), swallowed('x', 'y'), swallowed('y', 'x')]), [ref('a')], 'versions that replace each other hold nothing up');
  assert.deepEqual(claimsToReview(demo.claims), [], 'the demo has nothing left to pass on');
});

test('a day nobody knows is left empty, and is never compared', () => {
  const base = claim('drives'), happened = (from: string | null, to: string | null) => ok(ClaimSchema, { ...base, times: { ...base.times, happened: { from, to } } });
  assert.deepEqual([happened('2026-11-02', null), happened(null, '2026-11-02'), happened('2026-11-01', '2026-11-02')], [true, true, true]);
  assert.deepEqual([happened('2026-11-02', '2026-11-01'), happened(null, null)], [false, false]);
  const number = claim('number'), counted = { ...number.number!, howCounted: 'by weight' };
  for (const period of [null, { from: null, to: '2026-09-30' }, { from: '2026-07-01', to: null }]) assert.deepEqual([ok(ClaimSchema, { ...number, number: { ...counted, period } }), isComparable({ ...counted, period })], [true, false]);
  assert.equal(ok(ClaimSchema, { ...number, number: { ...counted, period: { from: null, to: null } } }), false);
  assert.deepEqual([isComparable(counted), isComparable(number.number!)], [true, false]);
});

test('a forecast says up front how it will be judged, when, and what it leans on', () => {
  const base = claim('forecast');
  assert.equal(ok(ClaimSchema, base), true);
  assert.equal(ok(ClaimSchema, { ...base, because: [] }), false);
  assert.equal(ok(ClaimSchema, { ...base, times: { ...base.times, due: null } }), false);
  assert.equal(ok(ClaimSchema, { ...base, confidence: 'high' }), false);
  assert.equal(ok(ClaimSchema, { ...claim('drives'), state: 'came_true' }), false);
  assert.equal(ok(ClaimSchema, { ...base, state: 'came_true' }), false, 'someone has to have judged it');
  assert.equal(ok(ClaimSchema, { ...base, state: 'came_true', judgedBy: base.proposedBy }), false, 'and not the one who proposed it');
  assert.equal(ok(ClaimSchema, { ...base, state: 'came_true', judgedBy: base.reviewedBy }), true);
});

test('values a program works out cannot be written into a frozen claim', () => {
  const { id: _id, version: _version, independent: _independent, confidence: _confidence, state: _state, replacedBy: _replacedBy, replacedWhy: _replacedWhy, reviewedBy: _reviewedBy, judgedBy: _judgedBy, searchedAgainst: _searchedAgainst, ...body } = claim('drives');
  assert.equal(ok(ClaimDraftSchema, body), true);
  for (const extra of [{ independent: 9 }, { confidence: 'high' }, { state: 'standing' }]) assert.equal(ok(ClaimDraftSchema, { ...body, ...extra }), false);
});

test('a page sentence with neither a passage nor a claim does not pass', () => {
  assert.equal(ok(PageDraftSchema, draft), true);
  assert.equal(ok(PageDraftSchema, { ...draft, sentences: [{ ...draft.sentences[0]!, cites: [] }] }), false);
  assert.equal(ok(PageDraftSchema, { ...draft, now: ['s2'] }), false);
  assert.equal(ok(PageDraftSchema, { ...draft, now: [] }), false);
  assert.equal(ok(PageDraftSchema, { ...draft, kind: 'question' }), false, 'a question page names its answer');
  assert.equal(ok(PageDraftSchema, { ...draft, kind: 'question', answer: { id: demo.claims[0]!.id, version: demo.claims[0]!.version } }), true);
});

test('the sections of a report only divide its sentences, which keep one order', () => {
  const report = (sections: string[][], more: Partial<PageDraft> = {}) => ({ ...draft, sentences: ['s1', 's2', 's3', 's4'].map(id => ({ ...draft.sentences[0]!, id })), sections: sections.map((sentences, i) => ({ title: `Section ${i + 1}`, sentences })), ...more });
  const why = (value: unknown) => PageDraftSchema.safeParse(value).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) ?? [];
  for (const good of [[], [['s1', 's2', 's3', 's4']], [['s2'], ['s3', 's4']], [['s4']]]) assert.deepEqual(why(report(good)), [], JSON.stringify(good));
  for (const [bad, said] of [
    [[['s3', 's4'], ['s2']], 'expected no more, found s2'], [[['s2', 's4', 's3']], 'expected s3, found s4'], [[['s2'], ['s4']], 'expected s3, found s4'], [[['s2', 's3']], 'expected s4, found no more'],
    [[['s2', 's3'], ['s3', 's4']], 'expected s4, found s3'], [[['s9']], 'no sentence s9 on this page'], [[['s4', 's9']], 'no sentence s9 on this page'], [[['s9', 's2']], 'no sentence s9 on this page'],
  ] as const) assert.ok(why(report(bad.map(ids => [...ids])))[0]?.startsWith('sections: ') && why(report(bad.map(ids => [...ids])))[0]!.endsWith(said), JSON.stringify([bad, why(report(bad.map(ids => [...ids])))]));
  assert.deepEqual(why(report([[]])).map(said => said.split(':')[0]), ['sections.0.sentences'], 'a heading over nothing, and nothing else is wrong');
  assert.equal(ok(PageDraftSchema, { ...report([]), sections: undefined }), false, 'a report without sections says so');
  // The order is that of the page, not that of the numbers.
  assert.deepEqual(why(report([['s1', 's3']], { now: ['s4'], sentences: ['s4', 's1', 's3'].map(id => ({ ...draft.sentences[0]!, id })) })), []);
  assert.deepEqual(why(report([['s4']], { kind: 'concept' })), ['sections: Only a report has sections']);
  const page = { ...demo.pages[0]!, kind: 'report', sections: [{ title: 'Who disagrees', sentences: ['s4'] }] };
  assert.equal(ok(PageSchema, page), true); assert.equal(ok(PageSchema, { ...page, sections: [{ title: 'Who disagrees', sentences: ['s3'] }] }), false, 'a published report keeps to it too');
});

test('a page published before v2 still reads', () => {
  const page = demo.pages[0]!, legacy = { body: 'old body', citations: [], conditions: ['only in summer'], counterexamples: ['one roof'] };
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [], legacy }), true);
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [], legacy: { body: 'old body', citations: [] } }), false, 'what the old page said about its limits comes along');
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [] }), false);
  assert.equal(ok(PageSchema, { ...page, legacy }), false);
});

test('what a person asked goes into the person or the fix lane, and nothing else goes into the person lane', () => {
  const [asked, grown] = demo.questions;
  assert.equal(ok(QuestionSchema, { ...grown, lane: 'person' }), false);
  for (const from of ['person', 'chat']) assert.deepEqual(['person', 'fix', 'self'].map(lane => ok(QuestionSchema, { ...asked, from, lane })), [true, true, false], from);
  for (const from of ['unknown', 'disputed', 'expired', 'forecast_due', 'empty_cell']) assert.deepEqual(['person', 'fix', 'self'].map(lane => ok(QuestionSchema, { ...grown, from, lane })), [false, true, true], from);
  assert.equal(ok(QuestionSchema, { ...grown, state: 'taken' }), false, 'taken needs a lease');
});

test('a person can say which claim is wrong, and that goes into the fix lane', () => {
  const [asked, grown] = demo.questions, { id, version } = demo.claims[0]!, wrongClaim = { id, version };
  const said = { text: 'q', parent: null, about: [], from: 'person', why: 'w', wrongClaim };
  for (const from of ['person', 'chat']) assert.equal(ok(QuestionDraftSchema, { ...said, from }), true, from);
  assert.equal(ok(QuestionDraftSchema, { ...said, from: 'unknown' }), false, 'what the library doubts by itself comes in another way');
  assert.equal(ok(QuestionDraftSchema, { ...said, from: 'unknown', wrongClaim: null }), true);
  assert.equal(ok(QuestionDraftSchema, { ...said, wrongClaim: { id } }), false, 'one exact version');
  assert.deepEqual(['fix', 'person'].map(lane => ok(QuestionSchema, { ...asked, wrongClaim, lane })), [true, false]);
  assert.equal(ok(QuestionSchema, { ...grown, wrongClaim, lane: 'self' }), false);
  const { wrongClaim: _later, cameFrom: _latest, ...early } = asked!, read = QuestionSchema.parse(early);
  assert.deepEqual([read.wrongClaim, read.cameFrom], [null, null], 'a question stored before these cells existed is still read');
  const cameFrom = { claim: wrongClaim, sourceRef: demo.claims[0]!.supports[0]!.sourceRef };
  assert.deepEqual([{ ...grown, cameFrom }, { ...grown, cameFrom: { claim: wrongClaim } }].map(question => ok(QuestionSchema, question)), [true, false]);
  assert.equal(ok(QuestionDraftSchema, { ...said, wrongClaim: null, cameFrom }), false, 'only the library says where a question of its own came from');
});

test('a source says what leans on it, and pages and sources can be listed', () => {
  const leaning = new Map(demo.sources.flatMap(source => source.passages.map(item => [`${source.record.ref.versionId}#${item.id}`, item.leanedOnBy.map(ref => `${ref.id}/${ref.version}`)] as const)));
  for (const item of demo.claims) for (const cite of item.supports) assert.equal(leaning.get(`${cite.sourceRef.versionId}#${cite.passage}`)!.includes(`${item.id}/${item.version}`), item.state !== 'replaced', item.text);
  assert.ok(demo.claims.some(item => item.state === 'replaced' && item.supports.length) && [...leaning.values()].some(refs => refs.length > 1));
  const source = demo.sources.find(item => item.passages.some(passage => passage.leanedOnBy.length))!, passage = source.passages.find(item => item.leanedOnBy.length)!;
  assert.equal(ok(SourceSchema, { ...source, passages: [{ ...passage, leanedOnBy: [passage.leanedOnBy[0], passage.leanedOnBy[0]] }] }), false, 'a claim is named once');
  const page = demo.pages[0]!, line = { pageRef: page.pageRef, title: page.title, kind: page.kind, changedInRound: 4, publishedAt: page.publishedAt };
  const pages = (change: object) => ok(V2_PORTS.pages.result, { pages: [{ ...line, ...change }], nextCursor: null });
  assert.deepEqual([pages({}), pages({ changedInRound: null }), pages({ changedInRound: 0 }), pages({ pageRef: source.record.ref })], [true, true, false, false]);
  const { publisher, kind, publishedAt } = source.features, row = { sourceRef: source.record.ref, title: null, publisher, kind, publishedAt, leaningClaims: 0 };
  const sources = (change: object) => ok(V2_PORTS.sources.result, { sources: [{ ...row, ...change }], nextCursor: 'c' });
  assert.deepEqual([sources({}), sources({ publisher: null, publishedAt: null }), sources({ sourceRef: page.pageRef }), sources({ leaningClaims: -1 })], [true, true, false, false]);
  for (const port of [V2_PORTS.pages, V2_PORTS.sources]) assert.deepEqual([ok(port.request, { purpose: 'p', limit: 50 }), ok(port.request, { limit: 50 })], [true, false], port.tool);
});

test('only a report comes back as a page, a source can be taken back out, and a short answer says what is missing', () => {
  assert.equal(ok(PutBackRequestSchema, { what: 'report', report: draft, questionId: null, leaseId: null }), true);
  assert.equal(ok(PutBackRequestSchema, { what: 'report', report: { ...draft, kind: 'entity' }, questionId: null, leaseId: null }), false);
  assert.equal(ok(PutBackRequestSchema, { what: 'withdraw', sourceRef: demo.sources[0]!.record.ref, reason: 'r' }), true);
  assert.equal(ok(PutBackRequestSchema, { what: 'withdraw', sourceRef: demo.sources[0]!.record.ref }), false);
  const unknown = { state: 'unknown', reason: 'not measured' };
  const answer = { id: demo.question.id, question: 'q', state: 'unanswered', asOf: null, statements: [], missing: ['m'], questionDrafts: [], cost: { modelCalls: unknown, tokens: unknown, money: unknown } };
  assert.equal(ok(AnswerSchema, answer), true);
  assert.equal(ok(AnswerSchema, { ...answer, missing: [] }), false);
  assert.equal(ok(AnswerSchema, { ...answer, state: 'partial' }), false);
});

test('whoever found nothing, or cannot do it, hands the question back and says what was searched for', () => {
  const nothing = { what: 'nothing', questionId: demo.question.id, leaseId: demo.question.id, why: 'not_found', searched: ['waterproofing queue'], note: 'Three offices, none keeps a list.' };
  assert.equal(ok(PutBackRequestSchema, nothing), true);
  assert.equal(ok(PutBackRequestSchema, { ...nothing, searched: [] }), false, 'nothing was looked for');
  assert.equal(ok(PutBackRequestSchema, { ...nothing, note: '' }), false);
  assert.equal(ok(PutBackRequestSchema, { ...nothing, questionId: null, leaseId: null }), false, 'it always belongs to a question');
  assert.equal(ok(PutBackRequestSchema, { ...nothing, leaseId: null }), true, 'the lease has ended, and the words are still worth keeping');
  assert.equal(ok(PutBackRequestSchema, { ...nothing, why: 'cannot_do', searched: [] }), true);
  assert.equal(ok(PutBackRequestSchema, { ...nothing, why: 'cannot_do', leaseId: null }), false, 'there is nothing to hand back');
  assert.equal(ok(PutBackResultSchema, { what: 'nothing', question: demo.questions[0]! }), true);
  assert.equal(ok(PutBackResultSchema, { what: 'nothing' }), false);
  const taken = { question: demo.questions[0]!, lease: { id: demo.question.id, takenBy: 'finder', expiresAt: demo.now }, known: [], missing: [], lookFor: [] }, tried = [{ searched: nothing.searched, note: nothing.note, at: demo.now }];
  assert.equal(ok(TakeQuestionResultSchema, { assignment: { ...taken, tried } }), true); assert.equal(ok(TakeQuestionResultSchema, { assignment: { ...taken, tried: [] } }), true);
  assert.equal(ok(TakeQuestionResultSchema, { assignment: { ...taken, tried: [{ ...tried[0]!, searched: [] }] } }), false);
  assert.equal(ok(TakeQuestionResultSchema, { assignment: taken }), false, 'the next one is always told, if only that nobody tried');
});

test('a source, a search and a draft can be read back', () => {
  const source = demo.sources[0]!, cite = demo.claims[0]!.supports[0]!, page = demo.pages[0]!;
  assert.equal(ok(ReadSourceRequestSchema, { sourceRef: source.record.ref, passages: ['p3'], purpose: 'p' }), true);
  assert.equal(ok(ReadSourceRequestSchema, { sourceRef: page.pageRef, purpose: 'p' }), false, 'a page is not a source');
  assert.equal(ok(SourceSchema, { ...source, title: null, passages: source.passages.slice(2, 3) }), true);
  assert.equal(ok(SearchResultSchema, { passages: [{ cite, title: null, text: 't' }], sentences: [{ pageRef: page.pageRef, title: page.title, sentence: page.sentences[0] }] }), true);
  const waiting = { draftId: demo.question.id, gate: 'waiting', pageRef: null, reason: null }, refused = [{ sentence: 's1', why: 'not in the passage' }];
  for (const [change, expected] of [[{}, true], [{ gate: 'rejected', reason: 'r' }, true], [{ gate: 'rejected' }, false], [{ gate: 'published' }, false], [{ gate: 'published', pageRef: page.pageRef }, true], [{ pageRef: page.pageRef }, false]] as const) {
    assert.equal(ok(ReadDraftResultSchema, { ...waiting, ...change, refused }), expected, JSON.stringify(change));
    assert.equal(ok(PutBackResultSchema, { what: 'report', ...waiting, ...change }), expected, JSON.stringify(change));
  }
});

test('whatever points at a page is called pageRef', () => {
  const others = new Set(['angles', 'currentRef']), seen = new Set<string>();
  const walk = (value: unknown, key: string): void => {
    if (Array.isArray(value)) return value.forEach(item => walk(item, key));
    if (!value || typeof value !== 'object') return;
    if ((value as { domain?: unknown }).domain === 'knowledge') seen.add(key);
    for (const [name, item] of Object.entries(value)) walk(item, name);
  };
  walk(demo, '');
  assert.deepEqual([...seen].filter(key => !others.has(key)), ['pageRef']);
});

test('what is left names every source or the first hundred, and says why in one word that fits its state', () => {
  const [failed, running] = demo.unfinished.items, left = (count: number, items: unknown[]) => ok(UnfinishedSchema, { count, items }), item = (over: object) => left(1, [{ ...running, ...over }]);
  assert.deepEqual([left(0, []), left(1, [running]), left(100, Array(100).fill(running)), left(250, Array(100).fill(running))], [true, true, true, true]);
  assert.deepEqual([left(1, []), left(0, [running]), left(250, Array(99).fill(running)), left(101, Array(101).fill(running))], [false, false, false, false]);
  for (const why of ['in_line', 'next_round', 'day_used_up', 'models_unavailable']) assert.equal(item({ state: 'queued', why }), true, why);
  for (const over of [{ state: 'failed' }, { state: 'failed', why: 'in_line' }, { state: 'queued' }, { why: 'needs_person' }, { why: 'in_line' }, { state: 'done' }, { state: 'queued', why: 'needs_person' }]) assert.equal(item(over), false, JSON.stringify(over));
  assert.equal(left(1, [failed]), true); assert.deepEqual([item({ reason: 'MODEL_RATE_LIMITED' }), item({ reason: 'The passage said: 合成' })], [true, false], 'a code, never words of the source');
  assert.equal(ok(V2_PORTS.rounds.result, { rounds: [], limits: DEFAULT_RULES.limits }), false, 'nobody may leave it out');
});

test('a sentence names what it leans on, and a question without one what comes closest', () => {
  const [a, b, c, d] = demo.claims.map(({ id, version }) => ({ id, version })), by = demo.claims[0]!.proposedBy;
  const column = (title: string, ...claims: unknown[]) => ({ title, note: null, claims: claims.map(claim => ({ claim, short: 'in short' })) });
  const row = { questionId: demo.questions[0]!.id, text: 'Late in some places.', because: [a, b], nearest: [], columns: [column('Late', a, c), column('On time', d)], round: 1, by, reviewedBy: by }, none = { ...row, text: null, because: [], columns: [], nearest: [c, a] };
  const bare = { ...row, columns: row.columns.map(item => ({ ...item, claims: item.claims.map(inside => ({ ...inside, short: null })) })) };
  assert.deepEqual([row, none, { ...row, columns: [] }, { ...row, reviewedBy: null }, bare].map(item => ok(ConclusionRowSchema, item)), [true, true, true, true, true], 'a claim may stand in a column without short words of its own');
  for (const [what, wrong] of Object.entries({
    'a sentence that leans on nothing': { ...row, because: [] }, 'no sentence that leans on something': { ...none, because: [a] }, 'columns under nothing': { ...none, columns: row.columns }, 'a nearest one beside a sentence': { ...row, nearest: [c] },
    'one column': { ...row, columns: [column('Late', a)] }, 'five columns': { ...row, columns: [a, b, c, d, demo.claims[4]].map((claim, index) => column(`${index}`, claim)) }, 'an empty column': { ...row, columns: [column('Late', a), column('On time')] },
    'one claim in two columns': { ...row, columns: [column('Late', a), column('On time', a)] }, 'one claim twice': { ...row, because: [a, a] }, 'short words that say nothing': { ...row, columns: [{ ...column('Late'), claims: [{ claim: a, short: '' }] }, column('On time', d)] }, 'four nearest': { ...none, nearest: [a, b, c, d] }, 'what a program works out': { ...row, confidence: 'low' },
  })) assert.equal(ok(ConclusionRowSchema, wrong), false, what);
  const marked = (contested: boolean) => row.columns.map(item => ({ ...item, claims: item.claims.map(inside => ({ ...inside, contested })) }));
  const read = { ...row, columns: marked(true), at: demo.now, confidence: 'low', needsReview: false, previous: null, newBecause: [] }, before = { text: null, because: [], round: 1, at: demo.now };
  assert.deepEqual([read, { ...read, previous: before, newBecause: [a] }, { ...none, at: demo.now, confidence: null, needsReview: true, previous: null, newBecause: [] }].map(item => ok(ConclusionSchema, item)), [true, true, true]);
  for (const wrong of [{ ...read, confidence: null }, { ...none, at: demo.now, confidence: 'low', needsReview: false, previous: null, newBecause: [] }, { ...read, newBecause: [a] }, { ...read, columns: row.columns }]) assert.equal(ok(ConclusionSchema, wrong), false);
  assert.deepEqual([{ questionIds: [] }, { questionIds: [row.questionId], limit: 1 }, { questionIds: Array.from({ length: 101 }, () => row.questionId) }, { questionIds: [row.questionId], asOf: demo.now }].map(item => ok(ConclusionsRequestSchema, item)), [false, false, false, true]);
});

test('a chain runs one way between things that stand on a line, and each step names what it leans on', () => {
  const [a, b, c] = demo.claims.map(({ id, version }) => ({ id, version })), by = demo.claims[0]!.proposedBy;
  const thing = (id: string, over: object = {}) => ({ id, name: `thing ${id}`, note: null, from: [], ...over }), line = (from: string, to: string, over: object = {}) => ({ from, to, direction: 'pushes', because: [a], said: true, ...over });
  const row = { questionId: demo.questions[0]!.id, things: [thing('t1', { note: '12 of 40', from: [b] }), thing('t2'), thing('t3')], lines: [line('t1', 't2'), line('t2', 't3', { direction: 'holds_back', said: false }), line('t1', 't3')], sentences: [c], round: 1, by, reviewedBy: by };
  assert.deepEqual([row, { ...row, sentences: [] }, { ...row, things: [], lines: [] }, { ...row, reviewedBy: null }].map(item => ok(ChainRowSchema, item)), [true, true, true, true], 'a line or a sentence is enough');
  for (const [what, wrong] of Object.entries({
    'nothing at all': { ...row, things: [], lines: [], sentences: [] }, 'a ring': { ...row, lines: [...row.lines, line('t3', 't1')] }, 'a step to itself': { ...row, lines: [...row.lines, line('t2', 't2')] }, 'the same step twice': { ...row, lines: [...row.lines, line('t1', 't2', { said: false })] },
    'a thing on no line': { ...row, things: [...row.things, thing('t4')] }, 'a line to nowhere': { ...row, lines: [...row.lines, line('t1', 't9')] }, 'one name twice': { ...row, things: [row.things[0], thing('t2', { name: 'thing t3' }), row.things[2]] }, 'one id twice': { ...row, things: [...row.things, thing('t3', { name: 'other' })] },
    'a step that leans on nothing': { ...row, lines: [line('t1', 't2', { because: [] }), ...row.lines.slice(1)] }, 'a note out of nothing': { ...row, things: [thing('t1', { note: 'x' }), ...row.things.slice(1)] }, 'claims under no note': { ...row, things: [thing('t1', { from: [a] }), ...row.things.slice(1)] },
    'a sentence twice': { ...row, sentences: [c, c] }, 'a weight before anybody reads it': { ...row, lines: row.lines.map(item => ({ ...item, weight: 1 })) },
  })) assert.equal(ok(ChainRowSchema, wrong), false, what);
  const read = { ...row, lines: row.lines.map(item => ({ ...item, weight: 2 })), at: demo.now, needsReview: false };
  assert.deepEqual([read, { ...read, things: [], lines: [], sentences: [], needsReview: true }, { ...read, lines: row.lines }].map(item => ok(ChainSchema, item)), [true, true, false], 'all that it leaned on may have fallen since');
  // What it took to get there stands beside an explanation, and beside nothing else; and it is part of what the claim says.
  const reasoning = { inferred: null, careful: 'other years', fallsIf: 'a count of the same year' }, explained = claim('explanation');
  assert.deepEqual([{ ...explained, reasoning }, { ...explained, reasoning: { ...reasoning, fallsIf: '' } }, { ...claim('drives'), reasoning }].map(item => ok(ClaimSchema, item)), [true, false, false]);
  assert.deepEqual([saysTheSame({ ...explained, reasoning }, explained), saysTheSame({ ...explained, reasoning }, { ...explained, reasoning: { ...reasoning } })], [false, true]);
});

test('every port has its own path and tool name', () => {
  const ports = Object.values(V2_PORTS);
  assert.deepEqual(ports.map(port => port.tool), ['ask', 'read_page', 'put_back', 'put_question', 'take_question', 'read_source', 'search', 'read_draft', 'map', 'conclusions', 'chains', 'rounds', 'claims', 'questions', 'changes', 'pages', 'sources']);
  assert.equal(new Set(ports.map(port => port.path)).size, ports.length);
});
