/**
 * Independent review agent. It authenticates to the knowledge API as its own principal (actor kind "agent"),
 * reads each candidate's cited originals itself in a fresh model context, and either decides the review or
 * escalates it to a person. It has no database access; its spending is recorded in a private JSONL ledger.
 */
import {readFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createKnowledgeClient} from '@commerce/knowledge-client';
import {modelFamily} from '@commerce/knowledge-application';
import type {Capabilities} from '@commerce/knowledge-contracts';
import {createReviewAgent,createClaudeModelPort,createAnthropicTransport,createFileSpendLedger,readApiKeyFile,readClaudeRuntimeConfig,
  readRedactionFile,createRedactor,readLocalClaudeConfig,createLocalClaudePorts,type ReviewAgentClient} from '@commerce/knowledge-claude-adapter';

export function reviewAgentClient(client:ReturnType<typeof createKnowledgeClient>):ReviewAgentClient{
  return {
    pendingReviews:async input=>(await client.reviewQueue({purpose:input.purpose,limit:input.limit,escalated:'exclude',targetKind:'candidate'})).data.items,
    candidateView:async(id,purpose)=>(await client.candidateView(id,purpose)).data,
    async sourceText(ref,purpose){
      const record=(await client.source(ref,purpose)).data;
      return {text:(await client.sourceContent(ref,purpose)).data.content,rightsPolicyRef:record.provenance?.rightsPolicyRef??null};
    },
    async wikiText(ref,purpose){
      const page=(await client.document(ref,purpose)).data;
      return [page.title,page.body,...page.conditions.map(item=>`条件: ${item}`),...page.counterexamples.map(item=>`反例: ${item}`)].join('\n');
    },
    async decide(id,decision,key,purpose){await client.decideReview(id,decision,{idempotencyKey:key,purpose});},
    async escalate(id,escalation,key,purpose){await client.escalateReview(id,escalation,{idempotencyKey:key,purpose});},
  };
}

/**
 * Whether its own model may approve a page is decided by what the principals file says this agent is, so that must be what it runs.
 * Returns what is wrong, or null. Declared as a person or a service, it would pass that gate unasked.
 */
export function wronglyDeclared(actor:Capabilities['actor'],model:string):string|null{
  const family=modelFamily(model);
  if(actor?.kind==='agent'&&actor.model&&family!==null&&modelFamily(actor.model)===family)return null;
  const declared=!actor?'nothing':actor.kind!=='agent'?`a ${actor.kind}`:actor.model?`an agent running ${actor.model}`:'an agent without a model';
  return `The principals file declares this review agent as ${declared}, but it runs ${model}. Correct its actor there and restart the API; nothing was reviewed`;
}
function readPrivateToken(path:string){
  if((statSync(path).mode&0o077)!==0)throw new Error('Review agent token file must not be readable by group or others (chmod 600)');
  const token=readFileSync(path,'utf8').trim();if(!token)throw new Error('Review agent token file is empty');return token;
}
/** The agent reuses the Claude settings format under its own prefix, so it can run a different model and its own caps. */
export function reviewAgentEnv(env:Record<string,string|undefined>){
  const prefixed=Object.fromEntries(Object.entries(env).filter(([key])=>key.startsWith('KNOWLEDGE_REVIEW_AGENT_CLAUDE_'))
    .map(([key,value])=>[key.replace('KNOWLEDGE_REVIEW_AGENT_CLAUDE_','KNOWLEDGE_CLAUDE_'),value]));
  const shared={...prefixed,KNOWLEDGE_MODEL_DISCLOSURE_RIGHTS_POLICY_IDS:env.KNOWLEDGE_MODEL_DISCLOSURE_RIGHTS_POLICY_IDS,
    KNOWLEDGE_MODEL_DISCLOSURE_WIKI:env.KNOWLEDGE_MODEL_DISCLOSURE_WIKI,KNOWLEDGE_MODEL_REDACTION_FILE:env.KNOWLEDGE_MODEL_REDACTION_FILE,
    KNOWLEDGE_REVIEW_SAME_MODEL_SPACES:env.KNOWLEDGE_REVIEW_SAME_MODEL_SPACES};
  let claude,local;
  try{local=readLocalClaudeConfig(shared,env.KNOWLEDGE_REVIEW_AGENT_SPACE_ID?.trim()?[env.KNOWLEDGE_REVIEW_AGENT_SPACE_ID.trim()]:[]);claude=local?undefined:readClaudeRuntimeConfig({...shared,KNOWLEDGE_CLAUDE_ENABLED:'1'})!;}
  catch(error){throw new Error((error instanceof Error?error.message:'Invalid review agent model settings').replaceAll('KNOWLEDGE_CLAUDE_','KNOWLEDGE_REVIEW_AGENT_CLAUDE_'));}
  const required=(name:string)=>{const value=env[name]?.trim();if(!value)throw new Error(`${name} is required`);return value;};
  return {claude,local,settings:(local??claude)!,baseUrl:required('KNOWLEDGE_REVIEW_AGENT_API_URL'),tokenFile:required('KNOWLEDGE_REVIEW_AGENT_TOKEN_FILE'),
    projectId:required('KNOWLEDGE_API_PROJECT_ID'),spaceId:required('KNOWLEDGE_REVIEW_AGENT_SPACE_ID'),
    purpose:env.KNOWLEDGE_REVIEW_AGENT_PURPOSE?.trim()||'exploration_reading',spendFile:local?null:required('KNOWLEDGE_REVIEW_AGENT_SPEND_FILE'),
    intervalSeconds:Number(env.KNOWLEDGE_REVIEW_AGENT_INTERVAL_SECONDS??'60')};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const config=reviewAgentEnv(process.env),once=process.argv.includes('--once');
  const client=createKnowledgeClient({baseUrl:config.baseUrl,scope:{projectId:config.projectId,spaceId:config.spaceId},
    headers:{Authorization:`Bearer ${readPrivateToken(config.tokenFile)}`}});
  const {claude,local,settings}=config,redactor=settings.redactionFile?createRedactor(readRedactionFile(settings.redactionFile)):undefined;
  const onRedaction=(event:{count:number;operationId:string})=>{process.stdout.write(`${JSON.stringify({redaction:event.count,ticketId:event.operationId})}\n`);};
  const port=local?createLocalClaudePorts({config:local.local,redactor,onRedaction}).forRole('review_agent'):
    createClaudeModelPort({transport:createAnthropicTransport({apiKey:readApiKeyFile(claude!.apiKeyFile)}),ledger:createFileSpendLedger(config.spendFile!),config:claude!.model,redactor,onRedaction});
  const agent=createReviewAgent({client:reviewAgentClient(client),port,purpose:config.purpose,disclosure:settings.disclosure,redactor});
  process.stdout.write(`Review agent: model=${port.config.model} redaction=${redactor?'on':'off'} ${claude?`perCallUsd=${claude.model.maxCallUsd} dailyUsd=${claude.model.dailyCapUsd}`:`callsPerDay=${local!.local.callsPerDay}`}\n`);
  for(;;){
    try{
      // Before every pass, because the file may change while this process runs.
      const wrong=wronglyDeclared((await client.capabilities({includeActor:true,purpose:config.purpose})).data.actor,port.config.model);
      if(wrong){process.stderr.write(`${wrong}\n`);process.exitCode=1;break;}
      for(const result of await agent.runOnce())process.stdout.write(`${JSON.stringify({ticketId:result.ticketId,action:result.action,note:result.note})}\n`);}
    catch(error){process.stderr.write(`Review pass failed: ${error instanceof Error?error.message:'unknown error'}\n`);}
    if(once)break;
    await new Promise(done=>setTimeout(done,Math.max(10,config.intervalSeconds)*1000));
  }
}
