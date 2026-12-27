// SYNTHETIC. Conclusions of every shape a library may write, on the harbour of the sample: every landing, name and number is made up. The app itself never
// shows these; its own sample holds one plain answer and one question without any.
import { buildDriverMap, ClaimSchema, ConclusionSchema, DEFAULT_RULES, type Claim, type Conclusion, type Placement } from '@commerce/knowledge-contracts/v2';
import type { Claims, Library } from '../../src/library.ts';
import { topicsIn } from '../../src/reads.ts';
import { sampleLibrary } from '../../src/sample/index.ts';

const whole = sampleLibrary(), questions = await whole.questions(), { claims, foundFor } = await whole.claims(), [topic] = topicsIn(questions), harbour = questions.find(({ id }) => id === topic!.id)!;
const fog = claims.find(({ text }) => text.startsWith('近三年清晨'))!, dongwan = claims.find(({ text }) => text.startsWith('东湾渡口'))!, forecast = claims.find(({ kind }) => kind === 'forecast')!;
type More = { /** Its cause, where it lands and what became of that. */ line?: [cause: string, place: string, what: string]; percent?: number; /** Somebody says the opposite. */ opposed?: true; by?: 'view' | 'forecast' };
/** A claim: in a few words, or null where none held up, and in its own. */
export type Said = [short: string | null, text: string, more?: More];
export type Column = { title: string; note: string | null; says: Said[] };

const uuid = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
function claimOf([, text, { line, percent, opposed, by } = {}]: Said, index: number): Claim {
  const cite = fog.supports[0]!;
  return ClaimSchema.parse({ ...fog, id: uuid(21, index), version: uuid(2101, index), text, times: { ...fog.times, learned: '2026-12-26T09:45:00+08:00', due: by === 'forecast' ? forecast.times.due : null }, state: opposed ? 'contested' : 'standing', opposes: opposed ? dongwan.supports : [], confidence: by ? null : fog.confidence, kind: by ?? (line ? 'drives' : percent === undefined ? 'fact' : 'number'),
    ...line && { drives: { from: { name: line[0], pageRef: null }, direction: 'holds_back', to: { name: `${line[1]}的船`, pageRef: null }, weight: 2, statedIn: [cite] } }, ...percent !== undefined && { number: { value: percent, unit: '%', of: text, period: null, howCounted: null } },
    ...by === 'view' && { view: { saidBy: '港务审计组', saidIn: cite } }, ...by === 'forecast' && { forecast: forecast.forecast, supports: [], because: [{ id: fog.id, version: fog.version }], independent: 0 } });
}
/** The harbour with this conclusion on it, and with only the lines that its columns name on its map; without columns, with its own map. `found` are the claims, in the order they stand in the columns. */
export function concluded(columns: Column[], more: Partial<Conclusion> = {}): Partial<Library> & { found: Claim[]; said: Conclusion; claims: () => Promise<Claims> } {
  const all = columns.flatMap(({ says }) => says), found = all.map((said, i) => claimOf(said, i + 1)), refs = found.map(({ id, version }) => ({ id, version })), by = harbour.proposedBy;
  const placements = all.flatMap(([, , { line } = {}], i): Placement[] => line ? [{ claim: refs[i]!, questionId: harbour.id, lands: true, where: line[1], spot: false, called: null, what: line[2], cause: line[0], sure: true, by, reviewedBy: by, wrong: null, at: found[i]!.times.learned }] : []);
  const map = buildDriverMap({ question: harbour, claims: found, placements, questions: [], asOf: '2026-12-27T09:00:00+08:00', round: 3, goBackTo: [], staleBasis: DEFAULT_RULES.staleBasis });
  let at = 0;
  const said = ConclusionSchema.parse({ questionId: harbour.id, text: '天气在拦，多半是晚开；真停下的，多是没人修船', confidence: 'low', because: refs.length ? refs.slice(0, 3) : [{ id: fog.id, version: fog.version }], nearest: [],
    columns: columns.map(({ title, note, says }) => ({ title, note, claims: says.map(([short, , { opposed = false } = {}]) => ({ claim: refs[at++]!, short, contested: opposed })) })), round: 3, by, reviewedBy: by, at: '2026-12-26T09:55:00+08:00', needsReview: false, previous: null, newBecause: [], ...more });
  return { found, said, claims: async () => ({ claims: [...claims, ...found], foundFor: [...foundFor!, ...refs.map(claim => ({ claim, questionId: harbour.id }))] }), map: async request => request.questionId === harbour.id && found.length ? map : whole.map(request), conclusion: async ({ questionId }) => questionId === harbour.id ? said : null };
}

const LATE: Column = { title: '开晚了', note: '四处，都是因为天气', says: [
  ['东湾一度停卖早票', '东湾渡口连日等雾，停卖过早票。', { line: ['雾散得晚', '东湾', '一度停卖早票'] }], ['等雾的占晚开的 70%', '晚开的班次里，簿子上写着等雾的占 70%。', { percent: 70 }], ['北滩头班晚 2 小时', '北滩渡口的头班船，比以前晚 2 小时。', { line: ['雾散得晚', '北滩', '头班晚 2 小时'] }],
  ['等灯的没有分开记', '等灯和等雾，簿子上没有分开记。', { opposed: true }], ['石桥遇大浪分批放船', '石桥码头遇到大浪就分批放船。', { line: ['浪太高', '石桥', '分批放船'], opposed: true }], ['雾多在清晨', '港区的雾多在清晨，午后很少。'], ['霜汀新船推到开春', '霜汀的新船推到明年开春再开。', { line: ['冬天结冰', '霜汀', '推到明年开春'] }]] };
const STOPPED: Column = { title: '停下了', note: '今年多停的班次', says: [
  ['因为船坏了没人修', '今年多停的班次，10 班里 6 班是船坏了没人修。', { percent: 60 }], ['六条船等一位师傅', '六条船排队等同一位师傅。', { line: ['没人修船', '南坞', '六条船等一位师傅'] }], ['两位学徒都走了', '今年收过两位学徒，都没有留下来。'], ['最早一条下月动工', '最早的一条船，下个月才能动工。'], ['零件要等三周', '换一根桨轴，零件要等三周。', { opposed: true }], ['夜里没人值班', '船坞夜里没有人值班。'], ['拖船也坏了一条', '两条拖船里，有一条也坏了。']] };
const OPEN: Column = { title: '还没说定', note: null, says: [
  [null, '渡口看来也可以因为航标灯不够亮，把船再往后推。', { by: 'view' }], ['明年雾还会更多', '明年清晨的雾，会比今年更多。', { by: 'forecast' }], ['改走公路的数不清', '等不及就改走公路的人，审计组数不清。'], [null, '四处渡口记晚开的办法各不相同，有的把晚开也记成准点。'], ['退票的钱还没退完', '东湾停卖早票以后，退票的钱还没有退完。'],
  ['新灯还没有批下来', '北滩要换的新航标灯，还没有批下来。'], ['哪天恢复另行通知', '哪天恢复卖早票，公告里只写另行通知。'], ['簿子缺了两个月', '石桥的值班簿缺了两个月。'], ['票价可能再涨', '明年的票价可能再涨。', { opposed: true }]] };
const SAILING: Column = { title: '照样在开', note: '年底前的船票', says: [['已经卖出去', '年底前的船票，85% 已经卖出去了。', { percent: 85, opposed: true }], ['来坐船的人多了一成', '来坐船的人比去年多了一成。'], ['午后的班次都准点', '午后的班次，今年都准点。']] };
const long = (words: string, length: number) => words.repeat(Math.ceil(length / words.length)).slice(0, length);

/** Everything a page has to be able to draw. */
export const answers = {
  two: () => concluded([LATE, STOPPED]), three: () => concluded([STOPPED, OPEN, SAILING]), four: () => concluded([LATE, STOPPED, OPEN, SAILING]),
  /** One sentence and no columns. */
  bare: () => concluded([]),
  /** As much as the contract lets into every cell. */
  full: () => concluded([LATE, STOPPED, OPEN, SAILING].map(({ says }, i) => ({ title: long(`${i + 1}号渡口开得晚的那些班次和停下来的`, 40), note: long('四处渡口合在一起算，一趟来回记作两班，', 100), says: Array.from({ length: 20 }, (_, n): Said => says[n] ? [long(says[n]![0] ?? '这一句没有短的说法，', 100), ...says[n]!.slice(1)] as Said : [long(`第 ${n + 1} 句也写得很长，`, 100), `第 ${i + 1} 栏的第 ${n + 1} 句。`]) })), { text: long('天气在拦，多半是晚开，', 200) }),
  /** Two of the claims it names no longer say what they said: one was put otherwise, one was taken back. */
  review: () => {
    const { found, said, claims: read, ...rest } = concluded([LATE, STOPPED, SAILING]), [first, , third] = found as [Claim, Claim, Claim], now: Claim = { ...first, version: uuid(2102, 1), text: '东湾渡口的早票已经恢复了。', replaces: { claim: { id: first.id, version: first.version }, why: 'has_changed' } };
    const changed = new Map([[first.id, { ...first, state: 'replaced' as const, replacedBy: { id: now.id, version: now.version }, replacedWhy: 'has_changed' as const }], [third.id, { ...third, state: 'withdrawn' as const }]]);
    return { ...rest, found, said, claims: async () => { const { claims, foundFor } = await read(); return { claims: [...claims.map(claim => changed.get(claim.id) ?? claim), now], foundFor: [...foundFor!, { claim: { id: now.id, version: now.version }, questionId: harbour.id }] }; }, conclusion: async ({ questionId }: { questionId: string }) => questionId === harbour.id ? { ...said, needsReview: true } : null };
  },
  /** Somebody looked, and what there is does not carry a sentence. */
  unsaid: () => { const { said, ...rest } = concluded([LATE, STOPPED]); const none = ConclusionSchema.parse({ ...said, text: null, because: [], columns: [], confidence: null, nearest: said.because }); return { ...rest, said: none, conclusion: async ({ questionId }: { questionId: string }) => questionId === harbour.id ? none : null }; },
};
