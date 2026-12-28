// The one way these pages read a library, in the shapes of contract v2. Two things answer it: the made-up sample (sample/) and a running service
// (service.ts). It began as a copy of apps/knowledge-web/src/driver-map/library.ts, which goes away with the web pages. It holds the reads these
// pages make.
import type { Chain, Claim, Conclusion, DriverMap, FoundFor, Question, Round, Source, SourceLine, Unfinished } from '@commerce/knowledge-contracts/v2';

export type Ref = SourceLine['sourceRef'];
/** Every version of every claim, and for which question each was taken in. Null where the library does not say that of them, which is not the same as that they were for none. */
export type Claims = { claims: Claim[]; foundFor: FoundFor[] | null };
export type Rounds = { rounds: Round[]; unfinished: Unfinished };
export interface Library {
  /** What it holds is made up. */
  readonly synthetic: boolean;
  /** The first asked comes first. */
  questions(): Promise<Question[]>;
  map(request: { questionId: string }): Promise<DriverMap>;
  /** The rounds, oldest first, and which of the stored sources are not worked through yet. */
  rounds(request: { questionId: string }): Promise<Rounds>;
  claims(): Promise<Claims>;
  sources(): Promise<SourceLine[]>;
  readSource(request: { sourceRef: Ref; passages?: string[] }): Promise<Source>;
  /** The latest one. Null when nobody has written any, or none that this reader may see. */
  conclusion(request: { questionId: string }): Promise<Conclusion | null>;
  /** How its claims hang together, step by step, as it was last put together. Null when nobody has, or none that this reader may see. */
  chain(request: { questionId: string }): Promise<Chain | null>;
}

/** untold: it came, and does not say something that would be needed. closed: the library does not offer this yet. missing: it has no such thing. refused: this reader may not see it. barred: the sign-in does not open this library at all. expired: it did, and no longer does. failed: anything else, worth trying again. */
export type Why = 'untold' | 'closed' | 'missing' | 'refused' | 'barred' | 'expired' | 'failed';
export class NotRead extends Error {
  readonly why: Why;
  constructor(why: Why, message: string) { super(message); this.why = why; }
}
export const whyOf = (error: unknown): Why => error instanceof NotRead ? error.why : 'failed';
