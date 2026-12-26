import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {QuestionSchema,type Lease,type Question} from '@commerce/knowledge-contracts/v2';
import {LANE_ORDER,afterRound,askAgain,asksInEarnest,raiseAgain,canTake,moveQuestion,newQuestion,questionKey,questionScope,type CapabilityContext,type DryCount,type QuestionPort,type ReadContext} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {capabilityTransaction,installCapabilityWriterGuards,migrateCapabilityReceipts} from './transaction.ts';

/**
 * One row per question plus one row per change, each holding the whole question as it stood. Neither touches the epoch or the invalidities.
 * `asked_again` keeps who asked a merged question once more, and why: the question itself only has room for the first.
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
    ALTER TABLE ccl_knowledge_questions ADD COLUMN IF NOT EXISTS impact_was integer;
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

type QuestionRow={question:Question;lease_id:string|null;dry_rounds:number;impact_was:DryCount['impactWas']};
const find=async(db:Pick<PoolClient,'query'>,context:ReadContext,column:'id'|'merge_key',value:string|null)=>
  (await db.query<QuestionRow>(`SELECT question,lease_id,dry_rounds,impact_was FROM ccl_knowledge_questions WHERE ${here} AND ${column}=$3`,[...scoped(context),value])).rows[0];
async function record(client:PoolClient,context:ReadContext,question:Question,at:string,round:number|null,askedAgain:object|null=null){
  await client.query('INSERT INTO ccl_knowledge_question_changes(project_id,space_id,question_id,at,round,question,asked_again) VALUES($1,$2,$3,$4,$5,$6,$7)',[...scoped(context),question.id,at,round,question,askedAgain]);
}
/** Only a question that is taken or being digested keeps its lease. A settled question starts its dry rounds over. */
async function save(client:PoolClient,context:ReadContext,value:Question,at:string,extra:{round?:number;dry?:DryCount;leaseId?:string;digestUntil?:Date;askedAgain?:object}={}){
  const question=QuestionSchema.parse(value),dry=question.state==='answered'||question.state==='parked'?{dryRounds:0,impactWas:null}:extra.dry??null;
  await client.query(`UPDATE ccl_knowledge_questions SET question=$4,lease_id=CASE WHEN $5 IN ('taken','digesting') THEN COALESCE($6,lease_id) END,
    digest_until=CASE WHEN $5='digesting' THEN COALESCE($7,digest_until) END,dry_rounds=COALESCE($8,dry_rounds),impact_was=CASE WHEN $8::integer IS NULL THEN impact_was ELSE $9::integer END WHERE ${here} AND id=$3`,
    [...scoped(context),question.id,question,question.state,extra.leaseId??null,extra.digestUntil??null,dry?.dryRounds??null,dry?.impactWas??null]);
  await record(client,context,question,at,extra.round??null,extra.askedAgain??null);
}
/** For a caller that holds the project's writer transaction: something new came up for this question, so it counts for what it did before its dry rounds. */
export async function raiseQuestion(client:PoolClient,context:ReadContext,id:string,at:string,round:number):Promise<void>{
  const row=await find(client,context,'id',id);if(!row||row.impact_was===null&&row.dry_rounds===0)return;
  await save(client,context,raiseAgain(row.question,{impactWas:row.impact_was}),at,{round,dry:{dryRounds:0,impactWas:null}});
}

/** Every write holds the project row lock taken by the writer authority check, so two takers are served one after the other. */
export function createPgQuestions(pool:Pool,options:{writerGrant:KnowledgeWriterGrant;now?:()=>Date}):QuestionPort{
  const clock=()=>options.now?.()??new Date();
  async function write<T>(context:ReadContext,apply:(client:PoolClient)=>Promise<T>):Promise<T>{
    const client=await pool.connect();
    try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,context.scope.projectId,options.writerGrant);
      const result=await apply(client);await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  const once=<T>(context:CapabilityContext,action:string,key:string|null,input:unknown,apply:(client:PoolClient)=>Promise<T>):Promise<T>=>{scoped(context);
    return key===null?write(context,apply):capabilityTransaction(pool,context,action,key,input,options.writerGrant,apply);};
  /** There is no timer. The change is dated when the time ran out, so an earlier `asOf` reads the same whenever this runs. */
  async function releaseExpired(client:PoolClient,context:ReadContext,now:Date){
    for(const {question,ended} of (await client.query<{question:Question;ended:Date}>(`SELECT question,${until} AS ended ${due} ORDER BY seq`,[...scoped(context),now])).rows)
      await save(client,context,moveQuestion(question,'waiting'),ended.toISOString());
  }
  return {
    async put(context,seed,key){
      const done=await once(context,'questions:write',key,seed,async client=>{
        const now=clock(),at=now.toISOString(),mergeKey=digest({text:questionKey(seed.text),...questionScope(seed)});
        await releaseExpired(client,context,now);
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
        const question=QuestionSchema.parse(newQuestion(seed,{id:randomUUID(),createdAt:at,proposedBy}));
        await client.query('INSERT INTO ccl_knowledge_questions(project_id,space_id,id,merge_key,question) VALUES($1,$2,$3,$4,$5)',[...scoped(context),question.id,mergeKey,question]);
        await record(client,context,question,at,null);
        return {questionId:question.id,merged:false};
      });
      return {question:(await find(pool,context,'id',done.questionId)).question,merged:done.merged};
    },
    async take(context,request,key,self){
      const taken=await once(context,'questions:take',key,{request,round:self?.round??null},async client=>{
        const now=clock(),args=scoped(context);
        await releaseExpired(client,context,now);
        const served=self&&Number((await client.query(`SELECT count(DISTINCT question_id) AS n FROM ccl_knowledge_question_changes
          WHERE ${here} AND round=$3 AND question->>'lane'='self'`,[...args,self.round])).rows[0].n);
        const lanes=self&&served!>=self.perRound?LANE_ORDER.filter(lane=>lane!=='self'):LANE_ORDER;
        for(let skip=0;;skip++){
          const question=(await client.query<{question:Question}>(`SELECT question FROM ccl_knowledge_questions
            WHERE ${here} AND question->>'state'='waiting' AND question->>'lane'=ANY($3)
            ORDER BY array_position($3::text[],question->>'lane'),
              (question->>'impact')::int DESC,(question->>'uncertainty')::float8/(question->>'costEstimate')::float8 DESC,
              (question->>'createdAt')::timestamptz,id COLLATE "C" LIMIT 1 OFFSET $4`,[...args,lanes,skip])).rows[0]?.question;
          if(!question)return {questionId:null,leaseId:null};
          if(!canTake(question,request.can))continue;
          const leaseId=randomUUID(),held={takenBy:request.taker,expiresAt:new Date(now.getTime()+request.leaseSeconds*1000).toISOString()};
          await save(client,context,moveQuestion(question,'taken',held),now.toISOString(),{leaseId,...self?{round:self.round}:{}});
          return {questionId:question.id,leaseId};
        }
      });
      if(!taken.questionId)return null;
      // A replayed key gets its lease back only while it still holds.
      const {question,lease_id:held}=await find(pool,context,'id',taken.questionId);
      if(!question.lease||held!==taken.leaseId||Date.parse(question.lease.expiresAt)<=clock().getTime())
        throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease has ended; take again with a new key',409);
      return {question,lease:{id:held,...question.lease} satisfies Lease};
    },
    settle:(context,questionId,leaseId,to,extra)=>write(context,async client=>{
      const now=clock();await releaseExpired(client,context,now);
      const row=await find(client,context,'id',questionId);
      if(!row||row.lease_id!==leaseId)throw new KnowledgeError('QUESTION_LEASE_INVALID','This lease does not hold the question, or has ended',409);
      const ends=extra&&'seconds' in extra?new Date(now.getTime()+extra.seconds*1000):undefined;
      let next=moveQuestion(row.question,to,to==='taken'&&row.question.lease&&ends?{...row.question.lease,expiresAt:ends.toISOString()}:null),dry:DryCount|undefined;
      if(extra&&'foundNew' in extra){
        if(row.question.state!=='digesting')throw new KnowledgeError('QUESTION_MOVE_FORBIDDEN','Only a digested question has a round behind it',409);
        const after=afterRound(next,{dryRounds:row.dry_rounds,impactWas:row.impact_was},extra.foundNew);next=after.question;dry=after;
      }
      await save(client,context,next,now.toISOString(),{...dry?{dry}:{},...to==='digesting'&&ends?{digestUntil:ends}:{}});return next;
    }),
    async list(context,{asOf,cursor,limit}){
      const args=scoped(context),now=clock(),binding=digest({args,purpose:context.purpose,asOf:asOf??null});let after='0';
      if(cursor)try{const parsed=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
        if(parsed.binding!==binding||!/^\d{1,18}$/.test(parsed.after))throw new Error('cursor mismatch');after=parsed.after;
      }catch{throw new KnowledgeError('INVALID_CURSOR','Cursor does not match this space, purpose and time',400);}
      if((await pool.query(`SELECT 1 ${due} LIMIT 1`,[...args,now])).rowCount)await write(context,client=>releaseExpired(client,context,now));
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
