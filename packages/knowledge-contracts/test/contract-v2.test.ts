import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTRACT_VERSION } from '../src/index.js';
import { AnswerSchema, CONTRACT_VERSION_V2, ClaimDraftSchema, ClaimSchema, DEFAULT_RULES, DriverMapSchema, EnvelopeV2Schema, PageDraftSchema, PageSchema, PutBackRequestSchema, QuestionSchema, RoundSchema, RulesSchema, SourceSchema, V2_PORTS, type Claim, type PageDraft } from '../src/v2/index.js';
import { SYNTHETIC_NOTICE, createDemo } from '../src/v2/demo.js';

const demo = createDemo();
const ok = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) => schema.safeParse(value).success;
const claim = (kind: Claim['kind']) => structuredClone(demo.claims.find(item => item.kind === kind)!);
const draft: PageDraft = { kind: 'report', title: 'r', identity: { key: 'r', aliases: [] }, now: ['s1'], sentences: [{ id: 's1', text: 't', cites: [demo.claims[0]!.supports[0]!], claim: null }], unknowns: [] };

test('v2 sits beside v1 and does not change its version', () => {
  assert.equal(CONTRACT_VERSION, '1.0.0'); assert.equal(CONTRACT_VERSION_V2, '2.0.0');
  assert.equal(ok(EnvelopeV2Schema(DriverMapSchema), { contractVersion: '2.0.0', requestId: 'r', effectiveScope: { projectId: 'p', spaceId: 's' }, observedAt: demo.now, data: demo.map, warnings: [] }), true);
});

test('both switches that relax a check default to the strict value', () => {
  const { conflicts: _conflicts, staleBasis: _staleBasis, ...unset } = DEFAULT_RULES;
  const rules = RulesSchema.parse(unset);
  assert.equal(rules.conflicts, 'escalate'); assert.equal(rules.staleBasis, 'hide');
});

test('the demo is synthetic, valid, and every passage and claim it points at is in it', () => {
  assert.match(demo.notice, /synthetic/);
  for (const source of demo.sources) { SourceSchema.parse(source); assert.deepEqual(source.record.limitations, [SYNTHETIC_NOTICE]); }
  for (const item of [...demo.claims, ...demo.claimsBefore]) ClaimSchema.parse(item);
  for (const page of demo.pages) PageSchema.parse(page);
  for (const question of demo.questions) QuestionSchema.parse(question);
  for (const round of demo.rounds) RoundSchema.parse(round);
  DriverMapSchema.parse(demo.map); DriverMapSchema.parse(demo.mapBefore);
  const passages = new Set(demo.sources.flatMap(source => source.passages.map(item => `${source.record.ref.versionId}#${item.id}`)));
  const cites = [...demo.claims, ...demo.claimsBefore].flatMap(item => [...item.supports, ...item.opposes, ...(item.view ? [item.view.saidIn] : [])]).concat(demo.pages.flatMap(page => page.sentences.flatMap(sentence => sentence.cites)));
  for (const cite of cites) assert.ok(passages.has(`${cite.sourceRef.versionId}#${cite.passage}`), cite.passage);
  const claims = new Set([...demo.claims, ...demo.claimsBefore].map(item => `${item.id}/${item.version}`));
  for (const ref of [...demo.claims.flatMap(item => item.because), ...demo.pages.flatMap(page => page.sentences.flatMap(item => item.claim ? [item.claim] : [])), ...demo.map.edges.map(edge => edge.claim)])
    assert.ok(claims.has(`${ref.id}/${ref.version}`));
});

test('the demo counts independent sources and confidence the way its own rules say', () => {
  const byVersion = new Map(demo.sources.map(source => [source.record.ref.versionId, source]));
  for (const item of demo.claims.filter(entry => entry.kind === 'drives')) {
    const behind = item.supports.map(cite => byVersion.get(cite.sourceRef.versionId)!);
    const independent = new Set(behind.map(source => source.features.heardFrom ? JSON.stringify(source.features.heardFrom.source) : source.features.fingerprint)).size;
    assert.equal(item.independent, independent, item.text);
    const meets = (rule: { minIndependent: number; needsOriginalDocument: boolean; allowsUnresolvedOpposition: boolean }) => independent >= rule.minIndependent &&
      (!rule.needsOriginalDocument || behind.some(source => source.features.kind === 'original_document')) && (rule.allowsUnresolvedOpposition || item.opposes.length === 0);
    assert.equal(item.confidence, meets(demo.rules.confidence.high) ? 'high' : meets(demo.rules.confidence.medium) ? 'medium' : 'low', item.text);
  }
});

test('a claim needs a passage behind it; a view needs the source where it was said', () => {
  assert.equal(ok(ClaimSchema, { ...claim('drives'), supports: [], drives: { ...claim('drives').drives!, statedIn: null } }), false);
  assert.equal(ok(ClaimSchema, claim('view')), true);
  assert.equal(ok(ClaimSchema, { ...claim('view'), view: { saidBy: 'x' } }), false);
  assert.equal(ok(ClaimSchema, { ...claim('drives'), extra: 1 }), false);
});

test('without a passage that says so or two independent sources, a line cannot claim a direction', () => {
  const base = claim('drives'), unstated = { ...base.drives!, statedIn: null };
  assert.equal(ok(ClaimSchema, { ...base, drives: unstated, independent: 1 }), false);
  assert.equal(ok(ClaimSchema, { ...base, drives: unstated, independent: 2 }), true);
  assert.equal(ok(ClaimSchema, { ...base, drives: { ...unstated, direction: 'moves_together' }, independent: 1 }), true);
  assert.equal(ok(ClaimSchema, { ...base, drives: { ...base.drives!, statedIn: { ...base.supports[0]!, passage: 'p99' } } }), false);
  assert.equal(ok(ClaimSchema, { ...base, drives: { ...base.drives!, to: base.drives!.from } }), false);
});

test('a forecast says up front how it will be judged, when, and what it leans on', () => {
  const base = claim('forecast');
  assert.equal(ok(ClaimSchema, base), true);
  assert.equal(ok(ClaimSchema, { ...base, because: [] }), false);
  assert.equal(ok(ClaimSchema, { ...base, times: { ...base.times, due: null } }), false);
  assert.equal(ok(ClaimSchema, { ...base, confidence: 'high' }), false);
  assert.equal(ok(ClaimSchema, { ...claim('drives'), state: 'came_true' }), false);
});

test('values a program works out cannot be written into a frozen claim', () => {
  const { id: _id, version: _version, independent: _independent, confidence: _confidence, state: _state, replacedBy: _replacedBy, reviewedBy: _reviewedBy, ...body } = claim('drives');
  assert.equal(ok(ClaimDraftSchema, body), true);
  for (const extra of [{ independent: 9 }, { confidence: 'high' }, { state: 'standing' }]) assert.equal(ok(ClaimDraftSchema, { ...body, ...extra }), false);
});

test('a page sentence with neither a passage nor a claim does not pass', () => {
  assert.equal(ok(PageDraftSchema, draft), true);
  assert.equal(ok(PageDraftSchema, { ...draft, sentences: [{ ...draft.sentences[0]!, cites: [] }] }), false);
  assert.equal(ok(PageDraftSchema, { ...draft, now: ['s2'] }), false);
  assert.equal(ok(PageDraftSchema, { ...draft, now: [] }), false);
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

test('only a report comes back as a page, and a short answer says what is missing', () => {
  assert.equal(ok(PutBackRequestSchema, { what: 'report', report: draft, questionId: null, leaseId: null }), true);
  assert.equal(ok(PutBackRequestSchema, { what: 'report', report: { ...draft, kind: 'entity' }, questionId: null, leaseId: null }), false);
  const unknown = { state: 'unknown', reason: 'not measured' };
  const answer = { id: demo.question.id, question: 'q', state: 'unanswered', asOf: null, statements: [], missing: ['m'], questionDrafts: [], cost: { modelCalls: unknown, tokens: unknown, money: unknown } };
  assert.equal(ok(AnswerSchema, answer), true);
  assert.equal(ok(AnswerSchema, { ...answer, missing: [] }), false);
  assert.equal(ok(AnswerSchema, { ...answer, state: 'partial' }), false);
});

test('every port has its own path and tool name', () => {
  const ports = Object.values(V2_PORTS);
  assert.deepEqual(ports.map(port => port.tool), ['ask', 'read_page', 'put_back', 'put_question', 'take_question', 'map', 'rounds']);
  assert.equal(new Set(ports.map(port => port.path)).size, ports.length);
});
