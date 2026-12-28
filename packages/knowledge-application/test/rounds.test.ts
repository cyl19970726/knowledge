import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Cost} from '@commerce/knowledge-contracts';
import {DEFAULT_RULES,type Claim,type Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {ProviderOutputError} from '../src/provider-execution.ts';
import {RETRY_MINUTES,SPACES_AT_ONCE,createRoundReader,createRoundRunner,howToGiveBack,lanesOpen,limitReached,sumCost,type BeginCall,type ConclusionTask,type DigestTask,type JoinTask,type RoundPort} from '../src/rounds.ts';
import type {Joined} from '../src/joining.ts';
import type {Concluded} from '../src/concluding.ts';
import type {PlacedRow,PlacesToFill} from '../src/placing.ts';
import {CALLS_PER_PART,PART_CHARS} from '../src/source-digest.ts';
import type {CapabilityContext} from '../src/sources.ts';

/** Every text and name here is made up. */
const scope={projectId:'synthetic',spaceId:'synthetic'},purpose='exploration_reading',limits=DEFAULT_RULES.limits;
const cost=(over:Partial<Cost>={}):Cost=>({modelCalls:{state:'known',value:1},tokens:{state:'known',value:5},money:{state:'known',amount:0,currency:'USD',source:'synthetic'},...over});
const failed=(code:ConstructorParameters<typeof ProviderOutputError>[0])=>new ProviderOutputError(code,'synthetic',{cost:cost(),modelReturned:null,requestId:null});

test('part of the day stays for people, and of the rest the library\'s own wondering gets half',()=>{
  const day={...limits,modelCallsPerDay:200,personShare:0.5},open=(fix:number,person:number,self:number,amount?:number)=>lanesOpen({fix,person,self},day,amount).join(' ');
  assert.equal(open(0,0,0),'fix person self');
  assert.deepEqual([open(0,0,36),open(0,0,37)],['fix person self','fix person'],'fifty is its part, and a part of a source takes fourteen');
  assert.deepEqual([open(49,0,37),open(50,0,37)],['fix person','person'],'mending what is wrong still had room');
  assert.deepEqual([open(86,0,0),open(86,0,1),open(87,0,0)],['fix person self','person','person']);
  assert.deepEqual([open(0,186,0),open(0,187,0)],['fix person self',''],'people may use all of it, and then nobody gets more');
  assert.equal(open(0,199,0,1),'fix person self');
  assert.equal(limitReached({used:60,usedByOthers:60,amount:1,cap:200,lane:'self',personShare:0.5}),null,'a ledger that does not count that lane apart holds it to the shared part only');
  assert.equal(limitReached({used:60,usedByOthers:60,usedBySelf:60,amount:1,cap:200,lane:'fix',personShare:0.5}),null);
  assert.equal(limitReached({used:60,usedByOthers:60,usedBySelf:60,amount:1,cap:200,lane:'self'}),null,'without a share there are no lanes');
});
test('a sum is only known when every part of it is',()=>{
  assert.deepEqual(sumCost([]),{modelCalls:{state:'known',value:0},tokens:{state:'known',value:0},money:{state:'known',amount:0,currency:'USD',source:'sum_of_calls'}});
  const euro=(amount:number)=>cost({money:{state:'known',amount,currency:'EUR',source:'synthetic'}}),states=(value:Cost)=>[value.modelCalls,value.tokens,value.money].map(item=>item.state).join(' ');
  assert.deepEqual(sumCost([cost(),euro(2),euro(1)]),{modelCalls:{state:'known',value:3},tokens:{state:'known',value:15},money:{state:'known',amount:3,currency:'EUR',source:'sum_of_calls'}});
  assert.equal(states(sumCost([euro(2),cost({money:{state:'known',amount:1,currency:'USD',source:'synthetic'}})])),'known known unknown');
  assert.equal(states(sumCost([cost(),cost({tokens:{state:'unknown',reason:'synthetic'}})])),'known unknown known');
});
test('what a failure says about the source, if anything',()=>{
  for(const code of ['MODEL_LOGIN_REQUIRED','MODEL_RATE_LIMITED','MODEL_UNAVAILABLE','MODEL_CALL_LIMIT_REACHED','MODEL_LANE_BUDGET_EXCEEDED','MODEL_LEDGER_DAMAGED','MODEL_COMMAND_UNCHECKED'] as const)assert.equal(howToGiveBack(failed(code)),'later',code);
  assert.equal(howToGiveBack(new KnowledgeError('MODEL_DAILY_BUDGET_EXCEEDED','synthetic',429)),'later');
  for(const error of [failed('PROVIDER_OUTPUT_INVALID'),failed('MODEL_CALL_STOPPED'),new Error('synthetic'),new KnowledgeError('STORE_DOWN','synthetic',503)])assert.equal(howToGiveBack(error),'again',String(error));
  for(const [code,status] of [['SOURCE_UNREADABLE',404],['SOURCE_FORBIDDEN',403],['SOURCE_PURPOSE_FORBIDDEN',403],['PURPOSE_FORBIDDEN',403],['MODEL_DISCLOSURE_FORBIDDEN',403]] as const)assert.equal(howToGiveBack(new KnowledgeError(code,'synthetic',status)),'never',code);
  for(const [code,status] of [['PASSAGE_SEARCH_INPUT',422],['DIGEST_PART_TAKEN',409],['SYNTHETIC_AND_NEW',400]] as const)assert.equal(howToGiveBack(new KnowledgeError(code,'synthetic',status)),'again',`${code} says nothing about the source, so it is not given up at once`);
});

const NOTHING={rounds:[],unfinished:{count:0,items:[]}};
/** A port that hands out the given parts, and a digest that does what it is told. */
function runner(jobs:{texts?:string[];question?:string}[],digest:(input:{begin:BeginCall;part:string;first:boolean;operation:string})=>Promise<void>=async()=>undefined,over:{closed?:boolean;purposes?:string[];perRound?:number;unfinished?:(part:string)=>boolean;toFill?:PlacesToFill;models?:(begin:BeginCall)=>object;/** No source is waiting. */ toWrite?:boolean}={}){
  let closing=async():Promise<void>=>undefined;const log:string[]=[],reports:string[]=[],time={at:0},state={placed:[] as PlacedRow[],begun:[] as string[],ended:[] as unknown[],toConclude:[] as ConclusionTask[],said:[] as Concluded[],stopped:[] as boolean[],toJoin:[] as JoinTask[],joined:[] as (Joined&{stopped:boolean})[],lost:new AbortController(),look:():void=>undefined};
  const texts=(index:number)=>jobs[index]?.texts??['合成的一段'],left=jobs.map((_,index)=>({index,part:0,attempt:0}));
  const source=(index:number)=>({title:null,features:{publisher:null},passages:texts(index).map((text,at)=>({id:`p${at+1}`,text}))}) as unknown as Source;
  const port:RoundPort={
    async enqueue(_context,stored){left.push({index:Number(stored.sourceRef.objectId),part:0,attempt:0});return {id:stored.sourceRef.objectId,state:'queued'};},
    async open(){log.push('open');return !over.toWrite;},
    async openToConclude(){const due=state.toConclude.length+state.toJoin.length>0;log.push(`write ${due}`);return due;},
    async alone(_scope,run){log.push('alone');state.lost=new AbortController();await run(state.lost.signal,async()=>state.look());await closing();return true;},
    async next(){const next=left[0];if(!next){log.push('done');return null;}next.attempt++;
      return {round:1,job:`j${next.index}`,sourceRef:{...scope,domain:'source',objectId:String(next.index),versionId:'v',contentDigest:null},purpose,lane:'person',part:next.part,attempt:next.attempt,questions:[]} satisfies DigestTask;},
    async begin(_scope,_task,{step,model}){state.begun.push(`${step} ${model}`);return {end:async outcome=>{state.ended.push(outcome);}};},
    async rename(){},async rounds(){return NOTHING;},
    async finish(_context,task,{last,submissions,notes,unfinished}){log.push(`${unfinished?'unfinished':'finish'} ${task.job}/${task.part}${last?' last':''}${submissions.length?` claims:${submissions.length}`:''}${notes.length?` ${notes.map(note=>`${note.kind}:${note.text}`)}`:''}`);
      if(last&&!unfinished&&over.toFill)return over.toFill;if(last||unfinished)left.shift();else Object.assign(left[0]!,{part:task.part+1,attempt:0});return null;},
    async place(_context,task,{rows,notes}){log.push(`place ${task.job}/${task.part}#${task.attempt}${notes.length?` ${notes.map(note=>note.kind)}`:''}`);state.placed.push(...rows);left.shift();},
    async toJoin(){return left.length?null:state.toJoin.shift()??null;},
    async join(_context,task,joined,stopped=false){log.push(`join ${task.job}${joined.row?` ${joined.row.lines.length} lines`:''}${joined.notes.length?` ${joined.notes.map(note=>note.text)}`:''}`);state.joined.push({...joined,stopped});},
    async toConclude(){return left.length?null:state.toConclude.shift()??null;},
    async conclude(_context,task,said,stopped){state.stopped.push(stopped??false);log.push(`conclude ${task.job}${said.row?` ${said.row.text}`:''}${said.notes.length?` ${said.notes.map(note=>note.text)}`:''}`);state.said.push(said);},
    async giveBack(_scope,task,why,reason,options){log.push(`${why} ${task.job}/${task.part}#${task.attempt}${options?.endRound?' end':''}`);if(why==='never'||why==='again'&&task.attempt>1)left.shift();assert.ok(reason);},
  };
  const purposes=over.purposes??[purpose],round=createRoundRunner({port,mayShare:()=>!over.closed,scopes:[scope],now:()=>new Date(0),realNow:()=>time.at,report:message=>{reports.push(message);},
    rules:{...DEFAULT_RULES,limits:{...limits,modelCallsPerRound:over.perRound??40}},
    models:{writer:'small',reviewer:'large',forRound:(name,begin)=>{assert.equal(name,'synthetic/synthetic/1');return {begin,...over.models?.(begin)} as never;}},reviewer:{principalId:'reviewer',kind:'agent',model:'large'},
    writer:{principal:{id:'writer',clientInstallationId:'writer',projectId:'synthetic',spaceIds:['synthetic'],purposes,actor:{kind:'agent',model:'small'}},authorization:{actions:[],adapterIds:[],rightsPolicyIds:[]}},
    features:{readSource:async(_context,ref)=>source(Number(ref.objectId))},
    digest:async({models,part,first,operation})=>{await digest({begin:(models as unknown as {begin:BeginCall}).begin,part:part.map(item=>item.text).join('|'),first,operation});return {submissions:over.unfinished?[{id:'n1'} as never]:[],notes:[],unknowns:part.some(item=>item.text.includes('？'))?[{text:'合成的问题？',claim:null}]:[],unfinished:over.unfinished?.(part[0]!.text)??false};}});
  const hand=(index:number,where=scope)=>round.onStored({scope:where,purpose} as CapabilityContext,{sourceRef:{...scope,domain:'source',objectId:String(index),versionId:'v',contentDigest:null},questionId:null,leaseId:null});
  return {round,log,reports,time,state,hand,port,hold:(run:()=>Promise<void>)=>{closing=run;}};
}
test('what is handed in while somebody looks for work is not worked on twice for it, nor is a pause cut short',async()=>{
  for(const toWrite of [false,true])for(const code of ['LOCK_LOST','MODEL_RATE_LIMITED']){
    const made=runner([],async()=>{if(code==='LOCK_LOST')made.state.lost.abort();throw new KnowledgeError(code,'synthetic',503);},{toWrite}),{port,round,log,hand}=made;
    // The look at the ledger is slow, and tells of what came in meanwhile.
    let seen!:()=>void;const slow=new Promise<void>(resolve=>{seen=resolve;}),looks=toWrite?'openToConclude' as const:'open' as const;port[looks]=async()=>{await slow;return true;};
    const ticked=round.tick();await hand(0);await round.idle();seen();await ticked;await round.idle();assert.deepEqual(log.filter(line=>line==='alone'||line.startsWith('later')),['alone',`later j0/0#1${code==='LOCK_LOST'?'':' end'}`],`${code}, ${looks}`);
    // Nothing is lost by it: with nobody else at work since it looked, whoever looks goes on.
    made.time.at+=RETRY_MINUTES[0]*60_000;await round.tick();await round.idle();assert.equal(log.filter(line=>line==='alone').length,2);
  }
});
test('a source is worked through part by part, one after the other, and open points are kept',async()=>{
  const parts:string[]=[],long='长'.repeat(PART_CHARS),{round,log}=runner([{texts:[long,'短？']},{}],async({part,first,operation})=>{parts.push(`${part.slice(0,2)} ${first} ${operation}`);});
  await round.tick();await round.idle();
  assert.deepEqual(parts,['长长 true j0/0/1','短？ false j0/1/1','合成 true j1/0/1']);
  assert.deepEqual(log,['open','alone','finish j0/0','finish j0/1 last unknown:合成的问题？','finish j1/0 last','done']);
});
test('a part that is not done is handed back as such, and the next source gets its turn',async()=>{
  const {round,log,reports}=runner([{texts:['没做完？']},{}],undefined,{unfinished:part=>part.startsWith('没做完')});await round.tick();await round.idle();
  assert.deepEqual([log.slice(2),reports],[['unfinished j0/0 last claims:1 unknown:合成的问题？','finish j1/0 last claims:1','done'],[]],'it is no failure, and what it did bring is kept');
});
test('each call says what it is for, and is counted before it is made',async()=>{
  const {round,state,time}=runner([{}],async({begin})=>{
    for(const step of ['read','review'] as const){const {call,end}=await begin({step,model:'small'});
      assert.deepEqual({...call,signal:null},{operationId:`j0/0/1/${step==='read'?1:2}`,spaceId:'synthetic',lane:'person',deadline:new Date(time.at+180_000).toISOString(),signal:null,maxMoneyUsd:null});
      assert.equal(call.signal.aborted,false);await end({cost:cost(),modelReturned:'small'});}});
  time.at=5000;await round.tick();await round.idle();assert.deepEqual([state.begun,state.ended.length],[['read small','review small'],2]);
});
test('a bad answer gets another go, and a source that nobody may show to a model none',async()=>{
  const twice=runner([{},{}],async({operation})=>{if(operation==='j0/0/1')throw failed('PROVIDER_OUTPUT_INVALID');});await twice.round.tick();await twice.round.idle();
  assert.deepEqual(twice.log.slice(2),['again j0/0#1','finish j0/0 last','finish j1/0 last','done']);assert.match(twice.reports[0]!,/^Digesting j0, part 0, came to nothing \(again\): PROVIDER_OUTPUT_INVALID/);
  for(const [over,reason] of [[{closed:true},/MODEL_DISCLOSURE_FORBIDDEN/],[{purposes:['other']},/PURPOSE_FORBIDDEN/]] as const){
    const shut=runner([{}],async()=>assert.fail('nothing goes to a model'),{...over,...'purposes' in over?{purposes:[...over.purposes]}:{}} as never);await shut.round.tick();await shut.round.idle();
    assert.deepEqual(shut.log.slice(2),['never j0/0#1','done']);assert.match(shut.reports[0]!,reason);}
});
test('when the models cannot be asked the round ends, and they are left alone for longer each time',async()=>{
  let down=true;const {round,log,time,hand,reports}=runner([{}],async()=>{if(down)throw failed('MODEL_LOGIN_REQUIRED');}),opened=()=>log.filter(line=>line==='open').length;
  await round.tick();await round.idle();assert.deepEqual(log,['open','alone','later j0/0#1 end']);assert.equal(reports.length,1);
  for(const [index,minutes] of RETRY_MINUTES.entries()){
    time.at+=minutes*60_000-1;await round.tick();await round.idle();assert.equal(opened(),index+1,`${minutes} minutes`);
    time.at+=1;await round.tick();await round.idle();assert.equal(opened(),index+2);}
  time.at+=RETRY_MINUTES.at(-1)!*60_000;await round.tick();await round.idle();assert.equal(opened(),7,'never longer than the last');
  down=false;await hand(0);await round.idle();assert.equal(log.at(-1),'done','something handed in does not wait');
  await round.tick();await round.idle();assert.equal(opened(),8,'and once it went well there is no pause left');
});
test('what is handed in during a pause is tried at once, and when that fails too the pause stays what it was',async()=>{
  let down=true;const {round,log,time,hand}=runner([{}],async()=>{if(down)throw failed('MODEL_RATE_LIMITED');}),opened=()=>log.filter(line=>line==='open').length,[first,second]=RETRY_MINUTES,minutes=(count:number)=>{time.at+=count*60_000;};
  const looks=async()=>{const before=opened();await round.tick();await round.idle();return opened()>before;};
  assert.equal(await looks(),true);for(let source=0;source<4;source++){minutes(1);await hand(source);await round.idle();}
  assert.equal(log.filter(line=>line.startsWith('later')).length,5,'each of them was tried');
  minutes(first-5);assert.equal(await looks(),false);minutes(1);assert.equal(await looks(),true,'a quarter of an hour after the first failure');
  minutes(second-1);assert.equal(await looks(),false,'only that was the second in a row');minutes(1);down=false;assert.equal(await looks(),true);assert.equal(log.at(-1),'done');
});
test('a part that cannot be handed back because the ledger is out of reach is handed back later, and is not held against the source',async()=>{
  const {round,log,port,state,reports}=runner([{},{}],async({operation})=>{if(operation==='j0/0/1')throw new Error('Connection terminated unexpectedly');}),{giveBack}=port;
  // The work hears of it first. Whoever looks finds that nobody else is kept out any more.
  let gone=true,looked=0;state.look=()=>{looked++;if(gone)state.lost.abort();};port.giveBack=async(...given)=>{if(gone)throw new Error('synthetic: out of reach');await giveBack(...given);};
  await round.tick();await round.idle();assert.deepEqual([log,looked,reports.length],[['open','alone'],1,1]);assert.match(reports[0]!,/broke off.*out of reach/);
  await round.tick();await round.idle();assert.deepEqual([log.slice(2),reports.length],[['open'],2],'nobody goes on before that is said, or it would be taken for a part that killed its process');
  gone=false;await round.tick();await round.idle();assert.deepEqual(log.slice(3),['open','later j0/0#1','alone','finish j0/0 last','finish j1/0 last','done']);
  await round.tick();await round.idle();assert.deepEqual(log.slice(9),['open','alone','done'],'it is said once');
  // Where the connection still holds, it was the part.
  const own=runner([{}],async({operation})=>{if(operation==='j0/0/1')throw new Error('synthetic');});await own.round.tick();await own.round.idle();assert.deepEqual(own.log.slice(2),['again j0/0#1','finish j0/0 last','done']);
});
test('what a round has to say comes once no source is left, and nothing that goes wrong with it holds anything up',async()=>{
  const claim={id:'c1',version:'v1',text:'合成的码头晚了',kind:'fact',scope:null,state:'standing',confidence:'low',times:{published:null},supports:[{sourceRef:{objectId:'1',versionId:'v'},passage:'p1'}],opposes:[],because:[]} as unknown as Claim;
  const due=(id:string,lane:'person'|'self'='person'):ConclusionTask=>({question:{id,text:'合成的题？',about:[],from:'person'} as never,withColumns:false,claims:[{claim,place:null}],before:null,shown:[{id:'c1',version:'v1',state:'standing'}],round:1,job:`conclusion:${id}`,part:0,attempt:7,lane,turn:`turn-${id}`});
  const written={answer:'有些晚了。',because:[1],columns:[],nearest:[]},operations:string[]=[],lanes:string[]=[];
  const saying=(answer:(step:string)=>void|Promise<void>=()=>undefined)=>({models:(begin:BeginCall)=>Object.fromEntries((['conclude','checkConclusion'] as const).map(step=>[step,async()=>{const {call,end}=await begin({step,model:step==='conclude'?'large':'small'});operations.push(call.operationId);lanes.push(call.lane);
    await answer(step);await end({cost:cost(),modelReturned:'m'});return {value:step==='conclude'?written:{parts:[{part:1,ok:true,wrong:null}]},misfits:[],model:`${step}-back`};}]))});
  const work=async(over:Parameters<typeof runner>[2],tasks:ConclusionTask[]=[due('q1'),due('q2','self')])=>{const made=runner([{}],undefined,over);made.state.toConclude.push(...tasks);await made.round.tick();await made.round.idle();return made;};
  const good=await work(saying());assert.deepEqual(good.log.slice(2),['finish j0/0 last','conclude conclusion:q1 有些晚了。','conclude conclusion:q2 有些晚了。','done']);
  assert.deepEqual([operations,lanes,good.state.begun],[['conclusion:q1/0/7/1','conclusion:q1/0/7/2','conclusion:q2/0/7/1','conclusion:q2/0/7/2'],['person','person','self','self'],['conclude large','checkConclusion small','conclude large','checkConclusion small']]);
  assert.deepEqual([good.state.said[0]!.row!.by,good.state.said[0]!.row!.reviewedBy],[{principalId:'writer',kind:'agent',model:'conclude-back'},{principalId:'reviewer',kind:'agent',model:'checkConclusion-back'}]);
  // An answer of no use leaves the next question its turn. Models that cannot be asked are not asked for that one either. The round ends well both times, and the note says that nobody weighed these claims to the end.
  for(const [code,both] of [['PROVIDER_OUTPUT_INVALID',true],['MODEL_RATE_LIMITED',false]] as const){const {log,state,reports}=await work(saying(()=>{throw failed(code);})),line=(id:string)=>`conclude conclusion:${id} 没写成，下一圈再写：${code}: synthetic`;
    assert.deepEqual([log.slice(2),reports.length],[['finish j0/0 last',line('q1'),...both?[line('q2')]:[],'done'],both?2:1],code);assert.ok(state.said.every(({row,notes})=>row===null&&(notes[0]!.detail as {shown:unknown}).shown===null));assert.ok(state.said.every(({unasked})=>!!unasked===!both),'and it is said whether that was a try');assert.match(reports[0]!,/^Saying what q1 comes down to came to nothing: /);}
  // Whoever stops the service gets that written down. Whoever lost the lock writes nothing: somebody else may be at it.
  let stop!:()=>Promise<void>;const stopped=runner([{}],undefined,saying(()=>{void stop();}));stop=()=>stopped.round.stop();stopped.state.toConclude.push(due('q1'),due('q2'));await stopped.round.tick();await stopped.round.idle();assert.deepEqual(stopped.log.slice(3),['conclude conclusion:q1 没写成，下一圈再写：SERVICE_STOPPED: The service was stopped','done']);
  assert.deepEqual([stopped.state.stopped,good.state.stopped],[[true],[false,false]]);
  const gone=runner([{}],undefined,saying(()=>{gone.state.lost.abort();}));gone.state.toConclude.push(due('q1'),due('q2'));await gone.round.tick();await gone.round.idle();assert.deepEqual([gone.log.slice(3),gone.reports],[[],[]]);
});
test('a sentence alone opens a round where no source waits, and models that could not be asked for it are left alone as for a source',async()=>{
  const claim={id:'c1',version:'v1',text:'合成的码头晚了',kind:'fact',scope:null,state:'standing',confidence:'low',times:{published:null},supports:[{sourceRef:{objectId:'1',versionId:'v'},passage:'p1'}],opposes:[],because:[]} as unknown as Claim;
  const due=():ConclusionTask=>({question:{id:'q1',text:'合成的题？',about:[],from:'person'} as never,withColumns:false,claims:[{claim,place:null}],before:null,shown:[{id:'c1',version:'v1',state:'standing'}],round:1,job:'conclusion:q1',part:0,attempt:1,lane:'person',turn:'t1'});
  let down=true;const made=runner([],undefined,{toWrite:true,models:begin=>({conclude:async()=>{const {end}=await begin({step:'conclude',model:'large'});if(down)throw failed('MODEL_RATE_LIMITED');await end({cost:cost(),modelReturned:'m'});return {value:{answer:'有些晚了。',because:[1],columns:[],nearest:[]},misfits:[],model:'m'};},checkConclusion:async()=>({value:{parts:[{part:1,ok:true,wrong:null}]},misfits:[],model:'m'})})}),{round,log,time,state,hand}=made;
  const tick=async(minutes:number)=>{time.at+=minutes*60_000;state.toConclude.splice(0,9,due());const from=log.length;await round.tick();await round.idle();return log.slice(from);},[first,second]=RETRY_MINUTES,lost='conclude conclusion:q1 没写成，下一圈再写：MODEL_RATE_LIMITED: synthetic';
  assert.deepEqual(await tick(0),['open','write true','alone',lost,'done']);assert.deepEqual([await tick(5),await tick(first-6),await tick(1)],[[],[],['open','write true','alone',lost,'done']]);
  // Something is handed in meanwhile: that went well, so the sentence is asked for as well, and when that fails they rest again.
  state.toConclude.splice(0,9,due());await hand(0);await round.idle();assert.deepEqual(log.slice(-4),['alone','finish j0/0 last',lost,'done']);assert.deepEqual([await tick(first-1),(await tick(1)).length],[[],5],'a first time again');
  assert.deepEqual([await tick(second-1),down=false,await tick(1)],[[],false,['open','write true','alone','conclude conclusion:q1 有些晚了。','done']]);down=true;assert.equal((await tick(0)).length,5,'and once it went well there is no pause left');assert.deepEqual([await tick(first-1),(await tick(1)).length],[[],5],'nor any count of them');down=false;await tick(second);
  state.toConclude.length=0;const from=log.length;await round.tick();await round.idle();assert.deepEqual(log.slice(from),['open','write false']);
});
test('a topic is put together before anybody says what it comes down to, and what goes wrong with that holds the sentences up only where no model can be asked',async()=>{
  const q1=randomUUID();
  const claims=Array.from({length:6},(_,index)=>({claim:{id:randomUUID(),version:randomUUID(),text:`第 ${index} 处码头晚了`,kind:'fact',scope:null,state:'standing',confidence:'low',times:{published:null},supports:[{sourceRef:{objectId:String(index),versionId:'v'},passage:'p1'}],opposes:[],because:[]} as unknown as Claim,place:null}));
  const shared={claims,round:1,part:0,attempt:3,lane:'person' as const,shown:[],before:null,beyond:new Map()},question=(id:string)=>({id,text:'合成的题？',about:[],from:'person'}) as never,join=():JoinTask=>({...shared,question:question(q1),earlier:[],job:`conclusion:joining:${q1}`,turn:'j1'}),say=():ConclusionTask=>({...shared,claims:claims.slice(0,1),question:question(q1),withColumns:false,job:`conclusion:${q1}`,turn:'t1'});
  const operations:string[]=[],answers={join:{things:[{name:'缺人',note:null,from:[]},{name:'码头晚了',note:null,from:[]}],lines:[{from:'缺人',to:'码头晚了',direction:'pushes',because:[1,2],said:false}],sentences:[]},checkJoin:{parts:[{part:1,ok:true,wrong:null}]},conclude:{answer:'有些晚了。',because:[1],columns:[],nearest:[]},checkConclusion:{parts:[{part:1,ok:true,wrong:null}]}};
  const work=async(answer:(step:string)=>void=()=>undefined)=>{const made=runner([{}],undefined,{models:begin=>Object.fromEntries(Object.entries(answers).map(([step,value])=>[step,async()=>{const {call,end}=await begin({step:step as keyof typeof answers,model:'m'});operations.push(call.operationId);answer(step);await end({cost:cost(),modelReturned:'m'});return {value,misfits:[],model:`${step}-back`};}]))});
    made.state.toJoin.push(join());made.state.toConclude.push(say());return made;},run=async(...given:Parameters<typeof work>)=>{const made=await work(...given);await made.round.tick();await made.round.idle();return made;};
  const good=await run();assert.deepEqual([good.log.slice(3),operations],[[`join conclusion:joining:${q1} 1 lines`,`conclude conclusion:${q1} 有些晚了。`,'done'],[`conclusion:joining:${q1}/0/3/1`,`conclusion:joining:${q1}/0/3/2`,`conclusion:${q1}/0/3/1`,`conclusion:${q1}/0/3/2`]]);
  const lost=(code:string)=>`join conclusion:joining:${q1} 没串成，下一圈再串：${code}`;
  for(const [code,both] of [['PROVIDER_OUTPUT_INVALID',true],['MODEL_RATE_LIMITED',false]] as const){const {log,state:{joined:[one]},reports}=await run(step=>{if(step==='join')throw failed(code);});
    assert.deepEqual([log.slice(3),one!.failed,one!.unasked,one!.row,reports.length],[[lost(`${code}: synthetic`),...both?[`conclude conclusion:${q1} 有些晚了。`]:[],'done'],true,!both,null,1],code);assert.match(reports[0]!,/^Putting together what stands under \S+ came to nothing: /);}
  let stop!:()=>Promise<void>;const stopped=await work(()=>{void stop();});stop=()=>stopped.round.stop();await stopped.round.tick();await stopped.round.idle();assert.deepEqual([stopped.log.slice(3),stopped.state.joined.map(({stopped,unasked})=>[stopped,unasked])],[[lost('SERVICE_STOPPED: The service was stopped'),'done'],[[true,true]]]);
  const gone=await work(()=>{gone.state.lost.abort();});await gone.round.tick();await gone.round.idle();assert.deepEqual([gone.log.slice(3),gone.reports],[[],[]]);
});
test('a round whose service stops before anybody was asked what it comes down to stays open for that',async()=>{
  const {round,log}=runner([{}],async()=>{void round.stop();});await round.tick();await round.idle();assert.deepEqual(log,['open','alone','finish j0/0 last']);
});
test('three spaces at most are worked in at once, and after each part the next one has its turn',async()=>{
  const names=['a','b','c','d','e'],spaces=names.map(spaceId=>({...scope,spaceId})),left=new Map(names.map(name=>[name,3])),done:string[]=[],turn=()=>new Promise(resolve=>setTimeout(resolve,2));let inside=0,most=0,begun=0;
  const port={open:async()=>true,async alone(_scope:unknown,run:(lost:AbortSignal,look:()=>Promise<void>)=>Promise<void>){most=Math.max(most,++inside);begun++;try{await run(new AbortController().signal,async()=>undefined);}finally{inside--;}return true;},
    next:async({scope:{spaceId}}:{scope:{spaceId:string}})=>left.get(spaceId)?{round:1,job:spaceId,sourceRef:{...scope,spaceId,domain:'source',objectId:'0',versionId:'v',contentDigest:null},purpose,lane:'self',part:0,attempt:1,questions:[]}:null,
    async finish({scope:{spaceId}}:{scope:{spaceId:string}}){left.set(spaceId,left.get(spaceId)!-1);done.push(spaceId);return null;},async giveBack(){},async toJoin(){return null;},async toConclude(){return null;}} as unknown as RoundPort;
  const make=()=>createRoundRunner({port,mayShare:()=>true,scopes:spaces,now:()=>new Date(0),models:{writer:'small',reviewer:'large',forRound:()=>({}) as never},reviewer:{principalId:'reviewer',kind:'agent',model:'large'},
    writer:{principal:{id:'writer',clientInstallationId:'writer',projectId:'synthetic',spaceIds:names,purposes:[purpose],actor:{kind:'agent',model:'small'}},authorization:{actions:[],adapterIds:[],rightsPolicyIds:[]}},
    features:{readSource:async()=>({passages:[{id:'p1',text:'合成'}]}) as unknown as Source},digest:async()=>{await turn();return {submissions:[],notes:[],unknowns:[],unfinished:false};}});
  const round=make();await round.tick();await round.idle();
  assert.deepEqual([SPACES_AT_ONCE,most],[3,3]);assert.deepEqual([[...left.values()],inside],[[0,0,0,0,0],0]);assert.deepEqual([...done.slice(0,5)].sort(),names,'the last two do not wait until the first three have nothing left');
  // A space that fails gives its place back, and whoever still waits when the service stops does not begin.
  for(const name of names)left.set(name,1);const finish=port.finish;let broken=3;port.finish=async(...given)=>{if(broken-->0)throw new Error('synthetic');return finish(...given);};port.giveBack=async()=>{throw new Error('synthetic');};
  const next=make();await next.tick();await next.idle();assert.deepEqual([[...left.values()].filter(count=>count===0).length,inside],[2,0]);
  for(const name of names)left.set(name,1);port.finish=finish;begun=0;const last=make();await last.tick();await last.stop();assert.deepEqual([begun,inside],[SPACES_AT_ONCE,0]);
});
test('whatever arrives during the work is looked at before it ends, and never by two at once',async()=>{
  let inside=0,most=0;
  let late=true;const last=runner([]);last.hold(async()=>{if(late){late=false;await last.hand(0);}});await last.hand(0);await last.round.idle();
  assert.equal(last.log.filter(line=>line.startsWith('finish')).length,2,'also when the last look has already been taken');
  const once=runner([{}],async()=>{most=Math.max(most,++inside);await new Promise(resolve=>setTimeout(resolve,5));inside--;});
  await Promise.all([once.hand(0),once.hand(0)]);await once.round.tick();await once.round.idle();
  assert.equal(most,1);assert.equal(once.log.filter(line=>line.startsWith('finish')).length,3);assert.equal(once.log.at(-1),'done');
});
test('told to stop, it gives the part back without holding it against the source, and starts nothing new',async()=>{
  let reached!:()=>void,waited=Infinity;const there=new Promise<void>(resolve=>{reached=resolve;});
  const {round,log,hand,state}=runner([{},{}],async({begin})=>{const {call}=await begin({step:'read',model:'small'});const began=Date.now();reached();await new Promise<void>(resolve=>call.signal.addEventListener('abort',()=>resolve(),{once:true}));
    waited=Date.now()-began;await begin({step:'propose',model:'small'});});
  await round.tick();await there;await round.stop();
  assert.deepEqual(state.begun,['read small'],'and no further call is begun');
  assert.ok(waited<900,'it does not wait for the call to run out of time');
  assert.deepEqual(log,['open','alone','later j0/0#1'],'the round stays open');
  await round.tick();await hand(1);await round.idle();assert.equal(log.length,3);
});
test('where the writer is not at home a source is only kept, and nothing waits for ever',async()=>{
  const {round,log,hand}=runner([]);
  assert.deepEqual([await hand(0,{...scope,spaceId:'elsewhere'}),await hand(0,{...scope,projectId:'elsewhere'})],[null,null]);await round.idle();assert.deepEqual(log,[]);
  assert.deepEqual(await hand(0),{id:'0',state:'queued'});await round.idle();assert.deepEqual(log,['alone','finish j0/0 last','done']);
});
test('once it is no longer alone it stops at once and writes nothing down, and goes on the next time',async()=>{
  const {round,log,state,reports}=runner([{texts:['一']},{}],async({begin,operation})=>{if(operation!=='j0/0/1')return;
    const {call}=await begin({step:'read',model:'small'}),ended=new Promise<void>(resolve=>call.signal.addEventListener('abort',()=>resolve(),{once:true}));state.lost.abort();await ended;await begin({step:'propose',model:'small'});});
  await round.tick();await round.idle();assert.deepEqual([log,state.begun],[['open','alone','later j0/0#1'],['read small']],'the call is cut short and no other one begins');
  await round.tick();await round.idle();assert.deepEqual([log.slice(3),reports],[['open','alone','finish j0/0 last','finish j1/0 last','done'],[]],'it was nobody\'s fault, so there is no pause');
  const late=runner([{},{}],async({operation})=>{if(operation==='j0/0/1')late.state.lost.abort();});await late.round.tick();await late.round.idle();
  assert.deepEqual(late.log,['open','alone','later j0/0#1'],'what is ready is not written either: somebody else may be at it');
  const between=runner([{},{}]);const {finish}=between.port;between.port.finish=async(...given)=>{const toFill=await finish(...given);between.state.lost.abort();return toFill;};await between.round.tick();await between.round.idle();
  assert.deepEqual(between.log,['open','alone','finish j0/0 last'],'nor is the next part taken');
});
test('once a source is in, its arrows are placed by one model and checked by another, and counted with the rest of it',async()=>{
  const ref={...scope,domain:'source' as const,objectId:'0',versionId:'v',contentDigest:null},claim={id:'c',version:'v1',text:'缺焊工，拦着青石港的新码头',scope:null,times:{published:null},supports:[{sourceRef:ref,passage:'p1'}],drives:{from:{name:'缺焊工',pageRef:null},to:{name:'青石港的新码头',pageRef:null}}} as never;
  const toFill:PlacesToFill={topic:{id:'q',text:'什么在拖慢新码头？',about:[]} as never,arrows:[{claim,tried:null,doubted:false,readers:['writer']}],known:[],again:false};let down:string|null=null;
  const models=(begin:BeginCall)=>{const asked=async(step:'place'|'checkPlaces',model:string,value:unknown)=>{const {call,end}=await begin({step,model});if(down)throw failed(down as never);await end({cost:cost(),modelReturned:model});calls.push(call.operationId);return {value,misfits:[],model};};
    return {place:()=>asked('place','small',[{n:1,lands:true,where:'青石港',spot:false,called:null,what:'停工',cause:'缺焊工',sure:true}]),checkPlaces:()=>asked('checkPlaces','large',[{n:1,ok:true,called:true,wrong:null}])};},calls:string[]=[];
  const source=async({begin}:{begin:BeginCall})=>{const {end}=await begin({step:'read',model:'small'});await end({cost:cost(),modelReturned:'small'});};
  const {round,log,state}=runner([{}],source as never,{toFill,models});await round.tick();await round.idle();
  assert.deepEqual([log.slice(2),state.begun,calls],[['finish j0/0 last','place j0/0#1','done'],['read small','place small','checkPlaces large'],['j0/0/1/2','j0/0/1/3']]);
  assert.deepEqual(state.placed,[{claim:{id:'c',version:'v1'},questionId:'q',lands:true,where:'青石港',spot:false,called:null,what:'停工',cause:'缺焊工',sure:true,by:{principalId:'writer',kind:'agent',model:'small'},reviewedBy:{principalId:'reviewer',kind:'agent',model:'large'},wrong:null}]);
  // The claims are in before a model is asked, and the placing is handed back on its own.
  for(const [code,why] of [['MODEL_LOGIN_REQUIRED','later j0/0#1 end'],['PROVIDER_OUTPUT_INVALID','again j0/0#1']] as const){down=code;
    const away=runner([{}],source as never,{toFill,models});const {giveBack}=away.port;away.port.giveBack=async(...given)=>{await giveBack(...given);down=null;};await away.round.tick();await away.round.idle();
    assert.deepEqual(away.log.slice(2,4),['finish j0/0 last',why]);assert.match(away.reports[0]!,/^Placing the arrows of j0 came to nothing/);
    if(why.startsWith('again'))assert.deepEqual(away.log.slice(4),['finish j0/0 last','place j0/0#2','done']);}
  // The last time an answer is of no use, that is written down and the source is through. A command that failed and a model that cannot be reached gave none.
  for(const [code,log] of [...['PROVIDER_OUTPUT_INVALID','PROVIDER_OUTPUT_TRUNCATED','MODEL_ADDED_ADDRESS'].map(code=>[code,['place j0/0#1 not_placed','done']] as const),...['MODEL_COMMAND_FAILED','MODEL_CALL_STOPPED'].map(code=>[code,['again j0/0#1','finish j0/0 last','again j0/0#2','done']] as const),['MODEL_RATE_LIMITED',['later j0/0#1 end']] as const]){down=code;
    const last=runner([{}],source as never,{toFill:{...toFill,again:true},models});await last.round.tick();await last.round.idle();assert.deepEqual(last.log.slice(3),log);}
  // An arrow that was noted before and gets no answer when it is asked about alone is written down as well.
  const alone={...toFill,arrows:[{...toFill.arrows[0]!,doubted:true}],unanswered:'back' as const};
  for(const [code,log] of [...['MODEL_COMMAND_FAILED','MODEL_CALL_STOPPED','PROVIDER_OUTPUT_INVALID'].map(code=>[code,['place j0/0#1 not_placed','done']] as const),['MODEL_RATE_LIMITED',['later j0/0#1 end']] as const]){down=code;
    const last=runner([{}],source as never,{toFill:alone,models});await last.round.tick();await last.round.idle();assert.deepEqual(last.log.slice(3),log);}
  // A service that is told to stop has no bad answer to write down.
  for(const left of [{...toFill,again:true},alone]){down=null;const cut:ReturnType<typeof runner>=runner([{}],source as never,{toFill:left,models:begin=>({place:async()=>{await begin({step:'place',model:'small'});void cut.round.stop();throw failed('MODEL_CALL_STOPPED');}})});
  await cut.round.tick();await cut.round.idle();assert.deepEqual(cut.log.slice(3),['later j0/0#1']);}
});
test('a round that cannot hold one part is refused at the start',()=>{
  assert.throws(()=>runner([],undefined,{perRound:CALLS_PER_PART-1}),/at least 14 model calls/);runner([],undefined,{perRound:CALLS_PER_PART});
});
test('only whoever may read the rounds gets them, with the limits beside them',async()=>{
  const read=createRoundReader({port:{rounds:async()=>NOTHING}}),context=(actions:string[])=>({scope,purpose,principal:{id:'a',projectId:'synthetic',spaceIds:['synthetic'],purposes:[purpose]},authorization:{actions,adapterIds:[],rightsPolicyIds:[]}}) as unknown as CapabilityContext;
  assert.deepEqual(await read(context(['rounds:read']),{questionId:'q',limit:1}),{...NOTHING,limits});
  await assert.rejects(read(context(['claims:read']),{questionId:'q',limit:1}),(error:KnowledgeError)=>error.status===403);
});
