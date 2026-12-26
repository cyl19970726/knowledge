import { nameKey } from './map.js';
import type { Cite, HeardFrom, Passage, Source } from './schema.js';

/** Counting needs no `leanedOnBy`, so a caller without the claims at hand can count too. */
export type CountedSource = Pick<Source, 'record' | 'features'> & { passages: readonly Passage[] };
/** One text, however many sources carry it. */
interface Text { id: string; copies: CountedSource[]; publishers: Set<string> }
type Told = readonly [text: Text, from: HeardFrom];
/** Where a passage leads. `key` is the one speaker behind it, or null. `through` lists the sources on the way, each with the text it held. */
interface Origin { key: string | null; firstHand: boolean; through: readonly (readonly [objectId: string, text: string])[] }
const NOWHERE: Origin = { key: null, firstHand: false, through: [] };
const keyOf = (ref: Pick<Cite['sourceRef'], 'objectId' | 'versionId'>) => `${ref.objectId}/${ref.versionId}`;
const letters = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function gather<K, V>(map: Map<K, Set<V>>, key: K, value: V): void { map.set(key, (map.get(key) ?? new Set<V>()).add(value)); }

/**
 * How many independent originals stand behind these passages, in the words `confidenceOf` takes. Whatever is not certain counts as untraced: this
 * may say too few, never too many.
 * - Each passage is followed from hand to hand to whoever said it first: when A has it from B, and B has it from C, both count as C.
 *   Whoever is named counts as one speaker however many sources they wrote, and stays the one named when they have words of their own here. Someone
 *   who only passes on one other speaker is followed to that speaker; with several others there is no telling which.
 * - A `heardFrom` that points at a source does not say which passage. It leads on only if every passage there leads to one and the same speaker.
 * - Sources with one fingerprint are one text. A passage of it belongs to whoever any copy names; copies that name different speakers lead nowhere.
 *   Versions of one source never add to each other: only a speaker whom every cited version leads to counts.
 * - A null is never taken for the source's own words, not even in an original, and an unsigned source has no words of its own.
 * - First-hand is only an original or data that the speaker published and that the passage itself is in or `heardFrom` points at.
 * - All that leads nowhere adds one at most together: a null, a source that is not here, a ring, one of several speakers. It adds nothing when
 *   someone it may have come from, or the source it is in, is counted already.
 *
 * `sources` holds the cited ones, their copies, all that can be reached from them, and whatever was published by a speaker named on the way.
 * `aliases` maps every name of a thing to one key: the object id of its page if it has one, so that a name and a `pageRef` meet. Case, width and
 * spaces do not matter. A company with its website, its annual reports and its spokespeople has to be one key. "People familiar with the matter" is
 * nobody's name: such a passage gets a null. For a reasoned claim, pass the cites of everything below it.
 */
export const countIndependent = (cites: readonly Cite[], sources: readonly CountedSource[], aliases: ReadonlyMap<string, string> = new Map()): IndependentCount => independentCounter(sources, aliases)(cites);

export interface IndependentCount { independent: number; traced: number; firstHand: number }
/** The same count for many claims over one set of sources: what leads where is worked out once. More sources than one claim needs do not change its count. */
export function independentCounter(sources: readonly CountedSource[], aliases: ReadonlyMap<string, string> = new Map()): (cites: readonly Cite[]) => IndependentCount {
  const known = new Map([...aliases].map(([name, key]) => [nameKey(name), key]));
  const speaker = (name: string) => known.get(nameKey(name)) ?? nameKey(name);
  const byRef = new Map(sources.map(source => [keyOf(source.record.ref), source]));
  const texts = new Map<string, Text>(), publishedBy = new Map<string, Set<CountedSource>>();
  for (const source of byRef.values()) {
    const { fingerprint, publisher } = source.features, text = texts.get(fingerprint) ?? { id: `text:${fingerprint}`, copies: [], publishers: new Set<string>() };
    texts.set(fingerprint, text);
    text.copies.push(source);
    if (publisher !== null) { text.publishers.add(speaker(publisher)); gather(publishedBy, speaker(publisher), source); }
  }
  const textOf = (source: CountedSource) => texts.get(source.features.fingerprint)!;
  function placeOf(from: HeardFrom): string {
    if (!('sourceRef' in from)) return 'pageRef' in from ? from.pageRef.objectId : speaker(from.name);
    const source = byRef.get(keyOf(from.sourceRef));
    return source ? textOf(source).id : `source:${keyOf(from.sourceRef)}`;
  }

  const parts = new Map([...byRef.values()].map(source => [source, new Map(source.passages.map(({ id, text, heardFrom }) => [id, { letters: letters(text), heardFrom }]))]));
  const whom = (text: Text, froms: Iterable<HeardFrom | null>) => new Map([...froms].flatMap(from => from && placeOf(from) !== text.id ? [[placeOf(from), [text, from] as const] as const] : []));
  const namedIn = new Map([...parts].map(([source, own]) => [source, whom(textOf(source), [...own.values()].map(item => item.heardFrom))]));
  const everyone = new Map([...texts.values()].map(text => [text, new Map(text.copies.flatMap(copy => [...namedIn.get(copy)!]))]));
  const heard = new Map<CountedSource, Map<string, Map<string, Told>>>();
  /** Whom each passage has it from, by all copies of the text together. Next to a copy that was cut otherwise it may be anyone who is named. */
  function said(source: CountedSource): Map<string, Map<string, Told>> {
    const text = textOf(source), telling = text.copies.filter(copy => namedIn.get(copy)!.size);
    if (!heard.has(source)) heard.set(source, new Map([...parts.get(source)!].map(([id, part]) => {
      const same = telling.flatMap(copy => { const item = parts.get(copy)!.get(id); return item?.letters === part.letters ? [item.heardFrom] : []; });
      return [id, same.length === telling.length ? whom(text, same) : everyone.get(text)!];
    })));
    return heard.get(source)!;
  }
  /** Each once, however many passages say the same: what matters is only whom they name. */
  const distinct = (passages: Iterable<Map<string, Told>>) => [...new Map([...new Set(passages)].map(by => [JSON.stringify([...by.keys()].sort()), by])).values()];
  const once = <K, V>(make: (key: K) => V) => { const made = new Map<K, V>(); return (key: K): V => { if (!made.has(key)) made.set(key, make(key)); return made.get(key)!; }; };
  const passagesOf = once((text: Text) => distinct(text.copies.flatMap(copy => [...said(copy).values()])));
  /** What this speaker published here and has from someone, passage by passage; empty as soon as one passage is certainly their own words. */
  const relayed = once((name: string): Map<string, Told>[] => {
    const passages = distinct([...publishedBy.get(name) ?? []].flatMap(source => [...said(source).values()])).filter(by => by.size);
    return passages.some(by => by.size === 1 && by.has(name)) ? [] : passages;
  });

  /** The one speaker behind all of these. Nobody if there are two, or if one of them leads nowhere. */
  function one(origins: readonly Origin[]): Origin {
    const [first] = origins;
    if (!first || origins.some(({ key }) => key === null || key !== first.key)) return NOWHERE;
    return { key: first.key, firstHand: origins.every(item => item.firstHand), through: origins.flatMap(item => item.through) };
  }
  const behind = (by: ReadonlyMap<string, Told>): Origin => one([...by].map(([place, [text, from]]): Origin => {
    const kinds = text.copies.flatMap(({ features: { publisher, kind } }) => publisher !== null && speaker(publisher) === place ? [kind] : []);
    if (!kinds.length) return follow(from);
    const firstHand = kinds.some(kind => kind !== 'unknown') && kinds.every(kind => kind === 'original_document' || kind === 'data' || kind === 'unknown');
    return { key: place, firstHand, through: [] };
  }));
  const places = new Map<string, Origin>();
  function follow(from: HeardFrom): Origin {
    const place = placeOf(from), source = 'sourceRef' in from ? byRef.get(keyOf(from.sourceRef)) : undefined;
    if (!places.has(place)) {
      // Whoever comes back here before there is an answer is going round in a ring.
      places.set(place, NOWHERE);
      if (source) places.set(place, one(passagesOf(textOf(source)).map(behind)));
      else if (!('sourceRef' in from)) {
        const others = relayed(place);
        places.set(place, others.length ? { ...one(others.map(behind)), firstHand: false } : { key: place, firstHand: false, through: [] });
      }
    }
    const found = places.get(place)!;
    return source ? { ...found, through: [[source.record.ref.objectId, place], ...found.through] } : found;
  }
  /** Every speaker it may have come from and every source it may have come through, when there is no telling which. */
  function mayBe(by: ReadonlyMap<string, Told>, start?: Text): Set<string> {
    const found = new Set<string>(), queue = new Map(by);
    const add = (passages: Map<string, Told>[]) => { for (const item of passages) for (const [place, told] of item) if (!queue.has(place)) queue.set(place, told); };
    const read = (text: Text) => {
      for (const name of text.publishers) found.add(name);
      add(passagesOf(text));
    };
    if (start) read(start);
    // Whatever is added while this runs gets its turn as well.
    for (const [place, [, from]] of queue) {
      const source = 'sourceRef' in from ? byRef.get(keyOf(from.sourceRef)) : undefined;
      found.add('sourceRef' in from ? from.sourceRef.objectId : place);
      if (source) read(textOf(source)); else if (!('sourceRef' in from)) add(relayed(place));
    }
    return found;
  }

  return cites => {
    const traced: (Origin & { key: string })[] = [], unclear: Set<string>[] = [];
    for (const cite of cites) {
      const source = byRef.get(keyOf(cite.sourceRef)), by = (source && said(source).get(cite.passage)) ?? new Map<string, Told>(), { key, firstHand, through } = behind(by);
      if (source && key !== null) traced.push({ key, firstHand, through: [[cite.sourceRef.objectId, textOf(source).id], ...through] });
      else unclear.push(by.size ? mayBe(by) : mayBe(by, source && textOf(source)).add(cite.sourceRef.objectId));
    }
    const versions = new Map<string, Map<string, Set<string>>>();
    for (const { key, through } of traced) for (const [objectId, text] of through) {
      if (!versions.has(objectId)) versions.set(objectId, new Map());
      gather(versions.get(objectId)!, text, key);
    }
    const speakers = new Set<string>(), firstHand = new Set<string>(), counted = new Set<string>();
    for (const { key, firstHand: original, through } of traced) {
      const disputed = through.map(([objectId]) => [...versions.get(objectId)!.values()]).filter(held => held.some(names => !names.has(key)));
      if (disputed.length) { unclear.push(new Set(disputed.flat().flatMap(names => [...names]))); continue; }
      speakers.add(key);
      if (original) firstHand.add(key);
      for (const item of [key, ...through.map(([objectId]) => objectId)]) counted.add(item);
    }
    const more = unclear.some(from => ![...from].some(item => counted.has(item)));
    return { independent: speakers.size + (more ? 1 : 0), traced: speakers.size, firstHand: firstHand.size };
  };
}
