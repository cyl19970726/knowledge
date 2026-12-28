import type {Pool,PoolClient} from 'pg';
import {ConclusionRowSchema,type ClaimRef,type ConclusionRow,type Question} from '@commerce/knowledge-contracts/v2';
import {PERSON_ORIGINS,conclusionToWrite,heardBy,namedIn,sameShown,standsBy,type ConclusionPort,type ConclusionToWrite,type DigestNote,type ReadContext,type ShownClaim,type Stood} from '@commerce/knowledge-application';
import {asReader,here,ledgerRows,momentOf,readersOfClaims,scoped,tookDown,versionsAt} from './claims.ts';
import {HEARD,foundForOf} from './heard.ts';
import {placementHistory} from './placements.ts';

type Queryable=Pick<PoolClient,'query'>;
type Row={questionId:string;at:string;row:ConclusionRow;shown:ShownClaim[]};
/** What a note keeps on a sentence that was not written. `tried`: from what claims, where somebody was asked and that settled nothing; null where the service was stopped or no model could be asked. */
export interface NotConcluded {question:string;shown:readonly ShownClaim[]|null;tried?:readonly ShownClaim[]|null}
const rowsOf=async(client:Queryable,args:readonly string[],{questionIds=null,asOf=null}:{questionIds?:readonly string[]|null;asOf?:string|null}={}):Promise<Row[]>=>(await client.query<{question_id:string;at:Date;conclusion:ConclusionRow;shown:ShownClaim[]}>(`SELECT question_id,at,conclusion,shown FROM ccl_knowledge_conclusions
  WHERE ${here} AND ($3::text[] IS NULL OR question_id=ANY($3::text[])) AND ($4::timestamptz IS NULL OR at<=$4::timestamptz) ORDER BY seq`,[...args,questionIds,asOf])).rows.map(({question_id:questionId,at,conclusion:row,shown})=>({questionId,at:at.toISOString(),row,shown}));
function byQuestion<T>(items:readonly T[],of:(item:T)=>string):Map<string,T[]>{const lists=new Map<string,T[]>();for(const item of items)lists.set(of(item),[...lists.get(of(item))??[],item]);return lists;}
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
/** For a caller that holds the project's writer transaction: the questions, all versions of the claims, and which came in for what. */
export async function underQuestions(client:PoolClient,context:ReadContext){
  const args=scoped(context),questions=new Map((await client.query<{id:string;question:Question}>(`SELECT id,question FROM ccl_knowledge_questions WHERE ${here} ORDER BY seq`,args)).rows.map(({id,question})=>[id,question]));
  const claims=(await ledgerRows(client,context)).map(({claim})=>claim),cameInFor=new Map((await foundForOf(client,args,claims,{asOf:null,reader:context.principal.id})).map(({claim,questionId})=>[keyOf(claim),questionId]));
  /** A question and all above it. */
  const up=(id:string)=>{const path:Question[]=[];for(let at=questions.get(id);at&&!path.includes(at);at=at.parent===null?undefined:questions.get(at.parent))path.push(at);return path;};
  return {questions,claims,cameInFor,up,/** The topmost one above it that a person asked. */topicOf:(id:string)=>up(id).filter(({from})=>PERSON_ORIGINS.includes(from)).at(-1)?.id??null,
    /** A question and all below it. */ under:(id:string)=>new Set([...questions.keys()].filter(other=>up(other).some(item=>item.id===id)))};
}
export type UnderQuestions=Awaited<ReturnType<typeof underQuestions>>;
/**
 * For the same kind of caller: the next question that this round has something to say about, out of the topmost ones that people asked, or else out of those under them. Null where there is none.
 * Those that this round worked on come first, the latest leading. After them come the others, by how long they have not had their turn, or some would wait for ever: each claim that came in for no question is news to all that people asked. One that came to nothing has had its turn, and one that did so twice in a row from the
 * very claims it has now goes behind them all. A small one has something to say as soon as a claim came in for it. `owed`: only those that a round may be opened for, which leaves out one that nobody ever wrote about and that has no claims of its own. Without a `round`: what one would be opened for, and that is none of those that failed twice either.
 */
export async function conclusionDue(client:PoolClient,context:ReadContext,{round,topics,owed}:{round:number|null;topics:boolean;owed:boolean},read?:UnderQuestions):Promise<ConclusionToWrite|null>{
  const args=scoped(context),{questions,claims,cameInFor,up,topicOf,under}=read??await underQuestions(client,context);
  const worked=(await client.query<{question_id:string|null}>(`SELECT j.question_id FROM ccl_knowledge_digest_jobs j WHERE ${here} AND EXISTS(SELECT 1 FROM ccl_knowledge_round_calls c WHERE c.project_id=$1 AND c.space_id=$2 AND c.round=$3 AND c.job_id=j.id) ORDER BY j.stopped_at DESC NULLS LAST,j.seq DESC`,[...args,round])).rows.flatMap(row=>row.question_id??[]);
  const written=byQuestion(await rowsOf(client,args),row=>row.questionId);
  const notes=byQuestion((await client.query<{round:number;detail:NotConcluded}>(`SELECT round,note->'detail' AS detail FROM ccl_knowledge_digest_notes WHERE ${here} AND note->>'kind'='not_concluded' AND note#>>'{detail,question}' IS NOT NULL ORDER BY seq`,args)).rows,note=>note.detail.question);
  /** In which round it last had its turn, what the last one was shown who wrote about it to the end, how often in a row it came to nothing since, and from what claims, the latest first. That the service was stopped or no model could be asked is not held against it. */
  const last=(id:string)=>{const row=written.get(id)?.at(-1),note=notes.get(id)?.filter(({detail})=>detail.shown).at(-1),after=Math.max(row?.row.round??0,note?.round??0),had=(notes.get(id)??[]).filter(({detail})=>detail.tried!==null),since=had.filter(({round})=>round>after);
    return {turn:Math.max(after,had.at(-1)?.round??0),shown:note&&note.round===after?note.detail.shown:row?.shown??null,failed:since.length,tried:since.flatMap(({detail})=>detail.tried?[detail.tried]:[]).slice(-2)};};
  /** Each question that a claim came in for, and all above it. */
  const withClaims=new Set([...new Set(cameInFor.values())].flatMap(id=>id===null?[]:up(id).map(({id})=>id)));
  const isTopic=(id:string)=>topicOf(id)===id,ids=[...new Set(topics?[...worked.flatMap(id=>topicOf(id)??[]),...[...questions.values()].filter(({id,state})=>state!=='parked'&&isTopic(id)&&(!owed||written.has(id)||notes.has(id)||withClaims.has(id))).map(({id})=>id)]:[...worked,...questions.keys()].filter(id=>withClaims.has(id)&&!isTopic(id)))];
  const lead=new Set(topics?worked.map(topicOf):worked),order=({id,failed,turn}:{id:string;failed:number;turn:number})=>lead.has(id)&&!failed?-1:turn;
  const candidates=ids.map((id,index)=>({id,index,...last(id)})).sort((a,b)=>order(a)-order(b)||a.index-b.index);if(!candidates.length)return null;
  const readers=await readersOfClaims(client,args),fell=await tookDown(client,args);
  const same=sameShown(claims);let twice:ConclusionToWrite|null=null;
  for(const {id,shown:lastShown,tried} of candidates){const topicId=topicOf(id);
    const due=conclusionToWrite({question:questions.get(id)!,topicId,claims,cameInFor,under:under(id),placements:topicId===null?[]:(await placementHistory(client,args,{questionId:topicId})).map(({value})=>value),
      rows:written.get(id)??[],lastShown,readersOf:ref=>readers.get(keyOf(ref))??[],tookDown:fell});
    if(due&&!(tried.length===2&&tried.every(shown=>same(shown,due.shown))))return due;twice??=due;}
  return round===null?null:twice;
}
/** For the same kind of caller. Gives back why it was not written down, or null when it was: one that says what the last one on the ledger says that the same people may read, from claims that say the same, is no news, and what a claim says that fell in the meantime is none either. */
export async function concludeInto(client:PoolClient,context:ReadContext,task:ConclusionToWrite,row:ConclusionRow,clock:Date):Promise<{why:string;settled:boolean}|null>{
  const args=scoped(context),claims=(await ledgerRows(client,context)).map(({claim})=>claim),stands=standsBy(claims,await tookDown(client,args)),now=(ref:ClaimRef)=>keyOf(stands.now(ref)??ref);
  if(!namedIn(row).every(ref=>['standing','contested'].includes(stands.now(ref)?.state??'')))return {why:'写的时候，它靠的判断变了',settled:false};
  const says=({text,because,columns,nearest}:Pick<ConclusionRow,'text'|'because'|'columns'|'nearest'>)=>JSON.stringify([text,because.map(now).sort(),columns.map(({title,note,claims:items})=>[title,note,items.map(({claim,short})=>[now(claim),short])]),nearest.map(now)]);
  const readers=await readersOfClaims(client,args),of=(ref:ClaimRef)=>readers.get(keyOf(ref))??[],[some=[],...rest]=task.shown.map(of),circle=some.filter(id=>rest.every(list=>list.includes(id)));
  const last=(await rowsOf(client,args,{questionIds:[row.questionId]})).filter(({shown})=>shown.every(ref=>heardBy(circle,of(ref)))).at(-1);
  if(last&&says(last.row)===says(row))return {why:'和上一版一样，不添行',settled:true};
  await client.query(`INSERT INTO ccl_knowledge_conclusions(project_id,space_id,at,question_id,conclusion,shown) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[...args,(await momentOf(client,context,clock)).toISOString(),row.questionId,ConclusionRowSchema.parse(row),JSON.stringify(task.shown)]);
  return null;
}
/** Kept with the claims, in a snapshot with them. */
export function createPgConclusions(pool:Pool):ConclusionPort{
  return {history:(context,{questionIds,asOf=null})=>asReader(pool,context,async(client,args,_readable,hidden)=>{
    const heard=(await client.query<{id:string}>(`SELECT id FROM ccl_knowledge_questions WHERE ${here} AND id=ANY($3::text[]) AND ${HEARD('question','$4')}`,[...args,questionIds,context.principal.id])).rows.map(row=>row.id),kept=new Set(hidden);
    // The words may retell whatever they were written from, and not only what they name.
    const rows=(await rowsOf(client,args,{questionIds:heard,asOf})).filter(({shown})=>!shown.some(ref=>kept.has(keyOf(ref)))),ids=[...new Set(rows.flatMap(({row})=>namedIn(row).map(({id})=>id)))];
    return {rows:new Map([...byQuestion(rows,row=>row.questionId)].map(([id,all])=>[id,all.map(({at,row}):Stood<ConclusionRow>=>({at,value:row}))])),claims:await versionsAt(client,args,{asOf,ids}),hidden:kept,tookDown:await tookDown(client,args,{asOf})};
  })};
}
