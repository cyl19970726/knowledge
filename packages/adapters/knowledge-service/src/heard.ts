import type {PoolClient} from 'pg';
import type {ClaimRef,FoundFor} from '@commerce/knowledge-contracts/v2';

/** Who may hear a question. Once a person has asked the same, it is that person's and everybody hears it. */
export const HEARD=(question:string,reader:string)=>`(${question}->>'from'<>'unknown' OR ${question}#>>'{cameFrom,sourceRef,objectId}' IS NULL OR EXISTS(SELECT 1 FROM ccl_knowledge_source_heads h
  WHERE h.project_id=$1 AND h.space_id=$2 AND h.object_id=${question}#>>'{cameFrom,sourceRef,objectId}' AND h.readers ? ${reader}))`;
/**
 * For a caller inside `asReader`: the question each of these claims was taken in for, in the order they are given. The first row of a claim says so; whatever moves it later may do so for another question.
 * One that this reader may not hear is passed over for the nearest above it that they may, as they stood at that moment, so that nothing tells of it.
 */
export async function foundForOf(client:Pick<PoolClient,'query'>,args:readonly string[],claims:readonly ClaimRef[],{asOf,reader}:{asOf:string|null;reader:string}):Promise<FoundFor[]>{
  const rows=(await client.query<{n:number;id:string|null}>(`WITH RECURSIVE first AS (SELECT w.n,x.question_id FROM unnest($3::text[],$4::text[]) WITH ORDINALITY w(id,version,n)
      JOIN ccl_knowledge_claim_changes x ON x.project_id=$1 AND x.space_id=$2 AND x.claim_id=w.id AND x.claim_version=w.version AND x.from_state IS NULL),
    up(began,id,steps) AS (SELECT DISTINCT question_id,question_id,0 FROM first WHERE question_id IS NOT NULL
      UNION ALL SELECT up.began,q.question->>'parent',up.steps+1 FROM up JOIN ccl_knowledge_questions q ON q.project_id=$1 AND q.space_id=$2 AND q.id=up.id WHERE q.question->>'parent' IS NOT NULL AND up.steps<100),
    near AS (SELECT DISTINCT ON(up.began) up.began,up.id FROM up JOIN LATERAL(SELECT question FROM ccl_knowledge_question_changes
        WHERE project_id=$1 AND space_id=$2 AND question_id=up.id AND ($5::timestamptz IS NULL OR at<=$5::timestamptz) ORDER BY seq DESC LIMIT 1) c ON ${HEARD('c.question','$6')} ORDER BY up.began,up.steps)
    SELECT first.n::int,near.id FROM first LEFT JOIN near ON near.began=first.question_id`,[...args,claims.map(({id})=>id),claims.map(({version})=>version),asOf,reader])).rows,found=new Map(rows.map(({n,id})=>[n,id]));
  return claims.map(({id,version},index)=>({claim:{id,version},questionId:found.get(index+1)??null}));
}
