import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import pg from 'pg';
import {SourceUpsertSchema,type Cost,type KnowledgeRef} from '@commerce/knowledge-contracts';
import {DEFAULT_RULES,EnvelopeV2Schema,UnfinishedSchema,V2_PORTS,type Chain,type Claim,type ClaimRef,type Conclusion,type DriverMap,type Question,type Round,type Rules,type Unfinished} from '@commerce/knowledge-contracts/v2';
import {ProviderOutputError,claimFingerprint,piecesOf,type JoinAsked,type JoinWritten,type JoinTask,type Joined,type Answer,type CapabilityContext,type ClaimModels,type Concluded,type ConclusionAsked,type ConclusionTask,type ConclusionWritten,type DigestTask,type LibraryModels,type NamedSubmission,type PlaceLine,type PlacedRow,type ProposedClaim,type Tried,type WrittenClaim} from '@commerce/knowledge-application';
import {createPgChains,createPgClaimLookup,createPgConclusions,createPgLibrarySources,createPgMap,createPgQuestions,createPgRounds,createPgSourceFeatures,createPgSourcePassages,createPgSourceRegistry,migrateClaims,migrateRounds} from '@commerce/knowledge-service-adapter';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {cutPassages} from '@commerce/knowledge-core/passages';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal,type KnowledgeApi} from '../src/index.ts';

/** Engineering only: every text and name is synthetic, the models are scripts, every schema is disposable. */
const url=readTestDatabase(),dbTest=url?test:test.skip,purpose='exploration_reading',T0=Date.parse('2026-11-20T00:00:00.000Z'),DAY=86_400_000;
const COST:Cost={modelCalls:{state:'known',value:1},tokens:{state:'known',value:7},money:{state:'known',amount:0,currency:'USD',source:'synthetic'}};
type Ports=typeof V2_PORTS;
/** What a writer that found one new fact in this source would hand in. */
const factFrom=(writer:CapabilityContext,sourceRef:KnowledgeRef,text:string,over:Partial<WrittenClaim>={}):WrittenClaim=>({text,kind:'fact',times:{happened:null,published:null,due:null},supports:[{sourceRef,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,
  proposedBy:{principalId:writer.principal.id,kind:'agent',model:LARGE},...over});
const DONE={last:true,submissions:[],notes:[],unfinished:false};

/**
 * The writer takes every passage that begins with a mark: `事实：甲` is a fact, `不对：甲｜乙` says 乙 against the known claim 甲, `同样：甲` says 甲 once more.
 * `箭头：甲→乙` says that 甲 holds back 乙, and `spots` where that lands, by the name 甲: nothing is said of one that is not in it, and the reviewer turns down what is in `turnedDown`. `tried` is what the
 * writer was told each time about the time before, by the same name.
 * `疑问：甲？` leaves 甲 open, and it came up with the claim of the same passage. `甲说，` names the speaker, and `甲原名乙` a new name. The reviewer passes everything. `before` runs ahead of each step. Of a proposal that answers to
 * `torn` one claim could not be used. What a question comes down to is in `answers`; without it the model for that is away. `weighed` is what it was asked. The same with what a topic is put together to, `join` and `sideBySide`; without it that comes to nothing, and is no call.
 */
const SMALL='claude-haiku-5-5',LARGE='claude-sonnet-5-6';
const away=async():Promise<never>=>{throw new KnowledgeError('MODEL_UNAVAILABLE','synthetic',503);};
function scripted(before:(step:keyof ClaimModels,text:string,signal:AbortSignal)=>Promise<void>|void=()=>undefined,torn:(text:string)=>boolean=()=>false){
  const seen:{step:string;model:string;round:string;lane:string;operation:string}[]=[],spots:Record<string,Partial<PlaceLine>>={},turnedDown=new Set<string>(),known:string[][]=[],tried:Record<string,Tried|null>[]=[],weighed:ConclusionAsked[]=[],sideBySide:JoinAsked[]=[],answers:{join?:(asked:JoinAsked&{sentBack:unknown})=>JoinWritten;/** The pieces of a chain that do not hold, by their names. */ loose?:RegExp|null;conclude?:(asked:ConclusionAsked)=>ConclusionWritten;/** The pieces that do not hold, by their names. */ against:RegExp|null}={against:null};
  const passes:ClaimModels['review'] extends (input:infer I)=>Promise<Answer<infer O>>?(input:I)=>O:never=({claims})=>claims.map(({id,draft,statedIn:[at]})=>({claimId:id as `n${number}`,verdict:'pass',...draft.drives?{arrow:'stated',arrowQuote:{at:at as `S${number} p${number}`,quote:draft.drives.from.name}}:{arrow:'not_an_arrow',arrowQuote:null},
    mustFix:[],minor:[],missedOpposes:[],numbers:[],lookedAt:[]}));
  const models=(names:{writer:string;reviewer:string}):LibraryModels=>({...names,forRound(round,begin):ClaimModels{
    const step=<I,O>(name:keyof ClaimModels,textOf:(input:I)=>string,answer:(input:I)=>O)=>async(input:I):Promise<Answer<O>>=>{
      const model={read:SMALL,compare:SMALL,propose:names.writer,mend:names.writer,review:names.reviewer,recheck:LARGE,place:SMALL,checkPlaces:LARGE,join:LARGE,checkJoin:SMALL,conclude:LARGE,checkConclusion:SMALL}[name],{call,end}=await begin({step:name,model});seen.push({step:name,model,round,lane:call.lane,operation:call.operationId});
      try{const text=textOf(input);await before(name,text,call.signal);const value=answer(input);await end({cost:COST,modelReturned:model});
        return {value,model,misfits:name==='propose'&&torn(text)?[{item:'claim',id:'n9',cell:'kind',value:'"synthetic"'}]:[]};}catch(error){await end({failed:error});throw error;}};
    return {
      read:step('read',input=>input.passages.map(item=>item.text).join('\n'),input=>({kind:'report' as const,side:null,mentions:[],passages:input.passages.map(({id,text})=>({id,heardFrom:/(\S+?)说，/.exec(text)?.[1]?.replace(/^.*：/,'')??input.source.publisher})),
        renamed:input.passages.flatMap(({id,text})=>{const found=/(合成\S+?)原名(合成[^。]+)/.exec(text);return found?[{name:found[1]!,was:found[2]!,passage:id}]:[];})})),
      propose:step('propose',({desk,main})=>desk.passages().filter(({at})=>at.startsWith(`${main} `)).map(({text})=>text).join('\n'),({desk,main})=>({unknowns:desk.passages().filter(({at})=>at.startsWith(`${main} `)).flatMap(({text},index)=>[...text.matchAll(/疑问：([^？]+？)/g)].map(([,open])=>({text:open!,claim:/^(?:事实|不对|同样)：/.test(text)?`n${index+1}`:null}))),commandPassages:[],claims:desk.passages().filter(({at})=>at.startsWith(`${main} `)).flatMap(({at,text},index):ProposedClaim[]=>{
        const [,mark,said,other]=/^(事实|不对|同样|箭头)：([^｜。]+)(?:｜([^。]+))?/.exec(text)??[];if(!mark)return [];
        if(mark==='箭头'){const [from,to]=said!.split('→') as [string,string];return [{id:`n${index+1}`,text:`${from}，拦着${to}`,kind:'drives',scope:null,happened:null,due:null,supports:[at] as ProposedClaim['supports'],opposes:[],because:[],old:null,
          drives:{from,to,direction:'holds_back',weight:2,statedIn:[at] as ProposedClaim['supports']},number:null,forecast:null,view:null}];}
        const known=desk.claims().find(item=>item.claim.text===said)?.label;assert.ok(mark==='事实'||known,`the desk lacks ${said}`);
        return [{id:`n${index+1}` as ProposedClaim['id'],text:other??said!,kind:'fact',scope:null,happened:null,due:null,supports:[at] as ProposedClaim['supports'],opposes:[],because:[],
          old:mark==='事实'?null:{claim:known as `C${number}`,how:mark==='不对'?'against':'same'},drives:null,number:null,forecast:null,view:null}];})})),
      mend:step('mend',()=>'',()=>({claims:[],unknowns:[],commandPassages:[]})),compare:step('compare',()=>'',()=>({howCountedA:null,howCountedB:null,same:'unknown' as const,differsIn:[]})),
      review:step('review',()=>'',passes),recheck:step('recheck',()=>'',passes),
      place:step('place',({arrows})=>arrows.map(({claim})=>claim.text).join('\n'),({arrows,known:there})=>{known.push([...there]);tried.push(Object.fromEntries(arrows.map(({claim,tried})=>[claim.drives!.from.name,tried])));return arrows.flatMap(({n,claim})=>{const said=spots[claim.drives!.from.name];return said?[{n,lands:true,where:'东湾',spot:false,called:null,what:'合成的事',cause:'合成的缘故',sure:true,...said}]:[];});}),
      checkPlaces:step('checkPlaces',()=>'',({arrows})=>arrows.map(({n,claim})=>{const no=turnedDown.has(claim.drives!.from.name);return {n,ok:!no,called:true,wrong:no?'合成的不对':null};})),
      join:async input=>answers.join?step('join',()=>'',(asked:typeof input)=>{sideBySide.push(asked);return answers.join!(asked);})(input):{value:{things:[],lines:[],sentences:[]},misfits:[],model:LARGE},checkJoin:step('checkJoin',()=>'',({pieces})=>({parts:pieces.map(({called},index)=>{const ok=!answers.loose?.test(called);return {part:index+1,ok,wrong:ok?null:'合成的不行'};})})),
      conclude:async input=>answers.conclude?step('conclude',()=>'',(asked:typeof input)=>{weighed.push(asked);return answers.conclude!(asked);})(input):away(),checkConclusion:step('checkConclusion',()=>'',({written,claims})=>({parts:piecesOf(written,claims).map(({called},index)=>{const ok=!answers.against?.test(called);return {part:index+1,ok,wrong:ok?null:'合成的不行'};})})),
    };}});
  return {models,seen,spots,turnedDown,known,tried,weighed,sideBySide,answers};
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
  send:<N extends keyof Ports>(who:string,name:N,body:object,key?:string,space?:string)=>Promise<{status:number;data:any;code?:string}>;
  hand:(text:string,over?:{who?:string;publisher?:string;questionId?:string|null;key?:string;head?:string;space?:string})=>Promise<{sourceRef:KnowledgeRef;job:{id:string;state:string}|null}>;
  ask:(text?:string,over?:object)=>Promise<string>;claims:(who?:string)=>Promise<Claim[]>;rounds:(questionId:string,who?:string)=>Promise<Round[]>;left:(questionId:string,who?:string)=>Promise<Unfinished>;
  /** The storage of the rounds alone, with nobody working on them. */
  port:(limits?:Partial<Rules['limits']>)=>ReturnType<typeof createPgRounds>;keep:(text:string,who?:CapabilityContext)=>Promise<KnowledgeRef>}
/** A second space of the same project, where the writer is not at home. `neighbour` is a person in both. */
const ELSEWHERE='synthetic-elsewhere';
const elsewhere=(context:CapabilityContext):CapabilityContext=>({...context,scope:{...context.scope,spaceId:ELSEWHERE},principal:{...context.principal,spaceIds:[...context.principal.spaceIds,ELSEWHERE]}});
/** `feeder` is a service whose sources were nobody's wish; `outsider` may ask but is no reader of any source. */
const withLibrary=(script:ReturnType<typeof scripted>|null,run:(library:Library)=>Promise<void>)=>inSchema(async pool=>{
  const clock={at:T0},real={at:Date.now()},library=await openEmptyLibrary(pool,{now:()=>new Date(clock.at),...script?{libraryModels:script.models}:{}}),{projectId,spaceId}=library,scope={projectId,spaceId},tokens:Record<string,string>={...library.tokens};
  const extra=(name:string,kind:'human'|'service',actions:string[],more:string[]=[]):ApiPrincipal=>{tokens[name]=`synthetic-${randomUUID()}`;
    return {tokenSha256:tokenSha256(tokens[name]!),principal:{id:`synthetic-${name}`,clientInstallationId:`synthetic-${name}`,projectId,spaceIds:[spaceId,...more],purposes:[purpose],actor:{kind,model:null}},capabilities:{actions,adapterIds:['manual'],rightsPolicyIds:['synthetic-local-only']}};};
  const principals=[...library.api.principals!,extra('feeder','service',['sources:write']),extra('outsider','human',['claims:read','rounds:read','questions:read']),extra('neighbour','human',['sources:write'],[ELSEWHERE])],writerGrant=library.api.writerGrant!;
  const readerIds=principals.map(entry=>entry.principal.id).filter(id=>id!=='synthetic-outsider'),api=await createKnowledgeApi({...library.api,principals,port:0,sourceReaderIds:readerIds}),server:Server=await api.listen(),address=server.address();
  assert.ok(address&&typeof address!=='string');
  const send:Library['send']=async(who,name,body,key=randomUUID(),space=spaceId)=>{
    const response=await fetch(`http://127.0.0.1:${(address as {port:number}).port}/api/v2/projects/${projectId}/spaces/${space}/knowledge${V2_PORTS[name].path}`,{method:'POST',
      headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json','idempotency-key':key},body:JSON.stringify(body)}),answer:any=await response.json();
    return {status:response.status,data:response.ok?EnvelopeV2Schema(V2_PORTS[name].result).parse(answer).data:null,code:answer.code};};
  const good=async(answer:ReturnType<Library['send']>)=>{const {status,data,code}=await answer;assert.equal(status,200,code);return data;};
  const context=(who:string):CapabilityContext=>{const entry=principals.find(item=>item.tokenSha256===tokenSha256(tokens[who]!))!;return {scope,principal:entry.principal,purpose,authorization:entry.capabilities};};
  try{await run({pool,writerGrant,clock,real,api,context,send,
    hand:async(text,{who='person',publisher='合成周刊',questionId=null,key,head,space}={})=>good(send(who,'putBack',{what:'source',title:'合成的标题',source:upsert(text,publisher,head),features:{},questionId,leaseId:null},key,space)),
    ask:async(text='合成的问题？',over={})=>(await good(send('person','putQuestion',{text,parent:null,about:[],from:'person',why:'synthetic',wrongClaim:null,...over}))).question.id,
    claims:async(who='person')=>(await good(send(who,'claims',{purpose,limit:200}))).claims,rounds:async(questionId,who='person')=>(await good(send(who,'rounds',{questionId,limit:100}))).rounds,left:async(questionId,who='person')=>(await good(send(who,'rounds',{questionId,limit:1}))).unfinished,
    port:(limits={})=>createPgRounds(pool,{writerGrant,now:()=>new Date(clock.at),realNow:()=>real.at,rules:{...DEFAULT_RULES,limits:{...DEFAULT_RULES.limits,...limits}}}),
    keep:(text,who=context('person'))=>createPgLibrarySources(pool,{writerGrant,readerIds}).put(who,{title:'合成',source:upsert(text,'合成周刊'),features:{},questionId:null,leaseId:null},randomUUID(),()=>undefined)});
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
const spotsOf=(map:DriverMap)=>map.nodes.slice(1).map(({name,kind,layer})=>[name,kind,layer]);
dbTest('the arrows of a source are placed under the topic somebody asked before it is through, and two that no name brings together meet there',{timeout:90_000},async()=>{
  const script=scripted();await withLibrary(script,async({hand,ask,claims,rounds,api,pool,send,clock,context,writerGrant})=>{
    const topic=await ask('什么在拖慢青石国的新码头？',{about:[{name:'青石国的新码头',pageRef:null}]}),under=await ask('吊机的事？',{parent:await ask('码头上的设备呢？',{parent:topic}),from:'unknown'}),other=await ask('什么在推着电动渡轮？');
    const map=async():Promise<DriverMap>=>(await send('person','map',{questionId:topic})).data,rows=async(topicId=topic)=>(await pool.query<{from:string;question_id:string;placement:PlacedRow}>(`SELECT c.draft#>>'{drives,from,name}' AS from,p.question_id,p.placement FROM ccl_knowledge_placements p JOIN ccl_knowledge_claims c ON c.id=p.claim_id AND c.version=p.claim_version WHERE p.question_id=$1 ORDER BY p.seq`,[topicId])).rows;
    const settle=async(...given:Parameters<Library['hand']>)=>{const got=await hand(...given);await api.rounds!.idle();clock.at+=1000;return (await pool.query('SELECT state,done_parts,to_place,failures FROM ccl_knowledge_digest_jobs WHERE id=$1',[got.job!.id])).rows[0];};
    const done={state:'done',done_parts:1,to_place:false,failures:0};Object.assign(script.spots,{吊机坏了:{cause:'吊机坏了',what:'装不了船'},焊工返乡:{cause:'缺焊工'},新码头用钢:{lands:false,where:null,what:null},缺图纸:{},潮位不够:{what:'停了 9 天'},浪太大:{where:'西湾'}});script.turnedDown.add('缺图纸').add('浪太大');
    assert.deepEqual(await settle('箭头：吊机坏了→东湾码头二期装船能力。',{questionId:under}),done);
    assert.deepEqual(script.seen.map(({step,model})=>[step,model]),[['read',SMALL],['propose',LARGE],['review',SMALL],['recheck',LARGE],['place',SMALL],['checkPlaces',LARGE]]);assert.equal(new Set(script.seen.map(({operation})=>operation)).size,6);
    assert.deepEqual((await rounds(topic))[0]!.spent.modelCalls,{state:'known',value:6});
    const by={principalId:'library-writer',kind:'agent',model:SMALL},reviewedBy={principalId:'library-reviewer',kind:'agent',model:LARGE},[first]=await claims();
    assert.deepEqual(await rows(),[{from:'吊机坏了',question_id:topic,placement:{claim:{id:first!.id,version:first!.version},questionId:topic,lands:true,where:'东湾',spot:false,called:null,what:'装不了船',cause:'吊机坏了',sure:true,by,reviewedBy,wrong:null}}],'under the topmost question that a person asked, not the nearest');
    // Fetched for nothing in particular, it goes under what people most want to hear.
    await settle('箭头：焊工返乡→东湾新泊位开工时间。\n\n箭头：新码头用钢→全国钢价。\n\n箭头：缺图纸→东湾会审。\n\n箭头：潮位不够→东湾进港。\n\n箭头：浪太大→西湾靠泊。');
    assert.deepEqual([(await rows()).slice(1).map(({from,placement:{lands,wrong}})=>[from,lands,wrong]).sort(),script.known],[[['新码头用钢',false,null],['焊工返乡',true,null],['缺图纸',true,'合成的不对'],['浪太大',true,'合成的不对']].sort(),[[],['东湾']]]);
    const shown=await map();assert.deepEqual([spotsOf(shown),shown.edges.map(({to,what})=>[to,what]),shown.unplaced.length],[[['东湾','place',1],['吊机坏了','thing',2],['焊工返乡','thing',2]],[['place:东湾','装不了船'],['place:东湾','合成的事']],3]);assert.equal((await claims()).length,6);
    const notes=async()=>(await pool.query(`SELECT note->>'text' AS text FROM ccl_knowledge_digest_notes WHERE note->>'kind'='not_placed' ORDER BY seq`)).rows.map(({text})=>text);assert.deepEqual(await notes(),['这几个数，判断里没有：9 天']);
    // What came in for another topic is asked about under that one, and so is what came in for none. The next source of its own asks once more about those that came to nothing.
    await settle('箭头：油价涨了→渡轮换电池。',{questionId:other});assert.deepEqual([(await rows()).length,(await rows(other)).some(({from})=>from==='吊机坏了'||from==='油价涨了')],[5,false]);assert.deepEqual([script.known.at(-1),script.seen.at(-1)!.step],[[],'checkPlaces']);
    script.spots.潮位不够={what:'进不了港'};script.turnedDown.delete('缺图纸');await settle('箭头：焊机坏了→东湾新泊位。',{questionId:topic});const line={lands:true,where:'东湾',spot:false,called:null,what:'合成的事',cause:'合成的缘故',sure:true},no='合成的不对';
    assert.deepEqual([Object.keys(script.tried.at(-1)!)[0],script.tried.at(-1)],['焊机坏了',{焊机坏了:null,潮位不够:{said:{...line,what:'停了 9 天'},why:'这几个数，判断里没有：9 天'},缺图纸:{said:line,why:no},浪太大:{said:{...line,where:'西湾'},why:no}}],'what is new goes first, and the others with what was said of them');
    assert.deepEqual([(await rows()).slice(5).map(({from,placement})=>[from,placement.wrong]).sort(),(await map()).nodes.filter(({layer})=>layer===2).map(({name})=>name).sort(),script.known.at(-1)],[[['潮位不够',null],['缺图纸',null],['浪太大',no]].sort(),['吊机坏了','焊工返乡','潮位不够','缺图纸'].sort(),['东湾']],'the second row counts, and the first one stays');
    // Two times is all, right or wrong.
    script.turnedDown.clear();script.spots.焊机坏了={};await settle('事实：合成的闲话。',{questionId:topic});assert.deepEqual([Object.keys(script.tried.at(-1)!),(await rows()).length],[['焊机坏了'],9]);
    const asked=script.seen.length;await settle('事实：合成的另一句闲话。',{questionId:topic});assert.deepEqual([script.seen.slice(asked).map(({step})=>step),(await map()).unplaced.length],[['read','propose','review'],1],'and what came in for the ferries is no loose end here');
    // Nobody else writes here, and not even whoever may write changes a row that is there.
    const asWriter=async(statement:string)=>{const client=await pool.connect();try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,context('writer').scope.projectId,writerGrant);await client.query(statement);}finally{await client.query('ROLLBACK');client.release();}};
    const again=`INSERT INTO ccl_knowledge_placements(project_id,space_id,at,claim_id,claim_version,question_id,placement) SELECT project_id,space_id,at,claim_id,claim_version,question_id,placement FROM ccl_knowledge_placements LIMIT 1`;
    await asWriter(again);await assert.rejects(pool.query(again),/KNOWLEDGE_WRITER_REVOKED/);
    for(const change of [`UPDATE ccl_knowledge_placements SET question_id='x'`,'DELETE FROM ccl_knowledge_placements']){await assert.rejects(asWriter(change),/changes append only/);await assert.rejects(pool.query(change));}assert.equal((await rows()).length,9);
  });
});
dbTest('without a model to place them the claims are in all the same, and the arrows are placed as soon as one can be asked again',{timeout:90_000},async()=>{
  let away:string|null='MODEL_RATE_LIMITED';const script=scripted((step,text)=>{if(step==='place'&&(away||/大雪|冰雹/.test(text)))throw new ProviderOutputError((away??'PROVIDER_OUTPUT_INVALID') as 'MODEL_RATE_LIMITED','synthetic',{cost:COST,modelReturned:null,requestId:null});});
  await withLibrary(script,async({hand,ask,claims,api,pool,send,clock})=>{
    const topic=await ask('什么在拖慢青石国的新码头？',{about:[{name:'青石国的新码头',pageRef:null}]}),shown=async()=>spotsOf((await send('person','map',{questionId:topic})).data),job=async(id:string)=>(await pool.query('SELECT state,done_parts,to_place,failures,reason FROM ccl_knowledge_digest_jobs WHERE id=$1',[id])).rows[0];
    const noted=async(from:string)=>(await pool.query(`SELECT 1 FROM ccl_knowledge_digest_notes n JOIN ccl_knowledge_claims c ON c.id=n.note#>>'{detail,claim,id}' WHERE n.note->>'text'='整份答话不能用' AND c.draft#>>'{drives,from,name}'=$1`,[from])).rows.length;
    Object.assign(script.spots,{吊机坏了:{},焊工返乡:{},浓雾:{where:'西湾'},断电:{where:'北湾'}});const first=(await hand('箭头：吊机坏了→东湾码头二期装船能力。\n\n箭头：贷款贵→青石国的新码头。',{questionId:topic})).job!.id;await api.rounds!.idle();
    assert.deepEqual([(await claims()).length,await shown(),await job(first)],[2,[['贷款贵','thing',1]],{state:'queued',done_parts:1,to_place:true,failures:0,reason:'MODEL_RATE_LIMITED: synthetic'}],'by their names, as ever');
    away=null;const second=(await hand('箭头：焊工返乡→东湾新泊位开工时间。',{questionId:topic})).job!.id;await api.rounds!.idle();clock.at+=1000;
    assert.deepEqual([await shown(),await job(first),(await job(second)).state],[[['贷款贵','thing',1],['东湾','place',1],['吊机坏了','thing',2],['焊工返乡','thing',2]],{state:'done',done_parts:1,to_place:false,failures:0,reason:null},'done']);
    assert.deepEqual(script.seen.map(({step})=>step),['read','propose','review','recheck','place','place','checkPlaces','read','propose','review','recheck','place','checkPlaces'],'nothing is read twice');
    // An answer that is no good is tried once more. Then the source is through, and its arrow has been asked about once.
    away='PROVIDER_OUTPUT_INVALID';const third=(await hand('箭头：浓雾→西湾靠泊。',{questionId:topic})).job!.id;await api.rounds!.idle();
    assert.deepEqual([await job(third),(await claims()).length,(await shown()).length,await noted('浓雾')],[{state:'done',done_parts:1,to_place:false,failures:0,reason:null},4,4,1]);assert.deepEqual(script.seen.slice(-2).map(({step})=>step),['place','place']);
    away=null;await hand('事实：合成的闲话。',{questionId:topic});await api.rounds!.idle();assert.deepEqual((await shown()).filter(([,kind])=>kind==='place'),[['东湾','place',1],['西湾','place',1]]);
    // One arrow that spoils every answer it is in: with the next source it is asked about alone, and after that never again. What it was asked about with comes the time after.
    const settle=async(text:string,bad='大雪')=>{const from=script.tried.length,begun=script.seen.length;await hand(text,{questionId:topic});await api.rounds!.idle();return [script.seen.slice(begun).filter(({step})=>step==='place').length,script.tried.slice(from).map(asked=>Object.keys(asked)),await noted(bad)];};
    assert.deepEqual([await settle('箭头：大雪→北湾靠泊。'),await settle('箭头：断电→北湾装船。'),await settle('事实：合成的又一句闲话。'),await settle('事实：合成的第三句闲话。')],[[2,[],1],[2,[],2],[1,[['断电']],2],[0,[],2]]);
    assert.deepEqual((await shown()).filter(([,kind])=>kind==='place').map(([name])=>name).sort(),['东湾','北湾','西湾'].sort());
    // Four in one source, and one of them bad: the three others all land, each source asks two times at most, and only the bad one is given up.
    Object.assign(script.spots,{涨潮:{where:'南湾'},退潮:{where:'南湾'},起雾:{where:'南湾'}});const four=[await settle('箭头：涨潮→南湾靠泊。\n\n箭头：退潮→南湾离泊。\n\n箭头：冰雹→南湾装船。\n\n箭头：起雾→南湾调度。','冰雹')];
    for(const index of [4,5,6,7])four.push(await settle(`事实：合成的第 ${index} 句闲话。`,'冰雹'));
    assert.deepEqual(four,[[2,[],1],[1,[['退潮','涨潮','起雾']],1],[2,[],2],[0,[],2],[0,[],2]]);assert.deepEqual([await noted('起雾'),await noted('涨潮')],[1,0]);
    const seen=(await send('person','map',{questionId:topic})).data as DriverMap;assert.equal(seen.edges.filter(edge=>edge.to==='place:南湾').length,3);
  });
});
dbTest('an arrow that no model ever answers about does not keep the ones beside it waiting, and models that are out of order cost none its chance',{timeout:90_000},async()=>{
  let away=false;const script=scripted((step,text)=>{if(step==='place'&&(away||text.includes('冰雹')))throw new ProviderOutputError('MODEL_CALL_STOPPED','synthetic',{cost:COST,modelReturned:null,requestId:null});});
  await withLibrary(script,async({hand,ask,api,pool,clock})=>{
    const topic=await ask('什么在拖慢青石国的新码头？',{about:[{name:'青石国的新码头',pageRef:null}]});Object.assign(script.spots,{涨潮:{},退潮:{},起雾:{}});
    const silent=async()=>(await pool.query<{from:string}>(`SELECT c.draft#>>'{drives,from,name}' AS from FROM ccl_knowledge_digest_notes n JOIN ccl_knowledge_claims c ON c.id=n.note#>>'{detail,claim,id}' WHERE n.note->>'text'='问了，没等到答话' ORDER BY n.seq`)).rows.map(row=>row.from);
    const placed=async()=>(await pool.query<{from:string}>(`SELECT c.draft#>>'{drives,from,name}' AS from FROM ccl_knowledge_placements p JOIN ccl_knowledge_claims c ON c.id=p.claim_id AND c.version=p.claim_version`)).rows.map(row=>row.from).sort();
    const settle=async(text:string)=>{const begun=script.seen.length;await hand(text,{questionId:topic});await api.rounds!.idle();clock.at+=1000;return script.seen.slice(begun).filter(({step})=>step==='place').length;};
    away=true;assert.deepEqual([await settle('箭头：涨潮→南湾靠泊。\n\n箭头：退潮→南湾离泊。\n\n箭头：冰雹→南湾装船。\n\n箭头：起雾→南湾调度。'),await silent(),await placed()],[2,[],[]],'nobody is to blame');away=false;
    const calls:number[]=[];for(let index=0;index<8;index++)calls.push(await settle(`事实：合成的第 ${index} 句闲话。`));
    assert.deepEqual(await placed(),['涨潮','退潮','起雾'].sort());assert.equal((await silent()).filter(name=>name==='冰雹').length,2,'asked about alone at the end, and given up');assert.ok(calls.every(count=>count<=2)&&calls.at(-1)===0,String(calls));
  });
});
dbTest('only the attempt that has the placing now writes it down, no kind of model checks itself, and no row is seen from another space',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,pool,writerGrant,clock})=>{
    const store=port(),here={person:context('person'),writer:context('writer')},there={person:elsewhere(here.person),writer:elsewhere(here.writer)},questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(clock.at)}),end=(name:string)=>({name,pageRef:null});let sources=0;
    const topicOf=async(side:typeof here)=>(await questions.put(side.person,{text:'什么在拖慢青石国的新码头？',parent:null,about:[end('青石国的新码头')],from:'person',why:'synthetic',wrongClaim:null},null)).question.id,job=async()=>(await pool.query('SELECT state,to_place,failures FROM ccl_knowledge_digest_jobs ORDER BY seq DESC LIMIT 1')).rows[0];
    const begun=async(side:typeof here,from:string)=>{const sourceRef=await keep(`合成的由头 ${++sources}`,side.person);await store.enqueue(side.person,{sourceRef,questionId:null,leaseId:null});const task=(await store.next(side.writer))!;
      const draft=factFrom(side.writer,sourceRef,`${from}，拦着东湾`,{kind:'drives',drives:{from:end(from),to:end(`${from}的那一头`),direction:'holds_back',weight:2,statedIn:[{sourceRef,passage:'p1'}]}});
      const left=await store.finish(side.writer,task,{...DONE,submissions:[{id:'n1',made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}}]});return {task,left:left!};};
    const row=({left:{topic,arrows:[first]}}:Awaited<ReturnType<typeof begun>>,checker=LARGE):PlacedRow=>({claim:{id:first!.claim.id,version:first!.claim.version},questionId:topic.id,lands:true,where:'东湾',spot:false,called:null,what:'合成的事',cause:'合成的缘故',sure:true,by:{principalId:'library-writer',kind:'agent',model:SMALL},reviewedBy:{principalId:'library-reviewer',kind:'agent',model:checker},wrong:null});
    const taken=(error:{code?:string})=>error.code==='DIGEST_PART_TAKEN',kept=async(side:typeof here,questionId:string)=>(await createPgMap(pool).history(side.person,{questionId})).places.map(({at})=>Date.parse(at)-T0);
    const mine=await topicOf(here),theirs=await topicOf(there),one=await begun(here,'吊机坏了');assert.deepEqual([one.left.topic.id,await job()],[mine,{state:'running',to_place:true,failures:0}]);
    await store.giveBack(here.writer,one.task,'again','SYNTHETIC: synthetic');await assert.rejects(store.place(here.writer,one.task,{rows:[row(one)],notes:[]}),taken);
    // It comes back with nothing to read, and what is left to place is worked out anew.
    const again=(await store.next(here.writer))!;assert.deepEqual([again.job,again.part],[one.task.job,1]);
    const left=await store.finish(here.writer,again,DONE);assert.deepEqual(left!.arrows.map(({claim})=>claim.id),[one.left.arrows[0]!.claim.id]);clock.at-=1000;await store.place(here.writer,again,{rows:[row(one)],notes:[]});await assert.rejects(store.place(here.writer,again,{rows:[row(one)],notes:[]}),taken);
    assert.deepEqual([await kept(here,mine),await kept(there,mine),await kept(there,theirs)],[[0],[],[]],'a clock that was set back dates nothing before what is there');
    // Nor before the last placing, neither the next claims nor where they land.
    clock.at+=6000;const ahead=await begun(here,'吊臂断了');clock.at+=500;await store.place(here.writer,ahead.task,{rows:[row(ahead)],notes:[]});clock.at-=4500;const behind=await begun(here,'缆绳断了');await store.place(here.writer,behind.task,{rows:[row(behind)],notes:[]});clock.at-=1000;
    assert.deepEqual([await kept(here,mine),Date.parse(behind.left.arrows[0]!.claim.times.learned)-T0,(await pool.query('SELECT max(at) AS at FROM ccl_knowledge_claim_changes')).rows[0].at.getTime()-T0],[[0,5500,5500],5500,5500]);
    const other=await begun(there,'焊工返乡');assert.deepEqual([other.left.topic.id,other.left.arrows.length,other.left.known],[theirs,1,[]],'the arrow next door is none of theirs');
    await store.place(there.writer,other.task,{rows:[row(other,SMALL)],notes:[]});assert.deepEqual([await kept(there,theirs),(await pool.query(`SELECT note->>'kind' AS kind,note->>'text' AS text FROM ccl_knowledge_digest_notes`)).rows],[[],[{kind:'not_placed',text:'归位的和审的是同一家，不收'}]]);
    const lax=createPgRounds(pool,{writerGrant,now:()=>new Date(clock.at),sameModelSpaces:[ELSEWHERE]}),third=await begun(there,'缺图纸');assert.equal(third.left.arrows.length,2,'the one that was refused is asked about again');
    await lax.place(there.writer,third.task,{rows:[row(third,SMALL)],notes:[]});assert.deepEqual([(await kept(there,theirs)).length,(await kept(here,mine)).length],[1,3]);
    // Whoever dies while placing loses no source over it.
    const last=await begun(here,'浓雾');await store.alone(here.person.scope,async()=>{assert.deepEqual(await job(),{state:'queued',to_place:true,failures:1});assert.ok(await store.finish(here.writer,(await store.next(here.writer))!,DONE));});
    await store.alone(here.person.scope,async()=>{assert.deepEqual(await job(),{state:'done',to_place:false,failures:2});});
    // Only an answer that was of no use says something of the arrows. A process that ended, a command that failed and a bad answer about the text itself do not.
    let count=0;for(const [reason,spoiled] of [['PROVIDER_OUTPUT_INVALID: synthetic',true],['PROVIDER_OUTPUT_TRUNCATED: synthetic',true],['MODEL_COMMAND_FAILED: synthetic',false],[null,false]] as const){const {task,left}=await begun(here,`合成的 ${++count} 号缘故`);assert.equal(left.again,false);
      if(reason)await store.giveBack(here.writer,task,'again',reason);const next=async()=>{const task=(await store.next(here.writer))!;assert.equal((await store.finish(here.writer,task,DONE))!.again,spoiled,reason??'the process ended');await store.place(here.writer,task,{rows:[],notes:[]});};
      if(reason)await next();else await store.alone(here.person.scope,next);}
    // After no answer at all the sources of a space take turns at which half they ask about, whatever is handed in next door in between.
    const halves:unknown[]=[];for(const reason of ['MODEL_CALL_STOPPED','MODEL_COMMAND_FAILED','MODEL_CALL_STOPPED','MODEL_RATE_LIMITED','PROVIDER_OUTPUT_INVALID'] as const){const {task}=await begun(here,`没等到的 ${++count} 号缘故`);await begun(there,`隔壁的 ${count} 号缘故`);await store.giveBack(here.writer,task,'again',`${reason}: synthetic`);
      const again=(await store.next(here.writer))!,left=(await store.finish(here.writer,again,DONE))!;halves.push([left.again,left.unanswered??null]);await store.place(here.writer,again,{rows:[],notes:[]});}
    assert.deepEqual(halves.map(item=>(item as unknown[])[0]),[false,false,false,false,true]);const [first1,second1,third1,...none]=halves.map(item=>(item as unknown[])[1]);assert.deepEqual([[first1,second1].sort(),third1,none],[['back','front'],first1,[null,null]]);
    const read=await keep('合成的坏答话',here.person);await store.enqueue(here.person,{sourceRef:read,questionId:null,leaseId:null});await store.giveBack(here.writer,(await store.next(here.writer))!,'again','PROVIDER_OUTPUT_INVALID: synthetic');assert.equal((await store.finish(here.writer,(await store.next(here.writer))!,DONE))!.again,false);
    assert.deepEqual(last.left.known.map(({where})=>where),['东湾','东湾','东湾']);
  });
});
/** What a question comes down to: it leans on so many of the claims that were shown, and the columns name the first two. Those about 临海省 lead, whatever number they have. */
const comesDown=(answer:string|null,{claims,withColumns}:ConclusionAsked,most=1):ConclusionWritten=>{
  const about=({claim}:ConclusionAsked['claims'][number])=>claim.text.startsWith('临海省')?0:1,numbers=[...claims].sort((a,b)=>about(a)-about(b)).map(({n})=>n);
  return answer===null?{answer,because:[],columns:[],nearest:numbers.slice(0,3)}:{answer,because:numbers.slice(0,most),nearest:[],columns:withColumns&&numbers.length>1?numbers.slice(0,2).map((n,index)=>({title:['拖晚了','照样在建'][index]!,note:'合成的一句',claims:[{n,short:'合成的短话'}]})):[]};};
dbTest('a round at its end says what the question of a person comes down to and then the small one, and asks nobody again while nothing new is under them',{timeout:90_000},async()=>{
  let look=async()=>{},down=false;const script=scripted(step=>{if(down&&step==='conclude')throw new ProviderOutputError('MODEL_RATE_LIMITED','synthetic',{cost:COST,modelReturned:null,requestId:null});return step==='conclude'?look():undefined;});
  await withLibrary(script,async({hand,ask,claims,rounds,api,pool,send,clock})=>{
    const topic=await ask('缺焊工是不是在拖慢青石国的新码头？',{about:[{name:'青石国的新码头',pageRef:null}]}),small=await ask('临海省的焊工够不够？',{parent:topic,from:'unknown'}),steps:unknown[]=[];look=async()=>{steps.push((await rounds(topic)).at(-1)!.step);};
    const settle=async(...given:Parameters<Library['hand']>)=>{const from=script.seen.length;await hand(...given);await api.rounds!.idle();clock.at+=1000;return script.seen.slice(from).filter(({step})=>/onclu/.test(step)).map(({step,lane})=>`${step} ${lane}`);};
    const read=async(asOf?:string,...questionIds:string[]):Promise<Conclusion[]>=>(await send('person','conclusions',{questionIds:questionIds.length?questionIds:[topic],...asOf?{asOf}:{}})).data.conclusions,notes=async()=>(await pool.query(`SELECT note->>'text' AS text FROM ccl_knowledge_digest_notes WHERE note->>'kind'='not_concluded' ORDER BY seq`)).rows.map(row=>row.text);
    script.answers.conclude=asked=>comesDown(asked.withColumns?'有些地方是。':'不够。',asked);
    assert.deepEqual(await settle('事实：临海省缺焊工。\n\n事实：东湾照样开工。',{questionId:small}),['conclude person','checkConclusion person','conclude self','checkConclusion self'],'first what somebody asked');
    assert.deepEqual([script.seen.slice(0,3).map(({step})=>step),new Set(script.seen.map(({operation})=>operation)).size,(await rounds(topic)).map(({spent})=>spent.modelCalls),steps],[['read','propose','review'],7,[{state:'known',value:7}],['write','write']]);
    assert.deepEqual(script.weighed.map(({question,withColumns,claims,before})=>[question,withColumns,claims.map(({claim})=>claim.text),before]),[[{text:'缺焊工是不是在拖慢青石国的新码头？',about:['青石国的新码头'],wondered:false},true,['临海省缺焊工','东湾照样开工'],null],[{text:'临海省的焊工够不够？',about:[],wondered:true},false,['临海省缺焊工','东湾照样开工'],null]]);
    const [late,busy]=(await claims()).map(({id,version})=>({id,version})),by={principalId:'library-writer',kind:'agent',model:LARGE},reviewedBy={principalId:'library-reviewer',kind:'agent',model:SMALL},at=new Date(T0).toISOString(),shared={because:[late],nearest:[],round:1,by,reviewedBy,at,confidence:'low',needsReview:false,previous:null,newBecause:[]};
    const first={...shared,questionId:topic,text:'有些地方是。',columns:[{title:'拖晚了',note:'合成的一句',claims:[{claim:late,short:'合成的短话',contested:false}]},{title:'照样在建',note:'合成的一句',claims:[{claim:busy,short:'合成的短话',contested:false}]}]};
    assert.deepEqual(await read(undefined,small,randomUUID(),topic),[{...shared,questionId:small,text:'不够。',columns:[]},first]);
    // More behind the same words is no news. What came in for none may belong to the topic, but not to the small one; and an answer that is the same as before adds no row, and is not asked for again either.
    assert.deepEqual([await settle('同样：临海省缺焊工。',{publisher:'合成日报'}),(await claims())[2]!.independent],[[],2]);
    assert.deepEqual([await settle('事实：海风公司不急。'),await notes()],[['conclude person','checkConclusion person'],['和上一版一样，不添行']]);assert.deepEqual([await settle('同样：东湾照样开工。',{publisher:'合成日报'}),(await read())[0]!.round],[[],1]);
    // Once a claim it leans on is another one, it says so until somebody can write it anew. Then it comes with what it said before and with what is new under it.
    down=true;assert.deepEqual([await settle('不对：临海省缺焊工｜临海省不缺焊工了。',{questionId:small}),(await read(undefined,topic,small)).map(({text,needsReview})=>[text,needsReview])],[['conclude person'],[['有些地方是。',true],['不够。',true]]]);
    down=false;const then=new Date(clock.at).toISOString();script.answers.conclude=asked=>comesDown(asked.withColumns?'看不出来在拖。':'够了。',asked,3);clock.at+=1000;
    assert.deepEqual(await settle('事实：一句闲话。'),['conclude person','checkConclusion person','conclude self','checkConclusion self'],'both are due, whatever the source is about');
    assert.deepEqual(script.weighed.at(-2)!.before,{text:'有些地方是。',columns:[{title:'拖晚了',note:'合成的一句'},{title:'照样在建',note:'合成的一句'}],fell:true});
    const [now]=await read(),said=new Map((await claims()).map(({id,version,text,state})=>[`${id}/${version}`,`${text} ${state}`])),words=(refs:readonly ClaimRef[])=>refs.map(({id,version})=>said.get(`${id}/${version}`));
    assert.deepEqual([now!.text,now!.needsReview,now!.confidence,now!.previous,words(now!.because),words(now!.newBecause),now!.columns.map(({claims})=>claims.map(({contested})=>contested)),now!.round],['看不出来在拖。',false,'low',{text:'有些地方是。',because:[late],round:1,at},['临海省不缺焊工了 contested','临海省缺焊工 contested','海风公司不急 standing'],['临海省不缺焊工了 contested','海风公司不急 standing'],[[true],[true]],6]);
    assert.deepEqual([(await read(then))[0]!.text,(await read(then))[0]!.needsReview,await read(at),await read(new Date(T0-1).toISOString())],['有些地方是。',true,[first],[]],'as it stood then');
    // One piece that does not hold goes by itself, and nobody is asked again over it.
    script.answers.against=/^第 1 栏里 \d+ 号的短说法$/;script.answers.conclude=asked=>comesDown(asked.withColumns?'又换了一句。':'够了。',asked,3);clock.at+=1000;assert.deepEqual((await settle('事实：又一句闲话。')).slice(0,4),['conclude person','checkConclusion person','conclude person','checkConclusion person']);
    const [less]=await read();assert.deepEqual([less!.text,less!.columns.map(({title,claims})=>[title,claims.map(({short})=>short)])],['又换了一句。',[['拖晚了',[null]],['照样在建',['合成的短话']]]]);
    assert.deepEqual((await pool.query(`SELECT note FROM ccl_knowledge_digest_notes WHERE note->>'kind'='conclusion_cut'`)).rows.map(({note})=>[note.text.replace(/\d+ 号/,'几号'),note.detail]),[['第 1 栏里 几号的短说法不要了：合成的不行',{question:topic,said:'合成的短话'}]]);assert.deepEqual(await settle('同样：又一句闲话。',{publisher:'合成日报'}),[]);
  });
});
/** What a topic is put together to: one step out of the first claims of two sources, and a sentence that leans on both. The one that was there before is what it takes the place of. */
const sideBySideTo=(text:string,{claims,earlier}:JoinAsked):JoinWritten=>{const of=(claim:Claim)=>claim.supports[0]!.sourceRef.objectId,[one]=claims,two=claims.find(({claim})=>of(claim)!==of(one!.claim))!,because=[one!.n,two.n];
  return {things:[{name:'缺人',note:'合成的一句',from:[one!.n]},{name:'码头晚了',note:null,from:[]}],lines:[{from:'缺人',to:'码头晚了',direction:'pushes',because,said:false}],sentences:[{place:1,text,because,inferred:'合成的推的一环',careful:null,fallsIf:'合成的反例',old:earlier[0]?.label??null}]};};
const threeFacts=(where:string)=>['缺焊工','吊机坏了','开工晚了'].map(what=>`事实：${where}${what}。`).join('\n\n');
dbTest('once a topic has enough out of two sources a round puts it together first, says then what it comes down to, and does neither again while nothing new is under it',{timeout:90_000},async()=>{
  const script=scripted();script.answers.conclude=asked=>comesDown('有些地方是。',asked);script.answers.join=asked=>sideBySideTo('几处缺的是同一批人',asked);
  await withLibrary(script,async({hand,ask,claims,rounds,api,send,clock,pool})=>{
    const topic=await ask('什么在拖慢青石国的新码头？'),small=await ask('临海省的焊工够不够？',{parent:topic,from:'unknown'}),settle=async(...given:Parameters<Library['hand']>)=>{const from=script.seen.length;clock.at+=1000;await hand(...given);await api.rounds!.idle();return script.seen.slice(from).filter(({step})=>/onclu|oin/.test(step)).map(({step,lane})=>`${step} ${lane}`);};
    const chains=async(who='person',over:object={})=>(await send(who,'chains',{questionIds:[topic,small],...over})).data.chains as Chain[],both=['join person','checkJoin person','conclude person','checkConclusion person'],joined=async()=>(await claims()).filter(({kind,replacedBy})=>kind==='explanation'&&!replacedBy);
    assert.deepEqual([await settle(threeFacts('临海省'),{questionId:topic}),await chains()],[['conclude person','checkConclusion person'],[]],'three claims, all out of one source');
    assert.deepEqual(await settle(threeFacts('东湾'),{questionId:topic,publisher:'合成日报'}),both);const then=new Date(clock.at).toISOString();
    // The sentence is a claim like any other: it came through the gate, it leans on two sources, and whoever writes the answer after it has it before them.
    const [sentence]=await joined(),[chain]=await chains(),facts=(await claims()).filter(({kind})=>kind==='fact').map(({id,version})=>({id,version}));
    assert.deepEqual([sentence!.text,sentence!.state,sentence!.independent,sentence!.confidence,sentence!.reasoning,sentence!.because.length,sentence!.supports,sentence!.reviewedBy!.model],['几处缺的是同一批人','standing',2,'low',{inferred:'合成的推的一环',careful:null,fallsIf:'合成的反例'},2,[],SMALL]);
    assert.deepEqual([script.weighed.at(-1)!.claims.length,script.weighed.at(-1)!.claims.at(-1)!.claim.id,(await rounds(topic)).at(-1)!.spent.modelCalls],[7,sentence!.id,{state:'known',value:7}]);
    assert.deepEqual([chain!.questionId,chain!.round,chain!.things.map(({id,name,note,from})=>[id,name,note,from.length]),chain!.lines,chain!.sentences,chain!.needsReview,chain!.by.model,chain!.reviewedBy!.model],[topic,2,[['t1','缺人','合成的一句',1],['t2','码头晚了',null,0]],
      [{from:'t1',to:'t2',direction:'pushes',because:[facts[0],facts[3]],said:false,weight:2}],[{id:sentence!.id,version:sentence!.version}],false,LARGE,SMALL]);
    assert.deepEqual([script.sideBySide[0]!.question,script.sideBySide[0]!.claims.map(({claim})=>claim.kind),script.sideBySide[0]!.earlier,script.sideBySide[0]!.before],[{text:'什么在拖慢青石国的新码头？',about:[]},Array(6).fill('fact'),[],null]);
    // The same said once more is no news, and neither is what came of it. Something new is: the sentence that was there is shown, and what is said now takes its place.
    assert.deepEqual([await settle('同样：东湾缺焊工。',{publisher:'合成晚报'}),(await chains()).length],[[],1]);script.answers.join=asked=>sideBySideTo('缺人的不止一处',asked);
    assert.deepEqual([await settle('事实：白沙市缺焊工。',{questionId:topic}),script.sideBySide.at(-1)!.claims.length,script.sideBySide.at(-1)!.earlier.map(({label,claim,fell})=>[label,claim.text,fell]),script.sideBySide.at(-1)!.before!.lines],[both,7,[['甲','几处缺的是同一批人',false]],[{from:'缺人',to:'码头晚了',direction:'pushes'}]]);
    const [now]=await joined();assert.deepEqual([(await joined()).length,now!.id,now!.text,now!.replaces?.why,(await chains())[0]!.sentences],[1,sentence!.id,'缺人的不止一处','has_changed',[{id:now!.id,version:now!.version}]]);
    assert.deepEqual([(await chains('person',{asOf:then}))[0]!.sentences,await chains('person',{asOf:new Date(T0).toISOString()})],[chain!.sentences,[]],'as it stood then');
    // Once a claim that a step leans on is another one, that is left out until somebody can put it together anew.
    script.answers.join=()=>{throw new ProviderOutputError('PROVIDER_OUTPUT_INVALID','synthetic',{cost:COST,modelReturned:null,requestId:null});};
    assert.deepEqual(await settle('不对：临海省缺焊工｜临海省不缺焊工了。',{questionId:topic}),['join person','conclude person','checkConclusion person'],'one that breaks off holds nothing up');
    const [less]=await chains();assert.deepEqual([less!.needsReview,less!.round],[true,4]);assert.deepEqual((await pool.query(`SELECT note->>'text' AS text FROM ccl_knowledge_digest_notes WHERE note->>'kind'='not_joined'`)).rows.map(({text})=>text),['没串成，下一圈再串：PROVIDER_OUTPUT_INVALID: synthetic']);
    // Whoever hears of the question but is no reader of the sources gets nothing, and whoever may not read claims is told so.
    assert.deepEqual([await chains('outsider'),(await send('feeder','chains',{questionIds:[topic]})).code,(await send('person','chains',{questionIds:[topic]},undefined,ELSEWHERE)).code],[[],'CAPABILITY_FORBIDDEN','SCOPE_FORBIDDEN']);
  });
});
/** A library with six claims out of two sources under one topic, and a round whose sources are through. */
const readyToJoin=async({port,context,keep,ask,pool,clock}:Library,limits:Partial<Rules['limits']>={})=>{
  const store=port(limits),person=context('person'),writer=context('writer'),topic=await ask();let made=0,kept=0;
  const facts=(sourceRef:KnowledgeRef,count:number):NamedSubmission[]=>Array.from({length:count},(_,index)=>{const draft=factFrom(writer,sourceRef,`合成的第 ${++made} 件事`);return {id:`n${index+1}`,made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}};});
  const digest=async(count:number)=>{clock.at+=1000;await store.enqueue(person,{sourceRef:await keep(`合成的由头 ${++kept}`),questionId:topic,leaseId:null});const task=(await store.next(writer))!;await store.finish(writer,task,{...DONE,submissions:facts(task.sourceRef,count)});return task;};
  /** Two sentences on the first two sources, and one step. */
  const joined=(task:JoinTask,over:Partial<NonNullable<Joined['row']>>={},texts=['合成的头一句','合成的第二句']):Joined=>{const by={principalId:'library-writer',kind:'agent' as const,model:LARGE},reviewedBy={principalId:'library-reviewer',kind:'agent' as const,model:SMALL},of=({supports:[cite]}:Claim)=>cite!.sourceRef.objectId,all=task.claims.map(({claim})=>claim),because=[all[0]!,all.find(claim=>of(claim)!==of(all[0]!))!].map(({id,version})=>({id,version}));
    const submissions=texts.map((text,index):NamedSubmission=>{const draft:WrittenClaim={text,kind:'explanation',reasoning:{inferred:null,careful:null,fallsIf:'合成的反例'},times:{happened:null,published:null,due:null},supports:[],opposes:[],because,angles:[],scope:null,replaces:null,proposedBy:by};return {id:`第 ${index+1} 句`,made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy};});
    return {submissions,notes:[],row:{questionId:topic,things:[{id:'t1',name:'甲',note:null,from:[]},{id:'t2',name:'乙',note:null,from:[]}],lines:[{from:'t1',to:'t2',direction:'pushes',because,said:false}],sentences:submissions.map(({made})=>made),by,reviewedBy,...over}};};
  const calls=async(task:Pick<DigestTask,'round'|'job'|'part'|'lane'>,count:number)=>{for(let call=0;call<count;call++)await (await store.begin(person.scope,task,{step:'read',model:'m'})).end({cost:COST,modelReturned:'m'});};
  const rows=async()=>(await pool.query(`SELECT round,failed,jsonb_array_length(chain->'sentences') AS sentences FROM ccl_knowledge_chains ORDER BY seq`)).rows.map(({round,failed,sentences})=>[round,failed,sentences]),notes=async()=>(await pool.query(`SELECT note->>'kind' AS kind,note->>'text' AS text FROM ccl_knowledge_digest_notes ORDER BY seq`)).rows.map(({kind,text})=>`${kind} ${text}`);
  return {store,person,writer,topic,digest,joined,calls,rows,notes};
};
dbTest('only whoever has the topic now hands in how it hangs together, a sentence that the gate turns away takes nothing else with it, and no kind of model checks itself',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{
    const {store,person,writer,topic,digest,joined,rows,notes}=await readyToJoin(library),{pool,writerGrant,claims,clock,context}=library;assert.equal(await store.toJoin(writer),null,'there is no round');
    await digest(3);assert.equal(await store.toJoin(writer),null,'nothing out of one source alone');while(await store.toConclude(writer).then(async due=>{if(due)await store.conclude(writer,due,{row:null,notes:[]});return due;}));await store.next(writer);
    await digest(3);const task=(await store.toJoin(writer))!;assert.deepEqual([task.question.id,task.lane,task.job,task.claims.length,await store.toJoin(writer)],[topic,'person',`conclusion:joining:${topic}`,6,null],'once in a round');
    await assert.rejects(store.join(writer,{...task,turn:randomUUID()},joined(task)),(error:{code?:string})=>error.code==='TURN_OVER');await assert.rejects(store.join(writer,{...task,round:task.round+1},joined(task)),(error:{code?:string})=>error.code==='ROUND_ENDED');
    // The second sentence leans on something that is not there.
    const given=joined(task),[good,bad]=given.submissions as [NamedSubmission,NamedSubmission],torn={...bad,draft:{...bad.draft,because:[{id:randomUUID(),version:randomUUID()}]}};clock.at+=1000;
    await store.join(writer,task,{...given,submissions:[good,{...torn,reviewedDraft:claimFingerprint(torn.draft,null)}]});assert.deepEqual([await rows(),(await claims()).filter(({kind})=>kind==='explanation').map(({text})=>text),(await notes()).at(-1)],[[[task.round,false,1]],['合成的头一句'],'refused 过不了入账那道门']);
    await assert.rejects(store.join(writer,task,joined(task)),(error:{code?:string})=>error.code==='TURN_OVER','it is done');
    // What one kind of model wrote its own kind does not check, unless the owner of the space lets it. That is written down as a try, so nobody asks for the same again.
    const alike=async(lax:boolean)=>{const own=lax?createPgRounds(pool,{writerGrant,now:()=>new Date(clock.at),sameModelSpaces:[person.scope.spaceId]}):store;while(await store.toConclude(writer).then(async due=>{if(due)await store.conclude(writer,due,{row:null,notes:[]});return due;}));await store.next(writer);await digest(1);const next=(await store.toJoin(writer))!;
      clock.at+=1000;await own.join(writer,next,joined(next,{reviewedBy:{principalId:'library-reviewer',kind:'agent',model:LARGE}},[]));return [(await rows()).at(-1),(await notes()).at(-1)];};
    assert.deepEqual([await alike(false),await alike(true)],[[[3,false,null],'not_joined 写的和审的是同一家，不收'],[[4,false,0],'same_family 串起来的和审的是同一家，这个分库准许']]);
    // Nobody else writes here, not even whoever may write changes a row, and it is not there from the space next door.
    const asWriter=async(statement:string)=>{const client=await pool.connect();try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,writer.scope.projectId,writerGrant);await client.query(statement);}finally{await client.query('ROLLBACK');client.release();}},again='INSERT INTO ccl_knowledge_chains(project_id,space_id,at,round,question_id,chain,failed,shown) SELECT project_id,space_id,at,round,question_id,chain,failed,shown FROM ccl_knowledge_chains LIMIT 1';
    await asWriter(again);await assert.rejects(pool.query(again),/KNOWLEDGE_WRITER_REVOKED/);for(const change of [`UPDATE ccl_knowledge_chains SET question_id='x'`,'DELETE FROM ccl_knowledge_chains']){await assert.rejects(asWriter(change),/changes append only/);await assert.rejects(pool.query(change));}
    const history=createPgChains(pool);assert.deepEqual([(await history.history(person,{questionIds:[topic]})).rows.get(topic)!.length,(await history.history(elsewhere(person),{questionIds:[topic]})).rows.size,(await history.history(context('outsider'),{questionIds:[topic]})).rows.size],[2,0,0]);
  });
});
dbTest('putting a topic together keeps to the calls of the round, is given out again after a stop, and waits for something new after two tries that broke off',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{
    const {store,writer,digest,joined,calls,rows}=await readyToJoin(library,{modelCallsPerRound:30,modelCallsPerDay:1000,roundsPerDay:100}),{port,clock}=library,broke:Joined={row:null,submissions:[],notes:[],failed:true};
    const through=async()=>{while(await store.toConclude(writer).then(async due=>{if(due)await store.conclude(writer,due,{row:null,notes:[]});return due;}));await store.next(writer);};
    // Four calls for this and eight for two sentences have to be left; and a round that could never have them all has none of it.
    await digest(3);const second=await digest(3);await calls(second,19);assert.equal(await store.toJoin(writer),null);await through();
    await calls(await digest(1),16);assert.equal(await port({modelCallsPerRound:11,modelCallsPerDay:1000,roundsPerDay:100}).toJoin(writer),null);
    const first=(await store.toJoin(writer))!;assert.equal(first.attempt,1);await calls(first,2);await store.join(writer,first,{...broke,unasked:true},true);
    // The service that was stopped still asks for a next source. The round has to be there for whoever comes next.
    const open=async()=>(await library.pool.query('SELECT 1 FROM ccl_knowledge_rounds WHERE round=$1 AND ended_at IS NULL',[first.round])).rowCount;assert.deepEqual([await store.next(writer),await open()],[null,1]);let again!:JoinTask;await store.alone(writer.scope,async()=>{again=(await store.toJoin(writer))!;});assert.deepEqual([again.round,again.attempt,again.turn===first.turn,await rows()],[first.round,3,false,[]],'a stop is no try');
    await store.join(writer,again,broke);await through();const due=async(spent=0)=>{clock.at+=1000;await calls(await digest(0),spent);return store.toJoin(writer);};
    const once=(await due(18))!;await store.join(writer,once,{...broke,unasked:true});assert.equal((await rows()).length,1,'and neither is one where nobody could be asked');await through();
    const twice=(await due())!;await store.join(writer,twice,broke);await through();assert.deepEqual([(await rows()).map(([,failed])=>failed),await due()],[[true,true],null]);await through();
    await digest(1);const last=(await store.toJoin(writer))!;clock.at+=1000;await store.join(writer,last,joined(last));await through();assert.deepEqual([(await rows()).length,await due()],[3,null],'what came out of it is nothing new');
  });
});
dbTest('a process that dies over a topic has had a try at it, so nobody goes on dying over the same claims, and the last calls of a day go to the sentence',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{
    const {store,writer,topic,digest,joined,rows,notes,calls}=await readyToJoin(library,{modelCallsPerDay:1000,roundsPerDay:100}),{clock,port,pool}=library;
    const through=async()=>{while(await store.toConclude(writer).then(async due=>{if(due)await store.conclude(writer,due,{row:null,notes:[]});return due;}));await store.next(writer);};
    // Nobody hears of a process that dies. Whoever comes next finds what it left, and writes it down once.
    const die=async()=>{let gave:JoinTask|null=null;await store.alone(writer.scope,async()=>{gave=await store.toJoin(writer);});await store.alone(writer.scope,async()=>{assert.equal(await store.toJoin(writer),null,'not in the same round');});await through();return !!gave;};
    await digest(3);await digest(3);const gave=[await die()];for(let time=0;time<3;time++){await digest(0);gave.push(await die());}
    assert.deepEqual([gave,await rows(),(await notes()).filter(note=>note.startsWith('not_joined'))],[[true,true,false,false],[[1,true,null],[2,true,null]],Array(2).fill('not_joined 没串成，下一圈再串：WORKER_ENDED: The process working on it ended')]);
    await digest(1);const task=(await store.toJoin(writer))!;assert.equal(task.question.id,topic,'something new is under it');clock.at+=1000;await store.join(writer,task,joined(task));await through();
    // Four calls to put it together and eight for the sentences, or none of it is begun, and no round is opened for it either.
    const last=await digest(1),used=(await pool.query('SELECT count(*)::int AS calls FROM ccl_knowledge_round_calls')).rows[0].calls as number;await calls(last,2);
    const of=(left:number)=>port({modelCallsPerDay:used+2+left,roundsPerDay:100});assert.equal(await of(11).toJoin(writer),null);const due=(await of(12).toJoin(writer))!;await store.join(writer,due,{row:null,submissions:[],notes:[],unasked:true});assert.ok(await of(11).toConclude(writer));
  });
});
dbTest('a library from before topics were put together opens a round for that by itself, once',{timeout:90_000},async()=>{
  const script=scripted();script.answers.conclude=asked=>comesDown('有些地方是。',asked);
  await withLibrary(script,async({pool,hand,ask,api,claims,send,clock,rounds})=>{
    const topic=await ask();for(const [where,publisher] of [['临海省','合成周刊'],['东湾','合成日报']] as const){clock.at+=1000;await hand(threeFacts(where),{questionId:topic,publisher});await api.rounds!.idle();}
    const before=(await claims()).map(brief),count=(await rounds(topic)).length;await pool.query('DROP TABLE ccl_knowledge_chains');await pool.query('ALTER TABLE ccl_knowledge_rounds DROP COLUMN joined,DROP COLUMN joining');for(let time=0;time<2;time++){await migrateClaims(pool);await migrateRounds(pool);}
    assert.deepEqual([(await claims()).map(brief),(await send('person','chains',{questionIds:[topic]})).data.chains],[before,[]]);
    script.answers.join=asked=>sideBySideTo('几处缺的是同一批人',asked);const look=async()=>{const from=script.seen.length;clock.at+=1000;await api.rounds!.tick();await api.rounds!.idle();return script.seen.slice(from).map(({step})=>step);};
    assert.deepEqual([await look(),(await rounds(topic)).length,(await send('person','chains',{questionIds:[topic]})).data.chains.length,await look()],[['join','checkJoin','conclude','checkConclusion'],count+1,1,[]]);
  });
});
dbTest('a sentence and all that is in it is only for whoever may read every claim it was written from, and nobody is told that there is another',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,context,pool,writerGrant,clock,send})=>{
    const store=port(),person=context('person'),writer=context('writer'),outsider=context('outsider'),questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(clock.at)}),topic=(await questions.put(person,{text:'合成的问题？',parent:null,about:[],from:'person',why:'synthetic',wrongClaim:null},null)).question.id;
    const keepFor=(text:string,...more:string[])=>createPgLibrarySources(pool,{writerGrant,readerIds:[writer.principal.id,person.principal.id,...more]}).put(person,{title:'合成',source:upsert(text,'合成周刊'),features:{},questionId:null,leaseId:null},randomUUID(),()=>undefined);
    let count=0;const shut=()=>keepFor(`合成的底子 ${++count}。`),open=()=>keepFor(`合成的公告 ${++count}。`,outsider.principal.id),made=(ref:KnowledgeRef,text:string):NamedSubmission=>{const draft=factFrom(writer,ref,text);return {id:'n1',made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}};};
    /** One round with these claims in it, and the sentence on what is due at its end. */
    const round=async(keep:()=>Promise<KnowledgeRef>,questionId:string|null,texts:string[],answer:string,notes:object[]=[])=>{await store.next(writer);clock.at+=1000;const sourceRef=await keep();await store.enqueue(person,{sourceRef,questionId,leaseId:null});const submissions=texts.map((text,index)=>({...made(sourceRef,text),id:`n${index+1}`}));
      const task=(await store.next(writer))!;await store.begin(person.scope,task,{step:'read',model:'m'});await store.finish(writer,task,{...DONE,submissions,notes:notes.map(note=>({...note,detail:{claim:submissions[0]!.made}})) as never});const due=await store.toConclude(writer);if(due)await store.conclude(writer,due,{row:said(due,answer),notes:[]});return due;};
    const said=({question,claims:[first]}:ConclusionTask,text:string):NonNullable<Concluded['row']>=>({questionId:question.id,text,because:[{id:first!.claim.id,version:first!.claim.version}],nearest:[],columns:[],by:{principalId:'library-writer',kind:'agent',model:LARGE},reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}});
    const texts=async(who:string,...ids:string[])=>(await send(who,'conclusions',{questionIds:ids.length?ids:[topic]})).data.conclusions.map((item:Conclusion)=>[item.text,item.previous?.text??null]);
    // Most of what there is may be read by both: only that goes in, and both get it.
    const first=(await round(open,topic,['公告一','公告二'],'先前的一句。'))!;assert.equal(first.claims.length,2);const mixed=(await round(shut,topic,['底子一'],'还是先前的。'));assert.equal(mixed,null,'what fewer may read does not go into the same sentence');assert.deepEqual([await texts('person'),await texts('outsider')],[[['先前的一句。',null]],[['先前的一句。',null]]]);
    // Once most of it is for fewer, the sentence is as well, also where all that it names may be read by everybody: the words may retell the rest.
    const wide=(await round(shut,topic,['底子二','底子三'],'后来的一句。'))!;assert.deepEqual([wide.claims.length,wide.before!.text,wide.claims[0]!.claim.text],[5,'先前的一句。','公告一']);
    assert.deepEqual([await texts('person'),await texts('outsider')],[[['后来的一句。','先前的一句。']],[['先前的一句。',null]]],'they have the one before, and no sign of another');
    // A question that nobody ever wrote about, one that is not there, and one that is kept from this reader look the same.
    const wondered=async()=>(await questions.list(person,{limit:10})).questions.find(({from})=>from==='unknown')?.id;await round(shut,null,['底子四'],'又一句。',[{kind:'unknown',text:'底子的？'}]);await store.next(writer);const hidden=(await wondered())!;assert.ok(hidden);
    const small=(await round(open,hidden,['公告三'],'小题的一句。'))!;assert.deepEqual([small.question.id,small.withColumns,small.claims.map(({claim})=>claim.text)],[hidden,false,['公告三']]);
    assert.deepEqual([await texts('person',hidden),await texts('outsider',hidden),await texts('outsider',randomUUID())],[[['小题的一句。',null]],[],[]]);
    assert.deepEqual([(await send('feeder','conclusions',{questionIds:[topic]})).code,(await send('person','conclusions',{questionIds:[topic]},undefined,ELSEWHERE)).code,(await send('person','conclusions',{questionIds:[]})).code],['CAPABILITY_FORBIDDEN','SCOPE_FORBIDDEN','INVALID_REQUEST']);
    assert.deepEqual((await createPgConclusions(pool).history(elsewhere(person),{questionIds:[topic]})).rows.size,0,'nor is it there from the space next door');
    // Nobody else writes here, and not even whoever may write changes a row that is there.
    const asWriter=async(statement:string)=>{const client=await pool.connect();try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,writer.scope.projectId,writerGrant);await client.query(statement);}finally{await client.query('ROLLBACK');client.release();}};
    const again='INSERT INTO ccl_knowledge_conclusions(project_id,space_id,at,question_id,conclusion,shown) SELECT project_id,space_id,at,question_id,conclusion,shown FROM ccl_knowledge_conclusions LIMIT 1';
    await asWriter(again);await assert.rejects(pool.query(again),/KNOWLEDGE_WRITER_REVOKED/);for(const change of [`UPDATE ccl_knowledge_conclusions SET question_id='x'`,'DELETE FROM ccl_knowledge_conclusions']){await assert.rejects(asWriter(change),/changes append only/);await assert.rejects(pool.query(change));}
  });
});
dbTest('sources leave the last eight calls of a round to what it comes down to, a day that is used up leaves none, and each question has one turn in a round',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,ask,pool,claims})=>{
    const person=context('person'),writer=context('writer'),{scope}=person,topic=await ask(),small=await ask('合成的小题？',{parent:topic,from:'unknown'});let made=0;
    const queue=async(questionId=small)=>store.enqueue(person,{sourceRef:await keep(`合成的由头 ${++made}`),questionId,leaseId:null}),notes=async()=>(await pool.query(`SELECT round,note->>'text' AS text FROM ccl_knowledge_digest_notes WHERE note->>'kind'='not_concluded' ORDER BY seq`)).rows.map(({round,text})=>[round,text]);
    const calls=async(task:Pick<DigestTask,'round'|'job'|'part'|'lane'>,count:number)=>{for(let call=0;call<count;call++)await (await store.begin(scope,task,{step:'read',model:'m'})).end({cost:COST,modelReturned:'m'});};
    const part=async(count:number)=>{const task=await store.next(writer);if(!task)return null;await calls(task,count);const draft=factFrom(writer,task.sourceRef,`合成的一句 ${made} ${randomUUID()}`);
      await store.finish(writer,task,{...DONE,submissions:[{id:'n1',made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}}]});return task.round;};
    const turn=async(count=4)=>{const due=await store.toConclude(writer);if(!due)return null;await calls(due,count);await store.conclude(writer,due,{row:null,notes:[{kind:'not_concluded',text:'合成的没写成',detail:{question:due.question.id,shown:null,said:null}}]});return due.question.id;};
    // 14 for a part and 8 for two sentences: a round of 22 takes one part and leaves the next source to the round after it.
    let store=port({modelCallsPerRound:22,modelCallsPerDay:1000,roundsPerDay:100});assert.equal(await store.toConclude(writer),null,'there is no round');await queue();await queue();assert.equal(await store.toConclude(writer),null,'nothing is said before it has looked');
    assert.deepEqual([await part(14),await turn(),await turn(),await turn()],[1,topic,small,null]);await assert.rejects(calls({round:1,job:'x',part:0,lane:'person'},1),(error:{code?:string})=>error.code==='MODEL_CALL_LIMIT_REACHED');
    assert.deepEqual([await part(1),await turn(),await turn(),await turn(),await store.next(writer)],[2,topic,small,null,null],'whatever came of it, the next round asks again');assert.deepEqual(await notes(),[[1,'合成的没写成'],[1,'合成的没写成'],[2,'合成的没写成'],[2,'合成的没写成']]);
    // By the default of 40 two whole parts fit in, and a third where the two took 18 at most.
    for(const [each,parts] of [[14,2],[9,3],[10,2]] as const){store=port({modelCallsPerDay:1000,roundsPerDay:100});for(let index=0;index<4;index++)await queue();const rounds:(number|null)[]=[];for(let index=0;index<4;index++){rounds.push(await part(each));if(!index)assert.equal(await store.toConclude(writer),null,'the next source goes first');}assert.equal(rounds.filter(round=>round===rounds[0]).length,parts,`${each} calls each`);while(await store.next(writer).then(async task=>{if(!task)return false;await store.finish(writer,task,DONE);return true;}));}
    // One that is too small for both keeps nothing back and works through its sources as ever. What is left over goes to the sentences.
    store=port({modelCallsPerRound:21,modelCallsPerDay:1000,roundsPerDay:100});await queue();await queue();const [one,two]=[await part(7),await part(7)];assert.equal(one,two);const from=(await notes()).length;assert.deepEqual([await turn(),await turn(),(await notes()).slice(from)],[topic,null,[[two,'合成的没写成'],[two,'次数不够，下一圈再写']]]);await store.next(writer);
    // A round is open as soon as something is handed in. Until it has looked again it has nothing to say, also where the day has no room for the source.
    store=port({modelCallsPerDay:1000,roundsPerDay:100});await queue(topic);const soFar=(await pool.query('SELECT sum(calls)::int AS calls FROM ccl_knowledge_round_calls')).rows[0].calls;assert.equal(await port({modelCallsPerDay:soFar+8,roundsPerDay:100,personShare:1}).toConclude(writer),null);await store.finish(writer,(await store.next(writer))!,DONE);await store.next(writer);
    // The day is not stretched for them either.
    const ends=async(room:number)=>{const used=(await pool.query('SELECT sum(calls)::int AS calls FROM ccl_knowledge_round_calls')).rows[0].calls,before=(await notes()).length;store=port({modelCallsPerDay:used+14+room,roundsPerDay:100,personShare:1});await queue(topic);const last=await part(14),written=[await turn(),await turn()];await store.next(writer);
      return [written,(await notes()).slice(before).map(([round,text])=>[round-last!,text])];};
    const none=[0,'次数不够，下一圈再写'];assert.deepEqual([await ends(3),await ends(8)],[[[null,null],[none,none]],[[topic,null],[[0,'合成的没写成'],none]]],'where the day is all for people, a small question of the library gets nothing of it');
    assert.ok((await claims()).length>10,'and the sources are in');
  });
});
dbTest('no kind of model checks its own sentence, none goes in once its round is over or its claims fell, and what was turned down waits for something new',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,context,pool,writerGrant,clock,keep,ask,send})=>{
    const strict=port(),lax=createPgRounds(pool,{writerGrant,now:()=>new Date(clock.at),sameModelSpaces:[context('person').scope.spaceId]}),person=context('person'),writer=context('writer'),topic=await ask();let made=0;const submitted:ClaimRef[]=[];
    const round=async(over:(sourceRef:KnowledgeRef)=>Partial<WrittenClaim>|null=()=>({}))=>{clock.at+=1000;await strict.next(writer);const sourceRef=await keep(`合成的由头 ${++made}`);await strict.enqueue(person,{sourceRef,questionId:topic,leaseId:null});const task=(await strict.next(writer))!,more=over(sourceRef);
      const draft=factFrom(writer,sourceRef,`合成的第 ${made} 句`,more??{}),id={id:more?.replaces?.claim.id??randomUUID(),version:randomUUID()};if(more)submitted.push(id);
      await strict.finish(writer,task,{...DONE,submissions:more?[{id:'n1',made:id,draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}}]:[]});return strict.toConclude(writer);};
    const row=({claims}:ConclusionTask,checker=SMALL,text='合成的一句。'):NonNullable<Concluded['row']>=>({questionId:topic,text,because:claims.slice(-1).map(({claim:{id,version}})=>({id,version})),nearest:[],columns:[],by:{principalId:'library-writer',kind:'agent',model:LARGE},reviewedBy:{principalId:'library-reviewer',kind:'agent',model:checker}});
    const notes=async()=>(await pool.query(`SELECT note->>'kind' AS kind,note->>'text' AS text,note#>>'{detail,question}' AS question FROM ccl_knowledge_digest_notes ORDER BY seq`)).rows.map(({kind,text,question})=>{assert.equal(question,topic);return `${kind} ${text}`;}),read=async()=>(await send('person','conclusions',{questionIds:[topic]})).data.conclusions.map((item:Conclusion)=>[item.text,item.round,item.needsReview]);
    const one=(await round())!;await strict.conclude(writer,one,{row:row(one,LARGE),notes:[]});assert.deepEqual([await read(),await notes()],[[],['not_concluded 写的和审的是同一家，不收']]);
    const two=(await round(()=>null))!;assert.equal(two.round,2,'it is asked for again without anything new');clock.at+=50_000;await lax.conclude(writer,two,{row:row(two,LARGE),notes:[]});clock.at-=50_000;assert.deepEqual([await read(),(await notes()).at(-1)],[[['合成的一句。',2,false]],'same_family 写答案的和审的是同一家，这个分库准许']);
    // Turned down for good: nobody asks about these claims again, and the sentence that was there stays.
    const three=(await round())!;await strict.conclude(writer,three,{row:null,notes:[{kind:'not_concluded',text:'退回改过一次还是不行',detail:{question:topic,shown:three.shown,said:null}}]});assert.deepEqual([await round(()=>null),await read()],[null,[['合成的一句。',2,false]]]);
    // A claim that fell while somebody wrote carries nothing any more.
    const five=(await round())!,fell=submitted.at(-1)!,client=await pool.connect();try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,person.scope.projectId,writerGrant);
      await client.query(`INSERT INTO ccl_knowledge_claim_changes(project_id,space_id,claim_id,claim_version,at,from_state,standing) SELECT project_id,space_id,claim_id,claim_version,at,'standing',standing||'{"state":"withdrawn"}' FROM ccl_knowledge_claim_changes WHERE claim_id=$1`,[fell.id]);await client.query('COMMIT');}finally{client.release();}
    await strict.conclude(writer,five,{row:row(five),notes:[]});assert.deepEqual([(await notes()).at(-1),(await read())[0][1]],['not_concluded 写的时候，它靠的判断变了',2]);
    const six=(await round())!;await strict.next(writer);await assert.rejects(strict.conclude(writer,six,{row:row(six),notes:[]}),{code:'ROUND_ENDED'});assert.equal((await read())[0][1],2);
    // A round that ended with nobody there to write has its sentence with the next. The ledger dates nothing before what is there.
    const seven=(await round())!;await strict.conclude(writer,seven,{row:row(seven,SMALL,'换了的一句。'),notes:[]});const at=(await pool.query('SELECT at FROM ccl_knowledge_conclusions ORDER BY seq')).rows.map(item=>item.at.getTime());assert.deepEqual([(await read())[0].slice(0,2),at.length,at[1]>=at[0]],[['换了的一句。',7],2,true]);
  });
});
dbTest('a question that nothing could be written about lets the others go first, and one that is put aside is not written about',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,context,pool,writerGrant,keep,ask})=>{
    const store=port({roundsPerDay:100}),person=context('person'),writer=context('writer'),first=await ask('合成的第一道？'),second=await ask('合成的第二道？'),aside=await ask('合成的第三道？');let made=0;
    const asWriter=async(statement:string,values:unknown[])=>{const client=await pool.connect();try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,person.scope.projectId,writerGrant);await client.query(statement,values);await client.query('COMMIT');}finally{client.release();}};
    await asWriter(`UPDATE ccl_knowledge_questions SET question=jsonb_set(question,'{state}','"parked"') WHERE id=$1`,[aside]);
    /** One round, with a claim that came in for no question or without any, and what is due at its end. */
    const due=async(claim:boolean)=>{await store.next(writer);const sourceRef=await keep(`合成的由头 ${++made}`);await store.enqueue(person,{sourceRef,questionId:null,leaseId:null});const draft=factFrom(writer,sourceRef,`合成的第 ${made} 句`);
      const task=(await store.next(writer))!;await (await store.begin(person.scope,task,{step:'read',model:'m'})).end({cost:COST,modelReturned:'m'});
      await store.finish(writer,task,{...DONE,submissions:claim?[{id:'n1',made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}}]:[]});return store.toConclude(writer);};
    const away=async(task:ConclusionTask)=>store.conclude(writer,task,{row:null,notes:[{kind:'not_concluded',text:'合成的没写成',detail:{question:task.question.id,shown:null,said:null}}]});
    const settled=async(task:ConclusionTask)=>store.conclude(writer,task,{row:null,notes:[{kind:'not_concluded',text:'合成的不换',detail:{question:task.question.id,shown:task.shown,said:null}}]});
    const one=(await due(true))!;assert.equal(one.question.id,first,'the one that was asked first');await away(one);
    const two=(await due(false))!;assert.equal(two.question.id,second);await away(two);const three=(await due(false))!;assert.equal(three.question.id,first,'both have failed once, and its turn was longer ago');await settled(three);
    const four=(await due(true))!;assert.equal(four.question.id,second,'there is something new for both');await away(four);
    const five=(await due(false))!;assert.equal(five.question.id,first);await away(five);const six=(await due(false))!;assert.equal(six.question.id,second);await settled(six);
    const seven=(await due(false))!;assert.equal(seven.question.id,first);await settled(seven);assert.equal(await due(false),null,'nobody has a word for the one that was put aside');
  });
});
dbTest('how sure a sentence is and what is contested in it is told as the list of claims tells it, and no model gets the one before once a source under it was taken back',{timeout:90_000},async()=>{
  let down=false;const script=scripted(step=>{if(down&&step==='conclude')throw new ProviderOutputError('MODEL_RATE_LIMITED','synthetic',{cost:COST,modelReturned:null,requestId:null});});
  await withLibrary(script,async({hand,ask,claims,api,send,clock,pool,writerGrant,context})=>{
    const topic=await ask('缺焊工是不是在拖慢青石国的新码头？'),settle=async(text:string,publisher='合成周刊')=>{const {sourceRef}=await hand(text,{questionId:topic,publisher});await api.rounds!.idle();clock.at+=1000;return sourceRef;},read=async():Promise<Conclusion>=>(await send('person','conclusions',{questionIds:[topic]})).data.conclusions[0];
    script.answers.conclude=asked=>comesDown('有些地方是。',asked);const first=await settle('事实：临海省缺焊工。');await settle('事实：东湾照样开工。');
    /** What the list has on the two that it leans on and names, and what the sentence has. */
    const both=async()=>{const all=await claims(),now=(text:string)=>all.find(claim=>claim.text===text&&!claim.replacedBy)!,[late,busy]=[now('临海省缺焊工'),now('东湾照样开工')],{confidence,columns,needsReview}=await read();assert.deepEqual([confidence,...columns.map(({claims:[item]})=>item!.contested)],[late.confidence,...[late,busy].map(({state})=>state==='contested')]);return [confidence,late.state,busy.state,needsReview];};
    assert.deepEqual(await both(),['low','standing','standing',false]);down=true;await settle('同样：临海省缺焊工。','合成日报');assert.deepEqual(await both(),['medium','standing','standing',false],'more behind it');
    await settle('不对：东湾照样开工｜东湾停工了。','合成晚报');assert.deepEqual(await both(),['medium','standing','contested',true]);await settle('不对：临海省缺焊工｜临海省不缺焊工了。','合成晚报');assert.deepEqual((await both()).slice(1),['contested','contested',true]);
    down=false;await settle('事实：一句闲话。');assert.equal(script.weighed.at(-1)!.before!.text,'有些地方是。');script.answers.conclude=asked=>comesDown('换了一句。',asked);await settle('事实：又一句闲话。');assert.equal(script.weighed.at(-1)!.before!.text,'有些地方是。');
    await createPgSourceRegistry(pool,{writerGrant}).revoke(context('person'),first,1,randomUUID());await settle('事实：还有一句闲话。');assert.deepEqual([script.weighed.at(-1)!.claims.length>1,script.weighed.at(-1)!.before],[true,null]);
  });
});
/** Rounds without anybody at work: each takes in one source with these claims, and gives what is due at its end. */
const byHand=({port,context,pool,writerGrant,clock}:Library,limits:Parameters<Library['port']>[0]={roundsPerDay:100})=>{
  const store=port(limits),person=context('person'),writer=context('writer'),outsider=context('outsider');let count=0;
  const keepFor=async(publisher:string,...more:string[])=>{const sourceRef=await createPgLibrarySources(pool,{writerGrant,readerIds:[writer.principal.id,person.principal.id,...more]}).put(person,{title:'合成',source:upsert(`合成的由头 ${++count}。`,publisher),features:{},questionId:null,leaseId:null},randomUUID(),()=>undefined);
    await createPgSourceFeatures(pool,{writerGrant,sources:createPgSourceRegistry(pool,{writerGrant}),passages:createPgSourcePassages(pool,{writerGrant})}).propose(writer,sourceRef,{model:SMALL,features:{},heardFrom:[{passage:'p1',heardFrom:{name:publisher}}]},randomUUID());return sourceRef;};
  const shut=(publisher='合成周刊')=>keepFor(publisher),open=(publisher='合成周刊')=>keepFor(publisher,outsider.principal.id),reviewedBy={principalId:'library-reviewer',kind:'agent' as const,model:SMALL};
  const take=async(keep:()=>Promise<KnowledgeRef>,questionId:string|null,texts:string[],over:(sourceRef:KnowledgeRef)=>Partial<WrittenClaim>=()=>({}))=>{const sourceRef=await keep();await store.enqueue(person,{sourceRef,questionId,leaseId:null});const task=(await store.next(writer))!;await (await store.begin(person.scope,task,{step:'read',model:'m'})).end({cost:COST,modelReturned:'m'});
    const submissions=texts.map((text,index):NamedSubmission=>{const more=over(sourceRef),draft=factFrom(writer,sourceRef,text,more);return {id:`n${index+1}`,made:{id:more.replaces?.claim.id??randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy};});await store.finish(writer,task,{...DONE,submissions});return submissions.map(({made})=>made);};
  const round=async(...given:Parameters<typeof take>)=>{await store.next(writer);clock.at+=1000;await take(...given);return store.toConclude(writer);};
  const said=({question,claims:[first]}:ConclusionTask,text:string|null):NonNullable<Concluded['row']>=>({questionId:question.id,text,because:text===null?[]:[{id:first!.claim.id,version:first!.claim.version}],nearest:text===null?[{id:first!.claim.id,version:first!.claim.version}]:[],columns:[],by:{principalId:'library-writer',kind:'agent',model:LARGE},reviewedBy});
  const write=(due:ConclusionTask,text:string)=>store.conclude(writer,due,{row:said(due,text),notes:[]}),fail=(due:ConclusionTask,why='合成的没写成')=>store.conclude(writer,due,{row:null,notes:[{kind:'not_concluded',text:why,detail:{question:due.question.id,shown:null,said:null}}]});
  const rows=async()=>(await pool.query(`SELECT conclusion->>'text' AS text FROM ccl_knowledge_conclusions ORDER BY seq`)).rows.map(row=>row.text),notes=async()=>(await pool.query(`SELECT note->>'text' AS text FROM ccl_knowledge_digest_notes WHERE note->>'kind'='not_concluded' ORDER BY seq`)).rows.map(row=>row.text);
  return {store,person,writer,outsider,scope:person.scope,shut,open,take,round,write,fail,rows,notes};
};
dbTest('whoever may not read what came in later for a claim is told no more of it by a sentence than by the list',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {open,shut,round,write}=byHand(library),{ask,send}=library,topic=await ask();
    const told=async(who:string)=>{const [{confidence,needsReview}]=(await send(who,'conclusions',{questionIds:[topic]})).data.conclusions as [Conclusion],listed=(await library.claims(who)).filter(({text})=>text==='公告一').at(-1)!;return [confidence,listed.confidence,needsReview];};
    await write((await round(open,topic,['公告一','公告二']))!,'一句。');const [first]=await library.claims();assert.deepEqual([await told('person'),await told('outsider')],[['low','low',false],['low','low',false]]);
    await round(()=>shut('合成日报'),topic,['公告一'],sourceRef=>({supports:[...first!.supports,{sourceRef,passage:'p1'}],replaces:{claim:{id:first!.id,version:first!.version},why:'more_support'}}));
    assert.deepEqual([await told('person'),await told('outsider')],[['medium','medium',false],['low','low',false]]);
  });
});
dbTest('a sentence is handed in once, is no new row where it says the same as the last, and is one for whoever may not read the last',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {open,shut,round,write,rows,notes}=byHand(library),topic=await library.ask();
    const first=(await round(open,topic,['公告一','公告二']))!;await write(first,'一句。');for(const text of ['一句。','又一句。'])await assert.rejects(write(first,text),{code:'TURN_OVER'});assert.deepEqual([await rows(),await notes()],[['一句。'],[]]);
    const fewer=(await round(shut,topic,['底子一','底子二','底子三']))!;assert.equal(fewer.claims.length,5);await write(fewer,'两句。');
    const all=(await round(open,topic,['公告三','公告四']))!;assert.deepEqual([all.claims.length,all.before!.text],[4,'一句。']);await write(all,'一句。');assert.deepEqual([(await rows()).length,await notes()],[2,['和上一版一样，不添行']],'it is what they have');
    await write((await round(open,topic,['公告五']))!,'两句。');assert.deepEqual(await rows(),['一句。','两句。','两句。'],'which they had not');
  });
});
dbTest('a small question with claims of its own gets its sentence, also where nobody ever wrote about it, once those of the round had theirs',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {open,take,round,write,store,writer}=byHand(library),{ask}=library,topic=await ask(),[one,two,three,bare]=[await ask('小题一？',{parent:topic,from:'unknown'}),await ask('小题二？',{parent:topic,from:'unknown'}),await ask('小题三？',{parent:topic,from:'unknown'}),await ask('小题四？',{parent:topic,from:'unknown'})];
    const turn=async(due:ConclusionTask|null)=>{const ids:string[]=[];for(;due;due=await store.toConclude(writer)){ids.push(due.question.id);await write(due,'一句。');}return ids;};
    await take(open,one,['甲一']);await take(open,two,['乙一']);await take(open,three,['丙一']);assert.deepEqual(await turn(await store.toConclude(writer)),[topic,three]);
    assert.deepEqual(await turn(await round(open,two,['乙二'])),[topic,two]);assert.deepEqual(await turn(await round(open,null,['闲话'])),[topic,one]);assert.deepEqual(await turn(await round(open,null,['又一句闲话'])),[topic],`and ${bare} has nothing to go by`);
  });
});
dbTest('a sentence on what somebody asked gets a round of its own once no source waits, but not a third time in a row from the same claims, and never for a small question',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {store,scope,writer,open,take,round,write,fail,rows}=byHand(library),{ask,clock,pool}=library,topic=await ask(),small=await ask('小题？',{parent:topic,from:'unknown'}),idle=await ask('没人找过的一道？');
    /** What a round is about that opens although no source is waiting. */
    const own=async()=>{await store.next(writer);clock.at+=1000;assert.equal(await store.open(scope),false);if(!await store.openToConclude(writer))return null;const due=await store.toConclude(writer);assert.ok(due,'none opens for nothing');return due;},texts=(due:ConclusionTask|null)=>due&&[due.question.id,...due.claims.map(({claim})=>claim.text)];
    assert.equal(await own(),null,'there is nothing to say');await take(open,topic,['甲一']);
    const one=(await own())!;assert.deepEqual([texts(one),one.round],[[topic,'甲一'],2],'its claims came in, and the round ended before anybody wrote');await fail(one);const two=(await own())!;assert.deepEqual([texts(two),two.round],[[topic,'甲一'],3]);await fail(two);assert.equal(await own(),null,'twice from the same claims');
    // The next source takes it along, whatever that brings. Other claims give it a new start.
    const three=(await round(open,null,[]))!;assert.equal(three.question.id,topic);await fail(three);assert.equal(await own(),null);await fail((await round(open,topic,['甲二']))!);const four=(await own())!;assert.deepEqual(texts(four),[topic,'甲一','甲二']);
    // Something comes in while somebody writes, and the sentence is from before that.
    await take(open,topic,['甲三']);await write(four,'一句。');assert.equal(await store.toConclude(writer),null,'it had its turn');const five=(await own())!;assert.deepEqual(texts(five),[topic,'甲一','甲二','甲三']);await write(five,'两句。');assert.equal(await own(),null);
    const asWriter=async(statement:string,values:unknown[])=>{const client=await pool.connect();try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,scope.projectId,library.writerGrant);await client.query(statement,values);await client.query('COMMIT');}finally{client.release();}};
    // A small one is written about in such a round, but opens none.
    const six=(await round(open,small,['乙一']))!;await fail(six);const seven=(await own())!;await write(seven,'三句。');const its=(await store.toConclude(writer))!;assert.deepEqual(texts(its),[small,'乙一']);await fail(its);assert.equal(await own(),null);assert.deepEqual(await rows(),['一句。','两句。','三句。']);
    // What came in for no question may belong to any topic, but that alone is no reason to open a round for one that nobody ever looked into.
    await take(open,null,['闲话']);const eight=(await own())!;assert.equal(eight.question.id,topic);await write(eight,'四句。');assert.equal(await own(),null);assert.equal(idle.length,36);
    await take(open,topic,['甲四']);await asWriter(`UPDATE ccl_knowledge_questions SET question=jsonb_set(question,'{state}','"parked"') WHERE id=$1`,[topic]);assert.equal(await own(),null,'it was put aside');
    assert.equal((await pool.query(`SELECT count(*)::int AS open FROM ccl_knowledge_rounds WHERE ended_at IS NULL`)).rows[0].open,0);
  });
});
dbTest('a round for a sentence alone is for one that it may be opened for, and in the others each question has its turn',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {store,scope,writer,open,take,round,write,fail}=byHand(library),{ask,clock}=library,topic=await ask(),idle:string[]=[];for(let index=0;index<4;index++)idle.push(await ask(`没人找过的第 ${index+1} 道？`));
    await fail((await round(open,topic,['甲一']))!);await take(open,null,['闲话']);await store.next(writer);clock.at+=1000;assert.equal(await store.open(scope),false);
    assert.equal(await store.openToConclude(writer),true);const own=(await store.toConclude(writer))!;assert.equal(own.question.id,topic,'nobody ever looked into the others');await write(own,'一句。');assert.equal(await store.toConclude(writer),null);
    // Each time something comes in for no question, all of them have something to say.
    const turns:string[]=[];for(let index=0;index<10;index++){const due=(await round(open,null,[`又一句闲话 ${index}`]))!;turns.push(due.question.id);if(index%3)await write(due,`第 ${index} 句。`);else await fail(due);}
    assert.deepEqual(turns,[...idle,topic,...idle,topic]);
  });
});
dbTest('what a round worked on comes before what has waited longer, but not once that came to nothing',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {open,take,round,write,fail,store,writer}=byHand(library),{ask}=library,busy=await ask(),quiet=await ask('另一道？');
    await write((await round(open,busy,['甲一']))!,'一句。');await store.next(writer);await take(open,quiet,['乙一']);await take(open,busy,['甲二']);const two=(await store.toConclude(writer))!;assert.equal(two.question.id,busy,'the latest that it worked on');await write(two,'两句。');
    const three=(await round(open,busy,['甲三']))!;assert.equal(three.question.id,busy);await fail(three);assert.equal((await round(open,busy,['甲四']))!.question.id,quiet);
  });
});
dbTest('whoever was thought to be gone no longer hands in a sentence that somebody else has taken up',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {store,scope,writer,open,take,write,fail,rows,notes}=byHand(library),topic=await library.ask();await take(open,topic,['甲一']);
    let old!:ConclusionTask;await store.alone(scope,async()=>{old=(await store.toConclude(writer))!;});
    await store.alone(scope,async()=>{const anew=(await store.toConclude(writer))!;assert.deepEqual([anew.question.id,anew.round],[old.question.id,old.round]);await assert.rejects(write(old,'旧的一句。'),{code:'TURN_OVER'});await write(anew,'新的一句。');for(const late of [write(old,'旧的一句。'),fail(old)])await assert.rejects(late,{code:'TURN_OVER'});});
    assert.deepEqual([await rows(),(await notes()).length],[['新的一句。'],1]);
  });
});
dbTest('a round for a sentence alone keeps to the limits, leaves the turn to a source that waits, and is not worked out again while nothing is added',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {store,scope,person,writer,open,take,fail}=byHand(library),{ask,port,pool,clock}=library,topic=await ask(),used=async()=>(await pool.query('SELECT sum(calls)::int AS calls FROM ccl_knowledge_round_calls')).rows[0].calls as number;
    await take(open,topic,['甲一']);await store.next(writer);const ended=async()=>(await pool.query('SELECT count(*)::int AS rounds,count(*) FILTER(WHERE ended_at IS NULL)::int AS open FROM ccl_knowledge_rounds')).rows[0];assert.deepEqual(await ended(),{rounds:1,open:0});
    for(const [limits,why] of [[{modelCallsPerDay:await used()+3},'three calls'],[{roundsPerDay:1},'the day had its rounds']] as const)assert.equal(await port({roundsPerDay:100,...limits}).openToConclude(writer),false,why);assert.deepEqual(await ended(),{rounds:1,open:0});
    // One look at the whole ledger is enough until something is added to it, and none is taken where a source waits.
    const looks:string[]=[],watched=new Set<unknown>();pool.on('acquire',(client:any)=>{if(watched.has(client))return;watched.add(client);const {query}=client;client.query=(...given:any[])=>{if(typeof given[0]==='string'&&/^SELECT c\.seq,c\.id,/.test(given[0]))looks.push(given[0]);return query.apply(client,given);};});
    const counted=async(of:typeof store,answer:boolean)=>{const from=looks.length;assert.equal(await of.openToConclude(writer),answer);return looks.length-from;};
    const waits=await open();await store.enqueue(person,{sourceRef:waits,questionId:topic,leaseId:null});await store.giveBack(writer,(await store.next(writer))!,'later','MODEL_RATE_LIMITED: synthetic',{endRound:true});assert.equal(await counted(store,false),0,'a source waits');
    assert.equal(await store.open(scope),true);await store.finish(writer,(await store.next(writer))!,DONE);const due=(await store.toConclude(writer))!;await store.conclude(writer,due,{row:null,notes:[{kind:'not_concluded',text:'合成的不换',detail:{question:topic,shown:due.shown,said:null}}]});await store.next(writer);
    assert.deepEqual([await counted(store,false),await counted(store,false),await counted(store,false)],[1,0,0]);await ask('又一道？');assert.deepEqual([await counted(store,false),await counted(store,false)],[1,0],'something was added');
    const tight=port({roundsPerDay:100,modelCallsPerDay:await used()+4});await take(open,topic,['甲二']);await store.next(writer);const exact=port({roundsPerDay:100,modelCallsPerDay:await used()+4});assert.equal(await tight.openToConclude(writer),false);clock.at+=1000;assert.ok(await counted(exact,true)>0);const last=(await exact.toConclude(writer))!;assert.equal(last.question.id,topic);await fail(last);
  });
});
dbTest('a sentence that a stop broke off is taken up again in the same round however often that is, and one whose process died only once more',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const {store,scope,writer,open,take,write,notes}=byHand(library),{ask,pool,clock}=library,topic=await ask(),other=await ask('另一道？');await take(open,null,['甲一']);
    const begun=async(due:ConclusionTask)=>{await store.begin(scope,due,{step:'conclude',model:'m'});return [due.question.id,due.round,due.attempt];},rounds=async()=>(await pool.query('SELECT round,ended_at IS NULL AS open FROM ccl_knowledge_rounds ORDER BY round')).rows.map(({round,open})=>[round,open]),seen:unknown[]=[];
    const stop=async(due:ConclusionTask)=>store.conclude(writer,due,{row:null,notes:[{kind:'not_concluded',text:'停了',detail:{question:due.question.id,shown:null,said:null}}]},true);
    const stopped=()=>store.alone(scope,async()=>{const due=(await store.toConclude(writer))!;seen.push(await begun(due));await stop(due);assert.equal(await store.next(writer),null);assert.deepEqual(await rounds(),[[1,true]],'the round stays');});for(let time=0;time<3;time++)await stopped();
    assert.deepEqual(seen,[[topic,1,1],[topic,1,2],[topic,1,3]],'each time under a name of its own');
    // Nobody hears of a process that dies. Whoever comes next finds what it left.
    const die=async()=>{const gave:(unknown[]|null)[]=[];await store.alone(scope,async()=>{const due=await store.toConclude(writer);gave.push(due&&await begun(due));});return gave[0]!;};
    assert.deepEqual(await die(),[topic,1,4]);seen.length=0;await stopped();assert.deepEqual([seen,await die(),await die()],[[[other,1,1]],[other,1,2],null],'the other one has not failed yet, a stop never counts, and that was the second time');
    assert.deepEqual([await notes(),await store.next(writer),await rounds()],[['停了','停了','停了','没写成，再写一次：WORKER_ENDED: The process working on it ended','停了','没写成，下一圈再写：WORKER_ENDED: The process working on it ended'],null,[[1,false]]]);
    // Each has failed once, and may once more. Then nobody opens a round for the same claims.
    const again:unknown[]=[];for(let time=0;time<8;time++){clock.at+=1000;if(!await store.openToConclude(writer))break;const gave=await die();if(!gave)await store.next(writer);else again.push(gave.slice(0,2));}
    assert.deepEqual([again,await store.openToConclude(writer),(await rounds()).every(([,open])=>!open)],[[[topic,2],[other,2]],false,true]);
    // One that was written before the process ended was no failure.
    const before=(await notes()).length;clock.at+=1000;await take(open,topic,['甲二']);await store.alone(scope,async()=>write((await store.toConclude(writer))!,'一句。'));await store.alone(scope,async()=>{assert.notEqual((await store.toConclude(writer))?.question.id,topic);});assert.equal((await notes()).length,before);
  });
});
/** One look by the clock, some time after the last, and one call for whatever it opens a round for. */
const knocking=({store,scope,writer}:ReturnType<typeof byHand>,clock:Library['clock'])=>async():Promise<ConclusionTask|null>=>{
  await store.next(writer);clock.at+=60_000;assert.equal(await store.open(scope),false);if(!await store.openToConclude(writer))return null;
  const due=(await store.toConclude(writer))!;await (await store.begin(scope,due,{step:'conclude',model:'m'})).end({cost:COST,modelReturned:null});return due;
};
dbTest('a sentence that no model could be asked for is written the next day at the latest, also when no other source comes',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const hands=byHand(library,{}),{store,writer,open,take,write,rows}=hands,{ask,clock}=library,topic=await ask(),knock=knocking(hands,clock);
    const limited=(due:ConclusionTask|null)=>store.conclude(writer,due!,{row:null,notes:[{kind:'not_concluded',text:'没写成，下一圈再写：MODEL_RATE_LIMITED: synthetic',detail:{question:topic,shown:null,said:null}}],unasked:true});
    await take(open,topic,['甲一']);await limited(await store.toConclude(writer));for(let time=0;time<2;time++)await limited(await knock());assert.equal(await knock(),null,'that is enough for one day');
    clock.at+=DAY;const due=(await knock())!;assert.deepEqual([due.question.id,due.claims.map(({claim})=>claim.text)],[topic,['甲一']]);await write(due,'一句。');assert.deepEqual([await rows(),await knock()],[['一句。'],null]);
  });
});
dbTest('a day opens two rounds for sentences alone and no third, and a source that comes then still gets its round',{timeout:90_000},async()=>{
  await withLibrary(null,async library=>{const hands=byHand(library,{}),{store,person,scope,writer,open,take,round,fail,write,rows}=hands,{ask,clock}=library,topic=await ask(),knock=knocking(hands,clock);
    // A round with a source in it is none of the two, whatever was written at its end.
    const first=(await round(open,topic,['甲一']))!;await (await store.begin(scope,first,{step:'conclude',model:'m'})).end({cost:COST,modelReturned:'m'});await write(first,'一句。');await take(open,topic,['甲二']);
    await fail((await knock())!);await fail((await knock())!);await store.next(writer);const other=await ask('另一道？');await take(open,other,['乙一']);assert.equal(await knock(),null,'though there is one that nobody tried yet');
    // Also when it had to wait: whoever hands one in always gets a round, but nobody hands this one in again.
    await store.enqueue(person,{sourceRef:await open(),questionId:topic,leaseId:null});await store.giveBack(writer,(await store.next(writer))!,'later','MODEL_RATE_LIMITED: synthetic',{endRound:true});assert.equal(await store.open(scope),true);await store.finish(writer,(await store.next(writer))!,DONE);
    const due=(await store.toConclude(writer))!;assert.equal(due.question.id,other,'and what is overdue goes along with it');await write(due,'两句。');assert.deepEqual(await rows(),['一句。','两句。']);
  });
});
dbTest('what came in while a sentence was written gets into the next one without another source',{timeout:90_000},async()=>{
  let meanwhile:(()=>Promise<unknown>)|null=null;const script=scripted(async step=>{if(step==='conclude'){const run=meanwhile;meanwhile=null;await run?.();}});
  await withLibrary(script,async({hand,ask,api,send,rounds})=>{const topic=await ask(),read=async()=>(await send('person','conclusions',{questionIds:[topic]})).data.conclusions.map(({text,round}:Conclusion)=>[text,round]);
    script.answers.conclude=({claims})=>({answer:'甲乙丙丁'[claims.length]!,because:[1],columns:[],nearest:[]});script.answers.against=/^分栏$/;meanwhile=()=>hand('事实：第二句。',{questionId:topic});await hand('事实：第一句。',{questionId:topic});await api.rounds!.idle();
    assert.deepEqual([await read(),(await rounds(topic)).length],[[['乙',1]],1]);await api.rounds!.tick();await api.rounds!.idle();assert.deepEqual([await read(),(await rounds(topic)).map(({endedAt})=>endedAt!==null)],[[['丙',2]],[true,true]]);
    const calls=script.seen.length;await api.rounds!.tick();await api.rounds!.idle();assert.deepEqual([script.seen.length,(await rounds(topic)).length],[calls,2]);
  });
});
dbTest('a library from before there were such sentences gets a place for them when it starts, and its rounds go on',{timeout:90_000},async()=>{
  await withLibrary(null,async({pool,port,context,keep,ask,send})=>{
    const store=port(),person=context('person'),writer=context('writer'),topic=await ask();await store.enqueue(person,{sourceRef:await keep('合成的旧由头'),questionId:topic,leaseId:null});const task=(await store.next(writer))!;
    await pool.query('DROP TABLE ccl_knowledge_conclusions');await pool.query('ALTER TABLE ccl_knowledge_rounds DROP COLUMN concluded,DROP COLUMN writing,DROP COLUMN given_back');for(let time=0;time<2;time++){await migrateClaims(pool);await migrateRounds(pool);}
    const draft=factFrom(writer,task.sourceRef,'合成的一句');await store.finish(writer,task,{...DONE,submissions:[{id:'n1',made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}}]});
    assert.equal((await store.toConclude(writer))!.question.id,topic);assert.deepEqual((await send('person','conclusions',{questionIds:[topic]})).data.conclusions,[]);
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
    const store=port({modelCallsPerDay:56,modelCallsPerRound:1000}),{scope}=context('person'),writer=context('writer'),questionId=await ask();
    const queue=async(who:string,text:string)=>store.enqueue(context(who),{sourceRef:await keep(text),questionId:null,leaseId:null});
    await queue('feeder','合成一');await queue('person','合成二');await queue('feeder','合成三');
    const first=(await store.next(writer))!;assert.equal(first.lane,'person','what a person handed in goes first');const call=async(task=first)=>store.begin(scope,task,{step:'propose',model:'m'});
    for(let count=0;count<4;count++)await call();await store.finish(writer,first,DONE);
    const second=(await store.next(writer))!;assert.equal(second.lane,'self');for(let count=0;count<14;count++)await call(second);
    await assert.rejects(call(second),(error:{code?:string})=>error.code==='MODEL_LANE_BUDGET_EXCEEDED','its half of the half');
    await store.finish(writer,second,DONE);assert.equal(await store.next(writer),null,'the third one does not fit into the day');
    const [round]=await rounds(questionId);assert.deepEqual([round!.endedAt!==null,round!.spent.modelCalls,round!.spent.tokens.state],[true,{state:'known',value:18},'unknown'],'a call without an end counts, and nobody knows what it used');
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
    assert.deepEqual((await pool.query('SELECT state,done_parts,reason FROM ccl_knowledge_digest_jobs')).rows,[{state:'failed',done_parts:1,reason:'WORKER_ENDED: The process working on it ended'}]);assert.ok((await rounds(questionId))[0]!.endedAt);
    // A part that was finished cannot be finished again, whoever still holds it.
    assert.deepEqual(await store.enqueue(person,{sourceRef,questionId:null,leaseId:null}),{id:job.id,state:'queued'});const task=(await store.next(writer))!;await store.finish(writer,task,DONE);
    await assert.rejects(store.finish(writer,task,DONE),(error:{code?:string})=>error.code==='DIGEST_PART_TAKEN');
    await store.enqueue(person,{sourceRef:await keep('合成二'),questionId:null,leaseId:null});const later=(await store.next(writer))!;await store.giveBack(writer,later,'later','SYNTHETIC: synthetic',{endRound:true});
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
    const [only,...more]=await claims();assert.deepEqual([only!.text,only!.supports.length,more],['青石港的三号吊机坏了',1,[]],'the writer said the same again, and the library has it once');
    assert.deepEqual((await pool.query(`SELECT round,note->'detail'->'there' AS there FROM ccl_knowledge_digest_notes WHERE note->>'kind'='said_already'`)).rows,[{round:2,there:{id:only!.id,version:only!.version}}]);
  });
});
dbTest('what a writer left open is the next question of the library, and it says which claim and which source it came from',{timeout:90_000},async()=>{
  const script=scripted();await withLibrary(script,async({hand,ask,claims,api,send,context,pool,clock,writerGrant})=>{
    const all=async(who='person')=>(await send(who,'questions',{purpose,limit:200})).data.questions as Question[],own=async(who='person')=>(await all(who)).filter(question=>question.lane==='self');
    const first=await ask('港口的扩建卡在哪？'),{sourceRef}=await hand('事实：青石港的三号吊机坏了。疑问：青石港的三号吊机哪天能修好？\n\n疑问：没有跟着哪一条的？',{questionId:first});await api.rounds!.idle();
    const [claim]=await claims(),[grown,...more]=await own();assert.equal(more.length,0,'one that came up with no claim stays a note');
    assert.deepEqual([grown!.text,grown!.parent,grown!.from,grown!.state,grown!.about,grown!.impact],['青石港的三号吊机哪天能修好？',first,'unknown','waiting',[],2]);assert.deepEqual([grown!.proposedBy,grown!.reviewedBy],[claim!.proposedBy,null]);
    assert.deepEqual(grown!.cameFrom,{claim:{id:claim!.id,version:claim!.version},sourceRef});assert.equal(grown!.createdAt,new Date(T0).toISOString());
    assert.deepEqual((await pool.query('SELECT round FROM ccl_knowledge_question_changes WHERE question_id=$1',[grown!.id])).rows,[{round:1}]);
    // It goes out like any other, with the claim it came up with. What is found for it leads one step further down, where a question counts for less.
    const want=(taker:string)=>send('writer','takeQuestion',{taker,can:['find_sources'],leaseSeconds:600}),asked=(await want('甲')).data.assignment;assert.equal(asked.question.id,first);
    const {question,known}=(await want('甲')).data.assignment;assert.deepEqual([question.id,known],[grown!.id,[{text:'青石港的三号吊机坏了',claim:grown!.cameFrom!.claim,pageRef:null}]]);
    clock.at+=1000;await hand('事实：新吊机要等两年。疑问：青石港的新吊机谁来付钱？疑问：青石港的 三号吊机哪天能修好？',{questionId:grown!.id});await api.rounds!.idle();
    assert.deepEqual((await own()).map(({text,parent,impact})=>[text,parent,impact]),[[grown!.text,first,2],['青石港的新吊机谁来付钱？',grown!.id,1]],'the same words are no second question');
    assert.deepEqual((await pool.query(`SELECT round,question_id,asked_again->>'from' AS from,asked_again#>>'{cameFrom,claim,id}' AS claim FROM ccl_knowledge_question_changes WHERE asked_again IS NOT NULL`)).rows,
      [{round:2,question_id:grown!.id,from:'unknown',claim:(await claims())[1]!.id}],'but where they came up again is written down');
    // Whoever may not read the source does not hear what it leaves open, until a person asks the same.
    assert.deepEqual([(await all('outsider')).map(item=>item.id),(await own('outsider')).length],[[first],0]);
    const away=createPgQuestions(pool,{writerGrant,now:()=>new Date(clock.at)});
    assert.equal(await away.take(context('outsider'),{taker:'合成',can:['find_sources'],leaseSeconds:60},null),null,'nor is it sent out for it');
    await ask(grown!.text,{parent:first});assert.deepEqual((await all('outsider')).map(item=>[item.id,item.from]),[[first,'person'],[grown!.id,'person']]);
  });
});
dbTest('a round adds no more questions than it may, the most important first, and only out of what is done and got in',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,pool,writerGrant,clock,ask})=>{
    const store=port(),person=context('person'),writer=context('writer'),questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(clock.at)}),base=await keep('合成的底子。');
    const made=(id:string,text:string,over:Partial<WrittenClaim>={}):NamedSubmission=>{const draft=factFrom(writer,base,text,over);return {id,made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}};};
    const open=(text:string,{made:claim}:Pick<NamedSubmission,'made'>)=>({kind:'unknown' as const,text,detail:{claim}}),own=async()=>(await questions.list(person,{limit:200})).questions.filter(question=>question.lane==='self').map(({text,impact})=>[text,impact]);
    const work=async(done:object)=>{const task=(await store.next(writer))!;await store.finish(writer,task,{...DONE,...done} as never);},put=async(text:string)=>store.enqueue(person,{sourceRef:await keep(text),questionId:null,leaseId:null});
    const old=await ask('账上早有的？');
    // Much leans on the last claim, the gate turns one away, and one part is not done.
    const low=made('n1','没有靠着它的'),deep=made('n2','靠着它的多'),above=['n3','n4','n5'].map(id=>made(id,`靠着的${id}`,{kind:'explanation',supports:[],because:[deep.made]})),bad=made('n6','段号不对的',{supports:[{sourceRef:base,passage:'p9'}]});
    for(const text of ['合成一','合成二','合成三'])await put(text);
    await work({submissions:[low,deep,...above,bad],notes:[open('先一？',low),open('先二？',low),open('先三？',low),open('账上早有的？',low),open('要紧的？',deep),open('没进来的？',bad),open('不是问句',low)]});assert.deepEqual(await own(),[],'not before the round is over');
    await work({unfinished:true,notes:[open('没做完的？',low)]});await work({notes:[open('后一？',low),open('先一 ？',low)]});assert.equal(await store.next(writer),null);
    assert.deepEqual(await own(),[['要紧的？',3],['先一？',2],['后一？',2]],'each part has its first said before the second of any');
    assert.deepEqual((await pool.query(`SELECT question->>'state' AS state,question->>'lane' AS lane,asked_again IS NULL AS first FROM ccl_knowledge_question_changes WHERE question_id=$1 ORDER BY seq`,[old])).rows,[{state:'waiting',lane:'person',first:true},{state:'waiting',lane:'person',first:false}]);
    // The part that was not done says it again once it is, and a round that ends because the models cannot be asked ends like any other.
    clock.at+=1000;await store.open(writer.scope);const end=(name:string)=>({name,pageRef:null}),arrow=made('n7','两头一起动的',{kind:'drives',drives:{from:end('甲头'),to:end('乙头'),direction:'moves_together',weight:2,statedIn:null}});
    await work({submissions:[arrow],notes:[open('没做完的？',low),open('箭头的？',arrow)]});await put('合成四');const later=(await store.next(writer))!;assert.deepEqual([later.round,(await own()).length],[2,3]);
    await store.giveBack(writer,later,'later','MODEL_RATE_LIMITED: synthetic',{endRound:true});assert.deepEqual((await own()).slice(3),[['没做完的？',2],['箭头的？',2]]);
    // On a map it hangs at the ends of its arrow, for whoever may read the source.
    const onMap=async(who:string)=>new Map((await createPgMap(pool).history(context(who),{questionId:old})).questions.map(({value})=>[value.text,value.about.map(({name})=>name)]));
    assert.deepEqual([[...await onMap('person')],[...await onMap('outsider')]],[[['账上早有的？',[]],['箭头的？',['甲头','乙头']]],[['账上早有的？',[]]]]);
    // A space that may ask nothing by itself asks nothing.
    const quiet=port({selfQuestionsPerRound:0});assert.equal(await quiet.open(writer.scope),true);const last=(await quiet.next(writer))!;await quiet.finish(writer,last,{...DONE,notes:[open('不许问的？',low)]} as never);assert.equal(await quiet.next(writer),null);assert.equal((await own()).length,5);
  });
});
dbTest('what a claim left open is no question where a reader of the source may not see that claim, or what is under it',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,context,pool,writerGrant,clock})=>{
    const store=port(),person=context('person'),writer=context('writer'),outsider=context('outsider'),questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(clock.at)}),take={taker:'合成',can:['find_sources' as const],leaseSeconds:60};
    const keepFor=(text:string,...more:string[])=>createPgLibrarySources(pool,{writerGrant,readerIds:[writer.principal.id,...more]}).put(person,{title:'合成',source:upsert(text,'合成周刊'),features:{},questionId:null,leaseId:null},randomUUID(),()=>undefined);
    const shut=await keepFor('合成的底子。'),open=await keepFor('合成的公告。',outsider.principal.id),end=(name:string)=>({name,pageRef:null}),drives=(from:string,to:string)=>({kind:'drives' as const,drives:{from:end(from),to:end(to),direction:'moves_together' as const,weight:2 as const,statedIn:null}});
    const made=(id:string,ref:KnowledgeRef,text:string,over:Partial<WrittenClaim>={}):NamedSubmission=>{const draft=factFrom(writer,ref,text,over);return {id,made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}};};
    const closed=made('n1',shut,'底子里的',drives('甲头','乙头')),above=made('n2',open,'靠着底子的',{kind:'explanation',supports:[],because:[closed.made]}),against=made('n3',open,'底子说反话的',{opposes:[{sourceRef:shut,passage:'p1'}]}),own=made('n4',open,'公告里的',drives('丙头','丁头'));
    const left=(text:string,{made:claim}:NamedSubmission)=>({kind:'unknown' as const,text,detail:{claim}}),work=async(sourceRef:KnowledgeRef,done:object)=>{await store.enqueue(person,{sourceRef,questionId:null,leaseId:null});await store.finish(writer,(await store.next(writer))!,{...DONE,...done} as never);assert.equal(await store.next(writer),null);};
    const seen=async(who:CapabilityContext)=>(await questions.list(who,{limit:10})).questions.map(({text})=>text),onMap=async(who:CapabilityContext,questionId:string)=>(await createPgMap(pool).history(who,{questionId})).questions.map(({value})=>value.text);
    await work(open,{submissions:[closed,above,against,own],notes:[left('底子的？',closed),left('靠着底子的？',above),left('底子反对的？',against),left('公告的？',own)]});
    assert.equal((await createPgClaimLookup(pool).inForce(person)).length,4);assert.deepEqual([await seen(person),await seen(outsider)],[['公告的？'],['公告的？']]);
    assert.deepEqual((await pool.query(`SELECT note->>'text' AS text FROM ccl_knowledge_digest_notes WHERE note->>'kind'='unknown' ORDER BY seq`)).rows.map(row=>row.text),['底子的？','靠着底子的？','底子反对的？','公告的？'],'all of it stays written down');
    // The other source has fewer readers, and all of them may see its claim. The outsider is not one of them, and hears of the question nowhere.
    await work(shut,{notes:[left('底子的？',closed)]});assert.deepEqual([await seen(person),await seen(outsider)],[['公告的？','底子的？'],['公告的？']]);
    const [mine,hidden]=(await questions.list(person,{limit:10})).questions;assert.deepEqual([await onMap(person,mine!.id),await onMap(outsider,mine!.id)],[['公告的？','底子的？'],['公告的？']]);
    const nothing=(who:CapabilityContext,questionId:string)=>questions.nothingFound(who,{questionId,leaseId:null,why:'not_found',searched:['合成的词'],note:'合成'},randomUUID(),true);
    await assert.rejects(nothing(outsider,hidden!.id),{code:'QUESTION_UNKNOWN'},'not by its id either');assert.equal((await nothing(outsider,mine!.id)).id,mine!.id);assert.equal((await nothing(person,hidden!.id)).id,hidden!.id);
    assert.equal((await questions.take(outsider,take,null))!.question.id,mine!.id);assert.equal(await questions.take(outsider,take,null),null);
    // What is found for it is read with these words among those of sources.
    await store.enqueue(person,{sourceRef:await keepFor('合成的下一份。'),questionId:hidden!.id,leaseId:null});assert.deepEqual((await store.next(writer))!.questions,[{text:'底子的？',wondered:true}]);
  });
});
dbTest('with thirty questions of its own waiting a library adds none, and what came up stays a note',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,pool,writerGrant,clock})=>{
    const store=port(),person=context('person'),writer=context('writer'),questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(clock.at)}),draft=factFrom(writer,await keep('合成的底子。'),'合成的一条');
    const low:NamedSubmission={id:'n1',made:{id:randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}};
    const round=async(source:string,texts:string[],done:object={})=>{await store.enqueue(person,{sourceRef:await keep(source),questionId:null,leaseId:null});await store.finish(writer,(await store.next(writer))!,{...DONE,notes:texts.map(text=>({kind:'unknown' as const,text,detail:{claim:low.made}})),...done} as never);assert.equal(await store.next(writer),null);
      return (await questions.list(person,{limit:200})).questions.map(({text})=>text).slice(29);};
    for(let index=0;index<29;index++)await questions.put(person,{text:`合成的旧问${index}？`,parent:null,about:[],from:'unknown',why:'synthetic'},null);
    assert.deepEqual(await round('合成一',['新一？','新二？','合成的旧问3 ？'],{submissions:[low]}),['新一？'],'there was room for one');
    assert.deepEqual(await round('合成二',['新三？','合成的旧问4？']),['新一？']);
    assert.equal((await pool.query('SELECT 1 FROM ccl_knowledge_question_changes WHERE asked_again IS NOT NULL')).rowCount,2,'the same words again are written down all the same');
    // One that is out waits no more.
    await questions.take(writer,{taker:'合成',can:['find_sources'],leaseSeconds:600},null);assert.deepEqual(await round('合成三',['新四？','新五？']),['新一？','新四？']);
  });
});
dbTest('a batch goes in together: what the gate turns away stays out with whatever leans on it, and a note says why',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,claims,pool,writerGrant,clock})=>{
    const writer=context('writer'),person=context('person'),sourceRef=await keep('合成的一段。\n\n合成的另一段。'),store=port();
    const draft=(text:string,over:Partial<WrittenClaim>={})=>factFrom(writer,sourceRef,text,over);
    const made=(id:string,value:WrittenClaim,model=SMALL):NamedSubmission=>({id,made:{id:randomUUID(),version:randomUUID()},draft:value,searchedAgainst:null,reviewedDraft:claimFingerprint(value,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model}});
    const good=made('n1',draft('站得住的')),bad=made('n2',draft('段号不对的',{supports:[{sourceRef,passage:'p9'}]})),above=(id:string,base:NamedSubmission)=>made(id,draft(`靠着${base.id}`,{kind:'explanation',supports:[],because:[base.made]})),leaning=above('n3',good);
    // Two dry rounds took the question down a step. Something new brings it back.
    const questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(T0)}),{question:{id:questionId}}=await questions.put(person,{text:'合成的老问题？',parent:null,about:[],from:'person',why:'synthetic',impact:3,impactWhy:'合成'},null);
    for(let turn=0;turn<2;turn++){const {lease}=(await questions.take(writer,{taker:'synthetic',can:['find_sources'],leaseSeconds:60},null))!;
      await questions.settle(writer,questionId,lease.id,'digesting',{seconds:60});await questions.settle(writer,questionId,lease.id,'waiting',{foundNew:false});}
    const impact=async()=>(await questions.list(person,{limit:10})).questions.map(question=>question.impact);assert.deepEqual(await impact(),[2]);
    await store.enqueue(person,{sourceRef,questionId,leaseId:null});const task=(await store.next(writer))!;assert.deepEqual(task.questions,[{text:'合成的老问题？',wondered:false}]);
    await store.finish(writer,task,{...DONE,submissions:[good,bad,leaning,above('n4',bad),{...made('n5',draft('没有样子的')),searchedAgainst:{} as never},{...made('n6',draft('审过又改了的')),reviewedDraft:'0'.repeat(64)},made('n7',draft('同一家审的'),LARGE),
      made('n8',draft('绕一圈靠回自己的',{because:[leaning.made],replaces:{claim:good.made,why:'was_wrong'}})),made('n9',draft('排在最后也站得住的'))],notes:[{kind:'dropped',text:'合成',detail:null}]});
    assert.deepEqual((await claims()).map(claim=>claim.text),['站得住的','靠着n1','排在最后也站得住的']);
    assert.deepEqual((await pool.query(`SELECT note->>'kind' AS kind,note->'detail'->>'code' AS code FROM ccl_knowledge_digest_notes ORDER BY seq`)).rows.map(row=>[row.kind,row.code]),
      [['dropped',null],['refused','CLAIM_PASSAGE_UNKNOWN'],['refused','CLAIM_BASIS_UNKNOWN'],['refused','CLAIM_DRAFT_INVALID'],['refused','CLAIM_REVIEWED_ANOTHER_DRAFT'],['refused','CLAIM_SAME_MODEL'],['refused','CLAIM_LEANS_ON_REPLACED']]);
    assert.deepEqual((await createPgClaimLookup(pool).inForce(writer)).map(claim=>claim.text),['站得住的','靠着n1','排在最后也站得住的']);assert.deepEqual(await impact(),[3]);
    await assert.rejects(pool.query('DELETE FROM ccl_knowledge_digest_notes'),/append only|KNOWLEDGE_WRITER_REVOKED/);
    for(const change of [`UPDATE ccl_knowledge_digest_notes SET part=9`,'DELETE FROM ccl_knowledge_digest_notes']){const client=await pool.connect();
      try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,person.scope.projectId,writerGrant);await assert.rejects(client.query(change),/append only/,'not even for whoever may write');}finally{await client.query('ROLLBACK');client.release();}}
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
dbTest('what is left says itself why: whoever waits for a person comes first, and nobody hears of a source they may not read',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,ask,clock,real,send,pool,writerGrant})=>{
    const store=port({modelCallsPerRound:16,modelCallsPerDay:28,roundsPerDay:2,personShare:0}),person=context('person'),writer=context('writer'),{scope}=person,questionId=await ask(),refs=new Map<string,KnowledgeRef>();
    const queue=async(name:string,who='person')=>{const sourceRef=await keep(`合成${name}`);const {id}=await store.enqueue(context(who),{sourceRef,questionId:null,leaseId:null});refs.set(id,sourceRef);return id;};
    const told=async(who='person')=>{const {count,items}=UnfinishedSchema.parse((await store.rounds(context(who),{questionId,limit:1})).unfinished);assert.equal(count,items.length);for(const item of items)assert.deepEqual(item.sourceRef,refs.get(item.job));return items.map(({job,state,why,reason})=>[job,state,why,reason]);};
    const spend=async(task:NonNullable<Awaited<ReturnType<typeof store.next>>>,calls:number)=>{for(let call=0;call<calls;call++)await (await store.begin(scope,task,{step:'read',model:'m'})).end({cost:COST,modelReturned:'m'});};
    assert.deepEqual(await told(),[]);
    const own=await queue('库自己的','feeder'),one=await queue('一'),two=await queue('二');
    assert.deepEqual(await told(),[[one,'queued','in_line',null],[two,'queued','in_line',null],[own,'queued','in_line',null]],'in the order they are served');
    const first=(await store.next(writer))!;assert.deepEqual((await told())[0],[one,'running','being_done',null]);await spend(first,1);await store.finish(writer,first,{...DONE,unfinished:true});
    assert.deepEqual(await told(),[[one,'queued','next_round','PART_UNFINISHED'],[two,'queued','in_line',null],[own,'queued','in_line',null]]);
    const second=(await store.next(writer))!;assert.equal(second.job,two);await store.giveBack(writer,second,'never','SOURCE_UNREADABLE: 合成的原话',{endRound:false});
    assert.deepEqual(await told(),[[two,'failed','needs_person','SOURCE_UNREADABLE'],[one,'queued','next_round','PART_UNFINISHED'],[own,'queued','in_line',null]]);
    assert.deepEqual([await told('outsider'),(await send('feeder','rounds',{questionId,limit:1})).status],[[],403]);
    // The models are away: the round ends, and every one that waits says so.
    const third=(await store.next(writer))!;assert.equal(third.job,own);await store.giveBack(writer,third,'later','MODEL_RATE_LIMITED: synthetic',{endRound:true});
    assert.deepEqual(await told(),[[two,'failed','needs_person','SOURCE_UNREADABLE'],[one,'queued','models_unavailable','MODEL_RATE_LIMITED'],[own,'queued','models_unavailable','MODEL_RATE_LIMITED']]);
    assert.equal(await store.open(scope),true);assert.deepEqual((await told()).slice(1),[[one,'queued','in_line','PART_UNFINISHED'],[own,'queued','in_line','MODEL_RATE_LIMITED']],'a new round is open');
    // The day is used up, first for the library itself and then for everybody.
    const fourth=(await store.next(writer))!;await spend(fourth,2);await store.finish(writer,fourth,{...DONE,last:false});await store.finish(writer,(await store.next(writer))!,DONE);
    assert.deepEqual((await told()).slice(1),[[own,'queued','in_line','MODEL_RATE_LIMITED']],'done is off the list');
    const fifth=(await store.next(writer))!;await spend(fifth,12);await store.finish(writer,fifth,{...DONE,last:false});assert.equal(await store.next(writer),null);
    assert.deepEqual((await told()).slice(1),[[own,'queued','day_used_up',null]]);clock.at+=DAY;assert.deepEqual((await told()).slice(1),[[own,'queued','day_used_up',null]],'the calls go by the real day');
    real.at+=DAY;assert.deepEqual((await told()).slice(1),[[own,'queued','next_round',null]]);
    assert.equal(await store.open(scope),true);await store.finish(writer,(await store.next(writer))!,DONE);assert.equal(await store.next(writer),null);assert.deepEqual((await told()).map(([id])=>id),[two]);
    // A source that is taken back is nobody's work any more, though its job was given up.
    await createPgSourceRegistry(pool,{writerGrant}).revoke(person,refs.get(two)!,1,randomUUID());
    assert.deepEqual(await told(),[]);
  });
});
dbTest('the hundred that are listed begin with whoever waits for a person, and the count is of all of them',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,ask,left})=>{
    const store=port(),person=context('person'),writer=context('writer'),questionId=await ask(),ids:string[]=[];
    for(let index=0;index<102;index++)ids.push((await store.enqueue(person,{sourceRef:await keep(`合成第 ${index} 份`),questionId:null,leaseId:null})).id);
    await store.finish(writer,(await store.next(writer))!,DONE);const second=(await store.next(writer))!;await store.giveBack(writer,second,'again','SYNTHETIC: synthetic');
    const again=(await store.next(writer))!;assert.equal(again.job,second.job);await store.giveBack(writer,again,'again','SYNTHETIC: synthetic');
    const {count,items}=await left(questionId);assert.deepEqual([count,items.length,items.map(item=>item.job)],[101,100,[ids[1],...ids.slice(2,101)]]);assert.deepEqual([items[0]!.why,items[1]!.why],['needs_person','in_line']);
  });
});
dbTest('two spaces share neither rounds nor calls, and where the writer is not at home a source is only kept',{timeout:90_000},async()=>{
  const script=scripted();await withLibrary(script,async({hand,api,pool,claims,send})=>{
    const {job,sourceRef}=await hand('事实：放到隔壁的。',{who:'neighbour',space:ELSEWHERE});assert.deepEqual([job,sourceRef.spaceId],[null,ELSEWHERE],'nobody would ever do it');
    await hand('事实：放在这里的。',{who:'neighbour'});await api.rounds!.idle();
    assert.deepEqual([(await claims()).map(claim=>claim.text),(await pool.query('SELECT space_id FROM ccl_knowledge_digest_jobs')).rows.length],[['放在这里的'],1]);
    assert.equal((await send('person','putBack',{what:'source',title:'合成',source:upsert('合成','合成周刊'),features:{},questionId:null,leaseId:null},undefined,ELSEWHERE)).status,403);
  });
  await withLibrary(null,async({port,keep,context,pool,writerGrant})=>{
    const store=port({modelCallsPerRound:14,modelCallsPerDay:14,roundsPerDay:1}),here={person:context('person'),writer:context('writer')},there={person:elsewhere(here.person),writer:elsewhere(here.writer)};
    const questions=createPgQuestions(pool,{writerGrant}),both=[here,there] as const,asked=new Map<unknown,string>(),jobs=new Map<unknown,string[]>(),look=async(side:typeof here)=>{const {rounds,unfinished}=await store.rounds(side.person,{questionId:asked.get(side)!,limit:100});
      return [rounds.map(round=>[round.round,round.endedAt!==null,round.spent.modelCalls.state==='known'&&round.spent.modelCalls.value]),unfinished.items.map(item=>[item.sourceRef.spaceId,item.why])];};
    for(const side of both){asked.set(side,(await questions.put(side.person,{text:'合成的问题？',parent:null,about:[],from:'person',why:'synthetic',wrongClaim:null},null)).question.id);
      const ids:string[]=[];for(const text of ['一','二'])ids.push((await store.enqueue(side.person,{sourceRef:await keep(`合成${text}`,side.person),questionId:null,leaseId:null})).id);jobs.set(side,ids);}
    const spaceId=here.person.scope.spaceId,task=(await store.next(here.writer))!;assert.equal(task.job,jobs.get(here)![0]);
    for(let call=0;call<14;call++)await (await store.begin(here.person.scope,task,{step:'read',model:'m'})).end({cost:COST,modelReturned:'m'});await store.finish(here.writer,task,DONE);assert.equal(await store.next(here.writer),null);
    assert.deepEqual([await look(here),await look(there)],[[[[1,true,14]],[[spaceId,'day_used_up']]],[[[1,false,0]],[[ELSEWHERE,'in_line'],[ELSEWHERE,'in_line']]]]);
    // One is worked in while the other is, and its round and its day are its own.
    await store.alone(here.person.scope,async()=>{assert.equal(await store.alone(there.person.scope,async()=>{
      const early=(await store.next(there.writer))!;assert.deepEqual([early.round,early.job,early.sourceRef.spaceId],[1,jobs.get(there)![0],ELSEWHERE]);
      await store.giveBack(there.writer,early,'later','SYNTHETIC: synthetic',{endRound:true});assert.equal(await store.open(there.person.scope),true,'the other one has had its round of the day, this one has not');
      const other=(await store.next(there.writer))!;assert.deepEqual([other.round,other.job],[2,early.job]);
      for(let call=0;call<14;call++)await store.begin(there.person.scope,other,{step:'read',model:'m'});await assert.rejects(store.begin(there.person.scope,other,{step:'read',model:'m'}),(error:{code?:string})=>error.code==='MODEL_CALL_LIMIT_REACHED');
      await store.finish(there.writer,other,DONE);}),true);});
    assert.equal(await store.next(there.writer),null);assert.deepEqual([await store.open(here.person.scope),await store.open(there.person.scope)],[false,false]);
  });
});
dbTest('a part is written down once, by whoever is at it, with everything it brought or not at all',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,claims,pool})=>{
    const store=port(),person=context('person'),writer=context('writer'),{scope}=person,sourceRef=await keep('合成的一段。'),{id}=await store.enqueue(person,{sourceRef,questionId:null,leaseId:null});
    const row=async()=>{const {state,done_parts:parts,unfinished,failures}=(await pool.query('SELECT state,done_parts,unfinished,failures FROM ccl_knowledge_digest_jobs WHERE id=$1',[id])).rows[0];return [state,parts,unfinished,failures];};
    const taken=async(task:Parameters<typeof store.finish>[1])=>{for(const unfinished of [false,true])await assert.rejects(store.finish(writer,task,{...DONE,unfinished}),(error:{code?:string})=>error.code==='DIGEST_PART_TAKEN');};
    const first=(await store.next(writer))!;await store.giveBack(writer,first,'later','SYNTHETIC: synthetic');await taken(first);assert.deepEqual(await row(),['queued',0,0,0],'the right part, but nobody is at it');
    await store.finish(writer,(await store.next(writer))!,{...DONE,last:false});const second=(await store.next(writer))!;assert.equal(second.part,1);await taken(first);assert.deepEqual(await row(),['running',1,0,0],'somebody is at it, but at another part');
    const value:WrittenClaim={text:'合成的判断',kind:'fact',times:{happened:null,published:null,due:null},supports:[{sourceRef,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:{principalId:writer.principal.id,kind:'agent',model:LARGE}};
    const made:NamedSubmission={id:'n1',made:{id:randomUUID(),version:randomUUID()},draft:value,searchedAgainst:null,reviewedDraft:claimFingerprint(value,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}};
    // No database keeps this sign, so the note breaks the write after the claim has gone in.
    await assert.rejects(store.finish(writer,second,{...DONE,submissions:[made],notes:[{kind:'unknown',text:'合成\u0000',detail:null}]}));
    assert.deepEqual([await claims(),await row(),(await pool.query('SELECT 1 FROM ccl_knowledge_digest_notes')).rowCount],[[],['running',1,0,0],0]);
    await store.finish(writer,second,{...DONE,submissions:[made]});assert.deepEqual([(await claims()).map(claim=>claim.text),await row()],[['合成的判断'],['done',2,0,0]]);
    for(const why of ['later','again','never'] as const)await store.giveBack(writer,second,why,'SYNTHETIC: synthetic');assert.deepEqual(await row(),['done',2,0,0],'what is done cannot be handed back');
  });
});
dbTest('only the attempt that has a part now writes it down or hands it back, and what is handed back late counts against nobody',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,ask,rounds,pool})=>{
    const store=port(),person=context('person'),writer=context('writer'),{scope}=person,questionId=await ask();await store.enqueue(person,{sourceRef:await keep('合成一'),questionId:null,leaseId:null});
    const row=async()=>{const {state,done_parts:parts,unfinished,failures,tries}=(await pool.query('SELECT state,done_parts,unfinished,failures,tries FROM ccl_knowledge_digest_jobs')).rows[0];return [state,parts,unfinished,failures,tries];};
    const first=(await store.next(writer))!;await store.giveBack(writer,first,'later','SYNTHETIC: synthetic');const second=(await store.next(writer))!;assert.deepEqual([first.part,first.attempt,second.part,second.attempt],[0,1,0,2]);
    for(const unfinished of [false,true])await assert.rejects(store.finish(writer,first,{...DONE,unfinished}),(error:{code?:string})=>error.code==='DIGEST_PART_TAKEN');
    for(const why of ['later','again','never'] as const)await store.giveBack(writer,first,why,'SYNTHETIC: synthetic',{endRound:true});
    assert.deepEqual([await row(),(await rounds(questionId)).map(round=>round.endedAt)],[['running',0,0,0,2],[null]],'the part and the round are somebody else\'s by now');
    // Handed back before anybody looks for what was left lying, it was no process that died. After that it is too late.
    await store.giveBack(writer,second,'later','LOCK_LOST: synthetic');await store.alone(scope,async()=>undefined);assert.deepEqual(await row(),['queued',0,0,0,2]);
    const third=(await store.next(writer))!;await store.alone(scope,async()=>undefined);assert.deepEqual(await row(),['queued',0,0,1,3]);await store.giveBack(writer,third,'later','LOCK_LOST: synthetic');assert.deepEqual(await row(),['queued',0,0,1,3]);
    await store.finish(writer,(await store.next(writer))!,DONE);assert.deepEqual(await row(),['done',1,0,0,4]);
  });
});
dbTest('half done goes before not begun, and a call that never reached a model costs nothing',{timeout:90_000},async()=>{
  await withLibrary(null,async({port,keep,context,ask,rounds})=>{
    const store=port({modelCallsPerRound:14}),person=context('person'),writer=context('writer'),{scope}=person,questionId=await ask();
    const [one,two]=[await store.enqueue(person,{sourceRef:await keep('合成一'),questionId:null,leaseId:null}),await store.enqueue(person,{sourceRef:await keep('合成二'),questionId:null,leaseId:null})];
    const first=(await store.next(writer))!;await store.finish(writer,first,{...DONE,unfinished:true});const second=(await store.next(writer))!;assert.deepEqual([first.job,second.job],[one.id,two.id]);
    for(let call=0;call<15;call++)await (await store.begin(scope,second,{step:'read',model:'m'})).end({failed:new ProviderOutputError('MODEL_CALL_STOPPED','synthetic',{cost:{...COST,modelCalls:{state:'known',value:0}},modelReturned:null,requestId:null})});
    assert.deepEqual((await rounds(questionId))[0]!.spent.modelCalls,{state:'known',value:0},'more of them than the round has calls');
    await store.finish(writer,second,{...DONE,last:false});await store.giveBack(writer,(await store.next(writer))!,'later','SYNTHETIC: synthetic',{endRound:true});
    assert.equal(await store.open(scope),true);const next=(await store.next(writer))!;assert.deepEqual([next.job,next.part],[two.id,1],'the other one came first, but nothing of it is done');
  });
});
dbTest('a passage longer than a search may be is worked through like any other',{timeout:90_000},async()=>{
  const table=`| 青石港的吊机 |\n| ${'𠮷'.repeat(1150)} |`,text=`事实：青石港的三号吊机坏了。\n\n${table}`;
  assert.ok(cutPassages(text).some(item=>item.text.length>2000),'the table stays in one piece');
  const script=scripted();await withLibrary(script,async({hand,claims,api,ask,left})=>{
    const questionId=await ask();await hand('事实：青石港的吊机是合成的。',{publisher:'合成日报'});await api.rounds!.idle();await hand(text);await api.rounds!.idle();
    assert.deepEqual([(await claims()).map(claim=>claim.text),await left(questionId)],[['青石港的吊机是合成的','青石港的三号吊机坏了'],{count:0,items:[]}]);
  });
});
dbTest('when the connection that keeps others out breaks, the part is handed back and the service stays up',{timeout:90_000},async()=>{
  let kill:(()=>Promise<void>)|null=null,cut=true;
  const script=scripted(async(step,_text,signal)=>{if(step!=='read'||!kill)return;const now=kill;kill=null;const ended=new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));await now();
    // The first time the call is cut short. The second time the work hears of the trouble by itself, perhaps before anybody else does.
    if(cut)await ended;else throw new Error('Connection terminated unexpectedly');});
  await withLibrary(script,async({hand,claims,api,ask,left,pool,context})=>{
    const questionId=await ask(),key=`${context('person').scope.projectId}/${context('person').scope.spaceId}`;
    const holder=async()=>(await pool.query<{pid:number}>(`SELECT pid FROM pg_locks WHERE locktype='advisory' AND granted AND classid::bigint=hashtext('ccl_knowledge_rounds')::bigint&4294967295 AND objid::bigint=hashtext($1)::bigint&4294967295`,[key])).rows.map(row=>row.pid);
    const breaks=async()=>{const [pid,...others]=await holder();assert.ok(pid&&!others.length);await pool.query('SELECT pg_terminate_backend($1)',[pid]);};kill=breaks;
    const {job}=await hand('事实：青石港的三号吊机坏了。');await api.rounds!.idle();
    assert.deepEqual([script.seen.map(call=>call.step),await claims(),(await left(questionId)).items.map(item=>[item.job,item.state,item.reason])],[['read'],[],[[job!.id,'queued','LOCK_LOST']]]);
    assert.deepEqual([(await pool.query('SELECT failures FROM ccl_knowledge_digest_jobs')).rows,await holder()],[[{failures:0}],[]]);
    cut=false;kill=breaks;await api.rounds!.tick();await api.rounds!.idle();
    assert.deepEqual([(await pool.query('SELECT state,failures,tries,reason FROM ccl_knowledge_digest_jobs')).rows,await holder()],[[{state:'queued',failures:0,tries:2,reason:'LOCK_LOST: The connection that kept others out broke'}],[]]);
    await api.rounds!.tick();await api.rounds!.idle();assert.deepEqual([(await claims()).length,(await left(questionId)).count,await holder()],[1,0,[]]);
  });
});

dbTest('a question goes back in line once all that was handed in for it is worked through, and that is one round',{timeout:90_000},async()=>{
  await withLibrary(null,async({pool,writerGrant,clock,real,context,port,keep})=>{
    const store=port(),person=context('person'),writer=context('writer'),questions=createPgQuestions(pool,{writerGrant,now:()=>new Date(clock.at),realNow:()=>real.at});
    const ask=async(text:string,impact:1|3)=>(await questions.put(person,{text,parent:null,about:[],from:'person',why:'synthetic',impact,impactWhy:'合成'},null)).question.id,first=await ask('合成的第一道？',3);
    const take=async(taker='甲')=>await questions.take(person,{taker,can:['find_sources'],leaseSeconds:60},null),nothing=(leaseId:string)=>questions.nothingFound(person,{questionId:first,leaseId,why:'not_found',searched:['合成的词'],note:'合成：没有别的了'},randomUUID(),true);
    const kept=new Map<string,KnowledgeRef>(),source=async(text:string)=>{const ref=kept.get(text)??await keep(text);kept.set(text,ref);return ref;},bring=async(text:string,leaseId:string)=>store.enqueue(person,{sourceRef:await source(text),questionId:first,leaseId});
    const work=async(outcome:Partial<typeof DONE>|'never'={})=>{const task=(await store.next(writer))!;if(outcome==='never')await store.giveBack(writer,task,'never','SYNTHETIC: synthetic');else await store.finish(writer,task,{...DONE,...outcome});return task;};
    const stands=async(id=first)=>{const row=(await pool.query(`SELECT question->>'state' AS state,(question->>'impact')::int AS impact,dry_rounds,lost_digests,handed_in,found_new FROM ccl_knowledge_questions WHERE id=$1`,[id])).rows[0];return [row.state,row.impact,row.dry_rounds,row.lost_digests,row.handed_in.length,row.found_new];};
    const history=async()=>(await pool.query<{at:Date;state:string;round:number|null}>(`SELECT at,question->>'state' AS state,round FROM ccl_knowledge_question_changes WHERE question_id=$1 ORDER BY seq`,[first])).rows.map(({at,state,round})=>[at.getTime()-T0,state,round]);
    const news=async(text:string):Promise<Partial<typeof DONE>>=>{const value=factFrom(writer,await source('合成的底子。'),text);
      return {submissions:[{id:'n1',made:{id:randomUUID(),version:randomUUID()},draft:value,searchedAgainst:null,reviewedDraft:claimFingerprint(value,null),reviewedBy:{principalId:'library-reviewer',kind:'agent',model:SMALL}}] as never};};

    // Two sources, and "nothing more": one round without anything new, and not before the last of them is done.
    const one=(await take())!;assert.deepEqual(await stands(),['taken',3,0,0,0,false]);
    const again=await bring('合成一',one.lease.id);await bring('合成一',one.lease.id);await bring('合成二',one.lease.id);assert.deepEqual(await stands(),['taken',3,0,0,2,false]);
    assert.equal((await nothing(one.lease.id)).state,'digesting');assert.deepEqual([await take('乙'),await stands()],[null,['digesting',3,0,0,2,false]]);
    clock.at+=1000;await work();await work();assert.deepEqual(await stands(),['digesting',3,0,0,2,false],'the last one is done, and the next look sees it');
    assert.equal(await store.next(writer),null);assert.deepEqual([await stands(),(await history()).at(-1)],[['waiting',3,1,0,0,false],[1000,'waiting',1]]);

    // Whoever comes for another one is through with the first, but only by the same name. Something new in one of two is something new.
    const two=(await take())!,second=await ask('合成的第二道？',1);await bring('合成三',two.lease.id);await bring('合成四',two.lease.id);
    const other=(await take('乙'))!;assert.deepEqual([other.question.id,(await stands())[0]],[second,'taken']);
    const third=await ask('合成的第三道？',1);assert.equal((await take())!.question.id,third);assert.deepEqual(await stands(),['digesting',3,1,0,2,false]);
    await work(await news('合成：新的一句'));assert.deepEqual(await stands(),['digesting',3,0,0,2,true]);await work();assert.equal(await store.next(writer),null);assert.deepEqual(await stands(),['waiting',3,0,0,0,false]);
    // One that is only held stays with whoever has it.
    const three=(await take())!;assert.deepEqual([three.question.id,(await stands(third))[0]],[first,'taken']);

    // The lease runs out on its own, and what came in under it still counts, dated by when it ran out and when the work was done.
    await bring('合成五',three.lease.id);
    const ended=clock.at+60_000-T0;clock.at+=90_000;real.at+=90_000;await work();assert.deepEqual(await stands(),['digesting',3,0,0,1,false]);clock.at+=5000;assert.equal(await store.next(writer),null);
    assert.deepEqual([await stands(),(await history()).slice(-2).map(([at,state])=>[at,state])],[['waiting',3,1,0,0,false],[[ended,'digesting'],[clock.at-T0,'waiting']]]);

    // Known sources bring nothing new and need no work. One that could not be worked through leaves open what was in it.
    const four=(await take())!;assert.equal((await bring('合成一',four.lease.id)).id,again.id);assert.equal((await nothing(four.lease.id)).impact,2);assert.deepEqual(await stands(),['waiting',2,0,0,0,false]);
    for(const [lost,state] of [[1,'waiting'],[2,'waiting'],[0,'parked']] as const){
      const {lease}=(await questions.take(person,{taker:`合成${lost}`,can:['find_sources'],leaseSeconds:60},null))!;await bring('合成六',lease.id);
      assert.equal((await nothing(lease.id)).state,'digesting');await work('never');assert.equal(await store.next(writer),null);assert.deepEqual(await stands(),[state,2,0,lost,0,false]);}

    // Something new for a question that was put aside, and it is asked again for what it was worth at first.
    await store.enqueue(person,{sourceRef:await keep('合成七'),questionId:first,leaseId:null});await work(await news('合成：又一句新的'));assert.deepEqual(await stands(),['waiting',3,0,0,0,false]);
  });
});
