// Puts together what the pages show from the library's answers. Nothing here knows which library it is.
import type { Cite, Claim, Page, PageLine, Question, SourceLine } from '@commerce/knowledge-contracts/v2';
import { lineId } from './layout.ts';
import { NotRead, whyOf, type Library } from './library.ts';
import { refKey } from './sources.ts';
import type { HomeData, Lean, PageRow, Part, Reads, SourceRow } from './types.ts';

const time = (date: string) => Date.parse(date);

/**
 * The topic when none is named: the first question that a person asked and that hangs under no other. The library asks some by itself that hang under none either, and one of those may be older;
 * it stands in only where no person asked. It goes by who asked, not by the lane: once something about it is found wrong, a topic is in another lane. That a claim is wrong is no topic.
 * One that the library came up with and a person asked again keeps its old place in the list, so it does not go before what a person asked first.
 */
export const firstTopic = (questions: Question[]): Question | undefined => {
  const top = questions.filter(question => question.parent === null), asked = top.filter(({ from, wrongClaim }) => (from === 'person' || from === 'chat') && wrongClaim === null);
  return asked.find(question => question.cameFrom === null) ?? asked[0] ?? top[0];
};

/**
 * The questions, the map, the rounds and the claims of one topic, asked for apart, so that one that does not come leaves the others standing.
 * It is done when every one of them has come or failed: the page is drawn once, and nothing on it moves because something above came late.
 */
export async function readHome(library: Library, topic: string | null): Promise<HomeData> {
  const lacks: HomeData['lacks'] = {};
  const part = async <Result>(name: Part, read: Promise<Result>): Promise<Result | null> => { try { return await read; } catch (error) { lacks[name] = whyOf(error); return null; } };
  const asked = part('questions', library.questions());
  const id = topic ?? firstTopic(await asked ?? [])?.id;
  // Without a question there is nothing to ask about.
  if (id === undefined) throw new NotRead(lacks.questions ?? 'closed', 'No question to begin with');
  const [listed, now, told, claims] = await Promise.all([asked, part('map', library.map({ questionId: id })), part('rounds', library.rounds({ questionId: id })), part('claims', library.claims({}))]);
  const lacking = [lacks.map, lacks.questions], shut = (['barred', 'expired'] as const).find(why => lacking.includes(why));
  if (shut) throw new NotRead(shut, 'The library does not let this reader in');
  const question = now?.question ?? listed?.find(item => item.id === id);
  // Either of them could have named it. It is worth trying again only if one of them may still come. Where there is no topic at all, this one is not what is missing.
  if (!question) throw new NotRead(listed ? listed.some(item => item.parent === null) ? 'missing' : 'closed' : (['failed', 'missing', 'refused', 'closed'] as const).find(why => lacking.includes(why))!, 'The question did not come');
  return { synthetic: library.synthetic, topic: { id, text: question.text }, asOf: now?.asOf ?? new Date().toISOString(), now, claims: claims ?? [], questions: listed ?? [], rounds: told?.rounds ?? [], limits: told?.limits ?? null, lacks };
}

/** Keeps what was read; once it has come, the next read of it is immediate. A failed read is forgotten, so it can be tried again. */
function kept<Request, Result>(had: Map<string, Result | Promise<Result>>, read: (request: Request) => Promise<Result>, keyOf: (request: Request) => string): (request: Request) => Result | Promise<Result> {
  return request => {
    const key = keyOf(request), before = had.get(key);
    if (before !== undefined) return before;
    const got = read(request), settled = (then: () => void) => () => { if (had.get(key) === got) then(); };
    had.set(key, got);
    got.then(result => settled(() => had.set(key, result))(), settled(() => had.delete(key)));
    return got;
  };
}

/** The reads of the pages. The lists are read afresh each time they are opened, and the current pages once the home page has been read again. */
export function readsOf(library: Library): Reads {
  const pages = new Map<string, Page | Promise<Page>>(), dated = ({ asOf }: { asOf?: string }) => asOf ?? '';
  const readPage = kept(pages, library.readPage, ({ pageId, asOf }) => `${pageId}@${asOf ?? ''}`), then = kept(new Map(), library.claims, dated);
  const readClaims: Reads['readClaims'] = ({ data, asOf }) => {
    const inForce = (claims: Claim[]) => claims.filter(claim => claim.state !== 'replaced');
    if (asOf === undefined && !data.lacks.claims) return inForce(data.claims);
    const got = asOf === undefined ? library.claims({}) : then({ asOf });
    return got instanceof Promise ? got.then(inForce) : inForce(got);
  };
  const readLeans = async ({ data, asOf }: { data: HomeData; asOf?: string }): Promise<Lean[]> => {
    // A library that does not open its pages yet still has claims. Early on, some pages were not there.
    const without = (...fine: string[]) => (error: unknown) => { if (fine.includes(whyOf(error))) return null; throw error; };
    const [inForce, lines] = await Promise.all([readClaims({ data, asOf }), library.pages().catch(without('closed'))]);
    const read = await Promise.all((lines ?? []).map(async line => { try { return await readPage({ pageId: line.pageRef.objectId, asOf }); } catch (error) { return without('closed', 'missing')(error); } }));
    return leansOf([...inForce, ...data.claims], inForce, read.filter(page => page !== null));
  };
  return {
    readHome: ({ topic }) => { for (const key of pages.keys()) if (key.endsWith('@')) pages.delete(key); return readHome(library, topic); },
    readMap: kept(new Map(), library.map, ({ questionId, asOf }) => `${questionId}@${asOf ?? ''}`),
    readPage, readClaims, readLeans,
    readSource: kept(new Map(), library.readSource, ({ sourceRef, passages }) => `${refKey(sourceRef)}#${passages?.join() ?? ''}`),
    listPages: async data => Promise.all((await library.pages()).map(async line => {
      try { return pageRow(line, await readPage({ pageId: line.pageRef.objectId }), data); } catch (error) { const why = whyOf(error); return { ...pageRow(line, null, data), lost: why === 'closed' ? null : why }; }
    })),
    listSources: async data => { const [lines, leans] = await Promise.all([library.sources(), readLeans({ data }).catch(() => null)]); return lines.map(line => sourceRow(line, leans)); },
  };
}

/** A page whose body did not come still stands in the list, by its line alone. */
function pageRow({ pageRef, kind, title, changedInRound }: PageLine, page: Page | null, data: HomeData): PageRow {
  const rounds = new Set([...changedInRound === null ? [] : [changedInRound], ...page ? changedIn(page, data) : []]);
  return { pageRef, kind, title, now: page?.sentences.find(sentence => sentence.id === page.now[0])?.text ?? null, needsReview: page?.needsReview.length ?? 0, lost: null, changedIn: [...rounds].sort((a, b) => b - a) };
}
const sourceRow = ({ sourceRef, title, publisher, kind, publishedAt, leaningClaims }: SourceLine, leans: Lean[] | null): SourceRow =>
  ({ ref: sourceRef, title, features: { publisher, kind, publishedAt }, leaningClaims, leans: leans && leans.filter(lean => lean.source === sourceRef.objectId) });

/** The rounds in which a claim on the page, or one it replaced, was learned. */
export function changedIn(page: Page, { claims, now }: Pick<HomeData, 'claims' | 'now'>): number[] {
  if (!now) return [];
  const find = (ref: { id: string; version: string } | null) => claims.find(claim => ref !== null && claim.id === ref.id && claim.version === ref.version), rounds = new Set<number>();
  for (const sentence of page.sentences) for (let claim = find(sentence.claim); claim; claim = find(claim.replaces && claim.replaces.claim)) rounds.add(now.goBackTo.find(stop => time(claim!.times.learned) <= time(stop.asOf))?.round ?? now.round);
  return [...rounds].sort((a, b) => b - a);
}
/** What stands on each passage: the claims in force or stated on a page, whatever those lean on, then plain sentences that quote it directly. */
function leansOf(claims: Claim[], inForce: Claim[], pages: Page[]): Lean[] {
  const on = (page: Page) => ({ ref: page.pageRef, title: page.title }), byKey = new Map(claims.map(claim => [lineId({ claim }), claim]));
  const stated = [...pages].reverse().flatMap(page => page.sentences.flatMap(({ claim }) => claim ? [[lineId({ claim }), page] as const] : [])), pageOf = new Map(stated);
  // An explanation may lean on wording that has since been replaced. It is found on the page of the explanation.
  const reached = new Map<string, string>();
  const reach = (key: string, from: string) => { const claim = byKey.get(key); if (!claim || reached.has(key)) return; reached.set(key, pageOf.has(key) ? key : from); for (const ref of claim.because) reach(lineId({ claim: ref }), reached.get(key)!); };
  for (const key of [...inForce.filter(claim => claim.state !== 'withdrawn').map(claim => lineId({ claim })), ...pageOf.keys()]) reach(key, key);
  return [
    ...[...reached].flatMap(([key, said]) => {
      const claim = byKey.get(key)!, page = pageOf.get(said), { view } = claim, same = (a: Cite, b: Cite) => a.sourceRef.objectId === b.sourceRef.objectId && a.passage === b.passage;
      const spoken = view && !claim.supports.some(cite => same(cite, view.saidIn)) ? [view.saidIn] : [];
      return [...[...claim.supports, ...spoken].map(cite => ({ cite, against: false })), ...claim.opposes.map(cite => ({ cite, against: true }))]
        .map(({ cite, against }) => ({ source: cite.sourceRef.objectId, passage: cite.passage, text: claim.text, against, claim: { id: claim.id, version: claim.version }, page: page ? on(page) : null, said }));
    }),
    ...pages.flatMap(page => page.sentences.flatMap(({ id, text, cites }) => cites.map(cite => ({ source: cite.sourceRef.objectId, passage: cite.passage, text, against: false, claim: null, page: on(page), said: id })))),
  ];
}
