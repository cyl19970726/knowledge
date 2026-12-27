import { nameKey } from './map.js';
import type { Cite, HeardFrom, Passage, Source } from './schema.js';

/** Counting needs no `leanedOnBy`, so a caller without the claims at hand can count too. */
export type CountedSource = Pick<Source, 'record' | 'features'> & { passages: readonly Passage[] };
/** One text, however many sources carry it. */
interface Text { id: string; copies: CountedSource[]; publishers: Set<string> }
/** What is written down about who speaks: in one passage, in a whole text, or in all that one speaker published. */
interface Voices {
  /** Those who speak right here: named in a text they published themselves. True if that text is an original. */
  ends: Map<string, boolean>;
  /** The names and texts it was heard from. */
  next: Set<string>;
  /** Every source pointed at, with the text it held. */
  through: Map<string, readonly [objectId: string, text: string]>;
  /** Somewhere it is not written down, so it may be anybody. */
  open: boolean;
  /** Of a name: at least one passage is certainly their own words. */
  itself: boolean;
}
const keyOf = (ref: Pick<Cite['sourceRef'], 'objectId' | 'versionId'>) => `${ref.objectId}/${ref.versionId}`;
const letters = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const meet = (one: ReadonlySet<string>, other: Iterable<string>) => [...other].some(item => one.has(item));
function add(sum: Voices, more: Voices): void {
  for (const [name, original] of more.ends) sum.ends.set(name, original && (sum.ends.get(name) ?? true));
  for (const place of more.next) sum.next.add(place);
  for (const [key, step] of more.through) sum.through.set(key, step);
  sum.open ||= more.open;
}
function together(all: Iterable<Voices>): Voices {
  const sum: Voices = { ends: new Map(), next: new Set(), through: new Map(), open: false, itself: false };
  for (const voices of all) add(sum, voices);
  return sum;
}
function once<K, V>(make: (key: K) => V): (key: K) => V {
  const made = new Map<K, V>();
  return key => { if (!made.has(key)) made.set(key, make(key)); return made.get(key)!; };
}
/**
 * Which names mean one speaker: those that `aliases` joins, and those that versions of one source are signed with. A name leads to the first of its
 * group in order, whichever pair came first.
 */
export function nameGroups(aliases: ReadonlyMap<string, string>, signed: Iterable<{ objectId: string; name: string }>): (name: string) => string {
  const under = new Map<string, string>(), signedAs = new Map<string, string>();
  const find = (name: string): string => { let at = name; while (under.has(at)) at = under.get(at)!; return at; };
  const join = (one: string, other: string) => { const [first, second] = [find(one), find(other)].sort() as [string, string]; if (first !== second) under.set(second, first); };
  for (const [name, same] of aliases) join(nameKey(name), nameKey(same));
  for (const { objectId, name } of signed) { join(signedAs.get(objectId) ?? nameKey(name), nameKey(name)); signedAs.set(objectId, nameKey(name)); }
  return name => find(nameKey(name));
}

/**
 * How many independent originals stand behind these passages, in the words `confidenceOf` takes. `traced` may say too few, never too many, as long
 * as what is written down is true: for every passage it keeps everyone who may have said it first, and two passages are two speakers only if
 * nobody is in both.
 * - A passage is followed from hand to hand: when A has it from B, and B has it from C, both may be C. Whoever is named stays the one named when
 *   they have words of their own here, but it may still be anyone they pass on. With several others and no words of their own there is no telling.
 * - A `heardFrom` that points at a source does not say which passage. It leads on only if every passage there leads to one and the same speaker.
 * - Sources with one fingerprint are one text. A passage of it belongs to whoever its copies name; copies that name different speakers lead nowhere.
 *   Next to a copy that was cut otherwise it may be anyone named in that copy.
 * - What is not written down is never guessed. One copy or one passage on the way that does not say, and the passage leads nowhere: neither a
 *   null nor a `heardFrom` that points at the very source it is in is taken for that source's own words, not even in an original, and an unsigned
 *   source has no words of its own.
 * - Names are one speaker when `aliases` joins them, or when versions of one source are signed with them. Versions never add to each other: only a
 *   speaker whom every cited version leads to counts.
 * - First-hand is only an original or data that the speaker published and that the passage itself is in or `heardFrom` points at.
 * - All that leads nowhere adds one at most together: a null, a source that is not here, a ring, one of several speakers. It adds nothing when
 *   someone it may have come from, or the source it is in, is counted already.
 *
 * `sources` holds the cited ones, their copies and other versions, all that can be reached from them, and whatever was published by a speaker named
 * on the way. Leaving one out can make the count too high. `aliases` leads from a name to another name of the same thing, or to the object id of its
 * page, so that a name and a `pageRef` meet. Case, width and spaces do not matter. A company with its website, its annual reports and its
 * spokespeople has to be one. "People familiar with the matter" is nobody's name: such a passage gets a null. For a reasoned claim, pass the cites
 * of everything below it.
 */
export const countIndependent = (cites: readonly Cite[], sources: readonly CountedSource[], aliases: ReadonlyMap<string, string> = new Map()): IndependentCount => independentCounter(sources, aliases)(cites);

export interface IndependentCount { independent: number; traced: number; firstHand: number }
/** The same count for many claims over one set of sources: what leads where is worked out once. More sources than one claim needs do not change its count. */
export function independentCounter(sources: readonly CountedSource[], aliases: ReadonlyMap<string, string> = new Map()): (cites: readonly Cite[]) => IndependentCount {
  const byRef = new Map(sources.map(source => [keyOf(source.record.ref), source]));
  const groupOf = nameGroups(aliases, [...byRef.values()].flatMap(({ record, features: { publisher } }) => publisher === null ? [] : [{ objectId: record.ref.objectId, name: publisher }]));
  const speaker = (name: string) => `name:${groupOf(name)}`;
  const texts = new Map<string, Text>(), publishedBy = new Map<string, CountedSource[]>();
  for (const source of byRef.values()) {
    const { fingerprint, publisher } = source.features, id = `text:${fingerprint}`, text = texts.get(id) ?? { id, copies: [], publishers: new Set<string>() };
    texts.set(id, text);
    text.copies.push(source);
    if (publisher !== null) { text.publishers.add(speaker(publisher)); publishedBy.set(speaker(publisher), [...publishedBy.get(speaker(publisher)) ?? [], source]); }
  }
  const textOf = (source: CountedSource) => texts.get(`text:${source.features.fingerprint}`)!;
  function placeOf(from: HeardFrom): string {
    if (!('sourceRef' in from)) return speaker('pageRef' in from ? from.pageRef.objectId : from.name);
    const source = byRef.get(keyOf(from.sourceRef));
    return source ? textOf(source).id : `source:${keyOf(from.sourceRef)}`;
  }

  /** Whether this speaker has the text out as an original, and as nothing else. A copy that nobody has looked at yet does not say. */
  function original(text: Text, name: string): boolean {
    const kinds = text.copies.flatMap(({ features: { publisher, kind } }) => publisher !== null && speaker(publisher) === name && kind !== 'unknown' ? [kind] : []);
    return kinds.length > 0 && kinds.every(kind => kind === 'original_document' || kind === 'data');
  }
  /** Whoever one copy says it is, here or in all of it. A copy that points at another copy says nothing; one that points at itself does not know. */
  function hear(source: CountedSource, froms: readonly (HeardFrom | null)[]): Voices {
    const voices = together([]), text = textOf(source), { objectId } = source.record.ref;
    for (const from of froms) {
      const place = from && placeOf(from);
      if (!from || !place) voices.open = true;
      else if (text.publishers.has(place)) voices.ends.set(place, original(text, place));
      else if (place === text.id) voices.open ||= 'sourceRef' in from && from.sourceRef.objectId === objectId;
      else {
        voices.next.add(place);
        if ('sourceRef' in from) voices.through.set(`${from.sourceRef.objectId} ${place}`, [from.sourceRef.objectId, place]);
      }
    }
    return voices;
  }
  const parts = once((source: CountedSource) => new Map(source.passages.map(({ id, text, heardFrom }) => [id, { letters: letters(text), heardFrom }])));
  const anywhere = once((source: CountedSource) => hear(source, source.passages.length ? source.passages.map(item => item.heardFrom) : [null]));
  const said = once((source: CountedSource) => new Map([...parts(source)].map(([id, part]) => {
    const voices = together(textOf(source).copies.map(copy => { const same = parts(copy).get(id); return same?.letters === part.letters ? hear(copy, [same.heardFrom]) : anywhere(copy); }));
    voices.open ||= !voices.ends.size && !voices.next.size;
    return [id, voices];
  })));
  const inAll = (some: readonly CountedSource[]) => together(some.flatMap(source => source.passages.length ? [...said(source).values()] : [anywhere(source)]));
  const at = once((place: string): Voices => {
    if (!place.startsWith('name:')) { const text = texts.get(place); return text ? inAll(text.copies) : { ...together([]), open: true }; }
    const published = publishedBy.get(place);
    if (!published) return { ...together([]), ends: new Map([[place, false]]), itself: true };
    const own = (voices: Voices) => !voices.open && !voices.next.size && voices.ends.size === 1 && voices.ends.has(place);
    return { ...inAll(published), itself: published.some(source => [...said(source).values()].some(own)) };
  });
  /** Everyone it leads to, however it goes on. `nearest` goes no further than to a name with words of its own. */
  function follow(start: Voices, nearest: boolean): Voices {
    const sum = together([start]);
    // Whatever is added while this runs gets its turn as well, once: a ring comes to an end.
    for (const place of sum.next) { const voices = at(place); if (nearest && voices.itself) sum.ends.set(place, false); else add(sum, voices); }
    return sum;
  }
  /** Every speaker it may have come from and every source it may have come through, when there is no telling which. */
  function mayBe({ ends, next, through }: Voices): Set<string> {
    return new Set([...ends.keys(), ...[...next].flatMap(place => [...texts.get(place)?.publishers ?? []]), ...[...through.values()].map(([objectId]) => objectId)]);
  }

  interface Traced { key: string; from: Set<string>; firstHand: boolean; through: (readonly [objectId: string, text: string])[] }
  return cites => {
    const traced: Traced[] = [], unclear: Set<string>[] = [];
    for (const { sourceRef, passage } of cites) {
      const source = byRef.get(keyOf(sourceRef)), voices = source && said(source).get(passage);
      if (voices && !voices.open) {
        const all = follow(voices, false), near = follow(voices, true), [key] = near.ends.keys();
        if (key !== undefined && near.ends.size === 1 && !all.open) traced.push({ key, from: new Set(all.ends.keys()), through: [[sourceRef.objectId, textOf(source!).id], ...near.through.values()],
          firstHand: near.ends.get(key)! && ![...near.next].some(place => place.startsWith('name:')) });
        else unclear.push(mayBe(all));
      } else unclear.push(new Set([sourceRef.objectId, ...source ? [...textOf(source).publishers, ...mayBe(follow(inAll(textOf(source).copies), false))] : []]));
    }
    const versions = new Map<string, Map<string, Set<string>>>();
    for (const { key, through } of traced) for (const [objectId, text] of through) {
      const held = versions.get(objectId) ?? new Map<string, Set<string>>();
      versions.set(objectId, held.set(text, (held.get(text) ?? new Set()).add(key)));
    }
    const speakers = new Map<string, Traced>(), counted = new Set<string>();
    for (const item of traced) {
      const disputed = item.through.map(([objectId]) => [...versions.get(objectId)!.values()]).filter(held => held.some(keys => !keys.has(item.key)));
      if (disputed.length) { unclear.push(new Set(disputed.flat().flatMap(keys => [...keys]))); continue; }
      const id = [...item.from].sort().join('\n');
      speakers.set(id, { ...item, firstHand: item.firstHand || !!speakers.get(id)?.firstHand });
      for (const [objectId] of item.through) counted.add(objectId);
    }
    // The surest come first: whoever may be one of those already counted adds nothing.
    const alone: Traced[] = [], taken = new Set<string>();
    for (const [, item] of [...speakers].sort(([a, one], [b, other]) => one.from.size - other.from.size || (a < b ? -1 : 1))) if (!meet(taken, item.from)) {
      alone.push(item);
      for (const name of item.from) { taken.add(name); counted.add(name); }
    }
    const more = unclear.some(from => !meet(counted, from));
    return { independent: alone.length + (more ? 1 : 0), traced: alone.length, firstHand: alone.filter(item => item.firstHand).length };
  };
}
