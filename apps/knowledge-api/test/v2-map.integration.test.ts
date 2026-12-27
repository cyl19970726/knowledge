import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import pg from 'pg';
import {SourceUpsertSchema,type KnowledgeRef} from '@commerce/knowledge-contracts';
import {ClaimDraftSchema,EnvelopeV2Schema,QuestionSchema,V2_PORTS,buildDriverMap,type Claim,type ClaimRef,type DriverMap,type Endpoint,type Question} from '@commerce/knowledge-contracts/v2';
import {claimFingerprint,createClaimApplication,type CapabilityContext,type MapHistory,type NamedSubmission,type PlacedRow,type PlacesToFill,type WrittenClaim} from '@commerce/knowledge-application';
import {createPgClaims,createPgLibrarySources,createPgMap,createPgQuestions,createPgRounds,createPgSourceRegistry} from '@commerce/knowledge-service-adapter';
import {assertKnowledgeWriterAuthority} from '@commerce/knowledge-core/writer-authority';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {openEmptyLibrary} from '../../../scripts/runtime/knowledge-empty-library.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal} from '../src/index.ts';

/** Engineering only: every text and name is synthetic, no model is asked, every schema is disposable. */
const url=readTestDatabase(),dbTest=url?test:test.skip,purpose='exploration_reading',T0=Date.parse('2026-05-20T08:00:00.000Z'),HOUR=3_600_000;
const hour=(hours:number)=>new Date(T0+hours*HOUR).toISOString(),named=(name:string):Endpoint=>({name,pageRef:null});
/** `from` pushes `to`, and the first passage of the source says so. */
function arrow(from:string,to:string,sourceRef:KnowledgeRef,over:Partial<WrittenClaim>={},weight:1|2|3=2):WrittenClaim{
  const said={sourceRef,passage:'p1'};
  return {text:`合成：${from}推着${to}，分量 ${weight}`,kind:'drives',times:{happened:null,published:null,due:null},supports:[said],opposes:[],because:[],angles:[],scope:null,replaces:null,
    proposedBy:{principalId:'library-writer',kind:'agent',model:'claude-sonnet-5-6'},drives:{from:named(from),to:named(to),direction:'pushes',weight,statedIn:[said]},...over};
}
interface Library {clock:{at:number};ask:(text:string,about:string[],from?:'person'|'unknown')=>Promise<string>;keep:(name:string,options?:{half:boolean})=>Promise<KnowledgeRef>;
  /** One round of three hours: the claims go in after the first, it ends after the second. Gives the names under which they went in. */
  round:(...drafts:WrittenClaim[])=>Promise<ClaimRef[]>;
  /** What the next rounds say about where their arrows land: a place by the name of the arrow's left end, or null for one that does not land. */
  places:Record<string,string|null|Partial<PlacedRow>>;
  /** The question that the sources of the next rounds are handed in for, and what was left to place after each of them so far. */
  under:{questionId:string|null};asked:(PlacesToFill|null)[];
  /** What the map of this reader is made of. */
  history:(who:string,questionId:string)=>Promise<MapHistory>;
  /** What the library asks by itself, out of a claim from this source: only the readers of the source hear of it. */
  raise:(text:string,parent:string|null,claim:ClaimRef,sourceRef:KnowledgeRef)=>Promise<string>;
  /** One more row on what became of this claim, for the sake of another question, and nothing else changed. */
  touch:(claim:ClaimRef,questionId:string)=>Promise<void>;
  /** The rows on where this claim lands once more, as they were before there were cells for one spot. */
  older:(claim:ClaimRef)=>Promise<void>;
  /** Takes a source back and works everything out again, outside of any round. */
  withdraw:(sourceRef:KnowledgeRef)=>Promise<Claim[]>;
  send:(who:string,name:'map'|'claims'|'questions'|'putQuestion',body:object,options?:{base?:string;space?:string})=>Promise<{status:number;code?:string;data:any}>;
  map:(who:string,questionId:string,asOf?:string)=>Promise<DriverMap>;readOnly:()=>Promise<string>;
  /** That many claims, each an arrow to an earlier thing, one question for every ten of them, and rounds of an hour in which they came. Put into the tables as they are, past the gate. */
  fill:(sourceRef:KnowledgeRef,claims:number,rounds:number)=>Promise<void>}
/** `half` is no reader of the sources that are kept from it; `blind` may read claims but no questions. */
async function withLibrary(run:(library:Library)=>Promise<void>){
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_map_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`}),servers:Server[]=[];
  try{
    const clock={at:T0},now=()=>new Date(clock.at),library=await openEmptyLibrary(pool,{now}),{projectId,spaceId}=library,writerGrant=library.api.writerGrant!,tokens:Record<string,string>={...library.tokens};
    const guest=(name:string,actions:string[]):ApiPrincipal=>{tokens[name]=`synthetic-${randomUUID()}`;
      return {tokenSha256:tokenSha256(tokens[name]!),principal:{id:`synthetic-${name}`,clientInstallationId:`synthetic-${name}`,projectId,spaceIds:[spaceId],purposes:[purpose],actor:{kind:'human',model:null}},capabilities:{actions,adapterIds:[],rightsPolicyIds:[]}};};
    const principals=[...library.api.principals!,guest('half',['claims:read','questions:read']),guest('blind',['claims:read'])],everybody=principals.map(entry=>entry.principal.id);
    const start=async(writable:boolean)=>{const api=await createKnowledgeApi(writable?{...library.api,principals,port:0}:{pool,principals,port:0}),server=await api.listen();servers.push(server);
      const address=server.address();assert.ok(address&&typeof address!=='string');return `http://127.0.0.1:${address.port}`;};
    const home=await start(true),context=(who:string):CapabilityContext=>{const entry=principals.find(item=>item.tokenSha256===tokenSha256(tokens[who]!))!;
      return {scope:{projectId,spaceId},principal:entry.principal,purpose,authorization:entry.capabilities};};
    const send:Library['send']=async(who,name,body,{base=home,space=spaceId}={})=>{
      const response=await fetch(`${base}/api/v2/projects/${projectId}/spaces/${space}/knowledge${V2_PORTS[name].path}`,{method:'POST',
        headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(body)});
      const answer:any=response.headers.get('content-type')?.includes('json')?await response.json():{};
      return {status:response.status,code:answer.code,data:response.ok?EnvelopeV2Schema(V2_PORTS[name].result).parse(answer).data:null};};
    const good=async(answer:ReturnType<Library['send']>)=>{const {status,code,data}=await answer;assert.equal(status,200,code);return data;};
    const store=createPgRounds(pool,{writerGrant,now}),writer=context('writer'),person=context('person');
    const keep:Library['keep']=(name,{half}={half:true})=>createPgLibrarySources(pool,{writerGrant,readerIds:everybody.filter(id=>half||id!=='synthetic-half')}).put(person,{title:name,features:{},questionId:null,leaseId:null,
      source:SourceUpsertSchema.parse({externalIdentity:{adapterId:'manual',externalObjectId:createHash('sha256').update(name).digest('hex'),externalVersion:'1'},expectedSourceHead:null,sourceSchemaVersion:'document-text@1',
        contentDigest:createHash('sha256').update(`${name}里的一段。`).digest('hex'),custody:{mode:'managed_copy',text:`${name}里的一段。`},sourceKind:'document',author:null,publisher:name,acquirer:'v2-map-test',publishedAt:hour(-24),obtainedAt:hour(0),
        assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only'})},randomUUID(),()=>undefined);
    const asWriter=async(statement:string,values:unknown[])=>{const client=await pool.connect();
      try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,projectId,writerGrant);await client.query(statement,values);await client.query('COMMIT');}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}};
    let rounds=0;const places:Library['places']={},under:Library['under']={questionId:null},asked:Library['asked']=[];
    const fill:Library['fill']=async(sourceRef,count,ended)=>{
      const thing=(index:number)=>index?`合成的东西 ${index}`:'合成的收成',at=(index:number)=>new Date(clock.at+(Math.floor(index*ended/count)+.5)*HOUR).toISOString(),round=(index:number)=>Math.floor(index*ended/count)+1;
      const standing={independent:1,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,judgedBy:null},reviewed={principalId:'library-reviewer',kind:'agent',model:'claude-haiku-5-5'};
      const claims=Array.from({length:count},(_,index)=>{const draft=arrow(thing(index+1),thing(Math.floor(index/3)),sourceRef);return {id:randomUUID(),version:randomUUID(),at:at(index),round:round(index),draft:ClaimDraftSchema.parse({...draft,times:{...draft.times,learned:at(index)}})};});
      const questions=claims.filter((_,index)=>index%10===0).map(({at,round,draft})=>{const id=randomUUID();return {at,round,id,question:QuestionSchema.parse({id,text:`合成的缺口 ${id}？`,parent:null,pageRef:null,about:[draft.drives!.from],from:'unknown',lane:'self',impact:1,uncertainty:1,costEstimate:12,state:'waiting',why:'synthetic',proposedBy:reviewed,reviewedBy:null,lease:null,createdAt:at})};});
      const client=await pool.connect(),args=[projectId,spaceId];
      try{await client.query('BEGIN');await assertKnowledgeWriterAuthority(client,projectId,writerGrant);
        await client.query(`INSERT INTO ccl_knowledge_rounds(project_id,space_id,round,started_at,ended_at,step) SELECT $1,$2,n,$3::timestamptz+(n-1)*interval '1 hour',$3::timestamptz+n*interval '1 hour','judge' FROM generate_series(1,$4::int) n`,[...args,new Date(clock.at),ended]);
        await client.query(`INSERT INTO ccl_knowledge_claims(project_id,space_id,id,version,at,draft,reviewed_by) SELECT $1,$2,x->>'id',x->>'version',(x->>'at')::timestamptz,x->'draft',$4 FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY r(x,n) ORDER BY n`,[...args,JSON.stringify(claims),reviewed]);
        await client.query(`INSERT INTO ccl_knowledge_claim_changes(project_id,space_id,claim_id,claim_version,at,standing,round) SELECT $1,$2,x->>'id',x->>'version',(x->>'at')::timestamptz,$4,(x->>'round')::int FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY r(x,n) ORDER BY n`,[...args,JSON.stringify(claims),standing]);
        await client.query(`INSERT INTO ccl_knowledge_question_changes(project_id,space_id,question_id,at,round,question) SELECT $1,$2,x->>'id',(x->>'at')::timestamptz,(x->>'round')::int,x->'question' FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY r(x,n) ORDER BY n`,[...args,JSON.stringify(questions)]);
        await client.query('COMMIT');clock.at+=ended*HOUR;
      }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    };
    await run({clock,keep,send,fill,places,under,asked,readOnly:()=>start(false),history:(who,questionId)=>createPgMap(pool).history(context(who),{questionId}),
      touch:({id,version},questionId)=>asWriter(`INSERT INTO ccl_knowledge_claim_changes(project_id,space_id,claim_id,claim_version,at,from_state,standing,question_id) SELECT project_id,space_id,claim_id,claim_version,$3,'standing',standing,$4 FROM ccl_knowledge_claim_changes WHERE claim_id=$1 AND claim_version=$2`,[id,version,now(),questionId]),
      older:({id,version})=>asWriter(`INSERT INTO ccl_knowledge_placements(project_id,space_id,at,claim_id,claim_version,question_id,placement) SELECT project_id,space_id,$3,claim_id,claim_version,question_id,placement-'spot'-'called' FROM ccl_knowledge_placements WHERE claim_id=$1 AND claim_version=$2`,[id,version,now()]),
      withdraw:async sourceRef=>{await createPgSourceRegistry(pool,{writerGrant}).revoke(person,sourceRef,1,randomUUID());return createClaimApplication({port:createPgClaims(pool,{writerGrant,now})}).internal.restate(writer);},
      ask:async(text,about,from='person')=>(await good(send('person','putQuestion',{text,parent:null,about:about.map(named),from,why:'synthetic',wrongClaim:null}))).question.id,
      raise:async(text,parent,claim,sourceRef)=>(await createPgQuestions(pool,{writerGrant,now}).put(writer,{text,parent,about:[],from:'unknown',why:'synthetic',cameFrom:{claim,sourceRef}},null)).question.id,
      map:async(who,questionId,asOf)=>good(send(who,'map',{questionId,...asOf?{asOf}:{}})),
      async round(...drafts){
        await store.enqueue(person,{sourceRef:await keep(`合成的由头 ${++rounds}`),questionId:under.questionId,leaseId:null});const task=(await store.next(writer))!;assert.equal(task.round,rounds);clock.at+=HOUR;
        const submissions=drafts.map((draft,index):NamedSubmission=>({id:`n${index+1}`,made:{id:draft.replaces?.claim.id??randomUUID(),version:randomUUID()},draft,searchedAgainst:null,reviewedDraft:claimFingerprint(draft,null),
          reviewedBy:{principalId:'library-reviewer',kind:'agent',model:'claude-haiku-5-5'}}));
        const left=await store.finish(writer,task,{last:true,submissions,notes:[],unfinished:false}),agent=(model:string)=>({principalId:'library-writer',kind:'agent' as const,model});asked.push(left);
        if(left)await store.place(writer,task,{notes:[],rows:left.arrows.flatMap(({claim:{id,version,drives}}):PlacedRow[]=>{const said=places[drives!.from.name];if(said===undefined)return [];const where=typeof said==='string'?said:null;
          return [{claim:{id,version},questionId:left.topic.id,lands:where!==null,where,spot:false,called:null,what:where&&'合成的事',cause:'合成的缘故',sure:true,by:agent('claude-haiku-5-5'),reviewedBy:agent('claude-sonnet-5-6'),wrong:null,...typeof said==='object'?said:{}}];})});
        clock.at+=HOUR;assert.equal(await store.next(writer),null);clock.at+=HOUR;
        assert.deepEqual((await pool.query('SELECT note FROM ccl_knowledge_digest_notes')).rows,[],'the gate let all of them in');return submissions.map(item=>item.made);
      }});
  }finally{for(const server of servers)await new Promise(resolve=>server.close(resolve));await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
}
const names=(map:DriverMap)=>map.nodes.slice(1).map(node=>node.name).sort(),stops=(map:DriverMap)=>map.goBackTo.map(stop=>[(Date.parse(stop.asOf)-T0)/HOUR,stop.round]);

dbTest('the map is what the two lists give, for each reader, now and at every moment it offers',{timeout:90_000},async()=>withLibrary(async({clock,ask,keep,round,map,send})=>{
  const [open,closed]=[await keep('合成甲刊'),await keep('合成乙刊',{half:false})],topicId=await ask('合成：收成往哪走？',['合成的收成']);clock.at+=HOUR;
  const [rain]=await round(arrow('合成的雨','合成的收成',open));await round();
  await ask('合成：雨从哪来？',['合成的雨'],'unknown');await ask('合成：不相干的缺口？',[],'unknown');
  // The second arrow is from a source that is kept from `half`, and the third leans on it.
  const [,seed]=await round(arrow('合成的雨','合成的收成',open,{replaces:{claim:rain!,why:'was_wrong'}},3),arrow('合成的种子','合成的雨',closed));
  const [person]=await round(arrow('合成的人','合成的收成',open,{because:[seed!]}));
  const [all,some]=[await map('person',topicId),await map('half',topicId)];
  assert.deepEqual([all.round,all.asOf,names(all),stops(all)],[4,hour(13),['合成的雨','合成的种子','合成的人','合成：雨从哪来？'].sort(),[[3,1],[9,3],[12,4]]]);
  assert.deepEqual([some.round,names(some),stops(some)],[4,['合成的雨','合成：雨从哪来？'].sort(),[[3,1],[9,3]]],'no line, no thing and no moment tells of what is kept from this reader');
  assert.deepEqual([all,some].map(item=>item.edges.filter(edge=>edge.changed).map(edge=>edge.claim)),[[person],[]]);assert.ok(all.nodes.every(node=>node.pageRef===null),'and no page is made up');

  const list=async(who:string,name:'claims'|'questions',asOf?:string)=>(await send(who,name,{purpose,limit:200,...asOf?{asOf}:{}})).data[name];
  for(const [who,shown] of [['person',all],['half',some]] as const)for(const asOf of [undefined,hour(2),hour(6.5),...shown.goBackTo.map(stop=>stop.asOf)]){
    const got=await map(who,topicId,asOf),claims:Claim[]=await list(who,'claims',asOf),questions:Question[]=await list(who,'questions',asOf),before=got.round>1?hour(got.round*3-3):null;
    const expected=buildDriverMap({question:questions.find(item=>item.id===topicId)!,claims,questions,previous:before?{claims:await list(who,'claims',before),questions:await list(who,'questions',before)}:null,
      asOf:asOf??hour(13),round:got.round,goBackTo:got.goBackTo,staleBasis:'hide'});
    assert.deepEqual(got,expected,`${who} as of ${asOf}`);assert.deepEqual(got.goBackTo,asOf===hour(2)?[{asOf:hour(2),round:1}]:shown.goBackTo.filter(stop=>!asOf||stop.asOf<=asOf));
  }
  assert.deepEqual([(await map('person',topicId,hour(3))).edges.map(edge=>[edge.claim,edge.weight]),(await map('person',topicId,hour(6.5))).round],[[[rain,2]],2]);
}));

dbTest('a source taken back between two rounds shows as a moment of its own, and the map before it can still be read',{timeout:90_000},async()=>withLibrary(async({clock,ask,keep,round,map,withdraw})=>{
  const [first,second]=[await keep('合成甲刊'),await keep('合成乙刊')],topicId=await ask('合成：收成往哪走？',['合成的收成']);clock.at+=HOUR;
  await round(arrow('合成的雨','合成的收成',first),arrow('合成的种子','合成的收成',second));
  assert.deepEqual((await withdraw(first)).map(claim=>claim.drives!.from.name),['合成的雨']);
  clock.at+=HOUR;const now=await map('person',topicId);clock.at+=HOUR;
  assert.deepEqual([now.round,names(now),now.underReview,stops(now)],[1,['合成的种子'],1,[[3,1],[4,1]]]);
  assert.deepEqual((await map('person',topicId)).goBackTo,now.goBackTo,'the same moments when it is asked again later');
  assert.deepEqual([names(await map('person',topicId,hour(3))),names(await map('person',topicId,hour(4)))],[['合成的雨','合成的种子'].sort(),['合成的种子']]);
}));

dbTest('arrows of other names meet where they were said to land, each reader sees the rows of what they may read, and going back shows none that came later',{timeout:90_000},async()=>withLibrary(async({clock,ask,keep,round,map,places,asked,history})=>{
  const [open,closed]=[await keep('合成甲刊'),await keep('合成乙刊',{half:false})],topicId=await ask('合成：什么在拖慢新码头？',['合成的新码头']);clock.at+=HOUR;
  const land={lands:true,where:'东湾',what:'合成的事'};Object.assign(places,{合成的吊机坏了:'东湾',合成的焊工返乡:'东湾',合成的新码头用钢:null,合成的缺图纸:{...land,wrong:'不对'},合成的潮位:{...land,sure:false}});
  const [,late]=await round(arrow('合成的吊机坏了','合成的东湾码头装船能力',open),arrow('合成的浓雾','合成的西湾靠泊时间',open));
  await round(arrow('合成的焊工返乡','合成的东湾新泊位开工时间',closed),arrow('合成的新码头用钢','合成的钢价',open),arrow('合成的缺图纸','合成的东湾会审',open),arrow('合成的潮位','合成的东湾进港',open),arrow('合成的贷款','合成的新码头',open));
  const [all,some]=[await map('person',topicId),await map('half',topicId)],shape=(seen:DriverMap)=>seen.nodes.slice(1).map(({name,kind,layer})=>[name,kind,layer]);
  assert.deepEqual([shape(all),shape(some)],[[['合成的贷款','thing',1],['东湾','place',1],['合成的吊机坏了','thing',2],['合成的焊工返乡','thing',2]],[['合成的贷款','thing',1],['东湾','place',1],['合成的吊机坏了','thing',2]]]);
  assert.deepEqual([all.edges.filter(edge=>edge.to==='place:东湾').length,all.unplaced.some(({id})=>id===late!.id),all.unplaced.length],[2,true,3],'what nobody placed, what was turned down and what somebody was unsure of hangs where it hung before: nowhere');
  assert.deepEqual([shape(await map('person',topicId,hour(3))),stops(all)],[[['东湾','place',1],['合成的吊机坏了','thing',2]],[[4,1],[7,2]].map(([at,number])=>[at!-1,number])]);
  // Whoever hears nothing of an arrow gets no row about it either. And what is left to place says who hears of what.
  const rows=async(who:string)=>(await history(who,topicId)).places.map(({value})=>value.claim.id),shut=all.edges.find(edge=>!some.edges.some(({claim})=>claim.id===edge.claim.id))!.claim.id;
  assert.deepEqual([(await rows('person')).length,(await rows('person')).includes(shut),(await rows('half')).length,(await rows('half')).includes(shut)],[5,true,4,false]);
  const readers=(claimId:string)=>asked.at(-1)!.arrows.find(({claim})=>claim.id===claimId)!.readers;assert.deepEqual([readers(shut),readers(late!.id)].map(list=>[list.includes('library-writer'),list.includes('synthetic-half')]),[[true,false],[true,true]]);
  // What was not placed the first time is asked about with the next source, and a second topic starts with nothing placed.
  places['合成的浓雾']='西湾';await round();assert.ok((await map('person',topicId)).nodes.some(({name,kind})=>name==='西湾'&&kind==='place'));
  assert.deepEqual((await map('person',await ask('合成：别的题？',['合成的别处']))).nodes.length,1);
}));

dbTest('an arrow belongs to the topic it first came in for, whatever moves it later, and hangs loose in no other',{timeout:90_000},async()=>withLibrary(async({clock,ask,keep,round,map,under,asked,places,touch,older})=>{
  const sourceRef=await keep('合成甲刊',{half:false}),wharf=await ask('合成：什么在拖慢新码头？',['合成的新码头']),ferry=await ask('合成：什么在推着渡轮？',['合成的渡轮']),loose=async(questionId:string)=>(await map('person',questionId)).unplaced.map(({id})=>id).sort();clock.at+=HOUR;
  under.questionId=wharf;const [crane]=await round(arrow('合成的吊机坏了','合成的装船能力',sourceRef));under.questionId=ferry;const [oil]=await round(arrow('合成的油价涨了','合成的换电池',sourceRef));under.questionId=null;const [fog]=await round(arrow('合成的浓雾','合成的靠泊时间',sourceRef));
  const both=[crane!.id,fog!.id].sort(),other=[oil!.id,fog!.id].sort();assert.deepEqual([await loose(wharf),await loose(ferry)],[both,other]);
  await touch(crane!,ferry);await touch(oil!,wharf);await touch(fog!,ferry);assert.deepEqual([await loose(wharf),await loose(ferry)],[both,other]);
  const left=()=>asked.at(-1)!.arrows.map(({claim})=>claim.id).sort();under.questionId=ferry;await round();assert.deepEqual(left(),other);under.questionId=wharf;await round();assert.deepEqual([left(),asked.at(-1)!.topic.id],[both,wharf]);
  // An arrow that leans on what is kept from somebody is kept from them as well.
  const open=await keep('合成乙刊');under.questionId=wharf;const [,leaning]=await round(arrow('合成的缺图纸','合成的会审',open),arrow('合成的潮位','合成的进港',open,{because:[crane!]}));
  assert.deepEqual(asked.at(-1)!.arrows.map(({claim,readers})=>[claim.id===leaning!.id,readers.includes('synthetic-half')]).slice(0,2),[[true,false],[false,true]]);
  // A row from before there was a cell for it says by its words that it is about one spot: each has its own, and whoever writes next is not told of it.
  Object.assign(places,{合成的吊机坏了:'东湾一处',合成的浓雾:'东湾一处',合成的潮位:'西湾'});await round();await older(crane!);await older(fog!);clock.at+=HOUR;
  assert.deepEqual((await map('person',wharf)).nodes.filter(({kind})=>kind==='place').map(({name,spot})=>[name,spot]).sort(),[['东湾一处',{called:null}],['东湾一处',{called:null}],['西湾',null]].sort());await round();assert.deepEqual(asked.at(-1)!.known.map(({where})=>where),['西湾']);
}));

dbTest('each claim says for which question it was taken in, and to whoever may not hear of that one, only for the nearest above it',{timeout:90_000},async()=>withLibrary(async({clock,ask,raise,keep,round,under,touch,send})=>{
  const [open,closed]=[await keep('合成甲刊'),await keep('合成乙刊',{half:false})],wharf=await ask('合成：什么在拖慢新码头？',[]),ferry=await ask('合成：什么在推着渡轮？',[]);clock.at+=HOUR;
  const takeIn=async(questionId:string|null,from:string,over:Partial<WrittenClaim>={})=>{under.questionId=questionId;return (await round(arrow(from,'合成的进度',open,over)))[0]!;};
  const crane=await takeIn(wharf,'合成的吊机坏了'),part=await raise('合成：吊机哪天修好？',wharf,crane,open),secret=await raise('合成：谁不肯出钱修？',part,crane,closed),alone=await raise('合成：谁先说起的？',null,crane,closed);
  const parts=await takeIn(part,'合成的配件没到'),money=await takeIn(secret,'合成的钱没到'),said=await takeIn(alone,'合成的传话'),oil=await takeIn(ferry,'合成的油价涨了'),fog=await takeIn(null,'合成的浓雾');
  // Another wording was found while something else was looked into, and later rows about the first one are for the sake of others as well.
  const later=await takeIn(ferry,'合成的配件没到',{replaces:{claim:parts,why:'was_wrong'},text:'合成：配件到了一半'});await touch(crane,ferry);await touch(fog,wharf);
  const of=async(who:string,more:object={})=>(await send(who,'claims',{purpose,limit:200,...more})).data,want=(...lines:[ClaimRef,string|null][])=>lines.map(([claim,questionId])=>({claim,questionId}));
  const all=want([crane,wharf],[parts,part],[money,secret],[said,alone],[oil,ferry],[fog,null],[later,ferry]),some=want([crane,wharf],[parts,part],[money,part],[said,null],[oil,ferry],[fog,null],[later,ferry]);
  assert.deepEqual((await of('person')).foundFor,all);assert.deepEqual((await of('half')).foundFor,some);
  const told=JSON.stringify(await of('half')),heard=(await send('half','questions',{purpose,limit:200})).data.questions.map(({id}:Question)=>id);
  assert.ok(!told.includes(secret)&&!told.includes(alone),'nothing tells of a question that is kept from this reader');assert.deepEqual(heard,[wharf,ferry,part]);
  const {foundFor,...blind}=await of('blind');assert.equal(foundFor,undefined,'who may read no questions is not told that there were none');assert.equal(blind.claims.length,all.length);
  const paged:unknown[]=[];let cursor:string|null=null;do{const next:any=await of('half',{limit:2,...cursor?{cursor}:{}});assert.deepEqual(next.foundFor.map(({claim}:{claim:ClaimRef})=>claim.version),next.claims.map(({version}:Claim)=>version));paged.push(...next.foundFor);cursor=next.nextCursor;}while(cursor);
  assert.deepEqual(paged,some);assert.deepEqual((await of('person',{asOf:hour(7)})).foundFor,all.slice(0,2));
  // Once a person has asked the same everybody hears of it. How it looked before that stays as it was.
  const before=hour((clock.at-T0)/HOUR);clock.at+=HOUR;assert.equal((await send('person','putQuestion',{text:'合成：谁不肯出钱修？',parent:part,about:[],from:'person',why:'synthetic',wrongClaim:null})).data.question.id,secret);
  assert.deepEqual([(await of('half')).foundFor[2].questionId,(await of('half',{asOf:before})).foundFor[2].questionId],[secret,part]);
}));

dbTest('only who may read both lists gets a map, of a question that was there, and only where the library may write',{timeout:90_000},async()=>withLibrary(async({clock,ask,map,send,readOnly})=>{
  clock.at+=HOUR;const topicId=await ask('合成：还没有人查过？',[]),empty=await map('half',topicId);
  assert.deepEqual([empty.round,empty.nodes.length,empty.edges,empty.hidden,stops(empty)],[0,1,[],0,[[1,0]]],'a topic nobody has looked into');
  const answers=await Promise.all([send('blind','map',{questionId:topicId}),send('person','map',{questionId:randomUUID()}),send('person','map',{questionId:topicId,asOf:hour(0)}),send('person','map',{questionId:topicId,limit:1}),
    send('person','map',{questionId:topicId},{space:'synthetic-other-space'})]);
  assert.deepEqual(answers.map(answer=>[answer.status,answer.code]),[[403,'CAPABILITY_FORBIDDEN'],[404,'QUESTION_UNKNOWN'],[404,'QUESTION_UNKNOWN'],[400,'INVALID_REQUEST'],[403,'SCOPE_FORBIDDEN']]);
  assert.equal((await send('person','map',{questionId:topicId},{base:await readOnly()})).status,404);
}));

for(const [claims,rounds] of [[1_000,50],[3_000,200]] as const)dbTest(`a map of ${claims} claims and ${rounds} rounds comes while somebody waits for it`,{timeout:90_000},async t=>withLibrary(async({clock,ask,keep,fill,map})=>{
  const topicId=await ask('合成：收成往哪走？',['合成的收成']),sourceRef=await keep('合成甲刊');clock.at+=HOUR;await fill(sourceRef,claims,rounds);
  const took:number[]=[];let shown!:DriverMap;for(let time=0;time<3;time++){const began=performance.now();shown=await map('person',topicId);took.push(Math.round(performance.now()-began));}
  t.diagnostic(`${claims} claims, ${rounds} rounds: ${took.join(', ')} ms from asking to the checked answer`);
  assert.equal(shown.round,rounds);assert.ok(shown.hidden>0&&shown.goBackTo.length>1);assert.ok(Math.min(...took)<10_000,'far from it, but no measure for a busy machine');
}));
