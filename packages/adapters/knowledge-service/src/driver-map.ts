import type {Pool} from 'pg';
import type {MapPort} from '@commerce/knowledge-application';
import {arrowHistory,asReader} from './claims.ts';
import {elsewhereOf,placementHistory} from './placements.ts';
import {questionHistory} from './questions.ts';

/** Reads the four ledgers in one snapshot. The map is worked out from them each time and kept nowhere. */
export function createPgMap(pool:Pool):MapPort{
  return {history:(context,{questionId,asOf=null})=>asReader(pool,context,async(client,args,_readable,hidden)=>({
    rounds:(await client.query<{round:number;started_at:Date;ended_at:Date|null}>(`SELECT round,started_at,ended_at FROM ccl_knowledge_rounds
      WHERE project_id=$1 AND space_id=$2 AND ($3::timestamptz IS NULL OR started_at<=$3::timestamptz) ORDER BY round`,[...args,asOf])).rows
      .map(row=>({round:row.round,startedAt:row.started_at.toISOString(),endedAt:row.ended_at?.toISOString()??null})),
    claims:await arrowHistory(client,args,{asOf,hidden}),
    places:await placementHistory(client,args,{questionId,asOf,hidden}),
    elsewhere:await elsewhereOf(client,args,questionId),
    questions:await questionHistory(client,args,{questionId,asOf,reader:context.principal.id}),
  }))};
}
