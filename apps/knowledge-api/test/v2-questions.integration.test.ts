import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import pg from 'pg';
import {DEFAULT_RULES,EnvelopeV2Schema,V2_PORTS,type Question} from '@commerce/knowledge-contracts/v2';
import {createKnowledgeApplication,createQuestionApplication,type CapabilityContext,type QuestionSeed} from '@commerce/knowledge-application';
import {createPgKnowledgeReceiptPort,createPgClaimLookup,createPgQuestions,createPgSourceRegistry,migrateKnowledgeReadReceipts,migrateQuestions} from '@commerce/knowledge-service-adapter';
import {createKnowledgeStore} from '@commerce/knowledge-core/store';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {seedKnowledgeSyntheticFixture} from '../../../scripts/runtime/knowledge-synthetic-fixture.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal} from '../src/index.ts';
import {currentPageReader} from '../src/v2-questions.ts';

const url=readTestDatabase(),dbTest=url?test:test.skip;
const T0=Date.parse('2026-11-20T00:00:00.000Z'),MINUTE=60_000;
const code=(value:string)=>(error:unknown)=>!!error&&typeof error==='object'&&'code' in error&&error.code===value;
const seedOf=(text:string,extra:Partial<QuestionSeed>={}):QuestionSeed=>({text,parent:null,about:[],from:'unknown',why:'synthetic',...extra.impact?{impactWhy:'合成'}:{},...extra});
const want=(extra:Partial<{taker:string;leaseSeconds:number}>={})=>({taker:'synthetic-taker',can:['find_sources' as const],leaseSeconds:60,...extra});
type Seed=Awaited<ReturnType<typeof seedKnowledgeSyntheticFixture>>;
async function withLibrary(run:(library:{pool:pg.Pool;seed:Seed;clock:{at:number;ahead:number};context:CapabilityContext;questions:ReturnType<typeof createQuestionApplication>})=>Promise<void>){
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`v2_questions_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`});
  try{
    const seed=await seedKnowledgeSyntheticFixture(pool,`synthetic-${randomUUID()}`),clock={at:T0,ahead:0};
    await migrateKnowledgeReadReceipts(pool);await migrateQuestions(pool);
    const store=createKnowledgeStore(pool,{writerGrant:seed.writerGrant});
    const reader=createKnowledgeApplication({store,receipts:createPgKnowledgeReceiptPort(pool),sources:createPgSourceRegistry(pool,{writerGrant:seed.writerGrant})});
    const questions=createQuestionApplication({port:createPgQuestions(pool,{writerGrant:seed.writerGrant,now:()=>new Date(clock.at),realNow:()=>clock.at-clock.ahead}),readPage:currentPageReader(store,reader),readClaim:createPgClaimLookup(pool).find});
    const context:CapabilityContext={scope:{projectId:seed.projectId,spaceId:seed.spaceId},principal:{...seed.principal,actor:{kind:'service',model:null}},purpose:'exploration_reading',
      authorization:{actions:['questions:read','questions:write','questions:take'],adapterIds:[],rightsPolicyIds:[]}};
    await run({pool,seed,clock,context,questions});
  }finally{await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
}
const historyOf=async(pool:pg.Pool,id:string)=>(await pool.query<{at:Date;question:Question}>('SELECT at,question FROM ccl_knowledge_question_changes WHERE question_id=$1 ORDER BY seq',[id])).rows;

dbTest('v2 routes: nothing without a grant, contract shapes, idempotent writes, no agent in the person lane, spaces apart',{timeout:90_000},async()=>{
  await withLibrary(async({pool,seed})=>{
    const servers:Server[]=[];
    const start=async(principals:ApiPrincipal[],writable:boolean)=>{const api=await createKnowledgeApi({pool,principals,port:0,...writable?{writerGrant:seed.writerGrant}:{}});
      const server=await api.listen();servers.push(server);const address=server.address();assert.ok(address&&typeof address!=='string');return `http://127.0.0.1:${address.port}`;};
    const tokens=Object.fromEntries(['worker','person','deputy','nobody'].map(name=>[name,`synthetic-${randomUUID()}`]));
    const spaceIds=[seed.spaceId,'synthetic-other-space'],all=['questions:read','questions:write','questions:take'];
    const principal=(name:string,kind:'human'|'agent',actions:string[]):ApiPrincipal=>({tokenSha256:tokenSha256(tokens[name]),
      principal:{...seed.principal,id:`synthetic-${name}`,spaceIds,actor:{kind,model:kind==='agent'?'synthetic-model':null}},capabilities:{actions,adapterIds:[],rightsPolicyIds:[]}});
    const principals=[principal('worker','agent',all),principal('person','human',['questions:write']),principal('deputy','agent',['questions:write','questions:ask-for-person']),principal('nobody','human',[])];
    try{
      const base=await start(principals,true);
      const send=async(who:string,name:'putQuestion'|'takeQuestion'|'questions',body:unknown,options:{key?:string;space?:string;at?:string}={})=>{
        const response=await fetch(`${options.at??base}/api/v2/projects/${seed.projectId}/spaces/${options.space??seed.spaceId}/knowledge${V2_PORTS[name].path}`,{method:'POST',
          headers:{authorization:`Bearer ${tokens[who]}`,'content-type':'application/json',...options.key===undefined?{}:{'idempotency-key':options.key}},body:JSON.stringify(body)});
        return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json() as any:null};};
      const draft=(text:string,from='unknown')=>({text,parent:null,about:[],from,why:'synthetic',wrongClaim:null}),list={purpose:'exploration_reading',limit:50},key=()=>randomUUID();

      for(const [name,body] of [['putQuestion',draft('无权的题')],['takeQuestion',want()],['questions',list]] as const){
        const refused=await send('nobody',name,body,{key:key()});assert.deepEqual([refused.status,refused.body.code],[403,'CAPABILITY_FORBIDDEN'],name);}
      const first=key(),put=await send('worker','putQuestion',draft('合成：轻土够吗'),{key:first});
      assert.equal(put.status,200);
      const made=EnvelopeV2Schema(V2_PORTS.putQuestion.result).parse(put.body).data;
      assert.equal(made.merged,false);assert.equal(made.question.lane,'self');
      assert.deepEqual(made.question.proposedBy,{principalId:'synthetic-worker',kind:'agent',model:'synthetic-model'});
      assert.deepEqual((await send('worker','putQuestion',draft('合成：轻土够吗'),{key:first})).body.data,put.body.data,'the same key answers the same');
      assert.equal((await send('worker','putQuestion',draft('合成：另一道'),{key:first})).body.code,'IDEMPOTENCY_CONFLICT');
      assert.equal((await send('worker','putQuestion',draft('合成：没有键'))).body.code,'IDEMPOTENCY_KEY_REQUIRED');
      assert.equal((await send('worker','takeQuestion',want())).body.code,'IDEMPOTENCY_KEY_REQUIRED');
      assert.equal((await send('worker','putQuestion',draft('合成：内部的由头','disputed'),{key:key()})).status,400);
      assert.equal((await send('worker','putQuestion',{...draft('合成：多一格'),lane:'person'},{key:key()})).status,400);
      const foreign={...seed.root,projectId:seed.projectId,spaceId:'synthetic-other-space',domain:'knowledge',contentDigest:null};
      assert.equal((await send('worker','putQuestion',{...draft('合成：指到别处'),about:[{name:'别处',pageRef:foreign}]},{key:key()})).body.code,'REF_SCOPE_MISMATCH');
      assert.equal((await send('worker','putQuestion',{...draft('合成：没有上级'),parent:randomUUID()},{key:key()})).body.code,'QUESTION_PARENT_UNKNOWN');

      for(const from of ['person','chat'])assert.equal((await send('worker','putQuestion',draft(`合成：冒充 ${from}`,from),{key:key()})).body.code,'QUESTION_ORIGIN_FORBIDDEN');
      assert.equal((await send('deputy','putQuestion',draft('合成：替人问的','chat'),{key:key()})).body.data.question.lane,'person');
      const asked=(await send('person','putQuestion',draft(' 合成： 轻土够吗？','person'),{key:key()})).body.data;
      assert.equal(asked.merged,true);assert.deepEqual(asked.question,{...made.question,from:'person',lane:'person'});

      assert.deepEqual((await send('worker','questions',list,{space:'synthetic-other-space'})).body.data,{questions:[],turnedDown:[],noWord:[],nextCursor:null});
      assert.deepEqual((await send('worker','takeQuestion',want(),{key:key(),space:'synthetic-other-space'})).body.data,{assignment:null});
      assert.equal((await send('worker','putQuestion',draft('合成：轻土够吗'),{key:key(),space:'synthetic-other-space'})).body.data.merged,false,'only questions of one space merge');
      const wrong=async(from:string)=>send('person','putQuestion',{...draft('合成：这句不对',from),wrongClaim:{id:randomUUID(),version:randomUUID()}},{key:key(),space:'synthetic-other-space'}),kept=async()=>(await send('worker','questions',list,{space:'synthetic-other-space'})).body.data.questions.length,before=await kept();
      for(const from of ['person','chat']){const {status,body}=await wrong(from);assert.deepEqual([status,body.code,await kept()],[404,'CLAIM_UNKNOWN',before],'nobody can call a claim wrong that is not there');}
      assert.equal((await wrong('unknown')).status,400,'the library does not call a claim wrong this way');
      assert.equal((await send('worker','questions',list,{space:'synthetic-third-space'})).body.code,'SCOPE_FORBIDDEN');
      assert.equal((await send('worker','questions',{...list,purpose:'synthetic-other-purpose'})).body.code,'SCOPE_FORBIDDEN');

      const take=key(),taken=await send('worker','takeQuestion',want(),{key:take});
      const assignment=EnvelopeV2Schema(V2_PORTS.takeQuestion.result).parse(taken.body).data.assignment!;
      assert.equal(assignment.question.id,made.question.id);assert.equal(assignment.question.state,'taken');
      const {id:leaseId,...held}=assignment.lease;assert.deepEqual(assignment.question.lease,held);
      assert.deepEqual([assignment.known,assignment.missing,assignment.lookFor],[[],[made.question.text],[]]);
      assert.deepEqual((await send('worker','takeQuestion',want(),{key:take})).body.data,taken.body.data,'a lost answer is fetched again with the same key');
      const listed=EnvelopeV2Schema(V2_PORTS.questions.result).parse((await send('worker','questions',list)).body).data;
      assert.deepEqual(listed.questions.map(item=>[item.text,item.state]),[['合成：轻土够吗','taken'],['合成：替人问的','waiting']]);
      const again=await send('person','putQuestion',draft('合成：轻土够吗','person'),{key:key()});
      assert.deepEqual([again.body.data.question.lease,JSON.stringify([listed,again.body]).includes(leaseId)],[held,false],'who holds it is no secret, the key to it is');

      // A stored row that no longer fits the contract stops here instead of going out.
      const client=await pool.connect();
      try{await client.query('BEGIN');await client.query("SELECT set_config('ccl.knowledge_writer_grant',$1,true)",[JSON.stringify(seed.writerGrant)]);
        await client.query(`INSERT INTO ccl_knowledge_question_changes(project_id,space_id,question_id,at,question) VALUES($1,$2,$3,now(),$4)`,
          [seed.projectId,seed.spaceId,made.question.id,{...made.question,extra:'synthetic-off-contract'}]);await client.query('COMMIT');}finally{client.release();}
      const broken=await send('worker','questions',list);
      assert.deepEqual([broken.status,broken.body.code,JSON.stringify(broken.body).includes('off-contract')],[500,'INTERNAL_ERROR',false]);

      const readOnly=await start(principals,false);
      for(const [name,body] of [['putQuestion',draft('不能写')],['takeQuestion',want()],['questions',list]] as const)
        assert.equal((await send('worker',name,body,{key:key(),at:readOnly})).status,404,'a read-only service has none of the three');
    }finally{for(const server of servers)await new Promise(resolve=>server.close(resolve));}
  });
});

dbTest('taking serves a mistake first but not twice running, then people and the library in turn, impacts in turn, and of one kind the one that waited longest',{timeout:90_000},async()=>{
  await withLibrary(async({clock,context,questions:{internal}})=>{
    const put=async(text:string,extra:Partial<QuestionSeed>={})=>{clock.at+=1000;return internal.put(context,seedOf(text,extra));};
    await put('自己 普通');await put('自己 贵',{impact:3,costEstimate:50});await put('自己 要紧',{impact:3});await put('自己 普通 后来');await put('自己 小',{impact:1});
    await put('人 普通',{from:'chat'});await put('人 要紧',{from:'person',impact:3});await put('人 小',{from:'person',impact:1});
    await put('修 说不准',{from:'disputed',uncertainty:3,impact:1});await put('修 过期',{from:'expired',uncertainty:1,impact:2});await put('修 到期',{from:'forecast_due',uncertainty:2,impact:2});
    // Put at one and the same moment, as a stopped clock does.
    const tied=['甲','乙','丙','丁','戊'].map(name=>`修 同时${name}`);for(const text of tied)await internal.put(context,seedOf(text,{from:'expired',impact:1,uncertainty:1}));
    const order:string[]=[];
    for(;;){const {assignment}=await internal.take(context,want());if(!assignment)break;order.push(assignment.question.text);}
    assert.deepEqual(order,['修 过期','人 要紧','修 到期','自己 贵','修 说不准','人 普通','修 同时甲','自己 普通','修 同时乙','人 小','修 同时丙','自己 要紧','修 同时丁','自己 小','修 同时戊','自己 普通 后来']);
  });
});

dbTest('a question that keeps bringing nothing new makes room for others',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions:{internal}})=>{
    const {question}=await internal.put(context,seedOf('合成：老查不到的',{impact:3}));
    const take=async()=>(await internal.take(context,want())).assignment!;
    const round=async(foundNew:boolean)=>{const {question:taken,lease}=await take();assert.equal(taken.id,question.id);
      await internal.handBack(context,question.id,lease.id);return internal.lookAgain(context,question.id,lease.id,foundNew);};
    assert.deepEqual(await round(false),question,'once is not enough');
    assert.equal((await round(true)).impact,3);assert.equal((await round(false)).impact,3,'something new starts the count over');
    // Neither a lease that ran out nor one given up is a round.
    const lost=await take();clock.at=Date.parse(lost.lease.expiresAt);const given=await take();
    await assert.rejects(internal.lookAgain(context,question.id,given.lease.id,false),code('QUESTION_MOVE_FORBIDDEN'));
    assert.equal((await internal.giveUp(context,question.id,given.lease.id)).impact,3);
    assert.deepEqual(await round(false),{...question,impact:2},'the second in a row');
    assert.equal((await historyOf(pool,question.id)).at(-1)!.question.impact,2);
    assert.equal((await round(false)).impact,2,'counted anew, and still the older of the two');
    assert.equal((await round(false)).impact,1);
    await round(false);
    const dry=async()=>(await pool.query('SELECT dry_rounds FROM ccl_knowledge_questions WHERE id=$1',[question.id])).rows[0].dry_rounds;
    assert.equal(await dry(),1);
    const last=await take();assert.equal(last.question.id,question.id);
    await internal.handBack(context,question.id,last.lease.id);await internal.answered(context,question.id,last.lease.id);
    assert.equal((await internal.put(context,seedOf('合成：老查不到的',{from:'person'}))).question.state,'waiting');
    assert.equal(await dry(),0,'an answer starts the count over');
  });
});

dbTest('twenty takers and ten questions: ten different questions and ten empty hands',{timeout:90_000},async()=>{
  await withLibrary(async({context,questions})=>{
    const ids=await Promise.all(Array.from({length:10},async(_,index)=>(await questions.internal.put(context,seedOf(`合成并发题 ${index}`,{from:(['unknown','person','disputed'] as const)[index%3],impact:([1,2,3] as const)[index%3]}))).question.id));
    // Of many identities, and of one with many names: whichever kind their turns bring them to, no two get the same one.
    const taken=await Promise.all(Array.from({length:20},(_,index)=>questions.takeQuestion({...context,principal:{...context.principal,id:`synthetic-taker-${index%2?index:0}`}},want({taker:`taker-${index}`}),randomUUID())));
    assert.deepEqual(taken.flatMap(item=>item.assignment?[item.assignment.question.id]:[]).sort(),ids.sort());
    assert.equal(taken.filter(item=>item.assignment===null).length,10);
    assert.equal(new Set(taken.flatMap(item=>item.assignment?[item.assignment.lease.id]:[])).size,10);
    const again=await Promise.all(Array.from({length:8},()=>questions.internal.put(context,seedOf('合成：同时问的同一道'))));
    assert.equal(new Set(again.map(item=>item.question.id)).size,1);assert.equal(again.filter(item=>!item.merged).length,1);
  });
});

dbTest('a lease holds until it runs out, moves only with its own id, and an ended one is refused',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions})=>{
    const {internal}=questions,list=async(asOf?:string)=>(await questions.questions(context,{purpose:context.purpose,limit:50,...asOf?{asOf}:{}})).questions[0];
    const {question}=await internal.put(context,seedOf('合成：租约')),stamp=(ms:number)=>new Date(ms).toISOString();
    const take=async(key=randomUUID())=>(await questions.takeQuestion(context,want(),key)).assignment;
    const lostKey=randomUUID(),first=(await take(lostKey))!;
    assert.equal(first.lease.expiresAt,stamp(T0+MINUTE));
    clock.at=T0+MINUTE-1;assert.equal(await take(),null,'still held');
    const renewed=await internal.renew(context,question.id,first.lease.id,120);
    assert.deepEqual(renewed.lease,{takenBy:first.lease.takenBy,expiresAt:stamp(T0+3*MINUTE-1)});
    clock.at=T0+3*MINUTE-2;assert.equal((await list()).state,'taken');
    clock.at=T0+3*MINUTE-1;assert.deepEqual(await list(),question,'a read puts an ended lease back');
    assert.deepEqual((await historyOf(pool,question.id)).map(row=>[row.question.state,row.at.toISOString()]),
      [['waiting',stamp(T0)],['taken',stamp(T0)],['taken',stamp(T0+MINUTE-1)],['waiting',stamp(T0+3*MINUTE-1)]]);
    await assert.rejects(take(lostKey),code('QUESTION_LEASE_INVALID'),'a replayed key cannot revive an ended lease');

    clock.at+=1000;const second=(await take())!,ended=Date.parse(second.lease.expiresAt);assert.notEqual(second.lease.id,first.lease.id);
    for(const act of [internal.giveUp,internal.handBack,internal.answered,internal.park,(...args:Parameters<typeof internal.park>)=>internal.renew(...args,60)])
      await assert.rejects(act(context,question.id,first.lease.id),code('QUESTION_LEASE_INVALID'));
    clock.at+=10*MINUTE;await assert.rejects(internal.handBack(context,question.id,second.lease.id),code('QUESTION_LEASE_INVALID'),'ended, though nobody has read since');
    const third=(await take())!;assert.equal(third.question.id,question.id,'a take puts an ended lease back');
    assert.equal((await internal.giveUp(context,question.id,third.lease.id)).state,'waiting');

    const fourth=(await take())!,hold=fourth.lease.id;
    await assert.rejects(internal.answered(context,question.id,hold),code('QUESTION_MOVE_FORBIDDEN'));
    assert.deepEqual([(await internal.handBack(context,question.id,hold)).state,(await list()).lease],['digesting',null]);
    clock.at+=60*MINUTE;assert.equal((await list()).state,'digesting','handed back in time, so its lease no longer runs');
    await assert.rejects(internal.renew(context,question.id,hold,60),code('QUESTION_MOVE_FORBIDDEN'));
    await assert.rejects(internal.answered(context,question.id,randomUUID()),code('QUESTION_LEASE_INVALID'));
    assert.equal((await internal.answered(context,question.id,hold)).state,'answered');
    await assert.rejects(internal.park(context,question.id,hold),code('QUESTION_LEASE_INVALID'));

    assert.deepEqual([(await internal.put(context,seedOf('合成： 租约？'))).question.state,await take()],['answered',null],'the library asking again does not reopen it');
    const reopened=await questions.putQuestion({...context,principal:{...context.principal,actor:{kind:'human',model:null}}},{...seedOf('合成： 租约？'),from:'person',wrongClaim:null},randomUUID());
    assert.deepEqual(reopened,{merged:true,question:{...question,from:'person',lane:'person'}});
    const fifth=(await take())!;assert.equal((await internal.park(context,question.id,fifth.lease.id)).state,'parked');
    assert.equal(await take(),null);
    // The question as it stood at any earlier moment, whenever the ended lease was noticed.
    assert.equal((await list(stamp(T0+2*MINUTE))).state,'taken');assert.equal((await list(stamp(T0+3*MINUTE-1))).state,'waiting');
    assert.deepEqual([(await list(stamp(ended-1))).state,(await list(stamp(ended+MINUTE))).state],['taken','waiting']);
    assert.equal(await list(stamp(T0-1)),undefined);
  });
});

dbTest('nothing found is a round without anything new, and the words of it are there for whoever takes it next',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions})=>{
    const {internal}=questions,as=(id:string,...actions:string[]):CapabilityContext=>({...context,principal:{...context.principal,id},authorization:{...context.authorization,actions:['questions:take',...actions]}});
    const take=async(who:CapabilityContext,taker='甲')=>(await questions.takeQuestion(who,want({taker}),randomUUID())).assignment,finder=as('synthetic-finder'),other=as('synthetic-other');
    const say=(who:CapabilityContext,questionId:string,leaseId:string|null,over:object={},key:string=randomUUID())=>questions.nothingFound(who,{questionId,leaseId,why:'not_found',searched:['合成的词','另一个词'],note:'合成：三家都没有',...over},key);
    const row=async(id:string)=>(await pool.query('SELECT dry_rounds,impact_was,passed_by,lease_id FROM ccl_knowledge_questions WHERE id=$1',[id])).rows[0];
    const {question}=await internal.put(context,seedOf('合成：老找不到的',{impact:3}));clock.at+=1000;
    const first=(await take(finder))!,key=randomUUID();assert.deepEqual([first.question.id,first.tried],[question.id,[]]);
    const back=await say(finder,question.id,first.lease.id,{},key);assert.deepEqual(back,question,'free again, and one round is not enough to lower it');
    assert.deepEqual(await row(question.id),{dry_rounds:1,impact_was:null,passed_by:{[JSON.stringify(['synthetic-finder','甲'])]:'not_found'},lease_id:null});
    const length=(await historyOf(pool,question.id)).length;
    assert.deepEqual(await say(finder,question.id,first.lease.id,{},key),back,'the same key answers the same');assert.equal((await historyOf(pool,question.id)).length,length);
    await assert.rejects(say(finder,question.id,first.lease.id,{note:'合成：别的话'},key),code('IDEMPOTENCY_CONFLICT'));
    await assert.rejects(say(finder,question.id,first.lease.id),code('QUESTION_LEASE_INVALID'),'handed back already');
    clock.at+=1000;const again=(await take(finder))!;assert.deepEqual([again.question.id,again.tried],[question.id,[{searched:['合成的词','另一个词'],note:'合成：三家都没有',at:new Date(T0+1000).toISOString()}]]);
    assert.equal((await say(finder,question.id,again.lease.id,{searched:['第三个词'],note:'合成：还是没有'})).impact,2,'the second in a row');assert.deepEqual([(await row(question.id)).dry_rounds,(await row(question.id)).impact_was],[0,3]);
    const elsewhere=(await take(other))!;assert.deepEqual([elsewhere.question.id,elsewhere.tried.map(item=>item.searched)],[question.id,[['第三个词'],['合成的词','另一个词']]],'latest first, and not lost on somebody else');
    // The lease has run out: the words are kept, and that is all.
    clock.at+=2*MINUTE;await assert.rejects(say(other,question.id,elsewhere.lease.id),code('QUESTION_LEASE_INVALID'));
    await questions.questions(context,{purpose:context.purpose,limit:1});const before=await row(question.id);assert.deepEqual(await say(other,question.id,null,{searched:['迟来的词']}),{...question,impact:2});assert.deepEqual(await row(question.id),before);
    assert.deepEqual((await take(finder,'乙'))!.tried.map(item=>item.searched[0]),['迟来的词','第三个词','合成的词']);
    // Whoever may not read the ledger and never had the question hears that there is none, lease or not.
    for(const [id,lease] of [[question.id,null],[question.id,randomUUID()],[randomUUID(),null]] as const)await assert.rejects(say(as('synthetic-stranger'),id,lease),(error:unknown)=>code('QUESTION_UNKNOWN')(error)&&(error as {status?:number}).status===404);
    await assert.rejects(say(as('synthetic-reader','questions:read'),question.id,randomUUID()),code('QUESTION_LEASE_INVALID'));
    assert.equal((await say(as('synthetic-reader','questions:read'),question.id,null)).id,question.id);
    await assert.rejects(say({...finder,scope:{...finder.scope,spaceId:'synthetic-elsewhere'}},question.id,null),code('CAPABILITY_FORBIDDEN'));
    // A person asks again: it is worth what it was, and everybody is asked again.
    clock.at+=2*MINUTE;const asked=(await internal.put(context,seedOf('合成：老找不到的',{from:'person'}))).question;assert.deepEqual([asked.impact,await row(question.id)],[3,{dry_rounds:0,impact_was:null,passed_by:{},lease_id:null}]);
    assert.equal((await take(finder))!.question.id,question.id);
    for(let index=0;index<20;index++)await say(finder,question.id,null,{searched:[`第 ${index} 回`]});
    clock.at+=2*MINUTE;assert.deepEqual((await take(finder))!.tried.map(item=>item.searched[0]),Array.from({length:20},(_,index)=>`第 ${19-index} 回`),'no more than the contract has room for');
  });
});
dbTest('whoever cannot do a question does not get it again, and when three identities cannot it is put aside',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions})=>{
    const {internal}=questions,as=(id:string):CapabilityContext=>({...context,principal:{...context.principal,id},authorization:{...context.authorization,actions:['questions:take']}});
    const take=async(id:string,taker:string)=>(await questions.takeQuestion(as(id),want({taker}),randomUUID())).assignment;
    const {question}=await internal.put(context,seedOf('合成：要去现场看的',{impact:3}));
    const refuse=async(id:string,taker:string)=>{const {lease,tried}=(await take(id,taker))!;assert.deepEqual(tried,[],'what they say about themselves is no search');
      return questions.nothingFound(as(id),{questionId:question.id,leaseId:lease.id,why:'cannot_do',searched:[],note:'合成：我出不了门'},randomUUID());};
    assert.deepEqual(await refuse('synthetic-a','甲'),question,'as it was');assert.equal(await take('synthetic-a','甲'),null);
    assert.equal((await questions.takeQuestion(as('synthetic-b'),{...want({taker:'甲'}),can:['write_report']},randomUUID())).assignment,null,'there is no report to write yet');
    // One identity cannot put aside what somebody asked, whatever names it gives. None of those names gets it again, and another one does.
    for(const taker of ['乙','丙'])assert.deepEqual(await refuse('synthetic-a',taker),question,'another helper of the same identity');for(const taker of ['甲','乙','丙'])assert.equal(await take('synthetic-a',taker),null);
    assert.deepEqual(await refuse('synthetic-b','甲'),question);
    clock.at+=1000;const {question:other}=await internal.put(context,seedOf('合成：谁都能做的',{impact:1}));assert.equal((await take('synthetic-a','甲'))!.question.id,other.id);
    assert.equal((await refuse('synthetic-c','甲')).state,'parked');assert.equal(await take('synthetic-d','丁'),null);
    const all=Object.fromEntries([['synthetic-a','甲'],['synthetic-a','乙'],['synthetic-a','丙'],['synthetic-b','甲'],['synthetic-c','甲']].map(who=>[JSON.stringify(who),'cannot_do'])),stands=async()=>(await pool.query('SELECT dry_rounds,passed_by FROM ccl_knowledge_questions WHERE id=$1',[question.id])).rows[0];
    assert.deepEqual(await stands(),{dry_rounds:0,passed_by:all});
    for(const why of ['synthetic','合成：另一个理由'])assert.equal((await internal.put(context,seedOf('合成：要去现场看的',{why}))).question.state,'parked');assert.deepEqual(await stands(),{dry_rounds:0,passed_by:all},'the library wondering again forgets nobody');
    assert.equal((await internal.put(context,seedOf('合成：要去现场看的',{from:'person'}))).question.state,'waiting');assert.deepEqual(await stands(),{dry_rounds:0,passed_by:{}});assert.equal((await take('synthetic-a','甲'))!.question.id,question.id,'a person wants to know, so everybody is asked again');
    assert.deepEqual((await pool.query('SELECT nothing_found->>\'why\' AS why,nothing_found->>\'taker\' AS taker,nothing_found->>\'principalId\' AS who FROM ccl_knowledge_question_changes WHERE nothing_found IS NOT NULL ORDER BY seq')).rows,
      [['synthetic-a','甲'],['synthetic-a','乙'],['synthetic-a','丙'],['synthetic-b','甲'],['synthetic-c','甲']].map(([who,taker])=>({why:'cannot_do',taker,who})),'who said so is kept');
  });
});
dbTest('words that come twice are kept once',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions})=>{
    const {internal}=questions,as=(id:string,...actions:string[]):CapabilityContext=>({...context,principal:{...context.principal,id},authorization:{...context.authorization,actions:['questions:take',...actions]}}),finder=as('synthetic-finder'),helper=as('synthetic-helper');
    const {id}=(await internal.put(context,seedOf('合成：找了又找的',{impact:3}))).question,take=async(who:CapabilityContext)=>(await questions.takeQuestion(who,want(),randomUUID())).assignment!,length=async()=>(await historyOf(pool,id)).length;
    const say=(who:CapabilityContext,leaseId:string|null,word:string)=>questions.nothingFound(who,{questionId:id,leaseId,why:'not_found',searched:[word,'合成的词'],note:'合成：没有'},randomUUID());
    await say(finder,(await take(finder)).lease.id,'头一回');clock.at+=1000;
    // The answer to these words got lost, the lease was over by then, and they come once more without it.
    const before=await length();await say(finder,null,'头一回');assert.equal(await length(),before);for(let time=0;time<2;time++)await say(finder,null,'迟来的');assert.equal(await length(),before+1);await say(as('synthetic-helper','questions:read'),null,'迟来的');assert.equal(await length(),before+2,'somebody else has looked as well');
    // Under a lease of its own it is one more round, and still one line to read.
    clock.at+=1000;await say(helper,(await take(helper)).lease.id,'迟来的');assert.equal(await length(),before+4);
    assert.deepEqual((await take(finder)).tried.map(({searched,at})=>[searched[0],Date.parse(at)-T0]),[['迟来的',2000],['迟来的',1000],['头一回',0]]);
  });
});
/** Works through the ledger as one helper after the other would, a lease of a minute each. What comes of a question is said by its name; `null` is a worker that dies. */
async function worked({clock,context,questions}:Pick<Parameters<Parameters<typeof withLibrary>[0]>[0],'clock'|'context'|'questions'>,times:number,outcome:(text:string)=>boolean|null,before:(turn:number)=>Promise<unknown>=async()=>undefined,who=(_turn:number)=>context){
  const {internal}=questions,out:string[]=[];
  for(let turn=0;turn<times;turn++){await before(turn);const taker=who(turn),{assignment}=await internal.take(taker,want());if(!assignment){out.push('');clock.at+=MINUTE;continue;}
    const {question,lease}=assignment,foundNew=outcome(question.text);out.push(question.text);if(foundNew!==null){await internal.handBack(taker,question.id,lease.id);await internal.lookAgain(taker,question.id,lease.id,foundNew);}clock.at+=MINUTE;}
  return {out,count:(...names:string[])=>names.map(name=>out.filter(text=>text.startsWith(name)).length)};
}
const ASKED:[string,Partial<QuestionSeed>][]=[['甲',{from:'person',impact:3}],['乙',{from:'person',impact:3}],['丙',{from:'person',impact:1}]];
dbTest('one that kills every worker, or always brings something new, keeps none of the others waiting for ever',{timeout:90_000},async()=>{
  await withLibrary(async library=>{const {context,questions:{internal}}=library;
    for(const [text,extra] of ASKED)await internal.put(context,seedOf(text,extra));
    const dies=await worked(library,12,text=>text==='甲'?null:true);assert.deepEqual(dies.count('甲','乙','丙'),[5,5,2],dies.out.join(''));
    // A mistake that kills every worker goes out every other time, and the others in between.
    await internal.put(context,seedOf('错',{from:'disputed',impact:3}));const mistake=await worked(library,12,text=>text==='错'?null:true);
    assert.deepEqual([mistake.out.filter((_,turn)=>turn%2===0),mistake.count('甲','乙','丙')],[Array(6).fill('错'),[3,2,1]],mistake.out.join(''));
  });
  await withLibrary(async library=>{const {context,questions:{internal,questions:list}}=library;
    for(const [text,extra] of [...ASKED,['丁',{impact:2}]] as typeof ASKED)await internal.put(context,seedOf(text,extra));
    const rich=await worked(library,24,text=>'甲乙'.includes(text));assert.deepEqual(rich.count('甲','乙','丙','丁'),[9,9,2,4],rich.out.join(''));
    assert.deepEqual((await list(context,{purpose:context.purpose,limit:10})).questions.map(item=>[item.text,item.state]),[['甲','waiting'],['乙','waiting'],['丙','parked'],['丁','parked']]);
  });
});
dbTest('what people asked keeps its half beside a heap of small ones, and one that matters goes out soon',{timeout:90_000},async()=>{
  await withLibrary(async library=>{const {clock,context,questions:{internal}}=library;
    for(const [text,extra] of ASKED)await internal.put(context,seedOf(text,extra));
    const heap=await worked(library,12,text=>!text.startsWith('小'),async turn=>{for(const name of ['a','b','c'])await internal.put(context,seedOf(`小 ${turn}${name}`));});assert.deepEqual(heap.count('甲','乙','丙','小'),[3,2,1,6],heap.out.join(' '));
    await internal.put(context,seedOf('急',{impact:3}));const soon=await worked(library,6,text=>text!=='急'&&!text.startsWith('小'));assert.ok(soon.out.indexOf('急')>=0&&soon.out.indexOf('急')<4,soon.out.join(' '));
    // Asked by a person once more, with the same words for the same reason, it has waited from the first day on, and goes before the others of its kind.
    const next=async()=>{const {assignment}=await internal.take(context,want());clock.at+=MINUTE;return assignment!.question;},person=async()=>{for(;;){const question=await next();if(question.lane==='person'&&question.impact===3)return question.text;}};
    const latest=await person(),other=latest==='甲'?'乙':'甲';assert.equal(await person(),other);assert.equal(await person(),latest);
    for(let time=0;time<2;time++)await internal.put(context,seedOf(latest,{from:'person'}));assert.deepEqual([await person(),await person(),await person()],[latest,other,latest],'once for being asked again, and then in turn');
  });
});
dbTest('two that come in turn have turns of their own, or what only one of them can do would never go out',{timeout:90_000},async()=>{
  await withLibrary(async library=>{const {context,questions}=library,{internal}=questions,as=(id:string):CapabilityContext=>({...context,principal:{...context.principal,id}}),one=as('synthetic-one'),two=as('synthetic-two');
    const {question}=await internal.put(context,seedOf('难',{from:'person',impact:3})),{lease}=(await internal.take(one,want())).assignment!;await questions.nothingFound(one,{questionId:question.id,leaseId:lease.id,why:'cannot_do',searched:[],note:'合成：我出不了门'},randomUUID());
    for(const [text,impact] of [['中',2],['小',1]] as const)await internal.put(context,seedOf(text,{from:'person',impact}));
    const {out}=await worked(library,12,()=>true,undefined,turn=>turn%2?two:one);
    assert.deepEqual([out.filter((_,turn)=>turn%2===0).includes('难'),out.filter((text,turn)=>turn%2===1&&text==='难').length],[false,3],out.join(''));
  });
});
dbTest('the names of one identity that always come in the same order leave nothing undone that only one of them can do',{timeout:90_000},async()=>{
  await withLibrary(async({clock,context,questions})=>{const {internal}=questions,hand=(turn:number)=>turn%2?'乙手':'甲手',out:string[]=[];
    for(const [text,extra] of [['难',{from:'person',impact:3}],['易',{from:'person',impact:3}],['自',{impact:2}]] as [string,Partial<QuestionSeed>][])await internal.put(context,seedOf(text,extra));
    // 甲手 says that it cannot do 难. From then on it always comes first, and by the turns of both together it would always get what people asked.
    for(let turn=0;turn<48;turn++){const {question,lease}=(await internal.take(context,want({taker:hand(turn)}))).assignment!;clock.at+=MINUTE/2;out.push(`${hand(turn)[0]}${question.text}`);
      if(turn%2===0&&question.text==='难')await questions.nothingFound(context,{questionId:question.id,leaseId:lease.id,why:'cannot_do',searched:[],note:'合成：我出不了门'},randomUUID());
      else{await internal.handBack(context,question.id,lease.id);await internal.lookAgain(context,question.id,lease.id,true);}}
    assert.ok(out.filter(item=>item==='甲难').length<=1,out.join(' '));assert.ok(out.slice(24).filter(item=>item==='乙难').length>=2,out.join(' '));
  });
});
dbTest('a name that stays leaves the new ones that come between their turns, once it has its own',{timeout:90_000},async()=>{
  await withLibrary(async({clock,context,questions})=>{const {internal}=questions,hand=(turn:number)=>turn%2?`新手${turn}`:'老手',out:string[]=[];
    for(const [text,impact] of [['难',3],['中',2],['小',1]] as const)await internal.put(context,seedOf(text,{from:'person',impact}));
    // 老手 says that it cannot do 难. By the turns of all of them together, only 老手 would ever come when it is the turn of 难.
    for(let turn=0;turn<48;turn++){const {question,lease}=(await internal.take(context,want({taker:hand(turn)}))).assignment!;clock.at+=MINUTE/2;out.push(`${hand(turn)[0]}${question.text}`);
      if(turn%2===0&&question.text==='难')await questions.nothingFound(context,{questionId:question.id,leaseId:lease.id,why:'cannot_do',searched:[],note:'合成：我出不了门'},randomUUID());
      else{await internal.handBack(context,question.id,lease.id);await internal.lookAgain(context,question.id,lease.id,true);}}
    assert.ok(out.filter(item=>item==='老难').length<=1,out.join(' '));assert.ok(out.slice(24).filter(item=>item==='新难').length>=4,out.join(' '));
  });
});
dbTest('a question that a person asks again each time it comes back does not keep the others of its kind waiting',{timeout:90_000},async()=>{
  await withLibrary(async library=>{const {context,questions:{internal}}=library,ask=(text:string)=>internal.put(context,seedOf(text,{from:'person',impact:3}));let last='';
    for(const text of ['甲','乙','丙'])await ask(text);
    const {out,count}=await worked(library,12,text=>{last=text;return true;},async()=>{if(last==='甲')await ask('甲');});assert.deepEqual([out.join(''),count('甲','乙','丙')],['甲甲乙甲丙甲乙甲丙甲乙甲',[7,3,2]]);
  });
});
dbTest('a question that goes out again and again and is never heard of is there for a person to see, until there is a word about it',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions})=>{
    const {internal}=questions,{question}=await internal.put(context,seedOf('合成：谁领谁死',{from:'person',impact:3})),{question:fine}=await internal.put(context,seedOf('合成：好好的'));
    const told=async(over:object={})=>(await questions.questions(context,{purpose:context.purpose,limit:50,...over})).noWord,take=async()=>{for(;;){const {assignment}=await internal.take(context,want());if(assignment!.question.id===question.id)return assignment!.lease.id;await internal.giveUp(context,fine.id,assignment!.lease.id);}};
    const die=async()=>{await take();clock.at+=MINUTE;const ended=clock.at;clock.at+=MINUTE;return new Date(ended).toISOString();};
    await die();await die();assert.deepEqual(await told(),[]);const third=await die(),line={questionId:question.id,times:3,at:third};assert.deepEqual(await told(),[line],'dated when the lease ran out, not when somebody looked');
    assert.deepEqual([await told({asOf:third}),await told({asOf:new Date(Date.parse(third)-1).toISOString()})],[[line],[]],'as it stood');assert.equal((await questions.questions(context,{purpose:context.purpose,limit:1})).questions[0]!.state,'waiting','it is not put aside');
    const first=await questions.questions(context,{purpose:context.purpose,limit:1}),rest=await questions.questions(context,{purpose:context.purpose,limit:1,cursor:first.nextCursor!});assert.deepEqual([first.noWord,rest.noWord],[[line],[]],'only about the questions of that part');
    // Out once more, renewed or asked for again it has still not been heard of.
    const held=await take();await internal.renew(context,question.id,held,60);await internal.put(context,seedOf('合成：谁领谁死',{from:'person',why:'合成：再问一遍'}));assert.deepEqual(await told(),[line]);clock.at+=MINUTE;const fourth=new Date(clock.at).toISOString();assert.deepEqual(await told(),[{...line,times:4,at:fourth}]);
    // Any word about it, and the count starts over: given up, digested, nothing found, not something to be done, or too late.
    const say=(leaseId:string|null,why:'not_found'|'cannot_do',word:string)=>questions.nothingFound(context,{questionId:question.id,leaseId,why,searched:why==='not_found'?[word]:[],note:'合成'},randomUUID());
    const words:[string,(lease:string)=>Promise<unknown>][]=[['given up',lease=>internal.giveUp(context,question.id,lease)],['digested',async lease=>{await internal.handBack(context,question.id,lease);assert.deepEqual(await told(),[]);await internal.lookAgain(context,question.id,lease,true);}],['nothing found',lease=>say(lease,'not_found','合成的词')],
      ['too late',async()=>{clock.at+=MINUTE;assert.equal((await told())[0]!.times,4);await say(null,'not_found','迟来的词');}]];
    for(const [name,word] of words){while(!(await told()).length)await die();const lease=await take();await word(lease);assert.deepEqual(await told(),[],name);await die();await die();assert.deepEqual(await told(),[],`${name}: counted anew`);}
    await die();assert.equal((await told()).length,1);await say(await take(),'cannot_do','');assert.deepEqual(await told(),[]);
    assert.deepEqual((await pool.query('SELECT no_word FROM ccl_knowledge_questions ORDER BY seq')).rows,[{no_word:null},{no_word:null}]);
  });
});
dbTest('a question that waits although those who had it cannot do it is there for a person to see',{timeout:90_000},async()=>{
  await withLibrary(async({clock,context,questions})=>{
    const {internal}=questions,as=(id:string):CapabilityContext=>({...context,principal:{...context.principal,id},authorization:{...context.authorization,actions:['questions:take']}}),T=clock.at;
    const {question}=await internal.put(context,seedOf('合成：要去现场看的',{from:'person',impact:3}));await internal.put(context,seedOf('合成：谁都能做的',{from:'person',impact:1}));
    const list=async(over:{asOf?:string;limit?:number;cursor?:string}={})=>questions.questions(context,{purpose:context.purpose,limit:50,...over}),told=async(over={})=>(await list(over)).turnedDown,when=(minutes:number)=>new Date(T+minutes*MINUTE).toISOString();
    const refuse=async(id:string,taker:string,note:string)=>{clock.at+=MINUTE;const {assignment}=await questions.takeQuestion(as(id),want({taker}),randomUUID());assert.equal(assignment!.question.id,question.id);
      return questions.nothingFound(as(id),{questionId:question.id,leaseId:assignment!.lease.id,why:'cannot_do',searched:[],note},randomUUID());};
    assert.deepEqual(await told(),[]);await refuse('synthetic-a','甲','合成：我出不了门');await refuse('synthetic-a','乙','合成：我也出不了门');
    const line={questionId:question.id,takers:1,note:'合成：我也出不了门',at:when(2)};assert.deepEqual(await told(),[line]);
    assert.deepEqual([await told({asOf:when(1)}),await told({asOf:when(0)})],[[{...line,note:'合成：我出不了门',at:when(1)}],[]],'as it stood, and one identity is one under two names');
    const first=await list({limit:1});assert.deepEqual([first.turnedDown,(await list({limit:1,cursor:first.nextCursor!})).turnedDown],[[line],[]],'only about the questions of that part');
    // Not while somebody has it. When three have said so it is put aside, and is still there with what the last one said; and it is gone when a person asks anew.
    clock.at+=MINUTE;const {assignment}=await questions.takeQuestion(as('synthetic-b'),want({taker:'甲'}),randomUUID());assert.deepEqual(await told(),[]);
    await questions.nothingFound(as('synthetic-b'),{questionId:question.id,leaseId:assignment!.lease.id,why:'cannot_do',searched:[],note:'合成：我不会'},randomUUID());assert.deepEqual((await told()).map(item=>[item.takers,item.note]),[[2,'合成：我不会']]);
    assert.equal((await refuse('synthetic-c','甲','合成：我不行')).state,'parked');const aside={questionId:question.id,takers:3,note:'合成：我不行',at:new Date(clock.at).toISOString()};assert.deepEqual(await told(),[aside]);
    await internal.put(context,seedOf('合成：要去现场看的',{why:'合成：库自己又想到'}));assert.deepEqual(await told(),[aside],'the library wondering again takes it off no list');
    await internal.put(context,seedOf('合成：要去现场看的',{from:'person'}));assert.deepEqual([(await list()).questions[0]!.state,await told()],['waiting',[]]);
    await refuse('synthetic-a','甲','合成：还是出不了门');assert.deepEqual((await told()).map(item=>[item.takers,item.note]),[[1,'合成：还是出不了门']]);
  });
});
dbTest('what a question was worth comes back when a person asks again, also after it was put aside or answered',{timeout:90_000},async()=>{
  await withLibrary(async({context,questions:{internal}})=>{
    const hold=async()=>{const {question,lease}=(await internal.take(context,want())).assignment!;await internal.handBack(context,question.id,lease.id);return [context,question.id,lease.id] as const;};
    for(const end of ['answered','park'] as const){
      const text=`合成：先降了再${end}`,{question}=await internal.put(context,seedOf(text,{impact:3}));assert.equal(question.impact,3);
      await internal.lookAgain(...await hold(),false);assert.equal((await internal.lookAgain(...await hold(),false)).impact,2);
      assert.equal((await internal[end](...await hold())).impact,2);
      assert.deepEqual((await internal.put(context,seedOf(text,{from:'person'}))).question,{...question,from:'person',lane:'person'},end);
      const last=await hold();await internal.answered(...last);
    }
  });
});
dbTest('something new brings a question back to those who found nothing, not to those who cannot do it',{timeout:90_000},async()=>{
  await withLibrary(async({pool,context,questions})=>{
    const {internal}=questions,{question}=await internal.put(context,seedOf('合成：后来有了眉目',{impact:3})),passed=async()=>(await pool.query('SELECT passed_by FROM ccl_knowledge_questions WHERE id=$1',[question.id])).rows[0].passed_by;
    for(const [taker,why] of [['甲','cannot_do'],['乙','not_found']] as const){const {lease}=(await internal.take(context,want({taker}))).assignment!;await questions.nothingFound(context,{questionId:question.id,leaseId:lease.id,why,searched:['合成的词'],note:'合成'},randomUUID());}
    const {lease}=(await internal.take(context,want({taker:'丙'}))).assignment!,key=(taker:string)=>JSON.stringify([context.principal.id,taker]);await internal.handBack(context,question.id,lease.id);
    assert.deepEqual(await passed(),{[key('甲')]:'cannot_do',[key('乙')]:'not_found'});
    await internal.lookAgain(context,question.id,lease.id,true);assert.deepEqual(await passed(),{[key('甲')]:'cannot_do'});
  });
});
dbTest('a question that is being digested when its worker dies comes back by itself',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions})=>{
    const {internal}=questions,{question}=await internal.put(context,seedOf('合成：消化到一半')),hold=(await internal.take(context,want())).assignment!.lease.id;
    const {modelCallsPerRound,secondsPerCall}=DEFAULT_RULES.limits,ends=T0+modelCallsPerRound*secondsPerCall*1000;
    await internal.handBack(context,question.id,hold);
    const list=async(asOf?:number)=>(await questions.questions(context,{purpose:context.purpose,limit:1,...asOf?{asOf:new Date(asOf).toISOString()}:{}})).questions[0].state;
    clock.at=ends-1;assert.equal(await list(),'digesting');
    clock.at=ends+10*MINUTE;assert.equal(await list(),'waiting');
    assert.deepEqual([await list(ends-1),await list(ends)],['digesting','waiting'],'dated when its time ran out, not when somebody looked');
    for(const act of [internal.answered,internal.park,internal.handBack])await assert.rejects(act(context,question.id,hold),code('QUESTION_LEASE_INVALID'),'the dead worker cannot come back to it');
    const next=(await internal.take(context,want())).assignment!;assert.equal(next.question.id,question.id);
    await internal.handBack(context,question.id,next.lease.id);assert.equal((await internal.answered(context,question.id,next.lease.id)).state,'answered');
    clock.at+=1000*MINUTE;assert.equal(await list(),'answered','an answer has no deadline');
    assert.equal((await pool.query('SELECT digest_until,lease_id FROM ccl_knowledge_questions')).rows.every(row=>row.digest_until===null&&row.lease_id===null),true);
  });
});

dbTest('the day of the library moves nobody’s lease, and digesting that never ends well is put aside',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions})=>{
    const {internal}=questions,DAY=24*60*MINUTE,{question}=await internal.put(context,seedOf('合成：换日子')),list=async(asOf?:number)=>(await questions.questions(context,{purpose:context.purpose,limit:1,...asOf?{asOf:new Date(asOf).toISOString()}:{}})).questions[0]!.state;
    const take=async()=>(await internal.take(context,want())).assignment!,first=await take();
    clock.at+=DAY;clock.ahead+=DAY;assert.equal(await list(),'taken','a day later in the library, and not a second for whoever holds it');
    assert.equal((await internal.renew(context,question.id,first.lease.id,60)).lease!.expiresAt,new Date(T0+MINUTE).toISOString(),'by the clock on the wall');
    clock.at+=2*MINUTE;assert.equal(await list(),'waiting');assert.deepEqual([await list(T0+DAY+MINUTE-1),await list(T0+DAY+MINUTE)],['taken','waiting'],'written down in the time of the library');
    const {modelCallsPerRound,secondsPerCall}=DEFAULT_RULES.limits,die=async()=>{const {lease}=await take();await internal.handBack(context,question.id,lease.id);clock.at+=modelCallsPerRound*secondsPerCall*1000;return list();};
    assert.deepEqual([await die(),await die()],['waiting','waiting']);
    const {lease}=await take();await internal.handBack(context,question.id,lease.id);await internal.lookAgain(context,question.id,lease.id,true);
    assert.deepEqual([await die(),await die(),await die()],['waiting','waiting','parked'],'three in a row, and one that came to an end starts the count over');
    assert.equal((await internal.put(context,seedOf('合成：换日子',{from:'person'}))).question.state,'waiting');assert.equal(await die(),'waiting','asked for again it gets as many tries');
    assert.deepEqual((await pool.query('SELECT lost_digests FROM ccl_knowledge_questions')).rows,[{lost_digests:1}]);
  });
});
dbTest('a question further down counts for less, and a model moves that by one step if it says why',{timeout:90_000},async()=>{
  await withLibrary(async({pool,context,questions:{internal}})=>{
    let parent:string|null=null;const impacts:number[]=[];
    for(let step=0;step<4;step++){const {question}=await internal.put(context,seedOf(`合成：第 ${step} 层`,{parent}));parent=question.id;impacts.push(question.impact);}
    assert.deepEqual(impacts,[2,2,1,1]);
    const said=async(text:string,extra:Partial<QuestionSeed>)=>(await internal.put(context,seedOf(text,{parent,...extra}))).question;
    const high=await said('合成：说很要紧',{impact:3});assert.equal(high.impact,2,'one step at most');assert.equal((await said('合成：没说为什么',{impact:3,impactWhy:undefined})).impact,1);
    assert.deepEqual((await pool.query('SELECT impact_why FROM ccl_knowledge_questions WHERE id=$1',[high.id])).rows,[{impact_why:'合成'}]);
  });
});
dbTest('merging needs the same words about the same thing, keeps every reason, and lets a mistake reopen an answer',{timeout:90_000},async()=>{
  await withLibrary(async({pool,clock,context,questions:{internal}})=>{
    const about=(name:string)=>({about:[{name,pageRef:null}]}),text='合成：哪天开工';
    const first=await internal.put(context,seedOf(text,{...about('甲厂'),why:'合成理由一'}));clock.at+=1;
    const other=await internal.put(context,seedOf(text,{...about('乙厂'),why:'合成理由一'}));
    assert.deepEqual([first.merged,other.merged,(await internal.put(context,seedOf(text,{...about('甲厂'),parent:other.question.id}))).merged],[false,false,false]);
    const reasons=async()=>(await pool.query<{asked_again:{from:string;why:string}|null}>('SELECT asked_again FROM ccl_knowledge_question_changes WHERE question_id=$1 ORDER BY seq',[first.question.id])).rows.flatMap(row=>row.asked_again?[`${row.asked_again.from} ${row.asked_again.why}`]:[]);
    for(const why of ['合成理由一','合成理由二','合成理由二'])assert.deepEqual(await internal.put(context,seedOf(text,{...about('甲厂'),why})),{question:first.question,merged:true});
    assert.deepEqual(await reasons(),['unknown 合成理由二'],'a new reason once, the first one is on the question');
    const {lease}=(await internal.take(context,want())).assignment!;await internal.handBack(context,first.question.id,lease.id);await internal.answered(context,first.question.id,lease.id);
    const wrong=await internal.put(context,seedOf(text,{...about('甲厂'),from:'disputed',why:'合成：两边说得不一样'}));
    assert.deepEqual(wrong,{question:{...first.question,from:'disputed',lane:'fix'},merged:true});
    assert.deepEqual(await reasons(),['unknown 合成理由二','disputed 合成：两边说得不一样']);
    assert.equal((await internal.take(context,want())).assignment!.question.id,first.question.id,'and it goes first');
  });
});

dbTest('a round hands out only so many questions of its own; people and repairs are not counted',{timeout:90_000},async()=>{
  await withLibrary(async({context,questions:{internal}})=>{
    for(let index=0;index<5;index++)await internal.put(context,seedOf(`合成自己的题 ${index}`));
    const lanes=async(count:number,round?:number)=>{const out:(string|null)[]=[];for(let index=0;index<count;index++)out.push((await internal.take(context,want(),round)).assignment?.question.lane??null);return out;};
    assert.deepEqual(await lanes(2),['self','self'],'taken from outside, in no round');
    for(const from of ['person','disputed'] as const)await internal.put(context,seedOf(`合成 ${from}`,{from}));
    assert.deepEqual(await lanes(5,7),['fix','person','self','self','self']);
    for(let index=5;index<7;index++)await internal.put(context,seedOf(`合成自己的题 ${index}`));
    assert.deepEqual(await lanes(1,7),[null],'three is the default for one round');
    await internal.put(context,seedOf('合成 后来的人',{from:'chat'}));
    assert.deepEqual(await lanes(2,7),['person',null]);
    assert.deepEqual(await lanes(1,8),['self']);
  });
});

dbTest('the whole ledger, page by page: fixed order, new questions while paging, and any earlier moment',{timeout:90_000},async()=>{
  await withLibrary(async({clock,context,questions})=>{
    const {internal}=questions,texts=(from:number,to:number)=>Array.from({length:to-from},(_,index)=>`合成账 ${from+index}`);
    for(const text of texts(0,5)){await internal.put(context,seedOf(text));clock.at+=1000;}
    const page=(extra:object={})=>questions.questions(context,{purpose:context.purpose,limit:2,...extra});
    const first=await page();
    // What was already read changes, and two more arrive.
    await internal.put(context,seedOf('合成账 0',{from:'person'}));for(const text of texts(5,7))await internal.put(context,seedOf(text));
    const seen=[...first.questions];let cursor=first.nextCursor;
    while(cursor){const next=await page({cursor});seen.push(...next.questions);cursor=next.nextCursor;}
    assert.deepEqual(seen.map(item=>item.text),texts(0,7));
    const asOf=new Date(T0+2500).toISOString(),past=await page({asOf});
    assert.deepEqual(past.questions.map(item=>[item.text,item.lane]),[['合成账 0','self'],['合成账 1','self']],'as it was, before a person asked');
    const rest=await page({asOf,cursor:past.nextCursor!});
    assert.deepEqual([rest.questions.map(item=>item.text),rest.nextCursor],[['合成账 2'],null]);
    await assert.rejects(page({cursor:past.nextCursor!}),code('INVALID_CURSOR'),'a cursor belongs to its own moment');
    await assert.rejects(page({cursor:'not-a-cursor'}),code('INVALID_CURSOR'));
  });
});

dbTest('a question on a page comes with that page as it is now, only for those who may read it',{timeout:90_000},async()=>{
  await withLibrary(async({pool,seed,context,questions:{internal}})=>{
    const old=(await pool.query<{version_id:string}>('SELECT version_id FROM ccl_knowledge_revisions WHERE object_id=$1 AND version_id<>$2',[seed.root.objectId,seed.root.versionId])).rows[0].version_id;
    const pageRef={...context.scope,domain:'knowledge' as const,objectId:seed.root.objectId,versionId:old,contentDigest:null};
    const ask=async(who:CapabilityContext)=>{await internal.put(context,seedOf(`合成：页上的题 ${randomUUID()}`,{pageRef}));return (await internal.take(who,want())).assignment!;};
    const {known,question}=await ask(context);
    assert.equal(question.pageRef?.versionId,old);assert.equal(known.length,1);
    assert.deepEqual([known[0].pageRef?.versionId,known[0].claim],[seed.root.versionId,null]);
    assert.ok(known[0].text.startsWith('商品的可展示性\n\n')&&known[0].text.includes('本次修订'));
    assert.deepEqual((await ask({...context,principal:{...context.principal,id:'synthetic-stranger'}})).known,[],'its sources are not readable by this one');
    await createPgSourceRegistry(pool,{writerGrant:seed.writerGrant}).revoke(context,seed.source.ref,1,randomUUID());
    assert.deepEqual((await ask(context)).known,[],'withdrawn');
  });
});

dbTest('the ledger leaves the epoch and every page alone, keeps its history, and obeys the writer guard',{timeout:90_000},async()=>{
  await withLibrary(async({pool,seed,clock,context,questions})=>{
    const {internal}=questions,store=createKnowledgeStore(pool,{writerGrant:seed.writerGrant});
    const standing=async()=>({epoch:await store.epoch(seed.projectId),events:(await pool.query('SELECT count(*)::int AS n FROM ccl_knowledge_events')).rows[0].n,
      invalidities:(await pool.query('SELECT count(*)::int AS n FROM ccl_knowledge_invalidities')).rows[0].n,valid:(await store.get(seed.projectId,seed.root))!.validity.valid});
    const before=await standing();assert.equal(before.valid,true);
    const {question}=await internal.put(context,seedOf('合成：不碰计数'));
    await internal.put(context,seedOf(' 合成: 不碰计数！',{from:'person'}));
    await internal.take(context,want());clock.at+=MINUTE;await questions.questions(context,{purpose:context.purpose,limit:10});
    const {assignment}=await internal.take(context,want());await internal.handBack(context,question.id,assignment!.lease.id);await internal.answered(context,question.id,assignment!.lease.id);
    assert.equal((await historyOf(pool,question.id)).length,7);
    assert.deepEqual(await standing(),before);
    await assert.rejects(pool.query('UPDATE ccl_knowledge_question_changes SET round=1'),/append only|KNOWLEDGE_WRITER_REVOKED/);
    await assert.rejects(pool.query('DELETE FROM ccl_knowledge_question_changes'),/append only/);
    await assert.rejects(pool.query('DELETE FROM ccl_knowledge_questions'),/KNOWLEDGE_WRITER_REVOKED/);
    const revoked=createPgQuestions(pool,{writerGrant:{...seed.writerGrant,token:'synthetic-wrong-token'}});
    await assert.rejects(revoked.put(context,seedOf('合成：没有写入权'),null),code('KNOWLEDGE_WRITER_REVOKED'));
  });
});
