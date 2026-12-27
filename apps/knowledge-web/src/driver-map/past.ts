// The dates the timeline offers, and which lines differ between a past map and the current one.
import type { DriverMap, MapEdge } from '@commerce/knowledge-contracts/v2';
import { lineId } from './layout.ts';
import type { HomeData } from './types.ts';
import { IMPACT, claimOf, unsaid } from './words.ts';

export type Stop = { asOf: string; round: number };
/** The days on which the map came to look different, then now. The last of those days already looks like now, so now takes its place. */
export const stopsOf = (now: DriverMap): Stop[] => [...now.goBackTo.slice(0, -1), { asOf: now.asOf, round: now.round }];
/** Without a map there is only now. */
export const daysOf = (data: HomeData): Stop[] => data.now ? stopsOf(data.now) : [{ asOf: data.asOf, round: data.rounds.at(-1)?.round ?? 0 }];

export type Since =
  | { kind: 'wrong' | 'moved' | 'review' | 'gone'; then: MapEdge; now: MapEdge | null }
  | { kind: 'unseen'; then: null; now: MapEdge };

/** What changed: the new wording if the wording changed, otherwise the impact or whether it is confirmed. */
export function changeWord(then: MapEdge, now: MapEdge, data: HomeData): string {
  if (data.lacks.claims) return unsaid(data);
  const was = claimOf(data, then.claim)?.text, is = claimOf(data, now.claim)?.text ?? '';
  if (was !== is) return `现在：${is}`;
  if (then.weight !== now.weight) return `那时${IMPACT[then.weight]}，现在${IMPACT[now.weight]}。`;
  if (then.solid !== now.solid) return now.solid ? '那时还没坐实，现在坐实了。' : '那时坐实了，现在又说不准。';
  return claimOf(data, now.claim)?.replaces?.why === 'more_support' ? '话没变，多了依据。' : '话没变，撑着它的原文变了。';
}

/** Mistakes first, then what has since changed, then what had not been seen. */
export function sinceThen(then: DriverMap, now: DriverMap, data: HomeData): Since[] {
  const current = new Map(now.edges.map(edge => [lineId(edge), edge])), followed = new Set<string>(), found: Since[] = [];
  for (const edge of then.edges) {
    if (current.has(lineId(edge))) { followed.add(lineId(edge)); continue; }
    // Follow the replacements. Without a pointer, another version of the same claim counts as its successor.
    let claim = claimOf(data, edge.claim), wrong = false;
    for (const seen = new Set<string>(); claim?.replacedBy && !current.has(lineId({ claim })) && !seen.has(lineId({ claim }));) {
      seen.add(lineId({ claim })); wrong ||= claim.replacedWhy === 'was_wrong'; claim = claimOf(data, claim.replacedBy);
    }
    const next = (claim && current.get(lineId({ claim }))) ?? now.edges.find(item => item.claim.id === edge.claim.id) ?? null;
    if (next) followed.add(lineId(next));
    found.push({ kind: next === null ? claim?.state === 'needs_review' ? 'review' : 'gone' : wrong ? 'wrong' : 'moved', then: edge, now: next });
  }
  for (const edge of now.edges) if (!followed.has(lineId(edge))) found.push({ kind: 'unseen', then: null, now: edge });
  const rank = { wrong: 0, moved: 1, review: 2, gone: 3, unseen: 4 }, weight = (item: Since) => (item.now ?? item.then!).weight;
  return found.sort((a, b) => rank[a.kind] - rank[b.kind] || weight(b) - weight(a) || (lineId(a.now ?? a.then!) < lineId(b.now ?? b.then!) ? -1 : 1));
}
