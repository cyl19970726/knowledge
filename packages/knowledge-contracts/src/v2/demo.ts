import { buildDriverMap } from './map.js';
import { DEFAULT_RULES, type Actor, type Cite, type Claim, type ClaimRef, type DriverMap, type Endpoint, type Page, type Question, type Round, type Rules, type Source, type SourceFeatures, type StateChange } from './schema.js';

/**
 * SYNTHETIC. Every source, quotation, company, date and number below is made up for tests and for building the web.
 * None of it reports anything that happened, and it must never be loaded as knowledge.
 */
export const SYNTHETIC_NOTICE = 'synthetic: 示例，内容全是编的';

const uuid = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
const sha = (group: number, index: number) => `${group}${String(index).padStart(3, '0')}`.padStart(64, '0');
export const DEMO_SCOPE = Object.freeze({ projectId: 'synthetic-demo', spaceId: 'synthetic-industry' });
const writer: Actor = { principalId: 'demo-writer', kind: 'agent', model: 'demo-model-a' };
const reviewer: Actor = { principalId: 'demo-reviewer', kind: 'agent', model: 'demo-model-b' };
const person: Actor = { principalId: 'demo-person', kind: 'human', model: null };
const ROUND_1 = '2026-11-22T09:00:00+08:00', ROUND_2 = '2026-11-23T09:00:00+08:00', NOW = '2026-11-23T11:30:00+08:00';

const pageRef = (index: number, version = 1) => ({ ...DEMO_SCOPE, domain: 'knowledge' as const, objectId: uuid(1, index), versionId: uuid(100 + version, index), contentDigest: sha(1, index * 10 + version) });
const sourceRef = (index: number) => ({ ...DEMO_SCOPE, domain: 'source' as const, objectId: uuid(2, index), versionId: uuid(201, index), contentDigest: sha(2, index) });
const claimRef = (index: number, version = 1): ClaimRef => ({ id: uuid(3, index), version: uuid(300 + version, index) });
const cite = (source: number, passage: number): Cite => ({ sourceRef: sourceRef(source), passage: `p${passage}` });

const thing = (name: string, page: number | null): Endpoint => ({ name, page: page === null ? null : pageRef(page, page === 5 ? 2 : 1) });
const industry = thing('AI 产业', 1), rivalry = thing('两国竞争', 2), compute = thing('算力', 3), models = thing('模型技术', 4), hbm = thing('HBM', 5),
  controls = thing('出口管制', 6), power = thing('电', 7), money = thing('投的钱', 8), openSource = thing('开源', 9), users = thing('用的人', 10),
  crossBorder = thing('中国对美国的经营', 11), boss = thing('一位芯片公司老板最近的动向', null);

function source(index: number, title: string, publisher: string, day: string, kind: SourceFeatures['kind'], side: string | null, heardFrom: string | null, passages: string[]): Source {
  const ref = sourceRef(index);
  return {
    title,
    record: { ref, head: ref, sourceSchemaVersion: 'synthetic/1', sourceKind: 'synthetic', assertionKind: 'source_claim', sourceGroups: [], supersedes: null, receiptId: uuid(4, index), actualCoverage: [],
      readability: { metadataVisible: true, contentReadable: true, anchorResolved: true, assurance: 'local_transaction', reasons: [] }, limitations: [SYNTHETIC_NOTICE] },
    features: { language: 'zh', publishedAt: day, publisher, fingerprint: sha(5, index), kind, side, mentions: [],
      by: { language: 'program', publishedAt: 'program', publisher: 'program', fingerprint: 'program', kind: { model: 'demo-model-a' }, side: { model: 'demo-model-a' }, mentions: { model: 'demo-model-a' } } },
    passages: passages.map((text, at) => ({ id: `p${at + 1}`, text, heardFrom: heardFrom === null || at < 2 ? null : { name: heardFrom } })),
  };
}
const sources: Source[] = [
  source(1, '供货情况公告', '厂商甲', '2026-10-14', 'original_document', '卖 HBM 的', null,
    ['示例公告，内容是编的。', '三季度出货比二季度多了一成。', '今年能供的量，已经订完了。', '为了留住那边的生意，我们两头都加了投入，两边也因此争得更紧。']),
  source(2, 'HBM 交货排到明年', '行业媒体乙', '2026-11-02', 'report', null, '三家采购方',
    ['示例报道，内容是编的。', '三家采购方分别说了自己的情况。', '批下来之前，货发不出去，那边的机房只能等。', '拿不到 HBM，新机器就装不起来，机房空着。', '新订单的交货时间，排到了明年。', '有一处机房一直没等到电，机器先堆在仓库里。']),
  source(3, '缺口还能持续多久', '研究机构丙', '2026-11-20', 'commentary', null, null,
    ['示例简报，内容是编的。', '新产线开起来以后，缺口会很快收窄。', '算力多的几家，模型也进得快，他们自己说就是靠机器堆出来的。', '用的人涨得快的那几家，第二年投的钱也多，业绩说明里写了就是这个原因。']),
  source(4, '新机房接电说明', '电力公司丁', '2026-11-05', 'original_document', '给机房供电的', null,
    ['有两处新机房因为接不上电，推迟了开工。', '排队等接电的，还有五处。', '新机房的钱到位得早，机器装得快，算力涨得比往年多。']),
  source(5, '三季度业绩说明', '云厂戊', '2026-10-30', 'original_document', '买机器的', null,
    ['今年多出来的投资，大头拿去买了机器，算力翻了一倍。', '用的人多了，收入涨上来，我们又加了明年的投资。', '机器其实早就付了钱，等的是 HBM。', '两边标准不一样，同一套东西要做两遍，整个行业都在付这份钱。', '有了算力，各行各业的新东西才做得出来，行业才往前走。', '模型变好以后，来用的行业多了三个，整个行业也跟着往前走。']),
  source(6, '新一代模型技术报告', '实验室己', '2026-11-12', 'original_document', '做模型的', null,
    ['机器多了一倍，我们才训得动新一代模型。', '新模型答得更准，来试用的人多了一截。', '开源的版本放出来以后，小公司也开始用了。', '大家怎么用，决定了整个行业下一步做什么。']),
  source(7, '几类机器出口要先批', '某地主管部门', '2026-10-08', 'original_document', null, null,
    ['从下月起，这几类机器出口要先批，批下来才能装机。']),
  source(8, '两边各走各的', '智库庚', '2026-11-18', 'commentary', null, null,
    ['两边各修各的标准，做出来的东西互相用不了，整个行业慢了下来。', '几家公司为了留住那边的生意，一边让步一边加码，两边争得更紧。', '哪里有机器，哪里的新东西就出得快。', '模型每好一截，就多出一批以前做不了的用法。', '用的人多了，行业才知道该往哪走。']),
  source(9, '一周见闻', '行业媒体辛', '2026-11-21', 'report', null, null,
    ['那位老板连着跑了几个电厂。同一周，两处供电的项目有了进展。文中没说两件事有关系。', '开源版本出来以后，又有几家小公司用上了。']),
];

const worked = { searchedAgainst: null, replacedBy: null, replacedWhy: null, reviewedBy: reviewer, judgedBy: null };
interface DriveInput { from: Endpoint; to: Endpoint; direction: 'pushes' | 'holds_back' | 'moves_together'; weight: 1 | 2 | 3; confidence: 'low' | 'medium' | 'high'; independent: number; supports: Cite[]; opposes?: Cite[]; stated?: Cite; published: string }
function drive(index: number, text: string, input: DriveInput, version = 1): Claim {
  const ref = claimRef(index, version);
  return {
    ...ref, text, kind: 'drives', drives: { from: input.from, to: input.to, direction: input.direction, weight: input.weight, statedIn: input.stated ?? null },
    times: { happened: null, published: input.published, learned: version === 1 ? ROUND_1 : ROUND_2, due: null },
    supports: input.supports, opposes: input.opposes ?? [], because: [], angles: [], scope: null, replaces: version === 1 ? null : { claim: claimRef(index, version - 1), why: 'has_changed' },
    proposedBy: writer, independent: input.independent, confidence: input.confidence, state: input.opposes?.length ? 'contested' : 'standing', ...worked,
  };
}
const lines: Claim[] = [
  drive(1, '两国竞争，拦着 AI 产业', { from: rivalry, to: industry, direction: 'holds_back', weight: 2, confidence: 'medium', independent: 2, supports: [cite(8, 1), cite(5, 4)], stated: cite(8, 1), published: '2026-11-18' }),
  drive(2, '算力推着 AI 产业', { from: compute, to: industry, direction: 'pushes', weight: 3, confidence: 'medium', independent: 2, supports: [cite(8, 3), cite(5, 5)], stated: cite(8, 3), published: '2026-11-18' }),
  drive(3, '模型技术推着 AI 产业', { from: models, to: industry, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(8, 4), cite(5, 6)], stated: cite(8, 4), published: '2026-11-18' }),
  drive(4, '用的人推着 AI 产业', { from: users, to: industry, direction: 'pushes', weight: 1, confidence: 'medium', independent: 2, supports: [cite(8, 5), cite(6, 4)], stated: cite(8, 5), published: '2026-11-18' }),
  drive(5, '中国对美国的经营，推着两国竞争', { from: crossBorder, to: rivalry, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(8, 2), cite(1, 4)], stated: cite(8, 2), published: '2026-11-18' }),
  drive(6, '出口管制，拦着算力', { from: controls, to: compute, direction: 'holds_back', weight: 2, confidence: 'medium', independent: 2, supports: [cite(7, 1), cite(2, 3)], stated: cite(7, 1), published: '2026-10-08' }),
  drive(9, '投的钱推着算力', { from: money, to: compute, direction: 'pushes', weight: 3, confidence: 'medium', independent: 2, supports: [cite(5, 1), cite(4, 3)], stated: cite(5, 1), published: '2026-10-30' }),
  drive(10, '算力推着模型技术', { from: compute, to: models, direction: 'pushes', weight: 3, confidence: 'medium', independent: 2, supports: [cite(6, 1), cite(3, 3)], stated: cite(6, 1), published: '2026-11-12' }),
  drive(11, '模型技术推着用的人', { from: models, to: users, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(6, 2), cite(5, 6)], stated: cite(6, 2), published: '2026-11-12' }),
  drive(12, '用的人推着投的钱', { from: users, to: money, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(5, 2), cite(3, 4)], stated: cite(5, 2), published: '2026-10-30' }),
  drive(13, '开源推着用的人', { from: openSource, to: users, direction: 'pushes', weight: 1, confidence: 'medium', independent: 2, supports: [cite(6, 3), cite(9, 2)], stated: cite(6, 3), published: '2026-11-12' }),
  drive(14, '那位老板的动向，和电一起动', { from: boss, to: power, direction: 'moves_together', weight: 1, confidence: 'low', independent: 1, supports: [cite(9, 1)], published: '2026-11-21' }),
];
const shortage = { from: hbm, to: compute, direction: 'holds_back', stated: cite(2, 4), published: '2026-11-02' } as const;
const grid = { from: power, to: compute, direction: 'holds_back', stated: cite(4, 1), published: '2026-11-05' } as const;
const claimsBefore: Claim[] = [...lines,
  drive(7, 'HBM 供不够，拦着算力', { ...shortage, weight: 2, confidence: 'medium', independent: 2, supports: [cite(1, 3), cite(2, 4)] }),
  drive(8, '电不够，拦着算力', { ...grid, weight: 2, confidence: 'medium', independent: 1, supports: [cite(4, 1)] })];
const claims: Claim[] = [...lines,
  drive(7, 'HBM 供不够，拦着算力', { ...shortage, weight: 3, confidence: 'medium', independent: 3, supports: [cite(1, 3), cite(2, 4), cite(5, 3)], opposes: [cite(3, 2)] }, 2),
  drive(8, '电不够，拦着算力', { ...grid, weight: 3, confidence: 'medium', independent: 2, supports: [cite(4, 1), cite(2, 6)] }, 2)];
const forecast: Claim = {
  ...claimRef(15), text: '厂商甲说，新产线明年二月底以前开始出货', kind: 'forecast',
  forecast: { lookAt: '新产线第一批出货', where: '厂商甲的公告', countsAsTrue: '公告写明新产线已经出货', countsAsFalse: '到期没有这样的公告，或者公告写明推迟', saidBy: '厂商甲', saidOdds: null, ourOdds: { value: 0.6, model: 'demo-model-a' } },
  times: { happened: null, published: '2026-10-14', learned: ROUND_2, due: '2027-02-28' }, supports: [cite(1, 3)], opposes: [], because: [claimRef(7, 2)], angles: [pageRef(5, 2)], scope: '厂商甲一家', replaces: null,
  proposedBy: writer, independent: 1, confidence: null, state: 'standing', ...worked,
};
const view: Claim = {
  ...claimRef(16), text: '他认为，先看电够不够用，再看别的', kind: 'view', view: { saidBy: '出题的人', saidIn: cite(10, 1) },
  times: { happened: null, published: '2026-11-22', learned: ROUND_2, due: null }, supports: [], opposes: [], because: [], angles: [pageRef(7)], scope: null, replaces: null,
  proposedBy: writer, independent: 0, confidence: null, state: 'standing', ...worked,
};
/** Nobody wrote this sentence in a source: it leans on other claims, and those lead back to passages. */
const explanation: Claim = {
  ...claimRef(17), text: '眼下最拦着 AI 产业的是算力不够，算力又被 HBM 和电拦着', kind: 'explanation',
  times: { happened: { from: '2026-10-08', to: null }, published: null, learned: ROUND_2, due: null }, supports: [], opposes: [], because: [claimRef(2), claimRef(7, 2), claimRef(8, 2)], angles: [], scope: '示例里的这几家', replaces: null,
  proposedBy: writer, independent: 5, confidence: 'medium', state: 'standing', ...worked,
};
/** The notice does not say how it counted, so this number may not be compared or leaned on. */
const number: Claim = {
  ...claimRef(18), text: '厂商甲三季度出货比二季度多了一成', kind: 'number', number: { value: 10, unit: '%', of: '厂商甲 HBM 出货，三季度比二季度', on: '2026-09-30', howCounted: null },
  times: { happened: { from: '2026-07-01', to: '2026-09-30' }, published: '2026-10-14', learned: ROUND_1, due: null }, supports: [cite(1, 2)], opposes: [], because: [], angles: [pageRef(5, 2)], scope: '厂商甲一家', replaces: null,
  proposedBy: writer, independent: 1, confidence: 'medium', state: 'standing', ...worked,
};
sources.push(source(10, '一段聊天', '出题的人', '2026-11-22', 'conversation', null, null, ['我觉得先看电够不够用，再看别的。']));

const topic: Question = { id: uuid(6, 1), text: 'AI 产业往哪走', parent: null, page: pageRef(12), about: [industry], from: 'person', lane: 'person', impact: 3, uncertainty: 2, costEstimate: 40, state: 'digesting', why: '人给的选题', proposedBy: person, reviewedBy: null, lease: null, createdAt: ROUND_1 };
const gap: Question = { id: uuid(6, 2), text: '是什么在决定明年投多少钱？', parent: topic.id, page: null, about: [money], from: 'empty_cell', lane: 'self', impact: 1, uncertainty: 3, costEstimate: 8, state: 'waiting', why: '没有一句判断说得出，投的钱是被什么推着的', proposedBy: writer, reviewedBy: reviewer, lease: null, createdAt: ROUND_1 };
const nextQuestion: Question = { id: uuid(6, 3), text: '新产线到底哪天出货？', parent: topic.id, page: null, about: [hbm], from: 'disputed', lane: 'self', impact: 3, uncertainty: 2, costEstimate: 6, state: 'waiting', why: '一家说订完了，一家说缺口很快收窄', proposedBy: writer, reviewedBy: reviewer, lease: null, createdAt: ROUND_2 };

const published = (ref: Page['ref']): Pick<Page, 'needsReview' | 'legacy' | 'status' | 'publishedAt' | 'asOf'> => ({
  needsReview: [], legacy: null, publishedAt: ROUND_2, asOf: null,
  status: { current: true, currentRef: ref, published: true, reviewDecision: 'approved_for_purpose', policyVersion: 'synthetic/1', validity: { valid: true, issues: [], checkedAt: NOW, reviewDueAt: null }, purpose: { requested: 'exploration_reading', admitted: true, reasons: [] }, contentSupported: true, historicalAt: null },
});
const hbmPage: Page = {
  ref: pageRef(5, 2), kind: 'concept', title: 'HBM', identity: { key: 'HBM', aliases: ['高带宽内存'] }, now: ['s1'],
  sentences: [
    { id: 's1', text: 'HBM 供不够，正拦着算力。', cites: [], claim: claimRef(7, 2) },
    { id: 's2', text: '厂商甲说，今年能供的量已经订完。', cites: [cite(1, 3)], claim: null },
    { id: 's3', text: '新订单的交货时间排到了明年。', cites: [cite(2, 5)], claim: null },
    { id: 's4', text: '也有不同的说法：新产线开起来以后，缺口会很快收窄。', cites: [cite(3, 2)], claim: null },
  ],
  unknowns: [{ text: nextQuestion.text, questionId: nextQuestion.id }], answer: null, ...published(pageRef(5, 2)),
};
const topicPage: Page = {
  ref: pageRef(12), kind: 'question', title: topic.text, identity: { key: topic.text, aliases: [] }, now: ['s1'],
  sentences: [
    { id: 's1', text: '眼下最拦着的是算力不够，算力又被 HBM 和电拦着。', cites: [], claim: claimRef(17) },
    { id: 's2', text: '两国竞争也在拦着。', cites: [], claim: claimRef(1) },
  ],
  unknowns: [{ text: gap.text, questionId: gap.id }], answer: claimRef(17), ...published(pageRef(12)),
};
const changes: StateChange[] = [
  { claim: claimRef(7), from: null, to: 'standing', at: ROUND_1, because: null },
  { claim: claimRef(7), from: 'standing', to: 'replaced', at: ROUND_2, because: { claim: claimRef(7, 2) } },
  { claim: claimRef(7, 2), from: null, to: 'contested', at: ROUND_2, because: { sourceRef: sourceRef(3) } },
];
const spent = (calls: number, tokens: number, amount: number): Round['spent'] => ({ modelCalls: { state: 'known', value: calls }, tokens: { state: 'known', value: tokens }, money: { state: 'known', amount, currency: 'CNY', source: SYNTHETIC_NOTICE } });
const rounds: Round[] = [
  { round: 1, startedAt: ROUND_1, endedAt: '2026-11-22T10:10:00+08:00', step: null, spent: spent(31, 210_000, 9), changes: [{ kind: 'question_added', text: gap.text, why: gap.why, claim: null, page: null, questionId: gap.id }] },
  { round: 2, startedAt: ROUND_2, endedAt: null, step: 'judge', spent: spent(12, 84_000, 3), changes: [
    { kind: 'claim_changed', text: 'HBM 供不够，拦着算力', why: '多了一个独立来源，也多了一个反对的', claim: claimRef(7, 2), page: pageRef(5, 2), questionId: null },
    { kind: 'claim_changed', text: '电不够，拦着算力', why: '又有一家说机器等不到电', claim: claimRef(8, 2), page: pageRef(7), questionId: null },
  ] },
];

export interface Demo { notice: string; now: string; rules: Rules; question: Question; questions: Question[]; sources: Source[]; claims: Claim[]; claimsBefore: Claim[]; pages: Page[]; rounds: Round[]; changes: StateChange[]; map: DriverMap; mapBefore: DriverMap }
/** Builds a fresh copy each time, so nobody can change the one everybody else reads. */
export function createDemo(): Demo {
  const questions = [topic, gap, nextQuestion], staleBasis = DEFAULT_RULES.staleBasis;
  return structuredClone({
    notice: SYNTHETIC_NOTICE, now: NOW, rules: DEFAULT_RULES, question: topic, questions, sources, claims: [...claims, forecast, view, explanation, number], claimsBefore, pages: [hbmPage, topicPage], rounds, changes,
    map: buildDriverMap({ question: topic, claims, questions, previous: { claims: claimsBefore, questions: [topic, gap] }, asOf: NOW, round: 2, staleBasis }),
    mapBefore: buildDriverMap({ question: topic, claims: claimsBefore, questions: [topic, gap], asOf: ROUND_1, round: 1, staleBasis }),
  });
}
