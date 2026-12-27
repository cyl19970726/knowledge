import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import pg from 'pg';
import {SourceUpsertSchema,type KnowledgeRef,type SourceUpsert} from '@commerce/knowledge-contracts';
import {EnvelopeV2Schema,V2_PORTS,type Actor,type Cite,type ClaimRef,type SourceLine} from '@commerce/knowledge-contracts/v2';
import {claimFingerprint,createClaimApplication,type CapabilityContext,type WrittenClaim} from '@commerce/knowledge-application';
import {createPgClaims,createPgSourceRegistry} from '@commerce/knowledge-service-adapter';
import {assertKnowledgeWriterAuthority} from '@commerce/knowledge-core/writer-authority';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal} from '../src/index.ts';

/** Every source and name here is synthetic, and every schema is disposable. */
const url=readTestDatabase(),dbTest=url?test:test.skip;
const OTHER_SPACE='synthetic-other-space',purpose='exploration_reading';
const writer:Actor={principalId:'library-writer',kind:'agent',model:'claude-haiku-5-5'},reviewer:Actor={principalId:'library-reviewer',kind:'agent',model:'claude-sonnet-5-6'};
const at=(sourceRef:KnowledgeRef,passage=1):Cite=>({sourceRef,passage:`p${passage}`});
const draftOf=(text:string,supports:Cite[],over:Partial<WrittenClaim>={}):WrittenClaim=>({text,kind:'fact',times:{happened:null,published:null,due:null},supports,opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:writer,...over});
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
const EVERYONE=['library-writer','library-reviewer','library-person','synthetic-outsider','synthetic-both'];
interface Hand {space?:string;readers?:string[];after?:KnowledgeRef;externalId?:string;text?:string;publisher?:string;custody?:SourceUpsert['custody'];sourceKind?:string}

async function withLibrary(run:(library:Awaited<ReturnType<typeof open>>['library'])=>Promise<void>,writable=true){
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_source_list_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`}),servers:Server[]=[];
  try{await run((await open(pool,servers,writable)).library);}
  finally{for(const server of servers)await new Promise(resolve=>server.close(resolve));await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
}
async function open(pool:pg.Pool,servers:Server[],writable:boolean){
  const opened=await openEmptyLibrary(pool,{purposes:[purpose,'exam']}),{projectId,spaceId}=opened,writerGrant=opened.api.writerGrant!;
  const tokens:Record<string,string>=Object.fromEntries([...Object.entries(opened.tokens).map(([role,token])=>[`library-${role}`,token]),...['synthetic-outsider','synthetic-both'].map(id=>[id,`synthetic-${randomUUID()}`])]);
  const guest=(id:string,spaceIds=[spaceId]):ApiPrincipal=>({tokenSha256:tokenSha256(tokens[id]!),principal:{id,clientInstallationId:id,projectId,spaceIds,purposes:[purpose],actor:{kind:'agent',model:'synthetic-model'}},
    capabilities:{actions:['claims:read'],adapterIds:[],rightsPolicyIds:[]}});
  const principals=[...opened.api.principals!,guest('synthetic-outsider'),guest('synthetic-both',[spaceId,OTHER_SPACE])];
  const start=async(writable:boolean)=>{const api=await createKnowledgeApi(writable?{...opened.api,principals,port:0}:{pool,principals,port:0}),server=await api.listen();servers.push(server);
    const address=server.address();assert.ok(address&&typeof address!=='string');return `http://127.0.0.1:${address.port}`;};
  const base=await start(writable);
  const contextOf=(space=spaceId):CapabilityContext=>{const entry=principals.find(item=>item.principal.id==='library-writer')!;
    return {scope:{projectId,spaceId:space},principal:{...entry.principal,spaceIds:[spaceId,OTHER_SPACE]},purpose,authorization:{...entry.capabilities,actions:[...entry.capabilities.actions,'sources:revoke']}};};
  const registry=(readerIds:string[])=>createPgSourceRegistry(pool,{writerGrant,readerIds});
  const claims=createClaimApplication({port:createPgClaims(pool,{writerGrant})});
  const submission=(draft:WrittenClaim)=>({draft,searchedAgainst:null,reviewedBy:reviewer,reviewedDraft:claimFingerprint(draft,null)});
  const publish=async(draft:WrittenClaim)=>(await claims.internal.publish(contextOf(),[submission(draft)],randomUUID()))[0]!;
  const send=async(who:string,body:object={},options:{space?:string;base?:string}={})=>{
    const response=await fetch(`${options.base??base}/api/v2/projects/${projectId}/spaces/${options.space??spaceId}/knowledge/sources`,{method:'POST',
      headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json'},body:JSON.stringify({purpose,limit:200,...body})});
    return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json() as any:null};};
  const list=async(who='library-person',body:object={},options:{space?:string;base?:string}={})=>{const answer=await send(who,body,options);assert.equal(answer.status,200,JSON.stringify(answer.body));
    return EnvelopeV2Schema(V2_PORTS.sources.result).parse(answer.body).data;};
  const library={pool,start,send,list,publish,
    /** Every page to the end, so many at a time. */
    async walk(who:string,limit:number,between?:(page:number)=>Promise<unknown>){const all:SourceLine[]=[],sizes:number[]=[];
      for(let cursor:string|undefined,page=0;;page++){assert.ok(page<50,'the pages go round in circles');const part=await list(who,{limit,...cursor?{cursor}:{}});all.push(...part.sources);sizes.push(part.sources.length);
        if(part.nextCursor===null)return {all,sizes};cursor=part.nextCursor;await between?.(page);}},
    async source(options:Hand={}):Promise<KnowledgeRef>{
      const text=options.text??`# 青石港合成公告 ${randomUUID()}\n\n合成的第一段。\n\n合成的第二段。`;
      return (await registry(options.readers??EVERYONE).upsert(contextOf(options.space),SourceUpsertSchema.parse({externalIdentity:{adapterId:'manual',externalObjectId:options.externalId??randomUUID(),externalVersion:randomUUID()},expectedSourceHead:options.after?.versionId??null,
        sourceSchemaVersion:'document-text@1',contentDigest:sha(text),custody:options.custody??{mode:'managed_copy',text},sourceKind:options.sourceKind??'document',author:null,publisher:options.publisher??'青石港合成船务',acquirer:'source-list-test',publishedAt:'2026-05-01T00:00:00.000Z',
        obtainedAt:'2026-05-20T00:00:00.000Z',assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only'}),randomUUID())).ref;
    },
    withdraw:(ref:KnowledgeRef,generation=1)=>registry([]).revoke(contextOf(),ref,generation,randomUUID()),
    replace:(old:ClaimRef,draft:WrittenClaim)=>publish({...draft,replaces:{claim:{id:old.id,version:old.version},why:'was_wrong'}}),
    settle:(claim:ClaimRef)=>claims.internal.settle(contextOf(),{id:claim.id,version:claim.version},'withdrawn',reviewer,randomUUID()),
    async sql(text:string){const client=await pool.connect();
      try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,projectId,writerGrant);await client.query(text);await client.query('COMMIT');}
      catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}},
  };
  return {library};
}
const ids=(lines:readonly SourceLine[])=>lines.map(line=>line.sourceRef.objectId);
const options={timeout:120_000};

dbTest('an empty library answers with an empty list, and each space lists only its own',options,async()=>withLibrary(async({source,list,send,start})=>{
  assert.deepEqual(await list(),{sources:[],nextCursor:null});
  const here=await source({text:'# 青石港合成公告\n\n合成的一段。'}),there=await source({space:OTHER_SPACE,readers:EVERYONE});
  assert.deepEqual((await list('synthetic-both')).sources,[{sourceRef:here,title:'青石港合成公告',publisher:'青石港合成船务',kind:'unknown',publishedAt:'2026-05-01',leaningClaims:0}]);
  assert.deepEqual(ids((await list('synthetic-both',{},{space:OTHER_SPACE})).sources),[there.objectId]);
  assert.equal((await send('synthetic-outsider',{},{space:OTHER_SPACE})).body.code,'SCOPE_FORBIDDEN');
  assert.equal((await send('library-person',{purpose:'synthetic-other-purpose'})).body.code,'SCOPE_FORBIDDEN');
  assert.equal((await send('library-person',{state:'standing'})).status,400);
  const readOnly=await start(false);
  assert.deepEqual(ids((await list('library-person',{},{base:readOnly})).sources),[here.objectId],'reading needs no right to write');
}));

dbTest('what a reader may not read is not listed and cannot be counted from the pages',options,async()=>withLibrary(async({source,walk,list,withdraw})=>{
  const closed=['library-writer','library-reviewer','library-person'],open:string[]=[];
  for(let n=0;n<3;n++){await source({readers:closed});open.push((await source()).objectId);await source({readers:closed});}
  await source({custody:{mode:'reference_only',opaqueLocator:'synthetic:elsewhere'}});await source({sourceKind:'caller_feedback'});
  const taken=await source();await withdraw(taken);
  const {all,sizes}=await walk('synthetic-outsider',1);
  assert.deepEqual([ids(all),sizes],[open,[1,1,1]],'no empty or short page gives away what is closed');
  assert.equal((await list('synthetic-outsider',{limit:3})).nextCursor,null);
  assert.equal((await list('library-person')).sources.length,9);
}));

dbTest('one line for each source, in its newest version, which keeps the place of the first',options,async()=>withLibrary(async({source,list,withdraw})=>{
  const old=await source({externalId:'a',text:'# 旧的合成标题\n\n旧的一段。'}),second=await source();
  const next=await source({externalId:'a',after:old,text:'# 新的合成标题\n\n新的一段。'});
  const {sources}=await list();
  assert.deepEqual([sources.map(line=>line.sourceRef),sources[0]!.title],[[next,second],'新的合成标题']);
  await withdraw(next,2);
  assert.deepEqual(ids((await list()).sources),[second.objectId],'taken back with all its versions');
}));

dbTest('a source stored before there were titles, features or passages is listed all the same',options,async()=>withLibrary(async({source,list,sql})=>{
  await source({text:'# 青石港合成公告\n\n合成的一段。'});const before=(await list()).sources;
  await sql('DELETE FROM ccl_knowledge_source_features');await sql('DELETE FROM ccl_knowledge_source_passages');
  assert.deepEqual((await list()).sources,before);
}));

dbTest('a title given beside the source is the one listed',options,async()=>withLibrary(async({source,list,sql})=>{
  await source({text:'# 青石港合成公告\n\n合成的一段。'});await sql("UPDATE ccl_knowledge_source_features SET title='另填的合成标题'");
  assert.deepEqual((await list()).sources.map(line=>line.title),['另填的合成标题']);
}));

dbTest('a library that never kept claims lists its sources with none leaning',options,async()=>withLibrary(async({pool,source,list})=>{
  const ref=await source();
  assert.equal((await pool.query("SELECT to_regclass('ccl_knowledge_claims') AS there")).rows[0].there,null);
  assert.deepEqual((await list()).sources.map(line=>[line.sourceRef,line.leaningClaims]),[[ref,0]]);
},false));

dbTest('leaning claims: each once, without the replaced and the withdrawn, and only those this reader may read',options,async()=>withLibrary(async({source,list,publish,replace,settle})=>{
  const first=await source({externalId:'a'}),other=await source(),shut=await source({readers:['library-writer','library-reviewer','library-person']});
  await publish(draftOf('合成两段都靠',[at(first),at(first,2)]));
  const old=await publish(draftOf('合成改过的',[at(first)]));await replace(old,draftOf('合成改过以后',[at(first)]));
  await settle(await publish(draftOf('合成撤下的',[at(first)])));
  await publish(draftOf('合成反对的',[at(other)],{opposes:[at(first)]}));
  await publish(draftOf('合成还靠着看不到的',[at(first)],{opposes:[at(shut)]}));
  const counts=async(who:string)=>(await list(who)).sources.map(line=>line.leaningClaims);
  assert.deepEqual(await counts('library-person'),[3,1,0]);
  assert.deepEqual(await counts('synthetic-outsider'),[2,1]);
  await source({externalId:'a',after:first});
  assert.deepEqual(await counts('library-person'),[0,1,0],'what leaned on the older words does not lean on the new ones');
}));

dbTest('a claim that moved to another source leaves the first, and an earlier moment counts what stood then',options,async()=>withLibrary(async({source,list,publish,replace,settle})=>{
  const first=await source(),second=await source(),counts=async(body:object={})=>(await list('library-person',body)).sources.map(line=>line.leaningClaims);
  const moment=async()=>{await new Promise(resolve=>setTimeout(resolve,20));const now=new Date().toISOString();await new Promise(resolve=>setTimeout(resolve,20));return now;};
  const none=await moment(),old=await publish(draftOf('合成原说法',[at(first)])),one=await moment();
  const next=await replace(old,draftOf('合成改靠别处',[at(second)])),moved=await moment();
  await settle(next);
  assert.deepEqual([await counts({asOf:none}),await counts({asOf:one}),await counts({asOf:moved}),await counts()],[[0,0],[1,0],[0,1],[0,0]]);
}));

dbTest('pages neither repeat nor miss while sources come in, and an earlier moment lists what was there',options,async()=>withLibrary(async({source,walk,list,send,publish})=>{
  const made:KnowledgeRef[]=[];for(let n=0;n<5;n++)made.push(await source({externalId:`s${n}`}));
  const before=new Date().toISOString();await new Promise(resolve=>setTimeout(resolve,20));
  const late:string[]=[];
  const {all}=await walk('library-person',2,async page=>{if(page)return;late.push((await source()).objectId);await source({externalId:'s0',after:made[0]});await source({externalId:'s3',after:made[3]});});
  assert.deepEqual(ids(all),[...made.map(ref=>ref.objectId),...late]);
  assert.deepEqual((await list('library-person',{asOf:before})).sources.map(line=>line.sourceRef),made,'as they stood then');
}));

dbTest('a cursor opens one list for one reader, and carries nothing from which to count what is closed',options,async()=>withLibrary(async({source,list,send})=>{
  const made:KnowledgeRef[]=[];for(let n=0;n<3;n++)made.push(await source());await source({space:OTHER_SPACE});
  const {nextCursor}=await list('synthetic-both',{limit:2}),held=JSON.parse(Buffer.from(nextCursor!,'base64url').toString());
  assert.deepEqual([Object.keys(held),held.after],[['binding','after'],made[1]!.objectId]);
  const mine=(await list('library-person',{limit:2})).nextCursor,refused=async(who:string,body:object,options:{space?:string}={})=>{const answer=await send(who,body,options);return [answer.status,answer.body.code];};
  const invalid=[400,'INVALID_CURSOR'];
  assert.deepEqual(await refused('synthetic-both',{cursor:nextCursor},{space:OTHER_SPACE}),invalid,'another space');
  assert.deepEqual(await refused('library-person',{cursor:mine,purpose:'exam'}),invalid,'another purpose');
  assert.deepEqual(await refused('library-reviewer',{cursor:mine}),invalid,'another reader');
  assert.deepEqual(await refused('library-person',{cursor:mine,asOf:new Date().toISOString()}),invalid,'another moment');
  for(const after of ['\0','synthetic',1,null])
    assert.deepEqual(await refused('synthetic-both',{cursor:Buffer.from(JSON.stringify({...held,after})).toString('base64url')}),invalid,JSON.stringify(after));
  assert.deepEqual(await refused('library-person',{cursor:'synthetic'}),invalid);
}));

dbTest('a cursor made by hand does not tell a source this reader may not see from one that does not exist',options,async()=>withLibrary(async({source,list})=>{
  const closed=['library-writer','library-reviewer','library-person'],made=[(await source()).objectId];
  const shut=await source({readers:closed}),there=await source({space:OTHER_SPACE,readers:closed});made.push((await source()).objectId,(await source()).objectId);
  const held=JSON.parse(Buffer.from((await list('synthetic-outsider',{limit:1})).nextCursor!,'base64url').toString());
  const after=async(id:string)=>ids((await list('synthetic-outsider',{cursor:Buffer.from(JSON.stringify({...held,after:id})).toString('base64url')})).sources);
  assert.deepEqual(await after(made[1]!),[made[2]]);
  for(const id of [shut.objectId,there.objectId])assert.deepEqual(await after(id),await after(randomUUID()));
}));

dbTest('a source taken back between two pages, also the one the cursor stands on, costs no other its place',options,async()=>withLibrary(async({source,walk,withdraw})=>{
  const made:KnowledgeRef[]=[];for(let n=0;n<6;n++)made.push(await source());
  // The first page ends on the second source and the second on the fourth: one is taken back under the cursor, one that has been listed and one still to come.
  const {all}=await walk('library-person',2,async page=>{if(page===0)await withdraw(made[1]!);if(page===1){await withdraw(made[0]!);await withdraw(made[4]!);}});
  assert.deepEqual(ids(all),[0,1,2,3,5].map(n=>made[n]!.objectId));
}));
