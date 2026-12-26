import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type ServerResponse} from 'node:http';
import {chmodSync,mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalClaudePorts} from '../src/index.ts';

/**
 * Runs the real command, but against a stand-in server on this machine: no model, no sign-in, no key.
 * Off by default. Run it after every upgrade of the command: KNOWLEDGE_TEST_CLAUDE_COMMAND=<its path>.
 */
const command=process.env.KNOWLEDGE_TEST_CLAUDE_COMMAND;

const send=(res:ServerResponse,model:string,block:object,delta:object,stop:string)=>{
  res.writeHead(200,{'content-type':'text/event-stream'});
  for(const event of [
    {type:'message_start',message:{id:'msg_1',type:'message',role:'assistant',model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:9,output_tokens:1}}},
    {type:'content_block_start',index:0,content_block:block},{type:'content_block_delta',index:0,delta},{type:'content_block_stop',index:0},
    {type:'message_delta',delta:{stop_reason:stop,stop_sequence:null},usage:{output_tokens:5}},{type:'message_stop'}])res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
};
async function withCommand(status:number|null,work:(ports:ReturnType<typeof createLocalClaudePorts>,home:string,sent:string[])=>Promise<void>){
  const home=realpathSync(mkdtempSync(join(tmpdir(),'real-claude-'))),sent:string[]=[];mkdirSync(join(home,'settings'));
  const server=createServer((req,res)=>{let raw='';req.on('data',chunk=>{raw+=chunk;}).on('end',()=>{
    if(!req.url?.startsWith('/v1/messages')){res.writeHead(404).end('{}');return;}
    sent.push(raw);
    if(status){res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify({type:'error',error:{type:'synthetic',message:'synthetic'}}));return;}
    const body=JSON.parse(raw) as {model:string;tools?:{name:string}[]},tool=body.tools?.find(item=>/structured/i.test(item.name));
    if(tool&&!raw.includes('"tool_result"'))send(res,body.model,{type:'tool_use',id:'toolu_1',name:tool.name,input:{}},{type:'input_json_delta',partial_json:'{"ok":true}'},'tool_use');
    else send(res,body.model,{type:'text',text:''},{type:'text_delta',text:'done'},'end_turn');
  });});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const wrapper=join(home,'claude');
  writeFileSync(wrapper,`#!/bin/sh\nexec env HOME='${home}' CLAUDE_CONFIG_DIR='${home}/settings' ANTHROPIC_BASE_URL='http://127.0.0.1:${address.port}' ANTHROPIC_API_KEY=synthetic-not-a-key '${command}' "$@"\n`);
  chmodSync(wrapper,0o755);
  try{await work(createLocalClaudePorts({config:{command:wrapper,ledgerFile:join(home,'calls.jsonl'),callsPerRound:40,callsPerDay:200,secondsPerCall:60,
    models:{ask:'haiku',source_plan:'haiku',wiki_compile:'haiku',relation_judgment:'haiku',review_agent:'sonnet'}}}),home,sent);}
  finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rmSync(home,{recursive:true,force:true});}
}
const outputFormat={type:'json_schema' as const,schema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok']}};
const ask=(cachedPrefix:string)=>({role:'ask',operationId:'op-1',system:'You sort notes.',cachedPrefix,prompt:'Sort them.',outputFormat,signal:new AbortController().signal});

test('material reaches the model as written, and no local file it names goes with it',{skip:!command},()=>withCommand(null,async(ports,home,sent)=>{
  const bait='synthetic-bait-7f3a91';
  for(const name of ['bait.txt','with space.txt'])writeFileSync(join(home,name),`${bait}\n`);
  const names=[`@${home}/bait.txt`,`@~/bait.txt`,`@"${home}/with space.txt"`,`@${home}/bait.txt#L1-1`,`file://${home}/bait.txt`,`@${home}/`];
  for(const name of names){
    sent.length=0;
    const result=await ports.forRole('ask').call(ask(`<evidence>before ${name} after</evidence>`));
    assert.equal(result.text,'{"ok":true}');
    assert.ok(sent.some(body=>body.includes(JSON.stringify(`before ${name} after`).slice(1,-1))),'the material itself was sent');
    assert.ok(!sent.some(body=>body.includes(bait)||body.includes('with space.txt')&&!name.includes('with space')),`nothing was read for ${name}`);
  }
}));

test('the ways the real command fails are told apart',{skip:!command},async()=>{
  for(const [status,code] of [[401,'MODEL_LOGIN_REQUIRED'],[429,'MODEL_RATE_LIMITED'],[529,'MODEL_UNAVAILABLE'],[400,'MODEL_COMMAND_FAILED']] as const)
    await withCommand(status,async ports=>{await assert.rejects(ports.forRole('ask').call(ask('x')),(error:Error&{code?:string})=>{assert.equal(error.code,code);return true;});});
});
