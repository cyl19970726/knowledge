import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {QuestionSchema,type Lease,type Question} from '@commerce/knowledge-contracts/v2';
import {LANE_ORDER,LOST_DIGESTS,afterRound,askAgain,asksInEarnest,raiseAgain,canTake,moveQuestion,newQuestion,questionKey,questionScope,type CapabilityContext,type DryCount,type QuestionPort,type QuestionSeed,type ReadContext,type Standing,type Stood} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {countAbove} from './claims.ts';
import {capabilityTransaction,installCapabilityWriterGuards,migrateCapabilityReceipts} from './transaction.ts';

/**
 * One row per question plus one row per change, each holding the whole question as it stood. Neither touches the epoch or the invalidities.
 * `asked_again` keeps who asked a merged question once more, and why: the question itself only has room for the first. `impact_why` is what a model said
 * for moving the impact, `lost_digests` how often in a row digesting it ended without a word.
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
    ALTER TABLE ccl_knowledge_questions ADD COLUMN IF NOT EXISTS impact_was integer,ADD COLUMN IF NOT EXISTS impact_why text,ADD COLUMN IF NOT EXISTS lost_digests integer NOT NULL DEFAULT 0;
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

type QuestionRow={question:Question;lease_id:string|null;dry_rounds:number;impact_was:DryCount['impactWas'];lost_digests:number};
const find=async(db:Pick<PoolClient,'query'>,context:ReadContext,column:'id'|'merge_key',value:string|null)=>
  (await db.query<QuestionRow>(`SELECT question,lease_id,dry_rounds,impact_was,lost_digests FROM ccl_knowledge_questions WHERE ${here} AND ${column}=$3`,[...scoped(context),value])).rows[0];
async function record(client:PoolClient,context:ReadContext,question:Question,at:string,round:number|null,askedAgain:object|null=null){
  await client.query('INSERT INTO ccl_knowledge_question_changes(project_id,space_id,question_id,at,round,question,asked_again) VALUES($1,$2,$3,$4,$5,$6,$7)',[...scoped(context),question.id,at,round,question,askedAgain]);
}
/** Only a question that is taken or being digested keeps its lease. A settled question starts its counts over, and so does the count of lost digests once one ended with a word. */
async function save(client:PoolClient,context:ReadContext,value:Question,at:string,extra:{round?:number;dry?:DryCount;leaseId?:string;digestUntil?:Date;askedAgain?:object;lostDigests?:number}={}){
  const question=QuestionSchema.parse(value),settled=question.state==='answered'||question.state==='parked',dry=settled?{dryRounds:0,impactWas:null}:extra.dry??null;
  await client.query(`UPDATE ccl_knowledge_questions SET question=$4,lease_id=CASE WHEN $5 IN ('taken','digesting') THEN COALESCE($6,lease_id) END,
    digest_until=CASE WHEN $5='digesting' THEN COALESCE($7,digest_until) END,dry_rounds=COALESCE($8,dry_rounds),impact_was=CASE WHEN $8::integer IS NULL THEN impact_was ELSE $9::integer END,
    lost_digests=COALESCE($10,lost_digests) WHERE ${here} AND id=$3`,
    [...scoped(context),question.id,question,question.state,extra.leaseId??null,extra.digestUntil??null,dry?.dryRounds??null,dry?.impactWas??null,settled?0:extra.lostDigests??null]);
  await record(client,context,question,at,extra.round??null,extra.askedAgain??null);
}
/** For a caller that holds the project's writer transaction: something new came up for this question, so it counts for what it did before its dry rounds. */
export async function raiseQuestion(client:PoolClient,context:ReadContext,id:string,at:string,round:number):Promise<void>{
  const row=await find(client,context,'id',id);if(!row||row.impact_was===null&&row.dry_rounds===0)return;
  await save(client,context,raiseAgain(row.question,{impactWas:row.impact_was}),at,{round,dry:{dryRounds:0,impactWas:null}});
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
          const earnest=asksInEarnest(seed.from)&&row.impact_was!==null,next=askAgain(earnest?raiseAgain(old,{impactWas:row.impact_was}):old,seed.from),askedAgain={from:seed.from,why:seed.why,proposedBy};
          // The same asker with the same reason, round after round, is written down once.
          const known=next===old&&(seed.why===old.why&&principalId===old.proposedBy.principalId||
            (await client.query(`SELECT 1 FROM ccl_knowledge_question_changes WHERE ${here} AND question_id=$3 AND asked_again=$4 LIMIT 1`,[...scoped(context),old.id,askedAgain])).rowCount);
          if(!known)await save(client,context,next,at,{askedAgain,...earnest?{dry:{dryRounds:0,impactWas:null}}:{}});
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
        for(let skip=0;;skip++){
          const question=(await client.query<{question:Question}>(`SELECT question FROM ccl_knowledge_questions
            WHERE ${here} AND question->>'state'='waiting' AND question->>'lane'=ANY($3)
            ORDER BY array_position($3::text[],question->>'lane'),
              (question->>'impact')::int DESC,(question->>'uncertainty')::float8/(question->>'costEstimate')::float8 DESC,
              seq LIMIT 1 OFFSET $4`,[...args,lanes,skip])).rows[0]?.question;
          if(!question)return {questionId:null,leaseId:null};
          if(!canTake(question,request.can))continue;
          const leaseId=randomUUID(),held={takenBy:request.taker,expiresAt:new Date(time.real.getTime()+request.leaseSeconds*1000).toISOString()};
          await save(client,context,moveQuestion(question,'taken',held),time.now.toISOString(),{leaseId,...self?{round:self.round}:{}});
          return {questionId:question.id,leaseId};
        }
      });
      if(!taken.questionId)return null;
      // A replayed key gets its lease back only while it still holds.
      const {question,lease_id:held}=await find(pool,context,'id',taken.questionId);
      if(!question.lease||held!==taken.leaseId||Date.parse(question.lease.expiresAt)<=clocks().real.getTime())
        throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease has ended; take again with a new key',409);
      return {question,lease:{id:held,...question.lease} satisfies Lease};
    },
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
      await save(client,context,next,time.now.toISOString(),{...dry?{dry}:{},...row.question.state==='digesting'?{lostDigests:0}:{},...to==='digesting'&&ends?{digestUntil:ends}:{}});return next;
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
