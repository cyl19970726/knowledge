import { confidenceOf } from './confidence.js';
import { buildDriverMap, momentsOfChange } from './map.js';
import { DEFAULT_RULES, PLACE_WHOLE, type Actor, type Cite, type Claim, type ClaimDraft, type ClaimRef, type DriverMap, type Endpoint, type FoundFor, type Page, type Placement, type Question, type Round, type Rules, type Source, type SourceFeatures, type StateChange, type Unfinished } from './schema.js';

/**
 * SYNTHETIC. The topic and every source, quotation, name, date and number below are made up for tests and for building the web.
 * None of it reports anything that happened, and it must never be loaded as knowledge.
 */
export const SYNTHETIC_NOTICE = 'synthetic: 示例，内容全是编的';

const uuid = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
const sha = (group: number, index: number) => `${group}${String(index).padStart(3, '0')}`.padStart(64, '0');
export const DEMO_SCOPE = Object.freeze({ projectId: 'synthetic-demo', spaceId: 'synthetic-rooftops' });
const writer: Actor = { principalId: 'demo-writer', kind: 'agent', model: 'demo-model-a' };
const reviewer: Actor = { principalId: 'demo-reviewer', kind: 'agent', model: 'demo-model-b' };
const person: Actor = { principalId: 'demo-person', kind: 'human', model: null };

/** Four rounds; the last one is still running. Everything a round learned, it learned at the same moment. */
const DAYS = ['2025-06-30', '2026-01-31', '2026-06-30', '2026-12-27'] as const;
const NOW_ROUND = DAYS.length;
const startOf = (round: number) => `${DAYS[round - 1]}T09:00:00+08:00`, learnedIn = (round: number) => `${DAYS[round - 1]}T09:40:00+08:00`, asOf = (round: number) => `${DAYS[round - 1]}T10:10:00+08:00`;

// ---------------------------------------------------------------- sources

type SourceInput = [title: string, publisher: string, day: string, kind: SourceFeatures['kind'], side: string | null, passages: Record<string, string>, untraced?: readonly string[]];
const SOURCES: Record<string, SourceInput> = {
  'survey-2025': ['屋顶种菜问卷', '调查小组庚', '2025-06-01', 'data', null, {
    p1: '八成人说，来种菜是因为看见别人收得多。', p2: '今年头五个月新开的菜园里，一半是一户先种起来的。', p3: '示例问卷，内容是编的。', p4: '收成好的那几栋，隔年旁边都新开了菜园。' }],
  'blog-2025': ['种了一季的账', '种菜人辛', '2025-05-10', 'commentary', null, {
    p1: '肯花钱，买好土好苗，收成自然就好。', p2: '借来的箱子装土深，种什么都长得好。', p3: '屋顶大一倍，菜明显多收一截。', p4: '我们这几栋，都是种菜的人自己张罗着开起来的。', p5: '菜一收得好，隔壁楼就来问怎么开。', p6: '看见我收得多，来跟着种的人也多了。' }],
  'rule-2025': ['楼顶放重物须知', '楼宇管理处己', '2025-10-01', 'original_document', null, {
    p1: '示例须知，内容是编的。', p2: '往楼顶放重物，要先算楼板受不受得住，算不过的不许用。', p3: '物业不放心的，可以先不开放屋顶，菜园等一等。' }],
  'paper-2025': ['签字卡住的屋顶', '晚报戊', '2025-12-01', 'report', null, {
    p1: '物业要每户都签字才开门，好几栋的菜园就停在这一步。', p2: '有几栋老楼的楼板没算过，屋顶一直空着。', p3: '屋顶用不上的几栋，菜园都没开成。' }],
  'survey-2026': ['屋顶种菜问卷，第二次', '调查小组庚', '2026-02-20', 'data', null, {
    p1: '收成好的地方还在多开菜园，只是没有去年多。', p2: '新来的人里，一半是借了箱子才开始种的。', p3: '一起种的人越多，每栋楼凑到的钱越多。', p4: '物业说，最怕的是漏水惹上官司。', p5: '没有屋顶可用的楼，一处菜园也没开成。' }],
  'notice-april': ['四月排工说明', '防水工队甲', '2026-04-02', 'original_document', '做防水的', {
    p1: '示例说明，内容是编的。', p2: '老楼的防水要多等几天，屋顶开工跟着晚一点。', p3: '没算过楼板的老楼，我们不上去做，屋顶也就用不了。', p4: '整修屋顶的活，多数是几户凑钱先付了定金。' }],
  'diary-april': ['四月日记', '种菜人癸', '2026-04-10', 'commentary', null, {
    p1: '鸟来得勤，叶子被啄掉不少，收成就少了。', p2: '菜收得再好，我们这一带也没有再多开一处。' }],
  'paper-may': ['漏水的官司多了一倍', '晚报戊', '2026-05-01', 'report', null, {
    p1: '示例报道，内容是编的。', p2: '楼下漏水告到法庭的，今年多了一倍。', p4: '官司一多，物业就更不放心，把通楼顶的门锁上了。' }],
  'brief-may': ['屋顶菜园半年看', '园艺小组丙', '2026-05-20', 'commentary', null, {
    p1: '谁能用的屋顶大，谁的菜就收得多。', p2: '菜收得好，菜园还会多开几处。', p3: '凑来的钱，大半花在整修屋顶上，能用的屋顶多了一批。', p4: '人多的楼，凑钱也快。', p5: '能用的屋顶多，菜园才开得快。', p6: '有现成的箱子可借，先来的是没种过菜的人。' }],
  'blog-june': ['又热闹起来了', '种菜人壬', '2026-06-15', 'commentary', null, {
    p1: '示例随笔，内容是编的。', p2: '那位达人说要上楼顶的那一周，好几栋也开始凑钱。文中没说两件事有关系。', p3: '上一回这么热闹，还是大家都在阳台种菜那几年；过了几年，才有人凑钱上楼顶。' }],
  'notice-october': ['十月排工说明', '防水工队甲', '2026-10-14', 'original_document', '做防水的', {
    p1: '示例说明，内容是编的。', p3: '今年能排的工已经排满了，没排上的屋顶开不了工。', p5: '再带的两支工队，明年三月底以前上工。' }],
  'news-november': ['屋顶等着开工', '街坊报乙', '2026-11-02', 'report', null, {
    p1: '示例报道，内容是编的。', p5: '新报名的屋顶，防水排到了明年春天，都还开不了工。', p8: '两处屋顶箱子都摆好了，水管没接上去，一直用不起来。' }, ['p5', 'p8']],
  'brief-november': ['防水还要排多久', '园艺小组丙', '2026-11-20', 'commentary', null, {
    p1: '示例简报，内容是编的。', p2: '再带出两支工队，防水很快就不用排，屋顶照样开工。' }],
  'water-december': ['楼顶接水说明', '供水站丁', '2026-12-05', 'original_document', '给楼顶供水的', {
    p1: '这一季申请接到楼顶的水管，只批了一部分，没批的屋顶先用不起来。' }],
  chat: ['一段聊天', '出题的人', '2026-12-26', 'conversation', null, { p1: '我觉得先把水接上去，再谈别的。' }],
};
const sourceRef = (name: string) => {
  const index = Object.keys(SOURCES).indexOf(name) + 1;
  return { ...DEMO_SCOPE, domain: 'source' as const, objectId: uuid(2, index), versionId: uuid(201, index), contentDigest: sha(2, index) };
};
const cite = (at: string): Cite => { const [name, passage] = at.split('#') as [string, string]; return { sourceRef: sourceRef(name), passage }; };
const sources = Object.entries(SOURCES).map(([name, [title, publisher, publishedAt, kind, side, passages, untraced = []]], index) => {
  const ref = sourceRef(name), model = { model: 'demo-model-a' };
  const source: Omit<Source, 'passages'> = {
    title,
    record: { ref, head: ref, sourceSchemaVersion: 'synthetic/1', sourceKind: 'synthetic', assertionKind: 'source_claim', sourceGroups: [], supersedes: null, receiptId: uuid(4, index + 1), actualCoverage: [],
      readability: { metadataVisible: true, contentReadable: true, anchorResolved: true, assurance: 'local_transaction', reasons: [] }, limitations: [SYNTHETIC_NOTICE] },
    features: { language: 'zh', publishedAt, publisher, fingerprint: sha(5, index + 1), kind, side, mentions: [],
      by: { language: 'program', publishedAt: 'program', publisher: 'program', fingerprint: 'program', kind: model, side: model, mentions: model } },
  };
  return { ...source, name, passages: Object.entries(passages).map(([id, text]) => ({ id, text, heardFrom: untraced.includes(id) ? null : { name: publisher } })) };
});

// ---------------------------------------------------------------- claims

const TOPIC = '屋顶菜园';
/** Things with a page, in the order of their page numbers. One thing on the map has none. */
const PAGES = [TOPIC, '收成', '种菜的人', '改造的钱', '能用的屋顶', '共享的种植箱', '楼板承重', '物业的顾虑', '漏水的官司', '防水层', '楼顶的水', '上一轮阳台种菜热', '鸟来啄', '城市屋顶菜园往哪走', '城市屋顶菜园的报告'];
const pageRef = (name: string) => { const index = PAGES.indexOf(name) + 1; return { ...DEMO_SCOPE, domain: 'knowledge' as const, objectId: uuid(1, index), versionId: uuid(101, index), contentDigest: sha(1, index) }; };
const thing = (name: string): Endpoint => ({ name, pageRef: PAGES.includes(name) ? pageRef(name) : null });

interface Script {
  /** `name/version`: two entries with one name are two versions of one claim. */
  key: string; round: number; text: string; kind?: Claim['kind'];
  line?: [from: string, direction: 'pushes' | 'holds_back' | 'moves_together' | 'comes_before', to: string, weight: 1 | 2 | 3];
  supports: string[]; opposes?: string[]; stated?: string; because?: string[]; scope: string | null;
  replaces?: [key: string, why: NonNullable<Claim['replacedWhy']>];
  /** The round in which somebody had to look at it again. */
  reviewIn?: number;
  /** For a view: who said it, and where. */
  said?: [by: string, at: string];
  body?: Partial<Pick<ClaimDraft, 'forecast' | 'number' | 'angles'>> & { happened?: ClaimDraft['times']['happened']; due?: string };
}
const SCRIPT: Script[] = [
  { key: 'harvest-topic/1', round: 1, text: '收成每好一截，菜园就多开一批。', line: ['收成', 'pushes', TOPIC, 3], scope: '全城', supports: ['survey-2025#p4', 'blog-2025#p5'], stated: 'survey-2025#p4' },
  { key: 'harvest-topic/2', round: 3, text: '收成好还在推着菜园多起来，力气比去年小了。', line: ['收成', 'pushes', TOPIC, 2], scope: '全城', supports: ['survey-2026#p1', 'brief-may#p2'], opposes: ['diary-april#p2'], stated: 'survey-2026#p1', replaces: ['harvest-topic/1', 'has_changed'] },
  { key: 'growers-topic/1', round: 1, text: '种菜的人变多，带着更多楼也开起来。', line: ['种菜的人', 'pushes', TOPIC, 1], scope: '受访的楼', supports: ['blog-2025#p4', 'survey-2025#p2'], stated: 'blog-2025#p4' },
  { key: 'boxes-harvest/1', round: 1, text: '借来的箱子好，推着收成变好。', line: ['共享的种植箱', 'pushes', '收成', 2], scope: '几处试点', supports: ['blog-2025#p2'], stated: 'blog-2025#p2' },
  { key: 'boxes-growers/1', round: 3, text: '箱子能借，先带来的是新种菜的人。', line: ['共享的种植箱', 'pushes', '种菜的人', 1], scope: '几处试点', supports: ['brief-may#p6', 'survey-2026#p2'], stated: 'brief-may#p6', replaces: ['boxes-harvest/1', 'was_wrong'] },
  { key: 'money-harvest/1', round: 1, text: '钱花得多，菜就收得好。', line: ['改造的钱', 'pushes', '收成', 3], scope: '全城', supports: ['blog-2025#p1'], stated: 'blog-2025#p1' },
  { key: 'money-roof/1', round: 3, text: '凑来的钱先花在整修上，能用的屋顶就多了。', line: ['改造的钱', 'pushes', '能用的屋顶', 3], scope: '全城', supports: ['brief-may#p3', 'notice-april#p4'], stated: 'brief-may#p3', replaces: ['money-harvest/1', 'was_wrong'] },
  { key: 'roof-harvest/1', round: 1, text: '屋顶大，收成就好一截。', line: ['能用的屋顶', 'pushes', '收成', 2], scope: '一户的试种', supports: ['blog-2025#p3'], stated: 'blog-2025#p3' },
  { key: 'roof-harvest/2', round: 3, text: '谁能用的屋顶大，谁的菜就收得多。', line: ['能用的屋顶', 'pushes', '收成', 3], scope: '几个大院', supports: ['brief-may#p1', 'blog-2025#p3'], stated: 'brief-may#p1', replaces: ['roof-harvest/1', 'has_changed'] },
  { key: 'harvest-growers/1', round: 1, text: '菜收得越多，来种的人越多。', line: ['收成', 'pushes', '种菜的人', 2], scope: '受访的楼', supports: ['survey-2025#p1', 'blog-2025#p6'], stated: 'survey-2025#p1' },
  { key: 'roof-topic/1', round: 2, text: '有没有屋顶用，开始决定菜园开不开得成。', line: ['能用的屋顶', 'pushes', TOPIC, 2], scope: '几栋老楼', supports: ['paper-2025#p3'], stated: 'paper-2025#p3' },
  { key: 'roof-topic/2', round: 3, text: '能用的屋顶够不够，决定菜园开得多快。', line: ['能用的屋顶', 'pushes', TOPIC, 3], scope: '全城', supports: ['brief-may#p5', 'survey-2026#p5', 'paper-2025#p3'], stated: 'brief-may#p5', replaces: ['roof-topic/1', 'has_changed'] },
  { key: 'load-roof/1', round: 2, text: '放重物要先算楼板，拦着一些老楼用上屋顶。', line: ['楼板承重', 'holds_back', '能用的屋顶', 2], scope: '老楼', supports: ['rule-2025#p2', 'paper-2025#p2'], stated: 'rule-2025#p2' },
  { key: 'load-roof/2', round: 3, text: '放重物要先算楼板，拦着一些老楼用上屋顶。', line: ['楼板承重', 'holds_back', '能用的屋顶', 2], scope: '老楼', supports: ['rule-2025#p2', 'paper-2025#p2', 'notice-april#p3'], stated: 'rule-2025#p2', replaces: ['load-roof/1', 'more_support'] },
  { key: 'worry-topic/1', round: 2, text: '物业怕出事，拦着菜园往更多楼里开。', line: ['物业的顾虑', 'holds_back', TOPIC, 2], scope: '全城', supports: ['paper-2025#p1', 'rule-2025#p3'], stated: 'rule-2025#p3' },
  { key: 'suits-worry/1', round: 3, text: '漏水的官司一多，物业就更不放心。', line: ['漏水的官司', 'pushes', '物业的顾虑', 2], scope: '全城', supports: ['paper-may#p4', 'survey-2026#p4'], stated: 'paper-may#p4' },
  { key: 'growers-money/1', round: 3, text: '一起种的人多了，又有人接着凑钱。', line: ['种菜的人', 'pushes', '改造的钱', 2], scope: '受访的楼', supports: ['survey-2026#p3', 'brief-may#p4'], stated: 'survey-2026#p3' },
  { key: 'seal-roof/1', round: 3, text: '防水有点排队，稍微拖慢屋顶开工。', line: ['防水层', 'holds_back', '能用的屋顶', 1], scope: '老楼', supports: ['notice-april#p2'], stated: 'notice-april#p2' },
  { key: 'seal-roof/2', round: 4, text: '防水排不上，拦着屋顶开工。', line: ['防水层', 'holds_back', '能用的屋顶', 3], scope: '全城', supports: ['notice-october#p3', 'news-november#p5'], opposes: ['brief-november#p2'], stated: 'notice-october#p3', replaces: ['seal-roof/1', 'has_changed'] },
  { key: 'water-roof/1', round: 4, text: '水接不上去，屋顶就用不起来。', line: ['楼顶的水', 'holds_back', '能用的屋顶', 3], scope: '两个街区', supports: ['water-december#p1', 'news-november#p8'], stated: 'water-december#p1' },
  { key: 'balcony-money/1', round: 3, text: '阳台种菜的热闹过了几年，凑钱上楼顶才多起来。', line: ['上一轮阳台种菜热', 'comes_before', '改造的钱', 1], scope: '一座城', supports: ['blog-june#p3'] },
  { key: 'star-money/1', round: 3, text: '那位达人的动向，和凑钱一起动。', line: ['园艺达人的动向', 'moves_together', '改造的钱', 1], scope: '三栋楼', supports: ['blog-june#p2'] },
  { key: 'birds-harvest/1', round: 3, text: '鸟来得勤，收成就少一点。', line: ['鸟来啄', 'holds_back', '收成', 1], scope: '三块屋顶', supports: ['diary-april#p1'], stated: 'diary-april#p1', reviewIn: 4 },
  { key: 'crew-forecast/1', round: 4, kind: 'forecast', text: '防水工队甲说，再带的两支工队明年三月底以前上工。', scope: '防水工队甲一家', supports: ['notice-october#p5'], because: ['seal-roof/2'],
    body: { due: '2027-03-31', angles: [pageRef('防水层')], forecast: { lookAt: '新工队第一次上工', where: '防水工队甲的排工说明', countsAsTrue: '说明里写明两支新工队已经上工', countsAsFalse: '到期没有这样的说明，或者说明写了推迟', saidBy: '防水工队甲', saidOdds: null, ourOdds: { value: 0.6, model: 'demo-model-a' } } } },
  { key: 'water-view/1', round: 4, kind: 'view', text: '出题的人认为，先把水接上去，再谈别的。', scope: null, supports: [], said: ['出题的人', 'chat#p1'], body: { angles: [pageRef('楼顶的水')] } },
  // Nobody wrote this sentence in a source: it leans on other claims, and those lead back to passages.
  { key: 'topic-answer/1', round: 4, kind: 'explanation', text: '眼下最拦着菜园的，是能用的屋顶不够；屋顶又被防水和水拦着。', scope: '示例里的这几栋', supports: [], because: ['roof-topic/2', 'seal-roof/2', 'water-roof/1'],
    body: { happened: { from: '2026-10-14', to: null } } },
  // The survey does not say how it counted, so this number may not be compared or leaned on.
  { key: 'first-growers/1', round: 1, kind: 'number', text: '今年头五个月新开的菜园里，一半是一户先种起来的。', scope: '受访的楼', supports: ['survey-2025#p2'],
    body: { happened: { from: '2025-01-01', to: '2025-05-31' }, angles: [pageRef('种菜的人')], number: { value: 50, unit: '%', of: '新开的菜园里，由一户先种起来的', period: { from: '2025-01-01', to: '2025-05-31' }, howCounted: null } } },
];
const claimNames = [...new Set(SCRIPT.map(item => item.key.split('/')[0]!))];
const claimRef = (key: string): ClaimRef => { const [name, version] = key.split('/') as [string, string]; const index = claimNames.indexOf(name) + 1; return { id: uuid(3, index), version: uuid(300 + Number(version), index) }; };
const scriptOf = (key: string) => SCRIPT.find(item => item.key === key)!;

/** Every passage a claim rests on; an explanation or a forecast rests on those of the claims under it as well. */
const passagesOf = (item: Script): string[] => [...item.supports, ...(item.because ?? []).flatMap(key => passagesOf(scriptOf(key)))];
function countSources(item: Script) {
  const traced = new Set<string>(), firstHand = new Set<string>(); let untraced = 0;
  for (const at of passagesOf(item)) {
    const [name, passage] = at.split('#') as [string, string], [, publisher, , kind, , , unknown = []] = SOURCES[name]!;
    if (unknown.includes(passage)) { untraced = 1; continue; }
    traced.add(publisher);
    if (kind === 'original_document' || kind === 'data') firstHand.add(publisher);
  }
  return { traced: traced.size, firstHand: firstHand.size, independent: traced.size + untraced };
}
function confidence(item: Script): Claim['confidence'] {
  if (item.kind === 'forecast' || item.kind === 'view') return null;
  const { traced, firstHand } = countSources(item), leansOn = item.kind === 'explanation' ? item.because!.map(key => confidence(scriptOf(key))) : [];
  return confidenceOf({ traced, firstHand, opposition: item.opposes ? 'noted' : 'none', rivalsAgree: false, expired: false, searchedAgainst: false, leansOn }, DEFAULT_RULES.confidence);
}
const successorOf = (item: Script, round: number) => SCRIPT.find(other => other.replaces?.[0] === item.key && other.round <= round);
const stateIn = (item: Script, round: number): Claim['state'] => successorOf(item, round) ? 'replaced' : item.reviewIn !== undefined && item.reviewIn <= round ? 'needs_review' : item.opposes ? 'contested' : 'standing';

/** One claim as a reader saw it at the end of that round. */
function claimIn(item: Script, round: number): Claim {
  const next = successorOf(item, round), { happened = null, due = null, angles = [], ...body } = item.body ?? {};
  const published = [...item.supports, ...(item.said ? [item.said[1]] : [])].map(at => SOURCES[at.split('#')[0]!]![2]).sort().at(-1) ?? null;
  return {
    ...claimRef(item.key), text: item.text, kind: item.kind ?? 'drives', ...body,
    ...(item.line && { drives: { from: thing(item.line[0]), direction: item.line[1], to: thing(item.line[2]), weight: item.line[3], statedIn: item.stated ? [cite(item.stated)] : null } }),
    ...(item.said && { view: { saidBy: item.said[0], saidIn: cite(item.said[1]) } }),
    times: { happened, published, learned: learnedIn(item.round), due },
    supports: item.supports.map(cite), opposes: (item.opposes ?? []).map(cite), because: (item.because ?? []).map(claimRef), angles, scope: item.scope,
    replaces: item.replaces ? { claim: claimRef(item.replaces[0]), why: item.replaces[1] } : null, proposedBy: writer,
    independent: countSources(item).independent, searchedAgainst: null, confidence: confidence(item), state: stateIn(item, round),
    replacedBy: next ? claimRef(next.key) : null, replacedWhy: next?.replaces![1] ?? null, reviewedBy: reviewer, judgedBy: null,
  };
}
/** Where two of the lines that point at the topic land in it, said apart from what their sources call it: one in the whole of it, one in a part. */
const PLACED: [key: string, round: number, where: string, what: string, cause: string][] = [
  ['worry-topic/1', 2, PLACE_WHOLE, '更多楼开不了', '物业怕出事'], ['growers-topic/1', 4, '受访的楼', '更多楼也开起来', '种的人多了'],
];
const placementsIn = (round: number) => PLACED.filter(item => item[1] <= round).map(([key, at, where, what, cause]): Placement =>
  ({ claim: claimRef(key), questionId: uuid(6, 1), lands: true, where, spot: false, called: null, what, cause, sure: true, by: writer, reviewedBy: reviewer, wrong: null, at: learnedIn(at) }));
const claimsIn = (round: number) => SCRIPT.filter(item => item.round <= round).map(item => claimIn(item, round));
/** The claims that lean on one passage now. */
const leaningOn = (at: string): ClaimRef[] => SCRIPT.filter(item => item.supports.includes(at) && stateIn(item, NOW_ROUND) !== 'replaced').map(item => claimRef(item.key));

// ---------------------------------------------------------------- questions, pages, rounds

const topic: Question = { id: uuid(6, 1), text: '城市屋顶菜园往哪走', parent: null, pageRef: pageRef('城市屋顶菜园往哪走'), about: [thing(TOPIC)], wrongClaim: null, cameFrom: null, from: 'person', lane: 'person', impact: 3, uncertainty: 2, costEstimate: 40, state: 'digesting', why: '人给的选题', proposedBy: person, reviewedBy: null, lease: null, createdAt: startOf(1) };
const gap: Question = { id: uuid(6, 2), text: '楼顶的水谁来接？', parent: topic.id, pageRef: null, about: [thing('楼顶的水')], wrongClaim: null, cameFrom: null, from: 'empty_cell', lane: 'self', impact: 3, uncertainty: 3, costEstimate: 8, state: 'waiting', why: '两份原文都说水没接上，没有一份说谁来接、要等多久。', proposedBy: writer, reviewedBy: reviewer, lease: null, createdAt: learnedIn(4) };
const dispute: Question = { id: uuid(6, 3), text: '再带出两支工队，防水还要不要排？', parent: topic.id, pageRef: null, about: [thing('防水层')], wrongClaim: null, cameFrom: null, from: 'disputed', lane: 'fix', impact: 3, uncertainty: 2, costEstimate: 6, state: 'waiting', why: '一家说排满了，一家说很快就不用排。', proposedBy: writer, reviewedBy: reviewer, lease: null, createdAt: learnedIn(4) };
const questionsIn = (round: number) => round < 4 ? [topic] : [topic, gap, dispute];

const published = (ref: Page['pageRef']): Pick<Page, 'pageRef' | 'needsReview' | 'legacy' | 'status' | 'publishedAt' | 'asOf'> => ({
  pageRef: ref, needsReview: [], legacy: null, publishedAt: learnedIn(4), asOf: null,
  status: { current: true, currentRef: ref, published: true, reviewDecision: 'approved_for_purpose', policyVersion: 'synthetic/1', validity: { valid: true, issues: [], checkedAt: asOf(4), reviewDueAt: null }, purpose: { requested: 'exploration_reading', admitted: true, reasons: [] }, contentSupported: true, historicalAt: null },
});
const pages: Page[] = [{
  ...published(pageRef('防水层')), kind: 'concept', title: '防水层', identity: { key: '防水层', aliases: ['楼顶防水'] }, now: ['s1'],
  sentences: [
    { id: 's1', text: '防水排不上，正拦着屋顶开工。', cites: [], claim: claimRef('seal-roof/2') },
    { id: 's2', text: '防水工队甲说，今年能排的工已经排满。', cites: [cite('notice-october#p3')], claim: null },
    { id: 's3', text: '新报名的屋顶，防水排到了明年春天。', cites: [cite('news-november#p5')], claim: null },
    { id: 's4', text: '也有不同的说法：再带出两支工队，很快就不用排。', cites: [cite('brief-november#p2')], claim: null },
  ],
  sections: [], unknowns: [{ text: dispute.text, questionId: dispute.id }], answer: null,
}, {
  ...published(pageRef(topic.text)), kind: 'question', title: topic.text, identity: { key: topic.text, aliases: [] }, now: ['s1'],
  sentences: [
    { id: 's1', text: '眼下最拦着的是能用的屋顶不够，屋顶又被防水和水拦着。', cites: [], claim: claimRef('topic-answer/1') },
    { id: 's2', text: '物业的顾虑也在拦着。', cites: [], claim: claimRef('worry-topic/1') },
  ],
  sections: [], unknowns: [{ text: gap.text, questionId: gap.id }], answer: claimRef('topic-answer/1'),
}, {
  ...published(pageRef('城市屋顶菜园的报告')), kind: 'report', title: '城市屋顶菜园的报告', identity: { key: '城市屋顶菜园的报告', aliases: [] }, now: ['s1', 's2'],
  sentences: [
    { id: 's1', text: '合起来看，眼下最拦着菜园的，是能用的屋顶不够。', cites: [], claim: claimRef('topic-answer/1') },
    { id: 's2', text: '防水排不上，是屋顶不够的一头。', cites: [], claim: claimRef('seal-roof/2') },
    { id: 's3', text: '收成好还在推着菜园多起来，力气比去年小了。', cites: [], claim: claimRef('harvest-topic/2') },
    { id: 's4', text: '水接不上去，屋顶就用不起来。', cites: [], claim: claimRef('water-roof/1') },
    { id: 's5', text: '物业怕出事，拦着菜园往更多楼里开。', cites: [], claim: claimRef('worry-topic/1') },
    { id: 's6', text: '园艺小组丙说，再带出两支工队，很快就不用排防水。', cites: [cite('brief-november#p2')], claim: null },
  ],
  sections: [{ title: '什么推着它', sentences: ['s3'] }, { title: '什么拦着它', sentences: ['s4', 's5'] }, { title: '谁不同意', sentences: ['s6'] }],
  unknowns: [{ text: gap.text, questionId: gap.id }], answer: null,
}];

const spent = (calls: number, tokens: number, amount: number): Round['spent'] => ({ modelCalls: { state: 'known', value: calls }, tokens: { state: 'known', value: tokens }, money: { state: 'known', amount, currency: 'CNY', source: SYNTHETIC_NOTICE } });
const change = (kind: 'claim_added' | 'claim_changed' | 'claim_needs_review', key: string, why: string): Round['changes'][number] =>
  ({ kind, text: scriptOf(key).text, why, claim: claimRef(key), pageRef: thing(scriptOf(key).line![0]).pageRef, questionId: topic.id });
const ended = (round: number): Pick<Round, 'round' | 'startedAt' | 'endedAt' | 'step'> => ({ round, startedAt: startOf(round), endedAt: asOf(round), step: null });
const rounds: Round[] = [
  { ...ended(1), spent: spent(31, 210_000, 9), changes: [change('claim_added', 'harvest-topic/1', '问卷和种菜的人都这么说。')] },
  { ...ended(2), spent: spent(18, 120_000, 5), changes: [change('claim_added', 'worry-topic/1', '物业开始要签字，这一头也在拦。')] },
  { ...ended(3), spent: spent(36, 240_000, 11), changes: [change('claim_changed', 'harvest-topic/2', '新的问卷说，多开的没有去年多。'), change('claim_changed', 'money-roof/1', '原来以为钱直接换来收成，其实先花在屋顶上。')] },
  { ...ended(4), endedAt: null, step: 'judge', spent: spent(12, 84_000, 4), changes: [
    change('claim_changed', 'seal-roof/2', '多了一个独立来源，也多了一个反对的。'), change('claim_added', 'water-roof/1', '以前没人查过水，这一圈两份原文都提到。'),
    change('claim_needs_review', 'birds-harvest/1', '只有一份日记说过，半年没有人再看。'), { kind: 'question_added', text: gap.text, why: gap.why, claim: null, pageRef: null, questionId: gap.id },
  ] },
];
/** One source is being read in the round that is still running, and one was given up. */
const unfinished: Unfinished = { count: 2, items: [
  { job: uuid(9, 2), sourceRef: sourceRef('chat'), state: 'failed', why: 'needs_person', reason: 'MODEL_DISCLOSURE_FORBIDDEN' },
  { job: uuid(9, 1), sourceRef: sourceRef('water-december'), state: 'running', why: 'being_done', reason: null },
] };
/** One line for each time the state of a claim moved, oldest first. */
const changes = DAYS.flatMap((_, index) => SCRIPT.flatMap((item): StateChange[] => {
  const round = index + 1, was = item.round < round ? stateIn(item, round - 1) : null, now = item.round <= round ? stateIn(item, round) : null, next = successorOf(item, round);
  if (now === null || was === now) return [];
  return [{ claim: claimRef(item.key), from: was, to: now, at: learnedIn(round), because: next ? { claim: claimRef(next.key) } : now === 'contested' ? { sourceRef: cite(item.opposes![0]!).sourceRef } : null }];
}));

/** What a reader saw at the end of one round: the claims in force then, where they land, the questions, and the map. */
export interface DemoMoment { round: number; asOf: string; claims: Claim[]; placements: Placement[]; questions: Question[]; map: DriverMap }
export interface Demo {
  notice: string; now: string; rules: Rules; question: Question; questions: Question[]; sources: Source[];
  /** Every version of every claim, in the state it has now. */
  claims: Claim[];
  /** All of them were taken in for the one topic there is. */
  foundFor: FoundFor[];
  pages: Page[]; rounds: Round[]; unfinished: Unfinished; changes: StateChange[]; map: DriverMap;
  /** One for each round, oldest first. The last one is now, and its map is `map`. */
  moments: DemoMoment[];
}
/** Builds a fresh copy each time, so nobody can change the one everybody else reads. */
export function createDemo(): Demo {
  const rules: Rules = { ...DEFAULT_RULES, limits: { ...DEFAULT_RULES.limits, moneyPerDay: { amount: 30, currency: 'CNY' } } };
  const moments: DemoMoment[] = [];
  for (let round = 1; round <= NOW_ROUND; round++) {
    const claims = claimsIn(round).filter(claim => claim.state !== 'replaced'), placements = placementsIn(round), questions = questionsIn(round);
    const input = { question: topic, claims, placements, questions, previous: moments.at(-1) ?? null, asOf: asOf(round), round, staleBasis: rules.staleBasis };
    const goBackTo = momentsOfChange([...moments.map(moment => moment.map), buildDriverMap({ ...input, goBackTo: [] })]);
    moments.push({ round, asOf: asOf(round), claims, placements, questions, map: buildDriverMap({ ...input, goBackTo }) });
  }
  return structuredClone({ notice: SYNTHETIC_NOTICE, now: asOf(NOW_ROUND), rules, question: topic, questions: questionsIn(NOW_ROUND),
    sources: sources.map(({ name, passages, ...source }) => ({ ...source, passages: passages.map(passage => ({ ...passage, leanedOnBy: leaningOn(`${name}#${passage.id}`) })) })), claims: claimsIn(NOW_ROUND), foundFor: SCRIPT.map(({ key }) => ({ claim: claimRef(key), questionId: topic.id })), pages, rounds, unfinished, changes, map: moments.at(-1)!.map, moments });
}
