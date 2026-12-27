import type {Pool,PoolClient} from 'pg';
import type {KnowledgeRef,SourceUpsert} from '@commerce/knowledge-contracts';
import type {Question} from '@commerce/knowledge-contracts/v2';
import {UNDECLARED,fillKnown,firstFeatures,leaseHolds,reportedFeatures,sameSource,type CapabilityContext,type LibrarySourcePort,type SourcePutBack} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {readableSource} from './passages.ts';
import {storeSourceFeatures,storedFeatures} from './source-features.ts';
import {upsertSourceInTransaction} from './sources.ts';
import {capabilityTransaction} from './transaction.ts';

/** Only looks. Moving the question on is up to whoever digests what was handed in. */
async function assertQuestion(client:PoolClient,{scope}:CapabilityContext,{questionId,leaseId}:SourcePutBack,now:Date):Promise<void>{
  if(questionId===null)return;
  const found=(await client.query<{question:Question;lease_id:string|null}>('SELECT question,lease_id FROM ccl_knowledge_questions WHERE project_id=$1 AND space_id=$2 AND id=$3',[scope.projectId,scope.spaceId,questionId])).rows[0];
  if(!found)throw new KnowledgeError('QUESTION_UNKNOWN','This question is not in this space',422);
  if(leaseId!==null&&!leaseHolds(found.question,found.lease_id,leaseId,now))throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease does not hold the question, or has ended',409);
}
/** The version already stored when its owner sends the same source again, so that a new title or feature makes no new one. Any other refusal is left to the upsert. */
async function storedVersion(client:PoolClient,{scope,principal}:CapabilityContext,sent:SourceUpsert):Promise<KnowledgeRef|null>{
  const {adapterId,externalObjectId,externalVersion}=sent.externalIdentity;
  const row=(await client.query<{object_id:string;version_id:string;payload:SourceUpsert}>(`SELECT v.object_id,v.version_id,v.payload
    FROM ccl_knowledge_source_heads h JOIN ccl_knowledge_source_versions v USING(project_id,space_id,object_id)
    WHERE h.project_id=$1 AND h.space_id=$2 AND h.adapter_id=$3 AND h.external_id=$4 AND v.external_version=$5
      AND h.head_version=$6 AND h.owner_id=$7 AND NOT h.revoked`,[scope.projectId,scope.spaceId,adapterId,externalObjectId,externalVersion,sent.expectedSourceHead,principal.id])).rows[0];
  if(!row||sent.existingObjectId&&sent.existingObjectId!==row.object_id)return null;
  if(row.version_id!==sent.expectedSourceHead||!sameSource(row.payload,sent))
    throw new KnowledgeError('SOURCE_VERSION_CONFLICT','This version of the source is already stored and differs from what was sent',409);
  return {...scope,domain:'source',objectId:row.object_id,versionId:row.version_id,contentDigest:row.payload.contentDigest};
}
export function createPgLibrarySources(pool:Pool,options:{writerGrant:KnowledgeWriterGrant;readerIds?:readonly string[];now?:()=>Date}):LibrarySourcePort{return{
  put:(context,input,key)=>capabilityTransaction(pool,context,'sources:put-back',key,input,options.writerGrant,async(client,id)=>{
    await assertQuestion(client,context,input,options.now?.()??new Date());
    const ref=await storedVersion(client,context,input.source)??(await upsertSourceInTransaction(client,context,input.source,id,options)).ref;
    const {payload,text}=await readableSource(client,context,ref);
    const known={...reportedFeatures(input.source),...input.features};
    const {features,kept}=fillKnown(await storedFeatures(client,ref)??{features:firstFeatures(payload,text,UNDECLARED),proposedBy:{}},known,context.principal);
    const filled=Object.keys(known).filter(name=>!kept.includes(name));
    await storeSourceFeatures(client,ref,features,Object.fromEntries(filled.map(name=>[name,context.principal.id])),input.title);
    return ref;
  },async(ref,client)=>{await readableSource(client,context,ref);}),
};}
