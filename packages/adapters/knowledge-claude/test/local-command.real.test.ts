import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createServer,type ServerResponse} from 'node:http';
import {chmodSync,mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CHECKED_COMMAND_VERSIONS,createLocalClaudePorts} from '../src/index.ts';

/**
 * Runs the real command, but against a stand-in server on this machine: no model, no sign-in, no key.
 * Off by default. A new version of the command is not used until this has passed on it and `CHECKED_COMMAND_VERSIONS` names it:
 * KNOWLEDGE_TEST_CLAUDE_COMMAND=<its path>.
 */
const command=process.env.KNOWLEDGE_TEST_CLAUDE_COMMAND;
const version=command?spawnSync(command,['--version'],{encoding:'utf8'}).stdout.trim().split(' ')[0]:'';

const send=(res:ServerResponse,model:string,block:object,delta:object,stop:string)=>{
  res.writeHead(200,{'content-type':'text/event-stream'});
  for(const event of [
    {type:'message_start',message:{id:'msg_1',type:'message',role:'assistant',model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:9,output_tokens:1}}},
    {type:'content_block_start',index:0,content_block:block},{type:'content_block_delta',index:0,delta},{type:'content_block_stop',index:0},
    {type:'message_delta',delta:{stop_reason:stop,stop_sequence:null},usage:{output_tokens:5}},{type:'message_stop'}])res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
};
/** `answer`: an HTTP status, a stop reason, `closed` for no connection at all, or null for a good reply. */
async function withCommand(answer:number|string|null,work:(ports:ReturnType<typeof createLocalClaudePorts>,home:string,sent:string[])=>Promise<void>){
  const home=realpathSync(mkdtempSync(join(tmpdir(),'real-claude-'))),sent:string[]=[];mkdirSync(join(home,'settings'));
  const server=createServer((req,res)=>{let raw='';req.on('data',chunk=>{raw+=chunk;}).on('end',()=>{
    if(!req.url?.startsWith('/v1/messages')){res.writeHead(404).end('{}');return;}
    sent.push(raw);
    if(typeof answer==='number'){res.writeHead(answer,{'content-type':'application/json'}).end(JSON.stringify({type:'error',error:{type:'synthetic',message:'synthetic'}}));return;}
    const body=JSON.parse(raw) as {model:string;tools?:{name:string}[]},tool=body.tools?.find(item=>/structured/i.test(item.name));
    if(answer)send(res,body.model,{type:'text',text:''},{type:'text_delta',text:'half'},answer);
    else if(tool&&!raw.includes('"tool_result"'))send(res,body.model,{type:'tool_use',id:'toolu_1',name:tool.name,input:{}},{type:'input_json_delta',partial_json:'{"ok":true}'},'tool_use');
    else send(res,body.model,{type:'text',text:''},{type:'text_delta',text:'done'},'end_turn');
  });});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  if(answer==='closed')await new Promise(resolve=>server.close(resolve));
  // A made-up account, so that anything the command adds about it can be seen.
  writeFileSync(join(home,'settings/.claude.json'),JSON.stringify({hasCompletedOnboarding:true,oauthAccount:{accountUuid:'00000000-0000-4000-8000-000000000001',
    organizationUuid:'00000000-0000-4000-8000-000000000002',emailAddress:ACCOUNT,organizationName:'synthetic'}}));
  const wrapper=join(home,'claude');
  writeFileSync(wrapper,`#!/bin/sh\nexec env HOME='${home}' CLAUDE_CONFIG_DIR='${home}/settings' ANTHROPIC_BASE_URL='http://127.0.0.1:${address.port}' CLAUDE_CODE_OAUTH_TOKEN=synthetic-not-a-token '${command}' "$@"\n`);
  chmodSync(wrapper,0o755);
  try{await work(createLocalClaudePorts({checkedVersions:[version],config:{command:wrapper,ledgerFile:join(home,'calls.jsonl'),callsPerRound:40,callsPerDay:200,secondsPerCall:60,
    models:{ask:'claude-haiku-5-5',source_plan:'claude-haiku-5-5',wiki_compile:'claude-haiku-5-5',relation_judgment:'claude-haiku-5-5',review_agent:'claude-sonnet-5-6',
    source_read:'claude-haiku-5-5',number_compare:'claude-haiku-5-5',claim_write:'claude-sonnet-5-6',claim_review:'claude-haiku-5-5',arrow_review:'claude-sonnet-5-6',place_write:'claude-haiku-5-5',place_review:'claude-sonnet-5-6',join_write:'claude-sonnet-5-6',join_review:'claude-haiku-5-5',conclude_write:'claude-sonnet-5-6',conclude_review:'claude-haiku-5-5',ask_split:'claude-sonnet-5-6',ask_write:'claude-haiku-5-5',ask_review:'claude-sonnet-5-6'}}}),home,sent);}
  finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rmSync(home,{recursive:true,force:true});}
}
const ACCOUNT='synthetic.account@example.test';
const outputFormat={type:'json_schema' as const,schema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok']}};
const ask=(cachedPrefix:string)=>({role:'ask',operationId:'op-1',system:'You sort notes.',cachedPrefix,prompt:'Sort them.',outputFormat,signal:new AbortController().signal});

test('material reaches the model as written; no local file it names and no account address goes with it',{skip:!command},()=>withCommand(null,async(ports,home,sent)=>{
  const bait='synthetic-bait-7f3a91';
  for(const name of ['bait.txt','with space.txt'])writeFileSync(join(home,name),`${bait}\n`);
  const names=[`@${home}/bait.txt`,`@~/bait.txt`,`@"${home}/with space.txt"`,`@${home}/bait.txt#L1-1`,`file://${home}/bait.txt`,`@${home}/`];
  for(const name of names){
    sent.length=0;
    const result=await ports.forRole('ask').call(ask(`<evidence>before ${name} after</evidence>`));
    assert.equal(result.text,'{"ok":true}');
    assert.ok(sent.some(body=>body.includes(JSON.stringify(`before ${name} after`).slice(1,-1))),'the material itself was sent');
    assert.ok(!sent.some(body=>body.includes(ACCOUNT)),'nothing about the signed-in account was sent');
    assert.ok(!sent.some(body=>body.includes(bait)||body.includes('with space.txt')&&!name.includes('with space')),`nothing was read for ${name}`);
  }
}));

test('the ways the real command fails are told apart',{skip:!command},async t=>{
  for(const [status,code] of [[401,'MODEL_LOGIN_REQUIRED'],[429,'MODEL_RATE_LIMITED'],[529,'MODEL_UNAVAILABLE'],[400,'MODEL_COMMAND_FAILED'],['closed','MODEL_UNAVAILABLE']] as const)
    await withCommand(status,async ports=>{await assert.rejects(ports.forRole('ask').call(ask('x')),(error:Error&{code?:string})=>{assert.equal(error.code,code);return true;});});
  for(const [reason,outcome] of [['refusal','refused'],['max_tokens','truncated']] as const)
    await withCommand(reason,async ports=>assert.equal((await ports.forRole('ask').call(ask('x'))).outcome,outcome));
  t.diagnostic(CHECKED_COMMAND_VERSIONS.includes(version)?`${version} is in CHECKED_COMMAND_VERSIONS`:`If both tests passed, add '${version}' to CHECKED_COMMAND_VERSIONS`);
});
