import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {V2_PORTS} from '@commerce/knowledge-contracts/v2';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal} from '../src/index.ts';
import {libraryIdentities,readLibraryConfig} from '../src/library.ts';

const url=readTestDatabase(),dbTest=url?test:test.skip;
type Actor=ApiPrincipal['principal']['actor'];
const agent=(id:string,model:string|null,extra:Partial<ApiPrincipal['principal']>={}):ApiPrincipal=>({tokenSha256:tokenSha256(id),
  principal:{id,clientInstallationId:id,projectId:'synthetic',spaceIds:['synthetic-a','synthetic-b'],purposes:['exploration_reading'],actor:{kind:'agent',model},...extra},
  capabilities:{actions:[],adapterIds:[],rightsPolicyIds:[]}});
const pair={writer:'writer',reviewer:'reviewer'};

test('the writer and the reviewer are two identities, and two models unless every space says otherwise',()=>{
  const writer=agent('writer','claude-haiku-5-5'),reviewer=agent('reviewer','claude-sonnet-5-6'),check=(principals:ApiPrincipal[],same?:string[],library=pair)=>()=>libraryIdentities(library,principals,same);
  assert.deepEqual(check([reviewer,writer])(),{writer,reviewer});
  assert.throws(check([writer,reviewer],[],{writer:'writer',reviewer:'writer'}),/two principals/);
  assert.throws(check([writer,reviewer],['synthetic-a','synthetic-b'],{writer:'writer',reviewer:'writer'}),/two principals/,'no setting lets it check itself');
  assert.throws(check([writer]),/reviewer is not among/);
  for(const wrong of ['claude-hiaku-5-5','synthetic-x','haikus'])for(const side of ['writer','reviewer'] as const)
    assert.throws(check([side==='writer'?agent('writer',wrong):writer,side==='reviewer'?agent('reviewer',wrong):reviewer],['synthetic-a','synthetic-b']),new RegExp(`${side} is declared with the model "${wrong}"`),'a name nobody knows is not another model');
  const twin=agent('reviewer','claude-haiku-4-5');
  assert.throws(check([writer,twin]),/another model/,'another version of one model is the same model');
  assert.throws(check([writer,twin],['synthetic-a']),/another model/,'the other space did not say so');
  assert.doesNotThrow(check([writer,twin],['synthetic-a','synthetic-b']));
  for(const actor of [undefined,{kind:'agent',model:null},...(['human','service'] as const).flatMap(kind=>[{kind,model:null},{kind,model:'claude-opus-5-5'}])] as Actor[])
    for(const side of ['writer','reviewer'] as const)assert.throws(check([writer,reviewer].map(entry=>entry.principal.id===side?agent(side,null,{actor}):entry),['synthetic-a','synthetic-b']),/declared as an agent/,`${side}: ${JSON.stringify(actor)}`);
  assert.throws(check([writer,agent('reviewer','claude-sonnet-5-6',{spaceIds:['synthetic-a']})]),/same spaces/);
  assert.throws(check([agent('writer','claude-haiku-5-5',{purposes:['exploration_reading','exam']}),reviewer]),/same purposes/);
});

test('an API does not start with a library it cannot vouch for, and the environment cannot set the clock',async()=>{
  const principals=[agent('writer','claude-haiku-5-5'),agent('reviewer','claude-haiku-5-5')],pool={} as pg.Pool,writerGrant={ownerId:'synthetic',generation:1,token:'synthetic'};
  await assert.rejects(createKnowledgeApi({pool,principals,library:pair,writerGrant}),/another model/);
  await assert.rejects(createKnowledgeApi({pool,principals,library:pair}),/writer grant/);
  await assert.rejects(createKnowledgeApi({pool,token:'synthetic-token-of-24-chars',principal:principals[0].principal,library:pair,writerGrant}),/own principals/);
  const names={KNOWLEDGE_LIBRARY_WRITER:' writer ',KNOWLEDGE_LIBRARY_REVIEWER:'reviewer'};
  assert.deepEqual(readLibraryConfig({...names,KNOWLEDGE_LIBRARY_NOW:'2030-01-01',KNOWLEDGE_NOW:'2030-01-01'}),pair);
  assert.equal(readLibraryConfig({}),undefined);
  for(const name of Object.keys(names))assert.throws(()=>readLibraryConfig({[name]:'one'}),/together/);
});

dbTest('an empty library opens on the day it is told, and only whoever started it can move that day',{timeout:90_000},async()=>{
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_library_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`});
  let day='2026-05-20',stop=()=>{};
  try{
    const library=await openEmptyLibrary(pool,{purposes:['exploration_reading','exam'],now:()=>new Date(`${day}T08:00:00.000Z`)});
    const server=await (await createKnowledgeApi({...library.api,port:0})).listen(),address=server.address();stop=()=>server.close();
    assert.ok(address&&typeof address!=='string');
    const send=async(who:keyof typeof library.tokens,name:'putQuestion'|'takeQuestion'|'questions',body:unknown,headers:Record<string,string>={},query='')=>{
      const response=await fetch(`http://127.0.0.1:${address.port}/api/v2/projects/${library.projectId}/spaces/${library.spaceId}/knowledge${V2_PORTS[name].path}${query}`,{method:'POST',
        headers:{authorization:`Bearer ${library.tokens[who]}`,'content-type':'application/json','idempotency-key':randomUUID(),...headers},body:JSON.stringify(body)});
      return {status:response.status,body:await response.json() as any};};
    const all=(extra={})=>({purpose:'exam',limit:50,...extra}),states=async(extra={})=>(await send('writer','questions',all(extra))).body.data.questions.map((item:any)=>item.state);
    const empty=await send('person','questions',all());
    assert.deepEqual([empty.status,empty.body.data.questions,empty.body.observedAt],[200,[],'2026-05-20T08:00:00.000Z']);
    const made=(await send('person','putQuestion',{text:'合成：轻土够吗',parent:null,about:[],from:'person',why:'synthetic',wrongClaim:null})).body;
    assert.deepEqual([made.data.question.createdAt,made.data.question.proposedBy],['2026-05-20T08:00:00.000Z',{principalId:'library-person',kind:'human',model:null}]);
    const taken=Date.now(),ends=Date.parse((await send('writer','takeQuestion',{taker:'synthetic',can:['find_sources'],leaseSeconds:3600})).body.data.assignment.lease.expiresAt)-3_600_000;assert.ok(ends>=taken&&ends<=Date.now(),'whoever holds a question goes by the clock on the wall');
    assert.deepEqual(await states(),['taken']);
    const moved=await send('person','questions',all(),{date:'Fri, 01 Jan 2027 00:00:00 GMT','x-now':'2027-01-01'},'?now=2027-01-01');
    assert.equal(moved.body.observedAt,'2026-05-20T08:00:00.000Z','a caller cannot say what day it is');
    day='2026-07-05';
    assert.deepEqual(await states(),['taken'],'weeks later in the library, and still its hour');
    assert.deepEqual([await states({asOf:'2026-05-20T08:30:00.000Z'}),await states({asOf:'2026-05-19T00:00:00.000Z'})],[['taken'],[]],'and the past reads as it was');
    await assert.rejects(openEmptyLibrary(pool,{projectId:library.projectId}),(error:any)=>error.code==='LIBRARY_NOT_EMPTY');
    // Also when nobody was ever named to write to it.
    const old=`synthetic-${randomUUID()}`;await pool.query('INSERT INTO ccl_knowledge_projects(project_id) VALUES($1)',[old]);
    await assert.rejects(openEmptyLibrary(pool,{projectId:old}),(error:any)=>error.code==='LIBRARY_NOT_EMPTY');
    assert.equal((await pool.query('SELECT 1 FROM ccl_knowledge_writer_authority WHERE project_id=$1',[old])).rowCount,0);
  }finally{stop();await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
});
