import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import pg from 'pg';
import {SourceUpsertSchema,type KnowledgeRef} from '@commerce/knowledge-contracts';
import {EnvelopeV2Schema,V2_PORTS,type Actor,type Cite,type Claim,type ClaimRef,type HeardFrom,type SourceFeatures,type StateChange} from '@commerce/knowledge-contracts/v2';
import {claimFingerprint,createClaimApplication,type CapabilityContext,type ClaimSubmission,type WrittenClaim} from '@commerce/knowledge-application';
import {createPgClaimLookup,createPgClaims,createPgSourceFeatures,createPgSourcePassages,createPgSourceRegistry,migrateClaims} from '@commerce/knowledge-service-adapter';
import {createKnowledgeStore} from '@commerce/knowledge-core/store';
import {assertKnowledgeWriterAuthority,type KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {seedKnowledgeSyntheticFixture} from '../../../scripts/runtime/knowledge-synthetic-fixture.ts';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal} from '../src/index.ts';

/** Every source, name and number here is synthetic, and every schema is disposable. */
const url=readTestDatabase(),dbTest=url?test:test.skip;
const T0=Date.parse('2026-05-20T08:00:00.000Z'),HOUR=3_600_000,DAY=24*HOUR,OTHER_SPACE='synthetic-other-space';
const code=(value:string)=>(error:unknown)=>{assert.equal((error as {code?:string}).code,value,String(error));return true;};
const refOf=({id,version}:ClaimRef)=>({id,version}),stamp=(ms:number)=>new Date(ms).toISOString();
const writer:Actor={principalId:'library-writer',kind:'agent',model:'claude-haiku-5-5'},reviewer:Actor={principalId:'library-reviewer',kind:'agent',model:'claude-sonnet-5-6'};
const at=(sourceRef:KnowledgeRef,passage=1):Cite=>({sourceRef,passage:`p${passage}`});
type Extra=Partial<WrittenClaim>;
const draftOf=(text:string,supports:Cite[],over:Extra={}):WrittenClaim=>({text,kind:'fact',times:{happened:null,published:null,due:null},supports,opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:writer,...over});
const over=(...on:ClaimRef[]):Extra=>({kind:'explanation',because:on.map(refOf)});
const forecast=(on:ClaimRef):Extra=>({kind:'forecast',because:[refOf(on)],times:{happened:null,published:null,due:'2026-12-01'},
  forecast:{lookAt:'合成的结果',where:'合成公告',countsAsTrue:'写明已经发生',countsAsFalse:'到期没有写',saidBy:'合成某人',saidOdds:null,ourOdds:null}});

/** What one space needs to have claims: sources that say who they have it from, and the ledger with the clock of the test. */
function bench(pool:pg.Pool,clock:{at:number},context:CapabilityContext,writerGrant:KnowledgeWriterGrant){
  const claims=createClaimApplication({port:createPgClaims(pool,{writerGrant,now:()=>new Date(clock.at)})});
  const submit=(draft:WrittenClaim,extra:Partial<ClaimSubmission>={}):ClaimSubmission=>({draft,searchedAgainst:null,reviewedBy:reviewer,reviewedDraft:claimFingerprint(draft,extra.searchedAgainst??null),...extra});
  const publish=async(draft:WrittenClaim,extra:Partial<ClaimSubmission>={})=>(await claims.internal.publish(context,[submit(draft,extra)],randomUUID()))[0]!;
  const registryFor=(readerIds?:string[])=>createPgSourceRegistry(pool,{writerGrant,readerIds});
  /** What a model proposes about a source: its kind, and for each passage who it has it from. */
  const describe=(ref:KnowledgeRef,kind:SourceFeatures['kind'],heard:(HeardFrom|null)[])=>createPgSourceFeatures(pool,{writerGrant,sources:registryFor(),passages:createPgSourcePassages(pool,{writerGrant})})
    .propose(context,ref,{model:'model-a',features:{kind},heardFrom:heard.map((heardFrom,index)=>({passage:`p${index+1}`,heardFrom}))},randomUUID());
  return {claims,context,submit,publish,describe,
    settle:(claim:ClaimRef,to:'withdrawn'|'came_true'|'came_false',by=reviewer)=>claims.internal.settle(context,refOf(claim),to,by,randomUUID()),
    replace:(old:ClaimRef,why:NonNullable<Claim['replacedWhy']>,draft:WrittenClaim)=>publish({...draft,replaces:{claim:refOf(old),why}}),
    /** One passage for each entry of `heard`, in the words of the publisher unless told otherwise. */
    async source(publisher:string,options:{text?:string;heard?:(HeardFrom|null)[];kind?:SourceFeatures['kind'];readers?:string[];after?:KnowledgeRef;externalId?:string}={}):Promise<KnowledgeRef>{
      const heard=options.heard??[{name:publisher}],text=options.text??heard.map((_,index)=>`合成的第 ${index+1} 段，编号 ${randomUUID()}。`).join('\n\n');
      const {ref}=await registryFor(options.readers??['library-reviewer','library-person','synthetic-outsider','synthetic-both']).upsert(context,SourceUpsertSchema.parse({externalIdentity:{adapterId:'manual',externalObjectId:options.externalId??randomUUID(),externalVersion:randomUUID()},expectedSourceHead:options.after?.versionId??null,
        sourceSchemaVersion:'document-text@1',contentDigest:createHash('sha256').update(text).digest('hex'),custody:{mode:'managed_copy',text},sourceKind:'document',author:null,publisher,acquirer:'claims-test',publishedAt:'2026-05-01T00:00:00.000Z',
        obtainedAt:stamp(T0),assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only'}),randomUUID());
      await describe(ref,options.kind??'original_document',heard);return ref;
    },
    withdraw:(ref:KnowledgeRef,versions=1)=>registryFor().revoke(context,ref,versions,randomUUID()),
    list:async(extra:{asOf?:string;as?:CapabilityContext}={})=>(await claims.claims(extra.as??context,{purpose:context.purpose,limit:200,...extra.asOf?{asOf:extra.asOf}:{}})).claims,
    changes:async(extra:{asOf?:string;as?:CapabilityContext}={})=>(await claims.changes(extra.as??context,{purpose:context.purpose,limit:200,...extra.asOf?{asOf:extra.asOf}:{}})).changes,
    async sql(text:string,values:unknown[]=[]){const client=await pool.connect();
      try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,context.scope.projectId,writerGrant);const result=await client.query(text,values);await client.query('COMMIT');return result;}
      catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}},
  };
}
type Bench=ReturnType<typeof bench>;
interface Library {pool:pg.Pool;clock:{at:number};book:Bench;contextOf(id:string,scope?:string):CapabilityContext;
  send(who:string,name:'claims'|'changes'|'readSource'|'putQuestion'|'takeQuestion',body?:object,options?:{space?:string;base?:string}):Promise<{status:number;body:any}>;start(writable:boolean):Promise<string>}
async function withLibrary(run:(library:Library)=>Promise<void>){
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_claims_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`}),servers:Server[]=[];
  try{
    const clock={at:T0},purposes=['exploration_reading','exam'],library=await openEmptyLibrary(pool,{purposes,now:()=>new Date(clock.at)}),{projectId,spaceId}=library,writerGrant=library.api.writerGrant!;
    const tokens:Record<string,string>=Object.fromEntries([...Object.entries(library.tokens).map(([role,token])=>[`library-${role}`,token]),...['synthetic-outsider','synthetic-both','synthetic-blind'].map(id=>[id,`synthetic-${randomUUID()}`])]);
    const guest=(id:string,actions:string[],spaceIds=[spaceId]):ApiPrincipal=>({tokenSha256:tokenSha256(tokens[id]!),principal:{id,clientInstallationId:id,projectId,spaceIds,purposes,actor:{kind:'agent',model:'synthetic-model'}},
      capabilities:{actions,adapterIds:[],rightsPolicyIds:[]}});
    const principals=[...library.api.principals!,guest('synthetic-outsider',['claims:read']),guest('synthetic-both',['claims:read'],[spaceId,OTHER_SPACE]),guest('synthetic-blind',['questions:read'])];
    const start=async(writable:boolean)=>{const api=await createKnowledgeApi(writable?{...library.api,principals,port:0}:{pool,principals,port:0}),server=await api.listen();servers.push(server);
      const address=server.address();assert.ok(address&&typeof address!=='string');return `http://127.0.0.1:${address.port}`;};
    const base=await start(true);
    const contextOf=(id:string,space=spaceId):CapabilityContext=>{const entry=principals.find(item=>item.principal.id===id)!;
      return {scope:{projectId,spaceId:space},principal:entry.principal,purpose:'exploration_reading',authorization:{...entry.capabilities,actions:[...entry.capabilities.actions,'sources:features']}};};
    await run({pool,clock,contextOf,start,book:bench(pool,clock,contextOf('library-writer'),writerGrant),
      async send(who,name,body={},options={}){
        const response=await fetch(`${options.base??base}/api/v2/projects/${projectId}/spaces/${options.space??spaceId}/knowledge${V2_PORTS[name].path}`,{method:'POST',
          headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(name==='claims'||name==='changes'?{purpose:'exploration_reading',limit:50,...body}:body)});
        return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():null};}});
  }finally{for(const server of servers)await new Promise(resolve=>server.close(resolve));await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
}

dbTest('claims and changes: contract shapes, one action, one space, and nothing at all without a writer grant',{timeout:90_000},async()=>withLibrary(async({clock,book,send,start})=>{
  const [first,second]=[await book.source('合成甲'),await book.source('合成乙')];
  const fact=await book.publish(draftOf('合成事实',[at(first)],{opposes:[at(second)]}),{searchedAgainst:{queries:['合成的反话'],passages:[at(second)],on:'2026-05-20'}});
  const drive=await book.publish(draftOf('合成推动',[at(first),at(second)],{kind:'drives',drives:{from:{name:'合成甲物',pageRef:null},to:{name:'合成乙物',pageRef:null},direction:'pushes',weight:2,statedIn:null}}));
  const guess=await book.publish(draftOf('合成预测',[],forecast(drive))),view=await book.publish(draftOf('合成看法',[],{kind:'view',view:{saidBy:'合成某人',saidIn:at(second)}}));
  clock.at+=HOUR;await book.settle(guess,'came_true');
  const answer=await send('library-person','claims'),listed=EnvelopeV2Schema(V2_PORTS.claims.result).parse(answer.body);
  assert.deepEqual([answer.status,listed.observedAt,listed.data.nextCursor],[200,stamp(T0+HOUR),null]);
  assert.deepEqual(listed.data.claims,[fact,drive,{...guess,state:'came_true',judgedBy:reviewer},view],'as they were published, in that order');
  assert.deepEqual([fact.state,fact.independent,fact.confidence,drive.independent,guess.independent,guess.confidence],['contested',1,'medium',2,2,null]);
  const changes=EnvelopeV2Schema(V2_PORTS.changes.result).parse((await send('library-reviewer','changes')).body).data.changes;
  assert.deepEqual(changes,[{claim:refOf(fact),from:null,to:'contested',at:stamp(T0),because:{sourceRef:second}},...[drive,guess,view].map(item=>({claim:refOf(item),from:null,to:'standing',at:stamp(T0),because:null})),
    {claim:refOf(guess),from:'standing',to:'came_true',at:stamp(T0+HOUR),because:null}]);

  for(const name of ['claims','changes'] as const){
    const refused=await send('synthetic-blind',name);assert.deepEqual([refused.status,refused.body.code],[403,'CAPABILITY_FORBIDDEN'],name);
    assert.deepEqual((await send('synthetic-both',name,{},{space:OTHER_SPACE})).body.data,{[name]:[],nextCursor:null},'another space of the same project');
    assert.equal((await send('synthetic-outsider',name,{},{space:OTHER_SPACE})).body.code,'SCOPE_FORBIDDEN');
    assert.equal((await send('library-person',name,{purpose:'synthetic-other-purpose'})).body.code,'SCOPE_FORBIDDEN');
    assert.equal((await send('library-person',name,{state:'standing'})).status,400);
  }
  const readOnly=await start(false);
  for(const name of ['claims','changes'] as const)assert.equal((await send('library-person',name,{},{base:readOnly})).status,404,'not there without the right to write');
}));

dbTest('what was published is frozen, the rows beside it only grow, and no page or epoch notices',{timeout:90_000},async()=>withLibrary(async({pool,clock,book})=>{
  const seed=await seedKnowledgeSyntheticFixture(pool,`synthetic-${randomUUID()}`),store=createKnowledgeStore(pool,{writerGrant:seed.writerGrant});
  const context:CapabilityContext={scope:{projectId:seed.projectId,spaceId:seed.spaceId},principal:seed.principal,purpose:'exploration_reading',authorization:{...seed.authorization,actions:['claims:read']}};
  const pages=bench(pool,clock,context,seed.writerGrant),count=async(table:string)=>(await pool.query(`SELECT count(*)::int AS n FROM ccl_knowledge_${table}`)).rows[0].n;
  const standing=async()=>({epoch:await store.epoch(seed.projectId),events:await count('events'),invalidities:await count('invalidities'),revisions:await count('revisions'),valid:(await store.get(seed.projectId,seed.root))!.validity.valid});
  const before=await standing();assert.equal(before.valid,true);
  const base=await pages.publish(draftOf('合成底',[at(seed.source.ref)])),top=await pages.publish(draftOf('合成顶',[],over(base)));
  const next=await pages.replace(base,'was_wrong',draftOf('合成底改',[at(seed.source.ref)]));await pages.settle(next,'withdrawn');
  clock.at+=100*DAY;await pages.claims.internal.restate(context);
  assert.deepEqual((await pages.list()).map(item=>item.state),['replaced','needs_review','withdrawn']);
  assert.deepEqual(await standing(),before);

  for(const table of ['claims','claim_changes'])for(const statement of [`UPDATE ccl_knowledge_${table} SET at=now()`,`DELETE FROM ccl_knowledge_${table}`]){
    await assert.rejects(pages.sql(statement),/frozen/,`with the grant: ${statement}`);await assert.rejects(pool.query(statement),/frozen|KNOWLEDGE_WRITER_REVOKED/);}
  await assert.rejects(pool.query(`INSERT INTO ccl_knowledge_claim_changes(project_id,space_id,claim_id,claim_version,at,standing) VALUES($1,$2,$3,$4,now(),'{}')`,[seed.projectId,seed.spaceId,top.id,top.version]),/KNOWLEDGE_WRITER_REVOKED/);
  const revoked=createPgClaims(pool,{writerGrant:{...seed.writerGrant,token:'synthetic-wrong-token'}});
  await assert.rejects(createClaimApplication({port:revoked}).internal.restate(context),code('KNOWLEDGE_WRITER_REVOKED'));
  const rows=await pages.list();await migrateClaims(pool);assert.deepEqual(await pages.list(),rows,'a second start changes nothing');
  assert.deepEqual(await book.list(),[],'and another project has none of it');
}));

dbTest('of several who replace one version at once a single one succeeds, and the others are told so',{timeout:90_000},async()=>withLibrary(async({pool,book})=>{
  const ref=await book.source('合成甲'),old=await book.publish(draftOf('合成事实',[at(ref)])),above=await book.publish(draftOf('合成顶',[],over(old)));
  const tries=await Promise.allSettled(Array.from({length:6},(_,index)=>book.replace(old,'was_wrong',draftOf(`合成事实改 ${index}`,[at(ref)]))));
  const made=tries.flatMap(item=>item.status==='fulfilled'?[item.value]:[]);assert.equal(made.length,1);
  for(const item of tries)if(item.status==='rejected')assert.deepEqual([item.reason.code,item.reason.status],['CLAIM_ALREADY_REPLACED',409]);
  const listed=await book.list();
  assert.deepEqual(listed.map(item=>[item.version,item.state,item.replacedBy]),[[old.version,'replaced',refOf(made[0]!)],[above.version,'needs_review',null],[made[0]!.version,'standing',null]]);
  assert.equal(made[0]!.id,old.id);assert.equal((await pool.query('SELECT count(*)::int AS n FROM ccl_knowledge_claims')).rows[0].n,3,'a refused one leaves no row');
  await Promise.all(Array.from({length:8},(_,index)=>book.publish(draftOf(`合成同时 ${index}`,[at(ref)]))));
  assert.equal((await book.list()).length,11);
}));

dbTest('several claims go in together or not at all, a key counts once, and no row is dated before the last',{timeout:90_000},async()=>withLibrary(async({pool,clock,book})=>{
  const [first,second]=[await book.source('合成甲'),await book.source('合成乙')],{internal}=book.claims,key=randomUUID();
  const old=await book.publish(draftOf('合成说有',[at(first)])),rows=async()=>(await pool.query('SELECT (SELECT count(*) FROM ccl_knowledge_claims)::int AS claims,(SELECT count(*) FROM ccl_knowledge_claim_changes)::int AS changes')).rows[0];
  const yes=draftOf('合成说有',[at(first)],{opposes:[at(second)],replaces:{claim:refOf(old),why:'more_opposition'}}),no=(against:Cite)=>draftOf('合成说没有',[at(second)],{opposes:[against]});
  await assert.rejects(internal.publish(book.context,[book.submit(yes),book.submit(no(at(first,9)))],key),code('CLAIM_PASSAGE_UNKNOWN'));
  assert.deepEqual([await rows(),(await book.list()).map(item=>item.state)],[{claims:1,changes:1},['standing']],'the one that would have passed is not there either');
  // The key of a write that failed is still free.
  const both=[book.submit(yes),book.submit(no(at(first)))],made=await internal.publish(book.context,both,key);
  assert.deepEqual((await book.list()).map(item=>[item.text,item.state]),[['合成说有','replaced'],['合成说有','contested'],['合成说没有','contested']]);
  const kept=await rows();assert.deepEqual([await internal.publish(book.context,both,key),await rows()],[made,kept],'sent again, it answers as before and writes nothing');
  await assert.rejects(internal.publish(book.context,[both[0]!],key),code('IDEMPOTENCY_CONFLICT'));
  await assert.rejects(internal.publish(book.context,[book.submit(no(at(first)),{reviewedDraft:claimFingerprint(yes,null)})],randomUUID()),code('CLAIM_REVIEWED_ANOTHER_DRAFT'));

  const guess=await book.publish(draftOf('合成预测',[],forecast(made[1]!)));await assert.rejects(book.settle(guess,'came_false'),code('CLAIM_NOT_DUE'));
  clock.at=T0+HOUR;const ended=randomUUID(),settle=()=>internal.settle(book.context,refOf(guess),'came_true',reviewer,ended),right=await settle();
  assert.deepEqual([await settle(),right.state],[right,'came_true']);await assert.rejects(book.settle(guess,'came_true'),code('CLAIM_SETTLED'));
  // The clock is set back: what an earlier moment looked like must not change.
  const then=await book.list({asOf:stamp(T0+HOUR-1)});clock.at=T0;const late=await book.publish(draftOf('合成后来的',[at(first)]));
  assert.equal(late.times.learned,stamp(T0+HOUR));assert.deepEqual(await book.list({asOf:stamp(T0+HOUR-1)}),then);
  assert.deepEqual((await book.changes()).at(-1),{claim:refOf(late),from:null,to:'standing',at:stamp(T0+HOUR),because:null});
}));

dbTest('any earlier moment reads as it was, and only a change of state is told as one',{timeout:90_000},async()=>withLibrary(async({pool,clock,book})=>{
  const ref=await book.source('合成甲',{kind:'unknown',heard:[null]}),{internal}=book.claims;
  const old=await book.publish(draftOf('合成底',[at(ref)])),top=await book.publish(draftOf('合成顶',[],over(old)));
  clock.at=T0+HOUR;const next=await book.replace(old,'has_changed',draftOf('合成底变了',[at(ref)]));
  clock.at=T0+2*HOUR;await book.describe(ref,'data',[{name:'合成甲'}]);
  assert.deepEqual((await internal.restate(book.context)).map(item=>[item.version,item.confidence]),[[next.version,'medium']],'what is above stays as low as what it leaned on was');
  clock.at=T0+3*HOUR;await book.settle(next,'withdrawn',writer);

  const seen=async(asOf?:string)=>(await book.list({asOf})).map(item=>[item.text,item.state,item.confidence,item.replacedBy?.version??null]);
  const first=[['合成底','standing','low',null],['合成顶','standing','low',null]],then=[['合成底','replaced','low',next.version],['合成顶','needs_review','low',null]];
  assert.deepEqual(await seen(stamp(T0-1)),[]);assert.deepEqual(await seen(stamp(T0)),first);assert.deepEqual(await seen(stamp(T0+HOUR-1)),first);
  assert.deepEqual(await seen(stamp(T0+HOUR)),[...then,['合成底变了','standing','low',null]]);
  assert.deepEqual(await seen('2026-05-20T18:30:00+08:00'),[...then,['合成底变了','standing','medium',null]],'any time zone');
  assert.deepEqual(await seen(),[...then,['合成底变了','withdrawn','medium',null]]);
  const all:StateChange[]=[{claim:refOf(old),from:null,to:'standing',at:stamp(T0),because:null},{claim:refOf(top),from:null,to:'standing',at:stamp(T0),because:null},
    {claim:refOf(next),from:null,to:'standing',at:stamp(T0+HOUR),because:null},{claim:refOf(old),from:'standing',to:'replaced',at:stamp(T0+HOUR),because:{claim:refOf(next)}},
    {claim:refOf(top),from:'standing',to:'needs_review',at:stamp(T0+HOUR),because:{claim:refOf(old)}},{claim:refOf(next),from:'standing',to:'withdrawn',at:stamp(T0+3*HOUR),because:null}];
  assert.deepEqual(await book.changes(),all);assert.deepEqual(await book.changes({asOf:stamp(T0+2*HOUR)}),all.slice(0,5));
  const rows=(await pool.query('SELECT from_state,decided_by FROM ccl_knowledge_claim_changes ORDER BY seq')).rows;
  assert.equal(rows.length,7,'the better number has a row of its own, though no state moved');assert.deepEqual(rows.at(-1),{from_state:'standing',decided_by:writer});
}));

dbTest('page by page nothing is lost or told twice, though more arrives and some may not be seen',{timeout:90_000},async()=>withLibrary(async({clock,book,contextOf,send})=>{
  const open=await book.source('合成甲'),closed=await book.source('合成乙',{readers:['library-reviewer']}),texts:string[]=[],made:Claim[]=[];
  for(let index=0;index<7;index++){const hidden=index%3===1;made.push(await book.publish(draftOf(`合成账 ${index}`,[at(hidden?closed:open)])));if(!hidden)texts.push(`合成账 ${index}`);clock.at+=1000;}
  const outsider=contextOf('synthetic-outsider'),page=(extra:object={},as=outsider)=>book.claims.claims(as,{purpose:as.purpose,limit:2,...extra});
  const first=await page();assert.equal(first.claims.length,2);
  await book.replace(made[0]!,'was_wrong',draftOf('合成后来的',[at(open)]));await book.publish(draftOf('合成后来看不见的',[at(closed)]));
  const seen=[...first.claims];let cursor=first.nextCursor;
  while(cursor){const next=await page({cursor});assert.ok(next.claims.length>0);seen.push(...next.claims);cursor=next.nextCursor;}
  assert.deepEqual(seen.map(item=>item.text),[...texts,'合成后来的']);
  const moves:StateChange[]=[];cursor=null;
  do{const next=await book.claims.changes(book.context,{purpose:book.context.purpose,limit:3,...cursor?{cursor}:{}});assert.ok(next.changes.length<=3);moves.push(...next.changes);cursor=next.nextCursor;}while(cursor);
  assert.deepEqual(moves,await book.changes());assert.equal(moves.length,10);

  const asOf=stamp(T0+3500),past=await page({asOf},book.context);
  assert.deepEqual((await page({asOf,cursor:past.nextCursor!},book.context)).claims.map(item=>item.text),['合成账 2','合成账 3']);
  for(const other of [{},{asOf:stamp(T0+3501)}])await assert.rejects(page({...other,cursor:past.nextCursor!},book.context),code('INVALID_CURSOR'));
  await assert.rejects(book.claims.changes(book.context,{purpose:book.context.purpose,limit:2,asOf,cursor:past.nextCursor!}),code('INVALID_CURSOR'),'a cursor of one list does not open the other');
  await assert.rejects(page({cursor:'not-a-cursor'}),code('INVALID_CURSOR'));
  assert.equal((await send('library-person','claims',{purpose:'exam',cursor:first.nextCursor})).body.code,'INVALID_CURSOR');
}));

dbTest('a reader who may not read a source gets nothing of its claims or of what is built on them; one taken back is still read',{timeout:90_000},async()=>withLibrary(async({book,contextOf,send})=>{
  const open=await book.source('合成甲'),closed=await book.source('合成乙',{readers:['library-reviewer']}),outsider=contextOf('synthetic-outsider');
  const plain=await book.publish(draftOf('合成公开',[at(open)])),supported=await book.publish(draftOf('合成密引',[at(open),at(closed)]));
  await book.publish(draftOf('合成密反',[at(open)],{opposes:[at(closed)]}));await book.publish(draftOf('合成密语',[],{kind:'view',view:{saidBy:'合成某人',saidIn:at(closed)}}));
  const above=await book.publish(draftOf('合成密上',[at(open)],over(supported)));await book.publish(draftOf('合成密上上',[],over(plain,above)));
  const searched={queries:['合成的反话'],passages:[at(closed),at(open)],on:'2026-05-20'};await book.publish(draftOf('合成查过',[at(open)]),{searchedAgainst:searched});
  const texts=(claims:Claim[])=>claims.map(item=>item.text),all=['合成公开','合成密引','合成密反','合成密语','合成密上','合成密上上','合成查过'];
  assert.deepEqual(texts(await book.list({as:contextOf('library-reviewer')})),all);
  const seen=await book.list({as:outsider});assert.deepEqual(texts(seen),['合成公开','合成查过']);
  assert.deepEqual(seen[1]!.searchedAgainst,{...searched,passages:[at(open)]},'a passage that was only searched hides itself, not the claim');
  assert.deepEqual((await book.list()).at(-1)!.searchedAgainst,searched);
  assert.deepEqual((await book.changes({as:outsider})).map(change=>change.claim),seen.map(refOf));
  const raw=JSON.stringify([(await send('synthetic-outsider','claims')).body,(await send('synthetic-outsider','changes')).body]);
  assert.ok(raw.includes('合成公开')&&!raw.includes('密')&&!raw.includes(closed.objectId),'nor does it leak on the way out');

  const grown=await book.replace(plain,'more_support',draftOf('合成公开',[at(open),at(closed)]));
  assert.deepEqual((await book.list({as:outsider})).map(item=>[item.text,item.state,item.replacedBy]),[['合成公开','replaced',refOf(grown)],['合成查过','standing',null]],'that there is a newer version is told, what it says is not');
  await book.withdraw(open);assert.deepEqual(texts(await book.list({as:outsider})),['合成公开','合成查过'],'taken back, and still read');
  await book.claims.internal.restate(book.context);
  assert.deepEqual((await book.list({as:outsider})).map(item=>item.state),['replaced','needs_review']);
  assert.deepEqual((await book.changes({as:outsider})).at(-1),{claim:refOf(seen[1]!),from:'standing',to:'needs_review',at:stamp(T0),because:{sourceRef:open}});
}));

dbTest('the gate checks each passage against the exact stored version, and a second restate writes nothing',{timeout:90_000},async()=>withLibrary(async({pool,book})=>{
  const externalId=randomUUID(),old=await book.source('合成甲',{externalId,heard:[{name:'合成甲'},{name:'合成甲'}]}),newer=await book.source('合成甲',{externalId,after:old}),other=await book.source('合成乙');
  assert.equal(newer.objectId,old.objectId);
  const both=await book.publish(draftOf('合成旧版第二段',[at(old,2),at(other)]));assert.equal(both.independent,2);
  const refused=(expected:string,...supports:Cite[])=>assert.rejects(book.publish(draftOf('合成引错',supports)),code(expected));
  await refused('CLAIM_PASSAGE_UNKNOWN',at(newer,2));await refused('CLAIM_PASSAGE_UNKNOWN',at({...old,versionId:randomUUID()}));
  await refused('CLAIM_PASSAGE_UNKNOWN',at({...old,versionId:other.versionId}));await refused('SOURCE_DIGEST_MISMATCH',at({...old,contentDigest:newer.contentDigest}));
  await refused('REF_SCOPE_MISMATCH',at({...old,spaceId:OTHER_SPACE}));
  const above=await book.publish(draftOf('合成上面',[],over(both)));
  await book.withdraw(other);await refused('CLAIM_SOURCE_WITHDRAWN',at(old),at(other));
  for(const on of [both,above])await assert.rejects(book.publish(draftOf('合成再上面',[],over(on))),code('CLAIM_BASIS_SOURCE_WITHDRAWN'));
  const rows=async()=>(await pool.query('SELECT count(*)::int AS n FROM ccl_knowledge_claim_changes')).rows[0].n,moved=await book.claims.internal.restate(book.context);
  assert.deepEqual(moved.map(item=>[item.version,item.state,item.independent]),[[both.version,'needs_review',1],[above.version,'needs_review',1]]);
  assert.deepEqual((await book.changes()).slice(-2).map(change=>change.because),[{sourceRef:other},{claim:refOf(both)}],'all the way up');
  const kept=await rows();assert.equal(kept,4);assert.deepEqual([await book.claims.internal.restate(book.context),await rows()],[[],kept]);
  const less=await book.replace(both,'less_support',draftOf('合成旧版第二段',[at(old,2)]));
  assert.deepEqual((await book.list()).map(item=>[item.version,item.state,item.independent,item.replacedWhy]),[[both.version,'replaced',1,'less_support'],[above.version,'needs_review',1,null],[less.version,'standing',1,null]]);
}));

dbTest('sources are found by pointer, by name and by page, also those stored before features and passages were',{timeout:90_000},async()=>withLibrary(async({pool,clock,book})=>{
  const last=await book.source('合成丁'),middle=await book.source('合成丙',{kind:'report',heard:[{name:'合成丁'}]}),second=await book.source('合成乙',{kind:'report',heard:[{name:'合成丙'}]});
  const first=await book.source('合成甲',{kind:'report',heard:[{sourceRef:second}]}),cites=[first,second,last].map(ref=>at(ref));
  const count=async()=>(await book.publish(draftOf('合成转了几手',cites))).independent;
  assert.equal(await count(),1,'the third hand is cited nowhere; it is found by its name, and leads to the fourth');
  for(const ref of [middle,first])for(const table of ['source_features','source_passages'])await book.sql(`DELETE FROM ccl_knowledge_${table} WHERE object_id=$1`,[ref.objectId]);
  assert.equal(await count(),1);assert.deepEqual(await book.claims.internal.restate(book.context),[]);
  await assert.rejects(book.publish(draftOf('合成引错',[at(first,2)])),code('CLAIM_PASSAGE_UNKNOWN'),'cut on the spot, it has one passage');
  await book.sql('DELETE FROM ccl_knowledge_source_heard_from WHERE object_id=$1',[middle.objectId]);assert.equal(await count(),2,'nobody knows any more whom the third had it from');

  assert.deepEqual((await pool.query('SELECT count(*)::int AS n FROM ccl_knowledge_source_versions v FULL JOIN ccl_knowledge_source_features f USING(project_id,space_id,object_id,version_id) WHERE v.version_id IS NULL OR f.version_id IS NULL')).rows,[{n:0}],'what was missing was worked out again');

  const text='合成的同一段话，一个字也没有改过。',original=await book.source('合成早报',{text}),sure=async()=>(await book.publish(draftOf('合成只引一份',[at(original)]))).confidence;
  assert.equal(await sure(),'medium');const copy=await book.source('合成晚报',{text});
  assert.equal(await sure(),'low','a copy that says otherwise is found, though nobody cites it');assert.equal((await book.publish(draftOf('合成照抄',[at(original),at(copy)]))).independent,1);
  const far=await book.source('合成远人');await book.source('Synthetic  Press',{kind:'report',heard:[{name:'合成远人'}]});
  assert.equal((await book.publish(draftOf('合成换种写法',[at(far),at(await book.source('合成近人',{kind:'report',heard:[{name:'ＳＹＮＴＨＥＴＩＣ press'}]}))]))).independent,1,'one name, however it is written');

  const externalId=randomUUID(),before=await book.source('合成旧名社',{externalId,kind:'report',heard:[{name:'合成远人'}]}),renamed=[at(await book.source('合成旧名社')),at(await book.source('合成新名社'))];
  const names=async()=>(await book.publish(draftOf('合成改了名',renamed))).independent;assert.equal(await names(),2);
  const after=await book.source('合成新名社',{externalId,after:before,kind:'report',heard:[{name:'合成远人'}]});assert.equal(await names(),1,'two versions of a source nobody cites were signed with both names');
  await book.withdraw(after,2);assert.equal(await names(),2,'taken back, it joins nobody');

  const seed=await seedKnowledgeSyntheticFixture(pool,`synthetic-${randomUUID()}`),authorization={...seed.authorization,actions:['claims:read','sources:features']};
  const pages=bench(pool,clock,{scope:{projectId:seed.projectId,spaceId:seed.spaceId},principal:seed.principal,purpose:'exploration_reading',authorization},seed.writerGrant);
  const page=(await pool.query<{object_id:string;version_id:string;title:string;key:string}>(`SELECT object_id,version_id,title,payload#>>'{content,identity,key}' AS key FROM ccl_knowledge_revisions WHERE project_id=$1 AND title='商品特征'`,[seed.projectId])).rows[0]!;
  const pageRef={projectId:seed.projectId,spaceId:seed.spaceId,domain:'knowledge' as const,objectId:page.object_id,versionId:page.version_id,contentDigest:null};
  const told=[await pages.source(page.title),await pages.source(page.key),await pages.source('合成某报',{kind:'report',heard:[{pageRef}]})];
  assert.equal((await pages.publish(draftOf('合成一人三名',told.map(ref=>at(ref))))).independent,1,'its title, its key and the page itself are one speaker');
}));

dbTest('a source says which claims lean on each passage, and a person can point at the claim that is wrong',{timeout:90_000},async()=>withLibrary(async({pool,book,send,contextOf})=>{
  const source=await book.source('合成甲',{heard:[{name:'合成甲'},{name:'合成甲'}]}),shut=await book.source('合成乙',{readers:['library-writer']});
  const base=await book.publish(draftOf('合成底',[at(source),at(source,2)])),both=await book.publish(draftOf('合成两家',[at(source,2),at(shut)]));
  const gone=await book.publish(draftOf('合成撤下',[at(source)]));await book.settle(gone,'withdrawn');
  const read=async(who:string)=>(await send(who,'readSource',{sourceRef:source,purpose:'exploration_reading'})).body.data.passages.map((item:any)=>item.leanedOnBy);
  assert.deepEqual(await read('library-writer'),[[refOf(base)],[refOf(base),refOf(both)]]);
  assert.deepEqual(await read('library-person'),[[refOf(base)],[refOf(base)]],'the other claim also rests on a source this reader does not get');
  const next=await book.replace(base,'was_wrong',draftOf('合成底改',[at(source,2)]));
  assert.deepEqual(await read('library-person'),[[],[refOf(next)]],'what was replaced leans on nothing');

  const wrong=(claim:ClaimRef)=>({text:'合成：这句不对',parent:null,about:[],from:'person',why:'synthetic',wrongClaim:claim});
  for(const claim of [{id:next.id,version:randomUUID()},refOf(both)])assert.equal((await send('library-person','putQuestion',wrong(claim))).body.code,'CLAIM_UNKNOWN','a claim this person cannot read is not there for them');
  const asked=(await send('library-person','putQuestion',wrong(refOf(next)))).body.data;
  assert.deepEqual([asked.merged,asked.question.lane,asked.question.wrongClaim],[false,'fix',refOf(next)]);
  for(const from of ['person','chat'])assert.deepEqual((await send('library-person','putQuestion',{...wrong(refOf(next)),from})).body.data,{merged:true,question:asked.question},'said again of the same claim');
  const reader=await book.publish(draftOf('合成另一句',[at(source)])),another=(await send('library-person','putQuestion',wrong(refOf(reader)))).body.data;
  assert.deepEqual([another.merged,another.question.id===asked.question.id],[false,false],'the same words about another claim are another question');
  const {assignment}=(await send('library-writer','takeQuestion',{taker:'合成的手',can:['find_sources'],leaseSeconds:600})).body.data;
  assert.deepEqual([assignment.question.id,assignment.known],[asked.question.id,[{text:'合成底改',claim:refOf(next),pageRef:null}]]);
  await pool.query('ALTER TABLE ccl_knowledge_claims RENAME TO synthetic_no_claims');
  const none=createPgClaimLookup(pool);assert.deepEqual([await none.find(contextOf('library-writer'),refOf(next)),[...await none.leaningOn(contextOf('library-writer'),source)]],[null,[]],'a library that never kept claims');
}));
