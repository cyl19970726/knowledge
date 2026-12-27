import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {QuestionSchema,type Lease,type Question} from '@commerce/knowledge-contracts/v2';
import {LANE_ORDER,afterDigest,afterRound,askAgain,asksInEarnest,backWithNothing,canTake,cannotBeDone,comeBack,moveQuestion,newQuestion,questionKey,questionScope,raiseAgain,stillCannot,takerKey,type CapabilityContext,type Counts,type NothingFound,type PassedBy,type QuestionPort,type QuestionSeed,type ReadContext,type Standing,type Stood} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {countAbove} from './claims.ts';
import {capabilityTransaction,installCapabilityWriterGuards,migrateCapabilityReceipts} from './transaction.ts';

/**
 * One row per question plus one row per change, each holding the whole question as it stood. Neither touches the epoch or the invalidities.
 * `asked_again` keeps who asked a merged question once more, and why: the question itself only has room for the first. `impact_why` is what a model said
 * for moving the impact, `lost_digests` how often in a row digesting it ended without a word, `passed_by` who handed it back without a source.
 * `holder` is whoever has it now, `handed_in` the jobs of the sources that came in under the lease it is out on, and `found_new` whether one of them brought
 * something new. All three belong to that one lease.
 * A change keeps who took the question (`taken_by`), what somebody said who found nothing or could not do it (`nothing_found`), and who had passed it by after it.
 */
export async function migrateQuestions(pool:Pool):Promise<void>{
  await migrateCapabilityReceipts(pool);
  await pool.query(`CREATE TABLE IF NOT EXISTS ccl_knowledge_questions(
      project_id text NOT NULL,space_id text NOT NULL,id text NOT NULL,seq bigint GENERATED ALWAYS AS IDENTITY,
      merge_key text NOT NULL,lease_id text,digest_until timestamptz,dry_rounds integer NOT NULL DEFAULT 0,question jsonb NOT NULL,
      PRIMARY KEY(project_id,space_id,id),UNIQUE(project_id,space_id,merge_key),UNIQUE(project_id,space_id,seq));
    CREATE TABLE IF NOT EXISTS ccl_knowledge_question_changes(
      project_id text NOT NULL,space_id text NOT NULL,question_id text NOT NULL,seq bigint GENERATED ALWAYS AS IDENTITY,
      at timestamptz NOT NULL,round integer,asked_again jsonb,question jsonb NOT NULL,PRIMARY KEY(project_id,space_id,question_id,seq));
    ALTER TABLE ccl_knowledge_questions ADD COLUMN IF NOT EXISTS impact_was integer,ADD COLUMN IF NOT EXISTS impact_why text,ADD COLUMN IF NOT EXISTS lost_digests integer NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS passed_by jsonb NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS holder text,ADD COLUMN IF NOT EXISTS handed_in text[] NOT NULL DEFAULT '{}',ADD COLUMN IF NOT EXISTS found_new boolean NOT NULL DEFAULT false;
    ALTER TABLE ccl_knowledge_question_changes ADD COLUMN IF NOT EXISTS taken_by text,ADD COLUMN IF NOT EXISTS nothing_found jsonb,ADD COLUMN IF NOT EXISTS passed_by jsonb NOT NULL DEFAULT '{}';
    CREATE OR REPLACE FUNCTION ccl_question_changes_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Question changes are append only'; END; $$;
    DROP TRIGGER IF EXISTS ccl_question_changes_immutable ON ccl_knowledge_question_changes;
    CREATE TRIGGER ccl_question_changes_immutable BEFORE UPDATE OR DELETE ON ccl_knowledge_question_changes
      FOR EACH ROW EXECUTE FUNCTION ccl_question_changes_reject_mutation()`);
  await installCapabilityWriterGuards(pool,['ccl_knowledge_questions','ccl_knowledge_question_changes']);
}
function scoped(context:ReadContext):[string,string]{
  const {scope,principal}=context;
  if(scope.projectId!==principal.projectId||!principal.spaceIds.includes(scope.spaceId)||!principal.purposes.includes(context.purpose))
    throw new KnowledgeError('SCOPE_FORBIDDEN','Project, space or purpose is not authorized',403);
  return [scope.projectId,scope.spaceId];
}
const here='project_id=$1 AND space_id=$2';
const until=`CASE question->>'state' WHEN 'taken' THEN (question#>>'{lease,expiresAt}')::timestamptz WHEN 'digesting' THEN digest_until END`;
const due=`FROM ccl_knowledge_questions WHERE ${here} AND ${until}<=$3`;

type QuestionRow={question:Question;lease_id:string|null;dry_rounds:number;impact_was:Counts['impactWas'];lost_digests:number;passed_by:PassedBy;handed_in:string[];found_new:boolean};
const ROW='question,lease_id,dry_rounds,impact_was,lost_digests,passed_by,handed_in,found_new',countsOf=(row:QuestionRow):Counts=>({dryRounds:row.dry_rounds,impactWas:row.impact_was,passedBy:row.passed_by});
const find=async(db:Pick<PoolClient,'query'>,context:ReadContext,column:'id'|'merge_key',value:string|null)=>
  (await db.query<QuestionRow>(`SELECT ${ROW} FROM ccl_knowledge_questions WHERE ${here} AND ${column}=$3`,[...scoped(context),value])).rows[0];
type Beside={askedAgain?:object;takenBy?:string;nothingFound?:Pick<NothingFound,'why'|'searched'|'note'>&{taker:string|null;principalId:string}};
async function record(client:PoolClient,context:ReadContext,question:Question,at:string,round:number|null,{askedAgain,takenBy,nothingFound}:Beside={}){
  await client.query('INSERT INTO ccl_knowledge_question_changes(project_id,space_id,question_id,at,round,question,asked_again,taken_by,nothing_found,passed_by) SELECT $1,$2,$3,$4::timestamptz,$5::integer,$6::jsonb,$7::jsonb,$8::text,$9::jsonb,passed_by FROM ccl_knowledge_questions WHERE project_id=$1 AND space_id=$2 AND id=$3',
    [...scoped(context),question.id,at,round,question,askedAgain??null,takenBy??null,nothingFound??null]);
}
/**
 * Only a question that is taken or being digested keeps its lease, and what came in under it. A settled question starts its counts over, and so does the count of
 * lost digests once one ended with a word. What it was worth before its dry rounds is kept, for whoever asks again.
 */
async function save(client:PoolClient,context:ReadContext,value:Question,at:string,{round,counts,leaseId,holder,digestUntil,lostDigests,...beside}:{round?:number|null;counts?:Counts;leaseId?:string;holder?:string;digestUntil?:Date;lostDigests?:number}&Beside={}):Promise<Question>{
  const question=QuestionSchema.parse(value),settled=question.state==='answered'||question.state==='parked';
  await client.query(`UPDATE ccl_knowledge_questions SET question=$4,lease_id=CASE WHEN $5 IN ('taken','digesting') THEN COALESCE($6,lease_id) END,
    digest_until=CASE WHEN $5='digesting' THEN COALESCE($7,digest_until) END,dry_rounds=COALESCE($8,dry_rounds),impact_was=CASE WHEN $9::boolean THEN $10::integer ELSE impact_was END,
    lost_digests=COALESCE($11,lost_digests),passed_by=COALESCE($12,passed_by),holder=CASE WHEN $5='taken' THEN COALESCE($13,holder) END,
    handed_in=CASE WHEN $5 IN ('taken','digesting') THEN handed_in ELSE '{}' END,found_new=found_new AND $5 IN ('taken','digesting') WHERE ${here} AND id=$3`,
    [...scoped(context),question.id,question,question.state,leaseId??null,digestUntil??null,settled?0:counts?.dryRounds??null,!!counts,counts?.impactWas??null,settled?0:lostDigests??null,counts?.passedBy??(settled?{}:null),holder??null]);
  await record(client,context,question,at,round??null,beside);return question;
}
/**
 * `now` is the library's time and dates what is written. How long somebody may hold a question goes by the `real` clock, so moving the library's day
 * takes nothing from anybody. `ahead` is what lies between the two; read one after the other they are never quite the same, and that is no difference.
 */
export interface Clocks {now?:()=>Date;realNow?:()=>number}
const read=({now,realNow}:Clocks)=>{const real=realNow?.()??Date.now(),library=now?.().getTime()??real,ahead=library-real;return {now:new Date(library),real:new Date(real),ahead:Math.abs(ahead)<1000?0:ahead};};
type Time=ReturnType<typeof read>;
/** Whoever had it is through with it at this time, and handed something in. It is out until all of that has come to an end, and the change is dated when that was. */
async function handedOver(client:PoolClient,context:ReadContext,row:QuestionRow,at:string,beside:{round?:number|null;counts?:Counts}&Beside={}):Promise<Question>{
  const {open,failed,last}=(await client.query<{open:boolean;failed:boolean;last:Date|null}>(`SELECT COALESCE(bool_or(state IN ('queued','running')),false) AS open,COALESCE(bool_or(state='failed'),false) AS failed,max(stopped_at) AS last
    FROM ccl_knowledge_digest_jobs WHERE ${here} AND id=ANY($3)`,[...scoped(context),row.handed_in])).rows[0]!;
  if(open)return save(client,context,moveQuestion(row.question,'digesting'),at,beside);
  const {question,lostDigests,...counts}=afterDigest(row.question,{...beside.counts??countsOf(row),lostDigests:row.lost_digests},{foundNew:row.found_new,failed});
  return save(client,context,question,new Date(Math.max(Date.parse(at),last?.getTime()??0)).toISOString(),{...beside,counts,lostDigests});
}
/** There is no timer. The change is dated when the time ran out, so an earlier `asOf` reads the same whenever this runs. */
async function releaseExpired(client:PoolClient,context:ReadContext,{real,ahead}:Time):Promise<void>{
  for(const row of (await client.query<QuestionRow&{ended:Date}>(`SELECT ${ROW},${until} AS ended ${due} ORDER BY seq`,[...scoped(context),real])).rows){
    const {question}=row,at=new Date(row.ended.getTime()+ahead).toISOString();
    if(question.state==='taken'&&row.handed_in.length){await handedOver(client,context,row,at);continue;}
    if(question.state==='taken'){await save(client,context,moveQuestion(question,'waiting'),at);continue;}
    const {question:next,lostDigests,...counts}=afterDigest(question,{...countsOf(row),lostDigests:row.lost_digests},{foundNew:row.found_new,failed:true});
    await save(client,context,next,at,{counts,lostDigests});
  }
}
/** For a caller that holds the project's writer transaction, as are the next two. A source was handed in under this lease: once whoever has it is through, the question waits for this one too. */
export async function handIn(client:PoolClient,context:ReadContext,{questionId,leaseId}:{questionId:string;leaseId:string},job:string):Promise<void>{
  await client.query(`UPDATE ccl_knowledge_questions SET handed_in=handed_in||$5::text WHERE ${here} AND id=$3 AND lease_id=$4 AND NOT $5=ANY(handed_in)`,[...scoped(context),questionId,leaseId,job]);
}
/** Something new came out of this job: every question it was handed in for counts again for what it did before its dry rounds, and one that was put aside is asked again. */
export async function raiseQuestions(client:PoolClient,context:ReadContext,{job,questionId}:{job:string;questionId:string|null},clocks:Clocks,round:number):Promise<void>{
  await client.query(`UPDATE ccl_knowledge_questions SET found_new=true WHERE ${here} AND $3=ANY(handed_in)`,[...scoped(context),job]);
  const time=read(clocks);await releaseExpired(client,context,time);
  for(const row of (await client.query<QuestionRow>(`SELECT ${ROW} FROM ccl_knowledge_questions WHERE ${here} AND (id=$3 OR $4=ANY(handed_in)) ORDER BY seq`,[...scoped(context),questionId,job])).rows){
    if(row.impact_was===null&&row.dry_rounds===0&&row.question.state!=='parked')continue;
    const {question,...counts}=comeBack(row.question,countsOf(row));await save(client,context,question,time.now.toISOString(),{round,counts});}
}
/** Questions all of whose sources have come to an end go back in line. */
export async function takeBack(client:PoolClient,context:ReadContext,clocks:Clocks,round:number|null):Promise<void>{
  const time=read(clocks);await releaseExpired(client,context,time);
  for(const row of (await client.query<QuestionRow>(`SELECT ${ROW} FROM ccl_knowledge_questions q WHERE ${here} AND question->>'state'='digesting' AND handed_in<>'{}' AND NOT EXISTS(
      SELECT 1 FROM ccl_knowledge_digest_jobs j WHERE j.project_id=q.project_id AND j.space_id=q.space_id AND j.id=ANY(q.handed_in) AND j.state IN ('queued','running')) ORDER BY seq`,scoped(context))).rows)
    await handedOver(client,context,row,time.now.toISOString(),{round});
}

/** This question and all that say what they are about, as each change left them, in the order they were written. A question about nothing hangs nowhere on a map. */
export async function questionHistory(client:Pick<PoolClient,'query'>,args:readonly string[],{questionId,asOf}:{questionId:string;asOf:string|null}):Promise<Stood<Question>[]>{
  return (await client.query<{at:Date;question:Question}>(`SELECT at,question FROM ccl_knowledge_question_changes
    WHERE ${here} AND ($3::timestamptz IS NULL OR at<=$3::timestamptz) AND (question_id=$4 OR question->'about'<>'[]'::jsonb) ORDER BY seq`,[...args,asOf,questionId])).rows.map(({at,question})=>({at:at.toISOString(),value:question}));
}

/** Every write holds the project row lock taken by the writer authority check, so two takers are served one after the other. */
export function createPgQuestions(pool:Pool,options:{writerGrant:KnowledgeWriterGrant;now?:()=>Date;realNow?:()=>number}):QuestionPort{
  const clocks=()=>read(options);
  async function write<T>(context:ReadContext,apply:(client:PoolClient)=>Promise<T>):Promise<T>{
    const client=await pool.connect();
    try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,context.scope.projectId,options.writerGrant);
      const result=await apply(client);await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  const once=<T>(context:CapabilityContext,action:string,key:string|null,input:unknown,apply:(client:PoolClient)=>Promise<T>):Promise<T>=>{scoped(context);
    return key===null?write(context,apply):capabilityTransaction(pool,context,action,key,input,options.writerGrant,apply);};
  /** How far down from the first question, and how much rests on the claim it doubts. Counted over the whole library, whoever asks. */
  async function standingOf(client:PoolClient,context:ReadContext,{parent,wrongClaim}:QuestionSeed):Promise<Standing>{
    const steps=parent?(await client.query<{steps:number}>(`WITH RECURSIVE up(id,steps) AS (SELECT $3::text,1 UNION ALL SELECT q.question->>'parent',up.steps+1 FROM up JOIN ccl_knowledge_questions q ON q.project_id=$1 AND q.space_id=$2 AND q.id=up.id
        WHERE q.question->>'parent' IS NOT NULL AND up.steps<100) SELECT max(steps)::int AS steps FROM up`,[...scoped(context),parent])).rows[0]!.steps:0;
    return {steps,leaning:wrongClaim?await countAbove(client,context,wrongClaim):0};
  }
  return {
    async put(context,seed,key){
      const done=await once(context,'questions:write',key,seed,async client=>{
        const time=clocks(),at=time.now.toISOString(),mergeKey=digest({text:questionKey(seed.text),...questionScope(seed)});
        await releaseExpired(client,context,time);
        const {id:principalId,actor}=context.principal,proposedBy={principalId,kind:actor?.kind??'unspecified' as const,model:actor?.model??null};
        const row=await find(client,context,'merge_key',mergeKey),old=row?.question;
        if(row&&old){
          // Asked in earnest, it is worth what it was, and those who gave it back are asked again as well.
          const earnest=asksInEarnest(seed.from)&&(row.impact_was!==null||Object.keys(row.passed_by).length>0),next=askAgain(earnest?raiseAgain(old,{impactWas:row.impact_was}):old,seed.from),askedAgain={from:seed.from,why:seed.why,proposedBy};
          // The same asker with the same reason, round after round, is written down once.
          const known=next===old&&!earnest&&(seed.why===old.why&&principalId===old.proposedBy.principalId||
            (await client.query(`SELECT 1 FROM ccl_knowledge_question_changes WHERE ${here} AND question_id=$3 AND asked_again=$4 LIMIT 1`,[...scoped(context),old.id,askedAgain])).rowCount);
          if(!known)await save(client,context,next,at,{askedAgain,...earnest?{counts:{dryRounds:0,impactWas:null,passedBy:{}}}:{}});
          return {questionId:old.id,merged:true};
        }
        if(seed.parent&&!await find(client,context,'id',seed.parent))throw new KnowledgeError('QUESTION_PARENT_UNKNOWN','The parent question is not in this space',422);
        const question=QuestionSchema.parse(newQuestion(seed,{id:randomUUID(),createdAt:at,proposedBy},await standingOf(client,context,seed)));
        await client.query('INSERT INTO ccl_knowledge_questions(project_id,space_id,id,merge_key,question,impact_why) VALUES($1,$2,$3,$4,$5,$6)',[...scoped(context),question.id,mergeKey,question,seed.impactWhy??null]);
        await record(client,context,question,at,null);
        return {questionId:question.id,merged:false};
      });
      return {question:(await find(pool,context,'id',done.questionId)).question,merged:done.merged};
    },
    async take(context,request,key,self){
      const taken=await once(context,'questions:take',key,{request,round:self?.round??null},async client=>{
        const time=clocks(),args=scoped(context),holder=takerKey(context.principal.id,request.taker);
        await releaseExpired(client,context,time);
        // Whoever comes for another one is through with those they handed something in for. One they only hold is theirs until the lease ends: they may be at work on both.
        for(const row of (await client.query<QuestionRow>(`SELECT ${ROW} FROM ccl_knowledge_questions WHERE ${here} AND question->>'state'='taken' AND holder=$3 AND handed_in<>'{}' ORDER BY seq`,[...args,holder])).rows)
          await handedOver(client,context,row,time.now.toISOString());
        const served=self&&Number((await client.query(`SELECT count(DISTINCT question_id) AS n FROM ccl_knowledge_question_changes
          WHERE ${here} AND round=$3 AND question->>'lane'='self' AND question->>'state'='taken'`,[...args,self.round])).rows[0].n);
        const lanes=self&&served!>=self.perRound?LANE_ORDER.filter(lane=>lane!=='self'):LANE_ORDER;
        // Never one that this taker cannot do, and one that they looked for in vain only when there is no other. Of those, the one they have not had for longest, or they would get the first of them for ever.
        const question=canTake(request.can)?(await client.query<{question:Question}>(`SELECT question FROM ccl_knowledge_questions q
          WHERE ${here} AND question->>'state'='waiting' AND question->>'lane'=ANY($3) AND passed_by->>$4::text IS DISTINCT FROM 'cannot_do'
          ORDER BY passed_by->>$4::text IS NOT NULL,CASE WHEN passed_by->>$4::text IS NOT NULL THEN (SELECT max(c.seq) FROM ccl_knowledge_question_changes c
              WHERE c.project_id=q.project_id AND c.space_id=q.space_id AND c.question_id=q.id AND c.taken_by=$5 AND c.question#>>'{lease,takenBy}'=$6) END,array_position($3::text[],question->>'lane'),
            (question->>'impact')::int DESC,(question->>'uncertainty')::float8/(question->>'costEstimate')::float8 DESC,
            seq LIMIT 1`,[...args,lanes,holder,context.principal.id,request.taker])).rows[0]?.question:undefined;
        if(!question)return {questionId:null,leaseId:null};
        const leaseId=randomUUID(),held={takenBy:request.taker,expiresAt:new Date(time.real.getTime()+request.leaseSeconds*1000).toISOString()};
        await save(client,context,moveQuestion(question,'taken',held),time.now.toISOString(),{leaseId,holder,takenBy:context.principal.id,...self?{round:self.round}:{}});
        return {questionId:question.id,leaseId};
      });
      if(!taken.questionId)return null;
      // A replayed key gets its lease back only while it still holds.
      const {question,lease_id:held}=await find(pool,context,'id',taken.questionId);
      if(!question.lease||held!==taken.leaseId||Date.parse(question.lease.expiresAt)<=clocks().real.getTime())
        throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease has ended; take again with a new key',409);
      return {question,lease:{id:held,...question.lease} satisfies Lease};
    },
    nothingFound:(context,{questionId,leaseId,why,searched,note},key,mayRead)=>once(context,'questions:nothing-found',key,{questionId,leaseId,why,searched,note},async client=>{
      const time=clocks(),at=time.now.toISOString(),{id:principalId}=context.principal;await releaseExpired(client,context,time);
      const row=await find(client,context,'id',questionId),held=leaseId!==null&&row?.lease_id===leaseId;
      const known=!!row&&(held||mayRead||!!(await client.query(`SELECT 1 FROM ccl_knowledge_question_changes WHERE ${here} AND question_id=$3 AND taken_by=$4 LIMIT 1`,[...scoped(context),questionId,principalId])).rowCount);
      if(!known)throw new KnowledgeError('QUESTION_UNKNOWN','There is no such question here',404);
      const {question}=row,taker=held?question.lease?.takenBy??null:null,words={why,searched,note,taker,principalId};
      if(leaseId===null){
        // An answer got lost, the lease had ended by then, and the same words come once more without it.
        const kept=(await client.query(`SELECT 1 FROM ccl_knowledge_question_changes WHERE ${here} AND question_id=$3 AND nothing_found@>$4 AND nothing_found->'searched'=$4::jsonb->'searched' LIMIT 1`,[...scoped(context),questionId,{why,searched,note,principalId}])).rowCount;
        if(!kept)await record(client,context,question,at,null,{nothingFound:words});return question;}
      if(taker===null)throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease does not hold the question, or has ended; send what was searched for without it, and it is kept',409);
      const who=takerKey(principalId,taker),counts=countsOf(row),passedBy={...counts.passedBy,[who]:why};
      // With a source handed in, that source says whether there was anything new, and saying "nothing more" is not a second round.
      if(row.handed_in.length&&!cannotBeDone(passedBy))return handedOver(client,context,row,at,{counts:{...counts,passedBy},nothingFound:words});
      const {question:next,...after}=backWithNothing(question,counts,why,who);
      return save(client,context,next,at,{counts:after,nothingFound:words});
    }),
    // Whoever says the same again takes no second place in it.
    tried:async(context,questionId)=>(await pool.query<{at:Date;searched:string[];note:string}>(`SELECT max(at) AS at,nothing_found->'searched' AS searched,nothing_found->>'note' AS note
      FROM ccl_knowledge_question_changes WHERE ${here} AND question_id=$3 AND nothing_found->>'why'='not_found' GROUP BY nothing_found->>'principalId',2,3 ORDER BY max(seq) DESC LIMIT 20`,[...scoped(context),questionId]))
      .rows.map(({at,searched,note})=>({searched,note,at:at.toISOString()})),
    settle:(context,questionId,leaseId,to,extra)=>write(context,async client=>{
      const time=clocks();await releaseExpired(client,context,time);
      const row=await find(client,context,'id',questionId);
      if(!row||row.lease_id!==leaseId)throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease does not hold the question, or has ended',409);
      const ends=extra&&'seconds' in extra?new Date(time.real.getTime()+extra.seconds*1000):undefined;
      const at=time.now.toISOString(),{question}=row;
      if(extra&&'foundNew' in extra){
        if(question.state!=='digesting')throw new KnowledgeError('QUESTION_MOVE_FORBIDDEN','Only a digested question has a round behind it',409);
        const {question:next,...counts}=afterRound(question,countsOf(row),extra.foundNew);
        return save(client,context,next,at,{counts,lostDigests:0});
      }
      const next=moveQuestion(question,to,to==='taken'&&question.lease&&ends?{...question.lease,expiresAt:ends.toISOString()}:null);
      return save(client,context,next,at,{...question.state==='digesting'?{lostDigests:0}:{},...to==='digesting'&&ends?{digestUntil:ends}:{}});
    }),
    async list(context,{asOf,cursor,limit}){
      const args=scoped(context),time=clocks(),binding=digest({args,purpose:context.purpose,asOf:asOf??null});let after='0';
      if(cursor)try{const parsed=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
        if(parsed.binding!==binding||!/^\d{1,18}$/.test(parsed.after))throw new Error('cursor mismatch');after=parsed.after;
      }catch{throw new KnowledgeError('INVALID_CURSOR','Cursor does not match this space, purpose and time',400);}
      if((await pool.query(`SELECT 1 ${due} LIMIT 1`,[...args,time.real])).rowCount)await write(context,client=>releaseExpired(client,context,time));
      // Order of arrival: a question asked while someone is paging lands after every page already read.
      const rows=(await pool.query<{seq:string;question:Question;passed_by:PassedBy;note:string|null;said_at:Date|null}>(`SELECT q.seq,c.question,c.passed_by,s.note,s.at AS said_at FROM ccl_knowledge_questions q JOIN LATERAL(
          SELECT question,passed_by FROM ccl_knowledge_question_changes WHERE project_id=q.project_id AND space_id=q.space_id AND question_id=q.id
            AND ($3::timestamptz IS NULL OR at<=$3) ORDER BY seq DESC LIMIT 1) c ON true LEFT JOIN LATERAL(
          SELECT nothing_found->>'note' AS note,at FROM ccl_knowledge_question_changes WHERE project_id=q.project_id AND space_id=q.space_id AND question_id=q.id
            AND nothing_found->>'why'='cannot_do' AND ($3::timestamptz IS NULL OR at<=$3) ORDER BY seq DESC LIMIT 1) s ON true
        WHERE q.project_id=$1 AND q.space_id=$2 AND q.seq>$4 ORDER BY q.seq LIMIT $5`,[...args,asOf??null,after,limit+1])).rows;
      const page=rows.slice(0,limit);
      const turnedDown=page.flatMap(({question,passed_by,note,said_at})=>{const takers=Object.keys(stillCannot(passed_by)).length;
        return question.state==='waiting'&&takers&&note&&said_at?[{questionId:question.id,takers,note,at:said_at.toISOString()}]:[];});
      return {questions:page.map(row=>row.question),turnedDown,nextCursor:rows.length>limit?Buffer.from(JSON.stringify({binding,after:page.at(-1)!.seq})).toString('base64url'):null};
    },
  };
}
