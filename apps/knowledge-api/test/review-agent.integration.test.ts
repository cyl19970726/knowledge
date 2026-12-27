import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pg from 'pg';
import type {Message} from '@anthropic-ai/sdk/resources/messages/messages';
import {readTestDatabase} from '../../../scripts/runtime/test-database.mjs';
import {seedKnowledgeSyntheticFixture} from '../../../scripts/runtime/knowledge-synthetic-fixture.ts';
import {createKnowledgeApi,tokenSha256,type ApiPrincipal} from '../src/index.ts';
import {reviewAgentClient,reviewAgentEnv,wronglyDeclared} from '../src/review-agent.ts';
import {createKnowledgeClient} from '../../../packages/knowledge-client/src/index.ts';
import type {WikiCompiler} from '../../../packages/knowledge-application/src/wiki-compile.ts';
import {createReviewAgent,createClaudeModelPort,createMemorySpendLedger,type ClaudeTransport} from '../../../packages/adapters/knowledge-claude/src/index.ts';

const url=readTestDatabase(),dbTest=url?test:test.skip;
const zero={modelCalls:{state:'known' as const,value:0},tokens:{state:'known' as const,value:0},money:{state:'known' as const,amount:0,currency:'USD',source:'synthetic-local-fixture'}};
const code=(value:string)=>(error:unknown)=>!!error&&typeof error==='object'&&'code'in error&&error.code===value;

test('the review agent may use the writer\'s model only in a space that is named',()=>{
  const env=(space:string)=>({KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_ENABLED:'1',KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_LEDGER_FILE:'/private/calls.jsonl',
    KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_MODELS:'review_agent=claude-haiku-5-5',KNOWLEDGE_REVIEW_SAME_MODEL_SPACES:'trial',KNOWLEDGE_REVIEW_AGENT_API_URL:'http://127.0.0.1:1',
    KNOWLEDGE_REVIEW_AGENT_TOKEN_FILE:'/private/token',KNOWLEDGE_API_PROJECT_ID:'p',KNOWLEDGE_REVIEW_AGENT_SPACE_ID:space});
  assert.equal(reviewAgentEnv(env('trial')).local!.local.models.review_agent,'claude-haiku-5-5');
  assert.throws(()=>reviewAgentEnv(env('main')),/KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_MODELS: .* does not name main$/);
});

test('what the principals file says about the review agent must be what it runs',()=>{
  const agent=(model:string|null)=>({kind:'agent' as const,model});
  for(const [declared,model] of [['claude-sonnet-5-5','claude-sonnet-5-6'],['Claude-Sonnet-5-6','claude-sonnet-5-6']])assert.equal(wronglyDeclared(agent(declared),model),null);
  for(const [declared,model] of [['claude-sonet-5-6','claude-sonnet-5-6'],['claude-sonnet-5-6','claude-sonet-5-6'],['claude-sonet-5-6','claude-sonet-5-6']])assert.match(wronglyDeclared(agent(declared),model)!,/sonet/,'a name nobody knows vouches for nothing');
  assert.match(wronglyDeclared(agent('claude-sonnet-5-5'),'claude-haiku-5-5')!,/as an agent running claude-sonnet-5-5, but it runs claude-haiku-5-5/);
  for(const [actor,said] of [[agent(null),'an agent without a model'],[{kind:'human' as const,model:null},'a human'],[{kind:'human' as const,model:'claude-sonnet-5-5'},'a human'],[{kind:'service' as const,model:null},'a service'],[null,'nothing'],[undefined,'nothing']] as const)
    assert.ok(wronglyDeclared(actor,'claude-sonnet-5-6')!.includes(`declares this review agent as ${said}, but it runs claude-sonnet-5-6`),said);
});

test('declared as another model, the review agent stops before it looks at the queue',{timeout:60_000},async()=>{
  const folder=mkdtempSync(join(tmpdir(),'review-agent-')),tokenFile=join(folder,'token'),asked:string[]=[];let actor:object={kind:'agent',model:'claude-sonnet-5-5'};
  writeFileSync(tokenFile,'synthetic-token',{mode:0o600});
  const server=createServer((req,res)=>{const path=new URL(req.url!,'http://localhost').pathname.split('/knowledge/')[1];asked.push(path);
    res.setHeader('content-type','application/json');res.end(JSON.stringify({contractVersion:'1.0.0',requestId:randomUUID(),effectiveScope:{projectId:'p',spaceId:'s'},observedAt:new Date().toISOString(),warnings:[],
      data:path==='capabilities'?{permittedActions:[],purposes:['exploration_reading'],profiles:[],mode:'ready',contractVersion:'1.0.0',policyVersion:'synthetic',limits:{},actor}:{items:[]}}));});
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const once=()=>new Promise<{code:number|null;said:string}>(done=>{const address=server.address();assert.ok(address&&typeof address!=='string');
    const child=spawn(process.execPath,['--import','tsx',resolve(import.meta.dirname,'../src/review-agent.ts'),'--once'],{stdio:['ignore','ignore','pipe'],env:{...process.env,
      KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_ENABLED:'1',KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_COMMAND:join(folder,'never-started'),KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_LEDGER_FILE:join(folder,'calls.jsonl'),
      KNOWLEDGE_REVIEW_AGENT_API_URL:`http://127.0.0.1:${address.port}`,KNOWLEDGE_REVIEW_AGENT_TOKEN_FILE:tokenFile,KNOWLEDGE_API_PROJECT_ID:'p',KNOWLEDGE_REVIEW_AGENT_SPACE_ID:'s'}});
    let said='';child.stderr.setEncoding('utf8').on('data',(text:string)=>{said+=text;});child.on('close',code=>done({code,said}));});
  try{
    assert.deepEqual(await once(),{code:0,said:''});assert.deepEqual(asked.splice(0),['capabilities','review-requests']);
    actor={kind:'agent',model:'claude-haiku-5-5'};
    const stopped=await once();assert.equal(stopped.code,1);assert.match(stopped.said,/claude-haiku-5-5, but it runs claude-sonnet-5-6/);
    assert.deepEqual(asked,['capabilities'],'the queue is never read');
  }finally{await new Promise(done=>server.close(done));rmSync(folder,{recursive:true,force:true});}
});

dbTest('review agent over HTTP: decides supported candidates, escalates sensitive ones, never sees its own queue entries',{timeout:120_000},async()=>{
  const admin=new pg.Pool({connectionString:url!,max:2}),schema=`review_agent_${randomUUID().replaceAll('-','')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);const pool=new pg.Pool({connectionString:url!,max:10,options:`-c search_path=${schema}`});let server:Server|undefined,relaxed:Server|undefined;
  try{
    const seed=await seedKnowledgeSyntheticFixture(pool,`synthetic-${randomUUID()}`),purpose='exploration_reading',scope={projectId:seed.projectId,spaceId:seed.spaceId};
    let writtenBy:string|null=null;
    const compiler:WikiCompiler={id:'synthetic-compiler',model:'claude-haiku-5-5',methodVersion:'agent-fixture-v1',execution:'local_deterministic',async compile(input){
      return {proposal:{outcome:'proposed',drafts:[{targetEvidenceId:null,profile:input.profiles.find(item=>item.id==='synthesis')??input.profiles[0],identityKey:`claim:${randomUUID()}`,
        title:input.question,summary:'合成摘要，仅用于审阅 agent 接线测试。',conditions:['claim_status:attributed'],counterexamples:[],unknowns:[],nextQuestions:[],
        supportEvidenceIds:input.evidence.filter(item=>item.kind==='source_content').map(item=>item.id),rationale:'synthetic'}],reason:'synthetic',gaps:[]},cost:zero,modelReturned:writtenBy,requestId:null};}};
    const tokens={proposer:`synthetic-${randomUUID()}`,agent:`synthetic-${randomUUID()}`};
    const principals:ApiPrincipal[]=[
      {tokenSha256:tokenSha256(tokens.proposer),principal:{...seed.principal,actor:{kind:'service',model:null}},
        capabilities:{...seed.authorization,adapterIds:[...seed.authorization.adapterIds,'agent-fixture'],actions:[...seed.authorization.actions,'ingest:read','ingest:write','compile:read','compile:write','review:request','review:read','review:decide']}},
      {tokenSha256:tokenSha256(tokens.agent),principal:{...seed.principal,id:'review-agent-1',clientInstallationId:'knowledge-review-agent',actor:{kind:'agent',model:'claude-opus-5-5'}},
        capabilities:{actions:['review:read','review:decide','compile:read'],adapterIds:[],rightsPolicyIds:[]}}];
    const config={pool,principals,port:0,writerGrant:seed.writerGrant,compiler,enableSourceIngest:true},api=await createKnowledgeApi(config);
    server=await api.listen();const address=server.address();assert.ok(address&&typeof address!=='string');
    const as=(token:string,port=address.port)=>createKnowledgeClient({baseUrl:`http://127.0.0.1:${port}`,scope,headers:{Authorization:`Bearer ${token}`}});
    const proposer=as(tokens.proposer),agentHttp=as(tokens.agent);
    assert.deepEqual((await agentHttp.capabilities({includeActor:true})).data.actor,{kind:'agent',model:'claude-opus-5-5'},'what the operator declared');
    assert.equal('actor' in (await agentHttp.capabilities()).data,false,'only for those who ask');

    async function candidate(question:string){
      const text=`合成来源：${question}。${randomUUID()}`;
      const source=(await proposer.registerSource({externalIdentity:{adapterId:'agent-fixture',externalObjectId:randomUUID(),externalVersion:'1'},expectedSourceHead:null,
        sourceSchemaVersion:'synthetic-note/1',contentDigest:createHash('sha256').update(text).digest('hex'),custody:{mode:'managed_copy',text},sourceKind:'document',author:null,publisher:null,
        acquirer:'synthetic-test',publishedAt:null,obtainedAt:new Date().toISOString(),assertionKind:'source_claim',sourceGroups:[{id:`origin-${randomUUID()}`,status:'known',authority:'synthetic-original'}],
        anchors:[],actualCoverage:[],limitations:['Synthetic only'],rightsPolicyRef:'synthetic-local-only'},{idempotencyKey:randomUUID(),purpose})).data;
      const eventKey=`source:${source.ref.versionId}`;
      const event=(await proposer.registerSourceEvent({adapterId:'agent-fixture',eventKey,producerSequence:1,occurredAt:new Date().toISOString(),purpose,
        sourceRef:{...source.ref,domain:'source',contentDigest:source.ref.contentDigest!}},{idempotencyKey:eventKey,purpose})).data;
      const compiled=(await proposer.compileWiki({question,purpose,sourceEventIds:[event.id],queries:[`nomatch${randomUUID().replaceAll('-','')}`],limit:3,maxPages:1,
        budget:{maxModelCalls:0,maxReadBytes:400_000,maxMoney:{amount:0,currency:'USD'},deadline:new Date(Date.now()+60_000).toISOString()}},{idempotencyKey:randomUUID(),purpose})).data;
      const target=compiled.candidate!;
      return (await proposer.requestReview({target:{kind:'candidate',candidateId:target.candidateId,contentHash:target.contentHash},purpose},{idempotencyKey:randomUUID(),purpose})).data;
    }
    const supported=await candidate('机构发布声明'),sensitive=await candidate('某位普通市民被指控');

    assert.equal((await proposer.reviewQueue({purpose})).data.items.length,0,'a proposer never sees its own proposals as reviewable');
    assert.deepEqual((await agentHttp.reviewQueue({purpose})).data.items.map(item=>item.id).sort(),[supported.id,sensitive.id].sort());
    await assert.rejects(proposer.escalateReview(supported.id,{purpose,categories:['other'],note:'self'},{idempotencyKey:randomUUID(),purpose}),code('SELF_REVIEW_FORBIDDEN'));

    const sent:string[]=[];
    const transport:ClaudeTransport={async countTokens(){return 2500;},async send(params){const text=JSON.stringify(params.messages);sent.push(text);
      const sensitiveCase=text.includes('普通市民');
      const verdict=sensitiveCase?{verdict:'needs_human',humanReviewCategories:['private_person'],checks:[],reason:'涉及普通个人。',gaps:[]}:
        {verdict:'exploration_only',humanReviewCategories:[],checks:[{changeTitle:'机构发布声明',supported:true,problem:null}],reason:'原文支持，但仅为单一来源。',gaps:['仅单一来源']};
      return {requestId:'req',message:{id:'m',type:'message',role:'assistant',model:'claude-opus-5-5',content:[{type:'text',text:JSON.stringify(verdict),citations:null}],
        stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:2500,output_tokens:200,cache_creation_input_tokens:0,cache_read_input_tokens:0}} as unknown as Message};}};
    const agentOptions={client:reviewAgentClient(agentHttp),purpose,disclosure:{rightsPolicyIds:['synthetic-local-only'],allowWikiPages:false},
      port:createClaudeModelPort({transport,ledger:createMemorySpendLedger(),config:{model:'claude-opus-5-5',effort:'high',maxCallUsd:1,dailyCapUsd:5,maxOutputTokens:16000}})},agent=createReviewAgent(agentOptions);
    const results=await agent.runOnce();
    assert.deepEqual(Object.fromEntries(results.map(result=>[result.ticketId,result.action])),{[supported.id]:'decided',[sensitive.id]:'escalated'});
    assert.ok(sent.every(text=>text.includes('合成来源')),'the agent sent the originals it read itself');

    const decided=(await agentHttp.reviewTicket(supported.id,{purpose})).data;
    assert.equal(decided.status,'finalized');
    assert.deepEqual(decided.reviewer,{principalId:'review-agent-1',kind:'agent',model:'claude-opus-5-5'});
    assert.equal((await agentHttp.reviewQueue({purpose})).data.items.length,0,'escalated tickets leave the agent queue');
    const human=(await agentHttp.reviewQueue({purpose,escalated:'only'})).data.items;
    assert.deepEqual(human.map(item=>[item.id,item.status,item.escalation?.categories,item.escalation?.by.kind]),[[sensitive.id,'pending',['private_person'],'agent']]);
    assert.equal((await agent.runOnce()).length,0,'nothing is reviewed or paid for twice');

    writtenBy='claude-opus-5-5-20261101';
    const ownModel=await candidate('同一个模型写的页');
    assert.deepEqual((await agent.runOnce()).map(result=>[result.ticketId,result.action,result.note]),[[ownModel.id,'escalated','REVIEW_SAME_MODEL']],
      'a page is not approved by the model that wrote it; a person decides');

    const relaxedApi=await createKnowledgeApi({...config,sameModelReviewSpaces:[seed.spaceId]});relaxed=await relaxedApi.listen();
    const relaxedAddress=relaxed.address();assert.ok(relaxedAddress&&typeof relaxedAddress!=='string');
    const allowed=await candidate('这个分库准许同一个模型审'),relaxedAgent=createReviewAgent({...agentOptions,client:reviewAgentClient(as(tokens.agent,relaxedAddress.port))});
    assert.deepEqual((await relaxedAgent.runOnce()).map(result=>[result.ticketId,result.action]),[[allowed.id,'decided']],'a space may allow it; the reviewer is still another principal');
  }finally{
    for(const running of [server,relaxed])if(running)await new Promise(resolve=>running.close(resolve));
    await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();
  }
});
