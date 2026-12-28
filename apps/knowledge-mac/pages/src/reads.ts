// Puts together what one topic is drawn from, and keeps what was read. Nothing here knows which library it is.
import type { Chain, Cite, Claim, ClaimRef, Conclusion, Question, Round, Source, SourceLine, Unfinished } from '@commerce/knowledge-contracts/v2';
import { NotRead, whyOf, type Claims, type Library, type Ref, type Why } from './library.ts';
import { NO_MAP, placedOn, type Placed } from './place.ts';

export type Part = 'questions' | 'map' | 'rounds' | 'claims' | 'sources' | 'conclusion' | 'chain';
/** What a question comes down to, where there is a sentence. One that the library could write none for counts as not answered yet. */
export type Concluded = Conclusion & { text: string; confidence: NonNullable<Conclusion['confidence']> };
const hasSentence = (said: Conclusion | null): said is Concluded => said !== null && said.text !== null && said.confidence !== null;
export type TopicData = Placed & {
  topic: { id: string; text: string }; question: Question | null; /** The moment that counts as now. */ asOf: string;
  conclusion: Concluded | null; /** How its claims hang together, where somebody has put them together. */ chain: Chain | null;
  /** Every version of every claim in the library. */ versions: Claim[]; /** Those in force that belong to the topic. */ claims: Claim[];
  /** Set when it cannot be told whether that is all of them: something by which a claim is traced to its topic did not come, or was not said. */ unsure: Why | null;
  questions: Question[]; rounds: Round[]; /** The stored sources that are not worked through yet. Null when nobody said. */ unfinished: Unfinished | null;
  /** The sources of the topic. */ sources: SourceLine[]; /** Every source whose name is known, whatever topic it is of. */ named: SourceLine[];
  /** What did not come, and why. What came but is empty is not here. */
  lacks: Partial<Record<Part, Why>>;
};
export type TopicLine = { id: string; text: string };

export const claimKey = ({ id, version }: ClaimRef): string => `${id}/${version}`;
export const refKey = ({ objectId, versionId }: Ref): string => `${objectId}/${versionId}`;
export const inForce = (claim: Claim): boolean => claim.state !== 'replaced' && claim.state !== 'withdrawn';
/** What a claim quotes, for and against. A view also stands where it was said. */
export const citesOf = (claim: Claim): Cite[] => [...claim.supports, ...claim.opposes, ...claim.view && !claim.supports.some(cite => refKey(cite.sourceRef) === refKey(claim.view!.saidIn.sourceRef) && cite.passage === claim.view!.saidIn.passage) ? [claim.view.saidIn] : []];
/** The version asked for, or the one that has taken its place since: the map, the conclusion and the claims are read apart. */
export const claimOf = (versions: Claim[], ref: ClaimRef): Claim | undefined => versions.find(claim => claim.id === ref.id && claim.version === ref.version) ?? versions.find(claim => claim.id === ref.id && inForce(claim));
export const claimRefOf = (key: string): ClaimRef => { const [id = '', version = ''] = key.split('/'); return { id, version }; };
/** The same, by the key of a claim. */
export const claimAt = (versions: Claim[], key: string): Claim | undefined => claimOf(versions, claimRefOf(key));

/**
 * The topics, in the order they were asked: the questions of a person that hang under no other. The library asks some by itself that hang under none
 * either; those stand in only where no person asked. That a claim is wrong is no topic.
 */
export function topicsIn(questions: Question[]): TopicLine[] {
  const top = questions.filter(question => question.parent === null), asked = top.filter(({ from, wrongClaim }) => (from === 'person' || from === 'chat') && wrongClaim === null);
  return (asked.length ? asked : top.slice(0, 1)).map(({ id, text }) => ({ id, text }));
}
/** The topic a question was split from, however deep. */
export function rootOf(questions: Question[], id: string): string {
  const seen = new Set<string>();
  for (let at = id; ;) { const parent = questions.find(question => question.id === at)?.parent; if (!parent || seen.has(at)) return at; seen.add(at); at = parent; }
}
/** Every question split from this one, however deep. */
export function under(questions: Question[], id: string): Question[] {
  const ids = new Set([id]);
  for (let size = 0; size !== ids.size;) { size = ids.size; for (const question of questions) if (question.parent && ids.has(question.parent)) ids.add(question.id); }
  return questions.filter(question => question.id !== id && ids.has(question.id));
}

/**
 * The claims in force that belong to a question: those the library says were taken in for it or for one split from it, in whichever wording, and besides them whatever its map or its conclusion
 * names. Where the library holds one topic it is all of them for that topic. If one of these did not come, or the library does not say it of a claim, there may be more than were found.
 */
function belonging(id: string, { questions, arrows, unplaced, said, lacks }: Pick<TopicData, 'questions' | 'arrows' | 'unplaced' | 'lacks'> & { said: Conclusion | null }, { claims, foundFor }: Claims): Pick<TopicData, 'claims' | 'unsure'> {
  const standing = claims.filter(inForce), topics = topicsIn(questions);
  if (!standing.length || topics.length === 1 && topics[0]!.id === id) return { claims: standing, unsure: null };
  const asked = new Set([id, ...under(questions, id).map(question => question.id)]), known = new Set(questions.map(question => question.id)), told = new Map(foundFor?.map(({ claim, questionId }) => [claimKey(claim), questionId]));
  const named = new Set([...arrows.map(arrow => arrow.claim.id), ...unplaced.map(ref => ref.id), ...said ? [...said.because, ...said.nearest, ...said.columns.flatMap(column => column.claims.map(item => item.claim))].map(ref => ref.id) : [],
    ...(foundFor ?? []).flatMap(({ claim, questionId }) => questionId !== null && asked.has(questionId) ? [claim.id] : [])]);
  const others = standing.filter(claim => !named.has(claim.id)).map(claim => told.get(claimKey(claim)));
  // A library that writes no conclusions has none that names a claim. A question that is not on the list was asked after that had been read, and may be one of these.
  return { claims: standing.filter(claim => named.has(claim.id)), unsure: lacks.questions ?? lacks.map ?? (lacks.conclusion === 'closed' ? null : lacks.conclusion) ?? (others.includes(undefined) ? 'untold' : others.some(questionId => questionId && !known.has(questionId)) ? 'failed' : null) };
}

/**
 * Everything one topic is drawn from, asked for apart, so that one part that does not come leaves the others standing. It is done when each has come or
 * failed: the page is drawn once, and nothing on it moves because something above came late.
 */
export async function readTopic(library: Library, id: string): Promise<TopicData> {
  const lacks: TopicData['lacks'] = {};
  const part = async <Result>(name: Part, read: () => Promise<Result>): Promise<Result | null> => { try { return await read(); } catch (error) { lacks[name] = whyOf(error); return null; } };
  const [listed, map, told, held, lines, said, chain] = await Promise.all([part('questions', () => library.questions()), part('map', () => library.map({ questionId: id })), part('rounds', () => library.rounds({ questionId: id })),
    part('claims', () => library.claims()), part('sources', () => library.sources()), part('conclusion', () => library.conclusion({ questionId: id })), part('chain', () => library.chain({ questionId: id }))]);
  const shut = (['barred', 'expired'] as const).find(why => Object.values(lacks).includes(why));
  if (shut) throw new NotRead(shut, 'The library does not let this reader in');
  const question = listed?.find(item => item.id === id) ?? null, topic = question ?? map?.question;
  // Either of them could have named it. It is worth asking again only if one of them may still come.
  if (!topic) throw new NotRead(listed ? 'missing' : lacks.questions === 'failed' || lacks.map === 'failed' ? 'failed' : lacks.questions ?? 'failed', 'The question did not come');
  const placed = map ? placedOn(map, question?.about[0]?.name ?? null) : NO_MAP, questions = listed ?? [], versions = held?.claims ?? [], belong = belonging(id, { questions, ...placed, said, lacks }, held ?? { claims: [], foundFor: null });
  const read = await sourcesFor(library, { questions, ...belong, unplaced: placed.unplaced, versions, lines, id });
  return { topic: { id, text: topic.text }, question, asOf: map?.asOf ?? new Date().toISOString(), ...placed, conclusion: hasSentence(said) ? said : null, chain, versions, ...belong, questions, rounds: told?.rounds ?? [], unfinished: told?.unfinished ?? null, ...read, lacks };
}
/** The sources a topic was read from: where the library holds one topic, all of them. A library that does not list its sources still opens each one that a claim quotes; one that does not open has no name here. */
async function sourcesFor(library: Library, { questions, claims, unplaced, versions, lines, id }: Pick<TopicData, 'questions' | 'claims' | 'unplaced' | 'versions'> & { lines: SourceLine[] | null; id: string }): Promise<Pick<TopicData, 'sources' | 'named'>> {
  const topics = topicsIn(questions), quotedBy = (some: Claim[]) => {
    // What an earlier wording quoted was read as well.
    const told = new Set(some);
    for (const claim of told) { const before = claim.replaces && versions.find(old => claimKey(old) === claimKey(claim.replaces!.claim)); if (before) told.add(before); }
    return new Map([...told].flatMap(citesOf).map(cite => [cite.sourceRef.objectId, cite]));
  }, quoted = quotedBy(claims);
  if (lines) return { sources: topics.length === 1 && topics[0]!.id === id ? lines : lines.filter(line => quoted.has(line.sourceRef.objectId)), named: lines };
  const opened = await Promise.all([...quotedBy([...claims, ...unplaced.flatMap(ref => claimOf(versions, ref) ?? [])]).values()].map(({ sourceRef, passage }) => library.readSource({ sourceRef, passages: [passage] }).then(({ title, features: { publisher, kind, publishedAt } }): SourceLine =>
    ({ sourceRef, title, publisher, kind, publishedAt, leaningClaims: claims.filter(claim => claim.supports.some(cite => cite.sourceRef.objectId === sourceRef.objectId)).length }), () => null)));
  const named = opened.flatMap(line => line ?? []);
  return { sources: named.filter(line => quoted.has(line.sourceRef.objectId)), named };
}

/** The sources a sentence stands on, its own and those of whatever it leans on, however far down. One whose name did not come is not here. */
export function sourcesUnder({ versions, named }: Pick<TopicData, 'versions' | 'named'>, claim: Claim): SourceLine[] {
  const told = new Set([claim]);
  for (const one of told) for (const ref of one.because) { const under = claimOf(versions, ref); if (under) told.add(under); }
  const ids = new Set([...told].flatMap(one => one.supports.map(cite => cite.sourceRef.objectId)));
  return named.filter(line => ids.has(line.sourceRef.objectId));
}

/** Keeps what was read; once it has come, the next read of it is immediate. A failed read is forgotten, so it can be tried again. */
function kept<Request, Result>(read: (request: Request) => Promise<Result>, keyOf: (request: Request) => string): (request: Request) => Result | Promise<Result> {
  const had = new Map<string, Result | Promise<Result>>();
  return request => {
    const key = keyOf(request), before = had.get(key);
    if (before !== undefined) return before;
    const got = read(request);
    had.set(key, got);
    got.then(result => { had.set(key, result); }, () => { had.delete(key); });
    return got;
  };
}
/** The claims in force that belong to no topic. `owned` is set when some of them were taken in for a question that hangs under none, and `unsure` when all this cannot be told, because one of the topics did not come whole. */
export type Astray = { claims: Claim[]; owned: boolean; unsure: Why | null };
/** One reading of a library. To read it afresh, open another one; what this one was still going to ask for by itself is asked for only while it is wanted. */
export type Book = { synthetic: boolean; wanted: (still: boolean) => void; topics: () => TopicLine[] | Promise<TopicLine[]>; topic: (id: string) => TopicData | Promise<TopicData>; astray: () => Astray | Promise<Astray>; source: (ref: Ref) => Source | Promise<Source>; passages: (request: { sourceRef: Ref; passages: string[] }) => Source | Promise<Source> };
export function bookOf(library: Library): Book {
  const once = <Result>(read: () => Promise<Result>) => { const get = kept(read, () => ''); return async () => get(undefined as void); };
  // Every topic is drawn from the same three lists.
  const questions = once(() => library.questions()), claims = once(() => library.claims()), sources = once(() => library.sources()), shared: Library = { ...library, questions, claims, sources, map: library.map, rounds: library.rounds, conclusion: library.conclusion, chain: library.chain, readSource: library.readSource };
  let wanted = true;
  const topics = kept<void, TopicLine[]>(async () => topicsIn(await questions()), () => ''), topic = kept((id: string) => readTopic(shared, id), id => id);
  // One topic after the other: the reader is on one of them, and need not wait for the rest.
  const astray = kept<void, Astray>(async () => {
    const lines = await topics(), had = new Set<string>();
    if (lines.length < 2) return { claims: [], owned: false, unsure: null };
    let unsure: Why | null = null;
    for (const { id } of lines) if (!wanted) unsure ??= 'failed'; else try { const data = await topic(id); data.claims.forEach(claim => had.add(claimKey(claim))); unsure ??= data.lacks.claims ?? data.unsure; } catch (error) { unsure ??= whyOf(error); }
    if (unsure) return { claims: [], owned: false, unsure };
    const held = await claims(), left = held.claims.filter(claim => inForce(claim) && !had.has(claimKey(claim))), ids = new Set(left.map(claim => claim.id));
    return { claims: left, owned: (held.foundFor ?? []).some(({ claim, questionId }) => questionId !== null && ids.has(claim.id)), unsure };
  }, () => '');
  return { get synthetic() { return library.synthetic; }, wanted: still => { wanted = still; }, topics: () => topics(), topic, astray: () => astray(), source: kept(sourceRef => library.readSource({ sourceRef }), refKey),
    passages: kept(request => library.readSource(request), ({ sourceRef, passages }) => `${refKey(sourceRef)}#${passages.join()}`) };
}
