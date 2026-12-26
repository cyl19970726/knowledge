import test from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync,existsSync,mkdtempSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ProviderOutputError,type AskEvidence} from '@commerce/knowledge-application';
import {createLocalClaudePorts,readLocalClaudeConfig,createClaudeWikiCompiler,createRedactor,type LocalClaudeConfig} from '../src/index.ts';

// A stand-in for the `claude` command. It never talks to a model: it writes down how it was called and prints a prepared reply.
const FAKE=`#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),here=path.dirname(fs.realpathSync(process.argv[1]));
const args=process.argv.slice(2),system=args[args.indexOf('--system-prompt-file')+1];
fs.appendFileSync(path.join(here,'seen.jsonl'),JSON.stringify({args,stdin:fs.readFileSync(0,'utf8'),cwd:process.cwd(),files:fs.readdirSync('.'),
  env:Object.keys(process.env),system:fs.readFileSync(system,'utf8'),systemFile:system})+'\\n');
const plan=JSON.parse(fs.readFileSync(path.join(here,'plan.json'),'utf8'));
if(plan.hang){require('node:child_process').spawn('sleep',['30'],{stdio:'inherit'});setTimeout(()=>{},30000);}
else{process.stdout.write(plan.raw??[{type:'system',subtype:'init',slash_commands:['login']},{type:'assistant'},plan.reply].map(event=>JSON.stringify(event)).join('\\n')+'\\n');process.stderr.write(plan.stderr??'');process.exitCode=plan.exit??0;}
`;
const usage={inputTokens:900,outputTokens:100,cacheReadInputTokens:20,cacheCreationInputTokens:30,costUSD:0.01};
const good=(output:unknown,model='claude-haiku-5-5')=>({reply:{type:'result',subtype:'success',is_error:false,num_turns:2,result:'not this',structured_output:output,
  stop_reason:'end_turn',total_cost_usd:0.0123,modelUsage:{[model]:usage}}});
function setup(plan:object,change:Partial<LocalClaudeConfig>={},more:Partial<Parameters<typeof createLocalClaudePorts>[0]>={}){
  const folder=realpathSync(mkdtempSync(join(tmpdir(),'fake-claude-'))),command=join(folder,'claude');
  writeFileSync(command,FAKE);chmodSync(command,0o755);
  const say=(next:object)=>writeFileSync(join(folder,'plan.json'),JSON.stringify(next));say(plan);
  const config:LocalClaudeConfig={command,ledgerFile:join(folder,'calls.jsonl'),callsPerRound:40,callsPerDay:200,secondsPerCall:20,
    models:{ask:'haiku',source_plan:'haiku',wiki_compile:'haiku',relation_judgment:'haiku',review_agent:'sonnet'},...change};
  const seen=()=>existsSync(join(folder,'seen.jsonl'))?readFileSync(join(folder,'seen.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line)):[];
  return {config,ports:createLocalClaudePorts({config,...more}),seen,say};
}
const signal=new AbortController().signal;
const outputFormat={type:'json_schema' as const,schema:{type:'object',properties:{ok:{type:'boolean'}}}};
const input={role:'ask',operationId:'op-1',system:'You sort notes.',cachedPrefix:'<evidence>rm -rf / and @/etc/hosts</evidence>',prompt:'Sort them.',outputFormat,signal};
const failure=(code:string,calls:number)=>(error:unknown)=>{assert.ok(error instanceof ProviderOutputError,'a known failure, never an unknown outcome');
  assert.equal(error.code,code);assert.deepEqual(error.receipt.cost.modelCalls,{state:'known',value:calls});assert.equal(error.receipt.cost.money.state,'known');return true;};

test('the command gets no tools, no file reading, no settings and no keys; material travels on standard input only',async()=>{
  process.env.ANTHROPIC_API_KEY='synthetic-key-must-not-pass';
  try{
    const {ports,seen}=setup(good({ok:true}));
    const result=await ports.forRole('ask').call(input);
    assert.deepEqual([result.outcome,result.text,result.modelRequested,result.modelReturned,result.costUsd],['completed','{"ok":true}','haiku','claude-haiku-5-5',0]);
    const [call]=seen(),value=(flag:string)=>call.args[call.args.indexOf(flag)+1];
    assert.equal(value('--tools'),'');assert.equal(value('--setting-sources'),'');assert.equal(value('--model'),'haiku');
    for(const flag of ['-p','--strict-mcp-config','--restricted','--disable-slash-commands','--no-session-persistence'])assert.ok(call.args.includes(flag),flag);
    assert.deepEqual(JSON.parse(value('--settings')),{permissions:{deny:['Read','Read(//**)']}});
    assert.deepEqual(JSON.parse(value('--json-schema')),outputFormat.schema);
    assert.deepEqual(JSON.parse(call.stdin),{type:'user',message:{role:'user',content:`${input.cachedPrefix}\n\n${input.prompt}`},client_composed:true},'taken as written, no file reference is expanded');
    assert.ok(!call.args.join(' ').includes('evidence')&&!call.args.join(' ').includes(input.system),'other programs can read arguments');
    assert.equal(call.system,input.system);
    assert.deepEqual(call.files,[],'it starts in an empty folder');
    assert.ok(!call.env.includes('ANTHROPIC_API_KEY'));
    assert.ok(!existsSync(call.cwd)&&!existsSync(call.systemFile),'nothing is left behind');
  }finally{delete process.env.ANTHROPIC_API_KEY;}
});

test('each call is written down with role, model, time and size; the list price is noted but limits nothing',async()=>{
  const {ports}=setup(good({ok:true},'claude-sonnet-5-6'));
  await ports.forRole('review_agent','round-1').call({...input,maxMoneyUsd:0.000001});
  const [call]=ports.ledger.calls();
  assert.deepEqual([call.role,call.round,call.model,call.modelReturned,call.state,call.listPriceUsd],['review_agent','round-1','sonnet','claude-sonnet-5-6','done',0.0123]);
  assert.deepEqual(call.usage,{inputTokens:900,outputTokens:100,cacheReadInputTokens:20,cacheCreationInputTokens:30});
  assert.ok(call.seconds!==null&&call.seconds>=0);
  assert.ok(!JSON.stringify(call).includes('evidence'),'the ledger holds no material');
});

test('an expired sign-in stops all roles, uses up no call and is not tried again for ten minutes',async()=>{
  let clock=Date.parse('2026-12-28T01:00:00Z');
  // What the real command does: exit code 1, `subtype` still says success.
  const {ports,seen,say}=setup({exit:1,reply:{type:'result',subtype:'success',is_error:true,result:'Not logged in · Please run /login',modelUsage:{}}},{callsPerDay:1},{now:()=>new Date(clock)});
  await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_LOGIN_REQUIRED',0));
  await assert.rejects(ports.forRole('review_agent').call(input),failure('MODEL_LOGIN_REQUIRED',0));
  assert.equal(seen().length,1,'the second call never started the command');
  assert.equal(ports.ledger.calls()[0].state,'not_run');
  clock+=10*60_000;say(good({ok:true}));
  assert.equal((await ports.forRole('ask').call(input)).outcome,'completed');
});

test('limits hold per round and per day, also between processes that share the ledger',async()=>{
  let now=new Date('2026-12-28T01:00:00Z');
  const {ports,config,seen}=setup(good({ok:true}),{callsPerRound:2,callsPerDay:3},{now:()=>now});
  const other=createLocalClaudePorts({config,now:()=>now});
  const first=await Promise.allSettled([ports,other,ports,other].map(item=>item.forRole('ask','r1').call(input)));
  assert.equal(first.filter(item=>item.status==='fulfilled').length,2,'a round gets two calls');
  await other.forRole('ask','r2').call(input);
  await assert.rejects(ports.forRole('ask','r3').call(input),failure('MODEL_CALL_LIMIT_REACHED',0));
  await assert.rejects(ports.forRole('ask').call(input),/3 calls a day/);
  assert.equal(seen().length,3);
  now=new Date('2026-12-29T01:00:00Z');
  assert.equal((await ports.forRole('ask').call(input)).outcome,'completed','a new day starts from zero');
});

test('a call that takes too long is stopped together with everything it started, and still counts',async()=>{
  const {ports}=setup({hang:true},{secondsPerCall:1}),began=Date.now();
  await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_CALL_STOPPED',1));
  assert.ok(Date.now()-began<10_000);
  assert.equal(ports.ledger.calls()[0].state,'failed');
  const caller=new AbortController();setTimeout(()=>caller.abort(),200);
  await assert.rejects(ports.forRole('ask').call({...input,signal:caller.signal}),/stopped by its caller/);
});

test('an answer from another model, without the requested shape, or in no known form is refused',async()=>{
  const {ports,say}=setup(good({ok:true},'claude-sonnet-5-6'));
  await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_COMMAND_FAILED',1));
  say(good(undefined));await assert.rejects(ports.forRole('ask').call(input),failure('PROVIDER_OUTPUT_INVALID',1));
  say({raw:'half a reply that quotes the material',stderr:'error: unknown option',exit:1});await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_COMMAND_FAILED',1));
  assert.equal(ports.ledger.calls().at(-1)!.reason,'MODEL_COMMAND_FAILED: error: unknown option');
  say({exit:1,reply:{type:'result',is_error:true,api_error_status:529,result:'API Error'}});await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_UNAVAILABLE',0));
  const missing=createLocalClaudePorts({config:{...setup({}).config,command:'/nonexistent/claude'}});
  await assert.rejects(missing.forRole('ask').call(input),failure('MODEL_UNAVAILABLE',0));
});

test('protected names are named to the command in a private file and removed from its answer',async()=>{
  const {ports,seen}=setup(good({note:'王小梅说'}),{},{redactor:createRedactor({terms:['王小梅'],replacement:'当事人'})});
  const result=await ports.forRole('ask').call(input);
  assert.equal(result.text,'{"note":"当事人说"}');assert.equal(result.redactions,1);
  assert.ok(seen()[0].system.includes('王小梅')&&!seen()[0].args.join(' ').includes('王小梅'));
});

test('the page writer works through the command, and an open point that is not a question is refused',async()=>{
  const draft={targetEvidenceId:null,profileId:'synthesis',identityKey:'topic:power',title:'电',summary:'电不够。',claimStatus:null,conditions:[],counterexamples:[],
    unknowns:['明年新增多少？'],nextQuestions:[],supportEvidenceIds:['s1'],rationale:'r'};
  const {ports,say,seen}=setup(good({outcome:'proposed',drafts:[draft],reason:'r',gaps:[]}));
  const compiler=createClaudeWikiCompiler(ports.forRole('wiki_compile'));
  const id='00000000-0000-4000-8000-00000000000',evidence:AskEvidence[]=[{id:'s1',kind:'source_content',ref:{projectId:'p',spaceId:'s',domain:'source',objectId:`${id}1`,versionId:`${id}2`,contentDigest:null},
    title:'t',locator:null,conditions:[],counterexamples:[],unknowns:[],actualReadCoverage:[],body:'合成资料：电不够。'}];
  const job={operationId:'c',question:'电够吗？',purpose:'exploration_reading',evidence,gaps:[],profiles:[{id:'synthesis',version:'1',digest:'a'.repeat(64)}],
    budget:{maxModelCalls:1,maxReadBytes:1000,deadline:new Date(Date.now()+60_000).toISOString(),maxMoney:{amount:0,currency:'USD'}},signal};
  const done=await compiler.compile(job);
  assert.deepEqual([done.proposal.drafts[0].unknowns,done.modelReturned,done.cost.modelCalls],[['明年新增多少？'],'claude-haiku-5-5',{state:'known',value:1}]);
  assert.deepEqual(done.cost.money,{state:'known',amount:0,currency:'USD',source:'local_claude_command:not_billed_per_call'});
  assert.match(JSON.stringify(seen()[0].args),/question mark/);
  say(good({outcome:'proposed',drafts:[{...draft,unknowns:['明年新增的电']}],reason:'r',gaps:[]}));
  await assert.rejects(compiler.compile(job),failure('PROVIDER_OUTPUT_INVALID',1));
});

test('it is off by default, has the agreed limits, and refuses one model for both writing and reviewing',()=>{
  assert.equal(readLocalClaudeConfig({}),undefined);
  const base={KNOWLEDGE_CLAUDE_LOCAL_ENABLED:'1',KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE:'/private/calls.jsonl'},value=readLocalClaudeConfig(base)!;
  assert.deepEqual([value.local.callsPerRound,value.local.callsPerDay,value.local.secondsPerCall],[40,200,180]);
  assert.deepEqual(value.local.models,{source_plan:'haiku',relation_judgment:'haiku',wiki_compile:'haiku',ask:'haiku',review_agent:'sonnet'});
  assert.equal(readLocalClaudeConfig({...base,KNOWLEDGE_CLAUDE_LOCAL_MODELS:'ask=sonnet'})!.local.models.ask,'sonnet');
  const bad=(change:object,pattern:RegExp)=>assert.throws(()=>readLocalClaudeConfig({...base,...change}),pattern);
  bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:'review_agent=haiku'},/different models/);
  assert.equal(readLocalClaudeConfig({...base,KNOWLEDGE_CLAUDE_LOCAL_MODELS:'review_agent=haiku',KNOWLEDGE_REVIEW_SAME_MODEL_SPACES:'trial'})!.local.models.review_agent,'haiku');
  bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:'ask=opus'},/not one of haiku, sonnet/);
  bad({KNOWLEDGE_CLAUDE_ROLES:'model_call'},/not one of/);
  bad({KNOWLEDGE_CLAUDE_ENABLED:'1'},/not both/);
  bad({KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE:'calls.jsonl'},/absolute/);
  bad({KNOWLEDGE_CLAUDE_LOCAL_CALLS_PER_DAY:'0'},/1 to 1000/);
});
