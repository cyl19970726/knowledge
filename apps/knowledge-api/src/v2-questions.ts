import type {Pool} from 'pg';
import {createQuestionApplication,type KnowledgeApplication,type QuestionApplication,type ReadContext} from '@commerce/knowledge-application';
import {createPgClaimLookup,createPgQuestions,migrateQuestions} from '@commerce/knowledge-service-adapter';
import {KnowledgeError,type KnowledgeStore} from '@commerce/knowledge-core/types';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {mountV2,type V2Host} from './v2-route.ts';

const PAGE_BYTES=1_000_000;
type Reader=Pick<KnowledgeApplication,'inspectWikiCandidate'|'readCandidate'>;
/** The current version of a page through the bounded page read: published, valid, reviewed for this purpose, its sources readable by this principal. */
export const currentPageReader=(store:Pick<KnowledgeStore,'head'>,reader:Reader)=>async(context:ReadContext,pageRef:{objectId:string})=>{
  const head=await store.head(context.scope.projectId,pageRef.objectId);if(!head)return null;
  try{return await reader.readCandidate(context,await reader.inspectWikiCandidate(context,{...context.scope,domain:'knowledge',...head,contentDigest:null}),PAGE_BYTES);
  }catch(error){if(error instanceof KnowledgeError&&error.status<500)return null;throw error;}
};
/** The question ledger. Mounted only where writing is allowed, behind the same authentication as v1. Handing one back without a source comes in by `put_back`. */
export async function mountV2Questions(host:V2Host,options:{pool:Pool;writerGrant:KnowledgeWriterGrant;store:Pick<KnowledgeStore,'head'>;reader:Reader}):Promise<Pick<QuestionApplication,'nothingFound'>>{
  await migrateQuestions(options.pool);
  const questions=createQuestionApplication({port:createPgQuestions(options.pool,{writerGrant:options.writerGrant,now:host.now}),readPage:currentPageReader(options.store,options.reader),
    readClaim:createPgClaimLookup(options.pool).find,
    onUnread:(id,error)=>process.stderr.write(`Question ${id} went out without what it hangs on: ${error instanceof Error?error.message:'unknown error'}\n`)});
  mountV2(host,'putQuestion',questions.putQuestion);mountV2(host,'takeQuestion',questions.takeQuestion);mountV2(host,'questions',questions.questions);
  return questions;
}
