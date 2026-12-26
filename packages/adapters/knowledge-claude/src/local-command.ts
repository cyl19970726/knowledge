import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {appendFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {z} from 'zod';
import {ProviderOutputError} from '@commerce/knowledge-application';
import {spendDay} from './ledger.ts';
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
  listPriceUsd:number|null;redactions:number;reason:string|null}

/**
 * Append-only JSONL, one snapshot per line, last line per id wins. Several processes may share one file:
 * a call first writes its own line and then counts the lines up to it, so together they never pass a limit.
 */
export function createLocalCallLedger(file:string){
  appendFileSync(file,'',{mode:0o600});
  const write=(call:LocalCall)=>appendFileSync(file,`${JSON.stringify(call)}\n`,{mode:0o600});
  function calls():LocalCall[]{
    const rows=new Map<string,LocalCall>();
    for(const line of readFileSync(file,'utf8').split('\n'))if(line){const call=JSON.parse(line) as LocalCall;rows.set(call.id,call);}
    return [...rows.values()];
  }
  return {calls,
    /** Returns the call, or the limit it would pass. */
    start(input:Pick<LocalCall,'round'|'role'|'operationId'|'model'>,limits:Pick<LocalClaudeConfig,'callsPerRound'|'callsPerDay'>,now:Date):{call:LocalCall;over:string|null}{
      const call:LocalCall={id:randomUUID(),at:now.toISOString(),day:spendDay(now),...input,state:'started',seconds:null,modelReturned:null,usage:null,listPriceUsd:null,redactions:0,reason:null};
      write(call);
      const rows=calls(),counted=rows.slice(0,rows.findIndex(row=>row.id===call.id)+1).filter(row=>row.state!=='not_run');
      const over=counted.filter(row=>row.day===call.day).length>limits.callsPerDay?`${limits.callsPerDay} calls a day`:
        call.round!==null&&counted.filter(row=>row.round===call.round).length>limits.callsPerRound?`${limits.callsPerRound} calls a round`:null;
      if(over)write({...call,state:'not_run',reason:`limit: ${over}`});
      return {call,over};
    },
    finish:(call:LocalCall,change:Partial<LocalCall>)=>write({...call,...change})};
}

const EFFORT='medium';
const MAX_REPLY_CHARS=10_000_000;
const PAUSE_MS=10*60_000;
/** The command can expand file references in what it is given. `client_composed` below turns that off; this rule holds if it ever stops working. */
const READ_NOTHING=JSON.stringify({permissions:{deny:['Read','Read(//**)']}});
/** Everything else stays out, above all API keys and endpoints that would move the call to another account. */
const PASSED_ENV=['HOME','USER','LOGNAME','PATH','TMPDIR','LANG','LC_ALL','CLAUDE_CONFIG_DIR','HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy'];

type Ended='exit'|'not_started'|'timeout'|'aborted'|'too_large';
function run(command:string,args:string[],options:{stdin:string;cwd:string;seconds:number;signal:AbortSignal}):Promise<{ended:Ended;exitCode:number|null;stdout:string;stderr:string}>{
  return new Promise(resolve=>{
    const env=Object.fromEntries(PASSED_ENV.flatMap(name=>process.env[name]===undefined?[]:[[name,process.env[name]]]));
    // Its own process group, so stopping it also stops anything it started. One retry lets it renew its sign-in; by default it would try ten times.
    const child=spawn(command,args,{cwd:options.cwd,detached:true,stdio:'pipe',env:{...env,CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',CLAUDE_CODE_MAX_RETRIES:'1'}});
    let ended:Ended='exit',stdout='',stderr='';
    const stop=(why:Ended)=>{ended=why;try{process.kill(-child.pid!,'SIGKILL');}catch{/* already gone */}};
    const onAbort=()=>stop('aborted'),timer=setTimeout(()=>stop('timeout'),options.seconds*1000);
    const finish=(exitCode:number|null)=>{clearTimeout(timer);options.signal.removeEventListener('abort',onAbort);resolve({ended,exitCode,stdout,stderr});};
    options.signal.addEventListener('abort',onAbort,{once:true});if(options.signal.aborted)onAbort();
    child.on('error',()=>{ended='not_started';finish(null);});
    child.on('close',finish);
    child.stdout.setEncoding('utf8').on('data',(chunk:string)=>{stdout+=chunk;if(stdout.length>MAX_REPLY_CHARS)stop('too_large');});
    child.stderr.setEncoding('utf8').on('data',(chunk:string)=>{if(stderr.length<1000)stderr+=chunk;});
    child.stdin.on('error',()=>undefined);child.stdin.end(options.stdin);
  });
}

const count=z.number().min(0).catch(0);
const Reply=z.object({is_error:z.boolean(),subtype:z.string().optional(),result:z.string().optional(),structured_output:z.unknown().optional(),
  stop_reason:z.string().nullish(),api_error_status:z.number().nullish(),total_cost_usd:z.number().nullish(),
  modelUsage:z.record(z.string(),z.object({inputTokens:count,outputTokens:count,cacheReadInputTokens:count,cacheCreationInputTokens:count})).default({})});
type Reply=z.infer<typeof Reply>;
const parsed=(line:string):unknown=>{try{return JSON.parse(line);}catch{return undefined;}};
/** The command prints one JSON event per line; the last `result` is its answer. Lines in no such form are its own error text. */
function readReply(stdout:string):{reply:Reply|null;plain:string}{
  const lines=stdout.split('\n').filter(line=>line.trim()),result=lines.map(parsed).filter(event=>(event as {type?:unknown}|null|undefined)?.type==='result').at(-1);
  return {reply:Reply.safeParse(result).data??null,plain:lines.filter(line=>parsed(line)===undefined).join('\n').slice(0,1000)};
}

type StopCode=ConstructorParameters<typeof ProviderOutputError>[0];
/** The command exits 1 and still says `subtype: success` when its sign-in has expired, so the text and status decide. */
function whyFailed(reply:Reply|null,text:string):{code:StopCode;message:string;pause:boolean}{
  const status=reply?.api_error_status??null;
  if(status===401||/\/login\b|not logged in|log in again|authenticat|oauth/i.test(text))
    return {code:'MODEL_LOGIN_REQUIRED',message:'The claude command on this machine must be signed in again by a person',pause:true};
  if(status===429||/(usage|rate|session|weekly) limit|hit your limit/i.test(text))return {code:'MODEL_RATE_LIMITED',message:'The claude command has used up its allowance for now',pause:true};
  if(status!==null&&status>=500)return {code:'MODEL_UNAVAILABLE',message:`The model service answered ${status}`,pause:true};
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
  onRedaction?:(event:{role:string;operationId:string;count:number})=>void;now?:()=>Date}){
  const {config,redactor}=options,ledger=createLocalCallLedger(config.ledgerFile),now=()=>options.now?.()??new Date();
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
          const {call,over}=ledger.start({round,role,operationId:input.operationId,model},config,now());
          if(over)throw stopped('MODEL_CALL_LIMIT_REACHED',`The limit of ${over} is reached`);
          const folder=mkdtempSync(join(tmpdir(),'knowledge-claude-')),empty=join(folder,'empty'),systemFile=join(folder,'system.txt'),began=Date.now();
          const material=[input.cachedPrefix,input.prompt].filter(Boolean).join('\n\n');
          const message=`${JSON.stringify({type:'user',message:{role:'user',content:material},client_composed:true})}\n`;
          let ran:Awaited<ReturnType<typeof run>>;
          try{
            mkdirSync(empty);
            // A file, not an argument: other programs can read arguments, and the redaction rule names the protected names.
            writeFileSync(systemFile,redactor?`${input.system}\n\n${redactor.instruction}`:input.system,{mode:0o600});
            ran=await run(config.command,['-p','--model',model,'--effort',EFFORT,'--tools','','--strict-mcp-config','--setting-sources','','--restricted',
              '--disable-slash-commands','--settings',READ_NOTHING,'--no-session-persistence','--system-prompt-file',systemFile,
              '--input-format','stream-json','--output-format','stream-json','--verbose',
              ...input.outputFormat?['--json-schema',JSON.stringify(input.outputFormat.schema)]:[]],{stdin:message,cwd:empty,seconds:config.secondsPerCall,signal:input.signal});
          }catch{ledger.finish(call,{state:'not_run',reason:'could not be prepared'});throw stopped('MODEL_UNAVAILABLE','The claude command could not be prepared');}
          finally{rmSync(folder,{recursive:true,force:true});}
          const seconds=Math.round((Date.now()-began)/100)/10,{reply,plain}=ran.ended==='exit'?readReply(ran.stdout):{reply:null,plain:''};
          const used=Object.entries(reply?.modelUsage??{}).sort(([,a],[,b])=>b.outputTokens-a.outputTokens);
          const usage=reply?used.reduce<TokenUsage>((sum,[,item])=>({inputTokens:sum.inputTokens+item.inputTokens,outputTokens:sum.outputTokens+item.outputTokens,
            cacheCreationInputTokens:sum.cacheCreationInputTokens+item.cacheCreationInputTokens,cacheReadInputTokens:sum.cacheReadInputTokens+item.cacheReadInputTokens}),NO_TOKENS):null;
          const modelReturned=used.find(([name])=>name.includes(model))?.[0]??used[0]?.[0]??null;
          const record={seconds,modelReturned,usage,listPriceUsd:reply?.total_cost_usd??null};
          const fail=(code:StopCode,message:string,reason:string,counted=true)=>{
            ledger.finish(call,{...record,state:counted?'failed':'not_run',reason:`${code}: ${reason.slice(0,300)}`});
            return stopped(code,message,counted?{usage,modelReturned}:null);
          };
          const pause=(code:StopCode,message:string,reason:string)=>{paused={until:now().getTime()+PAUSE_MS,code,message};return fail(code,message,reason,false);};
          if(ran.ended==='not_started')throw pause('MODEL_UNAVAILABLE','The claude command could not be started','not started');
          if(ran.ended!=='exit'){
            const why=ran.ended==='timeout'?`after ${config.secondsPerCall} seconds`:ran.ended==='aborted'?'by its caller':'because its reply was too large';
            throw fail('MODEL_CALL_STOPPED',`The model call was stopped ${why}`,why);
          }
          if(!reply||reply.is_error||ran.exitCode!==0){
            const why=whyFailed(reply,reply?.result??`${ran.stderr}\n${plain}`);
            // Only the command's own error text is written down; anything else might quote the material.
            const reason=(reply?.is_error?reply.result:ran.stderr)||`exit code ${ran.exitCode}`;
            throw why.pause?pause(why.code,why.message,reason):fail(why.code,why.message,reason);
          }
          // The writer and the reviewer must differ, so an answer from any other model is refused.
          if(!modelReturned?.includes(model))throw fail('MODEL_COMMAND_FAILED',`Asked for ${model}, but ${modelReturned??'an unnamed model'} answered`,`answered by ${modelReturned}`);
          const outcome=reply.stop_reason==='refusal'?'refused':reply.stop_reason==='max_tokens'?'truncated':'completed';
          const raw=!input.outputFormat?reply.result??'':reply.structured_output===undefined?null:JSON.stringify(reply.structured_output);
          if(raw===null&&outcome==='completed')throw fail('PROVIDER_OUTPUT_INVALID','The model did not fill the requested shape','no structured output');
          const {text,count:redactions}=redactor?redactor.redact(raw??'',`${input.system}\n${material}`):{text:raw??'',count:0};
          if(redactions)options.onRedaction?.({role,operationId:input.operationId,count:redactions});
          ledger.finish(call,{...record,state:'done',redactions});
          return {outcome,text,redactions,...free(usage??NO_TOKENS),reservedUsd:0,modelRequested:model,modelReturned,requestId:null,stopReason:reply.stop_reason??null};
        }};
    }};
}
