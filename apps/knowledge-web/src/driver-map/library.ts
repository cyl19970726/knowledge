// The one way the pages read the library, in the shapes of contract v2. Two things answer it: the made-up demo (demo.ts) and a running service (service.ts).
import type { Claim, DriverMap, Page, PageLine, Question, Round, Rules, Source, SourceLine } from '@commerce/knowledge-contracts/v2';

export type Limits = Pick<Rules['limits'], 'modelCallsPerDay'>;
export interface Library {
  /** What it holds is made up, and the page says so. */
  readonly synthetic: boolean;
  /** The first asked comes first. */
  questions(): Promise<Question[]>;
  map(request: { questionId: string; asOf?: string }): Promise<DriverMap>;
  /** Oldest first. */
  rounds(request: { questionId: string }): Promise<{ rounds: Round[]; limits: Limits }>;
  /** Every version of every claim, as they are or as they were on a day. */
  claims(request: { asOf?: string }): Promise<Claim[]>;
  pages(): Promise<PageLine[]>;
  readPage(request: { pageId: string; asOf?: string }): Promise<Page>;
  sources(): Promise<SourceLine[]>;
  readSource(request: { sourceRef: Page['pageRef']; passages?: string[] }): Promise<Source>;
}

/** closed: the library does not offer this yet. missing: it has no such thing. refused: this reader may not see it. barred: the connection file does not open this library at all. expired: it did, and no longer does. failed: anything else, worth trying again. */
export type Why = 'closed' | 'missing' | 'refused' | 'barred' | 'expired' | 'failed';
export class NotRead extends Error {
  readonly why: Why;
  constructor(why: Why, message: string) { super(message); this.why = why; }
}
export const whyOf = (error: unknown): Why => error instanceof NotRead ? error.why : 'failed';
