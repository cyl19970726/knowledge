import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import pg from 'pg';
import {SourceUpsertSchema,type KnowledgeRef} from '@commerce/knowledge-contracts';
import {EnvelopeV2Schema,V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {AnswerModels,AskReply,CapabilityContext,StoredAnswer} from '@commerce/knowledge-application';
import {createPgLibraryAnswers,createPgSourceRegistry} from '@commerce/knowledge-service-adapter';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal,type KnowledgeApiConfig} from '../src/index.ts';

/** Every text, name and number is synthetic, every schema is disposable, and no model is called. */
const url=readTestDatabase(),dbTest=url?test:test.skip;
const NOW=Date.parse('2026-11-20T00:00:00.000Z'),purpose='exploration_reading',OPEN='synthetic-local-only',CLOSED='synthetic-not-for-models';
const QUESTION='合成渡轮停航了几天？',FACT='因为大风，合成渡轮停航了 12 天。';
const cost={modelCalls:{state:'known' as const,value:1},tokens:{state:'known' as const,value:10},money:{state:'known' as const,amount:0.01,currency:'USD',source:'synthetic'}};
/** They say what the first passage on the desk says. `before` runs ahead of every call. */
function speakers(before:(step:string)=>void|Promise<void>=()=>{}){
  const calls:string[]=[],lanes=new Set<string>(),shown:string[][]=[];
  const step=async(name:string,lane:string,raw:unknown):Promise<AskReply>=>{calls.push(name);lanes.add(lane);await before(name);return {raw,model:name==='write'?'claude-haiku-5-5':'claude-sonnet-5-6',cost};};
  const models:AnswerModels={split:({question},call)=>step('split',call.lane,{points:[{asks:question,about:null,when:null,where:null,wants:'number',words:['停摆']}]}),
    write({desk},call){shown.push(desk.passages().map(item=>item.text));const {at}=desk.passages().find(item=>item.text.includes('停航了 12 天'))!;return step('write',call.lane,{sentences:[{point:'q1',text:'合成渡轮停航了 12 天。',behind:[{at,quote:'停航了 12 天'}],claim:null}],commandPassages:[]});},
    review:({sentences},call)=>step('review',call.lane,{verdicts:sentences.map(({id})=>({sentence:id,reallyAnswers:QUESTION,answers:'this',short:null,thereSaidAs:'fact',hereSaidAs:'fact',toldAsDone:null,notBehindIt:null,conditionLeftOut:null})),missed:[],apart:[],commandPassages:[]})};
  return {models,calls,lanes,shown};
}
interface Library {pool:pg.Pool;config:KnowledgeApiConfig;contextOf(who:string):CapabilityContext;start(config:KnowledgeApiConfig):Promise<string>;
  source(text:string,rule?:string):Promise<KnowledgeRef>;withdraw(ref:KnowledgeRef):Promise<unknown>;ask(base:string,who:string,key:string,question?:string):Promise<{status:number;body:any}>}
async function withLibrary(run:(library:Library)=>Promise<void>){
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_ask_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`}),servers:Server[]=[];
  try{
    const library=await openEmptyLibrary(pool,{now:()=>new Date(NOW)}),{projectId,spaceId}=library,tokens:Record<string,string>={...library.tokens};
    const extra=(name:string,kind:'human'|'agent',actions:string[]):ApiPrincipal=>{tokens[name]=`synthetic-${randomUUID()}`;return {tokenSha256:tokenSha256(tokens[name]),
      principal:{id:`synthetic-${name}`,clientInstallationId:`synthetic-${name}`,projectId,spaceIds:[spaceId],purposes:[purpose,'exam'],actor:{kind,model:kind==='agent'?'synthetic-model':null}},capabilities:{actions,adapterIds:['manual'],rightsPolicyIds:[OPEN,CLOSED]}};};
    const principals=[...library.api.principals!,extra('helper','agent',['ask:write','claims:read','sources:write','sources:revoke']),extra('mute','agent',['claims:read'])],config:KnowledgeApiConfig={...library.api,principals,modelDisclosure:{rightsPolicyIds:[OPEN],allowWikiPages:false}};
    const contextOf=(who:string):CapabilityContext=>{const entry=principals.find(item=>item.tokenSha256===tokenSha256(tokens[who]!))!;return {scope:{projectId,spaceId},principal:entry.principal,purpose,authorization:entry.capabilities};};
    const registry=createPgSourceRegistry(pool,{writerGrant:library.api.writerGrant!,readerIds:principals.map(entry=>entry.principal.id)});
    const start=async(value:KnowledgeApiConfig)=>{const server=await (await createKnowledgeApi({...value,port:0})).listen();servers.push(server);const address=server.address();assert.ok(address&&typeof address!=='string');return `http://127.0.0.1:${address.port}`;};
    // The first start makes the tables that sources go into. No models yet, as in a library that gets them later.
    await start(config);
    await run({pool,config,contextOf,start,
      source:async(text,rightsPolicyRef=OPEN)=>(await registry.upsert(contextOf('helper'),SourceUpsertSchema.parse({externalIdentity:{adapterId:'manual',externalObjectId:randomUUID(),externalVersion:'1'},expectedSourceHead:null,sourceSchemaVersion:'document-text@1',
        contentDigest:createHash('sha256').update(text).digest('hex'),custody:{mode:'managed_copy',text},sourceKind:'document',author:null,publisher:'合成船务',acquirer:'v2-ask-test',publishedAt:'2026-05-01T00:00:00.000Z',obtainedAt:'2026-05-02T00:00:00.000Z',
        assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],limitations:['Synthetic test'],rightsPolicyRef}),randomUUID())).ref,
      withdraw:ref=>registry.revoke(contextOf('helper'),ref,1,randomUUID()),
      async ask(base,who,key,question=QUESTION){const response=await fetch(`${base}/api/v2/projects/${projectId}/spaces/${spaceId}/knowledge${V2_PORTS.ask.path}`,{method:'POST',
        headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json','idempotency-key':key},body:JSON.stringify({question,purpose})});
        return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():null};}});
  }finally{for(const server of servers)await new Promise(resolve=>server.close(resolve));await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
}
const said=({status,body}:{status:number;body:any})=>[status,body?.code,body?.retryable];
const answerIn=({status,body}:{status:number;body:any})=>{assert.equal(status,200,JSON.stringify(body));const {data,warnings}=EnvelopeV2Schema(V2_PORTS.ask.result).parse(body);return {data,warnings};};

dbTest('asked over the wire: found, answered, kept under its key, and closed with its source',{timeout:90_000},async()=>withLibrary(async({pool,config,source,start,ask,withdraw})=>{
  const {models,calls,lanes,shown}=speakers(),ref=await source(FACT);await source('合成渡轮停航了 30 天，这一份不给模型看。',CLOSED);
  const base=await start({...config,answerModels:models}),{data,warnings}=answerIn(await ask(base,'helper','first'));
  assert.deepEqual([data.state,data.statements.map(item=>[item.text,item.cites.map(cite=>[cite.sourceRef.objectId,cite.passage])]),data.missing],['answered',[['合成渡轮停航了 12 天。',[[ref.objectId,'p1']]]],[]]);
  assert.deepEqual([calls,[...lanes],shown],[['split','write','review'],['self'],[[FACT]]]);assert.ok(warnings.some(text=>text.includes('使用规矩不让给模型看')));
  assert.deepEqual(answerIn(await ask(base,'helper','first')),{data,warnings});assert.equal(calls.length,3,'kept, not worked out again');
  assert.deepEqual(said(await ask(base,'helper','first','另一个问题')),[409,'IDEMPOTENCY_CONFLICT',false]);
  assert.notEqual(answerIn(await ask(base,'person','first')).data.id,data.id,'the key of somebody else is another key');assert.ok(lanes.has('person'));
  assert.deepEqual(said(await ask(base,'mute','first')),[403,'CAPABILITY_FORBIDDEN',false]);assert.deepEqual(said(await ask(base,'helper',' ')),[400,'IDEMPOTENCY_KEY_REQUIRED',false]);
  const kept=(await pool.query<{state:string;done:boolean}>('SELECT state,result IS NOT NULL AS done FROM ccl_knowledge_library_answers')).rows;assert.deepEqual(kept,[{state:'done',done:true},{state:'done',done:true}]);
  await withdraw(ref);assert.deepEqual(said(await ask(base,'helper','first')),[409,'ANSWER_SOURCE_CLOSED',false]);
  assert.equal(answerIn(await ask(base,'helper','second')).data.state,'unanswered');
}));

dbTest('a question that is being answered is not answered twice, and one that broke off can be sent again',{timeout:90_000},async()=>withLibrary(async({config,source,start,ask})=>{
  await source(FACT);let open!:()=>void,reached!:()=>void,broken=true;const gate=new Promise<void>(resolve=>{open=resolve;}),there=new Promise<void>(resolve=>{reached=resolve;});
  const slow=speakers(async()=>{reached();await gate;}),base=await start({...config,answerModels:slow.models}),first=ask(base,'helper','one');await there;
  assert.deepEqual(said(await ask(base,'helper','one')),[503,'ASK_STILL_RUNNING',true]);open();assert.equal(answerIn(await first).data.state,'answered');assert.equal(slow.calls.length,3);
  const frail=speakers(name=>{if(broken&&name==='write')throw new Error('synthetic break');}),again=await start({...config,answerModels:frail.models});
  assert.deepEqual(said(await ask(again,'helper','two')),[500,'INTERNAL_ERROR',false]);broken=false;const second=answerIn(await ask(again,'helper','two')).data;assert.deepEqual([second.state,second.cost.modelCalls.state],['answered','unknown'],'the try before is counted in, and nobody knows what its last call came to');
}));

dbTest('whoever took too long does not write over whoever took over, and nobody writes without the grant',{timeout:90_000},async()=>withLibrary(async({pool,config,start,contextOf})=>{
  await start({...config,answerModels:speakers().models});const code=(value:string)=>(error:unknown)=>{assert.equal((error as {code?:string}).code,value,String(error));return true;};
  const port=createPgLibraryAnswers(pool,{writerGrant:config.writerGrant!}),context=contextOf('helper'),request={question:QUESTION,purpose},soon=()=>new Date(Date.now()+60_000),passed=()=>new Date(Date.now()-1);
  assert.equal(await port.begin(context,'key',request,passed()),null);assert.equal((await pool.query('SELECT 1 FROM ccl_knowledge_library_answers')).rowCount,0,'nobody starts after the deadline');
  const early=await port.begin(context,'key',request,new Date(Date.now()+50));await new Promise(resolve=>setTimeout(resolve,80));assert.equal(await port.begin(context,'key',request,passed()),null);const late=await port.begin(context,'key',request,soon());assert.ok(early&&late&&'taken' in early&&'taken' in late);assert.deepEqual([early.taken.spent,late.taken.spent?.modelCalls.state],[null,'unknown']);assert.equal(early.taken.id,late.taken.id);assert.notEqual(early.taken.attempt,late.taken.attempt);
  const stored={answer:{id:late.taken.id,cost},warnings:[],read:[]} as unknown as StoredAnswer;
  await assert.rejects(port.finish(context,early.taken,stored),code('ASK_TAKEN_OVER'));await port.giveUp(context,early.taken,'LATE',null);await assert.rejects(port.begin(context,'key',request,soon()),code('ASK_STILL_RUNNING'));
  await port.finish(context,late.taken,stored);for(const until of [soon(),passed()])assert.deepEqual(await port.begin(context,'key',request,until),{done:stored},'what is there comes back whatever the hour');
  const failed=await port.begin(context,'failed',request,soon());assert.ok(failed&&'taken' in failed);await port.giveUp(context,failed.taken,'BROKE',cost);const next=await port.begin(context,'failed',request,soon());assert.ok(next&&'taken' in next);assert.deepEqual(next.taken.spent,cost);
  await assert.rejects(port.begin({...context,purpose:'exam'},'key',{...request,purpose:'exam'},soon()),code('OPERATION_PURPOSE_MISMATCH'));await assert.rejects(port.begin({...context,purpose:'marketing'},'other',request,soon()),code('SCOPE_FORBIDDEN'));
  await assert.rejects(pool.query(`UPDATE ccl_knowledge_library_answers SET state='failed',result=NULL`),'a write that did not show the grant');
}));

dbTest('without models for it the port is not there, and models need to know what they may be shown',{timeout:90_000},async()=>withLibrary(async({config,start,ask})=>{
  assert.equal((await ask(await start(config),'helper','one')).status,404);const {modelDisclosure:_,...undisclosed}=config,{models}=speakers();
  await assert.rejects(createKnowledgeApi({...undisclosed,answerModels:models}),/a policy that says what they may be shown/);
}));
