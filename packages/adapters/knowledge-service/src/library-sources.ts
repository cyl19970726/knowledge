import type {Pool,PoolClient} from 'pg';
import type {KnowledgeRef,SourceUpsert} from '@commerce/knowledge-contracts';
import type {Question} from '@commerce/knowledge-contracts/v2';
import {UNDECLARED,fillKnown,firstFeatures,leaseHolds,reportedFeatures,sameSource,sameWithoutVersion,warnOfUnsaved,type CapabilityContext,type LibrarySourcePort,type SourcePutBack} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {readableSource} from './passages.ts';
import {cameIn} from './questions.ts';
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
/**
 * The version already stored when its owner sends the same source again, so that a new title or feature makes no new one. Whoever names no version
 * and sends other words hears which version there is. Any other refusal is left to the upsert.
 */
async function storedVersion(client:PoolClient,{scope,principal}:CapabilityContext,sent:SourceUpsert):Promise<KnowledgeRef|null>{
  const {adapterId,externalObjectId,externalVersion}=sent.externalIdentity,seen=sent.expectedSourceHead;
  const rows=(await client.query<{object_id:string;version_id:string;external_version:string;newest:boolean;payload:SourceUpsert}>(`SELECT v.object_id,v.version_id,v.external_version,v.version_id=h.head_version AS newest,v.payload
    FROM ccl_knowledge_source_heads h JOIN ccl_knowledge_source_versions v USING(project_id,space_id,object_id)
    WHERE h.project_id=$1 AND h.space_id=$2 AND h.adapter_id=$3 AND h.external_id=$4 AND h.owner_id=$6 AND NOT h.revoked
      AND (v.version_id=h.head_version OR v.external_version=$5)`,[scope.projectId,scope.spaceId,adapterId,externalObjectId,externalVersion,principal.id])).rows;
  const newest=rows.find(row=>row.newest),refOf=(row:{object_id:string;version_id:string;payload:SourceUpsert}):KnowledgeRef=>
    ({...scope,domain:'source',objectId:row.object_id,versionId:row.version_id,contentDigest:row.payload.contentDigest});
  if(!newest||sent.existingObjectId&&sent.existingObjectId!==newest.object_id)return null;
  if(seen===null&&sameWithoutVersion(newest.payload,sent))return refOf(newest);
  if(seen!==newest.version_id)
    throw new KnowledgeError('SOURCE_HEAD_CONFLICT',`This source is stored already and differs from what was sent. Its version now is ${newest.version_id}; to hand in a newer one, name that in expectedSourceHead`,409);
  const named=rows.find(row=>row.external_version===externalVersion);
  if(!named)return null;
  if(named!==newest||!sameSource(named.payload,sent))
    throw new KnowledgeError('SOURCE_VERSION_CONFLICT','This version of the source is already stored and differs from what was sent',409);
  return refOf(named);
}
export function createPgLibrarySources(pool:Pool,options:{writerGrant:KnowledgeWriterGrant;readerIds?:readonly string[];realNow?:()=>number}):LibrarySourcePort{return{
  put:(context,input,key,warn)=>capabilityTransaction(pool,context,'sources:put-back',key,input,options.writerGrant,async(client,id)=>{
    await assertQuestion(client,context,input,new Date(options.realNow?.()??Date.now()));
    const there=await storedVersion(client,context,input.source),ref=there??(await upsertSourceInTransaction(client,context,input.source,id,options)).ref;
    // Who names no version has not seen what is there by now, so what somebody put right stays.
    const held=await storedFeatures(client,ref),seen=there===null||input.source.expectedSourceHead!==null;
    const {payload,text}=await readableSource(client,context,ref);warnOfUnsaved(payload,input.source,warn);
    const known={...reportedFeatures(input.source),...input.features};
    const {features,kept}=fillKnown(held??{features:firstFeatures(payload,text,UNDECLARED),proposedBy:{}},known,context.principal,seen);
    const filled=Object.keys(known).filter(name=>!kept.includes(name));
    await storeSourceFeatures(client,ref,features,Object.fromEntries(filled.map(name=>[name,context.principal.id])),seen?input.title:held?.title??input.title);
    if(input.questionId!==null&&input.leaseId!==null)await cameIn(client,context,{questionId:input.questionId,leaseId:input.leaseId});
    return ref;
  },async(ref,client)=>{warnOfUnsaved((await readableSource(client,context,ref)).payload,input.source,warn);}),
};}
