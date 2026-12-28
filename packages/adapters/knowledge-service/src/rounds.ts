import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {Cost,Scope} from '@commerce/knowledge-contracts';
import {DEFAULT_RULES,type Claim,type ClaimRef,type Question,type Round,type Rules,type StateChange,type Unfinished,type UnfinishedItem} from '@commerce/knowledge-contracts/v2';
import {CALLS_PER_CONCLUSION,CALLS_PER_PART,CALLS_TO_CONCLUDE,CALLS_TO_JOIN,LANE_ORDER,ProviderOutputError,ROUNDS_TO_CONCLUDE,areTwoFamilies,doubtSeed,isNoAnswer,isOfNoUse,lanesOpen,limitReached,notConcluded,notJoined,rulesIn,sumCost,wondered,type CallsByLane,type DigestNote,type DigestTask,type Half,type Lane,type ReadContext,type RoundPort,type ShownClaim} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {asReader,hiddenFromSome,publishInto,restateInto} from './claims.ts';
import {joinDue,joinInto} from './chains.ts';
import {concludeInto,conclusionDue,underQuestions,type NotConcluded} from './conclusions.ts';
import {placeInto,placesLeft} from './placements.ts';
import {askDoubts,handIn,raiseQuestions,takeBack} from './questions.ts';
import {installCapabilityWriterGuards} from './transaction.ts';

/** A part that came to nothing this often, or was worked through this often and something of it could still not be used, is given up. A person has to look. */
const MAX_FAILURES=2,MAX_UNFINISHED=3,TOLD_CHANGES=500,TOLD_JOBS=100;
/**
 * Rounds and the jobs worked off in them. A job is one version of one source, so handing it in again finds the same one. `failures` counts what is
 * held against a part, `tries` every start of one, `unfinished` how often it was worked through and is not done; it then waits until `after_round` is
 * over. `to_place` is set while only the arrows of a source are left to be placed: its claims are in, and it is never given up over that. `stopped_at` is when work on it last stopped, done or not. `reason` is a code and what it means; only the code is told outside. `stopped` says why a round ended with work left, by one of the words
 * below or by the code of what kept the models from being asked. `concluded` counts how many of the two sentences a round may write were given out, `writing` is the one that somebody has now, with what it is written from, or that a stop broke off, and `given_back` says that one had its turn again because the process that had it died. `joined` says that the round gave out a topic to be put together, and `joining` is that one, kept as `writing` is. What a call was for stays beside what it cost, dated by the real clock. Notes are only added to.
 */
export async function migrateRounds(pool:Pool):Promise<void>{
  await pool.query(`CREATE TABLE IF NOT EXISTS ccl_knowledge_rounds(
      project_id text NOT NULL,space_id text NOT NULL,round integer NOT NULL CHECK(round>0),started_at timestamptz NOT NULL,ended_at timestamptz,
      step text NOT NULL,restated boolean NOT NULL DEFAULT false,stopped text,PRIMARY KEY(project_id,space_id,round));
    ALTER TABLE ccl_knowledge_rounds ADD COLUMN IF NOT EXISTS concluded integer NOT NULL DEFAULT 0,ADD COLUMN IF NOT EXISTS writing jsonb,ADD COLUMN IF NOT EXISTS given_back boolean NOT NULL DEFAULT false,ADD COLUMN IF NOT EXISTS joined boolean NOT NULL DEFAULT false,ADD COLUMN IF NOT EXISTS joining jsonb;
    CREATE UNIQUE INDEX IF NOT EXISTS ccl_knowledge_rounds_one_open ON ccl_knowledge_rounds(project_id,space_id) WHERE ended_at IS NULL;
    CREATE TABLE IF NOT EXISTS ccl_knowledge_digest_jobs(
      project_id text NOT NULL,space_id text NOT NULL,id text NOT NULL,seq bigint GENERATED ALWAYS AS IDENTITY,object_id text NOT NULL,version_id text NOT NULL,
      purpose text NOT NULL,question_id text,lane text NOT NULL CHECK(lane IN('fix','person','self')),state text NOT NULL CHECK(state IN('queued','running','done','failed')),
      done_parts integer NOT NULL DEFAULT 0,tries integer NOT NULL DEFAULT 0,failures integer NOT NULL DEFAULT 0,reason text,
      unfinished integer NOT NULL DEFAULT 0,after_round integer,stopped_at timestamptz,
      PRIMARY KEY(project_id,space_id,id),UNIQUE(project_id,space_id,object_id,version_id));
    ALTER TABLE ccl_knowledge_digest_jobs ADD COLUMN IF NOT EXISTS stopped_at timestamptz,ADD COLUMN IF NOT EXISTS to_place boolean NOT NULL DEFAULT false;
    CREATE TABLE IF NOT EXISTS ccl_knowledge_round_calls(
      project_id text NOT NULL,space_id text NOT NULL,id text NOT NULL,round integer NOT NULL,job_id text NOT NULL,part integer NOT NULL,step text NOT NULL,model text NOT NULL,
      model_returned text,lane text NOT NULL,day date NOT NULL,calls integer NOT NULL DEFAULT 1,cost jsonb,PRIMARY KEY(project_id,space_id,id));
    CREATE INDEX IF NOT EXISTS ccl_knowledge_round_calls_day ON ccl_knowledge_round_calls(project_id,space_id,day);
    CREATE TABLE IF NOT EXISTS ccl_knowledge_digest_notes(
      project_id text NOT NULL,space_id text NOT NULL,seq bigint GENERATED ALWAYS AS IDENTITY,round integer NOT NULL,job_id text NOT NULL,part integer NOT NULL,note jsonb NOT NULL,
      PRIMARY KEY(project_id,space_id,seq));
    CREATE OR REPLACE FUNCTION ccl_digest_notes_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Digest notes are append only'; END; $$;
    DROP TRIGGER IF EXISTS ccl_digest_notes_immutable ON ccl_knowledge_digest_notes;
    CREATE TRIGGER ccl_digest_notes_immutable BEFORE UPDATE OR DELETE ON ccl_knowledge_digest_notes FOR EACH ROW EXECUTE FUNCTION ccl_digest_notes_reject_mutation()`);
  await installCapabilityWriterGuards(pool,['ccl_knowledge_rounds','ccl_knowledge_digest_jobs','ccl_knowledge_round_calls','ccl_knowledge_digest_notes']);
}

type Db=Pick<PoolClient,'query'>;
type JobRow={id:string;object_id:string;version_id:string;purpose:string;question_id:string|null;lane:Lane;state:'queued'|'running'|'done'|'failed';done_parts:number;tries:number};
type LeftRow=Pick<JobRow,'id'|'object_id'|'version_id'|'lane'>&{state:UnfinishedItem['state'];after_round:number|null;reason:string|null;digest:string;count:number};
/** Nothing but a code gets out, whatever stands in the row. */
const codeOf=(reason:string|null)=>reason&&(/^[A-Z][A-Z0-9_]{0,99}(?=:|$)/.exec(reason)?.[0]??'UNEXPECTED_ERROR');
/** Something that a round may open for, and how many calls it needs. */
type Due={lane:Lane;calls:number};
/** What somebody has now, with what it is written from, or what a stop broke off. */
type HasNow={turn:string;question:string;shown:readonly ShownClaim[];stopped?:true};
type RoundRow={round:number;started_at:Date;ended_at:Date|null;step:NonNullable<Round['step']>;restated:boolean;concluded:number;writing:HasNow|null;given_back:boolean;joined:boolean;joining:HasNow|null};
type ChangeRow={round:number;id:string;version:string;text:string;why:'was_wrong'|'has_changed'|'more_support'|'more_opposition'|null;from_state:string|null;to_state:string;because:StateChange['because'];question_id:string|null};
const here='project_id=$1 AND space_id=$2',argsOf=(scope:Scope):[string,string]=>[scope.projectId,scope.spaceId];
/** Why a round may end with work left, but for the models. */
const STOPPED=new Set(['round','day','unfinished']),WORKER_ENDED='WORKER_ENDED: The process working on it ended',SENTENCE_JOB='conclusion:',/** Filed with the sentences, since both come once the sources are through. */ JOIN_JOB=`${SENTENCE_JOB}joining:`;
/** While a call runs nobody knows what it uses, but it counts. */
const RUNNING:Cost={modelCalls:{state:'known',value:1},tokens:{state:'unknown',reason:'The call has not ended'},money:{state:'unknown',reason:'The call has not ended'}};
const SILENT:Cost={modelCalls:{state:'known',value:1},tokens:{state:'unknown',reason:'The call ended without saying'},money:{state:'unknown',reason:'The call ended without saying'}};
const REPLACED={was_wrong:'原来那句不对',has_changed:'情况变了',more_support:'又有一处撑它',more_opposition:'有了说反话的'} as const;
/** Null for a line that says nothing on its own: a claim that made room for its next version, which is told already. */
function changeOf({id,version,text,why,from_state:from,to_state:to,because,question_id:questionId}:ChangeRow):Round['changes'][number]|null{
  const told=(kind:Round['changes'][number]['kind'],reason:string)=>({kind,text,why:reason,claim:{id,version},pageRef:null,questionId});
  if(from===null)return why?told('claim_changed',REPLACED[why]):told('claim_added',to==='contested'?'新写的，有说反话的':'新写的');
  if(to==='needs_review')return told('claim_needs_review',!because?'太久没人看过了':'claim'in because?'它靠的那条站不住了':'它靠的原件撤回了');
  if(to==='withdrawn')return told('claim_withdrawn','收回了');
  return to==='replaced'||from===to?null:told('claim_changed',to==='came_true'?'说中了':to==='came_false'?'没说中':to==='contested'?'有了说反话的':'又站得住了');
}

/** Every write holds the project row lock taken by the writer authority check, so what one reads here nobody else is changing. */
export function createPgRounds(pool:Pool,options:{writerGrant:KnowledgeWriterGrant;now?:()=>Date;realNow?:()=>number;rules?:Rules;
  /** Spaces whose owner lets a model check what its own kind wrote. */
  sameModelSpaces?:readonly string[]}):RoundPort{
  const {rules=DEFAULT_RULES,realNow=Date.now,sameModelSpaces=[]}=options,{limits}=rules,clock=()=>options.now?.()??new Date();
  async function write<T>(scope:Scope,apply:(client:PoolClient,args:[string,string],now:Date)=>Promise<T>):Promise<T>{
    const client=await pool.connect();
    try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,scope.projectId,options.writerGrant);
      const result=await apply(client,argsOf(scope),clock());await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  const openRound=async(db:Db,args:string[])=>(await db.query<RoundRow>(`SELECT round,started_at,ended_at,step,restated,concluded,writing,given_back,joined,joining FROM ccl_knowledge_rounds WHERE ${here} AND ended_at IS NULL`,args)).rows[0];
  const startRound=async(db:Db,args:string[],now:Date)=>{await db.query(`INSERT INTO ccl_knowledge_rounds(project_id,space_id,round,started_at,step)
    SELECT $1,$2,COALESCE(max(round),0)+1,$3::timestamptz,'ingest' FROM ccl_knowledge_rounds WHERE ${here}`,[...args,now]);};
  /**
   * With a round ends what its writers left open: some of it becomes questions, out of the parts that are done and where the claim it came up with got in. The first that each part
   * left open comes before the second of any. The rest stay notes.
   */
  const endRound=async(db:PoolClient,context:ReadContext,round:number,now:Date,stopped:string|null)=>{const args=argsOf(context.scope);
    const doubts=(await db.query<{text:string;parent:string|null;claim:ClaimRef;drives:Claim['drives']|null;object_id:string;version_id:string;digest:string}>(`SELECT n.note->>'text' AS text,q.id AS parent,n.note#>'{detail,claim}' AS claim,c.draft->'drives' AS drives,j.object_id,j.version_id,v.payload->>'contentDigest' AS digest
      FROM ccl_knowledge_digest_notes n JOIN ccl_knowledge_digest_jobs j ON j.project_id=$1 AND j.space_id=$2 AND j.id=n.job_id AND j.done_parts>n.part
      JOIN ccl_knowledge_claims c ON c.project_id=$1 AND c.space_id=$2 AND c.id=n.note#>>'{detail,claim,id}' AND c.version=n.note#>>'{detail,claim,version}'
      JOIN ccl_knowledge_source_versions v ON v.project_id=$1 AND v.space_id=$2 AND v.object_id=j.object_id AND v.version_id=j.version_id
      JOIN ccl_knowledge_source_heads h ON h.project_id=$1 AND h.space_id=$2 AND h.object_id=j.object_id AND NOT h.revoked
      LEFT JOIN ccl_knowledge_questions q ON q.project_id=$1 AND q.space_id=$2 AND q.id=j.question_id
      WHERE n.project_id=$1 AND n.space_id=$2 AND n.round=$3 AND n.note->>'kind'='unknown' ORDER BY row_number() OVER(PARTITION BY n.job_id,n.part ORDER BY n.seq),n.seq`,[...args,round])).rows;
    // Its words may retell the claim, so everybody who may read the source has to hear of that claim as well.
    const hidden=new Map<string,Set<string>>();for(const id of new Set(doubts.map(doubt=>doubt.object_id)))hidden.set(id,await hiddenFromSome(db,args,id));
    await askDoubts(db,context,doubts.filter(({object_id,claim})=>!hidden.get(object_id)!.has(`${claim.id}/${claim.version}`)).flatMap(({object_id:objectId,version_id:versionId,digest:contentDigest,...doubt})=>
      doubtSeed({...doubt,sourceRef:{...context.scope,domain:'source',objectId,versionId,contentDigest}})??[]),{round,atMost:limits.selfQuestionsPerRound},options);
    await db.query(`UPDATE ccl_knowledge_rounds SET ended_at=GREATEST($4,started_at),stopped=$5 WHERE ${here} AND round=$3`,[...args,round,now,stopped]);};
  const today=()=>new Date(realNow()).toISOString().slice(0,10);
  async function callsToday(db:Db,args:string[]):Promise<CallsByLane>{
    const rows=(await db.query<{lane:Lane;calls:number}>(`SELECT lane,sum(calls)::int AS calls FROM ccl_knowledge_round_calls WHERE ${here} AND day=$3 GROUP BY lane`,[...args,today()])).rows;
    return {fix:0,person:0,self:0,...Object.fromEntries(rows.map(row=>[row.lane,row.calls]))};
  }
  const callsIn=async(db:Db,args:string[],round:number)=>(await db.query<{calls:number}>(`SELECT COALESCE(sum(calls),0)::int AS calls FROM ccl_knowledge_round_calls WHERE ${here} AND round=$3`,[...args,round])).rows[0]!.calls;
  /** What was begun comes first within its lane. In a round nothing comes back that this very round left unfinished; the next one takes all. */
  const waiting=async(db:Db,args:string[],lanes:readonly Lane[],round:number|null=null)=>(await db.query<JobRow>(`SELECT id,object_id,version_id,purpose,question_id,lane,state,done_parts,tries FROM ccl_knowledge_digest_jobs
    WHERE ${here} AND state='queued' AND lane=ANY($3) AND ($5::integer IS NULL OR after_round IS DISTINCT FROM $5::integer) ORDER BY array_position($4::text[],lane),done_parts=0,seq LIMIT 1`,[...args,lanes,LANE_ORDER,round])).rows[0];
  /** What a round keeps back for the sentences at its end, so that the sources leave them something. One too small for a part and the sentences keeps nothing: it would never work through a source. */
  const kept=limits.modelCallsPerRound>=CALLS_PER_PART+CALLS_TO_CONCLUDE?CALLS_TO_CONCLUDE:0;
  /** The part that this round goes on with, or null where it has to end first: nothing is waiting that the day still has room for, or too few calls are `left` for one more. */
  async function partFor(db:Db,args:string[],round:number):Promise<{job:JobRow|null;left:boolean}>{
    const job=await waiting(db,args,lanesOpen(await callsToday(db,args),limits),round)??null,left=await callsIn(db,args,round)+CALLS_PER_PART+kept<=limits.modelCallsPerRound;
    return {job,left};
  }
  /** Rounds in which no model was asked do not use up the day. `forSentence`: whether one for a sentence alone may still be opened as well. */
  async function roundsLeft(db:Db,args:string[],now:Date,{forSentence}={forSentence:false}):Promise<boolean>{
    const calls=(which:string)=>`EXISTS(SELECT 1 FROM ccl_knowledge_round_calls c WHERE c.project_id=r.project_id AND c.space_id=r.space_id AND c.round=r.round AND ${which})`;
    const {started,alone}=(await db.query<{started:number;alone:number}>(`SELECT count(*)::int AS started,(count(*) FILTER(WHERE NOT ${calls(`c.job_id NOT LIKE '${SENTENCE_JOB}%'`)}))::int AS alone FROM ccl_knowledge_rounds r
      WHERE ${here} AND started_at>=$3 AND started_at<$3::timestamptz+interval '1 day' AND ${calls('c.calls>0')}`,[...args,`${now.toISOString().slice(0,10)}T00:00:00.000Z`])).rows[0]!;
    return started<limits.roundsPerDay&&(!forSentence||alone<ROUNDS_TO_CONCLUDE);
  }
  const mayStart=async(db:Db,args:string[],now:Date)=>await roundsLeft(db,args,now)&&!!await waiting(db,args,lanesOpen(await callsToday(db,args),limits));
  /** Whether a round of this size could ever put a topic together and still say what it comes down to. */
  const joins=limits.modelCallsPerRound>=CALLS_TO_JOIN;
  /** Whether the day still has the calls for a whole sentence. */
  const dayHasASentence=(db:Db,args:string[],lane:Lane)=>dayHas(db,args,{lane,calls:CALLS_PER_CONCLUSION});
  async function dayHas(db:Db,args:string[],{lane,calls}:Due):Promise<boolean>{const used=await callsToday(db,args),usedByOthers=used.fix+used.self;
    return !limitReached({used:usedByOthers+used.person,usedByOthers,usedBySelf:used.self,amount:calls,cap:limits.modelCallsPerDay,lane,personShare:limits.personShare});}
  /** Everything is worked out again as it stands now, once in a round. */
  const lookAgain=async(client:PoolClient,context:ReadContext,round:number,now:Date)=>{await restateInto(client,context,{now,rules:rulesIn(rules,sameModelSpaces,context.scope),round,questionId:null});
    await client.query(`UPDATE ccl_knowledge_rounds SET restated=true WHERE ${here} AND round=$3`,[...argsOf(context.scope),round]);};
  /** By space: how far its ledgers went when somebody last looked for a topic to be put together or a sentence that is overdue, and what they found. It takes all claims to say so, and nothing else comes of it until something is added. */
  const looked=new Map<string,{upTo:string;due:readonly Due[]}>();
  async function overdue(client:PoolClient,context:ReadContext):Promise<readonly Due[]>{
    const args=argsOf(context.scope),key=args.join('/'),{upTo}=(await client.query<{upTo:string}>(`SELECT jsonb_build_array(${['claim_changes','question_changes','conclusions','chains','digest_notes'].map(name=>`(SELECT max(seq) FROM ccl_knowledge_${name} WHERE ${here})`)})::text AS "upTo"`,args)).rows[0]!;
    const known=looked.get(key);if(known?.upTo===upTo)return known.due;
    const read=await underQuestions(client,context),chain=joins?await joinDue(client,context,read):null,sentence=await conclusionDue(client,context,{round:null,topics:true,owed:true},read);
    const due=[...chain?[{lane:chain.question.lane,calls:CALLS_TO_JOIN}]:[],...sentence?[{lane:sentence.question.lane,calls:CALLS_PER_CONCLUSION}]:[]];looked.set(key,{upTo,due});return due;
  }
  /** What is not worked through to the end, of what this reader may read, and why each of them is not. */
  async function unfinished(db:Db,args:string[],{scope,principal}:ReadContext,now:Date):Promise<Unfinished>{
    const rows=(await db.query<LeftRow>(`WITH left_over AS (SELECT j.id,j.object_id,j.version_id,j.lane,j.state,j.after_round,j.reason,count(*) OVER()::int AS count,
        row_number() OVER(ORDER BY array_position(ARRAY['failed','running','queued'],j.state),array_position($4::text[],j.lane),j.done_parts=0,j.seq) AS place
      FROM ccl_knowledge_digest_jobs j JOIN ccl_knowledge_source_heads h ON h.project_id=j.project_id AND h.space_id=j.space_id AND h.object_id=j.object_id
      WHERE j.project_id=$1 AND j.space_id=$2 AND j.state<>'done' AND NOT h.revoked AND h.readers ? $3 ORDER BY place LIMIT ${TOLD_JOBS})
      SELECT l.*,v.payload->>'contentDigest' AS digest FROM left_over l JOIN ccl_knowledge_source_versions v ON v.project_id=$1 AND v.space_id=$2 AND v.object_id=l.object_id AND v.version_id=l.version_id ORDER BY l.place`,
      [...args,principal.id,LANE_ORDER])).rows;
    const open=await openRound(db,args),lanes=lanesOpen(await callsToday(db,args),limits),left=!!open||await roundsLeft(db,args,now);
    const stopped=open?null:(await db.query<{stopped:string|null}>(`SELECT stopped FROM ccl_knowledge_rounds WHERE ${here} ORDER BY round DESC LIMIT 1`,args)).rows[0]?.stopped??null,modelsAway=stopped!==null&&!STOPPED.has(stopped);
    const whyOf=(row:LeftRow):UnfinishedItem['why']=>row.state==='failed'?'needs_person':row.state==='running'?'being_done':!left||!lanes.includes(row.lane)?'day_used_up':
      modelsAway?'models_unavailable':open&&row.after_round!==open.round?'in_line':'next_round';
    return {count:rows[0]?.count??0,items:rows.map(row=>{const why=whyOf(row);return {job:row.id,sourceRef:{...scope,domain:'source',objectId:row.object_id,versionId:row.version_id,contentDigest:row.digest},
      state:row.state,why,reason:why==='models_unavailable'?stopped:codeOf(row.reason)};})};
  }
  const keepNote=(db:Db,args:string[],{round,job,part}:Pick<DigestTask,'round'|'job'|'part'>,note:object)=>db.query(`INSERT INTO ccl_knowledge_digest_notes(project_id,space_id,round,job_id,part,note) VALUES($1,$2,$3,$4,$5,$6)`,[...args,round,job,part,note]);
  const sentenceOn=(round:number,question:string)=>({round,job:`${SENTENCE_JOB}${question}`,part:0});
  /** A note that a sentence came to nothing keeps from what claims, unless it says for good that nobody is to ask again about them. */
  const tried=(note:DigestNote,from:readonly ShownClaim[]|null):DigestNote=>{const detail=note.detail as NotConcluded;return note.kind!=='not_concluded'||detail.shown?note:{...note,detail:{...detail,tried:from} satisfies NotConcluded};};
  /** What the source was fetched for, or else what people are waiting to hear. */
  async function questionsFor(db:Db,args:string[],{question_id:id}:JobRow):Promise<DigestTask['questions']>{
    return (await db.query<{question:Question}>(id?`SELECT question FROM ccl_knowledge_questions WHERE ${here} AND id=$3`:
      `SELECT question FROM ccl_knowledge_questions WHERE ${here} AND question->>'from' IN('person','chat') AND question->>'state' NOT IN('answered','parked')
        ORDER BY (question->>'impact')::int DESC,seq LIMIT 5`,id?[...args,id]:args)).rows.map(({question})=>({text:question.text,wondered:wondered(question)}));
  }
  /** For whoever is alone in the space: a sentence that somebody still has was left by a process that died, or by a service that was stopped. The second is no fault of anybody's. After the first it has its turn once more, but not again and again, or it could kill every process that comes. */
  async function takeUp(db:Db,args:[string,string],now:Date):Promise<void>{
    const round=await openRound(db,args);
    if(round?.joining){const {question,shown,stopped}=round.joining;await db.query(`UPDATE ccl_knowledge_rounds SET joining=NULL WHERE ${here} AND round=$3`,[...args,round.round]);
      if(!stopped){await joinInto(db,args,{question:{id:question},shown},{round:round.round,row:null,failed:true},now);await keepNote(db,args,{round:round.round,job:`${JOIN_JOB}${question}`,part:0},notJoined(question,`没串成，下一圈再串：${WORKER_ENDED}`));}}
    if(!round?.writing)return;
    const {writing:{question,shown,stopped},given_back:before}=round,again=!!stopped||!before;
    await db.query(`UPDATE ccl_knowledge_rounds SET writing=NULL,concluded=concluded-$4,given_back=$5 WHERE ${here} AND round=$3`,[...args,round.round,again?1:0,before||!stopped]);
    if(!stopped)await keepNote(db,args,sentenceOn(round.round,question),tried(notConcluded(question,`没写成，${again?'再写一次':'下一圈再写'}：${WORKER_ENDED}`,null),shown));
  }
  return {
    enqueue:(context,{sourceRef,questionId,leaseId})=>write(context.scope,async(client,args,now)=>{
      const asked=questionId?(await client.query<{question:Question}>(`SELECT question FROM ccl_knowledge_questions WHERE ${here} AND id=$3`,[...args,questionId])).rows[0]?.question:undefined;
      const lane:Lane=asked?.lane??(context.principal.actor?.kind==='human'?'person':'self');
      // One that was given up gets another go when it is handed in again. Any other is left where it is.
      await client.query(`INSERT INTO ccl_knowledge_digest_jobs(project_id,space_id,id,object_id,version_id,purpose,question_id,lane,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued')
        ON CONFLICT(project_id,space_id,object_id,version_id) DO UPDATE SET state='queued',failures=0,unfinished=0,after_round=NULL,reason=NULL,purpose=EXCLUDED.purpose,question_id=COALESCE(EXCLUDED.question_id,ccl_knowledge_digest_jobs.question_id),
          lane=EXCLUDED.lane WHERE ccl_knowledge_digest_jobs.state='failed'`,[...args,randomUUID(),sourceRef.objectId,sourceRef.versionId,context.purpose,questionId,lane]);
      const job=(await client.query<Pick<JobRow,'id'|'state'>>(`SELECT id,state FROM ccl_knowledge_digest_jobs WHERE ${here} AND object_id=$3 AND version_id=$4`,[...args,sourceRef.objectId,sourceRef.versionId])).rows[0]!;
      if(questionId&&leaseId)await handIn(client,context,{questionId,leaseId},job.id);
      if(job.state==='queued'&&!await openRound(client,args))await startRound(client,args,now);
      return {id:job.id,state:job.state};
    }),
    open:scope=>write(scope,async(client,args,now)=>{
      if(await openRound(client,args))return true;
      const may=await mayStart(client,args,now);if(may)await startRound(client,args,now);return may;
    }),
    openToConclude:context=>write(context.scope,async(client,args,now)=>{
      if(await openRound(client,args))return true;
      // A source that waits takes the sentences along with it.
      if(!await roundsLeft(client,args,now,{forSentence:true})||await waiting(client,args,lanesOpen(await callsToday(client,args),limits)))return false;
      let has=false;for(const due of await overdue(client,context))has||=await dayHas(client,args,due);if(!has)return false;
      await startRound(client,args,now);await lookAgain(client,context,(await openRound(client,args))!.round,now);return true;
    }),
    async alone(scope,run){
      // Held by a connection, not by a row: it is let go however this process ends.
      const client=await pool.connect(),lock=`hashtext('ccl_knowledge_rounds'),hashtext($1)`,key=argsOf(scope).join('/'),lost=new AbortController(),onLost=()=>lost.abort(),look=async()=>{await client.query('SELECT 1').catch(onLost);};
      // Nobody asks this connection anything while the work goes on, so if it breaks, only this tells. Unheard it would end the process.
      client.on('error',onLost);let held=false;
      try{
        held=(await client.query<{held:boolean}>(`SELECT pg_try_advisory_lock(${lock}) AS held`,[key])).rows[0]!.held;if(!held)return false;
        // Nobody else is at work, so whatever still says so was left by a process that died. That counts against the part, or it could kill the next one too.
        await write(scope,async(db,args,now)=>{await takeUp(db,args,now);await db.query(`UPDATE ccl_knowledge_digest_jobs SET state=CASE WHEN failures+1<$3 THEN 'queued' WHEN to_place THEN 'done' ELSE 'failed' END,to_place=to_place AND failures+1<$3,failures=failures+1,stopped_at=$4,
          reason='${WORKER_ENDED}' WHERE ${here} AND state='running'`,[...args,MAX_FAILURES,now]);});
        await run(lost.signal,look);return true;
      }finally{
        // A connection that cannot let go of the lock is closed, and the lock goes with it.
        const free=!lost.signal.aborted&&(!held||await client.query(`SELECT pg_advisory_unlock(${lock})`,[key]).then(()=>true,()=>false));
        if(free)client.off('error',onLost);client.release(!free);
      }
    },
    next:context=>write(context.scope,async(client,args,now)=>{
      // Before the round may end: a question belongs to the round in which the last of its sources was worked through.
      await takeBack(client,context,options,(await openRound(client,args))?.round??null);
      for(let round=await openRound(client,args);round;round=await openRound(client,args)){
        // Whoever goes on with it begins with what a stop broke off.
        if(round.writing?.stopped||round.joining?.stopped)return null;
        if(!round.restated)await lookAgain(client,context,round.round,now);
        const {job,left}=await partFor(client,args,round.round);
        if(!job){await endRound(client,context,round.round,now,await waiting(client,args,LANE_ORDER,round.round)?'day':await waiting(client,args,LANE_ORDER)?'unfinished':null);return null;}
        if(!left){
          await endRound(client,context,round.round,now,'round');
          // In the same breath, so that nobody looking on takes the library for idle in between.
          if(await mayStart(client,args,now))await startRound(client,args,now);
          continue;
        }
        await client.query(`UPDATE ccl_knowledge_digest_jobs SET state='running',tries=tries+1 WHERE ${here} AND id=$3`,[...args,job.id]);
        await client.query(`UPDATE ccl_knowledge_rounds SET step='ingest' WHERE ${here} AND round=$3`,[...args,round.round]);
        return {round:round.round,job:job.id,sourceRef:{...context.scope,domain:'source',objectId:job.object_id,versionId:job.version_id,contentDigest:null},purpose:job.purpose,lane:job.lane,
          part:job.done_parts,attempt:job.tries+1,questions:await questionsFor(client,args,job)} satisfies DigestTask;
      }
      return null;
    }),
    async begin(scope,task,{step,model}){
      const id=randomUUID();
      await write(scope,async(client,args)=>{
        const used=await callsToday(client,args),usedByOthers=used.fix+used.self;
        const over=await callsIn(client,args,task.round)>=limits.modelCallsPerRound?'round':limitReached({used:usedByOthers+used.person,usedByOthers,usedBySelf:used.self,amount:1,cap:limits.modelCallsPerDay,lane:task.lane,personShare:limits.personShare});
        if(over)throw new KnowledgeError(over==='lane'?'MODEL_LANE_BUDGET_EXCEEDED':'MODEL_CALL_LIMIT_REACHED',`No model call is left for this ${over}`,429);
        await client.query(`INSERT INTO ccl_knowledge_round_calls(project_id,space_id,id,round,job_id,part,step,model,lane,day) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [...args,id,task.round,task.job,task.part,step,model,task.lane,today()]);
        await client.query(`UPDATE ccl_knowledge_rounds SET step=$4 WHERE ${here} AND round=$3`,[...args,task.round,step==='read'?'ingest':step==='conclude'||step==='checkConclusion'||step==='join'||step==='checkJoin'?'write':'judge']);
      });
      return {end:outcome=>write(scope,async(client,args)=>{
        const known='cost' in outcome?outcome:outcome.failed instanceof ProviderOutputError?outcome.failed.receipt:null,cost=known?.cost??SILENT;
        await client.query(`UPDATE ccl_knowledge_round_calls SET cost=$4,calls=$5,model_returned=$6 WHERE ${here} AND id=$3`,[...args,id,cost,cost.modelCalls.state==='known'?cost.modelCalls.value:1,known?.modelReturned??null]);
      })};
    },
    rename:(context,names)=>write(context.scope,async(client,args)=>{
      for(const {name,was,cite} of names)await client.query(`INSERT INTO ccl_knowledge_renames(project_id,space_id,name,was,object_id,version_id,passage) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [...args,name,was,cite.sourceRef.objectId,cite.sourceRef.versionId,cite.passage]);
    }),
    finish:(context,task,{last,submissions,notes,unfinished})=>write(context.scope,async(client,args,now)=>{
      // Asked before this forgets it. A placing that ended because the process did, or no model was to be had, had no answer that could be of no use, and asked nobody in vain. The sources of a space take turns at which half they ask about.
      const [before]=(await client.query<{to_place:boolean;reason:string|null;half:Half}>(`SELECT to_place,reason,CASE WHEN (SELECT count(*) FROM ccl_knowledge_digest_jobs b WHERE b.project_id=$1 AND b.space_id=$2 AND b.seq<=j.seq)%2=1 THEN 'front' ELSE 'back' END AS half
        FROM ccl_knowledge_digest_jobs j WHERE ${here} AND id=$3`,[...args,task.job])).rows,came=before?.to_place?codeOf(before.reason)??'':'',spoiled={again:isOfNoUse(came),unanswered:isNoAnswer(came)?before!.half:null};
      const job=(await client.query<{question_id:string|null;state:JobRow['state']}>(unfinished?`UPDATE ccl_knowledge_digest_jobs SET state=CASE WHEN unfinished+1>=$7 THEN 'failed' ELSE 'queued' END,
          unfinished=unfinished+1,after_round=$8,failures=0,stopped_at=$6,reason='PART_UNFINISHED: Some of what the writer said could not be used' WHERE ${here} AND id=$3 AND state='running' AND done_parts=$4 AND tries=$5 RETURNING question_id,state`:
        `UPDATE ccl_knowledge_digest_jobs SET state=$7,done_parts=done_parts+CASE WHEN to_place THEN 0 ELSE 1 END,to_place=false,unfinished=0,after_round=NULL,failures=CASE WHEN to_place THEN failures ELSE 0 END,stopped_at=$6,reason=NULL
          WHERE ${here} AND id=$3 AND state='running' AND done_parts=$4 AND tries=$5 RETURNING question_id,state`,[...args,task.job,task.part,task.attempt,now,...unfinished?[MAX_UNFINISHED,task.round]:[last?'done':'queued']])).rows[0];
      if(!job)throw new KnowledgeError('DIGEST_PART_TAKEN','This part was already finished, or is no longer being worked on',409);
      const {published,refused}=await publishInto(client,context,submissions,{now,rules:rulesIn(rules,sameModelSpaces,context.scope),round:task.round,questionId:job.question_id});
      const alike=published.filter(({proposedBy:wrote,reviewedBy:checked})=>wrote.kind==='agent'&&checked?.kind==='agent'&&!areTwoFamilies(wrote.model??'',checked.model??''));
      const stuck=job.state==='failed'?[{kind:'needs_person',text:`做了 ${MAX_UNFINISHED} 次还是没做完，停下了，要人看`,detail:{sourceRef:task.sourceRef,part:task.part}}]:[];
      for(const note of [...notes,...stuck,...alike.map(({id,version,proposedBy,reviewedBy})=>({kind:'same_family',text:'写的和审的是同一家，这个分库准许',detail:{id,version,wrote:proposedBy.model,checked:reviewedBy!.model}})),...refused.map(({id,code,message})=>({kind:'refused',text:'过不了入账那道门',detail:{claim:submissions.find(item=>item.id===id)?.draft,code,message}}))])
        await keepNote(client,args,task,note);
      if(published.length)await raiseQuestions(client,context,{job:task.job,questionId:job.question_id},options,task.round);
      const toFill=job.state==='done'?await placesLeft(client,context,job.question_id,spoiled):null;
      if(toFill)await client.query(`UPDATE ccl_knowledge_digest_jobs SET state='running',to_place=true WHERE ${here} AND id=$3`,[...args,task.job]);
      return toFill;
    }),
    place:(context,task,{rows,notes})=>write(context.scope,async(client,args,now)=>{
      if(!(await client.query(`UPDATE ccl_knowledge_digest_jobs SET state='done',to_place=false,failures=0,stopped_at=$5,reason=NULL WHERE ${here} AND id=$3 AND state='running' AND to_place AND tries=$4`,[...args,task.job,task.attempt,now])).rowCount)
        throw new KnowledgeError('DIGEST_PART_TAKEN','The arrows of this source were already placed, or it is no longer being worked on',409);
      // The same rule as for a claim: what one kind of model wrote, its own kind does not check, unless the owner of the space lets it.
      const alike=rows.filter(({by,reviewedBy})=>by.kind==='agent'&&!areTwoFamilies(by.model??'',reviewedBy?.model??'')),may=rulesIn(rules,sameModelSpaces,context.scope).reviewerModel==='may_match';
      await placeInto(client,context,may?rows:rows.filter(row=>!alike.includes(row)),now);
      for(const note of [...notes,...alike.map(({claim,by,reviewedBy})=>({kind:may?'same_family':'not_placed',text:may?'归位的和审的是同一家，这个分库准许':'归位的和审的是同一家，不收',detail:{claim,wrote:by.model,checked:reviewedBy?.model??null}}))])await keepNote(client,args,task,note);
    }),
    giveBack:(context,task,why,reason,{endRound:ends}={endRound:false})=>write(context.scope,async(client,args,now)=>{
      const given=await client.query(`UPDATE ccl_knowledge_digest_jobs SET state=CASE WHEN NOT($5='never' OR $5='again' AND failures+1>=$6) THEN 'queued' WHEN to_place THEN 'done' ELSE 'failed' END,to_place=to_place AND NOT($5='never' OR $5='again' AND failures+1>=$6),
        failures=failures+CASE WHEN $5='later' THEN 0 ELSE 1 END,stopped_at=$8,reason=$4 WHERE ${here} AND id=$3 AND state='running' AND tries=$7`,[...args,task.job,reason.slice(0,1000),why,MAX_FAILURES,task.attempt,now]);
      if(ends&&given.rowCount)await endRound(client,context,task.round,now,codeOf(reason));
    }),
    toJoin:context=>write(context.scope,async(client,args)=>{
      const round=await openRound(client,args);
      // While a source waits that the day still has room for, what it brings would only have to be put together once more.
      if(!joins||!round?.restated||round.joined||round.writing||await waiting(client,args,lanesOpen(await callsToday(client,args),limits)))return null;
      if(await callsIn(client,args,round.round)+CALLS_TO_JOIN>limits.modelCallsPerRound)return null;
      const due=await joinDue(client,context);if(!due||!await dayHas(client,args,{lane:due.question.lane,calls:CALLS_TO_JOIN}))return null;
      const {id,lane}=due.question,turn=randomUUID(),job=`${JOIN_JOB}${id}`;
      await client.query(`UPDATE ccl_knowledge_rounds SET joined=true,joining=$4 WHERE ${here} AND round=$3`,[...args,round.round,{turn,question:id,shown:due.shown}]);
      const {calls}=(await client.query<{calls:number}>(`SELECT count(*)::int AS calls FROM ccl_knowledge_round_calls WHERE ${here} AND job_id=$3`,[...args,job])).rows[0]!;
      return {...due,round:round.round,job,part:0,attempt:calls+1,lane,turn};
    }),
    join:(context,task,{row,submissions,notes,failed=false,unasked=false},stopped=false)=>write(context.scope,async(client,args,now)=>{
      const round=await openRound(client,args);if(round?.round!==task.round)throw new KnowledgeError('ROUND_ENDED','The round that this was put together in is over',409);
      if(round.joining?.turn!==task.turn)throw new KnowledgeError('TURN_OVER','Somebody else has this topic by now, or it is done',409);
      const {question:{id}}=task,told=[...notes];let keeps=row;
      if(row){
        // The same rule as for a claim: what one kind of model wrote, its own kind does not check, unless the owner of the space lets it.
        const {by,reviewedBy}=row,alike=!areTwoFamilies(by.model??'',reviewedBy?.model??''),own=rulesIn(rules,sameModelSpaces,context.scope),models={wrote:by.model,checked:reviewedBy?.model??null};
        if(alike&&own.reviewerModel!=='may_match'){keeps=null;told.push(notJoined(id,'写的和审的是同一家，不收',models));}
        else{
          if(alike)told.push({kind:'same_family',text:'串起来的和审的是同一家，这个分库准许',detail:{question:id,...models}});
          const {refused}=await publishInto(client,context,submissions,{now,rules:own,round:task.round,questionId:id}),out=new Set(refused.map(({id:called})=>called)),gone=new Set(submissions.filter(item=>out.has(item.id)).map(({made})=>`${made.id}/${made.version}`));
          told.push(...refused.map(({id:called,code,message}):DigestNote=>({kind:'refused',text:'过不了入账那道门',detail:{claim:submissions.find(item=>item.id===called)?.draft,code,message}})));
          const sentences=row.sentences.filter(ref=>!gone.has(`${ref.id}/${ref.version}`));keeps=row.lines.length||sentences.length?{...row,sentences}:null;
        }
      }
      for(const note of told)await keepNote(client,args,task,note);
      if(!unasked&&!stopped)await joinInto(client,args,task,{round:task.round,row:keeps&&{...keeps,round:task.round},failed},now);
      // One that a stop broke off is given out again to whoever goes on with the round.
      await client.query(`UPDATE ccl_knowledge_rounds SET joining=CASE WHEN $4 THEN joining||'{"stopped":true}' END,joined=NOT $4 WHERE ${here} AND round=$3`,[...args,task.round,stopped]);
    }),
    toConclude:context=>write(context.scope,async(client,args)=>{
      const round=await openRound(client,args);
      // Nothing is said before the round has looked at everything again as it stands now.
      if(!round?.restated)return null;
      const {job,left}=await partFor(client,args,round.round);if(job&&left)return null;
      // In a round that was opened for a sentence alone those come before all others that it may be opened for.
      const owed=!(await client.query(`SELECT 1 FROM ccl_knowledge_round_calls WHERE ${here} AND round=$3 AND job_id NOT LIKE '${SENTENCE_JOB}%' LIMIT 1`,[...args,round.round])).rowCount;
      for(let given=round.concluded+1;given<=CALLS_TO_CONCLUDE/CALLS_PER_CONCLUSION;given++){
        await client.query(`UPDATE ccl_knowledge_rounds SET concluded=$4 WHERE ${here} AND round=$3`,[...args,round.round,given]);
        const due=await conclusionDue(client,context,{round:round.round,topics:given===1,owed});if(!due)continue;
        const {id,lane}=due.question,on=sentenceOn(round.round,id),turn=randomUUID();
        if(await callsIn(client,args,round.round)+CALLS_PER_CONCLUSION<=limits.modelCallsPerRound&&await dayHasASentence(client,args,lane)){
          await client.query(`UPDATE ccl_knowledge_rounds SET writing=$4 WHERE ${here} AND round=$3`,[...args,round.round,{turn,question:id,shown:due.shown}]);
          // It may be given out again in the same round, and no two attempts share a name. One without a call used none.
          const {calls}=(await client.query<{calls:number}>(`SELECT count(*)::int AS calls FROM ccl_knowledge_round_calls WHERE ${here} AND job_id=$3`,[...args,on.job])).rows[0]!;
          return {...due,...on,attempt:calls+1,lane,turn};
        }
        await keepNote(client,args,on,notConcluded(id,'次数不够，下一圈再写',null));
      }
      return null;
    }),
    conclude:(context,task,{row,notes,unasked=false},stopped=false)=>write(context.scope,async(client,args,now)=>{
      const round=await openRound(client,args);if(round?.round!==task.round)throw new KnowledgeError('ROUND_ENDED','The round that this was written in is over',409);
      // Somebody else may have taken it up since, because this one was thought to be gone.
      if(round.writing?.turn!==task.turn)throw new KnowledgeError('TURN_OVER','Somebody else has this sentence by now, or has written it',409);
      const {question:{id},shown}=task,told=[...notes];
      if(row){
        // The same rule as for a claim: what one kind of model wrote, its own kind does not check, unless the owner of the space lets it.
        const {by,reviewedBy}=row,alike=!areTwoFamilies(by.model??'',reviewedBy?.model??''),may=rulesIn(rules,sameModelSpaces,context.scope).reviewerModel==='may_match',models={wrote:by.model,checked:reviewedBy?.model??null};
        if(alike&&!may)told.push(notConcluded(id,'写的和审的是同一家，不收',null,models));
        else{const not=await concludeInto(client,context,task,{...row,round:task.round},now);
          if(not)told.push(notConcluded(id,not.why,not.settled?shown:null));else if(alike)told.push({kind:'same_family',text:'写答案的和审的是同一家，这个分库准许',detail:{question:id,...models}});}
      }
      for(const note of told)await keepNote(client,args,task,tried(note,stopped||unasked?null:shown));
      await client.query(`UPDATE ccl_knowledge_rounds SET writing=CASE WHEN $4 THEN writing||'{"stopped":true}' END WHERE ${here} AND round=$3`,[...args,task.round,stopped]);
    }),
    rounds:(context,{questionId,limit})=>asReader(pool,context,async(client,args,_readable,hidden)=>{
      if(!(await client.query(`SELECT 1 FROM ccl_knowledge_questions WHERE ${here} AND id=$3`,[...args,questionId])).rowCount)throw new KnowledgeError('QUESTION_UNKNOWN','This question is not in this space',404);
      const rows=(await client.query<Pick<RoundRow,'round'|'started_at'|'ended_at'|'step'>>(`SELECT round,started_at,ended_at,step FROM ccl_knowledge_rounds WHERE ${here} ORDER BY round DESC LIMIT $3`,[...args,limit])).rows.reverse(),numbers=rows.map(row=>row.round);
      const calls=(await client.query<{round:number;cost:Cost|null}>(`SELECT round,cost FROM ccl_knowledge_round_calls WHERE ${here} AND round=ANY($3)`,[...args,numbers])).rows;
      // What belongs to no question in particular is told to everyone who asks.
      const changes=(await client.query<ChangeRow&ClaimRef>(`SELECT x.round,x.claim_id AS id,x.claim_version AS version,c.draft->>'text' AS text,c.draft->'replaces'->>'why' AS why,x.from_state,x.standing->>'state' AS to_state,x.because,x.question_id
        FROM ccl_knowledge_claim_changes x JOIN ccl_knowledge_claims c ON c.project_id=x.project_id AND c.space_id=x.space_id AND c.id=x.claim_id AND c.version=x.claim_version
        WHERE x.project_id=$1 AND x.space_id=$2 AND x.round=ANY($3) AND (x.question_id IS NULL OR x.question_id=$4) AND x.claim_id||'/'||x.claim_version<>ALL($5::text[]) ORDER BY x.seq`,[...args,numbers,questionId,hidden])).rows;
      const told=rows.map((row):Round=>({round:row.round,startedAt:row.started_at.toISOString(),endedAt:row.ended_at?.toISOString()??null,step:row.ended_at?null:row.step,
        spent:sumCost(calls.filter(call=>call.round===row.round).map(call=>call.cost??RUNNING)),changes:changes.filter(change=>change.round===row.round).flatMap(change=>changeOf(change)??[]).slice(-TOLD_CHANGES)}));
      return {rounds:told,unfinished:await unfinished(client,args,context,clock())};
    }),
  };
}
