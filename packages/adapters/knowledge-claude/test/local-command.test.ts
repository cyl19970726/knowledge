import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {ProviderOutputError,type AskEvidence} from '@commerce/knowledge-application';
import {ANSWER_ROLES,CHECKED_COMMAND_VERSIONS,createLocalClaudePorts,readLocalClaudeConfig,createClaudeWikiCompiler,createClaudeAnswerer,createClaudeSourcePlanner,createClaudeDecisionProvider,createRedactor,type ClaudeModelPort,type LocalClaudeConfig} from '../src/index.ts';

// A stand-in for the `claude` command. It never talks to a model: it writes down how it was called and prints a prepared reply.
const FAKE=`#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),here=path.dirname(fs.realpathSync(process.argv[1]));
const args=process.argv.slice(2),system=args[args.indexOf('--system-prompt-file')+1];
const plan=JSON.parse(fs.readFileSync(path.join(here,'plan.json'),'utf8')),version=plan.version??'${CHECKED_COMMAND_VERSIONS[0]}';
if(args[0]==='--version'){if(plan.mute){setTimeout(()=>{},30000);return;}process.stdout.write(version+' (Claude Code)\\n');return;}
fs.appendFileSync(path.join(here,'seen.jsonl'),JSON.stringify({pid:process.pid,args,stdin:fs.readFileSync(0,'utf8'),cwd:process.cwd(),files:fs.readdirSync('.'),
  env:Object.keys(process.env),system:fs.readFileSync(system,'utf8'),systemFile:system,plugin:args[args.indexOf('--plugin-dir')+1]})+'\\n');
if(plan.hang){require('node:child_process').spawn('sleep',['30'],{stdio:'inherit'});setTimeout(()=>{},30000);}
else{process.stdout.write(plan.raw??[{type:'system',subtype:'init',slash_commands:['login'],claude_code_version:plan.answeredBy??version},{type:'assistant'},plan.reply].map(event=>JSON.stringify(event)).join('\\n')+'\\n');process.stderr.write(plan.stderr??'');process.exitCode=plan.exit??0;}
`;
const usage={inputTokens:900,outputTokens:100,cacheReadInputTokens:20,cacheCreationInputTokens:30,costUSD:0.01};
const HAIKU='claude-haiku-5-5',SONNET='claude-sonnet-5-6';
const good=(output:unknown,model=HAIKU)=>({reply:{type:'result',subtype:'success',is_error:false,num_turns:2,result:'not this',structured_output:output,
  stop_reason:'end_turn',total_cost_usd:0.0123,modelUsage:{[model]:usage}}});
const folders:string[]=[];
after(()=>{for(const folder of folders)rmSync(folder,{recursive:true,force:true});});
function setup(plan:object,change:Partial<LocalClaudeConfig>={},more:Partial<Parameters<typeof createLocalClaudePorts>[0]>={}){
  const folder=realpathSync(mkdtempSync(join(tmpdir(),'fake-claude-'))),command=join(folder,'claude');folders.push(folder);
  writeFileSync(command,FAKE);chmodSync(command,0o755);
  const say=(next:object)=>writeFileSync(join(folder,'plan.json'),JSON.stringify(next));say(plan);
  const config:LocalClaudeConfig={command,ledgerFile:join(folder,'calls.jsonl'),callsPerRound:40,callsPerDay:200,secondsPerCall:20,
    models:{ask:HAIKU,source_plan:HAIKU,wiki_compile:HAIKU,relation_judgment:HAIKU,review_agent:SONNET,
    source_read:HAIKU,number_compare:HAIKU,claim_write:SONNET,claim_review:HAIKU,arrow_review:SONNET,place_write:HAIKU,place_review:SONNET,join_write:SONNET,join_review:HAIKU,conclude_write:SONNET,conclude_review:HAIKU,ask_split:SONNET,ask_write:HAIKU,ask_review:SONNET},...change};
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
    assert.deepEqual([result.outcome,result.text,result.modelRequested,result.modelReturned,result.costUsd],['completed','{"ok":true}',HAIKU,HAIKU,0]);
    const [call]=seen(),value=(flag:string)=>call.args[call.args.indexOf(flag)+1];
    assert.equal(value('--tools'),'');assert.equal(value('--setting-sources'),'');assert.equal(value('--model'),HAIKU);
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
  assert.deepEqual([call.role,call.round,call.model,call.modelReturned,call.state,call.listPriceUsd],['review_agent','round-1',SONNET,SONNET,'done',0.0123]);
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

test('from the port into the ledger: the other lanes stop at their part of the day, what people ask goes on to the end of it',async()=>{
  const {ports,config,seen}=setup(good({ok:true}),{callsPerDay:5,personShare:0.4}),ask=(lane:'fix'|'person'|'self'|null)=>ports.forRole('ask').call({...input,spaceId:'synthetic-space',lane});
  await ports.forRole('ask').call(input);
  const {spaceId:_space,lane:_lane,...old}=ports.ledger.calls()[0];
  assert.deepEqual([_space,_lane],[null,null],'a call may leave both out');
  writeFileSync(config.ledgerFile,`${JSON.stringify(old)}\n`);
  await ask('self');await ask('fix');await ask(null);
  // Three of five are for the other lanes. The old line and the call without a lane are not among them.
  await ask('self');
  for(const lane of ['self','fix'] as const)await assert.rejects(ask(lane),failure('MODEL_CALL_LIMIT_REACHED',0),'the whole day comes first');
  assert.equal(seen().length,5);
  assert.deepEqual(ports.ledger.calls().filter(call=>call.state==='done').map(call=>[call.spaceId,call.lane]),
    [[undefined,undefined],['synthetic-space','self'],['synthetic-space','fix'],['synthetic-space',null],['synthetic-space','self']]);

  const next=setup(good({ok:true}),{callsPerDay:4,personShare:0.5}),call=(lane:'fix'|'person'|'self')=>next.ports.forRole('ask').call({...input,lane});
  await call('self');await call('fix');
  await assert.rejects(call('self'),failure('MODEL_LANE_BUDGET_EXCEEDED',0));await assert.rejects(call('fix'),/the fix lane/);
  await call('person');await call('person');
  await assert.rejects(call('person'),failure('MODEL_CALL_LIMIT_REACHED',0));
  assert.equal(next.seen().length,4,'a refused call never starts the command');
  assert.throws(()=>createLocalClaudePorts({config:{...config,personShare:1.5}}),/between 0 and 1/);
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
  for(const near of ['claude-haiku-5-6','claude-haiku-5-5-20261001','claude-haiku-4-5','haiku']){
    say(good({ok:true},near));await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_COMMAND_FAILED',1),near);
    assert.equal(ports.ledger.calls().at(-1)!.reason,`MODEL_COMMAND_FAILED: answered by ${near}`);
  }
  const unnamed=good({ok:true});unnamed.reply.modelUsage={};say(unnamed);await assert.rejects(ports.forRole('ask').call(input),/an unnamed model answered/);
  const shared=(asked:number,other:number)=>{const answer=good({ok:true});answer.reply.modelUsage={[SONNET]:{...usage,outputTokens:other},[HAIKU]:{...usage,outputTokens:asked}};return answer;};
  say(shared(100,99));assert.equal((await ports.forRole('ask').call(input)).modelReturned,HAIKU,'another model did a small thing beside it');
  say(shared(99,100));await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_COMMAND_FAILED',1),'another model wrote the answer');
  say(good(undefined));await assert.rejects(ports.forRole('ask').call(input),failure('PROVIDER_OUTPUT_INVALID',1));
  say({raw:'half a reply that quotes the material',stderr:'error: unknown option',exit:1});await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_COMMAND_FAILED',1));
  assert.equal(ports.ledger.calls().at(-1)!.reason,'MODEL_COMMAND_FAILED: error: unknown option');
  say({exit:1,reply:{type:'result',is_error:true,api_error_status:529,result:'API Error'}});await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_UNAVAILABLE',0));
  const missing=createLocalClaudePorts({config:{...setup({}).config,command:'/nonexistent/claude'}});
  await assert.rejects(missing.forRole('ask').call(input),failure('MODEL_UNAVAILABLE',0));
});

test('what the real command reports as errors is told apart',async()=>{
  const {ports,say,seen}=setup({}),failed=(more:object)=>({exit:1,reply:{type:'result',subtype:'success',is_error:true,api_error_status:null,modelUsage:{},...more}}),spent={modelUsage:{'claude-haiku-5-5':usage}};
  say(failed({stop_reason:'refusal',result:'cannot help with this',...spent}));
  assert.deepEqual([(await ports.forRole('ask').call(input)).outcome,ports.ledger.calls().at(-1)!.state],['refused','done']);
  say(failed({stop_reason:'stop_sequence',api_error:'max_output_tokens',result:'too long',...spent}));
  const cut=await ports.forRole('ask').call(input);assert.deepEqual([cut.outcome,cut.text],['truncated','']);
  say(failed({stop_reason:'stop_sequence',api_error:'connection_failed',result:'Connection refused'}));
  await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_UNAVAILABLE',0));
  assert.equal(ports.ledger.calls().at(-1)!.state,'not_run','no connection uses up no call');
  await assert.rejects(ports.forRole('ask').call(input),/not tried again before/);assert.equal(seen().length,3);
});

test('a command that does not even say its version is unavailable: the work waits, and nothing is counted',async()=>{
  const clock={at:Date.parse('2026-12-28T01:00:00Z')},began=Date.now();
  const {ports,seen,say}=setup({...good({ok:true}),mute:true},{},{versionSeconds:1,now:()=>new Date(clock.at)}),ask=(more:object={})=>ports.forRole('review_agent').call({...input,...more});
  await assert.rejects(ask(),failure('MODEL_UNAVAILABLE',0));
  assert.ok(Date.now()-began<10_000,'not the whole time of a call');
  assert.deepEqual([seen().length,ports.ledger.calls()[0].state],[0,'not_run']);
  say(good({ok:true},'claude-sonnet-5-6'));
  await assert.rejects(ask(),failure('MODEL_UNAVAILABLE',0),'paused');clock.at+=11*60_000;
  assert.equal((await ask()).outcome,'completed');
  // A job that has less time left than that has run out itself. That says nothing about the command, so the next one may go on at once.
  const hurried=setup({...good({ok:true}),mute:true},{},{versionSeconds:20});
  await assert.rejects(hurried.ports.forRole('ask').call({...input,deadline:new Date(Date.now()+4500).toISOString()}),failure('MODEL_CALL_STOPPED',0));
  hurried.say(good({ok:true}));assert.equal((await hurried.ports.forRole('ask').call(input)).outcome,'completed');
  const slow=setup({...good({ok:true}),hang:true},{secondsPerCall:2},{versionSeconds:1});
  await assert.rejects(slow.ports.forRole('ask').call(input),failure('MODEL_CALL_STOPPED',1),'once it has the material, running out of time is a call like any other');
});

test('a version of the command that was not checked gets no material, and the message says what to do',async()=>{
  const {ports,seen,say}=setup({...good({ok:true}),version:'99.0.1'});
  const unchecked=(calls:number)=>(error:unknown)=>failure('MODEL_COMMAND_UNCHECKED',calls)(error)&&/99\.0\.1.*run its test first/.test(String(error));
  await assert.rejects(ports.forRole('ask').call(input),unchecked(0));
  assert.equal(seen().length,0,'only its version was asked');assert.equal(ports.ledger.calls()[0].state,'not_run');
  say(good({ok:true}));await assert.rejects(ports.forRole('review_agent').call(input),/not tried again before/);

  const changed=setup({...good({ok:true}),answeredBy:'99.0.1'});
  await assert.rejects(changed.ports.forRole('ask').call(input),unchecked(1),'upgraded in between: the answer is refused and the call counts');
  const silent=setup({raw:JSON.stringify(good({ok:true}).reply)});
  await assert.rejects(silent.ports.forRole('ask').call(input),failure('MODEL_COMMAND_UNCHECKED',1),'an answer that does not say its version is refused too');
  const trying=setup({...good({ok:true}),version:'99.0.1'},{},{checkedVersions:['99.0.1']});
  assert.equal((await trying.ports.forRole('ask').call(input)).outcome,'completed','the test of a new version can run it');
});

test('when this process is killed, the command and everything it started end with it',async()=>{
  const {config,seen}=setup({hang:true},{secondsPerCall:25}),source=new URL('../src/index.ts',import.meta.url).href;
  const parent=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`import {createLocalClaudePorts} from ${JSON.stringify(source)};
    await createLocalClaudePorts({config:${JSON.stringify(config)}}).forRole('ask').call({role:'ask',operationId:'op-1',system:'s',prompt:'p',signal:new AbortController().signal});`],{stdio:['ignore','ignore','inherit']});
  const until=async(done:()=>boolean,seconds:number,what:string)=>{for(const end=Date.now()+seconds*1000;!done();await new Promise(resolve=>setTimeout(resolve,50)))assert.ok(Date.now()<end,what);};
  const group=(pid:number)=>spawnSync('ps',['-A','-o','pgid=,stat=,args='],{encoding:'utf8'}).stdout.split('\n').map(line=>line.trim().split(/\s+/)).filter(([id,state])=>Number(id)===pid&&!state.startsWith('Z'));
  try{
    await until(()=>seen().length===1,15,'the command started');
    const command=seen()[0].pid,id=Number(spawnSync('ps',['-o','pgid=','-p',String(command)],{encoding:'utf8'}).stdout);
    assert.ok(id>0&&id!==process.pid);await until(()=>group(id).some(([,,name])=>name==='sleep'),5,'it started something itself');
    parent.kill('SIGKILL');
    await until(()=>group(id).length===0,5,'nothing of it is left');
  }finally{parent.kill('SIGKILL');}
});

test('a very long word does not hold up the search for addresses',async()=>{
  const {ports}=setup(good({note:'a1'.repeat(150_000)})),began=Date.now();
  assert.equal((await ports.forRole('ask').call(input)).outcome,'completed');
  assert.ok(Date.now()-began<5000);
});

test('an answer with an email address that is not in the material is refused whole, and the address is written nowhere',async()=>{
  const {ports,config,say}=setup(good({note:'Written for Someone.Else@example.test'})),address=/someone\.else/i;
  const refused=(error:unknown)=>failure('MODEL_ADDED_ADDRESS',1)(error)&&!address.test(JSON.stringify(error)+String(error));
  await assert.rejects(ports.forRole('ask').call(input),refused);
  say(good({note:'full width: someone.else＠example.test'}));await assert.rejects(ports.forRole('ask').call(input),refused);
  say(good({'someone.else@example.test':1}));await assert.rejects(ports.forRole('ask').call(input),refused);
  say({exit:1,reply:{type:'result',is_error:true,result:'No access for someone.else@example.test'}});await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_COMMAND_FAILED',1));
  assert.doesNotMatch(readFileSync(config.ledgerFile,'utf8'),address);
  say(good({note:'Ask Press@Example.test, or see tool@1.2.3'}));
  assert.equal((await ports.forRole('ask').call({...input,cachedPrefix:'<evidence>press@example.test</evidence>'})).outcome,'completed','an address from the material may stay');
});

test('a ledger line cut short is skipped and noted; damage anywhere else stops all calls',async()=>{
  const {ports,config,seen}=setup(good({ok:true}),{callsPerDay:3});
  await ports.forRole('ask').call(input);
  for(const cut of ['{"id":"half','{"id":"half a line that ends"\n']){
    appendFileSync(config.ledgerFile,cut);assert.ok(ports.ledger.calls().length,'readable before the next write');
    await ports.forRole('ask').call(input);
  }
  assert.equal(readFileSync(config.ledgerFile,'utf8').split('"cutShort":true').length,3);
  await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_CALL_LIMIT_REACHED',0),'the other lines still count');
  const lines=readFileSync(config.ledgerFile,'utf8').split('\n');lines[1]='{"id":"dama';writeFileSync(config.ledgerFile,lines.join('\n'));
  const before=readFileSync(config.ledgerFile,'utf8');
  await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_LEDGER_DAMAGED',0));await assert.rejects(ports.forRole('ask').call(input),/Line 2 /);
  assert.equal(readFileSync(config.ledgerFile,'utf8'),before,'nothing is added to a damaged file');assert.equal(seen().length,3);
});

test('no temporary folder and no room for the ledger are known failures; folders of killed processes are removed at the start',async()=>{
  const {ports,config}=setup(good({ok:true})),before=process.env.TMPDIR,room=realpathSync(mkdtempSync(join(tmpdir(),'room-')));
  const dead=spawnSync(process.execPath,['-e','']).pid,left=join(room,`knowledge-claude-${dead}-abc`),own=join(room,`knowledge-claude-${process.pid}-abc`),other=join(room,'knowledge-other');
  for(const folder of [left,own,other]){mkdirSync(folder);writeFileSync(join(folder,'system.txt'),'synthetic');}
  try{
    process.env.TMPDIR=room;createLocalClaudePorts({config});
    assert.deepEqual([left,own,other].map(folder=>existsSync(folder)),[false,true,true]);
    process.env.TMPDIR=join(room,'missing');
    await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_UNAVAILABLE',0));
    assert.equal(ports.ledger.calls()[0].state,'not_run');
  }finally{if(before===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=before;}
  chmodSync(config.ledgerFile,0o400);await assert.rejects(ports.forRole('ask').call(input),failure('MODEL_UNAVAILABLE',0));
});

test('a call ends before the job that waits for it does',async()=>{
  const {ports,seen}=setup({hang:true}),within=(seconds:number)=>({...input,deadline:new Date(Date.now()+seconds*1000).toISOString()}),began=Date.now();
  await assert.rejects(ports.forRole('ask').call(within(4.5)),failure('MODEL_CALL_STOPPED',1));
  assert.ok(Date.now()-began<4000,'with time to spare');
  await assert.rejects(ports.forRole('ask').call(within(3)),failure('MODEL_CALL_STOPPED',0));assert.equal(seen().length,1,'too little time: not even started');
});

test('every kind of job passes its deadline on',async()=>{
  const deadline='2026-12-28T01:00:00.000Z',seen:(string|undefined)[]=[],port:ClaudeModelPort={config:{model:HAIKU,effort:'medium'},async call(call){seen.push(call.deadline);throw new Error('stop here');}};
  const item={id:'s1',kind:'source_content',ref:{domain:'source',objectId:'o',versionId:'v'},title:'t',locator:null,conditions:[],counterexamples:[],unknowns:[],actualReadCoverage:[],body:'synthetic'};
  const job={operationId:'o',question:'q',purpose:'p',evidence:[],gaps:[],profiles:[],questions:[],methodVersion:'1',rubricVersion:'1',signal,budget:{maxModelCalls:1,maxReadBytes:1,deadline,maxMoney:{amount:0,currency:'USD'}},
    source:item,state:{left:item,right:item}} as never;
  for(const run of [()=>createClaudeAnswerer(port).answer(job),()=>createClaudeSourcePlanner(port).plan(job),()=>createClaudeWikiCompiler(port).compile(job),()=>createClaudeDecisionProvider(port).decide(job)])
    await assert.rejects(run,/stop here/);
  assert.deepEqual(seen,[deadline,deadline,deadline,deadline]);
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
  const endings=['电够吗？”','电够吗？）','“电够吗？”','Enough power?"'];say(good({outcome:'proposed',drafts:[{...draft,unknowns:endings}],reason:'r',gaps:[]}));
  assert.deepEqual((await compiler.compile(job)).proposal.drafts[0].unknowns,endings);
  say(good({outcome:'proposed',drafts:[{...draft,unknowns:['明年新增的电']}],reason:'r',gaps:[]}));
  await assert.rejects(compiler.compile(job),failure('PROVIDER_OUTPUT_INVALID',1));
});

test('answering from the library stays off until all it needs is named, and nothing else does',()=>{
  const roles=(named?:string)=>[...readLocalClaudeConfig({KNOWLEDGE_CLAUDE_LOCAL_ENABLED:'1',KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE:'/private/calls.jsonl',KNOWLEDGE_CLAUDE_ROLES:named},['main'])!.roles];
  const others=['ask','source_plan','wiki_compile','relation_judgment','review_agent','source_read','claim_write','number_compare','claim_review','arrow_review','place_write','place_review','join_write','join_review','conclude_write','conclude_review'];
  for(const nothing of [undefined,'',' , '])assert.deepEqual(roles(nothing),others);
  assert.deepEqual(roles('ask_split,ask_write,ask_review'),[...ANSWER_ROLES]);assert.deepEqual(roles([...others,...ANSWER_ROLES].join(',')),[...others,...ANSWER_ROLES]);
});

test('it is off by default, has the agreed limits, and refuses one model for both writing and reviewing',()=>{
  assert.equal(readLocalClaudeConfig({},['main']),undefined);
  const base={KNOWLEDGE_CLAUDE_LOCAL_ENABLED:'1',KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE:'/private/calls.jsonl'},value=readLocalClaudeConfig(base,['main'])!;
  assert.deepEqual([value.local.callsPerRound,value.local.callsPerDay,value.local.secondsPerCall],[40,200,180]);
  assert.deepEqual(value.local.models,{source_plan:HAIKU,relation_judgment:HAIKU,wiki_compile:HAIKU,ask:HAIKU,review_agent:SONNET,
    source_read:HAIKU,number_compare:HAIKU,claim_write:SONNET,claim_review:HAIKU,arrow_review:SONNET,place_write:HAIKU,place_review:SONNET,join_write:SONNET,join_review:HAIKU,conclude_write:SONNET,conclude_review:HAIKU,ask_split:SONNET,ask_write:HAIKU,ask_review:SONNET});
  assert.equal(readLocalClaudeConfig({...base,KNOWLEDGE_CLAUDE_LOCAL_MODELS:`ask=${SONNET}`},['main'])!.local.models.ask,SONNET);
  const bad=(change:object,pattern:RegExp)=>assert.throws(()=>readLocalClaudeConfig({...base,...change},['main']),pattern);
  bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:`review_agent=${HAIKU}`},/wiki_compile and review_agent must use different models/);
  for(const swapped of [`claim_review=${SONNET}`,`claim_write=${HAIKU}`])bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:swapped},/claim_write and claim_review must use different models/);
  for(const swapped of [`place_review=${HAIKU}`,`place_write=${SONNET}`])bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:swapped},/place_write and place_review must use different models/);
  for(const swapped of [`join_review=${SONNET}`,`join_write=${HAIKU}`])bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:swapped},/join_write and join_review must use different models/);
  for(const swapped of [`conclude_review=${SONNET}`,`conclude_write=${HAIKU}`])bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:swapped},/conclude_write and conclude_review must use different models/);
  assert.equal(readLocalClaudeConfig({...base,KNOWLEDGE_CLAUDE_LOCAL_MODELS:`claim_write=${HAIKU},claim_review=${SONNET},arrow_review=${HAIKU}`},['main'])!.local.models.claim_write,HAIKU,'the other way round they are two as well');
  bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:`ask_write=${SONNET}`},/ask_write and ask_review must use different models/);assert.equal(readLocalClaudeConfig({...base,KNOWLEDGE_CLAUDE_LOCAL_MODELS:`ask_write=${SONNET},ask_review=${HAIKU}`},['main'])!.local.models.ask_write,SONNET);
  const allowed={...base,KNOWLEDGE_REVIEW_SAME_MODEL_SPACES:'main'};assert.equal(readLocalClaudeConfig({...allowed,KNOWLEDGE_CLAUDE_LOCAL_MODELS:`claim_review=${SONNET},arrow_review=${HAIKU}`},['main'])!.local.models.claim_review,SONNET);
  for(const either of [base,allowed])for(const [same,pattern] of [[`arrow_review=${HAIKU}`,/claim_review and arrow_review must use different models/],[`ask_review=${HAIKU}`,/ask_write and ask_review must use different models/]] as const)
    assert.throws(()=>readLocalClaudeConfig({...either,KNOWLEDGE_CLAUDE_LOCAL_MODELS:same},['main']),pattern,'one model asked twice, whatever the space allows');
  const oneModel={...base,KNOWLEDGE_CLAUDE_LOCAL_MODELS:`review_agent=${HAIKU}`,KNOWLEDGE_REVIEW_SAME_MODEL_SPACES:'trial,exam'};
  for(const spaces of [['trial'],['trial','exam']])assert.equal(readLocalClaudeConfig(oneModel,spaces)!.local.models.review_agent,HAIKU);
  assert.throws(()=>readLocalClaudeConfig(oneModel,['trial','main']),/does not name main$/,'a list that names one space opens no other');
  assert.throws(()=>readLocalClaudeConfig(oneModel,[]),/different models/);
  bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:'ask=sonnet'},/write ask=claude-sonnet-5-6; the short name sonnet is not accepted/);
  bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:'wiki_compile=Haiku'},/write wiki_compile=claude-haiku-5-5;/);
  for(const model of ['opus','claude-sonnet-5-5',''])bad({KNOWLEDGE_CLAUDE_LOCAL_MODELS:`ask=${model}`},/is not one of claude-haiku-5-5, claude-sonnet-5-6/);
  bad({KNOWLEDGE_CLAUDE_ROLES:'model_call'},/not one of/);
  bad({KNOWLEDGE_CLAUDE_ENABLED:'1'},/not both/);
  bad({KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE:'calls.jsonl'},/absolute/);
  bad({KNOWLEDGE_CLAUDE_LOCAL_CALLS_PER_DAY:'0'},/1 to 1000/);
});
