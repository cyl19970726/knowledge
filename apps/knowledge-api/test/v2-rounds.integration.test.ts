import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import pg from 'pg';
import {SourceUpsertSchema,type Cost,type KnowledgeRef} from '@commerce/knowledge-contracts';
import {DEFAULT_RULES,EnvelopeV2Schema,V2_PORTS,type Claim,type Round,type Rules} from '@commerce/knowledge-contracts/v2';
import {ProviderOutputError,claimFingerprint,type Answer,type CapabilityContext,type ClaimModels,type LibraryModels,type NamedSubmission,type ProposedClaim,type WrittenClaim} from '@commerce/knowledge-application';
import {createPgClaimLookup,createPgLibrarySources,createPgQuestions,createPgRounds} from '@commerce/knowledge-service-adapter';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal,type KnowledgeApi} from '../src/index.ts';

/** Engineering only: every text and name is synthetic, the models are scripts, every schema is disposable. */
const url=readTestDatabase(),dbTest=url?test:test.skip,purpose='exploration_reading',T0=Date.parse('2026-11-20T00:00:00.000Z'),DAY=86_400_000;
const COST:Cost={modelCalls:{state:'known',value:1},tokens:{state:'known',value:7},money:{state:'known',amount:0,currency:'USD',source:'synthetic'}};
type Ports=typeof V2_PORTS;
const DONE={last:true,submissions:[],notes:[],unfinished:false};

/**
 * The writer takes every passage that begins with a mark: `事实：甲` is a fact, `不对：甲｜乙` says 乙 against the known claim 甲, `同样：甲` says 甲 once more.
 * `甲说，` names the speaker, and `甲原名乙` a new name. The reviewer passes everything. `before` runs ahead of each step. Of a proposal that answers to
 * `torn` one claim could not be used.
 */
const SMALL='claude-haiku-5-5',LARGE='claude-sonnet-5-6';
function scripted(before:(step:keyof ClaimModels,text:string)=>Promise<void>|void=()=>undefined,torn:(text:string)=>boolean=()=>false){
  const seen:{step:string;model:string;round:string;lane:string;operation:string}[]=[];
  const models=(names:{writer:string;reviewer:string}):LibraryModels=>({...names,forRound(round,begin):ClaimModels{
    const step=<I,O>(name:keyof ClaimModels,textOf:(input:I)=>string,answer:(input:I)=>O)=>async(input:I):Promise<Answer<O>>=>{
      const model={read:SMALL,compare:SMALL,propose:names.writer,mend:names.writer,review:names.reviewer,recheck:LARGE}[name],{call,end}=await begin({step:name,model});seen.push({step:name,model,round,lane:call.lane,operation:call.operationId});
      try{const text=textOf(input);await before(name,text);const value=answer(input);await end({cost:COST,modelReturned:model});
        return {value,model,misfits:name==='propose'&&torn(text)?[{item:'claim',id:'n9',cell:'kind',value:'"synthetic"'}]:[]};}catch(error){await end({failed:error});throw error;}};
    return {
      read:step('read',input=>input.passages.map(item=>item.text).join('\n'),input=>({kind:'report' as const,side:null,mentions:[],passages:input.passages.map(({id,text})=>({id,heardFrom:/(\S+?)说，/.exec(text)?.[1]?.replace(/^.*：/,'')??input.source.publisher})),
        renamed:input.passages.flatMap(({id,text})=>{const found=/(合成\S+?)原名(合成[^。]+)/.exec(text);return found?[{name:found[1]!,was:found[2]!,passage:id}]:[];})})),
      propose:step('propose',({desk,main})=>desk.passages().filter(({at})=>at.startsWith(`${main} `)).map(({text})=>text).join('\n'),({desk,main})=>({unknowns:[],commandPassages:[],claims:desk.passages().filter(({at})=>at.startsWith(`${main} `)).flatMap(({at,text},index):ProposedClaim[]=>{
        const [,mark,said,other]=/^(事实|不对|同样)：([^｜。]+)(?:｜([^。]+))?/.exec(text)??[];if(!mark)return [];
        const known=desk.claims().find(item=>item.claim.text===said)?.label;assert.ok(mark==='事实'||known,`the desk lacks ${said}`);
        return [{id:`n${index+1}` as ProposedClaim['id'],text:other??said!,kind:'fact',scope:null,happened:null,due:null,supports:[at] as ProposedClaim['supports'],opposes:[],because:[],
          old:mark==='事实'?null:{claim:known as `C${number}`,how:mark==='不对'?'against':'same'},drives:null,number:null,forecast:null,view:null}];})})),
      mend:step('mend',()=>'',()=>({claims:[],unknowns:[],commandPassages:[]})),compare:step('compare',()=>'',()=>({howCountedA:null,howCountedB:null,same:'unknown' as const,differsIn:[]})),
      review:step('review',()=>'',({claims})=>claims.map(claim=>({claimId:claim.id as `n${number}`,verdict:'pass' as const,arrow:'not_an_arrow' as const,arrowQuote:null,mustFix:[],minor:[],missedOpposes:[],lookedAt:[]}))),
      recheck:step('recheck',()=>'',()=>assert.fail('there is no arrow here')),
    };}});
  return {models,seen};
}
const inSchema=async(run:(pool:pg.Pool)=>Promise<void>)=>{
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_rounds_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`});
  try{await run(pool);}finally{await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
};
const upsert=(text:string,publisher:string,head:string|null=null)=>SourceUpsertSchema.parse({externalIdentity:{adapterId:'manual',externalObjectId:createHash('sha256').update(text+publisher).digest('hex'),externalVersion:'1'},expectedSourceHead:head,
  sourceSchemaVersion:'document-text@1',contentDigest:createHash('sha256').update(text).digest('hex'),custody:{mode:'managed_copy',text},sourceKind:'document',author:null,publisher,acquirer:'v2-rounds-test',
  publishedAt:'2026-04-30T23:30:00-05:00',obtainedAt:'2026-11-20T00:00:00.000Z',assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only'});
interface Library {pool:pg.Pool;writerGrant:KnowledgeWriterGrant;clock:{at:number};real:{at:number};api:KnowledgeApi;context:(who:string)=>CapabilityContext;
  send:<N extends keyof Ports>(who:string,name:N,body:object,key?:string)=>Promise<{status:number;data:any;code?:string}>;
  hand:(text:string,over?:{who?:string;publisher?:string;questionId?:string|null;key?:string;head?:string})=>Promise<{sourceRef:KnowledgeRef;job:{id:string;state:string}|null}>;
  ask:(text?:string,over?:object)=>Promise<string>;claims:(who?:string)=>Promise<Claim[]>;rounds:(questionId:string,who?:string)=>Promise<Round[]>;
  /** The storage of the rounds alone, with nobody working on them. */
  port:(limits?:Partial<Rules['limits']>)=>ReturnType<typeof createPgRounds>;keep:(text:string,publisher?:string)=>Promise<KnowledgeRef>}
/** `feeder` is a service whose sources were nobody's wish; `outsider` may ask but is no reader of any source. */
const withLibrary=(script:ReturnType<typeof scripted>|null,run:(library:Library)=>Promise<void>)=>inSchema(async pool=>{
  const clock={at:T0},real={at:Date.now()},library=await openEmptyLibrary(pool,{now:()=>new Date(clock.at),...script?{libraryModels:script.models}:{}}),{projectId,spaceId}=library,scope={projectId,spaceId},tokens:Record<string,string>={...library.tokens};
  const extra=(name:string,kind:'human'|'service',actions:string[]):ApiPrincipal=>{tokens[name]=`synthetic-${randomUUID()}`;
    return {tokenSha256:tokenSha256(tokens[name]!),principal:{id:`synthetic-${name}`,clientInstallationId:`synthetic-${name}`,projectId,spaceIds:[spaceId],purposes:[purpose],actor:{kind,model:null}},capabilities:{actions,adapterIds:['manual'],rightsPolicyIds:['synthetic-local-only']}};};
  const principals=[...library.api.principals!,extra('feeder','service',['sources:write']),extra('outsider','human',['claims:read','rounds:read','questions:read'])],writerGrant=library.api.writerGrant!;
  const api=await createKnowledgeApi({...library.api,principals,port:0,sourceReaderIds:principals.map(entry=>entry.principal.id).filter(id=>id!=='synthetic-outsider')}),server:Server=await api.listen(),address=server.address();
  assert.ok(address&&typeof address!=='string');
  const send:Library['send']=async(who,name,body,key=randomUUID())=>{
    const response=await fetch(`http://127.0.0.1:${(address as {port:number}).port}/api/v2/projects/${projectId}/spaces/${spaceId}/knowledge${V2_PORTS[name].path}`,{method:'POST',
      headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json','idempotency-key':key},body:JSON.stringify(body)}),answer:any=await response.json();
    return {status:response.status,data:response.ok?EnvelopeV2Schema(V2_PORTS[name].result).parse(answer).data:null,code:answer.code};};
  const good=async(answer:ReturnType<Library['send']>)=>{const {status,data,code}=await answer;assert.equal(status,200,code);return data;};
  const context=(who:string):CapabilityContext=>{const entry=principals.find(item=>item.tokenSha256===tokenSha256(tokens[who]!))!;return {scope,principal:entry.principal,purpose,authorization:entry.capabilities};};
  try{await run({pool,writerGrant,clock,real,api,context,send,
    hand:async(text,{who='person',publisher='合成周刊',questionId=null,key,head}={})=>good(send(who,'putBack',{what:'source',title:'合成的标题',source:upsert(text,publisher,head),features:{},questionId,leaseId:null},key)),
    ask:async(text='合成的问题？',over={})=>(await good(send('person','putQuestion',{text,parent:null,about:[],from:'person',why:'synthetic',wrongClaim:null,...over}))).question.id,
    claims:async(who='person')=>(await good(send(who,'claims',{purpose,limit:200}))).claims,rounds:async(questionId,who='person')=>(await good(send(who,'rounds',{questionId,limit:100}))).rounds,
    port:(limits={})=>createPgRounds(pool,{writerGrant,now:()=>new Date(clock.at),realNow:()=>real.at,rules:{...DEFAULT_RULES,limits:{...DEFAULT_RULES.limits,...limits}}}),
    keep:(text,publisher='合成周刊')=>createPgLibrarySources(pool,{writerGrant,readerIds:principals.map(entry=>entry.principal.id)}).put(context('person'),{title:'合成',source:upsert(text,publisher),features:{},questionId:null,leaseId:null},randomUUID())});
  }finally{await api.rounds?.stop();await new Promise(resolve=>server.close(resolve));}
});
const brief=(claim:Claim)=>[claim.text,claim.state,claim.independent,claim.supports.length,claim.opposes.length,claim.replaces?.why??null];
const told=(round:Round)=>round.changes.map(({kind,text,why})=>[kind,text,why]);

dbTest('a source that is handed in becomes claims by itself, in a round that is open before the answer goes out',{timeout:90_000},async()=>{
  let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;}),script=scripted(step=>step==='read'?held:undefined);
  await withLibrary(script,async({hand,ask,claims,rounds,api,send,context,pool})=>{
    const questionId=await ask(),other=await ask('另一道合成的题？'),text='事实：青石港的三号吊机坏了。\n\n不相干的一段。\n\n事实：新吊机要等两年。',first=await hand(text,{questionId,key:'once'});
    assert.equal(first.job!.state,'queued');const [open]=await rounds(questionId);assert.deepEqual([open!.round,open!.endedAt,open!.step],[1,null,'ingest']);
    release();await api.rounds!.idle();
    const found=await claims();assert.deepEqual(found.map(brief),[['青石港的三号吊机坏了','standing',1,1,0,null],['新吊机要等两年','standing',1,1,0,null]]);
    assert.deepEqual([found[0]!.proposedBy,found[0]!.reviewedBy].map(actor=>[actor!.principalId,actor!.model]),[['library-writer',LARGE],['library-reviewer',SMALL]]);
    assert.deepEqual(found.map(claim=>claim.supports[0]!.passage),['p1','p3']);assert.equal(found[0]!.times.learned,new Date(T0).toISOString());
    const [round]=await rounds(questionId);assert.deepEqual([round!.step,round!.startedAt,round!.endedAt],[null,new Date(T0).toISOString(),new Date(T0).toISOString()]);
    assert.deepEqual([round!.spent.modelCalls,round!.spent.tokens,round!.spent.money.state],[{state:'known',value:3},{state:'known',value:21},'known']);
    assert.deepEqual(told(round!),[['claim_added','青石港的三号吊机坏了','新写的'],['claim_added','新吊机要等两年','新写的']]);assert.deepEqual(round!.changes.map(change=>change.questionId),[questionId,questionId]);
    assert.deepEqual(told((await rounds(other))[0]!),[],'the round is there, but its changes belong to another question');
    assert.deepEqual(script.seen.map(({step,model,lane})=>[step,model,lane]),[['read',SMALL,'person'],['propose',LARGE,'person'],['review',SMALL,'person']]);
    const source=await send('person','readSource',{sourceRef:first.sourceRef,purpose});assert.deepEqual(source.data.passages.map((item:any)=>[item.heardFrom?.name,item.leanedOnBy.length]),[['合成周刊',1],['合成周刊',0],['合成周刊',1]]);
    // The same source leads to the same job, by the same key or by another, and nothing is done twice.
    for(const again of [{key:'once'},{head:first.sourceRef.versionId}])assert.deepEqual((await hand(text,{questionId,...again})).job,{id:first.job!.id,state:'done'});
    await api.rounds!.idle();assert.deepEqual([script.seen.length,(await rounds(questionId)).length,(await claims()).length],[3,1,2]);
    // Whoever is no reader of the source hears nothing of it, and only a question of this space can be asked for.
    assert.deepEqual([await claims('outsider'),told((await rounds(questionId,'outsider'))[0]!)],[[],[]]);
    assert.equal((await send('person','rounds',{questionId:randomUUID(),limit:1})).code,'QUESTION_UNKNOWN');assert.equal((await send('feeder','rounds',{questionId,limit:1})).status,403);
    await assert.rejects(pool.query(`UPDATE ccl_knowledge_digest_jobs SET state='queued'`),/KNOWLEDGE_WRITER_REVOKED/);assert.equal(context('writer').principal.id,'library-writer');
  });
});
dbTest('what another source says for or against a claim ends up with it, and one speaker under two names counts once',{timeout:90_000},async()=>{
  const script=scripted();await withLibrary(script,async({hand,ask,claims,rounds,api,clock})=>{
    const questionId=await ask(),settle=async(...given:Parameters<Library['hand']>)=>{await hand(...given);await api.rounds!.idle();clock.at+=1000;};
    await settle('事实：青石港的三号吊机坏了。');await settle('同样：青石港的三号吊机坏了。',{publisher:'合成日报'});
    const standing=async()=>(await claims()).filter(claim=>claim.state==='standing'||claim.state==='contested').map(brief);
    assert.deepEqual(await standing(),[['青石港的三号吊机坏了','standing',2,2,0,'more_support']]);
    await settle('不对：青石港的三号吊机坏了｜青石港的三号吊机没有坏。',{publisher:'合成晚报'});
    assert.deepEqual(await standing(),[['青石港的三号吊机没有坏','contested',1,1,2,null],['青石港的三号吊机坏了','contested',2,2,1,'more_opposition']]);
    assert.deepEqual((await rounds(questionId)).map(told),[[['claim_added','青石港的三号吊机坏了','新写的']],[['claim_changed','青石港的三号吊机坏了','又有一处撑它']],
      [['claim_added','青石港的三号吊机没有坏','新写的，有说反话的'],['claim_changed','青石港的三号吊机坏了','有了说反话的']]],'without a question they belong to all of them');
    await settle('合成日报原名合成周刊。',{publisher:'合成通讯'});await settle('事实：合成的另一件事。');
    assert.deepEqual((await standing())[1],['青石港的三号吊机坏了','contested',1,2,1,'more_opposition'],'worked out again at the start of the next round');
  });
});
dbTest('a bad answer is tried once more, then the source is left for a person until it is handed in again',{timeout:90_000},async()=>{
  let bad=true;const invalid=()=>{throw new ProviderOutputError('PROVIDER_OUTPUT_INVALID','synthetic',{cost:COST,modelReturned:SMALL,requestId:null});};
  const script=scripted((step,text)=>{if(bad&&step==='read'&&text.includes('坏的'))invalid();});
  await withLibrary(script,async({hand,ask,claims,rounds,api,pool})=>{
    const questionId=await ask(),broken=await hand('事实：坏的一份。',{questionId});await hand('事实：好的一份。',{questionId});await api.rounds!.idle();
    assert.deepEqual((await claims()).map(claim=>claim.text),['好的一份']);assert.deepEqual(script.seen.map(call=>call.step),['read','read','read','propose','review']);
    assert.equal(new Set(script.seen.map(call=>call.operation)).size,5,'no two attempts share an operation');
    const job=async()=>(await pool.query('SELECT state,failures,tries,reason FROM ccl_knowledge_digest_jobs WHERE id=$1',[broken.job!.id])).rows[0];
    assert.deepEqual(await job(),{state:'failed',failures:2,tries:2,reason:'PROVIDER_OUTPUT_INVALID: synthetic'});
    assert.deepEqual((await rounds(questionId)).reduce((sum,round)=>sum+(round.spent.modelCalls.state==='known'?round.spent.modelCalls.value:0),0),5,'a bad answer was paid for as well');
    bad=false;assert.deepEqual((await hand('事实：坏的一份。',{questionId,head:broken.sourceRef.versionId})).job,{id:broken.job!.id,state:'queued'});await api.rounds!.idle();
    assert.deepEqual((await claims()).map(claim=>claim.text),['好的一份','坏的一份']);
  });
});
dbTest('a round stops at its calls and the next one opens in the same breath, until the day has had its rounds',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,ask,rounds,clock,pool})=>{
    const questionId=await ask(),store=port({modelCallsPerRound:14,roundsPerDay:2}),person=context('person'),writer=context('writer'),{scope}=person;
    for(const text of ['一','二','三','四'])await store.enqueue(person,{sourceRef:await keep(`合成${text}`),questionId:null,leaseId:null});
    const states=async()=>(await rounds(questionId)).map(round=>[round.round,round.endedAt!==null,round.spent.modelCalls.state==='known'&&round.spent.modelCalls.value]);
    const work=async()=>{const task=await store.next(writer);if(!task)return null;for(let call=0;call<3;call++)await (await store.begin(scope,task,{step:'read',model:'m'})).end({cost:COST,modelReturned:'m'});await store.finish(writer,task,DONE);return task.round;};
    assert.deepEqual([await work(),await work(),await work()],[1,2,null]);assert.deepEqual(await states(),[[1,true,3],[2,true,3]]);
    assert.deepEqual((await pool.query('SELECT stopped FROM ccl_knowledge_rounds ORDER BY round')).rows,[{stopped:'round'},{stopped:'round'}]);
    assert.equal(await store.open(scope),false,'two rounds a day');clock.at+=DAY;assert.equal(await store.open(scope),true);assert.equal(await store.open(scope),true);assert.equal((await states()).length,3,'one at a time');
    assert.deepEqual([await work(),await work(),await store.next(writer),await store.open(scope)],[3,4,null,false]);assert.deepEqual(await states(),[[1,true,3],[2,true,3],[3,true,3],[4,true,3]]);
    // What a person hands in always finds a round, also on a day that has had them all.
    await store.enqueue(person,{sourceRef:await keep('合成五'),questionId:null,leaseId:null});assert.deepEqual((await states()).at(-1),[5,false,0]);
  });
});
dbTest('no round and no day gets one call more than its limit, however many ask at once',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,pool})=>{
    const tight=port({modelCallsPerRound:14,modelCallsPerDay:30}),wide=port({modelCallsPerRound:1000,modelCallsPerDay:30}),person=context('person'),writer=context('writer'),{scope}=person;
    for(const text of ['一','二','三'])await tight.enqueue(person,{sourceRef:await keep(`合成${text}`),questionId:null,leaseId:null});
    const rush=async(store:typeof tight,task:NonNullable<Awaited<ReturnType<typeof tight.next>>>)=>{
      const asked=await Promise.allSettled(Array.from({length:20},()=>store.begin(scope,task,{step:'read',model:'m'}))),refused=asked.flatMap(item=>item.status==='rejected'?[(item.reason as {code?:string}).code]:[]);
      return [asked.length-refused.length,[...new Set(refused)]];};
    const counted=async()=>(await pool.query('SELECT round,sum(calls)::int AS calls FROM ccl_knowledge_round_calls GROUP BY round ORDER BY round')).rows.map(row=>[row.round,row.calls]);
    const first=(await tight.next(writer))!;assert.deepEqual(await rush(tight,first),[14,['MODEL_CALL_LIMIT_REACHED']],'the round');await tight.finish(writer,first,DONE);
    const second=(await tight.next(writer))!;assert.equal(second.round,2);assert.deepEqual(await rush(wide,second),[16,['MODEL_CALL_LIMIT_REACHED']],'the day, where the round would still have room');await tight.finish(writer,second,DONE);
    assert.deepEqual([await tight.next(writer),await tight.open(scope),await counted()],[null,false,[[1,14],[2,16]]]);
    // A round that a person opens by handing something in buys no calls either.
    await tight.enqueue(person,{sourceRef:await keep('合成四'),questionId:null,leaseId:null});assert.equal(await tight.next(writer),null);
    assert.deepEqual((await pool.query('SELECT round,stopped FROM ccl_knowledge_rounds ORDER BY round')).rows,[{round:1,stopped:'round'},{round:2,stopped:'day'},{round:3,stopped:'day'}]);assert.deepEqual(await counted(),[[1,14],[2,16]]);
  });
});
dbTest('the day keeps its calls apart by lane, and by the real day',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,clock,real,rounds,ask})=>{
    const store=port({modelCallsPerDay:48,modelCallsPerRound:1000}),{scope}=context('person'),writer=context('writer'),questionId=await ask();
    const queue=async(who:string,text:string)=>store.enqueue(context(who),{sourceRef:await keep(text),questionId:null,leaseId:null});
    await queue('feeder','合成一');await queue('person','合成二');await queue('feeder','合成三');
    const first=(await store.next(writer))!;assert.equal(first.lane,'person','what a person handed in goes first');const call=async(task=first)=>store.begin(scope,task,{step:'propose',model:'m'});
    for(let count=0;count<4;count++)await call();await store.finish(writer,first,DONE);
    const second=(await store.next(writer))!;assert.equal(second.lane,'self');for(let count=0;count<12;count++)await call(second);
    await assert.rejects(call(second),(error:{code?:string})=>error.code==='MODEL_LANE_BUDGET_EXCEEDED','its half of the half');
    await store.finish(writer,second,DONE);assert.equal(await store.next(writer),null,'the third one does not fit into the day');
    const [round]=await rounds(questionId);assert.deepEqual([round!.endedAt!==null,round!.spent.modelCalls,round!.spent.tokens.state],[true,{state:'known',value:16},'unknown'],'a call without an end counts, and nobody knows what it used');
    assert.equal(await store.open(scope),false);clock.at+=DAY;assert.equal(await store.open(scope),false,'moving the library\'s clock buys no calls');
    real.at+=DAY;assert.equal(await store.open(scope),true);assert.equal((await store.next(writer))!.lane,'self');
  });
});
dbTest('whoever dies at work loses one part at most, and a part that kills twice is given up',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,ask,rounds,pool})=>{
    const store=port(),person=context('person'),writer=context('writer'),{scope}=person,questionId=await ask();
    const sourceRef=await keep('合成一'),job=await store.enqueue(person,{sourceRef,questionId:null,leaseId:null}),alone=async(run:()=>Promise<void>)=>store.alone(scope,run);
    await alone(async()=>{const task=(await store.next(writer))!;await store.finish(writer,task,{...DONE,last:false});assert.equal((await store.next(writer))!.part,1);});
    await alone(async()=>{const task=(await store.next(writer))!;assert.deepEqual([task.job,task.part,task.attempt,task.round],[job.id,1,3,1],'the round goes on where it was');
      assert.equal(await port().alone(scope,async()=>assert.fail('two at once')),false);});
    await alone(async()=>{assert.equal(await store.next(writer),null);});
    assert.deepEqual((await pool.query('SELECT state,done_parts,reason FROM ccl_knowledge_digest_jobs')).rows,[{state:'failed',done_parts:1,reason:'The process working on it ended'}]);assert.ok((await rounds(questionId))[0]!.endedAt);
    // A part that was finished cannot be finished again, whoever still holds it.
    assert.deepEqual(await store.enqueue(person,{sourceRef,questionId:null,leaseId:null}),{id:job.id,state:'queued'});const task=(await store.next(writer))!;await store.finish(writer,task,DONE);
    await assert.rejects(store.finish(writer,task,DONE),(error:{code?:string})=>error.code==='DIGEST_PART_TAKEN');
    await store.enqueue(person,{sourceRef:await keep('合成二'),questionId:null,leaseId:null});const later=(await store.next(writer))!;await store.giveBack(scope,later,'later','synthetic',{endRound:true});
    assert.deepEqual((await pool.query(`SELECT state,failures FROM ccl_knowledge_digest_jobs WHERE id=$1`,[later.job])).rows,[{state:'queued',failures:0}]);assert.ok((await rounds(questionId)).every(round=>round.endedAt));
    assert.equal(await store.open(scope),true,'a round in which no model was asked is none of the day');
  });
});
dbTest('what is not done comes back a round later, and the third time it waits for a person',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,pool})=>{
    const store=port(),person=context('person'),writer=context('writer'),{scope}=person,sourceRef=await keep('合成一'),again=()=>store.enqueue(person,{sourceRef,questionId:null,leaseId:null}),{id}=await again();
    await store.enqueue(person,{sourceRef:await keep('合成二'),questionId:null,leaseId:null});
    const row=async()=>{const {state,done_parts:parts,unfinished,failures}=(await pool.query('SELECT state,done_parts,unfinished,failures FROM ccl_knowledge_digest_jobs WHERE id=$1',[id])).rows[0];return [state,parts,unfinished,failures];};
    const first=(await store.next(writer))!;assert.equal(first.job,id);await store.finish(writer,first,{...DONE,unfinished:true});assert.deepEqual(await row(),['queued',0,1,0]);
    const second=(await store.next(writer))!;assert.notEqual(second.job,id,'the rest of this round goes to others');await store.finish(writer,second,DONE);
    assert.equal(await store.next(writer),null);assert.deepEqual((await pool.query('SELECT stopped FROM ccl_knowledge_rounds ORDER BY round')).rows,[{stopped:'unfinished'}]);
    for(const [round,after] of [[2,['queued',0,2,0]],[3,['failed',0,3,0]]] as const){
      assert.equal(await store.open(scope),true);const task=(await store.next(writer))!;assert.deepEqual([task.job,task.part,task.round],[id,0,round]);await store.finish(writer,task,{...DONE,unfinished:true});assert.deepEqual(await row(),after);assert.equal(await store.next(writer),null);}
    assert.equal(await store.open(scope),false,'nobody goes on by themselves');
    assert.deepEqual((await pool.query(`SELECT round,note->>'kind' AS kind,note->'detail' AS detail FROM ccl_knowledge_digest_notes`)).rows,[{round:3,kind:'needs_person',detail:{sourceRef:first.sourceRef,part:0}}],'said once, when it is given up');
    // Handed in again it starts over, and a part that comes out whole counts no more against the next one.
    assert.deepEqual([(await again()).state,await row()],['queued',['queued',0,0,0]]);await store.finish(writer,(await store.next(writer))!,{...DONE,last:false,unfinished:true});assert.equal(await store.next(writer),null);
    assert.equal(await store.open(scope),true);await store.finish(writer,(await store.next(writer))!,{...DONE,last:false});assert.deepEqual(await row(),['queued',1,0,0]);
  });
});
dbTest('what could be used goes in, and the part is worked through once more',{timeout:90_000},async()=>{
  let times=0;const script=scripted(undefined,text=>text.includes('坏了')&&times++===0);
  await withLibrary(script,async({hand,claims,api,pool})=>{
    await hand('事实：青石港的三号吊机坏了。');await api.rounds!.idle();
    assert.deepEqual([(await claims()).length,(await pool.query('SELECT state FROM ccl_knowledge_digest_jobs')).rows],[1,[{state:'queued'}]]);
    await api.rounds!.tick();await api.rounds!.idle();
    assert.deepEqual([(await pool.query('SELECT state FROM ccl_knowledge_digest_jobs')).rows,script.seen.filter(call=>call.step==='propose').map(call=>call.round.split('/').at(-1))],[[{state:'done'}],['1','2']]);
  });
});
dbTest('a batch goes in together: what the gate turns away stays out with whatever leans on it, and a note says why',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,claims,pool,writerGrant,clock})=>{
    const writer=context('writer'),person=context('person'),sourceRef=await keep('合成的一段。\n\n合成的另一段。'),store=port();
    const draft=(text:string,over:Partial<WrittenClaim>={}):WrittenClaim=>({text,kind:'fact',times:{happened:null,published:null,due:null},supports:[{sourceRef,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,
      proposedBy:{principalId:writer.principal.id,kind:'agent',model:LARGE},...over});
    const made=(id:string,value:WrittenClaim,model=SMALL):NamedSubmission=>({id,made:{id:randomUUID(),version:randomUUID()},draft:value,searchedAgainst:null,reviewedDraft:claimFingerprint(value,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model}});
    const good=made('n1',draft('站得住的')),bad=made('n2',draft('段号不对的',{supports:[{sourceRef,passage:'p9'}]})),above=(id:string,base:NamedSubmission)=>made(id,draft(`靠着${base.id}`,{kind:'explanation',supports:[],because:[base.made]})),leaning=above('n3',good);
    // Two dry rounds took the question down a step. Something new brings it back.
    const questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(T0)}),{question:{id:questionId}}=await questions.put(person,{text:'合成的老问题？',parent:null,about:[],from:'person',why:'synthetic',impact:3,impactWhy:'合成'},null);
    for(let turn=0;turn<2;turn++){const {lease}=(await questions.take(writer,{taker:'synthetic',can:['find_sources'],leaseSeconds:60},null))!;
      await questions.settle(writer,questionId,lease.id,'digesting',{seconds:60});await questions.settle(writer,questionId,lease.id,'waiting',{foundNew:false});}
    const impact=async()=>(await questions.list(person,{limit:10})).questions.map(question=>question.impact);assert.deepEqual(await impact(),[2]);
    await store.enqueue(person,{sourceRef,questionId,leaseId:null});const task=(await store.next(writer))!;assert.deepEqual(task.questions,['合成的老问题？']);
    await store.finish(writer,task,{...DONE,submissions:[good,bad,leaning,above('n4',bad),{...made('n5',draft('没有样子的')),searchedAgainst:{} as never},{...made('n6',draft('审过又改了的')),reviewedDraft:'0'.repeat(64)},made('n7',draft('同一家审的'),LARGE),
      made('n8',draft('绕一圈靠回自己的',{because:[leaning.made],replaces:{claim:good.made,why:'was_wrong'}})),made('n9',draft('排在最后也站得住的'))],notes:[{kind:'dropped',text:'合成',detail:null}]});
    assert.deepEqual((await claims()).map(claim=>claim.text),['站得住的','靠着n1','排在最后也站得住的']);
    assert.deepEqual((await pool.query(`SELECT note->>'kind' AS kind,note->'detail'->>'code' AS code FROM ccl_knowledge_digest_notes ORDER BY seq`)).rows.map(row=>[row.kind,row.code]),
      [['dropped',null],['refused','CLAIM_PASSAGE_UNKNOWN'],['refused','CLAIM_BASIS_UNKNOWN'],['refused','CLAIM_DRAFT_INVALID'],['refused','CLAIM_REVIEWED_ANOTHER_DRAFT'],['refused','CLAIM_SAME_MODEL'],['refused','CLAIM_LEANS_ON_REPLACED']]);
    assert.deepEqual((await createPgClaimLookup(pool).inForce(writer)).map(claim=>claim.text),['站得住的','靠着n1','排在最后也站得住的']);assert.deepEqual(await impact(),[3]);
    await assert.rejects(pool.query('DELETE FROM ccl_knowledge_digest_notes'),/append only|KNOWLEDGE_WRITER_REVOKED/);
    // Where its owner allows it one kind of model may check itself, and each such claim leaves a line.
    const lenient=createPgRounds(pool,{writerGrant,now:()=>new Date(clock.at),sameModelSpaces:[writer.scope.spaceId]}),other=made('n1',draft('准许同一家审的'),LARGE);
    await lenient.enqueue(person,{sourceRef:await keep('合成的第三份。'),questionId:null,leaseId:null});await lenient.finish(writer,(await lenient.next(writer))!,{...DONE,submissions:[other,made('n2',draft('还是两家审的'))]});
    assert.deepEqual((await claims()).map(claim=>claim.text).slice(3),['准许同一家审的','还是两家审的']);
    assert.deepEqual((await pool.query(`SELECT note->'detail' AS detail FROM ccl_knowledge_digest_notes WHERE note->>'kind'='same_family'`)).rows,[{detail:{...other.made,wrote:LARGE,checked:LARGE}}]);
    // Whoever says a claim is wrong is served the sooner the more leans on it.
    const doubt=async({made:wrongClaim}:NamedSubmission)=>(await questions.put(person,{text:'合成：这句不对',parent:null,about:[],from:'person',why:'synthetic',wrongClaim},null)).question.impact;
    assert.deepEqual([await doubt(other),await doubt(good)],[2,3]);
  });
});
