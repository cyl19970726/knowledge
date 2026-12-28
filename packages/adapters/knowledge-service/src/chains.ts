import type {Pool,PoolClient} from 'pg';
import {ChainRowSchema,type ChainRow,type ClaimRef} from '@commerce/knowledge-contracts/v2';
import {joinToDo,type ChainPort,type JoinToDo,type JoinTry,type ReadContext,type ShownClaim,type Stood} from '@commerce/knowledge-application';
import {asReader,here,momentIn,readersOfClaims,scoped,tookDown,versionsAt} from './claims.ts';
import {underQuestions,type UnderQuestions} from './conclusions.ts';
import {HEARD} from './heard.ts';
import {placementHistory} from './placements.ts';

type Queryable=Pick<PoolClient,'query'>;
type Row=JoinTry&{questionId:string;at:string};
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
const rowsOf=async(client:Queryable,args:readonly string[],{questionIds=null,asOf=null}:{questionIds?:readonly string[]|null;asOf?:string|null}={}):Promise<Row[]>=>(await client.query<{question_id:string;at:Date;chain:ChainRow|null;failed:boolean;shown:ShownClaim[]}>(`SELECT question_id,at,chain,failed,shown FROM ccl_knowledge_chains
  WHERE ${here} AND ($3::text[] IS NULL OR question_id=ANY($3::text[])) AND ($4::timestamptz IS NULL OR at<=$4::timestamptz) ORDER BY seq`,[...args,questionIds,asOf])).rows.map(({question_id:questionId,at,chain:row,failed,shown})=>({questionId,at:at.toISOString(),row,failed,shown}));
/** For a caller that holds the project's writer transaction: the topic whose claims are to be put side by side next, and that is the one that has waited longest. Null where nothing is new under any. `read`: all of it, where the caller has it already. */
export async function joinDue(client:PoolClient,context:ReadContext,read?:UnderQuestions):Promise<JoinToDo|null>{
  const args=scoped(context),{questions,claims,cameInFor,topicOf,under}=read??await underQuestions(client,context),tries=await rowsOf(client,args),readers=await readersOfClaims(client,args),fell=await tookDown(client,args);
  const lastAt=(id:string)=>tries.map(({questionId})=>questionId).lastIndexOf(id),topics=[...questions.values()].filter(({id,state})=>state!=='parked'&&topicOf(id)===id).sort((a,b)=>lastAt(a.id)-lastAt(b.id));
  for(const question of topics){
    const due=joinToDo({question,claims,cameInFor,under:under(question.id),placements:(await placementHistory(client,args,{questionId:question.id})).map(({value})=>value),tries:tries.filter(({questionId})=>questionId===question.id),readersOf:ref=>readers.get(keyOf(ref))??[],tookDown:fell});
    if(due)return due;
  }
  return null;
}
/** For the same kind of caller. A try without a row is written down as well, so that nobody asks the same again and again. */
export async function joinInto(client:Queryable,args:readonly [string,string],{question,shown}:{question:{id:string};shown:readonly ShownClaim[]},{round,row,failed}:{round:number;row:ChainRow|null;failed:boolean},clock:Date):Promise<void>{
  await client.query(`INSERT INTO ccl_knowledge_chains(project_id,space_id,at,round,question_id,chain,failed,shown) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
    [...args,(await momentIn(client,args,clock)).toISOString(),round,question.id,row&&ChainRowSchema.parse(row),failed,JSON.stringify(shown)]);
}
/** Kept with the claims, in a snapshot with them. */
export function createPgChains(pool:Pool):ChainPort{
  return {history:(context,{questionIds,asOf=null})=>asReader(pool,context,async(client,args,_readable,hidden)=>{
    const heard=(await client.query<{id:string}>(`SELECT id FROM ccl_knowledge_questions WHERE ${here} AND id=ANY($3::text[]) AND ${HEARD('question','$4')}`,[...args,questionIds,context.principal.id])).rows.map(row=>row.id),kept=new Set(hidden);
    // Its words may retell whatever it was put together from, and not only what it names.
    const rows=new Map<string,Stood<ChainRow>[]>();for(const {questionId,at,row,shown} of await rowsOf(client,args,{questionIds:heard,asOf}))if(row&&!shown.some(ref=>kept.has(keyOf(ref))))rows.set(questionId,[...rows.get(questionId)??[],{at,value:row}]);
    const ids=[...new Set([...rows.values()].flat().flatMap(({value})=>[...value.lines.flatMap(({because})=>because),...value.things.flatMap(({from})=>from),...value.sentences].map(({id})=>id)))];
    return {rows,claims:await versionsAt(client,args,{asOf,ids}),hidden:kept,tookDown:await tookDown(client,args,{asOf})};
  })};
}
