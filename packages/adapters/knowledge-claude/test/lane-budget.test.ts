import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ClaudeDispatchError,UNBILLED_MODEL_ERRORS,assertPersonShare,createClaudeModelPort,createFileSpendLedger,createLocalCallLedger,createMemorySpendLedger,limitReached,worstCaseCost,
  type ClaudeTransport,type SpendEntry,type SpendLane,type SpendLedger} from '../src/index.ts';

const model='claude-sonnet-5-5',now=new Date('2026-12-28T01:00:00Z'),folders:string[]=[];
const folder=()=>{const made=mkdtempSync(join(tmpdir(),'lane-budget-'));folders.push(made);return made;};
after(()=>{for(const made of folders)rmSync(made,{recursive:true,force:true});});
const refused=(code:string,said:RegExp)=>(error:{code?:string;message?:string})=>{assert.equal(error.code,code);assert.match(error.message!,said);return true;};
const DAY=refused('MODEL_DAILY_BUDGET_EXCEEDED',/^Daily model budget/),laneFull=(lane:SpendLane)=>refused('MODEL_LANE_BUDGET_EXCEEDED',new RegExp(`^The ${lane} lane`));

test('one rule: the cap of the day holds for all, and only the other lanes stop earlier',()=>{
  const at=(used:number,usedByOthers:number,lane?:SpendLane|null,personShare?:number)=>limitReached({used,usedByOthers,amount:1,cap:10,lane,personShare});
  for(const lane of ['self','fix'] as const){
    assert.equal(at(8,4,lane,0.5),null);assert.equal(at(8,5,lane,0.5),'lane');assert.equal(at(10,5,lane,0.5),'day','the day is named first');
    assert.equal(at(9,9,lane),null,'no share, no lanes');assert.equal(at(0,0,lane,1),'lane');assert.equal(at(9,9,lane,0),null);
  }
  for(const lane of ['person',null,undefined] as const){assert.equal(at(9,9,lane,0.5),null);assert.equal(at(9.5,0,lane,0.5),'day');}
  const calls=(usedByOthers:number)=>limitReached({used:usedByOthers,usedByOthers,amount:1,cap:200,lane:'self',personShare:0.8});
  assert.deepEqual([calls(39),calls(40)],[null,'lane'],'a fifth of 200 calls is 40');
  for(const share of [undefined,0,0.5,1])assertPersonShare(share);
  for(const share of [-0.1,1.1,Number.NaN])assert.throws(()=>assertPersonShare(share),/between 0 and 1/);
});

const file=()=>join(folder(),'spend.jsonl');
for(const [name,make] of [['memory',()=>createMemorySpendLedger()],['file',()=>createFileSpendLedger(file())]] as [string,()=>SpendLedger][])
test(`the ${name} ledger: the other lanes stop at their part, what people ask goes on to the end of the day`,async()=>{
  const ledger=make(),spend=(lane:SpendLane|null,personShare:number|undefined=0.5)=>ledger.reserve({role:'ask',operationId:'op',model,reservedUsd:0.25,dailyCapUsd:1,now,spaceId:'synthetic-space',lane,personShare});
  const first=await spend('self'),second=await spend('fix');
  await assert.rejects(spend('self'),laneFull('self'));await assert.rejects(spend('fix'),laneFull('fix'));
  await ledger.release(first.id,'synthetic');const third=await spend('fix');await assert.rejects(spend('self'),laneFull('self'));
  await ledger.settle(second.id,{actualUsd:0,usage:{inputTokens:0,outputTokens:0,cacheCreationInputTokens:0,cacheReadInputTokens:0},modelReturned:model,requestId:null,stopReason:null});
  await spend('self');await ledger.markUnknown(third.id,'synthetic');await assert.rejects(spend('self'),laneFull('self'));
  await spend('person');await spend('person');
  for(const lane of ['person','self',null] as const)await assert.rejects(spend(lane),DAY);
  assert.equal(await ledger.spentToday(now),1);
});

test('without a share, and without a lane, a ledger knows only the day; old entries are in no lane',async()=>{
  const path=file(),old={id:'old',day:'2026-12-28',role:'ask',operationId:'op',model,state:'reserved',reservedUsd:0.5,actualUsd:null,usage:null,requestId:null,reason:null,createdAt:now.toISOString()} satisfies SpendEntry;
  writeFileSync(path,`${JSON.stringify(old)}\n`);
  const ledger=createFileSpendLedger(path),request={role:'ask',operationId:'op',model,reservedUsd:0.25,dailyCapUsd:1,now};
  await ledger.reserve({...request,lane:'self',personShare:0.75});
  await assert.rejects(ledger.reserve({...request,lane:'self',personShare:0.75}),laneFull('self'));
  await ledger.reserve({...request,personShare:0.75});
  assert.equal(readFileSync(path,'utf8').split('\n')[0],JSON.stringify(old));
  await assert.rejects(ledger.reserve(request),DAY);
  const plain=createMemorySpendLedger();
  for(let index=0;index<4;index++)await plain.reserve({...request,lane:'self'});
  await assert.rejects(plain.reserve({...request,lane:'self'}),DAY);
});

test('from the API port into the ledger: a lane that is full sends nothing',async()=>{
  let sent=0;
  const transport:ClaudeTransport={async countTokens(){return 1000;},async send(){sent++;throw new ClaudeDispatchError('Anthropic connection failed','unknown',null);}};
  // Every call ends unknown, so each one keeps its worst case. Four fit into the day, two of them outside the person lane.
  const ledger=createMemorySpendLedger(),config={model,effort:'high' as const,maxCallUsd:0.5,dailyCapUsd:4.5*worstCaseCost(model,1000,16000),maxOutputTokens:16000,personShare:0.5};
  const port=createClaudeModelPort({transport,ledger,config}),call=(lane?:SpendLane)=>port.call({role:'ask',operationId:'op',system:'s',prompt:'p',signal:new AbortController().signal,now,...lane&&{spaceId:'synthetic-space',lane}});
  const held={code:'PROVIDER_OUTCOME_UNKNOWN'};
  await assert.rejects(call('self'),held);await assert.rejects(call('fix'),held);
  await assert.rejects(call('self'),laneFull('self'));await assert.rejects(call('fix'),laneFull('fix'));
  await assert.rejects(call('person'),held);await assert.rejects(call(),held);await assert.rejects(call('person'),DAY);
  assert.equal(sent,4);assert.ok(UNBILLED_MODEL_ERRORS.has('MODEL_LANE_BUDGET_EXCEEDED'));
  assert.deepEqual(ledger.entries.map(entry=>[entry.spaceId,entry.lane]),[['synthetic-space','self'],['synthetic-space','fix'],['synthetic-space','person'],[null,null]]);
  assert.throws(()=>createClaudeModelPort({transport,ledger,config:{...config,personShare:-1}}),/between 0 and 1/);
});

const RACER=`const [module,file]=process.argv.slice(2),{createLocalCallLedger}=await import(module),ledger=createLocalCallLedger(file);
process.stdout.write('ready\\n');await new Promise(go=>process.stdin.once('data',go));
let won=0;
for(let index=0;index<20;index++)if(!ledger.start({round:null,role:'ask',operationId:'race',model:'claude-haiku-5-5',spaceId:null,lane:'self'},{callsPerRound:1000,callsPerDay:20,personShare:0.5},new Date('${now.toISOString()}')).over)won++;
process.stdout.write(won+'\\n');
`;
test('two processes on one call ledger never pass the part of a lane, down to the last call',{timeout:60_000},async()=>{
  const place=folder(),worker=join(place,'racer.mjs'),path=join(place,'calls.jsonl'),module=new URL('../src/local-command.ts',import.meta.url).href;
  writeFileSync(worker,RACER);
  const racers=[0,1].map(()=>{
    const child=spawn(process.execPath,['--import','tsx',worker,module,path],{stdio:['pipe','pipe','inherit']});
    let said='';child.stdout.setEncoding('utf8').on('data',text=>{said+=text;});
    const ready=new Promise<void>((resolve,reject)=>{child.stdout.once('data',()=>resolve());child.once('exit',()=>reject(new Error('A racer ended before the start')));});
    return {child,ready,won:once(child,'close').then(()=>Number(said.trim().split('\n').at(-1)))};
  });
  await Promise.all(racers.map(racer=>racer.ready));
  for(const {child} of racers)child.stdin.end('go');
  const [one,two]=await Promise.all(racers.map(racer=>racer.won));
  assert.equal(one+two,10);
  const ledger=createLocalCallLedger(path);
  assert.equal(ledger.calls().filter(call=>call.state!=='not_run').length,10);
  const person=()=>ledger.start({round:null,role:'ask',operationId:'op',model:'claude-haiku-5-5',lane:'person'},{callsPerRound:1000,callsPerDay:20,personShare:0.5},now);
  for(let index=0;index<10;index++)assert.equal(person().over,null);
  assert.deepEqual([person().over,person().laneFull],['20 calls a day',false]);
});
