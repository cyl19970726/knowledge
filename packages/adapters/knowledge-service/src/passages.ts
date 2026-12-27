import type {Pool,PoolClient} from 'pg';
import type {KnowledgeRef,SourceUpsert} from '@commerce/knowledge-contracts';
import type {PassageHit,ReadContext,SourcePassagePort,SourceTitlePort} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {cutPassages,sourceTitle,type SourcePassage} from '@commerce/knowledge-core/passages';
import {planPassageQuery} from '@commerce/knowledge-core/passage-query';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {installCapabilityWriterGuards} from './transaction.ts';
import {MAX_QUERY_CHARS} from '@commerce/knowledge-application';

const MAX_QUERY=MAX_QUERY_CHARS,MAX_HITS=100;
export type VersionKey=Pick<KnowledgeRef,'projectId'|'spaceId'|'objectId'|'versionId'>;
export const cuttable=`v.payload #>> '{custody,mode}'='managed_copy' AND v.payload->>'sourceKind' IS DISTINCT FROM 'caller_feedback'`;
/** A null `passage_cut` marks a source stored before cuts were recorded: it belongs to cut 1 whatever the current version is. */
const cutOf='COALESCE(v.passage_cut,1)';
/** The one gate in front of a source's own words. $1..$4 name the exact version, $5 the reader. */
const readable=(which:string)=>`FROM ccl_knowledge_source_versions v JOIN ccl_knowledge_source_heads h USING(project_id,space_id,object_id)
      WHERE v.project_id=$1 AND v.space_id=$2 AND ${which} AND NOT h.revoked AND h.readers ? $5 AND ${cuttable}`;
const readableVersion=readable('v.object_id=$3 AND v.version_id=$4');
/** How much of a query a text has. $4..$6 are its terms, their patterns and what each weighs. */
const scored=(text:string)=>`CROSS JOIN LATERAL (SELECT lower(normalize(${text},NFKC)) AS body OFFSET 0) n
        CROSS JOIN LATERAL (SELECT sum(t.weight)::int AS score FROM unnest($4::text[],$5::text[],$6::int[]) AS t(term,pattern,weight)
          WHERE CASE WHEN t.pattern IS NULL THEN position(t.term in n.body)>0 ELSE n.body ~ t.pattern END) lex`;
interface HitRow {object_id:string;version_id:string;passage:number;text:string;score:number;digest:string;title:string|null}
const hitOf=({scope}:ReadContext,row:HitRow):PassageHit=>({sourceRef:{...scope,domain:'source',objectId:row.object_id,versionId:row.version_id,contentDigest:row.digest},title:row.title,passage:`p${row.passage}`,text:row.text,score:row.score});
function assertQuery(query:string,limit:number):void{
  if(!query.trim()||query.length>MAX_QUERY||!Number.isInteger(limit)||limit<1||limit>MAX_HITS)
    throw new KnowledgeError('PASSAGE_SEARCH_INPUT',`A query of 1..${MAX_QUERY} characters and a limit of 1..${MAX_HITS} are required`,422);
}

/** Derived rows: they can be deleted and cut again. What makes that repeatable, `passage_cut`, lives with the source version. */
export async function migrateSourcePassages(pool:Pool):Promise<void>{await pool.query(`
 ALTER TABLE ccl_knowledge_source_versions ADD COLUMN IF NOT EXISTS passage_cut smallint;
 CREATE TABLE IF NOT EXISTS ccl_knowledge_source_passages(project_id text NOT NULL,space_id text NOT NULL,object_id text NOT NULL,
 version_id text NOT NULL,passage integer NOT NULL,start_at integer NOT NULL,end_at integer NOT NULL,text text NOT NULL,cut smallint NOT NULL,
 PRIMARY KEY(project_id,space_id,object_id,version_id,passage));
 -- The cost is honest: priced like a plain function, the planner computes the grams of every row instead of using the index.
 CREATE OR REPLACE FUNCTION ccl_source_passage_grams(raw text) RETURNS text[] LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE COST 10000 AS $grams$
   SELECT COALESCE(array_agg(DISTINCT substr(s.body,n,2)),'{}'::text[])
   FROM (SELECT lower(normalize(raw,NFKC)) AS body) s,generate_series(1,char_length(s.body)-1) AS n
 $grams$;
 CREATE INDEX IF NOT EXISTS ccl_source_passages_gin ON ccl_knowledge_source_passages USING gin (ccl_source_passage_grams(text));`);
 await installCapabilityWriterGuards(pool,['ccl_knowledge_source_passages']);}

/** Caller holds the project writer transaction. Touches neither the epoch nor any invalidity: no page depends on these rows. */
export async function storeSourcePassages(client:PoolClient,key:VersionKey,text:string,cut:number):Promise<void>{
  const passages=cutPassages(text,cut);
  await client.query(`INSERT INTO ccl_knowledge_source_passages(project_id,space_id,object_id,version_id,passage,start_at,end_at,text,cut)
    SELECT $1,$2,$3,$4,x.passage,x.start_at,x.end_at,x.text,$8
    FROM unnest($5::int[],$6::int[],$7::text[]) WITH ORDINALITY AS x(start_at,end_at,text,passage) ON CONFLICT DO NOTHING`,
    [key.projectId,key.spaceId,key.objectId,key.versionId,passages.map(item=>item.start),passages.map(item=>item.end),passages.map(item=>item.text),cut]);
}

export function assertSourceContext(context:ReadContext,ref?:KnowledgeRef):void{
  const {scope,principal}=context;
  if(scope.projectId!==principal.projectId||!principal.spaceIds.includes(scope.spaceId)||!principal.purposes.includes(context.purpose)||
    ref&&(ref.projectId!==scope.projectId||ref.spaceId!==scope.spaceId||ref.domain!=='source'))
    throw new KnowledgeError('SOURCE_FORBIDDEN','Source is outside the authorized context',403);
}
function assertDigest(ref:KnowledgeRef,digest:string):void{
  if(ref.contentDigest!==null&&digest!==ref.contentDigest)throw new KnowledgeError('SOURCE_DIGEST_MISMATCH','Exact source digest differs',409);
}
/** The stored source behind an exact ref, or a refusal that does not say which rule closed it. */
export async function readableSource(db:Pick<PoolClient,'query'>,context:ReadContext,ref:KnowledgeRef):Promise<{payload:SourceUpsert;text:string;cut:number}>{
  const row=(await db.query<{payload:SourceUpsert;text:string;cut:number}>(`SELECT v.payload,v.payload #>> '{custody,text}' AS text,${cutOf} AS cut ${readableVersion}`,
    [ref.projectId,ref.spaceId,ref.objectId,ref.versionId,context.principal.id])).rows[0];
  if(!row)throw new KnowledgeError('SOURCE_UNREADABLE','Source content is unavailable or revoked',403);
  assertDigest(ref,row.payload.contentDigest);return row;
}

/** The same gate for many at once, without their words. */
export async function unreadableSources(db:Pick<PoolClient,'query'>,{scope,principal}:ReadContext,refs:readonly KnowledgeRef[]):Promise<KnowledgeRef[]>{
  const open=new Set((await db.query<{version:string}>(`SELECT v.object_id||'/'||v.version_id AS version ${readable('(v.object_id::text,v.version_id::text) IN (SELECT * FROM unnest($3::text[],$4::text[]))')}`,
    [scope.projectId,scope.spaceId,refs.map(ref=>ref.objectId),refs.map(ref=>ref.versionId),principal.id])).rows.map(row=>row.version));
  return refs.filter(ref=>ref.projectId!==scope.projectId||ref.spaceId!==scope.spaceId||!open.has(`${ref.objectId}/${ref.versionId}`));
}

/** The cutter refuses the text, or the database refuses these very rows. A lock, a full disk or a lost connection would meet the next source as well; a connection lost without a code fails at the rollback. */
const isOwnFault=(error:unknown):boolean=>{const code=(error as {code?:unknown}|null)?.code;
  return error instanceof KnowledgeError||typeof code!=='string'||/^(?:22|23|54)[0-9A-Z]{3}$/.test(code);};
/** Somebody else held what this needed. The same again usually goes through. */
const BUSY=new Set<unknown>(['40001','40P01','55P03']),MAX_BUSY=3;
export interface SkippedSource {spaceId:string;objectId:string;versionId:string;reason:string}
export interface PgSourcePassages extends SourcePassagePort,SourceTitlePort {
  /**
   * Cuts sources that have no passages yet, a small transaction at a time. Stopping loses nothing; the next run goes on.
   * A source that cannot be cut is named in `skipped` and does not hold up the others; the next run tries it again.
   * Anything that is not the fault of that one source ends the run instead, a lock held by others only after a few tries.
   */
  backfill(projectId:string,options?:{signal?:AbortSignal;batch?:number}):Promise<{done:number;skipped:SkippedSource[]}>;
}
export function createPgSourcePassages(pool:Pool,options:{writerGrant?:KnowledgeWriterGrant}={}):PgSourcePassages{
  async function read(context:ReadContext,ref:KnowledgeRef,passage:number|null):Promise<SourcePassage[]|null>{
    assertSourceContext(context,ref);
    const stored=`FROM ccl_knowledge_source_passages p WHERE p.project_id=$1 AND p.space_id=$2 AND p.object_id=$3 AND p.version_id=$4`;
    const row=(await pool.query<{digest:string;cut:number;stored:SourcePassage[]|null;text:string|null}>(`SELECT v.payload->>'contentDigest' AS digest,${cutOf} AS cut,
      (SELECT json_agg(json_build_object('id','p'||p.passage,'start',p.start_at,'end',p.end_at,'text',p.text) ORDER BY p.passage)
        ${stored} AND ($6::int IS NULL OR p.passage=$6)) AS stored,
      CASE WHEN EXISTS(SELECT 1 ${stored}) THEN NULL ELSE v.payload #>> '{custody,text}' END AS text
      ${readableVersion}`,
      [ref.projectId,ref.spaceId,ref.objectId,ref.versionId,context.principal.id,passage])).rows[0];
    if(!row)return null;
    assertDigest(ref,row.digest);
    if(row.text===null)return row.stored??[];
    // Not backfilled yet: cut it now, exactly as the backfill will.
    return cutPassages(row.text,row.cut).filter(item=>passage===null||item.id===`p${passage}`);
  }
  /** Keys first, so that a batch opens only the payloads it may need. */
  const uncut=async(db:Pick<PoolClient,'query'>,projectId:string,limit:number,skipped:readonly SkippedSource[])=>(await db.query<{space_id:string;object_id:string;version_id:string;cut:number;text:string}>(`
    WITH missing AS MATERIALIZED (SELECT v.space_id,v.object_id,v.version_id FROM ccl_knowledge_source_versions v WHERE v.project_id=$1 AND NOT EXISTS(
      SELECT 1 FROM ccl_knowledge_source_passages p WHERE p.project_id=$1 AND p.space_id=v.space_id AND p.object_id=v.object_id AND p.version_id=v.version_id)
      AND NOT EXISTS(SELECT 1 FROM unnest($3::text[],$4::text[],$5::text[]) AS s(space_id,object_id,version_id) WHERE (s.space_id,s.object_id,s.version_id)=(v.space_id,v.object_id,v.version_id)))
    SELECT v.space_id,v.object_id,v.version_id,${cutOf} AS cut,v.payload #>> '{custody,text}' AS text
    FROM missing JOIN ccl_knowledge_source_versions v USING(space_id,object_id,version_id) WHERE v.project_id=$1 AND ${cuttable} LIMIT $2`,
    [projectId,limit,skipped.map(item=>item.spaceId),skipped.map(item=>item.objectId),skipped.map(item=>item.versionId)])).rows;
  return {
    async search(context,query,limit=20){
      assertSourceContext(context);assertQuery(query,limit);
      const {terms,termsDropped}=planPassageQuery(query),reader=[context.scope.projectId,context.scope.spaceId,context.principal.id];
      const [{uncut:waiting}]=(await pool.query<{uncut:number}>(`WITH missing AS MATERIALIZED (SELECT h.object_id,h.head_version FROM ccl_knowledge_source_heads h
          WHERE h.project_id=$1 AND h.space_id=$2 AND NOT h.revoked AND h.readers ? $3 AND NOT EXISTS(
            SELECT 1 FROM ccl_knowledge_source_passages p WHERE p.project_id=$1 AND p.space_id=$2 AND p.object_id=h.object_id AND p.version_id=h.head_version))
        SELECT count(*)::int AS uncut FROM missing m JOIN ccl_knowledge_source_versions v ON v.project_id=$1 AND v.space_id=$2 AND v.object_id=m.object_id AND v.version_id=m.head_version
        WHERE ${cuttable}`,reader)).rows;
      if(!terms.length)return {hits:[],uncut:waiting,termsDropped};
      // Grams only narrow the candidates down; the score decides what matches.
      const rows=(await pool.query<Omit<HitRow,'title'>&{given:string|null;opening:string}>(`WITH hits AS (
        SELECT p.object_id,p.version_id,p.passage,p.text,lex.score
        FROM ccl_knowledge_source_heads h JOIN ccl_knowledge_source_passages p
          ON p.project_id=h.project_id AND p.space_id=h.space_id AND p.object_id=h.object_id AND p.version_id=h.head_version
        ${scored('p.text')}
        WHERE h.project_id=$1 AND h.space_id=$2 AND NOT h.revoked AND h.readers ? $3 AND lex.score>0
          AND ccl_source_passage_grams(p.text) && ARRAY(SELECT unnest(ccl_source_passage_grams(t.spelling)) FROM unnest($7::text[]) AS t(spelling))
        ORDER BY lex.score DESC,p.object_id,p.passage LIMIT $8)
        SELECT hits.*,v.payload->>'contentDigest' AS digest,f.title AS given,(SELECT left(p.text,600) FROM ccl_knowledge_source_passages p WHERE p.project_id=$1 AND p.space_id=$2
          AND p.object_id=hits.object_id AND p.version_id=hits.version_id AND p.passage=1) AS opening
        FROM hits JOIN ccl_knowledge_source_versions v ON v.project_id=$1 AND v.space_id=$2 AND v.object_id=hits.object_id AND v.version_id=hits.version_id
          LEFT JOIN ccl_knowledge_source_features f ON f.project_id=$1 AND f.space_id=$2 AND f.object_id=hits.object_id AND f.version_id=hits.version_id
        ORDER BY hits.score DESC,hits.object_id,hits.passage`,
        [...reader,terms.map(term=>term.spellings[0]),terms.map(term=>term.pattern),terms.map(term=>term.weight),terms.flatMap(term=>term.spellings),limit])).rows;
      return {uncut:waiting,termsDropped,hits:rows.map(row=>hitOf(context,{...row,title:row.given??sourceTitle(row.opening)}))};
    },
    async searchTitles(context,query,limit,except){
      assertSourceContext(context);assertQuery(query,limit);
      const {terms}=planPassageQuery(query);if(!terms.length)return [];
      return (await pool.query<HitRow>(`SELECT p.object_id,p.version_id,p.passage,p.text,lex.score,v.payload->>'contentDigest' AS digest,f.title
        FROM ccl_knowledge_source_heads h
          JOIN ccl_knowledge_source_features f ON f.project_id=h.project_id AND f.space_id=h.space_id AND f.object_id=h.object_id AND f.version_id=h.head_version
          JOIN ccl_knowledge_source_passages p ON p.project_id=h.project_id AND p.space_id=h.space_id AND p.object_id=h.object_id AND p.version_id=h.head_version AND p.passage=1
          JOIN ccl_knowledge_source_versions v ON v.project_id=h.project_id AND v.space_id=h.space_id AND v.object_id=h.object_id AND v.version_id=h.head_version
        ${scored('f.title')}
        WHERE h.project_id=$1 AND h.space_id=$2 AND NOT h.revoked AND h.readers ? $3 AND f.title IS NOT NULL AND lex.score>0 AND h.object_id<>ALL($7::text[])
        ORDER BY lex.score DESC,p.object_id LIMIT $8`,
        [context.scope.projectId,context.scope.spaceId,context.principal.id,terms.map(term=>term.spellings[0]),terms.map(term=>term.pattern),terms.map(term=>term.weight),except.map(ref=>ref.objectId),limit])).rows.map(row=>hitOf(context,row));
    },
    async passage(context,ref,id){
      if(!/^p[1-9]\d{0,4}$/.test(id))throw new KnowledgeError('PASSAGE_ID_INVALID','Expected a passage id such as p3',422);
      return (await read(context,ref,Number(id.slice(1))))?.[0]??null;
    },
    passages:(context,ref)=>read(context,ref,null),
    async backfill(projectId,{signal,batch=5}={}){
      let done=0,busy=0;const skipped:SkippedSource[]=[];
      // The first look takes no lock, so a start with nothing to do disturbs nobody.
      while(!signal?.aborted&&(await uncut(pool,projectId,1,skipped)).length){
        const client=await pool.connect();
        try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,projectId,options.writerGrant);
          const rows=await uncut(client,projectId,batch,skipped),failed:SkippedSource[]=[];
          for(const row of rows){
            const key={spaceId:row.space_id,objectId:row.object_id,versionId:row.version_id};
            await client.query('SAVEPOINT one_source');
            try{await storeSourcePassages(client,{projectId,...key},row.text,row.cut);}
            catch(error){if(!isOwnFault(error))throw error;await client.query('ROLLBACK TO SAVEPOINT one_source');failed.push({...key,reason:error instanceof Error?error.message:String(error)});}
          }
          await client.query('COMMIT');done+=rows.length-failed.length;skipped.push(...failed);busy=0;
        }catch(error){await client.query('ROLLBACK').catch(()=>{});if(!BUSY.has((error as {code?:unknown}|null)?.code)||++busy>MAX_BUSY)throw error;}finally{client.release();}
        await new Promise(resolve=>setTimeout(resolve,50*4**busy)); // Leaves the project lock to whoever is waiting for it.
      }
      return {done,skipped};
    },
  };
}
