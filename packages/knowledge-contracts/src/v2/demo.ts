import { buildDriverMap, momentsOfChange } from './map.js';
import { DEFAULT_RULES, type Actor, type Cite, type Claim, type ClaimRef, type DriverMap, type Endpoint, type Page, type Question, type Round, type Rules, type Source, type SourceFeatures, type StateChange } from './schema.js';

/**
 * SYNTHETIC. The topic and every source, quotation, company, date and number below are made up for tests and for building the web.
 * None of it reports anything that happened, and it must never be loaded as knowledge.
 */
export const SYNTHETIC_NOTICE = 'synthetic: 示例，内容全是编的';

const uuid = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
const sha = (group: number, index: number) => `${group}${String(index).padStart(3, '0')}`.padStart(64, '0');
export const DEMO_SCOPE = Object.freeze({ projectId: 'synthetic-demo', spaceId: 'synthetic-rooftops' });
const writer: Actor = { principalId: 'demo-writer', kind: 'agent', model: 'demo-model-a' };
const reviewer: Actor = { principalId: 'demo-reviewer', kind: 'agent', model: 'demo-model-b' };
const person: Actor = { principalId: 'demo-person', kind: 'human', model: null };
const ROUND_1 = '2026-11-22T09:00:00+08:00', ROUND_2 = '2026-11-23T09:00:00+08:00', NOW = '2026-11-23T11:30:00+08:00';

const pageRef = (index: number, version = 1) => ({ ...DEMO_SCOPE, domain: 'knowledge' as const, objectId: uuid(1, index), versionId: uuid(100 + version, index), contentDigest: sha(1, index * 10 + version) });
const sourceRef = (index: number) => ({ ...DEMO_SCOPE, domain: 'source' as const, objectId: uuid(2, index), versionId: uuid(201, index), contentDigest: sha(2, index) });
const claimRef = (index: number, version = 1): ClaimRef => ({ id: uuid(3, index), version: uuid(300 + version, index) });
const cite = (source: number, passage: number): Cite => ({ sourceRef: sourceRef(source), passage: `p${passage}` });

const thing = (name: string, page: number | null): Endpoint => ({ name, pageRef: page === null ? null : pageRef(page, page === 5 ? 2 : 1) });
const gardens = thing('屋顶菜园', 1), leaks = thing('漏水的抱怨', 2), roofs = thing('能种的楼顶', 3), methods = thing('种法', 4), soil = thing('轻土', 5),
  loadRules = thing('承重规定', 6), water = thing('浇水', 7), money = thing('开园的钱', 8), lessons = thing('免费的种植课', 9), growers = thing('种菜的人', 10),
  oldRoofs = thing('老楼顶开园', 11), plumber = thing('一位水管队队长最近的行程', null);

function source(index: number, title: string, publisher: string, day: string, kind: SourceFeatures['kind'], side: string | null, passages: string[], untracedFrom = Infinity): Source {
  const ref = sourceRef(index);
  return {
    title,
    record: { ref, head: ref, sourceSchemaVersion: 'synthetic/1', sourceKind: 'synthetic', assertionKind: 'source_claim', sourceGroups: [], supersedes: null, receiptId: uuid(4, index), actualCoverage: [],
      readability: { metadataVisible: true, contentReadable: true, anchorResolved: true, assurance: 'local_transaction', reasons: [] }, limitations: [SYNTHETIC_NOTICE] },
    features: { language: 'zh', publishedAt: day, publisher, fingerprint: sha(5, index), kind, side, mentions: [],
      by: { language: 'program', publishedAt: 'program', publisher: 'program', fingerprint: 'program', kind: { model: 'demo-model-a' }, side: { model: 'demo-model-a' }, mentions: { model: 'demo-model-a' } } },
    passages: passages.map((text, at) => ({ id: `p${at + 1}`, text, heardFrom: at < untracedFrom ? { name: publisher } : null })),
  };
}
const sources: Source[] = [
  source(1, '供货情况公告', '轻土厂甲', '2026-10-14', 'original_document', '卖轻土的',
    ['示例公告，内容是编的。', '三季度出货比二季度多了一成。', '今年能供的轻土，已经订完了。', '老楼顶防水层旧，开一处菜园，就多几家来说漏水。', '新土窑明年二月底以前开始出货。']),
  source(2, '轻土交货排到明年', '园艺周刊乙', '2026-11-02', 'report', null,
    ['示例报道，内容是编的。', '三家开园公司分别说了自己的情况。', '承重没批下来，土不能上楼，那几处楼顶只能等。', '拿不到轻土，楼顶就铺不成，一直空着。', '新订单的交货时间，排到了明年。', '有一处楼顶一直没接上水，土铺好了也没法种。'], 2),
  source(3, '轻土还要缺多久', '研究机构丙', '2026-11-20', 'commentary', null,
    ['示例简报，内容是编的。', '新土窑开起来以后，缺口会很快收窄。', '楼顶多的几家，种法也进得快，他们自己说就是地方多、试得多。', '种菜的人涨得快的那几家，第二年开园的钱也多，年报里写了就是这个原因。']),
  source(4, '新楼顶接水说明', '供水公司丁', '2026-11-05', 'original_document', '给楼顶供水的',
    ['有两处新楼顶因为接不上水，推迟了开园。', '排队等接水的，还有五处。', '钱到位早的几处，铺得也快，能种的楼顶比往年多。']),
  source(5, '三季度经营说明', '开园公司戊', '2026-10-30', 'original_document', '开菜园的',
    ['今年多投的钱，大头拿去铺了新楼顶，能种的地方翻了一倍。', '来种菜的人多了，月费涨上来，我们又加了明年开园的钱。', '楼顶其实早就租好了，等的是轻土。', '说漏水的一多，有几栋楼不再让开园，菜园整个慢了下来。', '有了能种的楼顶，菜园才开得起来。', '种法变好以后，来种菜的人多了三成，菜园也跟着越开越多。']),
  source(6, '新种法试种报告', '种植站己', '2026-11-12', 'original_document', '教种菜的',
    ['楼顶多了一倍，我们才试得出新的种法。', '新种法收成更稳，来种菜的人多了一截。', '免费的种植课放出来以后，没种过菜的人也开始种了。', '大家爱种什么，决定了菜园下一步开成什么样。']),
  source(7, '老楼铺土要先批', '某地楼宇管理处', '2026-10-08', 'original_document', null,
    ['从下月起，楼顶铺土要先查承重，批下来才能种。']),
  source(8, '楼上种菜，楼下发愁', '街区观察庚', '2026-11-18', 'commentary', null,
    ['说漏水的人一多，物业就不再点头，菜园开得慢了下来。', '老楼顶开了园，防水层跟不上，说漏水的就多了起来。', '哪里有能种的楼顶，哪里的菜园就开得快。', '种法每好一截，就多出一批以前开不了的菜园。', '种菜的人多了，菜园才开得下去。']),
  source(9, '一周见闻', '社区小报辛', '2026-11-21', 'report', null,
    ['那位水管队队长连着去了几栋楼。同一周，两处楼顶通了水。文中没说两件事有关系。', '免费的种植课出来以后，又有几栋楼的人开始种菜。']),
];

const worked = { searchedAgainst: null, replacedBy: null, replacedWhy: null, reviewedBy: reviewer, judgedBy: null };
interface DriveInput { from: Endpoint; to: Endpoint; direction: 'pushes' | 'holds_back' | 'moves_together'; weight: 1 | 2 | 3; confidence: 'low' | 'medium' | 'high'; independent: number; supports: Cite[]; opposes?: Cite[]; stated?: Cite; published: string }
function drive(index: number, text: string, input: DriveInput, version = 1): Claim {
  const ref = claimRef(index, version);
  return {
    ...ref, text, kind: 'drives', drives: { from: input.from, to: input.to, direction: input.direction, weight: input.weight, statedIn: input.stated ? [input.stated] : null },
    times: { happened: null, published: input.published, learned: version === 1 ? ROUND_1 : ROUND_2, due: null },
    supports: input.supports, opposes: input.opposes ?? [], because: [], angles: [], scope: null, replaces: version === 1 ? null : { claim: claimRef(index, version - 1), why: 'more_support' },
    proposedBy: writer, independent: input.independent, confidence: input.confidence, state: input.opposes?.length ? 'contested' : 'standing', ...worked,
  };
}
const lines: Claim[] = [
  drive(1, '漏水的抱怨，拦着屋顶菜园', { from: leaks, to: gardens, direction: 'holds_back', weight: 2, confidence: 'medium', independent: 2, supports: [cite(8, 1), cite(5, 4)], stated: cite(8, 1), published: '2026-11-18' }),
  drive(2, '能种的楼顶推着屋顶菜园', { from: roofs, to: gardens, direction: 'pushes', weight: 3, confidence: 'medium', independent: 2, supports: [cite(8, 3), cite(5, 5)], stated: cite(8, 3), published: '2026-11-18' }),
  drive(3, '种法推着屋顶菜园', { from: methods, to: gardens, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(8, 4), cite(5, 6)], stated: cite(8, 4), published: '2026-11-18' }),
  drive(4, '种菜的人推着屋顶菜园', { from: growers, to: gardens, direction: 'pushes', weight: 1, confidence: 'medium', independent: 2, supports: [cite(8, 5), cite(6, 4)], stated: cite(8, 5), published: '2026-11-18' }),
  drive(5, '老楼顶开园，推着漏水的抱怨', { from: oldRoofs, to: leaks, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(8, 2), cite(1, 4)], stated: cite(8, 2), published: '2026-11-18' }),
  drive(6, '承重规定，拦着能种的楼顶', { from: loadRules, to: roofs, direction: 'holds_back', weight: 2, confidence: 'medium', independent: 2, supports: [cite(7, 1), cite(2, 3)], stated: cite(7, 1), published: '2026-10-08' }),
  drive(9, '开园的钱推着能种的楼顶', { from: money, to: roofs, direction: 'pushes', weight: 3, confidence: 'medium', independent: 2, supports: [cite(5, 1), cite(4, 3)], stated: cite(5, 1), published: '2026-10-30' }),
  drive(10, '能种的楼顶推着种法', { from: roofs, to: methods, direction: 'pushes', weight: 3, confidence: 'medium', independent: 2, supports: [cite(6, 1), cite(3, 3)], stated: cite(6, 1), published: '2026-11-12' }),
  drive(11, '种法推着种菜的人', { from: methods, to: growers, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(6, 2), cite(5, 6)], stated: cite(6, 2), published: '2026-11-12' }),
  drive(12, '种菜的人推着开园的钱', { from: growers, to: money, direction: 'pushes', weight: 2, confidence: 'medium', independent: 2, supports: [cite(5, 2), cite(3, 4)], stated: cite(5, 2), published: '2026-10-30' }),
  drive(13, '免费的种植课推着种菜的人', { from: lessons, to: growers, direction: 'pushes', weight: 1, confidence: 'medium', independent: 2, supports: [cite(6, 3), cite(9, 2)], stated: cite(6, 3), published: '2026-11-12' }),
  drive(14, '那位队长的行程，和浇水一起动', { from: plumber, to: water, direction: 'moves_together', weight: 1, confidence: 'low', independent: 1, supports: [cite(9, 1)], published: '2026-11-21' }),
];
const shortage = { from: soil, to: roofs, direction: 'holds_back', stated: cite(2, 4), published: '2026-11-02' } as const;
const supply = { from: water, to: roofs, direction: 'holds_back', stated: cite(4, 1), published: '2026-11-05' } as const;
const claimsBefore: Claim[] = [...lines,
  drive(7, '轻土供不够，拦着能种的楼顶', { ...shortage, weight: 3, confidence: 'medium', independent: 2, supports: [cite(1, 3), cite(2, 4)] }),
  drive(8, '水接不上，拦着能种的楼顶', { ...supply, weight: 3, confidence: 'medium', independent: 1, supports: [cite(4, 1)] })];
const claims: Claim[] = [...lines,
  drive(7, '轻土供不够，拦着能种的楼顶', { ...shortage, weight: 3, confidence: 'medium', independent: 3, supports: [cite(1, 3), cite(2, 4), cite(5, 3)], opposes: [cite(3, 2)] }, 2),
  drive(8, '水接不上，拦着能种的楼顶', { ...supply, weight: 3, confidence: 'medium', independent: 2, supports: [cite(4, 1), cite(2, 6)] }, 2)];
const forecast: Claim = {
  ...claimRef(15), text: '轻土厂甲说，新土窑明年二月底以前开始出货', kind: 'forecast',
  forecast: { lookAt: '新土窑第一批出货', where: '轻土厂甲的公告', countsAsTrue: '公告写明新土窑已经出货', countsAsFalse: '到期没有这样的公告，或者公告写明推迟', saidBy: '轻土厂甲', saidOdds: null, ourOdds: { value: 0.6, model: 'demo-model-a' } },
  times: { happened: null, published: '2026-10-14', learned: ROUND_2, due: '2027-02-28' }, supports: [cite(1, 5)], opposes: [], because: [claimRef(7, 2)], angles: [pageRef(5, 2)], scope: '轻土厂甲一家', replaces: null,
  proposedBy: writer, independent: 3, confidence: null, state: 'standing', ...worked,
};
const view: Claim = {
  ...claimRef(16), text: '出题的人认为，先把水接上去，再谈别的', kind: 'view', view: { saidBy: '出题的人', saidIn: cite(10, 1) },
  times: { happened: null, published: '2026-11-22', learned: ROUND_2, due: null }, supports: [], opposes: [], because: [], angles: [pageRef(7)], scope: null, replaces: null,
  proposedBy: writer, independent: 0, confidence: null, state: 'standing', ...worked,
};
/** Nobody wrote this sentence in a source: it leans on other claims, and those lead back to passages. */
const explanation: Claim = {
  ...claimRef(17), text: '眼下最拦着屋顶菜园的是能种的楼顶不够，楼顶又被轻土和水拦着', kind: 'explanation',
  times: { happened: { from: '2026-10-08', to: null }, published: null, learned: ROUND_2, due: null }, supports: [], opposes: [], because: [claimRef(2), claimRef(7, 2), claimRef(8, 2)], angles: [], scope: '示例里的这几家', replaces: null,
  proposedBy: writer, independent: 5, confidence: 'medium', state: 'standing', ...worked,
};
/** The notice does not say how it counted, so this number may not be compared or leaned on. */
const number: Claim = {
  ...claimRef(18), text: '轻土厂甲三季度出货比二季度多了一成', kind: 'number', number: { value: 10, unit: '%', of: '轻土厂甲的出货，三季度比二季度', period: { from: '2026-07-01', to: '2026-09-30' }, howCounted: null },
  times: { happened: { from: '2026-07-01', to: '2026-09-30' }, published: '2026-10-14', learned: ROUND_1, due: null }, supports: [cite(1, 2)], opposes: [], because: [], angles: [pageRef(5, 2)], scope: '轻土厂甲一家', replaces: null,
  proposedBy: writer, independent: 1, confidence: 'medium', state: 'standing', ...worked,
};
sources.push(source(10, '一段聊天', '出题的人', '2026-11-22', 'conversation', null, ['我觉得先把水接上去，再谈别的。']));

const topic: Question = { id: uuid(6, 1), text: '城市屋顶菜园往哪走', parent: null, pageRef: pageRef(12), about: [gardens], from: 'person', lane: 'person', impact: 3, uncertainty: 2, costEstimate: 40, state: 'digesting', why: '人给的选题', proposedBy: person, reviewedBy: null, lease: null, createdAt: ROUND_1 };
const gap: Question = { id: uuid(6, 2), text: '明年开园的钱，由什么定？', parent: topic.id, pageRef: null, about: [money], from: 'empty_cell', lane: 'self', impact: 1, uncertainty: 3, costEstimate: 8, state: 'waiting', why: '没有一句判断说得出，开园的钱是被什么推着的', proposedBy: writer, reviewedBy: reviewer, lease: null, createdAt: ROUND_1 };
const nextQuestion: Question = { id: uuid(6, 3), text: '新土窑到底哪天出货？', parent: topic.id, pageRef: null, about: [soil], from: 'disputed', lane: 'self', impact: 3, uncertainty: 2, costEstimate: 6, state: 'waiting', why: '一家说订完了，一家说缺口很快收窄', proposedBy: writer, reviewedBy: reviewer, lease: null, createdAt: ROUND_2 };

const published = (ref: Page['pageRef']): Pick<Page, 'needsReview' | 'legacy' | 'status' | 'publishedAt' | 'asOf'> => ({
  needsReview: [], legacy: null, publishedAt: ROUND_2, asOf: null,
  status: { current: true, currentRef: ref, published: true, reviewDecision: 'approved_for_purpose', policyVersion: 'synthetic/1', validity: { valid: true, issues: [], checkedAt: NOW, reviewDueAt: null }, purpose: { requested: 'exploration_reading', admitted: true, reasons: [] }, contentSupported: true, historicalAt: null },
});
const soilPage: Page = {
  pageRef: pageRef(5, 2), kind: 'concept', title: '轻土', identity: { key: '轻土', aliases: ['轻质土'] }, now: ['s1'],
  sentences: [
    { id: 's1', text: '轻土供不够，正拦着能种的楼顶。', cites: [], claim: claimRef(7, 2) },
    { id: 's2', text: '轻土厂甲说，今年能供的量已经订完。', cites: [cite(1, 3)], claim: null },
    { id: 's3', text: '新订单的交货时间排到了明年。', cites: [cite(2, 5)], claim: null },
    { id: 's4', text: '也有不同的说法：新土窑开起来以后，缺口会很快收窄。', cites: [cite(3, 2)], claim: null },
  ],
  unknowns: [{ text: nextQuestion.text, questionId: nextQuestion.id }], answer: null, ...published(pageRef(5, 2)),
};
const topicPage: Page = {
  pageRef: pageRef(12), kind: 'question', title: topic.text, identity: { key: topic.text, aliases: [] }, now: ['s1'],
  sentences: [
    { id: 's1', text: '眼下最拦着的是能种的楼顶不够，楼顶又被轻土和水拦着。', cites: [], claim: claimRef(17) },
    { id: 's2', text: '漏水的抱怨也在拦着。', cites: [], claim: claimRef(1) },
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
  { round: 1, startedAt: ROUND_1, endedAt: '2026-11-22T10:10:00+08:00', step: null, spent: spent(31, 210_000, 9), changes: [{ kind: 'question_added', text: gap.text, why: gap.why, claim: null, pageRef: null, questionId: gap.id }] },
  { round: 2, startedAt: ROUND_2, endedAt: null, step: 'judge', spent: spent(12, 84_000, 3), changes: [
    { kind: 'claim_changed', text: '轻土供不够，拦着能种的楼顶', why: '多了一个独立来源，也多了一个反对的', claim: claimRef(7, 2), pageRef: pageRef(5, 2), questionId: null },
    { kind: 'claim_changed', text: '水接不上，拦着能种的楼顶', why: '又有一家说楼顶接不上水', claim: claimRef(8, 2), pageRef: pageRef(7), questionId: null },
  ] },
];

export interface Demo { notice: string; now: string; rules: Rules; question: Question; questions: Question[]; sources: Source[]; claims: Claim[]; claimsBefore: Claim[]; pages: Page[]; rounds: Round[]; changes: StateChange[]; map: DriverMap; mapBefore: DriverMap }
/** Builds a fresh copy each time, so nobody can change the one everybody else reads. */
export function createDemo(): Demo {
  const questions = [topic, gap, nextQuestion], staleBasis = DEFAULT_RULES.staleBasis;
  const first = buildDriverMap({ question: topic, claims: claimsBefore, questions: [topic, gap], asOf: ROUND_1, round: 1, goBackTo: [], staleBasis });
  const second = buildDriverMap({ question: topic, claims, questions, previous: { claims: claimsBefore, questions: [topic, gap] }, asOf: NOW, round: 2, goBackTo: [], staleBasis });
  return structuredClone({
    notice: SYNTHETIC_NOTICE, now: NOW, rules: DEFAULT_RULES, question: topic, questions, sources, claims: [...claims, forecast, view, explanation, number], claimsBefore, pages: [soilPage, topicPage], rounds, changes,
    map: { ...second, goBackTo: momentsOfChange([first, second]) }, mapBefore: { ...first, goBackTo: momentsOfChange([first]) },
  });
}
