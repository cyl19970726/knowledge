// What the page of a topic shows, worked out from what was read.
import type { Claim, ClaimRef, Question } from '@commerce/knowledge-contracts/v2';
import type { Drawn, End } from './figure.ts';
import type { Arrow, Thing } from './place.ts';
import { claimKey, claimOf, inForce, under, type TopicData } from './reads.ts';
import { wholeName } from './words.ts';

export type Share = { claim: Claim; percent: number; /** Whether the column is about something held back. */ held: boolean };
export type Column = { title: string; note: string; share: Share | null; lines: Drawn[]; /** What is left to say in words. */ says: Claim[]; /** Claims that have only just changed and are not here yet. */ gone: number };
export type Fresh = { claim: Claim; name: string | null; text: string };

export const endOf = ({ id, name, spot, isTopic }: Thing): End => ({ id, name, called: spot?.called ?? null, isTopic });
/** A line with the words at its two ends. Nothing is drawn that cannot be named. */
export function drawnOf(data: Pick<TopicData, 'things' | 'versions'>, arrow: Arrow): Drawn[] {
  const from = data.things.get(arrow.from), to = data.things.get(arrow.to), claim = claimOf(data.versions, arrow.claim);
  if (!from || !to) return [];
  return [{ key: claimKey(arrow.claim), from: endOf(from), to: endOf(to), what: arrow.what, direction: arrow.direction, contested: claim?.state === 'contested', by: claim?.independent ?? 1, heft: arrow.heft }];
}
/** The sentences that draw a line, but one that nothing ties to the topic yet. */
export const looseOf = (data: Pick<TopicData, 'unplaced' | 'versions'>): Claim[] => data.unplaced.flatMap(ref => claimOf(data.versions, ref) ?? []).filter(inForce);
export const arrowFor = (data: Pick<TopicData, 'arrows'>, claim: ClaimRef): Arrow | undefined => data.arrows.find(arrow => arrow.claim.id === claim.id);

const shareIn = (claims: Claim[]): Claim | undefined => claims.find(({ number }) => number !== undefined && number.unit.trim() === '%' && number.value >= 0 && number.value <= 100);
/** A column has one picture: a share if there is one to count, otherwise its lines. */
export function columnsOf(data: TopicData): Column[] {
  return (data.answer?.columns ?? []).map(({ title, note, claims: refs }) => {
    const found = refs.map(ref => claimOf(data.versions, ref)), claims = found.flatMap(claim => claim && inForce(claim) ? claim : []), share = shareIn(claims);
    const lines = share ? [] : claims.flatMap(claim => { const arrow = arrowFor(data, claim); return arrow ? drawnOf(data, arrow) : []; }), shown = new Set(lines.map(line => line.key.split('/')[0]));
    return { title, note, share: share ? { claim: share, percent: share.number!.value, held: claims.some(claim => claim.drives?.direction === 'holds_back') } : null, lines, says: claims.filter(claim => claim !== share && !shown.has(claim.id)), gone: refs.length - claims.length };
  });
}

const time = (date: string) => Date.parse(date);
/** The newest first. */
export const byNewest = (claims: Claim[]): Claim[] => [...claims].sort((a, b) => time(b.times.learned) - time(a.times.learned));
/** What was learned after the reader last looked. Who never did has nothing to hold it against, and finds every sentence further down anyway. */
export function freshOf(data: TopicData, seen: string | null): Fresh[] {
  return byNewest(data.claims.filter(claim => seen !== null && time(claim.times.learned) > time(seen))).map(claim => {
    const arrow = arrowFor(data, claim), place = arrow?.what ? data.things.get(arrow.to) : undefined;
    return place ? { claim, name: wholeName(endOf(place)), text: arrow!.what! } : { claim, name: null, text: claim.text };
  });
}

const ORDER: Partial<Record<Question['state'], number>> = { taken: 0, digesting: 1, waiting: 2 };
/** What is still open under a question: what is being looked into, then what matters most. */
export const openUnder = (data: Pick<TopicData, 'questions' | 'topic'>): Question[] => under(data.questions, data.topic.id).filter(question => question.state in ORDER).sort((a, b) => ORDER[a.state]! - ORDER[b.state]! || b.impact - a.impact);
const STEPS = ['split', 'find', 'ingest', 'judge', 'write', 'next'] as const;
/** Of a question that is being looked into, how many of the six steps of a round have been begun. That is not known when the rounds did not come. */
export function stepOf(data: Pick<TopicData, 'rounds' | 'lacks'>, question: Question): { done: number | null } | null {
  if (question.state !== 'taken' && question.state !== 'digesting') return null;
  const step = data.rounds.at(-1)?.step;
  return { done: data.lacks.rounds ? null : step ? STEPS.indexOf(step) + 1 : 1 };
}
export const RING = STEPS.length;
/** The sources that are read to the end. Null when that cannot be told: nobody said which are not, or not all of them. */
export function readOf({ sources, unfinished }: Pick<TopicData, 'sources' | 'unfinished'>): number | null {
  if (!unfinished || unfinished.count > unfinished.items.length) return null;
  const left = new Set(unfinished.items.map(item => item.sourceRef.objectId));
  return sources.filter(line => !left.has(line.sourceRef.objectId)).length;
}
