// What one source gave the library: which passage which sentence came from.
import type { Claim, SourceLine } from '@commerce/knowledge-contracts/v2';
import { arrowFor } from './front.ts';
import type { Ref } from './library.ts';
import type { Arrow } from './place.ts';
import { citesOf, claimKey, inForce, refKey, type TopicData } from './reads.ts';

export type Note = { claim: Claim; against: boolean; /** Where the line of this sentence lands, if it is on the map. */ arrow: Arrow | undefined };
/** The sentences each passage is behind, for or against. A passage keeps its number only within one version of a source, so the version has to be the same. */
export function notesOn(data: Pick<TopicData, 'versions' | 'arrows'>, ref: Ref): ReadonlyMap<string, Note[]> {
  const notes = new Map<string, Note[]>();
  for (const claim of data.versions.filter(inForce)) for (const cite of citesOf(claim)) if (refKey(cite.sourceRef) === refKey(ref))
    notes.set(cite.passage, [...notes.get(cite.passage) ?? [], { claim, against: claim.opposes.includes(cite), arrow: arrowFor(data, claim) }]);
  return notes;
}
/** What stands beside the paper. A sentence that already stands beside the passage right before is not said again: it belongs to both, and is `here` when either is the one that was asked for. */
export function besideOf(notes: ReadonlyMap<string, Note[]>, passages: readonly { id: string }[], asked: string | null): ReadonlyMap<string, { notes: Note[]; here: boolean }> {
  const beside = new Map<string, { notes: Note[]; here: boolean }>(), same = (a: Note, b: Note) => claimKey(a.claim) === claimKey(b.claim) && a.against === b.against;
  let before: { note: Note; at: string }[] = [];
  for (const { id } of passages) {
    before = (notes.get(id) ?? []).map(note => ({ note, at: before.find(other => same(other.note, note))?.at ?? id }));
    const own = before.filter(({ at }) => at === id).map(({ note }) => note);
    if (own.length) beside.set(id, { notes: own, here: id === asked });
    if (id === asked) for (const { at } of before) beside.get(at)!.here = true;
  }
  return beside;
}
export const sentencesIn = (notes: ReadonlyMap<string, Note[]>): number => new Set([...notes.values()].flat().map(note => claimKey(note.claim))).size;
/** The newest first; without a day last. */
export const byDay = (sources: SourceLine[]): SourceLine[] => [...sources].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
/** The full reference of a source the address names: from the list, or from a claim that quotes it. */
export const refFor = (data: Pick<TopicData, 'sources' | 'versions'>, key: string): Ref | undefined => data.sources.find(line => refKey(line.sourceRef) === key)?.sourceRef ?? data.versions.flatMap(citesOf).find(cite => refKey(cite.sourceRef) === key)?.sourceRef;
/** The page a source was taken from. The library keeps no cell for it, but whoever brought the source may have named it by its address. */
export function webPageOf(source: { record: { provenance?: { externalIdentity: { externalObjectId: string } } } }): string | null {
  const name = source.record.provenance?.externalIdentity.externalObjectId ?? '';
  try { const { protocol, href } = new URL(name); return protocol === 'https:' || protocol === 'http:' ? href : null; } catch { return null; }
}
