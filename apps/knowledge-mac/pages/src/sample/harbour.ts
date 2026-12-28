// SYNTHETIC. The harbour, its four landings and every source, sentence, name, day and number here are made up. None of it reports anything that happened,
// and it must never be loaded as knowledge. This topic has an answer, and its lines are told where in the topic they land.
import { buildDriverMap, confidenceOf, DEFAULT_RULES, type Actor, type Chain, type Cite, type Claim, type Conclusion, type Endpoint, type FoundFor, type Placement, type Question, type Round, type Source } from '@commerce/knowledge-contracts/v2';
import { DEMO_SCOPE, SYNTHETIC_NOTICE } from '@commerce/knowledge-contracts/v2/demo';

const uuid = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`, sha = (group: number, index: number) => `${group}${String(index).padStart(3, '0')}`.padStart(64, '0');
const writer: Actor = { principalId: 'sample-writer', kind: 'agent', model: 'sample-model-a' }, reviewer: Actor = { principalId: 'sample-reviewer', kind: 'agent', model: 'sample-model-b' }, person: Actor = { principalId: 'sample-person', kind: 'human', model: null };
/** Everything a round learned, it learned at the same moment. The last round is still running. */
const DAYS = ['2026-12-10', '2026-12-18', '2026-12-26'], at = (round: number, hour: string) => `${DAYS[round - 1]}T${hour}:00+08:00`, NOW = '2026-12-27T09:00:00+08:00';
/** When the reader of the sample last looked. */
export const LAST_LOOKED = '2026-12-20T09:00:00+08:00';

const SOURCES: Record<string, [title: string, publisher: string, day: string, kind: Source['features']['kind'], passages: string[]]> = {
  monthly: ['十月航班月报', '青石港航运处', '2026-11-05', 'data', [
    '示例月报，内容是编的。四处渡口合在一起算，一趟来回记作两班。', '今年停开的班次比去年多。多停的这些里，值班簿上写着“船坏了没人修”的占六成，其余四成写的原因各不相同。',
    '年底前的船票，到 10 月最后一天为止，85% 已经卖出去了。', '来坐船的人比去年多了一成。从下个月起，票价涨 2 元。']],
  dock: ['修船排期表', '南坞修船厂', '2026-10-20', 'data', ['示例排期表，内容是编的。', '坞里现在排着六条船，都等同一位师傅。最早的一条，下个月才能动工。', '今年收过两位学徒，都没有留下来。']],
  village: ['霜汀村议事记录', '霜汀村', '2026-09-18', 'conversation', ['示例记录，内容是编的。', '船家说，村口那处小码头冬天会结冰，新船推到明年开春再开。', '老船工不同意：往年结冰也照开，今年是没有人肯值早班。']],
  dongwan: ['早票停卖公告', '东湾渡口', '2026-07-03', 'original_document', ['示例公告，内容是编的。', '连日等雾，头班船开不准，7 月起先不卖早票，已经买了的可以退。', '哪天恢复，另行通知。']],
  shiqiao: ['大浪天放船办法', '石桥码头', '2026-04-12', 'original_document', ['示例办法，内容是编的。', '浪高过 1.5 米的日子，不再一齐放船，按登记的先后分批走，一批三条。', '没轮上的等下一批，或者改到第二天。']],
  evening: ['石桥又排起长队', '海湾晚报', '2026-03-09', 'report', ['示例报道，内容是编的。', '等船的人说，石桥码头一遇大浪就全停。']],
  audit: ['青石港航运年审', '港务审计组', '2025-11-18', 'report', [
    '示例年审，内容是编的。本年审看的是北滩、东湾、石桥、霜汀四处渡口从 2024 年 10 月到 2025 年 9 月的值班簿、公告和来往信件，没有逐船核对。',
    '四处渡口一年里一共排了 5,200 班。实际开出多少班，各渡口记法不同，有的把晚开也记成准点，所以这一份不给总的准点率。',
    '港区的雾多在清晨。值班簿上写着“等雾”的日子，北滩最多，东湾第二，石桥和霜汀只有零星几天。',
    '北滩渡口 2025 年 3 月来信说明：往后头班船要等雾散了才放，预计比以往晚 2 小时。信里没有写哪一天改回来。',
    '有乘客说，等不及就改走公路。审计组没有车票的数字，说不清改走的有多少人。',
    '从来信的写法看，渡口也可以因为航标灯不够亮，把船再往后推。这是审计组的理解，渡口没有明说。',
    '2024 年底停航过一阵。那时哪些班次真的取消了，哪些只是改了时间，簿子上没有分开记。',
    '建议四处渡口用同一种办法记晚开，并且把等雾和等灯分开写，下一次年审才好放在一起比。']],
  fogdays: ['三年雾日记录', '鸥岛气象站', '2025-02-14', 'data', ['示例记录，内容是编的。', '近三年清晨的雾，散得一年比一年晚：第一年平均 7 点，第三年平均 9 点。']],
};
const names = Object.keys(SOURCES), sourceRef = (name: string) => { const index = names.indexOf(name) + 1; return { ...DEMO_SCOPE, domain: 'source' as const, objectId: uuid(12, index), versionId: uuid(1201, index), contentDigest: sha(12, index) }; };
const cite = (value: string): Cite => { const [name, passage] = value.split('#') as [string, string]; return { sourceRef: sourceRef(name), passage }; };
const pageRef = (index: number) => ({ ...DEMO_SCOPE, domain: 'knowledge' as const, objectId: uuid(11, index), versionId: uuid(1101, index), contentDigest: sha(11, index) });

const ABOUT = '青石港的渡船', FOG = '清晨的雾散得越来越晚', BEITAN = '北滩渡口头班船的开船时间', DONGWAN = '东湾渡口的早票', SHIQIAO = '石桥码头的放船办法';
/** The one place of the sample that has a page, so that a view may say it is about it. */
const BEITAN_PAGE = pageRef(1);
type Script = { /** `name/version` */ key: string; round: number; text: string; supports: string[]; opposes?: string[]; replaces?: [key: string, why: NonNullable<Claim['replacedWhy']>]; scope?: string;
  line?: [from: string, direction: 'pushes' | 'holds_back', to: string, weight: 1 | 2 | 3]; /** Where in the topic it lands, what became of the place, and what to call the cause. `spot`: it is only one of the landings there. */ lands?: [place: string, what: string, short: string]; spot?: true;
  number?: [percent: number, of: string]; view?: [by: string, at: string]; /** Which question it was found for, where that is one of the smaller ones. */ found?: number;
  /** What several of the others come to when they are put together, and what whoever did it owns up to. */ joins?: { of: string[]; inferred: string | null; careful: string | null; fallsIf: string } };
const SCRIPT: Script[] = [
  { key: 'shiqiao/1', round: 1, text: '石桥码头一遇大浪就全停。', supports: ['evening#p2'], line: ['大浪', 'holds_back', SHIQIAO, 2] },
  { key: 'sold/1', round: 1, text: '年底前的船票，85% 已经卖出去了。', supports: ['monthly#p3'], number: [85, '已经卖出去'] },
  // Nobody has said yet whether this lands on the topic, and its names do not lead there.
  { key: 'price/1', round: 1, text: '来坐船的人多了一成，推着票价下个月涨 2 元。', supports: ['monthly#p4'], line: ['来坐船的人多了一成', 'pushes', '下个月的票价', 1] },
  { key: 'lamp/1', round: 1, text: '渡口看来也可以因为航标灯不够亮，把船再往后推。', supports: [], view: ['港务审计组', 'audit#p6'] },
  { key: 'shiqiao/2', round: 2, text: '浪高过 1.5 米的日子，石桥码头分批放船，一批三条。', supports: ['shiqiao#p2'], line: ['大浪', 'holds_back', SHIQIAO, 2], lands: ['石桥', '分批放船', '浪太高'], replaces: ['shiqiao/1', 'was_wrong'] },
  { key: 'shuangting/1', round: 2, text: '霜汀村口那处小码头冬天结冰，新船推到明年开春再开。', supports: ['village#p2'], opposes: ['village#p3'], line: ['冬天结冰', 'holds_back', '霜汀村口小码头的新船', 1], lands: ['霜汀', '推到明年开春', '冬天结冰'], spot: true },
  { key: 'dock/1', round: 2, text: '六条船排队等同一位师傅，拖停了一批。', supports: ['dock#p2'], line: ['会修船的师傅只有一位', 'holds_back', '坞里等修的六条船', 2], lands: ['今年多停的', '六条船等一位师傅', '没人修船'] },
  // Neither the map nor the answer names this one: that it was found for a smaller question of the topic is all that ties it to it.
  { key: 'fog/1', round: 2, text: '近三年清晨的雾，散得一年比一年晚。', supports: ['fogdays#p2'], found: 6 },
  { key: 'dongwan/1', round: 3, text: '东湾渡口连日等雾，头班船开不准，7 月起停卖过早票。', supports: ['dongwan#p2'], line: [FOG, 'holds_back', DONGWAN, 3], lands: ['东湾', '一度停卖早票', '雾散得晚'] },
  { key: 'beitan/1', round: 3, text: '北滩渡口 2025 年 3 月写信：以后头班船等雾散了再放，比以前晚 2 小时。', supports: ['audit#p4'], line: [FOG, 'holds_back', BEITAN, 3], lands: ['北滩', '头班晚 2 小时', '雾散得晚'] },
  { key: 'broken/1', round: 3, text: '今年多停的班次，10 班里 6 班是船坏了没人修。', supports: ['monthly#p2'], number: [60, '因为船坏了没人修'] },
  { key: 'late/1', round: 3, text: '天气只让船晚开，停下的多是没人修', supports: [], joins: { of: ['beitan/1', 'shiqiao/2', 'broken/1'], inferred: '“天气管晚开，人手管停开”，没有哪份这么说过。', careful: '月报是四处渡口合在一起算的，北滩那封信只说北滩。', fallsIf: '查到多停的班次里，因为天气停的比船坏的还多。' } },
  { key: 'later/1', round: 3, text: '雾散得一年比一年晚，头班还会接着往后推', supports: [], joins: { of: ['fog/1', 'beitan/1', 'dongwan/1'], inferred: '气象站只记了雾，没有说到船。', careful: '雾日记到 2024 年为止，后来怎么样没有数。', fallsIf: '查到今年清晨的雾散得比去年早，或者北滩把头班改回了原来的时间。' } },
  { key: 'hands/1', round: 3, text: '缺的不是船，是会修船的人', supports: [], joins: { of: ['dock/1', 'broken/1'], inferred: null, careful: '排期表只说南坞一家。', fallsIf: '查到坞里等着的船，多半是在等零件。' } },
];
const claimNames = [...new Set(SCRIPT.map(item => item.key.split('/')[0]!))], claimRef = (key: string) => { const [name, version] = key.split('/') as [string, string], index = claimNames.indexOf(name) + 1; return { id: uuid(13, index), version: uuid(1300 + Number(version), index) }; };
const end = (name: string): Endpoint => ({ name, pageRef: name === BEITAN ? BEITAN_PAGE : null });
const claims = SCRIPT.map((item): Claim => {
  const next = SCRIPT.find(other => other.replaces?.[0] === item.key), quoted = [...new Set([...item.supports, ...item.view ? [item.view[1]] : [], ...(item.joins?.of ?? []).flatMap(key => SCRIPT.find(other => other.key === key)!.supports)].map(value => value.split('#')[0]!))].map(value => SOURCES[value]!), firstHand = quoted.filter(([, , , kind]) => kind === 'original_document' || kind === 'data').length;
  return {
    ...claimRef(item.key), text: item.text, kind: item.joins ? 'explanation' : item.line ? 'drives' : item.number ? 'number' : item.view ? 'view' : 'fact',
    ...item.line && { drives: { from: end(item.line[0]), direction: item.line[1], to: end(item.line[2]), weight: item.line[3], statedIn: [cite(item.supports[0]!)] } },
    ...item.number && { number: { value: item.number[0], unit: '%', of: item.number[1], period: { from: '2026-01-01', to: '2026-10-31' }, howCounted: '数值班簿上写的原因' } }, ...item.joins && { reasoning: { inferred: item.joins.inferred, careful: item.joins.careful, fallsIf: item.joins.fallsIf } }, ...item.view && { view: { saidBy: item.view[0], saidIn: cite(item.view[1]) } },
    times: { happened: null, published: quoted.map(([, , day]) => day).sort().at(-1) ?? null, learned: at(item.round, '09:40'), due: null }, supports: item.supports.map(cite), opposes: (item.opposes ?? []).map(cite), because: (item.joins?.of ?? []).map(claimRef), angles: item.view ? [BEITAN_PAGE] : [], scope: item.scope ?? null,
    replaces: item.replaces ? { claim: claimRef(item.replaces[0]), why: item.replaces[1] } : null, proposedBy: writer, independent: quoted.length, searchedAgainst: null,
    confidence: item.view ? null : confidenceOf({ traced: quoted.length, firstHand, opposition: item.opposes ? 'noted' : 'none', rivalsAgree: false, expired: false, searchedAgainst: false, leansOn: (item.joins?.of ?? []).map(() => 'low' as const) }, DEFAULT_RULES.confidence),
    state: next ? 'replaced' : item.opposes ? 'contested' : 'standing', replacedBy: next ? claimRef(next.key) : null, replacedWhy: next?.replaces![1] ?? null, reviewedBy: reviewer, judgedBy: null,
  };
});

const topic: Question = { id: uuid(16, 1), text: '是不是天气真的在拦着青石港的渡船？', parent: null, pageRef: null, about: [end(ABOUT)], wrongClaim: null, cameFrom: null, from: 'person', lane: 'person', impact: 3, uncertainty: 3, costEstimate: 40, state: 'digesting', why: '人给的选题', proposedBy: person, reviewedBy: null, lease: null, createdAt: at(1, '09:00') };
const raisedBy = (key: string): string => { const { supports, view } = SCRIPT.find(item => item.key === key)!; return supports[0] ?? view![1]; };
const asked = (index: number, text: string, about: string, impact: 1 | 2 | 3, claim: string, more: Partial<Question> = {}): Question => ({ ...topic, id: uuid(16, index), text, parent: topic.id, about: [end(about)], cameFrom: { claim: claimRef(claim), sourceRef: cite(raisedBy(claim)).sourceRef }, from: 'unknown', lane: 'self', impact, costEstimate: 8, state: 'waiting', why: '原件里没有写。', proposedBy: writer, reviewedBy: reviewer, ...more });
const questions = [topic,
  asked(2, '东湾退掉的早票，后来补了多少？', DONGWAN, 3, 'dongwan/1', { state: 'taken', lease: { takenBy: 'sample-finder', expiresAt: '2026-12-27T12:00:00+08:00' } }),
  asked(3, '北滩的人，改走公路了吗？', BEITAN, 3, 'beitan/1'), asked(4, '石桥排着的船，年底能放完吗？', SHIQIAO, 2, 'shiqiao/2'), asked(5, '2024 年底停航的那阵子，北滩哪些班次真的取消了？', BEITAN, 1, 'beitan/1'),
  asked(6, '清晨的雾，散得比前几年晚了吗？', FOG, 3, 'lamp/1', { state: 'answered' })];

/** A column, with each of its claims in a few words. */
const column = (title: string, note: string, shorts: Record<string, string>): Conclusion['columns'][number] => ({ title, note, claims: Object.entries(shorts).map(([key, short]) => ({ claim: claimRef(key), short, contested: SCRIPT.some(item => item.key === key && item.opposes) })) });
const conclusion: Conclusion = {
  questionId: topic.id, text: '天气在拦，多半是晚开；今年多停的，多是船坏了没人修', confidence: 'low', because: ['dongwan/1', 'beitan/1', 'shiqiao/2', 'shuangting/1', 'broken/1', 'sold/1'].map(claimRef), nearest: [],
  columns: [column('开晚了', '4 处，都是因为天气', { 'dongwan/1': '东湾一度停卖早票', 'beitan/1': '北滩头班晚 2 小时', 'shiqiao/2': '石桥遇大浪分批放船', 'shuangting/1': '霜汀新船推到明年开春' }), column('停下了', '今年多停的班次', { 'broken/1': '因为船坏了没人修', 'dock/1': '六条船排队等同一位师傅，拖停了一批' }), column('照样在开', '年底前的船票', { 'sold/1': '已经卖出去' })],
  round: 3, by: writer, reviewedBy: reviewer, at: at(3, '09:55'), needsReview: false, previous: null, newBecause: [],
};

/** How it hangs together, one step after the other. Last of each step stands whether a source says it outright; otherwise somebody put it together. */
const THINGS: Record<string, [name: string, note: string | null, from: string[]]> = {
  t1: ['雾散得晚', '第三年平均 9 点才散', ['fog/1']], t2: ['头班等雾', '北滩晚 2 小时', ['beitan/1']], t3: ['停卖早票', '东湾，7 月起', ['dongwan/1']], t4: ['浪太高', '高过 1.5 米', ['shiqiao/2']], t5: ['分批放船', '石桥一批三条', ['shiqiao/2']],
  t6: ['没人修船', '全港一位师傅', ['dock/1']], t7: ['船坏在坞里', '六条排着队', ['dock/1']], t8: ['船按点开', null, []], t9: ['班次停下', '10 班里 6 班是船坏了', ['broken/1']] };
const STEPS: [from: string, does: 'pushes' | 'holds_back', to: string, because: string[], weight: 1 | 2 | 3, said: boolean][] = [
  ['t1', 'pushes', 't2', ['beitan/1', 'dongwan/1'], 2, true], ['t2', 'pushes', 't3', ['dongwan/1'], 1, true], ['t2', 'holds_back', 't8', ['beitan/1', 'dongwan/1'], 2, true], ['t4', 'pushes', 't5', ['shiqiao/2'], 1, true],
  ['t5', 'holds_back', 't8', ['shiqiao/2'], 1, false], ['t6', 'pushes', 't7', ['dock/1'], 1, true], ['t7', 'pushes', 't9', ['dock/1', 'broken/1'], 2, false]];
const chain: Chain = {
  questionId: topic.id, things: Object.entries(THINGS).map(([id, [name, note, from]]) => ({ id, name, note, from: from.map(claimRef) })), lines: STEPS.map(([from, direction, to, because, weight, said]) => ({ from, to, direction, because: because.map(claimRef), said, weight })),
  sentences: ['late/1', 'later/1', 'hands/1'].map(claimRef), round: 3, by: writer, reviewedBy: reviewer, at: at(3, '09:55'), needsReview: false,
};

const current = claims.filter(claim => claim.state !== 'replaced');
const placements = SCRIPT.flatMap(({ key, round, lands, spot = false }): Placement[] => lands ? [{ claim: claimRef(key), questionId: topic.id, lands: true, where: lands[0], spot, called: null, what: lands[1], cause: lands[2], sure: true, by: writer, reviewedBy: reviewer, wrong: null, at: at(round, '09:50') }] : []);
const map = buildDriverMap({ question: topic, claims: current, placements, questions, asOf: NOW, round: 3, goBackTo: [], staleBasis: DEFAULT_RULES.staleBasis });

/** The question a claim was found for. */
const foundFor = ({ found = 1 }: Script): string => uuid(16, found);
const unknown = { state: 'unknown' as const, reason: SYNTHETIC_NOTICE };
const rounds = DAYS.map((_, index): Round => ({ round: index + 1, startedAt: at(index + 1, '09:00'), endedAt: index < 2 ? at(index + 1, '10:00') : null, step: index < 2 ? null : 'split', spent: { modelCalls: unknown, tokens: unknown, money: unknown },
  changes: SCRIPT.filter(item => item.round === index + 1).map(item => ({ kind: item.replaces ? 'claim_changed' as const : 'claim_added' as const, text: item.text, why: '这一圈读出来的。', claim: claimRef(item.key), pageRef: null, questionId: foundFor(item) })) }));
const sources = Object.entries(SOURCES).map(([name, [title, publisher, publishedAt, kind, passages]], index): Source => {
  const ref = sourceRef(name);
  return { title, features: { language: 'zh', publishedAt, publisher, fingerprint: sha(15, index + 1), kind, side: null, mentions: [], by: {} },
    record: { ref, head: ref, sourceSchemaVersion: 'synthetic/1', sourceKind: 'synthetic', assertionKind: 'source_claim', sourceGroups: [], supersedes: null, receiptId: uuid(14, index + 1), actualCoverage: [], readability: { metadataVisible: true, contentReadable: true, anchorResolved: true, assurance: 'local_transaction', reasons: [] }, limitations: [SYNTHETIC_NOTICE] },
    passages: passages.map((text, i) => ({ id: `p${i + 1}`, text, heardFrom: { name: publisher }, leanedOnBy: current.filter(claim => claim.supports.some(item => item.sourceRef.objectId === ref.objectId && item.passage === `p${i + 1}`)).map(({ id, version }) => ({ id, version })) })) };
});
export const harbour = { topic, questions, claims, foundFor: SCRIPT.map((item): FoundFor => ({ claim: claimRef(item.key), questionId: foundFor(item) })), rounds, sources, conclusion, chain, map };
