import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTRACT_VERSION } from '../src/index.js';
import { AnswerSchema, CONTRACT_VERSION_V2, ClaimDraftSchema, ClaimSchema, DEFAULT_RULES, DriverMapSchema, EnvelopeV2Schema, PageDraftSchema, PageSchema, PutBackRequestSchema, QuestionSchema, RoundSchema, RulesSchema, SourceSchema, StateChangeSchema, V2_PORTS, confidenceOf, driveIsBacked, uncertaintyOf, type Backing, type Claim, type PageDraft } from '../src/v2/index.js';
import { SYNTHETIC_NOTICE, createDemo } from '../src/v2/demo.js';

const demo = createDemo();
const ok = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) => schema.safeParse(value).success;
const claim = (kind: Claim['kind']) => structuredClone(demo.claims.find(item => item.kind === kind)!);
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
  for (const item of [...demo.claims, ...demo.claimsBefore]) ClaimSchema.parse(item);
  for (const page of demo.pages) PageSchema.parse(page);
  for (const question of demo.questions) QuestionSchema.parse(question);
  for (const round of demo.rounds) RoundSchema.parse(round);
  for (const change of demo.changes) StateChangeSchema.parse(change);
  DriverMapSchema.parse(demo.map); DriverMapSchema.parse(demo.mapBefore);
  const passages = new Set(demo.sources.flatMap(source => source.passages.map(item => `${source.record.ref.versionId}#${item.id}`)));
  const cites = [...demo.claims, ...demo.claimsBefore].flatMap(item => [...item.supports, ...item.opposes, ...(item.view ? [item.view.saidIn] : [])]).concat(demo.pages.flatMap(page => page.sentences.flatMap(sentence => sentence.cites)));
  for (const cite of cites) assert.ok(passages.has(`${cite.sourceRef.versionId}#${cite.passage}`), cite.passage);
  const claims = new Set([...demo.claims, ...demo.claimsBefore].map(item => `${item.id}/${item.version}`));
  for (const ref of [...demo.claims.flatMap(item => item.because), ...demo.pages.flatMap(page => page.sentences.flatMap(item => item.claim ? [item.claim] : [])), ...demo.pages.flatMap(page => page.answer ? [page.answer] : []), ...demo.changes.map(change => change.claim), ...demo.map.edges.map(edge => edge.claim)])
    assert.ok(claims.has(`${ref.id}/${ref.version}`));
});

test('the demo counts independent sources and confidence the way its own rules say', () => {
  const byVersion = new Map(demo.sources.map(source => [source.record.ref.versionId, source]));
  const claims = new Map([...demo.claims, ...demo.claimsBefore].map(item => [item.version, item]));
  const behind = (item: Claim): Claim['supports'] => item.supports.concat(item.because.flatMap(ref => behind(claims.get(ref.version)!)));
  for (const item of [...demo.claims, ...demo.claimsBefore].filter(entry => entry.confidence !== null)) {
    const traced = new Set<string>(), firstHand = new Set<string>(), named = new Set<string>();
    for (const cite of behind(item)) {
      const source = byVersion.get(cite.sourceRef.versionId)!, heardFrom = source.passages.find(passage => passage.id === cite.passage)!.heardFrom;
      if (heardFrom) named.add(JSON.stringify(heardFrom)); else traced.add(source.features.fingerprint);
      if (!heardFrom && source.features.kind === 'original_document') firstHand.add(source.features.fingerprint);
    }
    assert.equal(item.independent, traced.size + Math.min(1, named.size), item.text);
    assert.equal(item.confidence, confidenceOf({ traced: traced.size, firstHand: firstHand.size, opposition: item.opposes.length ? 'noted' : 'none', rivalsAgree: false, expired: false, searchedAgainst: item.searchedAgainst !== null }, demo.rules.confidence), item.text);
  }
});

test('confidence follows the table, one step at a time', () => {
  const best: Backing = { traced: 2, firstHand: 1, opposition: 'none', rivalsAgree: false, expired: false, searchedAgainst: true };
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
  assert.equal(ok(ClaimSchema, { ...base, drives: { ...base.drives!, statedIn: { ...base.supports[0]!, passage: 'p99' } } }), false);
  assert.equal(ok(ClaimSchema, { ...base, drives: { ...base.drives!, to: base.drives!.from } }), false);
});

test('a replaced claim says why, and something still going on has no last day', () => {
  const base = claim('drives'), other = { id: base.id, version: demo.question.id };
  assert.equal(ok(ClaimSchema, { ...base, state: 'replaced', replacedBy: other, replacedWhy: 'was_wrong' }), true);
  assert.equal(ok(ClaimSchema, { ...base, state: 'replaced', replacedBy: other }), false);
  assert.equal(ok(ClaimSchema, { ...base, times: { ...base.times, happened: { from: '2026-11-02', to: null } } }), true);
  assert.equal(ok(ClaimSchema, { ...base, times: { ...base.times, happened: { from: '2026-11-02', to: '2026-11-01' } } }), false);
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
  const page = demo.pages[0]!;
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [], legacy: { body: 'old body', citations: [] } }), true);
  assert.equal(ok(PageSchema, { ...page, now: [], sentences: [] }), false);
  assert.equal(ok(PageSchema, { ...page, legacy: { body: 'old body', citations: [] } }), false);
});

test('a question a person asked keeps its lane, and nothing else can take it', () => {
  const [asked, grown] = demo.questions;
  assert.equal(ok(QuestionSchema, { ...grown, lane: 'person' }), false);
  assert.equal(ok(QuestionSchema, { ...asked, lane: 'self' }), false);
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

test('every port has its own path and tool name', () => {
  const ports = Object.values(V2_PORTS);
  assert.deepEqual(ports.map(port => port.tool), ['ask', 'read_page', 'put_back', 'put_question', 'take_question', 'map', 'rounds', 'claims', 'questions', 'changes']);
  assert.equal(new Set(ports.map(port => port.path)).size, ports.length);
});
