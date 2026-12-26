import type {Pool,PoolClient} from 'pg';
import type {KnowledgeRef,Scope,SourceUpsert} from '@commerce/knowledge-contracts';
import {SourceSchema,type HeardFrom,type SourceFeatures} from '@commerce/knowledge-contracts/v2';
import {FeatureProposalSchema,applyFeatures,authorizeCapability,programFeatures,type ClaimLookup,type CountableSource,type FeatureProposal,type SourceFeaturePort,type SourceOwnerPort,type SourcePassagePort,type SourceWant} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {cutPassages,sourceTitle} from '@commerce/knowledge-core/passages';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {assertSourceContext,readableSource,type VersionKey} from './passages.ts';
import {capabilityTransaction,installCapabilityWriterGuards} from './transaction.ts';

/** Beside the source, never in its version. A deleted features row is worked out again up to what models and people had added. */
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

/**
 * Many sources at once, named by exact version or by who published them. For counting only, and only inside the service: it says where each passage
 * leads and asks for no reader, because a count is the same whoever looks. What cannot be cited by passage is left out.
 */
export async function readCountableSources(db:Pick<PoolClient,'query'>,scope:Scope,{versions,publishers}:SourceWant):Promise<CountableSource[]>{
  // Payloads are opened only where features or passages are not stored yet; `bare` finds those by their keys first.
  const rows=(await db.query<{object_id:string;version_id:string;digest:string;revoked:boolean;features:SourceFeatures|null;cut:number;ids:number[]|null;heard:Record<string,HeardFrom|null>|null;payload:SourceUpsert|null}>(`
    WITH bare AS MATERIALIZED (SELECT v.object_id,v.version_id FROM ccl_knowledge_source_versions v WHERE v.project_id=$1 AND v.space_id=$2 AND NOT EXISTS(
      SELECT 1 FROM ccl_knowledge_source_features f WHERE f.project_id=$1 AND f.space_id=$2 AND f.object_id=v.object_id AND f.version_id=v.version_id)),
    wanted AS (SELECT w.object_id,w.version_id FROM unnest($3::text[],$4::text[]) AS w(object_id,version_id)
      UNION SELECT f.object_id,f.version_id FROM ccl_knowledge_source_features f WHERE f.project_id=$1 AND f.space_id=$2 AND f.features->>'publisher'=ANY($5::text[])
      UNION SELECT b.object_id,b.version_id FROM bare b JOIN ccl_knowledge_source_versions v ON v.project_id=$1 AND v.space_id=$2 AND v.object_id=b.object_id AND v.version_id=b.version_id
        WHERE v.payload->>'publisher'=ANY($5::text[]))
    SELECT v.object_id,v.version_id,v.payload->>'contentDigest' AS digest,h.revoked,f.features,COALESCE(v.passage_cut,1) AS cut,p.ids,s.heard,
      CASE WHEN f.features IS NULL OR p.ids IS NULL THEN v.payload END AS payload
    FROM wanted w JOIN ccl_knowledge_source_versions v ON v.project_id=$1 AND v.space_id=$2 AND v.object_id=w.object_id AND v.version_id=w.version_id
    JOIN ccl_knowledge_source_heads h ON h.project_id=$1 AND h.space_id=$2 AND h.object_id=v.object_id
    LEFT JOIN ccl_knowledge_source_features f ON f.project_id=$1 AND f.space_id=$2 AND f.object_id=v.object_id AND f.version_id=v.version_id
    CROSS JOIN LATERAL (SELECT array_agg(x.passage ORDER BY x.passage) AS ids FROM ccl_knowledge_source_passages x
      WHERE x.project_id=$1 AND x.space_id=$2 AND x.object_id=v.object_id AND x.version_id=v.version_id) p
    CROSS JOIN LATERAL (SELECT jsonb_object_agg('p'||x.passage,x.heard_from) AS heard FROM ccl_knowledge_source_heard_from x
      WHERE x.project_id=$1 AND x.space_id=$2 AND x.object_id=v.object_id AND x.version_id=v.version_id) s`,
    [scope.projectId,scope.spaceId,versions.map(item=>item.objectId),versions.map(item=>item.versionId),publishers])).rows;
  return rows.flatMap(({payload,...row}):CountableSource[]=>{
    const custody=payload?.custody,text=custody?.mode==='managed_copy'?custody.text:null;
    if(payload&&(text===null||payload.sourceKind==='caller_feedback'))return [];
    const ids=row.ids?.map(id=>`p${id}`)??cutPassages(text!,row.cut).map(item=>item.id);
    return [{ref:{projectId:scope.projectId,spaceId:scope.spaceId,domain:'source',objectId:row.object_id,versionId:row.version_id,contentDigest:row.digest},revoked:row.revoked,
      features:row.features??programFeatures(payload!,text!),passages:ids.map(id=>({id,heardFrom:row.heard?.[id]??null}))}];
  });
}

function assertScope(ref:KnowledgeRef,{features,heardFrom}:FeatureProposal):void{
  const named=[...(features.mentions??[]).map(item=>item.pageRef),
    ...heardFrom.map(({heardFrom:from})=>!from||'name' in from?null:'sourceRef' in from?from.sourceRef:from.pageRef)];
  if(named.some(item=>item&&(item.projectId!==ref.projectId||item.spaceId!==ref.spaceId)))
    throw new KnowledgeError('REF_SCOPE_MISMATCH','A proposal cannot name anything outside the scope of its source',403);
}

export function createPgSourceFeatures(pool:Pool,options:{sources:SourceOwnerPort;passages:SourcePassagePort;writerGrant?:KnowledgeWriterGrant;
  /** Without it nothing is said about claims, as in a library that keeps none. */
  leaningOn?:ClaimLookup['leaningOn']}):SourceFeaturePort{return{
  async propose(context,ref,proposal,key){
    authorizeCapability(context,'sources:features');assertSourceContext(context,ref);
    const input=FeatureProposalSchema.parse(proposal),{model}=input;assertScope(ref,input);
    if(model===null&&context.principal.actor?.kind!=='human')
      throw new KnowledgeError('FEATURE_MODEL_REQUIRED','Only a person may settle a feature without naming a model',403);
    return capabilityTransaction(pool,context,'sources:features',key,{ref,proposal:input},options.writerGrant,async client=>{
      const source=await readableSource(client,context,ref);
      const {features,kept}=applyFeatures((await storedFeatures(client,ref))?.features??programFeatures(source.payload,source.text),input.features,model===null?null:{model});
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
    if(!features){const source=await readableSource(pool,context,ref);features=programFeatures(source.payload,source.text);}
    const from=new Map(heard.map(row=>[`p${row.passage}`,row.heard_from])),leaning=await options.leaningOn?.(context,record.ref);
    return SourceSchema.parse({record,title:saved?.title??sourceTitle(passages[0]?.text??''),features,
      passages:passages.filter(item=>!only||only.includes(item.id)).map(({id,text})=>({id,text,heardFrom:from.get(id)??null,leanedOnBy:leaning?.get(id)?.slice(0,1000)??[]}))});
  },
};}
