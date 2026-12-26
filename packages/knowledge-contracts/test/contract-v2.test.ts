import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTRACT_VERSION } from '../src/index.js';
import { AnswerSchema, CONTRACT_VERSION_V2, ClaimDraftSchema, ClaimSchema, DEFAULT_RULES, DriverMapSchema, EnvelopeV2Schema, PageDraftSchema, PageSchema, PutBackRequestSchema, QuestionSchema, RoundSchema, PutBackResultSchema, ReadDraftResultSchema, ReadSourceRequestSchema, RulesSchema, SearchResultSchema, SourceSchema, StateChangeSchema, V2_PORTS, confidenceOf, driveIsBacked, isComparable, saysTheSame, uncertaintyOf, type Backing, type Claim, type PageDraft } from '../src/v2/index.js';
import { SYNTHETIC_NOTICE, createDemo } from '../src/v2/demo.js';

const demo = createDemo();
const ok = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) => schema.safeParse(value).success;
const claim = (kind: Claim['kind']) => structuredClone(demo.moments.at(-1)!.claims.find(item => item.kind === kind && item.state === 'standing')!);
const draft: PageDraft = { kind: 'report', title: 'r', identity: { key: 'r', aliases: [] }, now: ['s1'], sentences: [{ id: 's1', text: 't', cites: [demo.claims[0]!.supports[0]!], claim: null }], unknowns: [], answer: null };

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
  for (const round of demo.rounds) RoundSchema.parse(round);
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
    assert.equal(driveIsBacked(item, item.independent), true, item.text);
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

test('a replaced claim names what replaced it; any other claim may have a successor and keep its state', () => {
  const base = claim('drives'), other = { id: base.id, version: demo.question.id };
  assert.equal(ok(ClaimSchema, { ...base, state: 'replaced', replacedBy: other, replacedWhy: 'was_wrong' }), true);
  assert.equal(ok(ClaimSchema, { ...base, state: 'replaced', replacedBy: other }), false);
  assert.equal(ok(ClaimSchema, { ...base, state: 'replaced' }), false);
  assert.equal(ok(ClaimSchema, { ...base, replacedWhy: 'was_wrong' }), false);
  const next = { replacedBy: other, replacedWhy: 'has_changed' }, forecast = claim('forecast');
  assert.equal(ok(ClaimSchema, { ...base, ...next, state: 'withdrawn' }), true);
  assert.equal(ok(ClaimSchema, { ...forecast, ...next, state: 'came_false', judgedBy: forecast.reviewedBy }), true);
  assert.equal(ok(V2_PORTS.claims.result, { claims: [base, { ...forecast, ...next, state: 'came_false', judgedBy: forecast.reviewedBy }], nextCursor: null }), true, 'and the whole list still opens');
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
  assert.equal(saysTheSame(view, { ...view, view: { ...view.view!, saidBy: 'x' } }), false);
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

test('a page published before v2 still reads', () => {
  const page = demo.pages[0]!, legacy = { body: 'old body', citations: [], conditions: ['only in summer'], counterexamples: ['one roof'] };
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [], legacy }), true);
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [], legacy: { body: 'old body', citations: [] } }), false, 'what the old page said about its limits comes along');
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [] }), false);
  assert.equal(ok(PageSchema, { ...page, legacy }), false);
});

test('the person lane takes only what a person asked, and a person may also point out a mistake', () => {
  const [asked, grown] = demo.questions;
  assert.equal(ok(QuestionSchema, { ...grown, lane: 'person' }), false);
  assert.equal(ok(QuestionSchema, { ...asked, lane: 'fix' }), true);
  assert.equal(ok(QuestionSchema, { ...grown, state: 'taken' }), false, 'taken needs a lease');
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

test('every port has its own path and tool name', () => {
  const ports = Object.values(V2_PORTS);
  assert.deepEqual(ports.map(port => port.tool), ['ask', 'read_page', 'put_back', 'put_question', 'take_question', 'read_source', 'search', 'read_draft', 'map', 'rounds', 'claims', 'questions', 'changes']);
  assert.equal(new Set(ports.map(port => port.path)).size, ports.length);
});
