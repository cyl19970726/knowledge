import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {seedKnowledgeSyntheticFixture} from '../../../scripts/runtime/knowledge-synthetic-fixture.ts';
import {migrateKnowledge} from '../../../packages/knowledge/src/migrations.ts';
import {cutPassages} from '../../../packages/knowledge/src/passages.ts';
import {assertKnowledgeWriterAuthority,rotateKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '../../../packages/knowledge/src/writer-authority.ts';
import {SourceUpsertSchema,type KnowledgeRef,type SourceUpsert} from '../../../packages/knowledge-contracts/src/index.ts';
import type {CapabilityContext} from '../../../packages/knowledge-application/src/index.ts';
import {createPgSourceRegistry,migrateManagedSources} from '../../../packages/adapters/knowledge-service/src/sources.ts';
import {createPgSourcePassages} from '../../../packages/adapters/knowledge-service/src/passages.ts';
import {createKnowledgeApi} from '../src/index.ts';

/** Engineering only: every text is synthetic, every schema is disposable. */
const url=readTestDatabase(),dbTest=url?test:test.skip;
const hasCode=(code:string)=>(error:unknown)=>!!error&&typeof error==='object'&&'code' in error&&error.code===code;
const sha=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
async function isolated(run:(pool:pg.Pool)=>Promise<void>){
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`ccl_passages_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString:url!,max:6,options:`-c search_path=${schema}`});
  try{await run(pool);}finally{await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
}
type Fixture={pool:pg.Pool;context:CapabilityContext;grant:KnowledgeWriterGrant;registry:ReturnType<typeof createPgSourceRegistry>;passages:ReturnType<typeof createPgSourcePassages>;
  add(text:string,over?:Partial<SourceUpsert>):Promise<KnowledgeRef>;write(sql:string,values?:unknown[]):Promise<void>};
const fixture=(run:(value:Fixture)=>Promise<void>)=>isolated(async pool=>{
  await migrateKnowledge(pool);await migrateManagedSources(pool);
  const projectId=`synthetic-${randomUUID()}`,grant=await rotateKnowledgeWriterAuthority(pool,projectId,null,{ownerId:'passages-test',mode:'active'});
  const context:CapabilityContext={scope:{projectId,spaceId:'synthetic-space'},purpose:'exploration_reading',
    principal:{id:'reader',clientInstallationId:'passages-test',projectId,spaceIds:['synthetic-space','other-space'],purposes:['exploration_reading']},
    authorization:{actions:['sources:write','sources:revoke'],adapterIds:['document'],rightsPolicyIds:['synthetic-local-only']}};
  const registry=createPgSourceRegistry(pool,{writerGrant:grant});
  await run({pool,context,grant,registry,passages:createPgSourcePassages(pool,{writerGrant:grant}),
    add:async(text,over={})=>(await registry.upsert(context,input(text,over),randomUUID())).ref,
    async write(sql,values=[]){const client=await pool.connect();
      try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,projectId,grant);await client.query(sql,values);await client.query('COMMIT');}
      catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}}});
});
const input=(text:string,over:Partial<SourceUpsert>={}):SourceUpsert=>SourceUpsertSchema.parse({externalIdentity:{adapterId:'document',externalObjectId:randomUUID(),externalVersion:'1'},
  expectedSourceHead:null,sourceSchemaVersion:'document-text@1',contentDigest:sha(text),custody:{mode:'managed_copy',text},sourceKind:'document',author:null,publisher:null,
  acquirer:'passages-test',publishedAt:null,obtainedAt:new Date().toISOString(),assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],
  limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only',...over});
const count=async(pool:pg.Pool,table='source_passages')=>(await pool.query(`SELECT count(*)::int n FROM ccl_knowledge_${table}`)).rows[0].n as number;
/** Whatever decides if a page still stands. Deriving passages may not move any of it. */
async function standing(pool:pg.Pool){const result:Record<string,unknown>={};
  for(const table of ['projects','revisions','heads','deps','invalidities','events'])
    result[table]=(await pool.query(`SELECT to_jsonb(r) AS row FROM ccl_knowledge_${table} r ORDER BY to_jsonb(r)::text`)).rows;
  return result;}
/** What a database written before passages existed looks like. */
const forget=(value:Pick<Fixture,'write'>)=>value.write('DELETE FROM ccl_knowledge_source_passages').then(()=>value.write('UPDATE ccl_knowledge_source_versions SET passage_cut=NULL'));

const TEXT='# 合成图书船公告\n\n船上的儿童书，已经借空了。\n\n## 停靠\n\n下一次停靠的日子改到了五月。\n\nThe synthetic boat leaves late.';

dbTest('a stored source is cut in the same transaction and every id leads back to the exact words',{timeout:60_000},async()=>fixture(async value=>{
  const {pool,context,registry,passages,add}=value,ref=await add(TEXT);
  const all=(await passages.passages(context,ref))!;
  assert.deepEqual(all,cutPassages(TEXT));assert.equal(all.length,3);
  for(const item of all){const found=await passages.passage(context,ref,item.id);assert.deepEqual(found,item);assert.equal(TEXT.slice(found!.start,found!.end),found!.text);}
  assert.equal(await passages.passage(context,ref,'p4'),null);
  await assert.rejects(passages.passage(context,ref,'p0'),hasCode('PASSAGE_ID_INVALID'));
  await assert.rejects(passages.passages(context,{...ref,contentDigest:'f'.repeat(64)}),hasCode('SOURCE_DIGEST_MISMATCH'));
  const stored=await count(pool),key=randomUUID(),again=input('合成的另一份。');
  await registry.upsert(context,again,key);await registry.upsert(context,again,key);
  assert.equal(await count(pool),stored+1,'a replayed write stores no second copy');
  await assert.rejects(registry.upsert(context,{...input('合成的第三份。'),expectedSourceHead:randomUUID()},randomUUID()),hasCode('SOURCE_HEAD_CONFLICT'));
  assert.equal(await count(pool),stored+1);
  // The ids of an old version keep their meaning after a new one arrives; only the new one is searched.
  const old=await pool.query('SELECT external_id FROM ccl_knowledge_source_heads WHERE object_id=$1',[ref.objectId]);
  const newer=await add('# 合成图书船公告\n\n停靠的日子提前到了三月。',{externalIdentity:{adapterId:'document',externalObjectId:old.rows[0].external_id,externalVersion:'2'},expectedSourceHead:ref.versionId});
  assert.equal(newer.objectId,ref.objectId);assert.deepEqual(await passages.passages(context,ref),all);
  const {hits}=await passages.search(context,'停靠的日子');assert.deepEqual(hits.map(hit=>hit.sourceRef),[newer]);
}));

dbTest('one sentence finds the passages, in Chinese and in English, always in the same order',{timeout:60_000},async()=>fixture(async({context,passages,add})=>{
  const ref=await add(TEXT);await add('完全无关的合成内容。');
  const {hits}=await passages.search(context,'下次什么时候停靠？');
  assert.deepEqual({...hits[0],score:0},{sourceRef:ref,title:'合成图书船公告',passage:'p2',text:cutPassages(TEXT)[1].text,score:0});
  assert.ok(hits[0].score>0&&hits.every((hit,index)=>!index||hits[index-1].score>=hit.score));
  assert.deepEqual((await passages.search(context,'Which BOAT leaves late?')).hits.map(hit=>hit.passage),['p3']);
  assert.deepEqual((await passages.search(context,'ＢＯＡＴ')).hits.map(hit=>hit.passage),['p3'],'full-width letters match');
  const named=await add('鑫澜宸的船票翻了一倍。');
  assert.deepEqual((await passages.search(context,'鑫澜宸怎么样了')).hits.map(hit=>hit.sourceRef),[named],'a made-up name no dictionary knows');
  assert.deepEqual((await passages.search(context,'毫不相干的词组')).hits,[]);assert.deepEqual((await passages.search(context,'的')).hits,[]);
  const same=[];for(let index=0;index<6;index++)same.push(await add('打平的合成句子。\n\n打平的合成句子。'));
  const tied=(await passages.search(context,'打平的合成句子',12)).hits.map(hit=>`${hit.sourceRef.objectId}/${hit.passage}`);
  assert.deepEqual(tied,same.map(item=>item.objectId).sort().flatMap(id=>[`${id}/p1`,`${id}/p2`]));
  assert.deepEqual((await passages.search(context,'打平的合成句子',5)).hits.map(hit=>`${hit.sourceRef.objectId}/${hit.passage}`),tied.slice(0,5));
  for(const [query,limit] of [['',5],['x'.repeat(2001),5],['合成',0],['合成',101],['合成',1.5]] as const)
    await assert.rejects(passages.search(context,query,limit),hasCode('PASSAGE_SEARCH_INPUT'));
}));

dbTest('what the dictionary leaves over is still looked for: a month, a share, a phrase of small words',{timeout:60_000},async()=>fixture(async({context,passages,add})=>{
  const may=await add('合成的船 5 月靠岸。'),same=await add('合成的船5月离岸。'),december=await add('合成的船12月停航。'),fare=await add('船票涨了 2%。'),dear=await add('船票涨了12%，再涨0.2%。'),stock=await add('船东在 A 股上市。'),meeting=await add('HNA股东大会。'),why=await add('没有人知道这是为什么。');
  const found=async(query:string)=>(await passages.search(context,query)).hits.map(hit=>hit.sourceRef.objectId).sort(),ids=(...refs:KnowledgeRef[])=>refs.map(ref=>ref.objectId).sort();
  assert.deepEqual(await found('5月'),ids(may,same),'with and without a space between');
  assert.deepEqual(await found('12月'),ids(december));assert.deepEqual(await found('2月'),[],'not in 12月');
  assert.deepEqual(await found('2%'),ids(fare));assert.deepEqual(await found('0.2 %'),ids(dear));assert.deepEqual(await found('Ａ股'),ids(stock));assert.ok((await found('股东大会')).includes(meeting.objectId));
  assert.deepEqual(await found('为什么'),ids(why));assert.deepEqual(await found('为什么是'),[],'as it stands, or not at all');
  const {hits}=await passages.search(context,'5月的船票');assert.deepEqual(hits.map(hit=>hit.score),[2,2,1,1],'the words weigh more than the month');
  for(const query of ['船','\u0000船','？\u0000？'])assert.deepEqual(await found(query),[],JSON.stringify(query));
}));

dbTest('passages follow the rights of their source and refuse by default',{timeout:60_000},async()=>fixture(async value=>{
  const {pool,context,registry,passages,add}=value,ref=await add(TEXT),query='停靠的日子';
  const closed=async(who:CapabilityContext,why:string)=>{assert.deepEqual((await passages.search(who,query)).hits,[],why);
    assert.equal(await passages.passages(who,ref),null,why);assert.equal(await passages.passage(who,ref,'p2'),null,why);};
  const refused=async(who:CapabilityContext)=>{await assert.rejects(passages.search(who,query),hasCode('SOURCE_FORBIDDEN'));
    await assert.rejects(passages.passages(who,ref),hasCode('SOURCE_FORBIDDEN'));await assert.rejects(passages.passage(who,ref,'p2'),hasCode('SOURCE_FORBIDDEN'));};
  assert.equal((await passages.search(context,query)).hits.length,1);
  const stranger={...context,principal:{...context.principal,id:'not-a-reader'}};
  await closed(stranger,'not among the readers');
  await refused({...context,purpose:'marketing_decision'});
  await refused({...context,principal:{...context.principal,spaceIds:['other-space']}});
  await refused({...context,principal:{...context.principal,projectId:'another-project'}});
  const elsewhere={...context,scope:{...context.scope,spaceId:'other-space'}};
  assert.deepEqual((await passages.search(elsewhere,query)).hits,[],'another space the caller may enter holds nothing');
  await assert.rejects(passages.passages(elsewhere,ref),hasCode('SOURCE_FORBIDDEN'));
  assert.equal(await passages.passages(elsewhere,{...ref,spaceId:'other-space'}),null);
  // The rights hold just as well while a source still waits for the backfill.
  await forget(value);assert.equal(await passages.passages(stranger,ref),null);
  assert.deepEqual(await passages.backfill(context.scope.projectId),{done:1,skipped:[]});
  await registry.revoke(context,ref,1,randomUUID());await closed(context,'revoked');
  await forget(value);await closed(context,'revoked and not cut');
  // One purpose only, or no text at all: never cut, never found.
  const before=await count(pool);
  const feedback=await add(JSON.stringify({schemaVersion:'feedback-source/1.0',purpose:context.purpose,observation:'合成反馈提到停靠的日子'}),{sourceKind:'caller_feedback',sourceSchemaVersion:'feedback-source/1.0'});
  const reference=await add('x',{custody:{mode:'reference_only',opaqueLocator:'synthetic-locator'}});
  assert.equal(await count(pool),before);assert.deepEqual((await passages.search(context,query)).hits,[]);
  for(const item of [feedback,reference])assert.equal(await passages.passages(context,item),null);
  await passages.backfill(context.scope.projectId);assert.equal((await pool.query('SELECT count(*)::int n FROM ccl_knowledge_source_passages WHERE object_id=ANY($1)',[[feedback.objectId,reference.objectId]])).rows[0].n,0);
}));

dbTest('old sources are cut later in small steps: same ids, no page touched, safe to stop and start again',{timeout:60_000},async()=>fixture(async value=>{
  const {pool,context,passages,add,write}=value,{projectId}=context.scope;
  const texts=[TEXT,'# 合成乙\n\n第一段。\n\n第二段。','合成长文没有空行。'.repeat(400),'   ',Array.from({length:5200},(_,index)=>`${index}。`).join('\n\n')];
  const refs:KnowledgeRef[]=[];for(const text of texts)refs.push(await add(text));
  const cutAtIntake=await Promise.all(refs.map(ref=>passages.passages(context,ref)));
  assert.ok(cutAtIntake[4]!.length<=5000);
  await forget(value);const payloads=async()=>(await pool.query('SELECT payload,passage_cut FROM ccl_knowledge_source_versions ORDER BY version_id')).rows,stored=await payloads(),before=await standing(pool);
  assert.deepEqual(await Promise.all(refs.map(ref=>passages.passages(context,ref))),cutAtIntake,'cut on the spot, with the same ids');
  assert.deepEqual(await passages.passage(context,refs[1],'p2'),cutAtIntake[1]![1]);
  assert.equal(await count(pool),0,'reading stores nothing');
  const stop=new AbortController();let batches=0;
  const stopping={query:pool.query.bind(pool),connect:async()=>{if(++batches===2)stop.abort();return pool.connect();}} as unknown as pg.Pool;
  assert.equal((await createPgSourcePassages(stopping,{writerGrant:value.grant}).backfill(projectId,{signal:stop.signal,batch:1})).done,2,'stops between two batches');
  const waiting=async(who=context)=>(await passages.search(who,'合成长文')).uncut;
  assert.deepEqual([await waiting(),await waiting({...context,principal:{...context.principal,id:'not-a-reader'}})],[3,0],'a search says what it could not look through, to those who may know');
  assert.deepEqual(await passages.backfill(projectId,{batch:2}),{done:3,skipped:[]},'goes on where it stopped');
  assert.deepEqual(await passages.backfill(projectId),{done:0,skipped:[]});assert.equal(await waiting(),0);
  assert.deepEqual(await Promise.all(refs.map(ref=>passages.passages(context,ref))),cutAtIntake);
  assert.deepEqual(await standing(pool),before,'epoch, pages, invalidities and events are untouched');
  assert.deepEqual(await payloads(),stored,'nothing already stored was rewritten');
  await write('DELETE FROM ccl_knowledge_source_passages');
  await assert.rejects(createPgSourcePassages(pool).backfill(projectId),hasCode('KNOWLEDGE_WRITER_REVOKED'));assert.equal(await count(pool),0);
}));

dbTest('passages are cut again by the version recorded with their source, never by the newest',{timeout:60_000},async()=>fixture(async value=>{
  const {pool,context,passages,add,write}=value,ref=await add(TEXT),all=await passages.passages(context,ref);
  assert.deepEqual((await pool.query('SELECT DISTINCT v.passage_cut,p.cut FROM ccl_knowledge_source_versions v JOIN ccl_knowledge_source_passages p USING(project_id,space_id,object_id,version_id)')).rows,[{passage_cut:1,cut:1}]);
  await write('UPDATE ccl_knowledge_source_versions SET passage_cut=99');
  assert.deepEqual(await passages.passages(context,ref),all,'stored passages are read as they are');
  await write('DELETE FROM ccl_knowledge_source_passages');
  await assert.rejects(passages.passages(context,ref),hasCode('PASSAGE_CUT_UNKNOWN'));
  assert.deepEqual((await passages.backfill(context.scope.projectId)).skipped.map(item=>item.objectId),[ref.objectId]);
  assert.equal(await count(pool),0);
}));

dbTest('a source that cannot be cut is named and holds up nobody',{timeout:60_000},async()=>fixture(async value=>{
  const {pool,context,passages,add,write}=value,{projectId}=context.scope,refs:KnowledgeRef[]=[];
  for(let index=0;index<6;index++)refs.push(await add(`合成的第 ${index} 份。`));
  await forget(value);
  // One is refused by the cutter, one by the database halfway through its insert.
  await write('UPDATE ccl_knowledge_source_versions SET passage_cut=99 WHERE object_id=$1',[refs[1].objectId]);
  await pool.query(`ALTER TABLE ccl_knowledge_source_passages ADD CONSTRAINT synthetic_refusal CHECK (object_id<>'${refs[4].objectId}')`);
  const key=(ref:KnowledgeRef)=>({spaceId:ref.spaceId,objectId:ref.objectId,versionId:ref.versionId}),byId=<T extends {objectId:string}>(items:T[])=>items.sort((left,right)=>left.objectId<right.objectId?-1:1);
  for(const [batch,done] of [[2,4],[5,0]] as const){
    const result=await passages.backfill(projectId,{batch});
    assert.equal(result.done,done);assert.deepEqual(byId(result.skipped.map(({reason,...item})=>{assert.ok(reason);return item;})),byId([key(refs[1]),key(refs[4])]));
  }
  assert.equal(await count(pool),4);assert.equal((await passages.search(context,'合成的')).uncut,2,'and a search goes on saying so');
  await pool.query('ALTER TABLE ccl_knowledge_source_passages DROP CONSTRAINT synthetic_refusal');
  assert.deepEqual((await passages.backfill(projectId)).skipped.map(item=>item.objectId),[refs[1].objectId],'tried again by the next run');
}));

dbTest('what would meet the next source as well ends the run and blames nobody',{timeout:60_000},async()=>fixture(async value=>{
  const {pool,context,passages,add}=value,{projectId}=context.scope;for(let index=0;index<3;index++)await add(`合成的第 ${index} 份。`);
  await forget(value);
  const refuse=(state:string)=>pool.query(`CREATE OR REPLACE FUNCTION synthetic_refusal() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'synthetic refusal' USING ERRCODE='${state}'; END $f$`);
  await refuse('40P01');await pool.query('CREATE TRIGGER synthetic_refusal BEFORE INSERT ON ccl_knowledge_source_passages FOR EACH ROW EXECUTE FUNCTION synthetic_refusal()');
  for(const state of ['40P01','53100','57014']){await refuse(state);await assert.rejects(passages.backfill(projectId),hasCode(state));assert.equal(await count(pool),0);}
  for(const state of ['22021','23514','54000']){await refuse(state);const {done,skipped}=await passages.backfill(projectId);assert.deepEqual([done,skipped.length],[0,3],state);}
  // Held by somebody else: that passes. A sequence counts on through a rollback.
  await pool.query('CREATE SEQUENCE synthetic_tries');
  await pool.query(`CREATE OR REPLACE FUNCTION synthetic_refusal() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF nextval('synthetic_tries')<=2 THEN RAISE EXCEPTION 'synthetic refusal' USING ERRCODE='40P01'; END IF; RETURN NEW; END $f$`);
  assert.deepEqual(await passages.backfill(projectId),{done:3,skipped:[]},'tried again and done');
}));

dbTest('a query too long to be used whole says so',{timeout:60_000},async()=>fixture(async({context,passages,add})=>{
  await add(TEXT);const words=(count:number)=>Array.from({length:count},(_,index)=>`word${index}`).join(' ');
  assert.deepEqual([(await passages.search(context,words(64))).termsDropped,(await passages.search(context,words(65))).termsDropped],[false,true]);
  // Names no dictionary knows are paired up here, after the shared planner has counted its own terms.
  assert.equal((await passages.search(context,`${words(64)} 鑫澜宸`)).termsDropped,true);
}));

dbTest('a started server cuts what is missing behind its back and no published page notices',{timeout:60_000},async()=>isolated(async pool=>{
  const seed=await seedKnowledgeSyntheticFixture(pool,`synthetic-${randomUUID()}`);
  const client=await pool.connect();
  try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,seed.projectId,seed.writerGrant);
    await client.query('DELETE FROM ccl_knowledge_source_passages');await client.query('UPDATE ccl_knowledge_source_versions SET passage_cut=NULL');await client.query('COMMIT');}finally{client.release();}
  const before=await standing(pool);
  const api=await createKnowledgeApi({pool,token:`synthetic-${randomUUID()}`,principal:seed.principal,capabilities:seed.authorization,writerGrant:seed.writerGrant,port:0});
  assert.equal(await count(pool),0,'nothing is cut before the server listens');
  const server=await api.listen();
  try{for(let attempt=0;attempt<100&&!await count(pool);attempt++)await new Promise(resolve=>setTimeout(resolve,50));
    assert.ok(await count(pool)>0);assert.ok((before.heads as unknown[]).length>0);assert.deepEqual(await standing(pool),before);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
}));
