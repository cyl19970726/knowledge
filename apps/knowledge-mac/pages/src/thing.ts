// What is known of one thing on the map: what reaches it, what it reaches, every sentence that names it, and what is still asked about it.
import { nameKey, type Claim, type Endpoint, type Question } from '@commerce/knowledge-contracts/v2';
import type { Beside, Drawn, End } from './figure.ts';
import { drawnOf, endOf, openUnder } from './front.ts';
import type { Thing } from './place.ts';
import { claimKey, claimOf, inForce, type TopicData } from './reads.ts';

export type ThingPage = { thing: Thing; it: End; /** What became of it, by the heaviest line that says so. */ what: string | null; /** The claim that says it. */ by: Claim | undefined; into: Drawn[]; out: Beside[]; says: Claim[]; asks: Question[] };
/**
 * By what names and pages a sentence can mean this thing. A claim calls its ends what its source calls them, so whatever the lines of a place call it are names of the place too, unless some other
 * sentence in force calls something else the same. One that is not on the map may mean anything by it, so it counts as something else. Of one spot nothing is learned that way: what its
 * sources call it, such as 渡口的一处码头, they may call the next one too.
 */
function knownAs(data: TopicData, { id, name, long, pageId, spot }: Thing): { names: Set<string>; pages: Set<string> } {
  const names = new Set((spot ? [spot.called ?? []] : [name, long ?? []]).flat().map(nameKey)), pages = new Set(pageId ? [pageId] : []);
  if (spot) return { names, pages };
  const drawn = new Map(data.arrows.map(arrow => [claimKey(arrow.claim), arrow])), called = new Map<string, Set<string | null>>(), paged = new Map<string, Set<string | null>>();
  const leads = (to: typeof called, key: string, end: string | null) => { to.set(key, (to.get(key) ?? new Set()).add(end)); }, only = (to: typeof called) => [...to].filter(([, ends]) => ends.size === 1 && ends.has(id)).map(([key]) => key);
  for (const claim of data.versions) if (claim.drives && inForce(claim)) for (const side of ['from', 'to'] as const) {
    const end = claim.drives[side], at = drawn.get(claimKey(claim))?.[side] ?? null;
    leads(called, nameKey(end.name), at);
    if (end.pageRef) leads(paged, end.pageRef.objectId, at);
  }
  return { names: new Set([...names, ...only(called)]), pages: new Set([...pages, ...only(paged)]) };
}
/** Undefined when the map no longer has it. */
export function thingPage(data: TopicData, id: string): ThingPage | undefined {
  const thing = data.things.get(id);
  if (!thing) return undefined;
  const reach = data.arrows.filter(arrow => arrow.to === id), leave = data.arrows.filter(arrow => arrow.from === id), touching = new Set([...reach, ...leave].map(arrow => arrow.claim.id));
  const { names, pages } = knownAs(data, thing), isIt = (end: Endpoint | undefined) => end !== undefined && (names.has(nameKey(end.name)) || (end.pageRef !== null && pages.has(end.pageRef.objectId)));
  const first = reach.find(arrow => arrow.what) ?? reach[0] ?? leave[0], whole = thing.partOf ? data.things.get(thing.partOf) : undefined;
  return {
    thing, it: endOf(thing), what: reach.find(arrow => arrow.what)?.what ?? null, by: first && claimOf(data.versions, first.claim), into: reach.flatMap(arrow => drawnOf(data, arrow)),
    out: [...leave.flatMap(arrow => drawnOf(data, arrow)).map((line): Beside => ({ end: line.to, line })), ...whole ? [{ end: endOf(whole), line: null }] : []],
    // What a line of its own says comes first, then whatever else names it.
    says: data.claims.filter(claim => touching.has(claim.id) || isIt(claim.drives?.from) || isIt(claim.drives?.to) || claim.angles.some(ref => pages.has(ref.objectId)))
      .sort((a, b) => Number(touching.has(b.id)) - Number(touching.has(a.id)) || (claimKey(a) < claimKey(b) ? -1 : 1)),
    // A question calls what it is about what a source calls it, which tells no spot from the next. That it came up from a line of this very one does.
    asks: openUnder(data).filter(question => question.about.some(isIt) || thing.spot !== null && reach.some(arrow => arrow.claim.id === question.cameFrom?.claim.id)),
  };
}
