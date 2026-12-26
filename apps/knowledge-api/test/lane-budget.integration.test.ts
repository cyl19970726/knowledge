import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import type {Message} from '@anthropic-ai/sdk/resources/messages/messages';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {createClaudeModelPort,createPgSpendLedger,migrateModelSpend,type ClaudeTransport,type SpendLane} from '../../../packages/adapters/knowledge-claude/src/index.ts';

const url=readTestDatabase(),dbTest=url?test:test.skip,model='claude-sonnet-5-5';

dbTest('the spend table: old rows stay as they are, each lane stops at its part, and racers for the last amount get it once',{timeout:60_000},async()=>{
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`lane_budget_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pools=[0,1].map(()=>new pg.Pool({connectionString:url!,max:4,options:`-c search_path=${schema}`})),[pool]=pools;
  try{
    // The table as it was before lanes, with one row in it.
    await migrateModelSpend(pool);await pool.query('ALTER TABLE ccl_knowledge_model_spend DROP COLUMN space_id,DROP COLUMN lane');
    await pool.query(`INSERT INTO ccl_knowledge_model_spend(id,day,role,operation_id,model,state,reserved_usd,actual_usd) VALUES($1,'2026-12-28','ask','old',$2,'settled',0.5,0.25)`,[randomUUID(),model]);
    const row=async(operation:string)=>(await pool.query('SELECT * FROM ccl_knowledge_model_spend WHERE operation_id=$1',[operation])).rows[0],before=await row('old');
    await migrateModelSpend(pool);await migrateModelSpend(pool);
    assert.deepEqual(await row('old'),{...before,space_id:null,lane:null});

    const ledgers=pools.map(createPgSpendLedger);
    const race=async(lane:SpendLane|null,day:string,dailyCapUsd:number)=>(await Promise.allSettled([0,1,2,3,4,5].map(index=>ledgers[index%2].reserve(
      {role:'ask',operationId:'race',model,reservedUsd:0.25,dailyCapUsd,now:new Date(`${day}T01:00:00Z`),spaceId:'synthetic-space',lane,personShare:0.5}))))
      .map(result=>result.status==='fulfilled'?'reserved':(result.reason as {code?:string}).code!).sort();
    const full=(code:string,reserved:number)=>[...Array<string>(6-reserved).fill(code),...Array<string>(reserved).fill('reserved')];
    // The old row counts toward the day only: a quarter is spent, half is for the other lanes, the last quarter is for people.
    assert.deepEqual(await race('self','2026-12-28',1),full('MODEL_LANE_BUDGET_EXCEEDED',2));
    assert.deepEqual(await race('fix','2026-12-28',1),full('MODEL_LANE_BUDGET_EXCEEDED',0));
    assert.deepEqual(await race('person','2026-12-28',1),full('MODEL_DAILY_BUDGET_EXCEEDED',1));
    assert.equal(await ledgers[1].spentToday(new Date('2026-12-28T02:00:00Z')),1);
    assert.deepEqual(await race(null,'2026-12-29',0.25),full('MODEL_DAILY_BUDGET_EXCEEDED',1),'without a lane only the day counts');
    await assert.rejects(pool.query(`UPDATE ccl_knowledge_model_spend SET lane='other'`),{code:'23514'});

    const transport:ClaudeTransport={async countTokens(){return 1000;},async send(){return {requestId:'req_synthetic',message:{id:'msg',type:'message',role:'assistant',model,content:[{type:'text',text:'synthetic',citations:null}],
      stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:1000,output_tokens:10,cache_creation_input_tokens:0,cache_read_input_tokens:0}} as unknown as Message};}};
    const port=createClaudeModelPort({transport,ledger:ledgers[0],config:{model,effort:'medium',maxCallUsd:0.5,dailyCapUsd:2,maxOutputTokens:8000,personShare:0.5}});
    await port.call({role:'ask',operationId:'from-port',system:'s',prompt:'p',signal:new AbortController().signal,spaceId:'synthetic-space',lane:'fix'});
    const {state,space_id,lane}=await row('from-port');assert.deepEqual([state,space_id,lane],['settled','synthetic-space','fix']);
  }finally{
    for(const item of pools)await item.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();
  }
});
