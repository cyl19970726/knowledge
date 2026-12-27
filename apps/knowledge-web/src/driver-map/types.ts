// What the pages are drawn from. It is all put together from the library's answers, in reads.ts.
import type { Claim, DriverMap, Page, Question, Round, Source } from '@commerce/knowledge-contracts/v2';
import type { Limits, Why } from './library.ts';

/** One exact version of a page or a source. */
export type Ref = Page['pageRef'];
export type Part = 'questions' | 'map' | 'rounds' | 'claims';
/** Everything the home page of one topic needs to begin with. Past maps, pages and sources are read when they are opened. Rounds run oldest first. */
export type HomeData = {
  synthetic: boolean; topic: DriverMap['question']; /** The moment that counts as now. */ asOf: string;
  /** Null when it did not come. */ now: DriverMap | null;
  /** Every version of every claim. */ claims: Claim[]; /** The first asked comes first, as the service lists them. */ questions: Question[];
  rounds: Round[]; limits: Limits | null;
  /** What did not come, and why. What came but is empty is not here. */
  lacks: Partial<Record<Part, Why>>;
};
/** Where there is a map to look at. */
export type MapData = HomeData & { now: DriverMap };

/** The contract's line for a page, with what its body and its claims add. */
export type PageRow = { pageRef: Ref; kind: Page['kind']; title: string; /** The first sentence of its current view. */ now: string | null; needsReview: number; /** Why its body did not come, though it should have. */ lost: Why | null; /** The rounds that changed it, latest first. */ changedIn: number[] };
/** The contract's line for a source, with what leans on it. `leans` is null when that did not come. */
export type SourceRow = { ref: Ref; title: string | null; features: Pick<Source['features'], 'publisher' | 'kind' | 'publishedAt'>; leaningClaims: number; leans: Lean[] | null };
/** One sentence that leans on one passage. `said` finds it on its page: a sentence id or a claim key. */
export type Lean = { source: string; passage: string; text: string; against: boolean; claim: Pick<Claim, 'id' | 'version'> | null; page: { ref: Ref; title: string } | null; said: string };

type Read<Request, Result> = (request: Request) => Result | Promise<Result>;
/** The map as it is, or as it was on a day. */
export type ReadMap = Read<{ questionId: string; asOf?: string }, DriverMap>;
/** One source and the passages asked for, or all of them. */
export type ReadSource = Read<{ sourceRef: Ref; passages?: string[] }, Source>;
/** The page as it is, or as it was on a day. */
export type ReadPage = Read<{ pageId: string; asOf?: string }, Page>;
/** An answer that is here already comes at once, without a promise. */
export type Reads = {
  /** The home page of a topic, or of the first one asked. */
  readHome: Read<{ topic: string | null }, HomeData>;
  readMap: ReadMap; readPage: ReadPage; readSource: ReadSource;
  /** The claims in force, now or on a day. */
  readClaims: Read<{ data: HomeData; asOf?: string }, Claim[]>;
  /** What leans on the sources, now or on a day. */
  readLeans: Read<{ data: HomeData; asOf?: string }, Lean[]>;
  listPages: Read<HomeData, PageRow[]>;
  listSources: Read<HomeData, SourceRow[]>;
};
