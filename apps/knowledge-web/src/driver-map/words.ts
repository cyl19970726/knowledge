// Turns the map into sentences for the panel, the phone view and screen readers.
import type { Claim, ClaimRef, DriverMap, Endpoint, MapEdge, MapNode, PageKind, Question, Round, Source, Weight } from '@commerce/knowledge-contracts/v2';
import { labelOf, lineId } from './layout.ts';
import type { Why } from './library.ts';
import type { Stop } from './past.ts';
import type { HomeData } from './types.ts';

export const DIRECTION = { pushes: '推着', holds_back: '拦着', moves_together: '一起动', comes_before: '先后' } as const;
export const IMPACT: Record<Weight, string> = { 1: '影响小', 2: '影响中等', 3: '影响大' };
export const CONFIDENCE = { low: '低', medium: '中', high: '高' } as const;
export const SOURCE_KIND: Record<Source['features']['kind'], string> = { original_document: '原始文件', report: '报道', commentary: '评论', conversation: '聊天', data: '数字', unknown: '没写明' };
export const LAYER = ['你给的选题', '直接影响它的', '影响它们的', '再往后的'] as const;
export const STEP: Record<NonNullable<Round['step']>, string> = { split: '拆题', find: '找资料', ingest: '收资料', judge: '判断', write: '写页', next: '出下一题' };
export const QUESTION_STATE = { waiting: '排着', taken: '在查', digesting: '在消化', answered: '有答案了', parked: '先放着' } as const;
export const QUESTION_FROM = { person: '你出的', chat: '聊出来的', unknown: '页上写着还不知道', disputed: '两边说法打架', expired: '太久没复查', forecast_due: '预测到期', empty_cell: '该有人推着它，没人查过' } as const;
/** Where a question came from. One that the library came up with while it read a source is on no page yet. */
export const askedWhere = ({ from, cameFrom }: Pick<Question, 'from' | 'cameFrom'>): string => from === 'unknown' && cameFrom ? '原件里没说清的' : QUESTION_FROM[from];

export const LANE: Record<Question['lane'], string> = { fix: '改错的', person: '人问的', self: '自己想的' };

/** Only the states worth a tag; the rest show in other ways. */
export const STATE: Partial<Record<Claim['state'], string>> = { contested: '两种说法', needs_review: '待重看', withdrawn: '撤回了', came_true: '说中了', came_false: '没说中' };

/** The map, the claims and the questions are read apart, so the map can name one that the others do not have yet. */
export const claimOf = (data: HomeData, ref: ClaimRef | null): Claim | undefined => ref === null ? undefined : data.claims.find(claim => claim.id === ref.id && claim.version === ref.version);
export const questionOf = (data: HomeData, node: MapNode): Question | undefined => data.questions.find(question => question.id === node.questionId);
export const lackWord = (why: Why, what: string): string => ({ closed: `还没有${what}`, missing: `${what}找不到了`, refused: `${what}不给看`, barred: `连接文件进不去，${what}没读到`, expired: `连接过期了，${what}没读到`, failed: `${what}没读到` })[why];
/** The name of the browser tab. A topic stands in it only while it is on the page. */
export const titleOf = (data: HomeData | null): string => data ? `${data.topic.text} · 知库` : '知库';
export const JUST_CHANGED = '这条刚变了';
/** What stands in for the words of a claim that is not here: it has only just changed, or none of them came. */
export const unsaid = (data: HomeData): string => data.lacks.claims === undefined ? JUST_CHANGED : lackWord(data.lacks.claims, '判断');
export const unasked = (data: HomeData): string => data.lacks.questions === undefined ? JUST_CHANGED : lackWord(data.lacks.questions, '题');
/** The claims `map.underReview` counts: being looked at again, and leading to this topic if they were drawn. The space may hold other topics too. */
export function underReview(data: HomeData): Claim[] {
  const drives = data.claims.filter(claim => claim.kind === 'drives' && claim.drives && claim.supports.length > 0 && claim.replacedBy === null && (claim.state === 'standing' || claim.state === 'contested' || claim.state === 'needs_review'));
  const topic = data.questions.find(question => question.id === data.topic.id), named = new Map<string, string>();
  for (const { name, pageRef } of drives.flatMap(claim => [claim.drives!.from, claim.drives!.to])) if (pageRef) named.set(name, pageRef.objectId);
  const idOf = ({ name, pageRef }: Endpoint) => pageRef?.objectId ?? named.get(name) ?? name;
  const reached = new Set([data.topic.text, ...topic?.pageRef ? [topic.pageRef.objectId] : [], ...topic?.about.map(idOf) ?? []]);
  for (let size = 0; size !== reached.size;) {
    size = reached.size;
    for (const { drives: { from, to, direction } } of drives as (Claim & { drives: NonNullable<Claim['drives']> })[]) {
      if (reached.has(idOf(to))) reached.add(idOf(from));
      if (direction === 'moves_together' && reached.has(idOf(from))) reached.add(idOf(to));
    }
  }
  return drives.filter(claim => claim.state === 'needs_review' && reached.has(idOf(claim.drives!.to)));
}
export const passageNo = (passage: string): string => passage.replace(/^p/, '');
export const PAGE_KIND: Record<PageKind, string> = { entity: '主体页', concept: '概念页', question: '题页', practice: '做法页', report: '报告页' };
/** 0.6 is 六成, 0.65 is 六成五. */
export function oddsWord(odds: number): string {
  const digit = '〇一二三四五六七八九十', half = Math.round(odds * 20), tens = Math.floor(half / 2);
  return `${tens ? `${digit[tens]}成` : half ? '半成' : '不到半成'}${tens && half % 2 ? '五' : ''}`;
}

export const nameIn = (map: DriverMap, id: string): string => { const node = map.nodes.find(node => node.id === id); return node ? labelOf(node) : id; };

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
/** Chinese has no spaces, so a line can break inside a word. These are the pieces to keep whole. */
export const wordsIn = (text: string): string[] => [...segmenter.segment(text)].reduce<string[]>((pieces, { segment, isWordLike }) => isWordLike || !pieces.length ? [...pieces, segment] : [...pieces.slice(0, -1), pieces.at(-1)! + segment], []);
/** Puts a space between Chinese and Latin letters or digits. */
const spaced = (text: string) => text.replace(/([A-Za-z0-9])(?=[\u4e00-\u9fff])|([\u4e00-\u9fff])(?=[A-Za-z0-9])/g, '$& ');
function relation(from: string, to: string, direction: MapEdge['direction']): string {
  if (direction === 'moves_together') return spaced(`${from}和${to}一起动`);
  if (direction === 'comes_before') return spaced(`先有${from}，后有${to}`);
  return spaced(`${from}${DIRECTION[direction]}${to}`);
}
export function relationOf(map: DriverMap, edge: Pick<MapEdge, 'from' | 'to' | 'direction' | 'what'>): string {
  const name = (id: string) => id === topicOf(map).id ? `「${nameIn(map, id)}」` : nameIn(map, id);
  return `${relation(name(edge.from), name(edge.to), edge.direction)}${edge.what ? `：${edge.what}` : ''}`;
}
/** The same words from the claim alone, for a line that is not on the map. The topic is known by its page or by what it is about, as on the map. */
export function relationIn(data: HomeData, { from, to, direction }: NonNullable<Claim['drives']>): string {
  const { id, text } = data.topic, topic = data.questions.find(question => question.id === id), its = [topic?.pageRef, ...topic?.about.map(end => end.pageRef) ?? []].flatMap(ref => ref?.objectId ?? []);
  const name = (end: Endpoint) => (end.pageRef ? its.includes(end.pageRef.objectId) : end.name === text || topic?.about.some(about => about.name === end.name)) ? `「${text}」` : end.name;
  return relation(name(from), name(to), direction);
}
/** One sentence per line, enough for someone who cannot see the map. */
export function sentenceOf(map: DriverMap, edge: MapEdge, claim: Claim | undefined, instead: string = JUST_CHANGED): string {
  const loop = loopsWith(map, edge).length > 0 ? '在自己推自己的圈里。' : '';
  const weight = edge.direction === 'comes_before' ? '' : `${IMPACT[edge.weight]}。`;
  const said = claim?.text ?? instead, text = /[。？！]$/.test(said) ? said : `${said}。`;
  return `${relationOf(map, edge)}。${text}${weight}${edge.solid ? '' : '还没坐实。'}${loop}${edge.changed ? '这一圈新变的。' : ''}`;
}
export function nodeSentence(map: DriverMap, node: MapNode): string {
  if (node.kind === 'unknown') return `${node.name}。没人查过。挨着${nameIn(map, node.near!)}。`;
  const into = linesOnto(map, node.id).length, out = map.edges.filter(edge => edge.from === node.id).length;
  if (node.kind === 'place') return `${node.name}，这道题里的一处。${into} 条线通到它。`;
  return node.kind === 'topic' ? `你给的选题：${node.name}。${into} 条线通到它。` : `${node.name}。${into} 条线通到它，它通到 ${out} 处。`;
}
/** Opposing sources are counted apart from the supporting ones. */
export function backingOf(claim: Claim): { supports: number; opposes: number; text: string } {
  const opposes = new Set(claim.opposes.map(cite => cite.sourceRef.objectId)).size;
  return { supports: claim.independent, opposes, text: `${claim.independent} 个来源支持${opposes ? `，${opposes} 个反对` : ''}` };
}

export function loopsWith(map: DriverMap, edge: Pick<MapEdge, 'from' | 'to' | 'direction'>): number[] {
  if (edge.direction !== 'pushes') return [];
  return map.loops.flatMap((loop, index) => loop.some((id, i) => id === edge.from && loop[(i + 1) % loop.length] === edge.to) ? [index] : []);
}
export const loopEdges = (map: DriverMap, index: number): MapEdge[] => map.loops[index].flatMap((id, i, loop) =>
  map.edges.filter(edge => edge.from === id && edge.to === loop[(i + 1) % loop.length] && edge.direction === 'pushes').slice(0, 1));

/** A loop in words, once round. Nothing pushes on from a place: what is pushed there is a part of the topic. */
export const ringWords = (map: DriverMap, loop: readonly string[], back: string): string => loop.reduce((words, id, i) => {
  const next = loop[(i + 1) % loop.length], inside = map.nodes.find(node => node.id === id)?.partOf === next;
  return `${words}，${inside ? '那是' : i === loop.length - 1 ? back : '推着'}${nameIn(map, next)}${inside ? '的一处' : ''}`;
}, nameIn(map, loop[0]));

/** Days are plain dates; moments may come in any zone and are read in Beijing time, whatever machine shows them. */
export const inBeijing = (date: string): string => date.includes('T') ? new Date(Date.parse(date) + 8 * 3_600_000).toISOString() : date;
export const dayOf = (date: string): string => inBeijing(date).slice(0, 10);
const parts = (date: string) => dayOf(date).split('-').map(Number);
export function dayWord(date: string | null, now: string): string {
  if (date === null) return '没写哪天';
  const [year, month, day] = parts(date), [thisYear] = parts(now);
  return `${year === thisYear ? '' : `${year} 年 `}${month} 月 ${day} 日`;
}
export function periodWord(period: { from: string | null; to: string | null } | null, now: string): string {
  if (!period || (!period.from && !period.to)) return '没写明，不能拿来比';
  if (period.from === period.to) return dayWord(period.from, now);
  return period.from && period.to ? `${dayWord(period.from, now)}到 ${dayWord(period.to, now)}` : period.from ? `从 ${dayWord(period.from, now)}起` : `到 ${dayWord(period.to, now)}为止`;
}
/** A date on the timeline: the month, the day if two stops share a month, the hour if two share a day. */
export function momentWord(date: string, stops: Pick<Stop, 'asOf'>[]): string {
  const now = stops.at(-1)!.asOf;
  if (date === now) return '现在';
  const [year, month] = parts(date), [thisYear] = parts(now), others = stops.map(stop => stop.asOf).filter(other => other !== date);
  if (others.some(other => dayOf(other) === dayOf(date))) return `${dayWord(date, now)} ${Number(inBeijing(date).slice(11, 13))} 点`;
  if (others.some(other => dayOf(other).slice(0, 7) === dayOf(date).slice(0, 7))) return dayWord(date, now);
  return `${year === thisYear ? '今年' : year === thisYear - 1 ? '去年' : `${year} 年`} ${month} 月`;
}

const heavierFirst = (a: MapEdge, b: MapEdge) => b.weight - a.weight || (lineId(a) < lineId(b) ? -1 : 1);
export const linesInto = (map: DriverMap, id: string): MapEdge[] => map.edges.filter(edge => edge.to === id).sort(heavierFirst);
/** The places that are a part of it. They have no line to it. */
export const partsOf = (map: DriverMap, id: string): MapNode[] => map.nodes.filter(node => node.partOf === id);
/** What drives it, itself or one of its places. */
export const linesOnto = (map: DriverMap, id: string): MapEdge[] => [id, ...partsOf(map, id).map(part => part.id)].flatMap(at => linesInto(map, at)).sort(heavierFirst);
export const linesOut = (map: DriverMap, id: string): MapEdge[] => map.edges.filter(edge => edge.from === id).sort(heavierFirst);
export const asksOf = (map: DriverMap, id: string): MapNode[] => map.nodes.filter(node => node.near === id);

const topOf = (edges: MapEdge[]): MapEdge[] => edges.filter(edge => edge.weight === edges[0].weight);
/** What weighs most on the topic, whether it pushes or holds back. What merely came before has no weight to compare. */
export const heaviest = (map: DriverMap): MapEdge[] => topOf(linesOnto(map, topicOf(map).id).filter(edge => edge.direction !== 'comes_before'));
/** What holds a thing back hardest. */
export const holding = (map: DriverMap, id: string): MapEdge[] => topOf(linesInto(map, id).filter(edge => edge.direction === 'holds_back'));
/** 甲、乙和丙. */
export const listed = (names: string[]): string => names.length < 2 ? names.join('') : `${names.slice(0, -1).join('、')}和${names.at(-1)}`;
/** The way from a thing to the topic, nearest to the topic first: one step closer each time, by the heaviest line. */
export function wayTo(map: DriverMap, id: string): string[] {
  const layer = (at: string) => map.nodes.find(node => node.id === at)?.layer ?? 0, way: string[] = [];
  for (let at: string | undefined = id; at !== undefined && layer(at) > 0; at = linesOut(map, at).find(edge => layer(edge.to) < layer(at!))?.to) way.unshift(at);
  return way;
}
export const topicOf = (map: DriverMap): MapNode => map.nodes.find(node => node.kind === 'topic')!;
