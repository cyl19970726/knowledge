import type {PoolClient} from 'pg';
import {PlacementSchema,type Placement,type Question} from '@commerce/knowledge-contracts/v2';
import {PERSON_ORIGINS,faultedIn,placesToFill,type DigestNote,type PlacedRow,type PlacesToFill,type ReadContext,type Stood} from '@commerce/knowledge-application';
import {here,ledgerRows,momentOf,readersOfClaims,scoped} from './claims.ts';

type Queryable=Pick<PoolClient,'query'>;
/** What a row holds that was written before there were these cells. */
const NO_SPOT={spot:false,called:null};
/** Rows as each was written, in that order, of the claims this reader hears of. */
export async function placementHistory(client:Queryable,args:readonly string[],{questionId,asOf=null,hidden=[]}:{questionId:string;asOf?:string|null;hidden?:readonly string[]}):Promise<Stood<Placement>[]>{
  return (await client.query<{at:Date;placement:PlacedRow}>(`SELECT at,placement FROM ccl_knowledge_placements WHERE ${here} AND question_id=$3 AND ($4::timestamptz IS NULL OR at<=$4::timestamptz)
    AND claim_id||'/'||claim_version<>ALL($5::text[]) ORDER BY seq`,[...args,questionId,asOf,hidden])).rows.map(row=>{const at=row.at.toISOString();return {at,value:{...NO_SPOT,...row.placement,at}};});
}
/** The topic of a source: the topmost question that a person asked, up from the one it was fetched for. What was fetched for none goes under what people most want to hear. */
const topicOf=async(client:Queryable,args:readonly string[],questionId:string|null)=>(await client.query<{question:Question}>(`WITH RECURSIVE up(id,steps) AS (SELECT COALESCE($3::text,(SELECT id FROM ccl_knowledge_questions
      WHERE ${here} AND question->>'from'=ANY($4) AND question->>'state' NOT IN('answered','parked') ORDER BY (question->>'impact')::int DESC,seq LIMIT 1)),0
    UNION ALL SELECT q.question->>'parent',up.steps+1 FROM up JOIN ccl_knowledge_questions q ON q.project_id=$1 AND q.space_id=$2 AND q.id=up.id WHERE q.question->>'parent' IS NOT NULL AND up.steps<100)
  SELECT q.question FROM up JOIN ccl_knowledge_questions q ON q.project_id=$1 AND q.space_id=$2 AND q.id=up.id WHERE q.question->>'from'=ANY($4) ORDER BY up.steps DESC LIMIT 1`,[...args,questionId,PERSON_ORIGINS])).rows[0]?.question;
/** By `id/version`, the claims that came in for a question which is not under this one. The first row of a claim says what it came in for; whatever moves it later may do so for another question. What came in for none may belong to any topic. */
export const elsewhereOf=async(client:Queryable,args:readonly string[],questionId:string):Promise<Set<string>>=>new Set((await client.query<{key:string}>(`WITH RECURSIVE under(id) AS (SELECT $3::text
    UNION SELECT q.id FROM under JOIN ccl_knowledge_questions q ON q.project_id=$1 AND q.space_id=$2 AND q.question->>'parent'=under.id)
  SELECT claim_id||'/'||claim_version AS key FROM ccl_knowledge_claim_changes WHERE ${here} AND from_state IS NULL AND question_id IS NOT NULL AND question_id NOT IN(SELECT id FROM under)`,[...args,questionId])).rows.map(row=>row.key));
/**
 * For a caller that holds the project's writer transaction: the arrows still to be placed under the topic of this question. Null where there are none, or no topic. `spoiled`: what became of the last answer about them, if it could not be used or never came.
 */
export async function placesLeft(client:PoolClient,context:ReadContext,questionId:string|null,spoiled:Pick<PlacesToFill,'again'|'unanswered'>):Promise<PlacesToFill|null>{
  const args=scoped(context),topic=await topicOf(client,args,questionId);if(!topic)return null;
  // A row that was refused because both models are of one family names no topic: that is for the owner of the space to put right, and no fault of the arrow.
  const notes=(await client.query<{note:DigestNote}>(`SELECT note FROM ccl_knowledge_digest_notes WHERE ${here} AND note->>'kind'='not_placed' AND note#>>'{detail,topic}'=$3 ORDER BY seq`,[...args,topic.id])).rows,readers=await readersOfClaims(client,args);
  return placesToFill({topic,claims:(await ledgerRows(client,context)).map(({claim})=>claim).filter(({kind})=>kind==='drives'),elsewhere:await elsewhereOf(client,args,topic.id),faulted:notes.flatMap(({note})=>faultedIn(note)??[]),
    placements:(await placementHistory(client,args,{questionId:topic.id})).map(({value})=>value),readersOf:({id,version})=>readers.get(`${id}/${version}`)??[],...spoiled});
}
/** For the same kind of caller. Every row of one placing is written in one moment, and that is no earlier than what is on the ledger already. */
export async function placeInto(client:PoolClient,context:ReadContext,rows:readonly PlacedRow[],clock:Date):Promise<void>{
  if(!rows.length)return;
  const now=await momentOf(client,context,clock);
  for(const row of rows){const {at,...placement}=PlacementSchema.parse({...row,at:now.toISOString()});
    await client.query(`INSERT INTO ccl_knowledge_placements(project_id,space_id,at,claim_id,claim_version,question_id,placement) VALUES($1,$2,$3,$4,$5,$6,$7)`,[...scoped(context),at,row.claim.id,row.claim.version,row.questionId,placement]);}
}
