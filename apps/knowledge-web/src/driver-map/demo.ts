// SYNTHETIC. A library held in memory: the contract's made-up one, shown until the page is pointed at a running service.
import { createDemo, type Demo } from '@commerce/knowledge-contracts/v2/demo';
import type { Claim, DriverMap, Page, Question, Round, Source } from '@commerce/knowledge-contracts/v2';
import { NotRead, type Library, type Limits } from './library.ts';
import { changedIn } from './reads.ts';

export type Held = {
  /** The map of every day it changed, then the current one. */
  maps: DriverMap[];
  /** Every version of every claim. */ claims: Claim[]; /** The claims in force on a day. */ claimsAt: (asOf: string) => Claim[];
  questions: Question[]; rounds: Round[]; limits: Limits; sources: Source[];
  pageIds: string[]; /** Null when there was no such page on that day. */ pageAt: (pageId: string, asOf?: string) => Page | null;
};
const time = (date: string) => Date.parse(date);
const upTo = <T extends { asOf: string }>(items: T[], asOf: string | undefined): T => (asOf === undefined ? undefined : items.filter(item => time(item.asOf) <= time(asOf)).at(-1)) ?? items.at(-1)!;

/** Answers each read the way the service does. */
export function held({ maps, claims, claimsAt, questions, rounds, limits, sources, pageIds, pageAt }: Held): Library {
  const now = maps.at(-1)!;
  return {
    synthetic: true,
    questions: async () => questions,
    map: async ({ asOf }) => upTo(maps, asOf),
    rounds: async () => ({ rounds, limits }),
    claims: async ({ asOf }) => asOf === undefined ? claims : claimsAt(asOf),
    pages: async () => pageIds.flatMap(id => { const page = pageAt(id); return page ? [{ pageRef: page.pageRef, title: page.title, kind: page.kind, changedInRound: changedIn(page, { claims, now })[0] ?? null, publishedAt: page.publishedAt }] : []; }),
    readPage: async ({ pageId, asOf }) => { const page = pageAt(pageId, asOf); if (!page) throw new NotRead('missing', 'No such page on that day'); return page; },
    sources: async () => sources.map(({ record: { ref }, title, features: { publisher, kind, publishedAt }, passages }) => ({ sourceRef: ref, title, publisher, kind, publishedAt, leaningClaims: new Set(passages.flatMap(passage => passage.leanedOnBy).map(claim => claim.id)).size })),
    readSource: async ({ sourceRef, passages }) => {
      const source = sources.find(({ record: { ref } }) => ref.objectId === sourceRef.objectId && ref.versionId === sourceRef.versionId);
      if (!source) throw new NotRead('missing', 'No such source');
      return passages ? { ...source, passages: source.passages.filter(passage => passages.includes(passage.id)) } : source;
    },
  };
}

/** The demo writes out three pages. Any other is put together from the claims that name it, so every name on the map opens. */
function pageFrom(demo: Demo, pageId: string, asOf?: string): Page | null {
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
  if (!it?.pageRef || !told.length) return null;
  const sentences = told.map((claim, i) => ({ id: `s${i + 1}`, text: claim.text, cites: [], claim: { id: claim.id, version: claim.version } })), { pageRef, name } = it;
  return {
    ...demo.pages[0]!, pageRef, kind: written?.kind ?? 'concept', title: name, identity: { key: name, aliases: [] }, status: { ...demo.pages[0]!.status, currentRef: pageRef }, answer: null, now: ['s1'], sentences,
    needsReview: sentences.filter((_, i) => told[i]!.state === 'needs_review').map(sentence => sentence.id),
    unknowns: moment.questions.filter(question => question.state !== 'answered' && question.about.some(end => isIt(end.pageRef))).map(question => ({ text: question.text, questionId: question.id })),
    publishedAt: told.map(claim => claim.times.learned).sort().at(-1)!, asOf: moment === latest ? null : moment.asOf,
  };
}
export function demoLibrary(): Library {
  const demo = createDemo(), named = demo.claims.filter(claim => claim.replacedBy === null).flatMap(claim => claim.drives ? [claim.drives.from, claim.drives.to] : []);
  return held({
    maps: demo.moments.map(moment => moment.map), claims: demo.claims, claimsAt: asOf => upTo(demo.moments, asOf).claims, questions: demo.questions, rounds: demo.rounds, limits: demo.rules.limits, sources: demo.sources,
    pageIds: [...new Set([...demo.pages.map(page => page.pageRef), ...named.flatMap(end => end.pageRef ?? [])].map(ref => ref.objectId))], pageAt: (pageId, asOf) => pageFrom(demo, pageId, asOf),
  });
}
