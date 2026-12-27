import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {QuestionSchema,type Lease,type Question} from '@commerce/knowledge-contracts/v2';
import {LANE_ORDER,LOST_DIGESTS,afterRound,askAgain,asksInEarnest,raiseAgain,backWithNothing,canTake,moveQuestion,newQuestion,questionKey,questionScope,stillCannot,takerKey,type CapabilityContext,type DryCount,type NothingFound,type PassedBy,type QuestionPort,type QuestionSeed,type ReadContext,type Standing,type Stood} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {countAbove} from './claims.ts';
import {capabilityTransaction,installCapabilityWriterGuards,migrateCapabilityReceipts} from './transaction.ts';

/**
 * One row per question plus one row per change, each holding the whole question as it stood. Neither touches the epoch or the invalidities.
 * `asked_again` keeps who asked a merged question once more, and why: the question itself only has room for the first. `impact_why` is what a model said
 * for moving the impact, `lost_digests` how often in a row digesting it ended without a word, `passed_by` who handed it back without a source.
 * A change keeps who took the question (`taken_by`), and what somebody said who found nothing or could not do it (`nothing_found`).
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
    ALTER TABLE ccl_knowledge_questions ADD COLUMN IF NOT EXISTS impact_was integer,ADD COLUMN IF NOT EXISTS impact_why text,ADD COLUMN IF NOT EXISTS lost_digests integer NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS passed_by jsonb NOT NULL DEFAULT '{}';
    ALTER TABLE ccl_knowledge_question_changes ADD COLUMN IF NOT EXISTS taken_by text,ADD COLUMN IF NOT EXISTS nothing_found jsonb;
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

type QuestionRow={question:Question;lease_id:string|null;dry_rounds:number;impact_was:DryCount['impactWas'];lost_digests:number;passed_by:PassedBy};
const find=async(db:Pick<PoolClient,'query'>,context:ReadContext,column:'id'|'merge_key',value:string|null)=>
  (await db.query<QuestionRow>(`SELECT question,lease_id,dry_rounds,impact_was,lost_digests,passed_by FROM ccl_knowledge_questions WHERE ${here} AND ${column}=$3`,[...scoped(context),value])).rows[0];
type Beside={askedAgain?:object;takenBy?:string;nothingFound?:Pick<NothingFound,'why'|'searched'|'note'>&{taker:string|null;principalId:string}};
async function record(client:PoolClient,context:ReadContext,question:Question,at:string,round:number|null,{askedAgain,takenBy,nothingFound}:Beside={}){
  await client.query('INSERT INTO ccl_knowledge_question_changes(project_id,space_id,question_id,at,round,question,asked_again,taken_by,nothing_found) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [...scoped(context),question.id,at,round,question,askedAgain??null,takenBy??null,nothingFound??null]);
}
/**
 * Only a question that is taken or being digested keeps its lease. A settled question starts its counts over, and so does the count of lost digests once one ended
 * with a word. What it was worth before its dry rounds is kept, for whoever asks again.
 */
async function save(client:PoolClient,context:ReadContext,value:Question,at:string,{round,dry,leaseId,digestUntil,lostDigests,passedBy,...beside}:{round?:number;dry?:DryCount;leaseId?:string;digestUntil?:Date;lostDigests?:number;passedBy?:PassedBy}&Beside={}){
  const question=QuestionSchema.parse(value),settled=question.state==='answered'||question.state==='parked';
  await client.query(`UPDATE ccl_knowledge_questions SET question=$4,lease_id=CASE WHEN $5 IN ('taken','digesting') THEN COALESCE($6,lease_id) END,
    digest_until=CASE WHEN $5='digesting' THEN COALESCE($7,digest_until) END,dry_rounds=COALESCE($8,dry_rounds),impact_was=CASE WHEN $9::boolean THEN $10::integer ELSE impact_was END,
    lost_digests=COALESCE($11,lost_digests),passed_by=COALESCE($12,passed_by) WHERE ${here} AND id=$3`,
    [...scoped(context),question.id,question,question.state,leaseId??null,digestUntil??null,settled?0:dry?.dryRounds??null,!!dry,dry?.impactWas??null,settled?0:lostDigests??null,settled?{}:passedBy??null]);
  await record(client,context,question,at,round??null,beside);
}
/** For a caller that holds the project's writer transaction: something new came up for this question, so it counts for what it did before its dry rounds. */
export async function raiseQuestion(client:PoolClient,context:ReadContext,id:string,at:string,round:number):Promise<void>{
  const row=await find(client,context,'id',id);if(!row||row.impact_was===null&&row.dry_rounds===0)return;
  await save(client,context,raiseAgain(row.question,{impactWas:row.impact_was}),at,{round,dry:{dryRounds:0,impactWas:null},passedBy:stillCannot(row.passed_by)});
}

/** This question and all that say what they are about, as each change left them, in the order they were written. A question about nothing hangs nowhere on a map. */
export async function questionHistory(client:Pick<PoolClient,'query'>,args:readonly string[],{questionId,asOf}:{questionId:string;asOf:string|null}):Promise<Stood<Question>[]>{
  return (await client.query<{at:Date;question:Question}>(`SELECT at,question FROM ccl_knowledge_question_changes
    WHERE ${here} AND ($3::timestamptz IS NULL OR at<=$3::timestamptz) AND (question_id=$4 OR question->'about'<>'[]'::jsonb) ORDER BY seq`,[...args,asOf,questionId])).rows.map(({at,question})=>({at:at.toISOString(),value:question}));
}

/** Every write holds the project row lock taken by the writer authority check, so two takers are served one after the other. */
export function createPgQuestions(pool:Pool,options:{writerGrant:KnowledgeWriterGrant;now?:()=>Date;realNow?:()=>number}):QuestionPort{
  /**
   * `now` is the library's time and dates what is written. How long somebody may hold a question goes by the `real` clock, so moving the library's day
   * takes nothing from anybody. `ahead` is what lies between the two; read one after the other they are never quite the same, and that is no difference.
   */
  const clocks=()=>{const real=options.realNow?.()??Date.now(),library=options.now?.().getTime()??real,ahead=library-real;return {now:new Date(library),real:new Date(real),ahead:Math.abs(ahead)<1000?0:ahead};};
  async function write<T>(context:ReadContext,apply:(client:PoolClient)=>Promise<T>):Promise<T>{
    const client=await pool.connect();
    try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,context.scope.projectId,options.writerGrant);
      const result=await apply(client);await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  const once=<T>(context:CapabilityContext,action:string,key:string|null,input:unknown,apply:(client:PoolClient)=>Promise<T>):Promise<T>=>{scoped(context);
    return key===null?write(context,apply):capabilityTransaction(pool,context,action,key,input,options.writerGrant,apply);};
  /** There is no timer. The change is dated when the time ran out, so an earlier `asOf` reads the same whenever this runs. */
  async function releaseExpired(client:PoolClient,context:ReadContext,{real,ahead}:ReturnType<typeof clocks>){
    for(const {question,ended,lost_digests:lost} of (await client.query<{question:Question;ended:Date;lost_digests:number}>(`SELECT question,lost_digests,${until} AS ended ${due} ORDER BY seq`,[...scoped(context),real])).rows){
      const lostDigests=question.state==='digesting'?lost+1:lost;
      await save(client,context,moveQuestion(question,lostDigests>=LOST_DIGESTS?'parked':'waiting'),new Date(ended.getTime()+ahead).toISOString(),{lostDigests});}
  }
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
          if(!known)await save(client,context,next,at,{askedAgain,...earnest?{dry:{dryRounds:0,impactWas:null},passedBy:{}}:{}});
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
        const time=clocks(),args=scoped(context);
        await releaseExpired(client,context,time);
        const served=self&&Number((await client.query(`SELECT count(DISTINCT question_id) AS n FROM ccl_knowledge_question_changes
          WHERE ${here} AND round=$3 AND question->>'lane'='self'`,[...args,self.round])).rows[0].n);
        const lanes=self&&served!>=self.perRound?LANE_ORDER.filter(lane=>lane!=='self'):LANE_ORDER;
        // Never one that this taker cannot do, and one that they looked for in vain only when there is no other.
        const question=canTake(request.can)?(await client.query<{question:Question}>(`SELECT question FROM ccl_knowledge_questions
          WHERE ${here} AND question->>'state'='waiting' AND question->>'lane'=ANY($3) AND passed_by->>$4::text IS DISTINCT FROM 'cannot_do'
          ORDER BY passed_by->>$4::text IS NOT NULL,array_position($3::text[],question->>'lane'),
            (question->>'impact')::int DESC,(question->>'uncertainty')::float8/(question->>'costEstimate')::float8 DESC,
            seq LIMIT 1`,[...args,lanes,takerKey(context.principal.id,request.taker)])).rows[0]?.question:undefined;
        if(!question)return {questionId:null,leaseId:null};
        const leaseId=randomUUID(),held={takenBy:request.taker,expiresAt:new Date(time.real.getTime()+request.leaseSeconds*1000).toISOString()};
        await save(client,context,moveQuestion(question,'taken',held),time.now.toISOString(),{leaseId,takenBy:context.principal.id,...self?{round:self.round}:{}});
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
      if(leaseId===null){await record(client,context,question,at,null,{nothingFound:words});return question;}
      if(taker===null)throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease does not hold the question, or has ended; send what was searched for without it, and it is kept',409);
      const {question:next,passedBy,...dry}=backWithNothing(question,{dryRounds:row.dry_rounds,impactWas:row.impact_was,passedBy:row.passed_by},why,takerKey(principalId,taker));
      await save(client,context,next,at,{dry,passedBy,nothingFound:words});return next;
    }),
    tried:async(context,questionId)=>(await pool.query<{at:Date;searched:string[];note:string}>(`SELECT at,nothing_found->'searched' AS searched,nothing_found->>'note' AS note
      FROM ccl_knowledge_question_changes WHERE ${here} AND question_id=$3 AND nothing_found->>'why'='not_found' ORDER BY seq DESC LIMIT 20`,[...scoped(context),questionId]))
      .rows.map(({at,searched,note})=>({searched,note,at:at.toISOString()})),
    settle:(context,questionId,leaseId,to,extra)=>write(context,async client=>{
      const time=clocks();await releaseExpired(client,context,time);
      const row=await find(client,context,'id',questionId);
      if(!row||row.lease_id!==leaseId)throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease does not hold the question, or has ended',409);
      const ends=extra&&'seconds' in extra?new Date(time.real.getTime()+extra.seconds*1000):undefined;
      let next=moveQuestion(row.question,to,to==='taken'&&row.question.lease&&ends?{...row.question.lease,expiresAt:ends.toISOString()}:null),dry:DryCount|undefined;
      if(extra&&'foundNew' in extra){
        if(row.question.state!=='digesting')throw new KnowledgeError('QUESTION_MOVE_FORBIDDEN','Only a digested question has a round behind it',409);
        const after=afterRound(next,{dryRounds:row.dry_rounds,impactWas:row.impact_was},extra.foundNew);next=after.question;dry=after;
      }
      await save(client,context,next,time.now.toISOString(),{...dry?{dry}:{},...extra&&'foundNew' in extra&&extra.foundNew?{passedBy:stillCannot(row.passed_by)}:{},...row.question.state==='digesting'?{lostDigests:0}:{},...to==='digesting'&&ends?{digestUntil:ends}:{}});return next;
    }),
    async list(context,{asOf,cursor,limit}){
      const args=scoped(context),time=clocks(),binding=digest({args,purpose:context.purpose,asOf:asOf??null});let after='0';
      if(cursor)try{const parsed=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
        if(parsed.binding!==binding||!/^\d{1,18}$/.test(parsed.after))throw new Error('cursor mismatch');after=parsed.after;
      }catch{throw new KnowledgeError('INVALID_CURSOR','Cursor does not match this space, purpose and time',400);}
      if((await pool.query(`SELECT 1 ${due} LIMIT 1`,[...args,time.real])).rowCount)await write(context,client=>releaseExpired(client,context,time));
      // Order of arrival: a question asked while someone is paging lands after every page already read.
      const rows=(await pool.query<{seq:string;question:Question}>(`SELECT q.seq,c.question FROM ccl_knowledge_questions q JOIN LATERAL(
          SELECT question FROM ccl_knowledge_question_changes WHERE project_id=q.project_id AND space_id=q.space_id AND question_id=q.id
            AND ($3::timestamptz IS NULL OR at<=$3) ORDER BY seq DESC LIMIT 1) c ON true
        WHERE q.project_id=$1 AND q.space_id=$2 AND q.seq>$4 ORDER BY q.seq LIMIT $5`,[...args,asOf??null,after,limit+1])).rows;
      const page=rows.slice(0,limit);
      return {questions:page.map(row=>row.question),nextCursor:rows.length>limit?Buffer.from(JSON.stringify({binding,after:page.at(-1)!.seq})).toString('base64url'):null};
    },
  };
}
