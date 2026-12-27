// What the page of a topic shows, worked out from what was read.
import type { Claim, ClaimRef, Question } from '@commerce/knowledge-contracts/v2';
import type { Drawn, End } from './figure.ts';
import { fellWord, leanOf, leansOf, marksOf, type Lean } from './leans.ts';
import type { Arrow, Thing } from './place.ts';
import { claimKey, claimOf, inForce, under, type TopicData } from './reads.ts';
import { wholeName } from './words.ts';

/** A claim as a column says it: in a few words where it has some, otherwise in its own, and with whatever mark it carries. `opens` is undefined when the library gave no wording of it at all. */
export type Say = { ref: ClaimRef; text: string; marks: string[]; opens: Claim | undefined };
export type Share = Say & { percent: number; /** Whether the column is about something held back. */ held: boolean };
/** Every claim of the column is in just one of `lines`, `share` and `says`, and all of them, in the order they were written in, are in `refs`. */
export type Column = { title: string; note: string | null; lines: Drawn[]; share: Share | null; says: Say[]; refs: ClaimRef[] };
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

/** The sentences the conclusion leans on, what has become of them, and whether it has to be looked at again for that. The claims are read apart from it, so either may be the first to know. */
export function restsOn({ conclusion, versions, lacks }: Pick<TopicData, 'conclusion' | 'versions' | 'lacks'>): { leans: Lean[]; fell: string | null; review: boolean } {
  const leans = leansOf(versions, conclusion?.because ?? []);
  // One that has not come yet may well stand.
  return { leans, fell: lacks.claims ? null : fellWord(leans), review: (conclusion?.needsReview ?? false) || !lacks.claims && leans.some(({ fell }) => fell !== null && fell !== 'missing') };
}

const isShare = ({ number }: Claim): boolean => number !== undefined && number.unit.trim() === '%' && number.value >= 0 && number.value <= 100;
/**
 * A column has one picture at the most, of claims that still hold: its lines where there are two or more of them on the map, otherwise the first share there is to count, and otherwise the one line.
 * Whatever is not in the picture is a sentence below it, so nothing is left out for want of a way to draw it.
 */
export function columnsOf(data: TopicData): Column[] {
  return (data.conclusion?.columns ?? []).map(({ title, note, claims }) => {
    const items = claims.map(({ claim: ref, short, contested }) => {
      const { claim, now, fell } = leanOf(data.versions, ref), holds = fell ? undefined : claim, own = claim ? marksOf(data.versions, claim) : now ? ['后来改了'] : short ? ['找不到了'] : [], marks = contested && !own.includes('有争') ? ['有争', ...own] : own;
      // That somebody disagrees can be drawn. Any other mark needs words.
      const arrow = holds && marks.every(mark => mark === '有争') ? arrowFor(data, holds) : undefined;
      return { say: { ref, text: short ?? claim?.text ?? '原来那句找不到了', marks, opens: claim ?? now ?? undefined }, holds, lines: arrow ? drawnOf(data, arrow).map(line => ({ ...line, contested: marks.length > 0 })) : [] };
    });
    const drawn = items.filter(item => item.lines.length > 0), counted = drawn.length < 2 ? items.find(({ holds }) => holds && isShare(holds)) : undefined, picture = counted ? [counted] : drawn;
    return { title, note, lines: counted ? [] : drawn.flatMap(item => item.lines), share: counted ? { ...counted.say, percent: counted.holds!.number!.value, held: items.some(({ holds }) => holds?.drives?.direction === 'holds_back') } : null, says: items.filter(item => !picture.includes(item)).map(item => item.say), refs: claims.map(item => item.claim) };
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
