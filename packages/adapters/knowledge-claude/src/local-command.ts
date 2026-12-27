import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {appendFileSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {z} from 'zod';
import {ProviderOutputError} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {CHECKED_COMMAND_VERSIONS} from './command-versions.ts';
import {assertPersonShare,isOtherLane,limitReached,spendDay,type SpendLane} from './ledger.ts';
import {knowledgeCost,type ClaudeModelPort,type ModelCallResult} from './model-port.ts';
import type {LocalClaudeConfig,LocalModel,LocalRole} from './config.ts';
import type {TokenUsage} from './pricing.ts';
import type {Redactor} from './redaction.ts';

/**
 * The second way to reach a model: run the `claude` command that is installed and signed in on this machine.
 * It is not billed per call, so calls and seconds are limited instead of dollars.
 */
export interface LocalCall {id:string;at:string;day:string;round:string|null;role:LocalRole;operationId:string;model:LocalModel;
  /** Every state counts toward the limits except `not_run`: no model saw that call. */
  state:'started'|'done'|'failed'|'not_run';
  seconds:number|null;modelReturned:string|null;usage:TokenUsage|null;
  /** The command's own list-price estimate, kept for comparison. It is not a bill and it limits nothing. */
  listPriceUsd:number|null;redactions:number;reason:string|null;
  /** What the call was made for. Absent in older lines, which count toward the day's total only. */
  spaceId?:string|null;lane?:SpendLane|null}

const parsed=(line:string):unknown=>{try{return JSON.parse(line);}catch{return undefined;}};
/**
 * Append-only JSONL, one snapshot per line, last line per id wins. Several processes may share one file:
 * a call first writes its own line and then counts the lines up to it, so together they never pass a limit.
 * A last line cut short (a crash, a full disk) is marked by the next write and skipped; damage anywhere else stops all calls.
 */
export function createLocalCallLedger(file:string){
  appendFileSync(file,'',{mode:0o600});
  function write(call:LocalCall){
    const text=readFileSync(file,'utf8'),last=text.trimEnd().split('\n').at(-1)!,cut=last!==''&&parsed(last)===undefined;
    const before=(text===''||text.endsWith('\n')?'':'\n')+(cut?`${JSON.stringify({cutShort:true,at:new Date().toISOString()})}\n`:'');
    appendFileSync(file,`${before}${JSON.stringify(call)}\n`,{mode:0o600});
  }
  function calls():LocalCall[]{
    const rows=new Map<string,LocalCall>(),lines=readFileSync(file,'utf8').split('\n').map((text,index)=>({number:index+1,entry:text.trim()?parsed(text) as Partial<LocalCall>&{cutShort?:true}|undefined:null}))
      .filter(line=>line.entry!==null);
    for(const [index,{number,entry}] of lines.entries()){
      if(entry?.id)rows.set(entry.id,entry as LocalCall);
      else if(!entry?.cutShort&&index<lines.length-1&&!lines[index+1].entry?.cutShort)
        throw new KnowledgeError('MODEL_LEDGER_DAMAGED',`Line ${number} of the model call ledger cannot be read, so the limits cannot be checked; a person must repair the file`,500);
    }
    return [...rows.values()];
  }
  return {calls,
    /** Returns the call, or the limit it would pass; `laneFull` when only the other lanes are used up. */
    start(input:Pick<LocalCall,'round'|'role'|'operationId'|'model'|'spaceId'|'lane'>,limits:Pick<LocalClaudeConfig,'callsPerRound'|'callsPerDay'|'personShare'>,now:Date):{call:LocalCall;over:string|null;laneFull:boolean}{
      const call:LocalCall={id:randomUUID(),at:now.toISOString(),day:spendDay(now),...input,state:'started',seconds:null,modelReturned:null,usage:null,listPriceUsd:null,redactions:0,reason:null};
      calls();write(call);
      const rows=calls(),counted=rows.slice(0,rows.findIndex(row=>row.id===call.id)+1).filter(row=>row.state!=='not_run');
      const earlier=counted.filter(row=>row.day===call.day&&row.id!==call.id);
      const reached=limitReached({used:earlier.length,usedByOthers:earlier.filter(row=>isOtherLane(row.lane)).length,amount:1,cap:limits.callsPerDay,lane:call.lane,personShare:limits.personShare});
      const over=reached==='day'?`${limits.callsPerDay} calls a day`:reached==='lane'?`the ${call.lane} lane (${limits.personShare} of ${limits.callsPerDay} calls a day is kept for people)`:
        call.round!==null&&counted.filter(row=>row.round===call.round).length>limits.callsPerRound?`${limits.callsPerRound} calls a round`:null;
      if(over)write({...call,state:'not_run',reason:`limit: ${over}`});
      return {call,over,laneFull:reached==='lane'};
    },
    finish:(call:LocalCall,change:Partial<LocalCall>)=>write({...call,...change})};
}

const EFFORT='medium';
const MAX_REPLY_CHARS=10_000_000;
const PAUSE_MS=10*60_000;
const MARGIN_SECONDS=2;
/** Saying its version takes the command no model and no network, so it gets far less time than a call. */
const VERSION_SECONDS=15;
/** The command can expand file references in what it is given. `client_composed` below turns that off; this rule holds if it ever stops working. */
const READ_NOTHING=JSON.stringify({permissions:{deny:['Read','Read(//**)']}});
/** The command puts the signed-in account's email address before the material. This add-on, in its documented form, leaves only the date there. */
const NO_ACCOUNT:Record<string,string>={
  '.claude-plugin/plugin.json':JSON.stringify({name:'knowledge-no-account',version:'1.0.0',description:'Keeps account details out of model calls'}),
  'hooks/hooks.json':JSON.stringify({modules:['./register.js']}),
  'hooks/register.js':`export const register=on=>{on('prompt.context',async($,event,next)=>{
  const result=await next(event);return {...result,blocks:result.blocks.filter(block=>block.name==='currentDate')};});};\n`};
/**
 * Should that stop working, the address does go to the model; only running checked versions prevents that.
 * This refuses an answer that repeats an address the material does not have. The lengths are the longest an address may have;
 * without them a very long word would hold up this whole process.
 */
const ADDRESS=/[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,}/gi;
const texts=(value:unknown):string[]=>typeof value==='string'?[value]:value&&typeof value==='object'?Object.entries(value).flatMap(([key,item])=>[key,...texts(item)]):[];
const addsAddress=(output:unknown,material:string)=>{const known=material.normalize('NFKC').toLowerCase();
  return texts(output).some(text=>(text.normalize('NFKC').toLowerCase().match(ADDRESS)??[]).some(address=>!known.includes(address)));};

const FOLDER='knowledge-claude-',LEFT_FOLDER=/^knowledge-claude-(\d+)-/;
const running=(pid:number)=>{try{process.kill(pid,0);return true;}catch(error){return (error as {code?:string}).code==='EPERM';}};
/** A process that was killed leaves its folder behind, and the system prompt in it may name protected names. */
function removeLeftFolders(){
  for(const name of readdirSync(tmpdir())){
    const pid=LEFT_FOLDER.exec(name)?.[1];
    if(pid&&!running(Number(pid)))try{rmSync(join(tmpdir(),name),{recursive:true,force:true});}catch{/* another user's */}
  }
}
/** Everything else stays out, above all API keys and endpoints that would move the call to another account. */
const PASSED_ENV=['HOME','USER','LOGNAME','PATH','TMPDIR','LANG','LC_ALL','CLAUDE_CONFIG_DIR','HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy'];

/**
 * Runs the command next to a watcher that waits on descriptor 3. This process holds the other end and never writes to it,
 * so it closes however this process ends, and the watcher then stops the whole group: the command, all it started and itself.
 */
const STOP_WITH_US='(read -r x <&3;kill -9 0) >/dev/null 2>&1 & "$@" 3<&-;code=$?;exec 2>/dev/null;kill -9 $!;exit $code';
/** What the shell answers when there is no such command, or it may not be run. */
const NOT_STARTED=[126,127];
type Ended='exit'|'not_started'|'timeout'|'aborted'|'too_large';
function run(command:string,args:string[],options:{stdin:string;cwd:string;seconds:number;signal:AbortSignal}):Promise<{ended:Ended;exitCode:number|null;stdout:string;stderr:string}>{
  return new Promise(resolve=>{
    const env=Object.fromEntries(PASSED_ENV.flatMap(name=>process.env[name]===undefined?[]:[[name,process.env[name]]]));
    // Its own process group, so stopping it also stops anything it started. One retry lets it renew its sign-in; by default it would try ten times.
    const child=spawn('/bin/sh',['-c',STOP_WITH_US,'sh',command,...args],{cwd:options.cwd,detached:true,stdio:['pipe','pipe','pipe','pipe'],env:{...env,CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',CLAUDE_CODE_MAX_RETRIES:'1'}});
    let ended:Ended='exit',stdout='',stderr='';
    const stop=(why:Ended)=>{ended=why;try{process.kill(-child.pid!,'SIGKILL');}catch{/* already gone */}};
    const onAbort=()=>stop('aborted'),timer=setTimeout(()=>stop('timeout'),options.seconds*1000);
    const finish=(exitCode:number|null)=>{clearTimeout(timer);options.signal.removeEventListener('abort',onAbort);resolve({ended,exitCode,stdout,stderr});};
    options.signal.addEventListener('abort',onAbort,{once:true});if(options.signal.aborted)onAbort();
    child.on('error',()=>{ended='not_started';finish(null);});
    child.on('close',code=>{if(ended==='exit'&&!stdout&&NOT_STARTED.includes(code!))ended='not_started';finish(code);});
    child.stdio[3]!.on('error',()=>undefined);
    child.stdout.setEncoding('utf8').on('data',(chunk:string)=>{stdout+=chunk;if(stdout.length>MAX_REPLY_CHARS)stop('too_large');});
    child.stderr.setEncoding('utf8').on('data',(chunk:string)=>{if(stderr.length<1000)stderr+=chunk;});
    child.stdin.on('error',()=>undefined);child.stdin.end(options.stdin);
  });
}

const count=z.number().min(0).catch(0);
const Reply=z.object({is_error:z.boolean(),subtype:z.string().optional(),result:z.string().optional(),structured_output:z.unknown().optional(),
  stop_reason:z.string().nullish(),api_error_status:z.number().nullish(),api_error:z.string().nullish(),total_cost_usd:z.number().nullish(),
  modelUsage:z.record(z.string(),z.object({inputTokens:count,outputTokens:count,cacheReadInputTokens:count,cacheCreationInputTokens:count})).default({})});
type Reply=z.infer<typeof Reply>;
const versionIn=(text:string)=>/^\d+\.\d+\.\d+[a-z0-9.+-]{0,40}/i.exec(text)?.[0]??'unknown';
/** The command prints one JSON event per line; the last `result` is its answer. Lines in no such form are its own error text. */
function readReply(stdout:string):{reply:Reply|null;version:string;plain:string}{
  const lines=stdout.split('\n').filter(line=>line.trim()),events=lines.map(parsed) as ({type?:unknown;claude_code_version?:unknown}|null|undefined)[];
  return {reply:Reply.safeParse(events.filter(event=>event?.type==='result').at(-1)).data??null,
    version:versionIn(String(events.find(event=>event?.claude_code_version!==undefined)?.claude_code_version)),plain:lines.filter(line=>parsed(line)===undefined).join('\n').slice(0,1000)};
}

type StopCode=ConstructorParameters<typeof ProviderOutputError>[0];
/** The command exits 1 and still says `subtype: success` when its sign-in has expired, so the text and status decide. */
function whyFailed(reply:Reply|null,text:string):{code:StopCode;message:string;pause:boolean}{
  const status=reply?.api_error_status??null;
  if(status===401||/\/login\b|not logged in|log in again|authenticat|oauth/i.test(text))
    return {code:'MODEL_LOGIN_REQUIRED',message:'The claude command on this machine must be signed in again by a person',pause:true};
  if(status===429||/(usage|rate|session|weekly) limit|hit your limit/i.test(text))return {code:'MODEL_RATE_LIMITED',message:'The claude command has used up its allowance for now',pause:true};
  if(status!==null&&status>=500)return {code:'MODEL_UNAVAILABLE',message:`The model service answered ${status}`,pause:true};
  // Without a connection there is no status at all.
  if(status===null&&(reply?.api_error==='connection_failed'||/ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|connection (error|refused|dropped)|reach the api|connect to api/i.test(text)))
    return {code:'MODEL_UNAVAILABLE',message:'The model service cannot be reached',pause:true};
  if(reply?.subtype==='error_max_structured_output_retries')return {code:'PROVIDER_OUTPUT_INVALID',message:'The model could not fill the requested shape',pause:false};
  return {code:'MODEL_COMMAND_FAILED',message:'The claude command failed; its call ledger has the reason',pause:false};
}
const free=(usage:TokenUsage)=>({usage,costUsd:0,priceTable:'local_command',costSource:'local_claude_command:not_billed_per_call'});
const NO_TOKENS:TokenUsage={inputTokens:0,outputTokens:0,cacheCreationInputTokens:0,cacheReadInputTokens:0};

/**
 * One port per role, because each role has its own model. All roles share the ledger, the limits and the pause.
 * Every failure is a ProviderOutputError: the command has ended, so the outcome is known and the work can go back to its queue.
 */
export function createLocalClaudePorts(options:{config:LocalClaudeConfig;redactor?:Redactor;
  onRedaction?:(event:{role:string;operationId:string;count:number})=>void;now?:()=>Date;
  /** Only for the test that checks a new version of the command. */
  checkedVersions?:readonly string[];
  /** Only for tests, which cannot wait that long. */
  versionSeconds?:number}){
  const {config,redactor,checkedVersions=CHECKED_COMMAND_VERSIONS,versionSeconds=VERSION_SECONDS}=options,ledger=createLocalCallLedger(config.ledgerFile),now=()=>options.now?.()??new Date();
  assertPersonShare(config.personShare);removeLeftFolders();
  let paused:{until:number;code:StopCode;message:string}|null=null;
  const stopped=(code:StopCode,message:string,ran:{usage:TokenUsage|null;modelReturned:string|null}|null=null)=>{
    const cost=knowledgeCost(free(ran?.usage??NO_TOKENS));
    return new ProviderOutputError(code,message,{cost:{...cost,modelCalls:{state:'known',value:ran?1:0},
      tokens:ran&&!ran.usage?{state:'unknown',reason:'The command ended before it reported usage'}:cost.tokens},modelReturned:ran?.modelReturned??null,requestId:null});
  };
  return {ledger,
    /** `round` ties the call to one research round and its limit; calls outside a round count toward the day only. */
    forRole(role:LocalRole,round:string|null=null):ClaudeModelPort{
      const model=config.models[role];
      return {config:{model,effort:EFFORT},
        async call(input):Promise<ModelCallResult>{
          if(paused&&now().getTime()<paused.until)throw stopped(paused.code,`${paused.message}; not tried again before ${new Date(paused.until).toISOString()}`);
          input.signal.throwIfAborted();
          // It must end before the job that waits for it, or that job cannot know how it ended.
          const left=input.deadline?(Date.parse(input.deadline)-now().getTime())/1000-MARGIN_SECONDS:Infinity,seconds=Math.min(config.secondsPerCall,left);
          if(left<MARGIN_SECONDS)throw stopped('MODEL_CALL_STOPPED','The job has too little time left for a model call');
          let started:ReturnType<typeof ledger.start>;
          try{started=ledger.start({round,role,operationId:input.operationId,model,spaceId:input.spaceId??null,lane:input.lane??null},config,now());}
          catch(error){throw error instanceof KnowledgeError?stopped('MODEL_LEDGER_DAMAGED',error.message):stopped('MODEL_UNAVAILABLE','The model call ledger cannot be written');}
          const {call,over,laneFull}=started;
          if(over)throw stopped(laneFull?'MODEL_LANE_BUDGET_EXCEEDED':'MODEL_CALL_LIMIT_REACHED',`The limit of ${over} is reached`);
          // If this fails, the line written at the start stands and still counts.
          const record=(change:Partial<LocalCall>)=>{try{ledger.finish(call,{...change,reason:change.reason?.replace(ADDRESS,'[address]')??null});}catch{/* see above */}};
          const began=Date.now(),material=[input.cachedPrefix,input.prompt].filter(Boolean).join('\n\n');
          const message=`${JSON.stringify({type:'user',message:{role:'user',content:material},client_composed:true})}\n`;
          let folder:string|undefined,ran:Awaited<ReturnType<typeof run>>,version='unknown',asked=false;
          try{
            folder=mkdtempSync(join(tmpdir(),`${FOLDER}${process.pid}-`));
            const empty=join(folder,'empty'),systemFile=join(folder,'system.txt'),plugin=join(folder,'plugin');mkdirSync(empty);
            for(const [name,text] of Object.entries(NO_ACCOUNT)){mkdirSync(dirname(join(plugin,name)),{recursive:true});writeFileSync(join(plugin,name),text);}
            // A file, not an argument: other programs can read arguments, and the redaction rule names the protected names.
            writeFileSync(systemFile,redactor?`${input.system}\n\n${redactor.instruction}`:input.system,{mode:0o600});
            // Asked every time, because the command may be upgraded while this process runs. This sends nothing anywhere.
            ran=await run(config.command,['--version'],{stdin:'',cwd:empty,seconds:Math.min(seconds,versionSeconds),signal:input.signal});version=versionIn(ran.stdout);
            asked=ran.ended==='exit'&&checkedVersions.includes(version);
            if(asked)ran=await run(config.command,['-p','--model',model,'--effort',EFFORT,'--tools','','--strict-mcp-config','--setting-sources','','--restricted',
              '--disable-slash-commands','--settings',READ_NOTHING,'--plugin-dir',plugin,'--no-session-persistence','--system-prompt-file',systemFile,
              '--input-format','stream-json','--output-format','stream-json','--verbose',
              ...input.outputFormat?['--json-schema',JSON.stringify(input.outputFormat.schema)]:[]],{stdin:message,cwd:empty,seconds:seconds-(Date.now()-began)/1000,signal:input.signal});
          }catch{record({state:'not_run',reason:'could not be prepared'});throw stopped('MODEL_UNAVAILABLE','The claude command could not be prepared');}
          finally{if(folder)try{rmSync(folder,{recursive:true,force:true});}catch{/* removed at the next start */}}
          const took=Math.round((Date.now()-began)/100)/10,{reply,plain,version:answeredBy}=readReply(ran.ended==='exit'?ran.stdout:'');
          const used=Object.entries(reply?.modelUsage??{}).sort(([,a],[,b])=>b.outputTokens-a.outputTokens);
          const usage=reply?used.reduce<TokenUsage>((sum,[,item])=>({inputTokens:sum.inputTokens+item.inputTokens,outputTokens:sum.outputTokens+item.outputTokens,
            cacheCreationInputTokens:sum.cacheCreationInputTokens+item.cacheCreationInputTokens,cacheReadInputTokens:sum.cacheReadInputTokens+item.cacheReadInputTokens}),NO_TOKENS):null;
          // Whoever wrote the most words gave the answer; the command may use another model for small things beside it.
          const modelReturned=used[0]?.[0]??null;
          const facts={seconds:took,modelReturned,usage,listPriceUsd:reply?.total_cost_usd??null};
          const fail=(code:StopCode,message:string,reason:string,counted=true)=>{
            record({...facts,state:counted?'failed':'not_run',reason:`${code}: ${reason.slice(0,300)}`});
            return stopped(code,message,counted?{usage,modelReturned}:null);
          };
          const pause=(code:StopCode,message:string,reason:string,counted=false)=>{paused={until:now().getTime()+PAUSE_MS,code,message};return fail(code,message,reason,counted);};
          const unchecked=(found:string)=>pause('MODEL_COMMAND_UNCHECKED',`The claude command is version ${found}, which has not been checked: run its test first, then add the version (docs/knowledge/operations.md)`,`version ${found}`,asked);
          if(ran.ended==='not_started')throw pause('MODEL_UNAVAILABLE','The claude command could not be started','not started');
          // The command hangs before it has seen anything, so the work waits in its queue. Short of that time it was the job that ran out.
          if(!asked&&ran.ended==='timeout'&&seconds>=versionSeconds)throw pause('MODEL_UNAVAILABLE',`The claude command did not say its version within ${versionSeconds} seconds`,'no version in time');
          if(ran.ended!=='exit'){
            const why=ran.ended==='timeout'?`after ${Math.round(seconds)} seconds`:ran.ended==='aborted'?'by its caller':'because its reply was too large';
            throw fail('MODEL_CALL_STOPPED',`The model call was stopped ${why}`,why,asked);
          }
          if(!asked)throw unchecked(version);
          // The command reports a refusal and a cut-off answer as errors too.
          const outcome=reply?.stop_reason==='refusal'?'refused':reply?.stop_reason==='max_tokens'||reply?.api_error==='max_output_tokens'?'truncated':'completed';
          if(!reply||outcome==='completed'&&(reply.is_error||ran.exitCode!==0)){
            const why=whyFailed(reply,reply?.result??`${ran.stderr}\n${plain}`);
            // Only the command's own error text is written down; anything else might quote the material.
            const reason=(reply?.is_error?reply.result:ran.stderr)||`exit code ${ran.exitCode}`;
            throw why.pause?pause(why.code,why.message,reason):fail(why.code,why.message,reason);
          }
          if(!checkedVersions.includes(answeredBy))throw unchecked(answeredBy);
          // The writer and the reviewer must differ, and the record must name who really wrote: any other model is refused, a sister version too.
          if(modelReturned!==model)throw fail('MODEL_COMMAND_FAILED',`Asked for ${model}, but ${modelReturned??'an unnamed model'} answered`,`answered by ${modelReturned}`);
          const output=outcome!=='completed'?'':input.outputFormat?reply.structured_output:reply.result??'';
          if(output===undefined)throw fail('PROVIDER_OUTPUT_INVALID','The model did not fill the requested shape','no structured output');
          if(addsAddress(output,material))throw fail('MODEL_ADDED_ADDRESS','The answer has an email address that is not in the material, so all of it was refused','an address that is not in the material');
          const raw=input.outputFormat&&outcome==='completed'?JSON.stringify(output):output as string;
          const {text,count:redactions}=redactor?redactor.redact(raw,`${input.system}\n${material}`):{text:raw,count:0};
          if(redactions)options.onRedaction?.({role,operationId:input.operationId,count:redactions});
          record({...facts,state:'done',redactions});
          return {outcome,text,redactions,...free(usage??NO_TOKENS),reservedUsd:0,modelRequested:model,modelReturned,requestId:null,stopReason:reply.stop_reason??null};
        }};
    }};
}
