import type {Pool,PoolClient} from 'pg';
import {KnowledgeRefSchema,type SourceUpsert} from '@commerce/knowledge-contracts';
import type {SourceFeatures,SourceLine} from '@commerce/knowledge-contracts/v2';
import {UNDECLARED,firstFeatures,type ReadContext,type SourceListPort} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {cutPassages,sourceTitle} from '@commerce/knowledge-core/passages';
import {digest} from '@commerce/knowledge-core/utils';
import {asReader} from './claims.ts';
import {assertSourceContext,cuttable} from './passages.ts';

type Queryable=Pick<PoolClient,'query'>;
interface LineRow {object_id:string;version_id:string;digest:string;cut:number;features:SourceFeatures|null;title:string|null;payload:SourceUpsert|null;text:string|null;opening:string|null}
/**
 * One row for each source this reader may read, behind the same gate as `readSource`, in the order in which the sources first came in. A writer holds
 * the project lock while it numbers its event, so whatever comes in while someone is paging lands after every page already read.
 * `after` is the last one already listed, or empty. Its place is looked up here, so that the cursor carries no number from which to tell what lies between,
 * and it is found also when that source was taken back. One that was never this reader's, put into a cursor by hand, answers as one that does not exist.
 * With `asOf` it is the version that was newest then; who may read it is asked of today, as everywhere.
 */
async function lineRows(db:Queryable,{scope,principal}:ReadContext,asOf:string|null,after:string,limit:number):Promise<LineRow[]>{
  // A library that was just filled has no statistics yet, and then a plain join reads a whole table again for every source. So each is looked up by its whole key.
  const its=(table:string,more='')=>`(SELECT * FROM ${table} x WHERE x.project_id=$1 AND x.space_id=$2 AND x.object_id=h.object_id AND x.version_id=h.wanted${more} OFFSET 0)`;
  return (await db.query<LineRow>(`WITH came AS MATERIALIZED (SELECT data->'sourceRef'->>'objectId' AS object_id,min(sequence) AS first,
        (array_agg(data->'sourceRef'->>'versionId' ORDER BY sequence DESC) FILTER(WHERE occurred_at<=$4::timestamptz))[1] AS then_version
      FROM ccl_knowledge_events WHERE project_id=$1 AND kind='SourceRegistered' GROUP BY 1),
    heads AS MATERIALIZED (SELECT object_id,head_version FROM ccl_knowledge_source_heads WHERE project_id=$1 AND space_id=$2 AND NOT revoked AND readers ? $3),
    listed AS MATERIALIZED (SELECT h.object_id,COALESCE(e.first,0) AS came,CASE WHEN $4::timestamptz IS NULL THEN h.head_version ELSE e.then_version END AS wanted
      FROM heads h LEFT JOIN came e ON e.object_id=h.object_id WHERE (COALESCE(e.first,0),h.object_id)>(COALESCE((SELECT c.first FROM came c JOIN ccl_knowledge_source_heads o ON o.project_id=$1 AND o.space_id=$2 AND o.object_id=c.object_id AND o.readers ? $3 WHERE c.object_id=$5),0),$5::text))
    SELECT v.object_id,v.version_id,h.came,v.payload->>'contentDigest' AS digest,COALESCE(v.passage_cut,1) AS cut,f.features,f.title,p.text AS opening,
      CASE WHEN f.features IS NULL THEN v.payload END AS payload,CASE WHEN f.features IS NULL OR f.title IS NULL AND p.text IS NULL THEN v.payload #>> '{custody,text}' END AS text
    FROM listed h JOIN LATERAL ${its('ccl_knowledge_source_versions')} v ON ${cuttable}
      LEFT JOIN LATERAL ${its('ccl_knowledge_source_features')} f ON true
      LEFT JOIN LATERAL ${its('ccl_knowledge_source_passages',' AND x.passage=1')} p ON true
    ORDER BY h.came,h.object_id LIMIT $6`,[scope.projectId,scope.spaceId,principal.id,asOf,after,limit])).rows;
}
/** By source version, the claims that `leanedOnBy` would name over all its passages, counted once each however many passages they stand on. */
async function leaning(db:Queryable,{scope}:ReadContext,rows:readonly LineRow[],asOf:string|null,hidden:readonly string[]):Promise<Map<string,number>>{
  // Asked claim by claim how it stands, a ledger without statistics is read through once for each. So the ones that fell are gathered in one pass, which
  // `NOT IN` keeps in a hash whatever the planner believes. Nothing comes back from replaced or withdrawn, so one such change is enough, and no change has
  // to be compared with another. A claim has its first change from the moment it is written, so `at` says whether it was there.
  const found=await db.query<{key:string;claims:number}>(`SELECT t.key,count(DISTINCT t.id)::int AS claims
    FROM (SELECT c.id,x->'sourceRef'->>'objectId'||'/'||(x->'sourceRef'->>'versionId') AS key
      FROM ccl_knowledge_claims c CROSS JOIN LATERAL jsonb_array_elements(c.draft->'supports') x
      WHERE c.project_id=$1 AND c.space_id=$2 AND ($4::timestamptz IS NULL OR c.at<=$4::timestamptz) AND c.id||'/'||c.version<>ALL($5::text[])
        AND c.id||'/'||c.version NOT IN(SELECT claim_id||'/'||claim_version FROM ccl_knowledge_claim_changes
          WHERE project_id=$1 AND space_id=$2 AND ($4::timestamptz IS NULL OR at<=$4::timestamptz) AND standing->>'state' IN('replaced','withdrawn'))) t
    WHERE t.key=ANY($3::text[]) GROUP BY 1`,
    [scope.projectId,scope.spaceId,rows.map(row=>`${row.object_id}/${row.version_id}`),asOf,hidden]);
  return new Map(found.rows.map(row=>[row.key,row.claims]));
}
function lineOf({scope}:ReadContext,row:LineRow,claims:number):SourceLine{
  // What was stored before there were features or passages is worked out here, as `readSource` does.
  const features=row.features??firstFeatures(row.payload!,row.text!,UNDECLARED),{publisher,kind,publishedAt}=features;
  return {sourceRef:{...scope,domain:'source',objectId:row.object_id,versionId:row.version_id,contentDigest:row.digest},
    title:row.title??sourceTitle(row.opening??cutPassages(row.text!,row.cut)[0]?.text??''),publisher,kind,publishedAt,leaningClaims:Math.min(claims,100_000)};
}
export function createPgSourceLines(pool:Pool):SourceListPort{return{
  async sources(context,{asOf,cursor,limit}){
    assertSourceContext(context);
    const binding=digest({port:'sources',scope:context.scope,principal:context.principal.id,purpose:context.purpose,asOf:asOf??null});let after='';
    if(cursor)try{const parsed=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
      if(parsed.binding!==binding)throw new Error('cursor mismatch');after=KnowledgeRefSchema.shape.objectId.parse(parsed.after);
    }catch{throw new KnowledgeError('INVALID_CURSOR','Cursor does not match this list, space, purpose and time',400);}
    const read=async(db:Queryable,hidden:string[]|null)=>{
      const rows=await lineRows(db,context,asOf??null,after,limit+1),shown=rows.slice(0,limit),last=shown.at(-1);
      const counts=hidden===null?new Map<string,number>():await leaning(db,context,shown,asOf??null,hidden);
      return {sources:shown.map(row=>lineOf(context,row,counts.get(`${row.object_id}/${row.version_id}`)??0)),
        nextCursor:rows.length>limit?Buffer.from(JSON.stringify({binding,after:last!.object_id})).toString('base64url'):null};
    };
    // Where no claims were ever kept there are none to count.
    const kept=(await pool.query<{there:boolean}>(`SELECT to_regclass('ccl_knowledge_claims') IS NOT NULL AS there`)).rows[0]!.there;
    return kept?asReader(pool,context,(client,_args,_readable,hidden)=>read(client,hidden)):read(pool,null);
  },
};}
