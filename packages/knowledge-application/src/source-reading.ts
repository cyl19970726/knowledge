import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import type {SourcePassage} from '@commerce/knowledge-core/passages';
import type {ReadContext} from './index.ts';

export interface PassageHit {sourceRef:KnowledgeRef;title:string|null;passage:string;text:string;score:number}
/**
 * Passages of managed copies this caller may read; anything else is absent, not explained.
 * Caller feedback is bound to one purpose, so it is never cut and never found here.
 */
export interface SourcePassagePort {
  /** Word overlap over the newest version of each source, best first and always in the same order. */
  search(context:ReadContext,query:string,limit?:number):Promise<PassageHit[]>;
  /** One passage of one exact version, older versions included. */
  passage(context:ReadContext,sourceRef:KnowledgeRef,id:string):Promise<SourcePassage|null>;
  passages(context:ReadContext,sourceRef:KnowledgeRef):Promise<SourcePassage[]|null>;
}

export * from './source-features.ts';
export * from './independent-sources.ts';
