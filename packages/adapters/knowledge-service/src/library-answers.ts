import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {Cost} from '@commerce/knowledge-contracts';
import {unknownCost,type AnswerPort,type AnswerTry,type ReadContext,type StoredAnswer} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {installCapabilityWriterGuards} from './transaction.ts';

/** One row for each key. Models take minutes, so no transaction stays open meanwhile: the row says who is at it and until when. */
export async function migrateLibraryAnswers(pool:Pool):Promise<void>{
  await pool.query(`CREATE TABLE IF NOT EXISTS ccl_knowledge_library_answers(
    project_id text NOT NULL,space_id text NOT NULL,principal_id text NOT NULL,request_key text NOT NULL,
    purpose text NOT NULL,input_digest text NOT NULL,id text NOT NULL UNIQUE,attempt text NOT NULL,
    state text NOT NULL CHECK(state IN ('running','done','failed')),until timestamptz NOT NULL,request jsonb NOT NULL,result jsonb,reason text,spent jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(project_id,space_id,principal_id,request_key),CHECK((state='done')=(result IS NOT NULL)))`);
  await installCapabilityWriterGuards(pool,['ccl_knowledge_library_answers']);
}
type Row={id:string;purpose:string;input_digest:string;state:'running'|'done'|'failed';until:Date;result:StoredAnswer|null;spent:Cost|null};
export function createPgLibraryAnswers(pool:Pool,options:{writerGrant:KnowledgeWriterGrant}):AnswerPort{
  /** The writer check locks the project row, so two that come with one key are served one after the other. */
  async function write<T>(context:ReadContext,apply:(client:PoolClient,mine:string[])=>Promise<T>):Promise<T>{
    const {scope,principal,purpose}=context;
    if(scope.projectId!==principal.projectId||!principal.spaceIds.includes(scope.spaceId)||!principal.purposes.includes(purpose))
      throw new KnowledgeError('SCOPE_FORBIDDEN','Project, space or purpose is not authorized',403);
    const client=await pool.connect();
    try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,scope.projectId,options.writerGrant);
      const result=await apply(client,[scope.projectId,scope.spaceId,principal.id]);await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  const mineIs='project_id=$1 AND space_id=$2 AND principal_id=$3';
  const settle=(context:ReadContext,{id,attempt}:AnswerTry,state:'done'|'failed',result:StoredAnswer|null,reason:string|null,spent:Cost|null)=>write(context,async(client,mine)=>
    (await client.query(`UPDATE ccl_knowledge_library_answers SET state=$6,result=$7,reason=$8,spent=$9,updated_at=now() WHERE ${mineIs} AND id=$4 AND attempt=$5 AND state='running'`,[...mine,id,attempt,state,result,reason,spent])).rowCount===1);
  return {
    begin(context,key,request,until){
      if(!key.trim()||key.length>200)throw new KnowledgeError('IDEMPOTENCY_KEY_REQUIRED','Explicit bounded idempotency key required',400);
      return write(context,async(client,mine)=>{
        const inputDigest=digest(request),attempt=randomUUID(),isLate=until.getTime()<=Date.now();
        const old=(await client.query<Row>(`SELECT id,purpose,input_digest,state,until,result,spent FROM ccl_knowledge_library_answers WHERE ${mineIs} AND request_key=$4`,[...mine,key])).rows[0];
        if(!old){if(isLate)return null;const id=randomUUID();
          await client.query(`INSERT INTO ccl_knowledge_library_answers(project_id,space_id,principal_id,request_key,purpose,input_digest,id,attempt,state,until,request) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'running',$9,$10)`,
            [...mine,key,context.purpose,inputDigest,id,attempt,until,request]);
          return {taken:{id,attempt,spent:null}};}
        if(old.purpose!==context.purpose)throw new KnowledgeError('OPERATION_PURPOSE_MISMATCH','Operation key belongs to another purpose',403);
        if(old.input_digest!==inputDigest)throw new KnowledgeError('IDEMPOTENCY_CONFLICT','Same operation key names different input',409);
        if(old.state==='done')return {done:old.result!};
        if(old.state==='running'&&old.until.getTime()>Date.now())throw new KnowledgeError('ASK_STILL_RUNNING','This question is being answered; send the same again in a while',503);
        if(isLate)return null;
        // Whoever was at it never came back to say what it had cost.
        const spent=old.state==='running'?unknownCost('An earlier try was cut off'):old.spent;
        await client.query(`UPDATE ccl_knowledge_library_answers SET state='running',attempt=$5,until=$6,reason=NULL,updated_at=now() WHERE ${mineIs} AND request_key=$4`,[...mine,key,attempt,until]);
        return {taken:{id:old.id,attempt,spent}};
      });
    },
    async finish(context,taken,stored){
      if(!await settle(context,taken,'done',stored,null,stored.answer.cost))throw new KnowledgeError('ASK_TAKEN_OVER','It took too long, and the same question was started again meanwhile; send the same again',503);
    },
    async giveUp(context,taken,reason,spent){await settle(context,taken,'failed',null,reason.slice(0,200),spent);},
  };
}
