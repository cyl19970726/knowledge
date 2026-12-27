import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import express from 'express';
import pg from 'pg';
import {SourceUpsertSchema,type KnowledgeRef,type SourceUpsert} from '@commerce/knowledge-contracts';
import {EnvelopeV2Schema,V2_PORTS,type Question,type Source} from '@commerce/knowledge-contracts/v2';
import {createPutBack,createSourceApplication,type CapabilityContext,type OnStored} from '@commerce/knowledge-application';
import {createPgLibrarySources,createPgQuestions,createPgSourceFeatures,createPgSourcePassages,createPgSourceRegistry} from '@commerce/knowledge-service-adapter';
import {cutPassages} from '@commerce/knowledge-core/passages';
import {createKnowledgeStore} from '@commerce/knowledge-core/store';
import {assertKnowledgeWriterAuthority} from '@commerce/knowledge-core/writer-authority';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {seedKnowledgeSyntheticFixture} from '../../../scripts/runtime/knowledge-synthetic-fixture.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal,type KnowledgeApiConfig} from '../src/index.ts';
import {mountV2} from '../src/v2-route.ts';

/** Engineering only: every text and name is synthetic, every schema is disposable. */
const url=readTestDatabase(),dbTest=url?test:test.skip;
const T0=Date.parse('2026-11-20T00:00:00.000Z'),MINUTE=60_000,OTHER='synthetic-other-space',purpose='exploration_reading';
const TEXT='# 合成图书船公告\n\n船上的儿童书，已经借空了，下一次靠岸的时候会补上新的绘本。\n\n一位合成的船员说，下次停靠改到了五月。';
const sourceOf=(text=TEXT,over:Partial<SourceUpsert>={}):SourceUpsert=>SourceUpsertSchema.parse({externalIdentity:{adapterId:'manual',externalObjectId:randomUUID(),externalVersion:'1'},
  expectedSourceHead:null,sourceSchemaVersion:'document-text@1',contentDigest:createHash('sha256').update(text).digest('hex'),custody:{mode:'managed_copy',text},sourceKind:'document',author:null,publisher:'合成船务',
  acquirer:'v2-sources-test',publishedAt:'2026-04-30T23:30:00-05:00',obtainedAt:'2026-11-20T00:00:00.000Z',assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],
  limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only',...over});
const handIn=(over:Record<string,unknown>={})=>({what:'source',title:'合成的标题',source:sourceOf(),features:{},questionId:null,leaseId:null,...over});
type PortName='putBack'|'readSource'|'search'|'putQuestion'|'takeQuestion'|'questions';
type Send=(who:string,name:PortName,body:unknown,options?:{key?:string|null;space?:string;query?:string;at?:string})=>Promise<{status:number;body:any}>;
const inSchema=async(run:(pool:pg.Pool)=>Promise<void>)=>{
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_sources_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`});
  try{await run(pool);}finally{await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
};
async function listening(config:Omit<KnowledgeApiConfig,'port'>,servers:Server[]):Promise<string>{
  const server=await (await createKnowledgeApi({...config,port:0})).listen();servers.push(server);
  const address=server.address();assert.ok(address&&typeof address!=='string');return `http://127.0.0.1:${address.port}`;
}
type Library={pool:pg.Pool;projectId:string;spaceId:string;config:KnowledgeApiConfig;clock:{at:number};send:Send;start(config:KnowledgeApiConfig):Promise<string>;contextOf(who:string,actions?:string[]):CapabilityContext};
/** An empty library plus whoever hands things in: `finder` and `rival` are agents, `feeder` is a service, `judge` only proposes features, `reader` may write nothing, `stranger` is not among the readers. */
const withLibrary=(run:(library:Library)=>Promise<void>)=>inSchema(async pool=>{
  const clock={at:T0},library=await openEmptyLibrary(pool,{now:()=>new Date(clock.at)}),{projectId,spaceId}=library,tokens:Record<string,string>={...library.tokens},servers:Server[]=[];
  const extra=(name:string,kind:'human'|'agent'|'service',actions:string[]):ApiPrincipal=>{tokens[name]=`synthetic-${randomUUID()}`;
    return {tokenSha256:tokenSha256(tokens[name]),principal:{id:`synthetic-${name}`,clientInstallationId:`synthetic-${name}`,projectId,spaceIds:[spaceId,OTHER],purposes:[purpose],actor:{kind,model:kind==='agent'?`synthetic-${name}-model`:null}},
      capabilities:{actions,adapterIds:['manual'],rightsPolicyIds:['synthetic-local-only']}};};
  const writes=['sources:write','questions:read','questions:write','questions:take'];
  const principals=[...library.api.principals!,extra('finder','agent',writes),extra('rival','agent',writes),extra('feeder','service',writes),extra('judge','agent',['sources:features']),extra('reader','agent',[]),extra('stranger','human',writes)];
  const config:KnowledgeApiConfig={...library.api,principals,sourceReaderIds:principals.map(entry=>entry.principal.id).filter(id=>id!=='synthetic-stranger')};
  const start=(value:KnowledgeApiConfig)=>listening(value,servers);
  try{
    const base=await start(config);
    const send:Send=async(who,name,body,{key=randomUUID(),space=spaceId,query='',at=base}={})=>{
      const response=await fetch(`${at}/api/v2/projects/${projectId}/spaces/${space}/knowledge${V2_PORTS[name].path}${query}`,{method:'POST',
        headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json',...key===null?{}:{'idempotency-key':key}},body:JSON.stringify(body)});
      return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():null};};
    const contextOf=(who:string,actions?:string[]):CapabilityContext=>{const entry=principals.find(item=>item.tokenSha256===tokenSha256(tokens[who]))!;
      return {scope:{projectId,spaceId},principal:entry.principal,purpose,authorization:{...entry.capabilities,...actions?{actions}:{}}};};
    await run({pool,projectId,spaceId,config,clock,send,start,contextOf});
  }finally{for(const server of servers)await new Promise(resolve=>server.close(resolve));}
});
const stored=async(send:Send,who:string,body:unknown,options:Parameters<Send>[3]={}):Promise<KnowledgeRef>=>{
  const answer=await send(who,'putBack',body,options);assert.equal(answer.status,200,JSON.stringify(answer.body));
  const data=EnvelopeV2Schema(V2_PORTS.putBack.result).parse(answer.body).data;assert.ok(data.what==='source');assert.equal(data.job,null);return data.sourceRef;};
const readBack=async(send:Send,who:string,sourceRef:KnowledgeRef,over:object={}):Promise<Source>=>{
  const answer=await send(who,'readSource',{sourceRef,purpose,...over},{key:null});assert.equal(answer.status,200,JSON.stringify(answer.body));
  return EnvelopeV2Schema(V2_PORTS.readSource.result).parse(answer.body).data;};
const refusal=async(answer:ReturnType<Send>)=>{const {status,body}=await answer;return [status,body.code];};
const rows=async(pool:pg.Pool,table:string)=>(await pool.query<{row:unknown}>(`SELECT to_jsonb(r) AS row FROM ccl_knowledge_${table} r ORDER BY to_jsonb(r)::text`)).rows.map(item=>item.row);
/** The pages and whatever decides if one still stands. */
const pages=async(pool:pg.Pool)=>Object.fromEntries(await Promise.all(['revisions','heads','deps','publications','invalidities'].map(async table=>[table,await rows(pool,table)] as const)));
/** The same, plus the epoch, the events and the sources: what a new title or feature may not move either. */
const everything=async(pool:pg.Pool)=>({...await pages(pool),...Object.fromEntries(await Promise.all(['projects','events','source_heads','source_versions','source_passages'].map(async table=>[table,await rows(pool,table)] as const)))});

test('over the wire: one envelope, the job once it is there, and an honest word on what was stored',async()=>{
  const scope={projectId:'synthetic-project',spaceId:'synthetic-space'},sourceRef={...scope,domain:'source' as const,objectId:randomUUID(),versionId:randomUUID(),contentDigest:null},job={id:randomUUID(),state:'queued' as const};
  const app=express();app.use(express.json());let broken=false;
  app.use((_req,res,next)=>{res.locals.principal={id:'finder',clientInstallationId:'finder',projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:[purpose],actor:{kind:'agent',model:'synthetic-model'}};next();});
  mountV2({app,now:()=>new Date(T0),warnings:[],capabilities:()=>({actions:['sources:write'],adapterIds:['manual'],rightsPolicyIds:['synthetic-local-only']})},'putBack',
    createPutBack({port:{put:async()=>sourceRef},onStored:async()=>{if(broken)throw new Error('synthetic break');return job;}}));
  const server=app.listen(0,'127.0.0.1');
  try{await new Promise(resolve=>server.once('listening',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');
    const send=async(body:unknown,query='')=>{const response=await fetch(`http://127.0.0.1:${address.port}/api/v2/projects/${scope.projectId}/spaces/${scope.spaceId}/knowledge/put-back${query}`,
      {method:'POST',headers:{'content-type':'application/json','idempotency-key':'synthetic'},body:JSON.stringify(body)});return {status:response.status,body:await response.json() as any};};
    const answer=await send(handIn());assert.equal(answer.status,200);assert.deepEqual(EnvelopeV2Schema(V2_PORTS.putBack.result).parse(answer.body).data,{what:'source',sourceRef,job});
    assert.deepEqual(await refusal(send({what:'withdraw',sourceRef,reason:'合成的理由'})),[501,'PUT_BACK_KIND_UNSUPPORTED']);
    assert.deepEqual(await refusal(send(handIn({leaseId:randomUUID()}))),[400,'INVALID_REQUEST'],'a lease without its question');
    assert.deepEqual(await refusal(send(handIn({title:'  '}))),[400,'INVALID_REQUEST']);
    assert.deepEqual(await refusal(send(handIn(),'?purpose=marketing_decision')),[403,'SCOPE_FORBIDDEN']);
    broken=true;const {status,body}=await send(handIn());
    assert.deepEqual([status,body.code,body.commitStatus,body.retryable],[503,'PUT_BACK_UNFINISHED','committed',true]);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

dbTest('a source handed in reads back word for word, with its title, its features and who each passage has it from',{timeout:90_000},async()=>withLibrary(async({pool,config,send,contextOf})=>{
  const ref=await stored(send,'person',handIn({title:' 合成船期的变动 ',features:{kind:'report',side:'合成的立场'}}));
  const source=await readBack(send,'reader',ref),passages=cutPassages(TEXT);
  assert.ok(passages.length>1);assert.deepEqual(source.passages,passages.map(({id,text})=>({id,text,heardFrom:null,leanedOnBy:[]})));
  for(const item of source.passages)assert.ok(TEXT.includes(item.text));
  assert.deepEqual([source.title,source.record.ref,source.record.provenance?.publisher],['合成船期的变动',ref,'合成船务']);
  assert.deepEqual([source.features.kind,source.features.side,source.features.publisher,source.features.publishedAt],['report','合成的立场','合成船务','2026-04-30']);
  assert.deepEqual((await readBack(send,'reader',ref,{passages:['p2','p99']})).passages,[source.passages[1]]);

  const registry=createPgSourceRegistry(pool,{writerGrant:config.writerGrant}),cut=createPgSourcePassages(pool),features=createPgSourceFeatures(pool,{writerGrant:config.writerGrant,sources:registry,passages:cut});
  await features.propose(contextOf('judge'),ref,{model:'synthetic-model',features:{},heardFrom:[{passage:'p2',heardFrom:{name:'合成船员'}}]},randomUUID());
  const heard=await readBack(send,'reader',ref);assert.deepEqual(heard.passages.map(item=>item.heardFrom),[null,{name:'合成船员'}]);assert.equal(heard.title,'合成船期的变动','a proposal leaves the title alone');
  // A source that never came with a title is still read by its own.
  const plain=await createSourceApplication(registry).upsert(contextOf('finder'),sourceOf(),randomUUID());
  assert.equal((await readBack(send,'finder',plain.ref)).title,'合成图书船公告');
  const {hits}=await cut.search(contextOf('finder'),'下次停靠改到了几月');
  assert.deepEqual(new Map(hits.map(hit=>[hit.sourceRef.versionId,hit.title])),new Map([[ref.versionId,'合成船期的变动'],[plain.ref.versionId,'合成图书船公告']]));
}));

dbTest('a person, an agent and a service each fill cells under their own name, and no agent undoes what others filled',{timeout:90_000},async()=>withLibrary(async({pool,config,send,contextOf})=>{
  const known={kind:'report',publisher:'合成别家',side:'合成的立场'};
  const cells=async(who:string)=>{const {features}=await readBack(send,who,await stored(send,who,handIn({features:known})));return [features.kind,features.by.kind,features.publisher,features.by.publisher];};
  assert.deepEqual(await cells('person'),['report',undefined,'合成别家',undefined]);
  assert.deepEqual(await cells('feeder'),['report','program','合成别家','program']);
  assert.deepEqual(await cells('finder'),['report',{model:'synthetic-finder-model'},'合成别家',{model:'synthetic-finder-model'}]);

  const features=createPgSourceFeatures(pool,{writerGrant:config.writerGrant,sources:createPgSourceRegistry(pool,{writerGrant:config.writerGrant}),passages:createPgSourcePassages(pool)});
  const byPerson=await stored(send,'person',handIn({features:known})),late=await features.propose(contextOf('judge'),byPerson,{model:'synthetic-model',features:{kind:'data',side:'合成的新立场'},heardFrom:[]},randomUUID());
  assert.deepEqual(late.kept,['kind','side'],'no later model either');

  const source=sourceOf(),first=await stored(send,'finder',handIn({source,features:{kind:'report',side:'合成的立场'}}));
  await features.propose(contextOf('person',['sources:features']),first,{model:null,features:{kind:'original_document'},heardFrom:[]},randomUUID());
  await features.propose(contextOf('judge'),first,{model:'synthetic-model',features:{mentions:[{name:'合成船员',pageRef:null}]},heardFrom:[]},randomUUID());
  const before=await everything(pool);
  const again=handIn({source:{...source,expectedSourceHead:first.versionId,obtainedAt:'2026-11-21T00:00:00.000Z'},title:'合成的新标题',features:{kind:'data',side:'合成的新立场',mentions:[{name:'合成别人',pageRef:null}]}});
  assert.deepEqual(await stored(send,'finder',again),first,'the same source, so no new version');
  const now=await readBack(send,'reader',first);
  assert.equal(now.title,'合成的新标题');
  assert.deepEqual([now.features.kind,now.features.by.kind],['original_document',undefined],'a person settled it');
  assert.deepEqual([now.features.mentions,now.features.by.mentions],[[{name:'合成船员',pageRef:null}],{model:'synthetic-model'}],'another agent found it out');
  assert.deepEqual([now.features.side,now.features.by.side],['合成的新立场',{model:'synthetic-finder-model'}],'its own word it may change');
  assert.deepEqual(await everything(pool),before,'no version, epoch, event or invalidity');
}));

dbTest('publisher and day can be put right by sending again, but not over what somebody else found',{timeout:90_000},async()=>withLibrary(async({pool,config,send,contextOf})=>{
  const features=createPgSourceFeatures(pool,{writerGrant:config.writerGrant,sources:createPgSourceRegistry(pool,{writerGrant:config.writerGrant}),passages:createPgSourcePassages(pool)});
  const source=sourceOf(),ref=await stored(send,'finder',handIn({source})),same={...source,expectedSourceHead:ref.versionId},before=await everything(pool);
  const cells=async()=>{const {publisher,publishedAt,by}=(await readBack(send,'reader',ref)).features;return [publisher,publishedAt,by.publisher,by.publishedAt];},mine={model:'synthetic-finder-model'};
  assert.deepEqual(await cells(),['合成船务','2026-04-30',mine,mine]);
  assert.deepEqual(await stored(send,'finder',handIn({source:{...same,publisher:'合成船务局',publishedAt:'2026-05-02T00:00:00+08:00'}})),ref);
  assert.deepEqual(await cells(),['合成船务局','2026-05-02',mine,mine]);
  await stored(send,'finder',handIn({source:{...same,publisher:null,publishedAt:null}}));assert.deepEqual(await cells(),['合成船务局','2026-05-02',mine,mine],'leaving it out takes nothing back');
  await features.propose(contextOf('person',['sources:features']),ref,{model:null,features:{publisher:'合成总社'},heardFrom:[]},randomUUID());
  await features.propose(contextOf('judge'),ref,{model:'synthetic-model',features:{publishedAt:'2026-05-03'},heardFrom:[]},randomUUID());
  await stored(send,'finder',handIn({source:same}));
  assert.deepEqual(await cells(),['合成总社','2026-05-03',undefined,{model:'synthetic-model'}]);
  assert.deepEqual(await everything(pool),before,'no version, epoch, event or invalidity');
}));

dbTest('a passage heard from a source the reader cannot read says so and does not name it',{timeout:90_000},async()=>withLibrary(async({pool,config,send,contextOf})=>{
  const registry=createPgSourceRegistry(pool,{writerGrant:config.writerGrant}),features=createPgSourceFeatures(pool,{writerGrant:config.writerGrant,sources:registry,passages:createPgSourcePassages(pool)});
  const heardOf=async(from:KnowledgeRef)=>{const ref=await stored(send,'finder',handIn({source:sourceOf(`${TEXT}\n\n${randomUUID()}`)}));
    await features.propose(contextOf('judge'),ref,{model:'synthetic-model',features:{},heardFrom:[{passage:'p1',heardFrom:{sourceRef:from}},{passage:'p2',heardFrom:{name:'合成船员'}}]},randomUUID());return ref;};
  const look=async(who:string,ref:KnowledgeRef)=>{const source=await readBack(send,who,ref);return [source.passages[0].heardFrom,source.record.limitations];};
  const open=await stored(send,'finder',handIn()),fromOpen=await heardOf(open);
  assert.deepEqual(await look('reader',fromOpen),[{sourceRef:open},['Synthetic test']]);
  const hidden=[null,['Synthetic test','p1另有出处，你看不到。']];
  // Handed in while only its sender may read it.
  const closed=(await registry.upsert(contextOf('finder'),sourceOf(),randomUUID())).ref;
  const fromClosed=await heardOf(closed);
  assert.deepEqual(await look('finder',fromClosed),[{sourceRef:closed},['Synthetic test']]);assert.deepEqual(await look('reader',fromClosed),hidden);
  assert.deepEqual(await look('finder',await heardOf({...closed,versionId:randomUUID()})),hidden,'not there at all');
  await registry.revoke(contextOf('finder',['sources:revoke']),open,1,randomUUID());
  assert.deepEqual(await look('finder',fromOpen),hidden,'taken back');
  assert.deepEqual((await features.readSource(contextOf('finder'),fromOpen))!.passages[0].heardFrom,{sourceRef:open},'the library itself still counts by it');
}));

dbTest('the same key answers the same and stores once; another version, another owner and a changed text are told apart',{timeout:90_000},async()=>withLibrary(async({pool,send})=>{
  const key=randomUUID(),source=sourceOf(),body=handIn({source,features:{kind:'report'}}),first=await send('finder','putBack',body,{key});assert.equal(first.status,200);
  const ref=first.body.data.sourceRef as KnowledgeRef,before=await everything(pool);
  assert.deepEqual((await send('finder','putBack',body,{key})).body.data,first.body.data);
  assert.deepEqual(await refusal(send('finder','putBack',{...body,title:'合成的另一个标题'},{key})),[409,'IDEMPOTENCY_CONFLICT']);
  assert.deepEqual(await refusal(send('finder','putBack',body,{key:null})),[400,'IDEMPOTENCY_KEY_REQUIRED']);
  assert.deepEqual(await everything(pool),before);
  const same={...source,expectedSourceHead:ref.versionId};
  await stored(send,'finder',{...body,source:same,title:'合成的另一个标题'});assert.deepEqual((await send('finder','putBack',body,{key})).body.data,first.body.data);
  assert.equal((await readBack(send,'finder',ref)).title,'合成的另一个标题','a late repeat does not bring the old title back');

  const now=await everything(pool),blind=(over:object={},version='合成的另一个叫法')=>send('finder','putBack',{...body,source:{...source,externalIdentity:{...source.externalIdentity,externalVersion:version},...over}});
  for(const again of [blind({},source.externalIdentity.externalVersion),blind()])assert.deepEqual((await again).body.data.sourceRef,ref,'the same words again need not say which version is there');
  assert.deepEqual(await everything(pool),now,'and make no new one');
  // Fetched by another hand, or with other notes: still the same words. What was not stored is said, on a repeat as well.
  const noted={...body,source:{...source,acquirer:'v2-sources-test-again',limitations:['Synthetic test','合成的另一条']}},notedKey=randomUUID();
  for(let round=0;round<2;round++){const answer=await send('finder','putBack',noted,{key:notedKey});assert.deepEqual([answer.status,answer.body.data.sourceRef,answer.body.warnings.map((text:string)=>/有 1 条没存下/.test(text))],[200,ref,[true]]);}
  assert.deepEqual((await blind({acquirer:'v2-sources-test-again',limitations:[]})).body.warnings,[],'nothing was lost');
  assert.deepEqual((await readBack(send,'finder',ref)).record.limitations,['Synthetic test']);
  assert.deepEqual(await refusal(send('finder','putBack',{...noted,source:{...noted.source,expectedSourceHead:ref.versionId}})),[409,'SOURCE_VERSION_CONFLICT'],'whoever names the version has to send all of it');
  const kept=await readBack(send,'finder',ref);await blind({publisher:'合成的新发布者'});
  assert.deepEqual([kept.title,await readBack(send,'finder',ref)],['合成的另一个标题',kept],'whoever has not seen what is there does not undo what was put right');
  const other=await blind({custody:{mode:'managed_copy',text:`${TEXT}。`},contentDigest:sourceOf(`${TEXT}。`).contentDigest});
  assert.deepEqual([other.status,other.body.code,other.body.retryable,other.body.message.includes(ref.versionId)],[409,'SOURCE_HEAD_CONFLICT',false,true],'other words do, and hear which one it is');
  assert.deepEqual(await refusal(blind({expectedSourceHead:randomUUID()})),[409,'SOURCE_HEAD_CONFLICT'],'a version that is not the one there');
  assert.deepEqual(await refusal(send('rival','putBack',{...body,source:same})),[403,'SOURCE_OWNER_FORBIDDEN']);
  const nosy=await send('rival','putBack',body);assert.deepEqual([nosy.status,nosy.body.code,nosy.body.message.includes(ref.versionId)],[409,'SOURCE_HEAD_CONFLICT',false],'nobody else hears it');
  const changed=`${TEXT}\n\n合成的补充。`,next=sourceOf(changed,{externalIdentity:source.externalIdentity,expectedSourceHead:ref.versionId});
  assert.deepEqual(await refusal(send('finder','putBack',{...body,source:next})),[409,'SOURCE_VERSION_CONFLICT']);
  const newer=await stored(send,'finder',{...body,title:'合成的第二版',source:{...next,externalIdentity:{...source.externalIdentity,externalVersion:'2'}}});
  assert.equal(newer.objectId,ref.objectId);assert.notEqual(newer.versionId,ref.versionId);
  assert.deepEqual([(await readBack(send,'finder',ref)).title,(await readBack(send,'finder',newer)).title],['合成的另一个标题','合成的第二版']);
  assert.deepEqual(await refusal(send('finder','putBack',{...body,source:{...same,expectedSourceHead:newer.versionId}})),[409,'SOURCE_VERSION_CONFLICT'],'an old version does not come back as the new one');
  assert.deepEqual((await send('finder','putBack',body,{key})).body.data,first.body.data,'and the first key still answers the same');
}));

dbTest('a source handed in for a question needs that question here, and a lease that still holds it',{timeout:90_000},async()=>withLibrary(async({pool,clock,send,config,contextOf})=>{
  const ask=async(text:string,space?:string)=>(await send('finder','putQuestion',{text,parent:null,about:[],from:'unknown',why:'synthetic',wrongClaim:null},{space})).body.data.question as Question;
  const elsewhere=await ask('合成：别处的题',OTHER),first=await ask('合成：第一道'),second=await ask('合成：第二道');
  const take=async()=>(await send('finder','takeQuestion',{taker:'synthetic-finder',can:['find_sources'],leaseSeconds:60})).body.data.assignment as {question:Question;lease:{id:string}};
  const one=await take(),two=await take();assert.deepEqual([one.question.id,two.question.id].sort(),[first.id,second.id].sort());
  const refused=async(questionId:string,leaseId:string|null)=>refusal(send('finder','putBack',handIn({questionId,leaseId})));
  const before=await everything(pool);
  assert.deepEqual(await refused(randomUUID(),null),[422,'QUESTION_UNKNOWN']);assert.deepEqual(await refused(elsewhere.id,null),[422,'QUESTION_UNKNOWN']);
  assert.deepEqual(await refused(one.question.id,randomUUID()),[409,'QUESTION_LEASE_INVALID']);assert.deepEqual(await refused(one.question.id,two.lease.id),[409,'QUESTION_LEASE_INVALID']);
  assert.deepEqual(await everything(pool),before,'a refused one leaves nothing behind');
  const ledger=async()=>(await rows(pool,'questions') as {id:string;came_in:boolean}[]).map(({came_in,...row})=>row).sort((a,b)=>a.id.localeCompare(b.id)),moved=await ledger(),came=async()=>(await pool.query<{id:string}>('SELECT id FROM ccl_knowledge_questions WHERE came_in')).rows.map(({id})=>id);
  await stored(send,'finder',handIn({questionId:one.question.id}));assert.deepEqual(await came(),[],'nobody is at work on it who brought this one');
  const key=randomUUID(),body=handIn({questionId:one.question.id,leaseId:one.lease.id}),ref=await stored(send,'finder',body,{key});
  assert.deepEqual(await ledger(),moved,'the question is not moved on');assert.deepEqual(await came(),[one.question.id]);
  clock.at+=1000*MINUTE;assert.deepEqual(await stored(send,'finder',body,{key}),ref);
  await stored(send,'finder',handIn({questionId:one.question.id,leaseId:one.lease.id}));
  const port=(later:number)=>createPgLibrarySources(pool,{writerGrant:config.writerGrant!,realNow:()=>Date.now()+later}),given=()=>({title:'合成的标题',source:sourceOf(),features:{},questionId:one.question.id,leaseId:one.lease.id}),mine=given(),finder=contextOf('finder'),again=randomUUID(),quiet=()=>undefined;
  const there=await port(0).put(finder,mine,again,quiet);await assert.rejects(port(MINUTE).put(finder,given(),randomUUID(),quiet),(error:{code?:string})=>error.code==='QUESTION_LEASE_INVALID','the minute is over, by the clock on the wall');
  assert.deepEqual(await port(MINUTE).put(finder,mine,again,quiet),there,'a repeat is not judged by a lease that has ended since');
}));

dbTest('a source is a word about its question also where nobody works sources through',{timeout:90_000},async()=>withLibrary(async({pool,config,contextOf})=>{
  const writerGrant=config.writerGrant!,context=contextOf('finder'),clock={at:Date.now()},now=()=>new Date(clock.at),realNow=()=>clock.at,questions=createPgQuestions(pool,{writerGrant,now,realNow}),sources=createPgLibrarySources(pool,{writerGrant,realNow});
  const {question}=await questions.put(context,{text:'合成：谁来都放一份的题',parent:null,about:[],from:'unknown',why:'synthetic',cameFrom:null},null);
  const out=async(bring:boolean)=>{const {lease}=(await questions.take(context,{taker:'synthetic-finder',can:['find_sources'],leaseSeconds:60},null))!;
    if(bring)await sources.put(context,{title:'合成的标题',source:sourceOf(),features:{},questionId:question.id,leaseId:lease.id},randomUUID(),()=>undefined);clock.at+=MINUTE;};
  const stands=async()=>{await questions.list(context,{limit:10});return (await pool.query('SELECT question->>$1 AS state,no_word,came_in,dry_rounds FROM ccl_knowledge_questions',['state'])).rows[0];},fresh={state:'waiting',no_word:null,came_in:false,dry_rounds:0};
  for(let time=0;time<3;time++)await out(true);assert.deepEqual(await stands(),fresh);
  await out(false);await out(false);assert.equal((await stands()).no_word.times,2);await out(true);assert.deepEqual(await stands(),fresh,'counted anew');
  // Whoever brought one and then says that there was nothing more has not had a round without anything new; whoever brought none has.
  const nothing=async(bring:boolean)=>{const {lease}=(await questions.take(context,{taker:'synthetic-finder',can:['find_sources'],leaseSeconds:60},null))!;
    if(bring)await sources.put(context,{title:'合成的标题',source:sourceOf(),features:{},questionId:question.id,leaseId:lease.id},randomUUID(),()=>undefined);
    await questions.nothingFound(context,{questionId:question.id,leaseId:lease.id,why:'not_found',searched:['合成的词'],note:'合成：没有别的了'},randomUUID(),true);};
  for(let time=0;time<3;time++)await nothing(true);assert.deepEqual(await stands(),fresh);await nothing(false);assert.deepEqual(await stands(),{...fresh,dry_rounds:1});
  assert.deepEqual(await rows(pool,'digest_jobs'),[],'there was nobody to work them through');
}));

dbTest('whoever found nothing says so where a source would come in, and no source is written for it',{timeout:90_000},async()=>withLibrary(async({pool,send})=>{
  const {question}=(await send('finder','putQuestion',{text:'合成：没有的东西',parent:null,about:[],from:'unknown',why:'synthetic',wrongClaim:null})).body.data as {question:Question};
  const take=async()=>(await send('finder','takeQuestion',{taker:'synthetic-finder',can:['find_sources'],leaseSeconds:60})).body.data.assignment as {lease:{id:string};tried:unknown[]},{lease}=await take();
  const body={what:'nothing',questionId:question.id,leaseId:lease.id,why:'not_found',searched:['合成的词'],note:'合成：三家都没有'},key=randomUUID(),sources=await rows(pool,'source_versions');
  assert.deepEqual(await refusal(send('reader','putBack',body)),[403,'CAPABILITY_FORBIDDEN']);
  const back=EnvelopeV2Schema(V2_PORTS.putBack.result).parse((await send('finder','putBack',body,{key})).body).data;assert.deepEqual(back,{what:'nothing',question});
  assert.deepEqual((await send('finder','putBack',body,{key})).body.data,back,'a lost answer is fetched again with the same key');
  assert.deepEqual(await refusal(send('finder','putBack',body)),[409,'QUESTION_LEASE_INVALID']);assert.deepEqual(await refusal(send('finder','putBack',{...body,questionId:randomUUID()})),[404,'QUESTION_UNKNOWN']);
  assert.deepEqual(await refusal(send('finder','putBack',{...body,searched:[]})),[400,'INVALID_REQUEST']);
  assert.deepEqual((await take()).tried.map(item=>({...item as object,at:null})),[{searched:body.searched,note:body.note,at:null}]);
  assert.deepEqual(await rows(pool,'source_versions'),sources);
}));

dbTest('without the right, the space, the purpose or a place among the readers there is nothing to write or read',{timeout:90_000},async()=>withLibrary(async({pool,config,send,start,contextOf})=>{
  const empty=await everything(pool);
  assert.deepEqual(await refusal(send('reader','putBack',handIn())),[403,'CAPABILITY_FORBIDDEN']);
  assert.deepEqual(await refusal(send('judge','putBack',handIn())),[403,'CAPABILITY_FORBIDDEN'],'the right to propose features is not the right to hand in');
  assert.deepEqual(await refusal(send('person','putBack',handIn(),{space:OTHER})),[403,'SCOPE_FORBIDDEN']);
  assert.deepEqual(await refusal(send('finder','putBack',handIn(),{query:'?purpose=marketing_decision'})),[403,'SCOPE_FORBIDDEN']);
  assert.deepEqual(await refusal(send('finder','putBack',handIn({source:sourceOf(TEXT,{rightsPolicyRef:'synthetic-unknown'})}))),[403,'SOURCE_RIGHTS_FORBIDDEN']);
  assert.deepEqual(await refusal(send('finder','putBack',handIn({source:{...sourceOf(),contentDigest:'0'.repeat(64)}}))),[422,'SOURCE_CONTENT_DIGEST']);
  assert.deepEqual(await refusal(send('finder','putBack',handIn({source:sourceOf(TEXT,{custody:{mode:'reference_only',opaqueLocator:'synthetic-locator'}})}))),[422,'PUT_BACK_TEXT_REQUIRED']);
  assert.deepEqual(await refusal(send('finder','putBack',handIn({source:sourceOf('\u3000\n ')}))),[422,'PUT_BACK_TEXT_REQUIRED']);
  for(const broken of ['合成\0的船','合成的\ud83d船'])assert.deepEqual(await refusal(send('finder','putBack',handIn({source:sourceOf(broken)}))),[422,'TEXT_NOT_STORABLE']);
  assert.deepEqual(await refusal(send('finder','putBack',handIn({title:'合成\0标题'}))),[422,'TEXT_NOT_STORABLE']);
  assert.deepEqual(await everything(pool),empty);

  const key=randomUUID(),body=handIn(),ref=await stored(send,'finder',body,{key}),read=(who:string,over:Partial<KnowledgeRef>={},options:Parameters<Send>[3]={},asked=purpose)=>send(who,'readSource',{sourceRef:{...ref,...over},purpose:asked},options);
  assert.equal((await readBack(send,'person',ref)).record.ref.versionId,ref.versionId);
  const words=async(answer:ReturnType<Send>)=>{const {status,body:{code,message}}=await answer;return [status,code,message];},missing=await words(read('reader',{versionId:randomUUID()}));
  assert.deepEqual(missing.slice(0,2),[404,'NOT_FOUND']);
  assert.deepEqual(await words(read('stranger')),missing,'the same words as for one that does not exist');
  assert.deepEqual(await words(read('reader',{contentDigest:'0'.repeat(64)})),missing);
  assert.deepEqual(await words(read('reader',{spaceId:OTHER},{space:OTHER})),missing,'the other space holds nothing');
  assert.deepEqual(await refusal(read('reader',{},{space:OTHER})),[403,'REF_SCOPE_MISMATCH']);
  assert.deepEqual(await refusal(read('person',{},{space:OTHER})),[403,'SCOPE_FORBIDDEN']);
  assert.deepEqual(await refusal(read('reader',{projectId:'synthetic-other-project'})),[403,'REF_SCOPE_MISMATCH']);
  assert.deepEqual(await refusal(read('reader',{},{},'marketing_decision')),[403,'SCOPE_FORBIDDEN']);
  // Its own copy a sender always reads, whoever else may.
  const own=await stored(send,'stranger',handIn());assert.equal((await readBack(send,'stranger',own)).record.ref.versionId,own.versionId);

  const {writerGrant:_grant,library:_library,...readable}=config,readOnly=await start(readable);
  assert.equal((await send('finder','putBack',handIn(),{at:readOnly})).status,404,'nothing to write to');
  assert.equal((await read('reader',{},{at:readOnly})).status,200);
  await createPgSourceRegistry(pool,{writerGrant:config.writerGrant}).revoke(contextOf('finder',['sources:revoke']),ref,1,randomUUID());
  assert.deepEqual(await words(read('finder')),missing,'taken back');
  assert.deepEqual(await refusal(send('finder','putBack',body,{key})),[403,'SOURCE_UNREADABLE'],'not even as a repeated answer');
}));

dbTest('a search finds the passages this reader may read, each ready to be cited, and says what it did not look through',{timeout:90_000},async()=>withLibrary(async({pool,config,send,start,contextOf})=>{
  const search=async(who:string,text:string,options:Parameters<Send>[3]&{limit?:number}={})=>{const {limit=20,...rest}=options,answer=await send(who,'search',{text,limit,purpose},{key:null,...rest});
    assert.equal(answer.status,200,JSON.stringify(answer.body));const {data,warnings}=EnvelopeV2Schema(V2_PORTS.search.result).parse(answer.body);assert.deepEqual(data.sentences,[]);return {passages:data.passages,warnings};};
  const ref=await stored(send,'finder',handIn()),plain=await stored(send,'finder',handIn({title:'合成的票价',source:sourceOf('合成的船票，5 月起涨 2%。')})),nothing={passages:[],warnings:[]};
  const {passages:[hit],warnings}=await search('reader','下次停靠改到什么时候');assert.deepEqual(warnings,[]);
  const passage=cutPassages(TEXT).find(({text})=>text.includes('五月'))!;
  assert.deepEqual(hit,{cite:{sourceRef:ref,passage:passage.id},title:'合成的标题',text:passage.text});
  assert.deepEqual((await readBack(send,'reader',hit.cite.sourceRef,{passages:[hit.cite.passage]})).passages.map(({id,text})=>({id,text})),[{id:passage.id,text:hit.text}],'what was found reads back under the same id');
  for(const text of ['5月','2%'])assert.deepEqual(await search('reader',text),{passages:[{cite:{sourceRef:plain,passage:'p1'},title:'合成的票价',text:'合成的船票，5 月起涨 2%。'}],warnings:[]});
  assert.equal((await search('reader','合成的船',{limit:1})).passages.length,1);
  assert.deepEqual(await search('reader','毫不相干的词组'),nothing);
  assert.deepEqual(await search('reader','船'),{passages:[],warnings:['这句话没法搜：至少要有两个连着的字。没找到不等于库里没有。']});
  assert.deepEqual(await search('reader','为什么'),{passages:[],warnings:['这句话拆不出词，只把整句照字面找了一遍。没找到不等于库里没有。']});
  assert.deepEqual((await search('reader',Array.from({length:70},(_,index)=>`word${index}`).join(' '))).warnings,['这句话太长，只拿前面一部分词去找了。']);
  // Whoever is not among the readers does not even hear that there is something.
  assert.deepEqual(await search('stranger','下次停靠改到什么时候'),nothing);assert.deepEqual(await search('reader','下次停靠改到什么时候',{space:OTHER}),nothing);
  assert.deepEqual(await refusal(send('person','search',{text:'停靠',limit:5,purpose},{space:OTHER})),[403,'SCOPE_FORBIDDEN']);
  assert.deepEqual(await refusal(send('reader','search',{text:'停靠',limit:5,purpose:'marketing_decision'})),[403,'SCOPE_FORBIDDEN']);
  for(const broken of [{text:' ',limit:5},{text:'停靠',limit:0},{text:'停靠',limit:101},{text:'停'.repeat(2001),limit:5},{text:'停靠'}])assert.deepEqual(await refusal(send('reader','search',{...broken,purpose})),[400,'INVALID_REQUEST']);
  const {writerGrant,library:_library,...readable}=config,readOnly=await start(readable);
  assert.deepEqual((await search('reader','下次停靠改到什么时候',{at:readOnly})).passages[0],hit,'searching needs no right to write');
  const client=await pool.connect();
  try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,ref.projectId,writerGrant);await client.query('DELETE FROM ccl_knowledge_source_passages WHERE object_id=$1',[ref.objectId]);await client.query('COMMIT');}finally{client.release();}
  const waiting='还有 1 份原件没切成段，这次没找过。';
  assert.deepEqual(await search('reader','下次停靠改到什么时候'),{passages:[],warnings:[waiting]});assert.deepEqual(await search('stranger','下次停靠改到什么时候'),nothing);
  await createPgSourceRegistry(pool,{writerGrant}).revoke(contextOf('finder',['sources:revoke']),plain,1,randomUUID());
  assert.deepEqual(await search('finder','5月'),{passages:[],warnings:[waiting]},'taken back');
}));

dbTest('what a stored source sets off sees it, may write, and catches up under the same key',{timeout:90_000},async()=>withLibrary(async({pool,config,clock,contextOf})=>{
  const context=contextOf('finder'),writerGrant=config.writerGrant!,now=()=>new Date(clock.at),questions=createPgQuestions(pool,{writerGrant,now});
  const seen:unknown[]=[],job={id:randomUUID(),state:'queued' as const};let broken=true;
  const onStored:OnStored=async(who,item)=>{
    // Both would wait forever if the source were still being written.
    seen.push([item,(await pool.query('SELECT count(*)::int AS n FROM ccl_knowledge_source_versions WHERE version_id=$1',[item.sourceRef.versionId])).rows[0].n]);
    await questions.put(who,{text:'合成：由原件引出的题',parent:null,about:[],from:'unknown',why:'synthetic'},null);
    if(broken)throw new Error('synthetic break');return job;};
  const {question}=await questions.put(context,{text:'合成：原件要答的题',parent:null,about:[],from:'unknown',why:'synthetic'},null);
  const putBack=createPutBack({port:createPgLibrarySources(pool,{writerGrant}),onStored}),request={...handIn({questionId:question.id}),what:'source'} as Parameters<typeof putBack>[1],key=randomUUID();
  await assert.rejects(putBack(context,request,key),(error:any)=>error.code==='PUT_BACK_UNFINISHED'&&error.commitStatus==='committed');
  broken=false;const answer=await putBack(context,request,key);assert.ok(answer.what==='source');assert.deepEqual(answer.job,job);
  const item={sourceRef:answer.sourceRef,questionId:question.id,leaseId:null};assert.deepEqual(seen,[[item,1],[item,1]]);
  assert.deepEqual(await putBack(context,request,key),answer);assert.equal((await rows(pool,'source_versions')).length,1);
}));

dbTest('a source is found by the title somebody gave it, after those whose text has the words, and is said to be that',{timeout:90_000},async()=>withLibrary(async({pool,config,send,contextOf})=>{
  const search=async(who:string,text:string,limit=20)=>{const answer=await send(who,'search',{text,limit,purpose},{key:null});assert.equal(answer.status,200,JSON.stringify(answer.body));
    const {data,warnings}=EnvelopeV2Schema(V2_PORTS.search.result).parse(answer.body);return {found:data.passages.map(item=>[item.cite.sourceRef.versionId,item.cite.passage,item.title]),texts:data.passages.map(item=>item.text),warnings};};
  const said=(count:number)=>[`最后 ${count} 段是标题对上了才带出来的，正文里没有这些词。先读原文，再看用不用。`];
  const source=sourceOf('合成的风从东边来。\n\n合成的浪很小。'),chart=await stored(send,'finder',handIn({title:'合成海鸥 3 月航线图',source})),told=await stored(send,'finder',handIn({title:'合成的灯塔',source:sourceOf('海鸥沿着灯塔飞。')}));
  const other=await stored(send,'finder',handIn({title:'合成海鸥',source:sourceOf('合成的雨下了一天。')}));
  const birds=await search('reader','海鸥');assert.deepEqual(birds.found[0],[told.versionId,'p1','合成的灯塔'],'its text has the word');
  assert.deepEqual(new Map(birds.found.slice(1).map(([version,passage])=>[version,passage])),new Map([[chart.versionId,'p1'],[other.versionId,'p1']]));assert.deepEqual(birds.warnings,said(2));
  assert.deepEqual((await search('reader','海鸥的航线图')).found.map(([version])=>version),[told.versionId,chart.versionId,other.versionId],'the closer title first');
  const only=await search('reader','航线图');assert.deepEqual(only,{found:[[chart.versionId,'p1','合成海鸥 3 月航线图']],texts:[cutPassages('合成的风从东边来。\n\n合成的浪很小。')[0]!.text],warnings:said(1)});
  assert.deepEqual(await search('reader','海鸥',1),{found:[birds.found[0]],texts:['海鸥沿着灯塔飞。'],warnings:[]},'no room for a title');assert.equal((await search('reader','海鸥',2)).found.length,2);
  assert.deepEqual((await search('reader','灯塔')).found,[[told.versionId,'p1','合成的灯塔']],'in the text and in the title is once');
  assert.deepEqual((await search('reader','3月')).found.map(([version])=>version),[chart.versionId]);assert.deepEqual((await search('reader','13月')).found,[]);
  // Whoever builds an answer asks for the text alone, and gets no title for a finding.
  assert.deepEqual((await createPgSourcePassages(pool).search(contextOf('reader'),'航线图')).hits,[]);
  assert.deepEqual(await search('stranger','航线图'),{found:[],texts:[],warnings:[]});
  const next=await stored(send,'finder',handIn({title:'合成的潮汐表',source:{...sourceOf('合成的风停了。'),externalIdentity:{...source.externalIdentity,externalVersion:'2'},expectedSourceHead:chart.versionId}}));
  assert.deepEqual((await search('reader','航线图')).found,[],'the title of an old version is gone with it');assert.deepEqual((await search('reader','潮汐表')).found.map(([version])=>version),[next.versionId]);
  await createPgSourceRegistry(pool,{writerGrant:config.writerGrant}).revoke(contextOf('finder',['sources:revoke']),other,1,randomUUID());assert.deepEqual((await search('reader','海鸥')).found.map(([version])=>version),[told.versionId],'taken back');
}));
dbTest('handing in a source, and giving it another title, leaves every published page standing; a new version does not',{timeout:90_000},async()=>inSchema(async pool=>{
  const seed=await seedKnowledgeSyntheticFixture(pool,`synthetic-${randomUUID()}`),token=`synthetic-${randomUUID()}`,servers:Server[]=[];
  const store=createKnowledgeStore(pool,{writerGrant:seed.writerGrant}),valid=async()=>(await store.get(seed.projectId,seed.root))!.validity.valid;
  try{
    const base=await listening({pool,writerGrant:seed.writerGrant,principals:[{tokenSha256:tokenSha256(token),principal:{...seed.principal,actor:{kind:'human',model:null}},capabilities:seed.authorization}]},servers);
    const send:Send=async(_who,name,body,{key=randomUUID()}={})=>{const response=await fetch(`${base}/api/v2/projects/${seed.projectId}/spaces/${seed.spaceId}/knowledge${V2_PORTS[name].path}`,
      {method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json',...key===null?{}:{'idempotency-key':key}},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
    const before=await pages(pool);assert.ok(before.heads.length>0&&before.deps.length>0);assert.equal(await valid(),true);
    const source=sourceOf(),ref=await stored(send,'owner',handIn({source}));
    assert.deepEqual(await pages(pool),before);assert.equal(await valid(),true);
    const all=await everything(pool);
    assert.deepEqual(await stored(send,'owner',handIn({source:{...source,expectedSourceHead:ref.versionId},title:'合成的新标题',features:{kind:'data',publisher:'合成船务局'}})),ref);
    // So may a page's own source be given a title, without the page noticing.
    const leanedOn=(await pool.query<{payload:SourceUpsert}>('SELECT payload FROM ccl_knowledge_source_versions WHERE version_id=$1',[seed.source.ref.versionId])).rows[0].payload;
    assert.equal((await readBack(send,'owner',seed.source.ref)).title,null);
    await stored(send,'owner',handIn({source:{...leanedOn,expectedSourceHead:seed.source.ref.versionId},title:'合成笔记'}));
    assert.equal((await readBack(send,'owner',seed.source.ref)).title,'合成笔记');
    assert.deepEqual(await everything(pool),all);assert.equal(await valid(),true);
    // Other words are a new version, and a page that leans on the old one is looked at again, as it always was.
    const text=`${TEXT}\n\n合成的新版。`;
    await stored(send,'owner',handIn({source:{...leanedOn,custody:{mode:'managed_copy',text},contentDigest:createHash('sha256').update(text).digest('hex'),externalIdentity:{...leanedOn.externalIdentity,externalVersion:'synthetic-next'},expectedSourceHead:seed.source.ref.versionId}}));
    assert.equal(await valid(),false);
  }finally{for(const server of servers)await new Promise(resolve=>server.close(resolve));}
}));
