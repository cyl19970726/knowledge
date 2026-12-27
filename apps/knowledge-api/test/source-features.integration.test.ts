import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {seedKnowledgeSyntheticFixture} from '../../../scripts/runtime/knowledge-synthetic-fixture.ts';
import {assertKnowledgeWriterAuthority} from '../../../packages/knowledge/src/writer-authority.ts';
import {SourceUpsertSchema,type SourceUpsert} from '../../../packages/knowledge-contracts/src/index.ts';
import {UNDECLARED,firstFeatures,type CapabilityContext,type FeatureProposal} from '../../../packages/knowledge-application/src/index.ts';
import {createPgSourceRegistry} from '../../../packages/adapters/knowledge-service/src/sources.ts';
import {createPgSourcePassages} from '../../../packages/adapters/knowledge-service/src/passages.ts';
import {createPgSourceFeatures} from '../../../packages/adapters/knowledge-service/src/source-features.ts';

/** Engineering only: every text is synthetic, every schema is disposable. The seed brings published pages that lean on `seed.source`. */
const url=readTestDatabase(),dbTest=url?test:test.skip;
const hasCode=(code:string)=>(error:unknown)=>!!error&&typeof error==='object'&&'code' in error&&error.code===code;
const TEXT='# 合成图书船公告\n\n船上的儿童书，已经借空了，下一次靠岸的时候会补上新的绘本。\n\n一位合成的船员说，下次停靠改到了五月。';
const text=(value:string):Pick<SourceUpsert,'contentDigest'|'custody'>=>({contentDigest:createHash('sha256').update(value).digest('hex'),custody:{mode:'managed_copy',text:value}});
const input=(over:Partial<SourceUpsert>={}):SourceUpsert=>SourceUpsertSchema.parse({externalIdentity:{adapterId:'document',externalObjectId:randomUUID(),externalVersion:'1'},
  expectedSourceHead:null,sourceSchemaVersion:'document-text@1',contentDigest:createHash('sha256').update(TEXT).digest('hex'),custody:{mode:'managed_copy',text:TEXT},sourceKind:'document',
  author:null,publisher:'合成船务',acquirer:'features-test',publishedAt:'2026-04-30T23:30:00-05:00',obtainedAt:new Date().toISOString(),assertionKind:'source_claim',sourceGroups:[],anchors:[],
  actualCoverage:[],limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only',...over});
type Fixture={pool:pg.Pool;context:CapabilityContext;registry:ReturnType<typeof createPgSourceRegistry>;features:ReturnType<typeof createPgSourceFeatures>;write(sql:string):Promise<void>};
async function fixture(run:(value:Fixture)=>Promise<void>){
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`ccl_features_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString:url!,max:6,options:`-c search_path=${schema}`});
  try{
    const seed=await seedKnowledgeSyntheticFixture(pool,`synthetic-${randomUUID()}`),{writerGrant}=seed;
    const context:CapabilityContext={scope:{projectId:seed.projectId,spaceId:seed.spaceId},purpose:'exploration_reading',principal:seed.principal,
      authorization:{...seed.authorization,actions:[...seed.authorization.actions,'sources:features']}};
    const registry=createPgSourceRegistry(pool,{writerGrant}),features=createPgSourceFeatures(pool,{writerGrant,sources:registry,passages:createPgSourcePassages(pool,{writerGrant})});
    await run({pool,context,registry,features,async write(sql){const client=await pool.connect();
      try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,seed.projectId,writerGrant);await client.query(sql);await client.query('COMMIT');}
      catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}}});
  }finally{await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
}
/** Whatever decides if a page still stands, plus the sources themselves. */
async function standing(pool:pg.Pool){const result:Record<string,unknown[]>={};
  for(const table of ['projects','revisions','heads','deps','invalidities','events','source_heads','source_versions','source_passages'])
    result[table]=(await pool.query(`SELECT to_jsonb(r) AS row FROM ccl_knowledge_${table} r ORDER BY to_jsonb(r)::text`)).rows;
  return result;}
const proposal=(over:Partial<FeatureProposal>={}):FeatureProposal=>({model:'model-a',features:{},heardFrom:[],...over});

dbTest('a stored source reads as record, title, features and passages',{timeout:60_000},async()=>fixture(async({context,registry,features,write})=>{
  const {ref}=await registry.upsert(context,input(),randomUUID()),source=(await features.readSource(context,ref))!;
  assert.deepEqual(source.record,await registry.readRecord(context.scope,ref,context));
  assert.equal(source.title,'合成图书船公告');assert.deepEqual(source.features,firstFeatures(input(),TEXT,UNDECLARED));
  assert.deepEqual([source.features.by.publisher,source.features.by.language],[UNDECLARED,'program'],'this sender never said what it is');
  assert.equal(source.features.publishedAt,'2026-04-30','the day as its source wrote it');
  assert.deepEqual(source.passages.map(item=>[item.id,item.heardFrom]),[['p1',null],['p2',null]],'a passage nobody looked at is not its own words');
  assert.deepEqual((await features.readSource(context,ref,['p2']))!.passages,[source.passages[1]]);
  // A source stored before features existed gets the same ones, and keeps what is proposed for it.
  await write('DELETE FROM ccl_knowledge_source_features');assert.deepEqual(await features.readSource(context,ref),source);
  await features.propose(context,ref,proposal({features:{kind:'original_document'}}),randomUUID());
  assert.deepEqual((await features.readSource(context,ref))!.features,{...source.features,kind:'original_document',by:{...source.features.by,kind:{model:'model-a'}}});
}));

dbTest('correcting a wrong guess moves no epoch and unsettles no page',{timeout:60_000},async()=>fixture(async({pool,context,registry,features})=>{
  const {ref}=await registry.upsert(context,input(),randomUUID());
  // The second source is the one the published pages lean on.
  const seeded=(await pool.query(`SELECT object_id AS "objectId",version_id AS "versionId" FROM ccl_knowledge_source_versions WHERE object_id<>$1`,[ref.objectId])).rows[0];
  const leanedOn={...context.scope,domain:'source' as const,...seeded,contentDigest:null};
  const before=await standing(pool);assert.ok(before.heads!.length>0&&before.deps!.length>0);
  const key=randomUUID(),guess=proposal({features:{kind:'report',publisher:'合成别家'},heardFrom:[{passage:'p1',heardFrom:{name:'合成船务'}},{passage:'p2',heardFrom:{name:'合成船员'}}]});
  const first=await features.propose(context,ref,guess,key);
  assert.deepEqual(first.kept,[]);assert.deepEqual(await features.propose(context,ref,guess,key),first,'the same key answers the same');
  await assert.rejects(features.propose(context,ref,proposal(),key),hasCode('IDEMPOTENCY_CONFLICT'));
  await features.propose(context,ref,proposal({model:'model-b',features:{kind:'original_document'},heardFrom:[{passage:'p2',heardFrom:null}]}),randomUUID());
  await features.propose(context,leanedOn,proposal({features:{kind:'commentary'},heardFrom:[{passage:'p1',heardFrom:{sourceRef:ref}}]}),randomUUID());
  const source=(await features.readSource(context,ref))!;
  assert.equal(source.features.kind,'original_document');assert.deepEqual(source.features.by.kind,{model:'model-b'});assert.equal(source.features.publisher,'合成别家','the word of a sender without a name can be corrected');
  assert.deepEqual(source.passages.map(item=>item.heardFrom),[{name:'合成船务'},null],'one changed, the other left alone');
  assert.deepEqual((await features.readSource(context,leanedOn))!.passages[0]!.heardFrom,{sourceRef:ref});
  assert.deepEqual(await standing(pool),before,'epoch, pages, invalidities, events and sources are untouched');
  assert.deepEqual((await pool.query('SELECT proposed_by FROM ccl_knowledge_source_features WHERE object_id=$1',[ref.objectId])).rows,[{proposed_by:{publisher:context.principal.id,publishedAt:context.principal.id,kind:context.principal.id}}]);
}));

dbTest('a person has the last word',{timeout:60_000},async()=>fixture(async({context,registry,features})=>{
  const {ref}=await registry.upsert(context,input(),randomUUID());
  const as=(actor:NonNullable<CapabilityContext['principal']['actor']>):CapabilityContext=>({...context,principal:{...context.principal,actor}}),person=as({kind:'human',model:null});
  // The same holds for what came along with the source.
  const sent=async(who:CapabilityContext)=>{const stored=(await registry.upsert(who,input(),randomUUID())).ref;
    const {kept}=await features.propose(context,stored,proposal({features:{publisher:'合成别家'}}),randomUUID()),held=(await features.readSource(context,stored))!.features;return [kept,held.publisher,held.by.publisher,held.by.publishedAt];};
  assert.deepEqual(await sent(person),[['publisher'],'合成船务',undefined,undefined]);
  assert.deepEqual(await sent(as({kind:'agent',model:'model-c'})),[[],'合成别家',{model:'model-a'},{model:'model-c'}]);
  const settle=proposal({model:null,features:{publisher:'合成船务局',kind:'data'},heardFrom:[{passage:'p1',heardFrom:null}]});
  await assert.rejects(features.propose(context,ref,settle,randomUUID()),hasCode('FEATURE_MODEL_REQUIRED'));
  assert.deepEqual((await features.propose(person,ref,settle,randomUUID())).kept,[]);
  const late=await features.propose(context,ref,proposal({features:{kind:'report',side:'合成的立场'},heardFrom:[{passage:'p1',heardFrom:{name:'合成某人'}},{passage:'p2',heardFrom:{name:'合成船员'}}]}),randomUUID());
  assert.deepEqual(late.kept,['kind','p1']);
  const source=(await features.readSource(context,ref))!;
  assert.deepEqual([source.features.publisher,source.features.kind,source.features.side],['合成船务局','data','合成的立场']);
  assert.deepEqual(source.passages.map(item=>item.heardFrom),[null,{name:'合成船员'}]);
}));

dbTest('features follow the rights of their source and refuse by default',{timeout:60_000},async()=>fixture(async({pool,context,registry,features})=>{
  const {ref}=await registry.upsert(context,input(),randomUUID()),guess=proposal({features:{kind:'report'}}),key=randomUUID();
  const propose=(who:CapabilityContext,over:Partial<FeatureProposal>={})=>features.propose(who,ref,{...guess,...over},randomUUID());
  await assert.rejects(propose({...context,authorization:{...context.authorization,actions:['sources:write']}}),hasCode('CAPABILITY_FORBIDDEN'));
  const stranger={...context,principal:{...context.principal,id:'not-a-reader'}};
  await assert.rejects(propose(stranger),hasCode('SOURCE_UNREADABLE'));assert.equal(await features.readSource(stranger,ref),null);
  await assert.rejects(features.readSource({...context,purpose:'marketing_decision'},ref),hasCode('SOURCE_FORBIDDEN'));
  const before=(await pool.query('SELECT * FROM ccl_knowledge_source_features WHERE object_id=$1',[ref.objectId])).rows;
  await assert.rejects(propose(context,{heardFrom:[{passage:'p9',heardFrom:null}]}),hasCode('PASSAGE_UNKNOWN'));
  await assert.rejects(propose(context,{heardFrom:[{passage:'p1',heardFrom:{sourceRef:{...ref,projectId:'another-project'}}}]}),hasCode('REF_SCOPE_MISMATCH'));
  assert.deepEqual((await pool.query('SELECT * FROM ccl_knowledge_source_features WHERE object_id=$1',[ref.objectId])).rows,before,'a refused proposal changes no cell');
  const feedback=await registry.upsert(context,input({sourceKind:'caller_feedback',sourceSchemaVersion:'feedback-source/1.0',...text(JSON.stringify({schemaVersion:'feedback-source/1.0',purpose:context.purpose,observation:'合成的反馈'}))}),randomUUID());
  assert.equal(await features.readSource(context,feedback.ref),null);await assert.rejects(features.propose(context,feedback.ref,guess,randomUUID()),hasCode('SOURCE_UNREADABLE'));
  await features.propose(context,ref,guess,key);await registry.revoke(context,ref,1,randomUUID());
  assert.equal(await features.readSource(context,ref),null);await assert.rejects(propose(context),hasCode('SOURCE_UNREADABLE'));
  await assert.rejects(features.propose(context,ref,guess,key),hasCode('SOURCE_UNREADABLE'),'not even as a repeated answer');
}));
