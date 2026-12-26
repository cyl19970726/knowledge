import type { Cite, HeardFrom, Passage, Source } from './schema.js';

/** Counting needs no `leanedOnBy`, so a caller without the claims at hand can count too. */
export type CountedSource = Pick<Source, 'record' | 'features'> & { passages: readonly Passage[] };
type Told = { source: CountedSource; from: HeardFrom };
/** Where a passage leads. `key` tells one speaker from another; it is empty when the passage leads nowhere. */
interface Origin { key: string; traced: boolean; firstHand: boolean }
const NOWHERE: Origin = { key: '', traced: false, firstHand: false };
const keyOf = (ref: Pick<Cite['sourceRef'], 'objectId' | 'versionId'>) => `${ref.objectId}/${ref.versionId}`;

/**
 * How many independent originals stand behind these passages, in the words `confidenceOf` takes.
 * - Each passage is followed from hand to hand to whoever said it first: when A has it from B, and B has it from C, both count as C.
 *   A name or a page is followed through the sources that speaker published here, as long as they only pass on one other speaker.
 * - Anyone named counts as one speaker however many sources they wrote. First-hand is only an original that the passage itself is in or that
 *   `heardFrom` points at: a name never says which text was meant.
 * - Copies with one fingerprint count once, as the earliest of them. A null is never taken for the source's own words.
 * - Whatever leads nowhere adds one at most together: a null, a source that is not here, a ring, a report that passes on several others.
 *
 * `sources` holds the cited ones, all that can be reached from them, and whatever was published by a speaker named on the way. `aliases` maps every name of a thing to one key: the object id of
 * its page if it has one, so that a name and a `pageRef` meet. For a reasoned claim, pass the cites of everything below it.
 */
export function countIndependent(cites: readonly Cite[], sources: readonly CountedSource[], aliases: ReadonlyMap<string, string> = new Map()): { independent: number; traced: number; firstHand: number } {
  const byKey = new Map(sources.map(source => [keyOf(source.record.ref), source]));
  const earliest = new Map<string, CountedSource>(), publishedBy = new Map<string, CountedSource[]>();
  const nameKey = (name: string) => aliases.get(name) ?? name;
  const age = (source: CountedSource) => `${source.features.publishedAt ?? '9999-12-31'} ${keyOf(source.record.ref)}`;
  for (const source of sources) {
    const { fingerprint, publisher } = source.features, held = earliest.get(fingerprint);
    if (!held || age(source) < age(held)) earliest.set(fingerprint, source);
    if (publisher !== null) publishedBy.set(nameKey(publisher), [...publishedBy.get(nameKey(publisher)) ?? [], source]);
  }
  const original = (source: CountedSource) => earliest.get(source.features.fingerprint) ?? source;
  const placeOf = (from: HeardFrom) => 'sourceRef' in from ? keyOf(from.sourceRef) : 'pageRef' in from ? from.pageRef.objectId : nameKey(from.name);
  const isOwn = (source: CountedSource, from: HeardFrom) => !('sourceRef' in from) && [source, original(source)].some(({ features }) =>
    features.publisher !== null && nameKey(features.publisher) === placeOf(from));
  const itself = (source: CountedSource): Origin => {
    const { publisher, fingerprint, kind } = original(source).features;
    return { key: publisher === null ? fingerprint : nameKey(publisher), traced: true, firstHand: kind === 'original_document' || kind === 'data' };
  };
  /** Which of these sources say something themselves, and everyone else they have something from. */
  function tellers(from: readonly CountedSource[]): { own: CountedSource[]; others: Told[] } {
    const own = new Set<CountedSource>(), others = new Map<string, Told>();
    for (const source of from) for (const { heardFrom } of source.passages) {
      if (!heardFrom) continue;
      if (isOwn(source, heardFrom)) own.add(source); else others.set(placeOf(heardFrom), { source, from: heardFrom });
    }
    return { own: [...own], others: [...others.values()] };
  }
  function trace(source: CountedSource, from: HeardFrom | null | undefined, seen: Set<string>): Origin {
    if (!from) return NOWHERE;
    if (isOwn(source, from)) return itself(source);
    const place = placeOf(from), first = !seen.has(place);
    seen.add(place);
    if ('sourceRef' in from) {
      const next = byKey.get(place);
      if (!next || !first) return NOWHERE;
      // The pointer names a whole source, not a passage. A report, or a source nobody has sorted yet, may only be passing something on.
      const { own, others } = tellers([next]), mayRelay = next.features.kind === 'report' || next.features.kind === 'unknown';
      if (others.length ? own.length && !mayRelay : own.length || !mayRelay) return itself(next);
      return others.length === 1 ? trace(others[0]!.source, others[0]!.from, seen) : NOWHERE;
    }
    const { own, others } = tellers(publishedBy.get(place) ?? []);
    if (!own.length && others.length === 1) return first ? { ...trace(others[0]!.source, others[0]!.from, seen), firstHand: false } : NOWHERE;
    // Whoever only copied someone else's text is that someone.
    const keys = new Set(own.map(item => itself(item).key));
    return { key: keys.size === 1 ? [...keys][0]! : place, traced: true, firstHand: false };
  }
  const origins = cites.map(cite => {
    const source = byKey.get(keyOf(cite.sourceRef));
    return source ? trace(source, source.passages.find(item => item.id === cite.passage)?.heardFrom, new Set([keyOf(cite.sourceRef)])) : NOWHERE;
  });
  const keys = (counts: (item: Origin) => boolean) => new Set(origins.filter(counts).map(item => item.key)).size;
  const traced = keys(item => item.traced);
  return { independent: traced + (origins.some(item => !item.traced) ? 1 : 0), traced, firstHand: keys(item => item.firstHand) };
}
