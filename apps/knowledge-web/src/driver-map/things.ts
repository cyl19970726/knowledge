// What is known of a thing on the map when it has no page of its own: the claims that name it.
import { nameKey, type Claim, type DriverMap, type Endpoint } from '@commerce/knowledge-contracts/v2';
import type { HomeData } from './types.ts';

const endsOf = (claim: Claim): Endpoint[] => claim.drives ? [claim.drives.from, claim.drives.to] : [];
const idOf = ({ name, pageRef }: Endpoint) => pageRef ? `page:${pageRef.objectId}` : `name:${nameKey(name)}`;
/**
 * The claims that name a thing, what it does to others first, then the heavier line. `id` is its id on the map. As there, a bare name is the
 * same thing as the page of that name, and the page of the topic also stands for what the topic is about.
 */
export function claimsOn(data: HomeData, claims: Claim[], id: string): Claim[] {
  const topic = data.questions.find(question => question.id === data.topic.id), its = topic?.pageRef && `page:${topic.pageRef.objectId}`, ids = new Set([id, ...id === its ? topic!.about.map(idOf) : []]);
  for (const end of claims.flatMap(endsOf)) if (end.pageRef && ids.has(idOf(end))) ids.add(idOf({ ...end, pageRef: null }));
  const isIt = (end: Endpoint) => ids.has(idOf(end)), rank = (claim: Claim) => claim.drives ? (isIt(claim.drives.from) ? 10 : 5) + claim.drives.weight : 0;
  return claims.filter(claim => claim.state !== 'withdrawn' && (endsOf(claim).some(isIt) || claim.angles.some(({ objectId }) => ids.has(`page:${objectId}`))))
    .sort((a, b) => rank(b) - rank(a) || (a.id < b.id ? -1 : 1));
}
/** The id of a thing under which a claim is found, or nothing if it no longer stands. */
export function thingOf(claim: Claim): string | undefined {
  const end = claim.drives?.from ?? (claim.angles[0] && { name: '', pageRef: claim.angles[0] });
  return end && claim.state !== 'withdrawn' && claim.state !== 'replaced' ? idOf(end) : undefined;
}
/** What it is called: on the map, in a claim, or in the question it is the page of. */
export const nameOf = (data: HomeData, map: DriverMap | null, claims: Claim[], id: string): string | undefined =>
  map?.nodes.find(node => node.id === id || (node.pageRef !== null && `page:${node.pageRef.objectId}` === id))?.name ?? claims.flatMap(endsOf).find(end => idOf(end) === id)?.name
  ?? data.questions.find(question => question.pageRef && `page:${question.pageRef.objectId}` === id)?.text;
