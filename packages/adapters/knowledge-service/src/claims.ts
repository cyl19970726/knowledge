import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {ClaimDraftSchema,ClaimSchema,type Actor,type Claim,type ClaimDraft,type ClaimRef,type Rules,type StateChange} from '@commerce/knowledge-contracts/v2';
import {aliasesOf,hiddenClaims,parseSubmission,publishClaim,restateClaims,settleClaim,type ClaimLedger,type ClaimLookup,type ClaimMove,type ClaimPort,type LedgerClaim,type NamedSubmission,type ReadContext} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {readCountableSources} from './source-features.ts';
import {installCapabilityWriterGuards} from './transaction.ts';

/** One frozen row per version, and beside it one row each time something worked out about it changes. Neither touches the epoch or the invalidities. */
export async function migrateClaims(pool:Pool):Promise<void>{
  await pool.query(`CREATE TABLE IF NOT EXISTS ccl_knowledge_claims(
      project_id text NOT NULL,space_id text NOT NULL,id text NOT NULL,version text NOT NULL,seq bigint GENERATED ALWAYS AS IDENTITY,
      at timestamptz NOT NULL,draft jsonb NOT NULL,searched_against jsonb,reviewed_by jsonb NOT NULL,
      PRIMARY KEY(project_id,space_id,id,version),UNIQUE(project_id,space_id,seq));
    CREATE TABLE IF NOT EXISTS ccl_knowledge_claim_changes(
      project_id text NOT NULL,space_id text NOT NULL,claim_id text NOT NULL,claim_version text NOT NULL,seq bigint GENERATED ALWAYS AS IDENTITY,
      at timestamptz NOT NULL,from_state text,standing jsonb NOT NULL,because jsonb,decided_by jsonb,
      PRIMARY KEY(project_id,space_id,claim_id,claim_version,seq),UNIQUE(project_id,space_id,seq));
    ALTER TABLE ccl_knowledge_claim_changes ADD COLUMN IF NOT EXISTS round integer,ADD COLUMN IF NOT EXISTS question_id text;
    CREATE TABLE IF NOT EXISTS ccl_knowledge_renames(
      project_id text NOT NULL,space_id text NOT NULL,name text NOT NULL,was text NOT NULL,object_id text NOT NULL,version_id text NOT NULL,passage text NOT NULL,
      PRIMARY KEY(project_id,space_id,name,was,object_id,version_id));
    CREATE OR REPLACE FUNCTION ccl_claims_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Published claims are frozen and their changes append only'; END; $$;
    DROP TRIGGER IF EXISTS ccl_claims_immutable ON ccl_knowledge_claims;
    CREATE TRIGGER ccl_claims_immutable BEFORE UPDATE OR DELETE ON ccl_knowledge_claims FOR EACH ROW EXECUTE FUNCTION ccl_claims_reject_mutation();
    DROP TRIGGER IF EXISTS ccl_claim_changes_immutable ON ccl_knowledge_claim_changes;
    CREATE TRIGGER ccl_claim_changes_immutable BEFORE UPDATE OR DELETE ON ccl_knowledge_claim_changes FOR EACH ROW EXECUTE FUNCTION ccl_claims_reject_mutation()`);
  await installCapabilityWriterGuards(pool,['ccl_knowledge_claims','ccl_knowledge_claim_changes','ccl_knowledge_renames']);
}
function scoped(context:ReadContext):[string,string]{
  const {scope,principal}=context;
  if(scope.projectId!==principal.projectId||!principal.spaceIds.includes(scope.spaceId)||!principal.purposes.includes(context.purpose))
    throw new KnowledgeError('SCOPE_FORBIDDEN','Project, space or purpose is not authorized',403);
  return [scope.projectId,scope.spaceId];
}
type Queryable=Pick<PoolClient,'query'>;
type ClaimRow={seq:string;id:string;version:string;at:Date;draft:ClaimDraft;searched_against:Claim['searchedAgainst'];reviewed_by:Actor;
  standing:Pick<Claim,'independent'|'confidence'|'state'|'replacedBy'|'replacedWhy'|'judgedBy'>};
type ChangeRow={seq:string;claim_id:string;claim_version:string;from_state:Claim['state']|null;to_state:Claim['state'];at:Date;because:StateChange['because']};
const claimOf=(row:ClaimRow):Claim=>({id:row.id,version:row.version,...row.draft,searchedAgainst:row.searched_against,reviewedBy:row.reviewed_by,...row.standing});
const here='project_id=$1 AND space_id=$2';
/** Every claim as its last row up to that moment left it, oldest first. Without a limit all of them come. */
const claimRows=async(db:Queryable,args:readonly string[],{asOf=null,after='0',hidden=[],limit=null}:{asOf?:string|null;after?:string;hidden?:readonly string[];limit?:number|null}={})=>
  (await db.query<ClaimRow>(`SELECT c.seq,c.id,c.version,c.at,c.draft,c.searched_against,c.reviewed_by,s.standing FROM ccl_knowledge_claims c JOIN LATERAL(
      SELECT x.standing FROM ccl_knowledge_claim_changes x WHERE x.project_id=c.project_id AND x.space_id=c.space_id AND x.claim_id=c.id AND x.claim_version=c.version
        AND ($3::timestamptz IS NULL OR x.at<=$3::timestamptz) ORDER BY x.seq DESC LIMIT 1) s ON true
    WHERE c.project_id=$1 AND c.space_id=$2 AND c.seq>$4::bigint AND c.id||'/'||c.version<>ALL($5::text[]) ORDER BY c.seq LIMIT $6::int`,[...args,asOf,after,hidden,limit])).rows;

/** A claim's way into or through the ledger, and the round and question that brought it about. */
export interface ClaimOccasion {round:number|null;questionId:string|null}
const OUTSIDE:ClaimOccasion={round:null,questionId:null};
async function recordMoves(client:PoolClient,context:ReadContext,moves:readonly ClaimMove[],at:string,{round,questionId}:ClaimOccasion,by:Actor|null=null):Promise<void>{
  for(const [index,{claim:moved,from,because}] of moves.entries()){
    const {id,version,searchedAgainst,reviewedBy,independent,confidence,state,replacedBy,replacedWhy,judgedBy,...draft}=ClaimSchema.parse(moved);
    if(from===null)await client.query(`INSERT INTO ccl_knowledge_claims(project_id,space_id,id,version,at,draft,searched_against,reviewed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [...scoped(context),id,version,at,ClaimDraftSchema.parse(draft),searchedAgainst,reviewedBy]);
    await client.query(`INSERT INTO ccl_knowledge_claim_changes(project_id,space_id,claim_id,claim_version,at,from_state,standing,because,decided_by,round,question_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [...scoped(context),id,version,at,from,{independent,confidence,state,replacedBy,replacedWhy,judgedBy},because,index===0?by:null,round,questionId]);
  }
}
const onLedger=async(client:PoolClient,context:ReadContext)=>(await claimRows(client,scoped(context))).map((row):LedgerClaim=>({claim:claimOf(row),publishedAt:row.at.toISOString()}));
/** The pages of this space lend their names, and so does whatever a source says was renamed, so that one speaker under two names counts as one. */
async function ledgerOf(client:PoolClient,context:ReadContext,claims:readonly LedgerClaim[],now:Date,rules:Rules):Promise<ClaimLedger>{
  const pages=(await client.query<{object_id:string;title:string;identity:{key:string;aliases:string[]}}>(`SELECT r.object_id,r.title,r.payload->'content'->'identity' AS identity
    FROM ccl_knowledge_heads h JOIN ccl_knowledge_revisions r USING(project_id,object_id,version_id)
    WHERE h.project_id=$1 AND r.kind='wiki_page' AND r.payload->'binding'->>'spaceId'=$2`,scoped(context))).rows;
  const renamed=(await client.query<{name:string;was:string}>(`SELECT DISTINCT n.name,n.was FROM ccl_knowledge_renames n JOIN ccl_knowledge_source_heads h USING(project_id,space_id,object_id)
    WHERE ${here} AND NOT h.revoked ORDER BY n.name,n.was`,scoped(context))).rows;
  return {claims,now,rules,aliases:aliasesOf(pages.map(row=>({objectId:row.object_id,names:[row.title,row.identity.key,...row.identity.aliases]})),renamed),
    sources:want=>readCountableSources(client,context.scope,want)};
}
/** For a caller that holds the project's writer transaction. One that the gate turns away stays out together with whatever leans on it; the others go in. */
export async function publishInto(client:PoolClient,context:ReadContext,submissions:readonly NamedSubmission[],{now,rules,...occasion}:{now:Date;rules:Rules}&ClaimOccasion){
  const published:ClaimRef[]=[],refused:{id:string;code:string;message:string}[]=[];if(!submissions.length)return {published,refused};
  let ledger=await ledgerOf(client,context,await onLedger(client,context),now,rules);
  for(const {id,made,...submission} of submissions)try{
    const moves=await publishClaim(parseSubmission(submission),context.scope,ledger,made),at=now.toISOString();
    await recordMoves(client,context,moves,at,occasion);
    const moved=new Map(moves.map(({claim})=>[claim.version,claim]));published.push({id:moves[0]!.claim.id,version:made.version});
    ledger={...ledger,claims:[...ledger.claims.map(item=>({...item,claim:moved.get(item.claim.version)??item.claim})),{claim:moves[0]!.claim,publishedAt:at}]};
  }catch(error){if(!(error instanceof KnowledgeError)||error.status>=500)throw error;refused.push({id,code:error.code,message:error.message});}
  return {published,refused};
}
/** For the same kind of caller: everything worked out again as things stand now. */
export async function restateInto(client:PoolClient,context:ReadContext,{now,rules,...occasion}:{now:Date;rules:Rules}&ClaimOccasion):Promise<ClaimMove[]>{
  const moves=await restateClaims(await ledgerOf(client,context,await onLedger(client,context),now,rules));
  await recordMoves(client,context,moves,now.toISOString(),occasion);return moves;
}

/** One snapshot for the rights and the rows, so that a claim published in between cannot slip past the first and into the second. */
export async function asReader<T>(pool:Pool,context:ReadContext,apply:(client:PoolClient,args:[string,string],readable:ReadonlySet<string>,hidden:string[])=>Promise<T>):Promise<T>{
  const args=scoped(context),client=await pool.connect();
  try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    // A source that was taken back still names its readers.
    const readable=new Set((await client.query<{object_id:string}>(`SELECT object_id FROM ccl_knowledge_source_heads WHERE ${here} AND readers ? $3`,[...args,context.principal.id])).rows.map(row=>row.object_id));
    const claims=(await client.query<ClaimRef&{sources:string[];because:ClaimRef[]}>(`SELECT id,version,draft->'because' AS because,jsonb_path_query_array(draft,'$.supports[*].sourceRef.objectId')
        ||jsonb_path_query_array(draft,'$.opposes[*].sourceRef.objectId')||jsonb_path_query_array(draft,'$.view.saidIn.sourceRef.objectId') AS sources
      FROM ccl_knowledge_claims WHERE ${here} ORDER BY seq`,args)).rows;
    const result=await apply(client,args,readable,[...hiddenClaims(claims,readable)]);await client.query('COMMIT');return result;
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
/** Two looks at the ledger for the ports beside it. Where no claims were ever kept there are none to see. */
export function createPgClaimLookup(pool:Pool):ClaimLookup{
  const kept=async()=>(await pool.query<{there:boolean}>(`SELECT to_regclass('ccl_knowledge_claims') IS NOT NULL AS there`)).rows[0]!.there;
  return {
    find:async(context,{id,version})=>!await kept()?null:asReader(pool,context,async(client,args,_readable,hidden)=>{
      if(hidden.includes(`${id}/${version}`))return null;
      const row=(await client.query<{text:string}>(`SELECT draft->>'text' AS text FROM ccl_knowledge_claims WHERE ${here} AND id=$3 AND version=$4`,[...args,id,version])).rows[0];
      return row??null;}),
    leaningOn:async(context,{objectId,versionId})=>{
      const leaning=new Map<string,ClaimRef[]>();if(!await kept())return leaning;
      const rows=await asReader(pool,context,async(client,args,_readable,hidden)=>(await client.query<ClaimRef&{passage:string}>(`SELECT c.id,c.version,x->>'passage' AS passage
        FROM ccl_knowledge_claims c CROSS JOIN LATERAL jsonb_array_elements(c.draft->'supports') x JOIN LATERAL(SELECT y.standing->>'state' AS state FROM ccl_knowledge_claim_changes y
          WHERE y.project_id=c.project_id AND y.space_id=c.space_id AND y.claim_id=c.id AND y.claim_version=c.version ORDER BY y.seq DESC LIMIT 1) s ON true
        WHERE c.project_id=$1 AND c.space_id=$2 AND x->'sourceRef'->>'objectId'=$3 AND x->'sourceRef'->>'versionId'=$4
          AND s.state NOT IN('replaced','withdrawn') AND c.id||'/'||c.version<>ALL($5::text[]) ORDER BY c.seq`,[...args,objectId,versionId,hidden])).rows);
      for(const {id,version,passage} of rows)leaning.set(passage,[...leaning.get(passage)??[],{id,version}]);
      return leaning;},
    inForce:async context=>!await kept()?[]:asReader(pool,context,async(client,args,_readable,hidden)=>(await claimRows(client,args,{hidden})).map(claimOf)
      .filter(({state})=>state==='standing'||state==='contested'||state==='needs_review')),
  };
}

/** Every write holds the project row lock taken by the writer authority check, so two writers are served one after the other. */
export function createPgClaims(pool:Pool,options:{writerGrant:KnowledgeWriterGrant;now?:()=>Date}):ClaimPort{
  const clock=()=>options.now?.()??new Date();
  /** Works out the moves from the ledger as it is under the lock, then writes them down, all with one time. The first move is the one `by` decided on. */
  async function write(context:ReadContext,work:(claims:readonly LedgerClaim[],now:Date,client:PoolClient)=>Promise<ClaimMove[]>|ClaimMove[],by:Actor|null=null):Promise<ClaimMove[]>{
    scoped(context);const client=await pool.connect();
    try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,context.scope.projectId,options.writerGrant);
      const now=clock(),moves=await work(await onLedger(client,context),now,client);
      await recordMoves(client,context,moves,now.toISOString(),OUTSIDE,by);
      await client.query('COMMIT');return moves;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  /** Order of arrival: whatever is written while someone is paging lands after every page already read. */
  async function page<R extends {seq:string}>(context:ReadContext,port:'claims'|'changes',{asOf,cursor,limit}:{asOf?:string;cursor?:string;limit:number},rowsAfter:(after:string)=>Promise<R[]>){
    const binding=digest({port,args:scoped(context),purpose:context.purpose,asOf:asOf??null});let after='0';
    if(cursor)try{const parsed=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
      if(parsed.binding!==binding||!/^\d{1,18}$/.test(parsed.after))throw new Error('cursor mismatch');after=parsed.after;
    }catch{throw new KnowledgeError('INVALID_CURSOR','Cursor does not match this list, space, purpose and time',400);}
    const rows=await rowsAfter(after),shown=rows.slice(0,limit);
    return {rows:shown,nextCursor:rows.length>limit?Buffer.from(JSON.stringify({binding,after:shown.at(-1)!.seq})).toString('base64url'):null};
  }
  return {
    publish:async(context,submission,rules)=>(await write(context,async(claims,now,client)=>
      publishClaim(submission,context.scope,await ledgerOf(client,context,claims,now,rules),{id:randomUUID(),version:randomUUID()})))[0]!.claim,
    restate:async(context,rules)=>(await write(context,async(claims,now,client)=>restateClaims(await ledgerOf(client,context,claims,now,rules)))).map(move=>move.claim),
    settle:async(context,claim,to,by)=>(await write(context,claims=>settleClaim(claim,to,by,claims.map(item=>item.claim)),by))[0]!.claim,
    claims:(context,request)=>asReader(pool,context,async(client,args,readable,hidden)=>{
      const {rows,nextCursor}=await page(context,'claims',request,after=>claimRows(client,args,{asOf:request.asOf??null,after,hidden,limit:request.limit+1}));
      // Nothing leans on a passage that was only searched, so the claim stays and just that passage goes.
      const searched=(found:Claim['searchedAgainst'])=>found&&{...found,passages:found.passages.filter(cite=>readable.has(cite.sourceRef.objectId))};
      return {claims:rows.map(row=>claimOf({...row,searched_against:searched(row.searched_against)})),nextCursor};
    }),
    changes:(context,request)=>asReader(pool,context,async(client,args,_readable,hidden)=>{
      const {rows,nextCursor}=await page(context,'changes',request,async after=>(await client.query<ChangeRow>(`SELECT seq,claim_id,claim_version,from_state,standing->>'state' AS to_state,at,because
        FROM ccl_knowledge_claim_changes WHERE ${here} AND ($3::timestamptz IS NULL OR at<=$3::timestamptz) AND seq>$4::bigint AND claim_id||'/'||claim_version<>ALL($5::text[])
          AND from_state IS DISTINCT FROM (standing->>'state') ORDER BY seq LIMIT $6::int`,[...args,request.asOf??null,after,hidden,request.limit+1])).rows);
      return {changes:rows.map(row=>({claim:{id:row.claim_id,version:row.claim_version},from:row.from_state,to:row.to_state,at:row.at.toISOString(),because:row.because})),nextCursor};
    }),
  };
}
