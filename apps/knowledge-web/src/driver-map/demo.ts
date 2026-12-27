// SYNTHETIC. Answers the reads from the contract's made-up library, held in memory, until the server does.
import { createDemo, type Demo } from '@commerce/knowledge-contracts/v2/demo';
import type { Cite, Claim, DriverMap, Page, Question, Round, Source } from '@commerce/knowledge-contracts/v2';
import { lineId } from './layout.ts';
import type { HomeData, Lean, PageRow, Reads, SourceRow } from './types.ts';

export type Library = {
  /** The map of every day it changed, then the current one. */
  maps: DriverMap[];
  claims: Claim[]; /** The claims in force on a day. */ claimsAt: (asOf?: string) => Claim[];
  questions: Question[]; rounds: Round[]; limits: HomeData['limits']; sources: Source[];
  pageIds: string[]; pageAt: (pageId: string, asOf?: string) => Page;
};
export type Served = { data: HomeData } & Reads;

const time = (date: string) => Date.parse(date);
const upTo = <T extends { asOf: string }>(items: T[], asOf: string | undefined): T => (asOf === undefined ? undefined : items.filter(item => time(item.asOf) <= time(asOf)).at(-1)) ?? items.at(-1)!;
export function serve({ maps, claims, claimsAt, questions, rounds, limits, sources, pageIds, pageAt }: Library): Served {
  const now = maps.at(-1)!, data: HomeData = { synthetic: true, now, claims, questions, rounds, limits };
  // Early on, some pages were not there yet.
  const pagesAt = (asOf?: string): Page[] => pageIds.flatMap(id => { try { return [pageAt(id, asOf)]; } catch { return []; } });
  return {
    data, readHome: () => data,
    readMap: ({ asOf }) => upTo(maps, asOf),
    readPage: ({ pageId, asOf }) => pageAt(pageId, asOf),
    readSource: ({ sourceRef, passages }) => {
      const source = sources.find(({ record: { ref } }) => ref.objectId === sourceRef.objectId && ref.versionId === sourceRef.versionId)!;
      return passages ? { ...source, passages: source.passages.filter(passage => passages.includes(passage.id)) } : source;
    },
    listPages: () => pagesAt().map((page): PageRow => ({ pageRef: page.pageRef, kind: page.kind, title: page.title, now: page.sentences.find(sentence => sentence.id === page.now[0])?.text ?? null, needsReview: page.needsReview.length, changedIn: changedIn(page, claims, now) })),
    listSources: ({ asOf }) => { const leans = leansOf(claims, claimsAt(asOf), pagesAt(asOf)); return sources.map(({ record: { ref }, title, features }): SourceRow => ({ ref, title, features, leans: leans.filter(lean => lean.source === ref.objectId).map(({ source: _, ...lean }) => lean) })); },
  };
}
/** What stands on each passage: the claims in force or stated on a page, whatever those lean on, then plain sentences that quote it directly. */
function leansOf(claims: Claim[], inForce: Claim[], pages: Page[]): (Lean & { source: string })[] {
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
/** The rounds in which a claim on the page, or one it replaced, was learned. */
function changedIn(page: Page, claims: Claim[], now: DriverMap): number[] {
  const find = (ref: { id: string; version: string } | null) => claims.find(claim => ref !== null && claim.id === ref.id && claim.version === ref.version), rounds = new Set<number>();
  for (const sentence of page.sentences) for (let claim = find(sentence.claim); claim; claim = find(claim.replaces && claim.replaces.claim)) rounds.add(now.goBackTo.find(stop => time(claim!.times.learned) <= time(stop.asOf))?.round ?? now.round);
  return [...rounds].sort((a, b) => b - a);
}

/** The demo writes out three pages. Any other is put together from the claims that name it, so every name on the map opens. */
function pageFrom(demo: Demo, pageId: string, asOf?: string): Page {
  const written = demo.pages.find(page => page.pageRef.objectId === pageId), latest = demo.moments.at(-1)!, moment = upTo(demo.moments, asOf);
  if (written && moment === latest) return written;
  // On the map the topic also stands for what it is about, so its page takes the claims on that.
  const ids = [pageId, ...demo.question.pageRef?.objectId === pageId ? demo.question.about.flatMap(end => end.pageRef?.objectId ?? []) : []];
  const ends = (claim: Claim) => claim.drives ? [claim.drives.from, claim.drives.to] : [], isIt = (ref: Page['pageRef'] | null) => ref !== null && ids.includes(ref.objectId);
  const told = moment.claims.filter(claim => ends(claim).some(end => isIt(end.pageRef)) || claim.angles.some(isIt));
  // What it does to others first, then the heavier line.
  const rank = (claim: Claim) => claim.drives ? (isIt(claim.drives.from.pageRef) ? 10 : 5) + claim.drives.weight : 0;
  told.sort((a, b) => rank(b) - rank(a) || (a.id < b.id ? -1 : 1));
  const it = written ? { pageRef: written.pageRef, name: written.title } : told.flatMap(ends).find(end => isIt(end.pageRef));
  if (!it?.pageRef || !told.length) throw new Error('The demo has no such page on that day');
  const sentences = told.map((claim, i) => ({ id: `s${i + 1}`, text: claim.text, cites: [], claim: { id: claim.id, version: claim.version } })), { pageRef, name } = it;
  return {
    ...demo.pages[0]!, pageRef, kind: written?.kind ?? 'concept', title: name, identity: { key: name, aliases: [] }, status: { ...demo.pages[0]!.status, currentRef: pageRef }, answer: null, now: ['s1'], sentences,
    needsReview: sentences.filter((_, i) => told[i]!.state === 'needs_review').map(sentence => sentence.id),
    unknowns: moment.questions.filter(question => question.state !== 'answered' && question.about.some(end => isIt(end.pageRef))).map(question => ({ text: question.text, questionId: question.id })),
    publishedAt: told.map(claim => claim.times.learned).sort().at(-1)!, asOf: moment === latest ? null : moment.asOf,
  };
}
export function demoHome(): Served {
  const demo = createDemo(), named = demo.claims.filter(claim => claim.replacedBy === null).flatMap(claim => claim.drives ? [claim.drives.from, claim.drives.to] : []);
  return serve({
    maps: demo.moments.map(moment => moment.map), claims: demo.claims, claimsAt: asOf => upTo(demo.moments, asOf).claims, questions: demo.questions, rounds: demo.rounds, limits: demo.rules.limits, sources: demo.sources,
    pageIds: [...new Set([...demo.pages.map(page => page.pageRef), ...named.flatMap(end => end.pageRef ?? [])].map(ref => ref.objectId))], pageAt: (pageId, asOf) => pageFrom(demo, pageId, asOf),
  });
}
