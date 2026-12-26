import type {Pool,PoolClient} from 'pg';
import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import {SourceSchema,type HeardFrom,type SourceFeatures} from '@commerce/knowledge-contracts/v2';
import {FeatureProposalSchema,UNDECLARED,applyFeatures,authorizeCapability,firstFeatures,type FeatureProposal,type SourceFeaturePort,type SourceOwnerPort,type SourcePassagePort} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {cutPassages,sourceTitle} from '@commerce/knowledge-core/passages';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {assertSourceContext,readableSource,unreadableSources,type VersionKey} from './passages.ts';
import {capabilityTransaction,installCapabilityWriterGuards} from './transaction.ts';

/** Beside the source, never in its version. A deleted features row is worked out again up to what models and people had added, and without the name of whoever sent the source. */
export async function migrateSourceFeatures(pool:Pool):Promise<void>{await pool.query(`
 CREATE TABLE IF NOT EXISTS ccl_knowledge_source_features(project_id text NOT NULL,space_id text NOT NULL,object_id text NOT NULL,version_id text NOT NULL,
 features jsonb NOT NULL,proposed_by jsonb NOT NULL,PRIMARY KEY(project_id,space_id,object_id,version_id));
 ALTER TABLE ccl_knowledge_source_features ADD COLUMN IF NOT EXISTS title text;
 CREATE TABLE IF NOT EXISTS ccl_knowledge_source_heard_from(project_id text NOT NULL,space_id text NOT NULL,object_id text NOT NULL,version_id text NOT NULL,
 passage integer NOT NULL,heard_from jsonb,model text,proposed_by text NOT NULL,PRIMARY KEY(project_id,space_id,object_id,version_id,passage));`);
 await installCapabilityWriterGuards(pool,['ccl_knowledge_source_features','ccl_knowledge_source_heard_from']);}

const versionOf=(key:VersionKey)=>[key.projectId,key.spaceId,key.objectId,key.versionId];
/** Caller holds the project writer transaction. Touches neither the epoch nor any invalidity. `proposedBy` maps a cell to a principal; no title leaves the old one. */
export async function storeSourceFeatures(client:PoolClient,key:VersionKey,features:SourceFeatures,proposedBy:Record<string,string>={},title:string|null=null):Promise<void>{
  await client.query(`INSERT INTO ccl_knowledge_source_features(project_id,space_id,object_id,version_id,features,proposed_by,title) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(project_id,space_id,object_id,version_id) DO UPDATE SET features=EXCLUDED.features,proposed_by=ccl_knowledge_source_features.proposed_by||EXCLUDED.proposed_by,
      title=COALESCE(EXCLUDED.title,ccl_knowledge_source_features.title)`,
    [...versionOf(key),features,proposedBy,title]);
}
export const storedFeatures=async(db:Pick<PoolClient,'query'>,key:VersionKey)=>(await db.query<{features:SourceFeatures;proposedBy:Record<string,string>;title:string|null}>(
  `SELECT features,proposed_by AS "proposedBy",title FROM ccl_knowledge_source_features
  WHERE project_id=$1 AND space_id=$2 AND object_id=$3 AND version_id=$4`,versionOf(key))).rows[0];

function assertScope(ref:KnowledgeRef,{features,heardFrom}:FeatureProposal):void{
  const named=[...(features.mentions??[]).map(item=>item.pageRef),
    ...heardFrom.map(({heardFrom:from})=>!from||'name' in from?null:'sourceRef' in from?from.sourceRef:from.pageRef)];
  if(named.some(item=>item&&(item.projectId!==ref.projectId||item.spaceId!==ref.spaceId)))
    throw new KnowledgeError('REF_SCOPE_MISMATCH','A proposal cannot name anything outside the scope of its source',403);
}

export function createPgSourceFeatures(pool:Pool,options:{sources:SourceOwnerPort;passages:SourcePassagePort;writerGrant?:KnowledgeWriterGrant}):SourceFeaturePort{return{
  async propose(context,ref,proposal,key){
    authorizeCapability(context,'sources:features');assertSourceContext(context,ref);
    const input=FeatureProposalSchema.parse(proposal),{model}=input;assertScope(ref,input);
    if(model===null&&context.principal.actor?.kind!=='human')
      throw new KnowledgeError('FEATURE_MODEL_REQUIRED','Only a person may settle a feature without naming a model',403);
    return capabilityTransaction(pool,context,'sources:features',key,{ref,proposal:input},options.writerGrant,async client=>{
      const source=await readableSource(client,context,ref);
      const {features,kept}=applyFeatures((await storedFeatures(client,ref))?.features??firstFeatures(source.payload,source.text,UNDECLARED),input.features,model===null?null:{model});
      const changed=Object.keys(input.features).filter(name=>!kept.includes(name));
      await storeSourceFeatures(client,ref,features,Object.fromEntries(changed.map(name=>[name,context.principal.id])));
      if(!input.heardFrom.length)return {features,kept};
      const known=new Set(cutPassages(source.text,source.cut).map(item=>item.id));
      if(input.heardFrom.some(item=>!known.has(item.passage)))throw new KnowledgeError('PASSAGE_UNKNOWN','This source version has no such passage',422);
      const written=await client.query<{passage:number}>(`INSERT INTO ccl_knowledge_source_heard_from(project_id,space_id,object_id,version_id,passage,heard_from,model,proposed_by)
        SELECT $1,$2,$3,$4,x.passage,x.heard_from,$6,$7 FROM jsonb_to_recordset($5::jsonb) AS x(passage integer,heard_from jsonb)
        ON CONFLICT(project_id,space_id,object_id,version_id,passage) DO UPDATE SET heard_from=EXCLUDED.heard_from,model=EXCLUDED.model,proposed_by=EXCLUDED.proposed_by
        WHERE ccl_knowledge_source_heard_from.model IS NOT NULL OR EXCLUDED.model IS NULL RETURNING passage`,
        [...versionOf(ref),JSON.stringify(input.heardFrom.map(item=>({passage:Number(item.passage.slice(1)),heard_from:item.heardFrom}))),model,context.principal.id]);
      const taken=new Set(written.rows.map(row=>`p${row.passage}`));
      return {features,kept:[...kept,...input.heardFrom.map(item=>item.passage).filter(id=>!taken.has(id))]};
    },async(_result,client)=>{await readableSource(client,context,ref);});
  },
  async readSource(context,ref,only){
    assertSourceContext(context,ref);
    const saved=await storedFeatures(pool,ref);
    const heard=(await pool.query<{passage:number;heard_from:HeardFrom|null}>(`SELECT passage,heard_from FROM ccl_knowledge_source_heard_from
      WHERE project_id=$1 AND space_id=$2 AND object_id=$3 AND version_id=$4`,versionOf(ref))).rows;
    // The words come last: their read checks the rights, and without them nothing collected above leaves this function.
    const record=await options.sources.readRecord(context.scope,ref,context),passages=record&&await options.passages.passages(context,ref);
    if(!record||!passages)return null;
    let features=saved?.features;
    if(!features){const source=await readableSource(pool,context,ref);features=firstFeatures(source.payload,source.text,UNDECLARED);}
    const from=new Map(heard.map(row=>[`p${row.passage}`,row.heard_from]));
    return SourceSchema.parse({record,title:saved?.title??sourceTitle(passages[0]?.text??''),features,
      passages:passages.filter(item=>!only||only.includes(item.id)).map(({id,text})=>({id,text,heardFrom:from.get(id)??null,leanedOnBy:[]}))});
  },
  async unreadable(context,refs){assertSourceContext(context);return unreadableSources(pool,context,refs);},
};}
