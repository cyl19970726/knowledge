// What the pages need beyond contract v2.
import type { Claim, DriverMap, Page, Question, Round, Rules, Source } from '@commerce/knowledge-contracts/v2';

/** One exact version of a page or a source. */
export type Ref = Page['pageRef'];
/** Everything the home page needs to begin with. Past maps, pages and sources are read when they are opened. Rounds run oldest first. */
export type HomeData = {
  synthetic: boolean; now: DriverMap;
  /** Every version of every claim. */ claims: Claim[]; /** The first asked comes first, as the service lists them. */ questions: Question[];
  rounds: Round[]; limits: Pick<Rules['limits'], 'modelCallsPerDay'>;
};

/** Not in the contract, which has no port that lists pages or sources. These are the fields the two lists show. */
export type PageRow = { pageRef: Ref; kind: Page['kind']; title: string; /** The first sentence of its current view. */ now: string | null; needsReview: number; /** The rounds that changed it, latest first. */ changedIn: number[] };
export type SourceRow = { ref: Ref; title: string | null; features: Source['features']; leans: Lean[] };
/** One sentence that leans on one passage. `said` finds it on its page: a sentence id or a claim key. */
export type Lean = { passage: string; text: string; against: boolean; claim: Pick<Claim, 'id' | 'version'> | null; page: { ref: Ref; title: string } | null; said: string };

type Read<Request, Result> = (request: Request) => Result | Promise<Result>;
/** The contract's `map`: as it is, or as it was on a day. */
export type ReadMap = Read<{ questionId: string; asOf?: string }, DriverMap>;
/** The contract's `read_source`: one source and the passages asked for, or all of them. */
export type ReadSource = Read<{ sourceRef: Ref; passages?: string[] }, Source>;
/** The contract's `read_page`: the page as it is, or as it was on a day. */
export type ReadPage = Read<{ pageId: string; asOf?: string }, Page>;
export type Reads = {
  /** The current map with the claims, questions and rounds beside it, read again. */
  readHome: () => HomeData | Promise<HomeData>;
  readMap: ReadMap; readPage: ReadPage; readSource: ReadSource;
  listPages: () => PageRow[] | Promise<PageRow[]>;
  /** What leans on each source as it is, or as it was on a day. */
  listSources: Read<{ asOf?: string }, SourceRow[]>;
};
