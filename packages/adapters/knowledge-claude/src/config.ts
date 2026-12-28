import {isAbsolute} from 'node:path';
import type {Effort,ClaudeModelConfig} from './model-port.ts';
import type {ModelDisclosurePolicy} from './disclosure.ts';
import {supportedModels} from './pricing.ts';

export const CLAUDE_ROLES=['ask','source_plan','wiki_compile','relation_judgment','model_call'] as const;
export type ClaudeRole=typeof CLAUDE_ROLES[number];
export interface ClaudeRuntimeConfig {apiKeyFile:string;model:ClaudeModelConfig;roles:ReadonlySet<ClaudeRole>;disclosure:ModelDisclosurePolicy;redactionFile:string|null}

const list=(value:string|undefined)=>value?.split(',').map(item=>item.trim()).filter(Boolean)??[];
function usd(env:Record<string,string|undefined>,name:string):number{
  const raw=env[name];
  if(!raw?.trim())throw new Error(`${name} is required when Claude providers are enabled`);
  if(!/^\d+(\.\d{1,6})?$/.test(raw.trim()))throw new Error(`${name} must be a plain USD amount`);
  return Number(raw);
}
/** What may be sent to a model, and which names may not come back. The same rules hold for both ways of calling one. */
function readSharingRules(env:Record<string,string|undefined>):Pick<ClaudeRuntimeConfig,'disclosure'|'redactionFile'>{
  const wiki=env.KNOWLEDGE_MODEL_DISCLOSURE_WIKI;
  if(wiki!==undefined&&!['0','1'].includes(wiki))throw new Error('KNOWLEDGE_MODEL_DISCLOSURE_WIKI must be 0 or 1');
  return {disclosure:{rightsPolicyIds:list(env.KNOWLEDGE_MODEL_DISCLOSURE_RIGHTS_POLICY_IDS),allowWikiPages:wiki==='1'},
    redactionFile:env.KNOWLEDGE_MODEL_REDACTION_FILE?.trim()||null};
}
/** Off unless explicitly enabled; spending caps have no defaults. */
export function readClaudeRuntimeConfig(env:Record<string,string|undefined>):ClaudeRuntimeConfig|undefined{
  const flag=env.KNOWLEDGE_CLAUDE_ENABLED;
  if(flag===undefined||flag==='0')return undefined;
  if(flag!=='1')throw new Error('KNOWLEDGE_CLAUDE_ENABLED must be 0 or 1');
  const apiKeyFile=env.KNOWLEDGE_CLAUDE_API_KEY_FILE?.trim();
  if(!apiKeyFile)throw new Error('KNOWLEDGE_CLAUDE_API_KEY_FILE is required; the key itself is never read from the environment');
  const model=env.KNOWLEDGE_CLAUDE_MODEL?.trim()||'claude-opus-5-5';
  if(!supportedModels().includes(model))throw new Error(`KNOWLEDGE_CLAUDE_MODEL must be one of ${supportedModels().join(', ')}`);
  const effort=(env.KNOWLEDGE_CLAUDE_EFFORT?.trim()||'high') as Effort;
  const maxOutputTokens=Number(env.KNOWLEDGE_CLAUDE_MAX_OUTPUT_TOKENS??'32000');
  const roleNames=list(env.KNOWLEDGE_CLAUDE_ROLES);
  const unknown=roleNames.filter(role=>!(CLAUDE_ROLES as readonly string[]).includes(role));
  if(unknown.length)throw new Error(`Unknown KNOWLEDGE_CLAUDE_ROLES: ${unknown.join(', ')}`);
  return {apiKeyFile,
    model:{model,effort,maxCallUsd:usd(env,'KNOWLEDGE_CLAUDE_MAX_CALL_USD'),dailyCapUsd:usd(env,'KNOWLEDGE_CLAUDE_DAILY_USD'),maxOutputTokens},
    roles:new Set((roleNames.length?roleNames:CLAUDE_ROLES) as ClaudeRole[]),
    ...readSharingRules(env)};
}

/** Jobs the local `claude` command may do. The generic model-call route stays on the API, where its money cap means something. */
export const LOCAL_ROLES=['ask','source_plan','wiki_compile','relation_judgment','review_agent','source_read','claim_write','number_compare','claim_review','arrow_review','place_write','place_review','join_write','join_review','conclude_write','conclude_review','ask_split','ask_write','ask_review'] as const;
export type LocalRole=typeof LOCAL_ROLES[number];
/** Off until somebody names them: no real model has been tried on answering from the library yet. */
const ONLY_IF_NAMED:readonly LocalRole[]=['ask_split','ask_write','ask_review'];
/** Full names only: a short one moves to the next model by itself, and nobody could say afterwards which model wrote what. */
const LOCAL_MODELS=['claude-haiku-5-5','claude-sonnet-5-6'] as const;
export type LocalModel=typeof LOCAL_MODELS[number];
export interface LocalClaudeConfig {command:string;ledgerFile:string;models:Readonly<Record<LocalRole,LocalModel>>;
  callsPerRound:number;callsPerDay:number;secondsPerCall:number;
  /** Part of the day's calls kept for what people ask. Left out, there are no lanes. */
  personShare?:number}
export interface LocalClaudeRuntimeConfig extends Pick<ClaudeRuntimeConfig,'disclosure'|'redactionFile'> {local:LocalClaudeConfig;roles:ReadonlySet<LocalRole>}
/** Which model does which job. One step is written by the one and checked by the other; an arrow gets a second check, by the larger one again but in a call of its own. */
const LOCAL_MODEL_DEFAULTS:Readonly<Record<LocalRole,LocalModel>>={
  source_plan:'claude-haiku-5-5',relation_judgment:'claude-haiku-5-5',ask:'claude-haiku-5-5',
  wiki_compile:'claude-haiku-5-5',review_agent:'claude-sonnet-5-6',
  source_read:'claude-haiku-5-5',number_compare:'claude-haiku-5-5',claim_write:'claude-sonnet-5-6',claim_review:'claude-haiku-5-5',arrow_review:'claude-sonnet-5-6',place_write:'claude-haiku-5-5',place_review:'claude-sonnet-5-6',join_write:'claude-sonnet-5-6',join_review:'claude-haiku-5-5',conclude_write:'claude-sonnet-5-6',conclude_review:'claude-haiku-5-5',
  ask_split:'claude-sonnet-5-6',ask_write:'claude-haiku-5-5',ask_review:'claude-sonnet-5-6'};
/** Who writes, and who checks just that. */
const WRITTEN_AND_CHECKED=[['wiki_compile','review_agent'],['claim_write','claim_review'],['place_write','place_review'],['join_write','join_review'],['conclude_write','conclude_review']] as const;
/** These two never are one model, whatever the space allows: an answer goes straight to whoever asked, and nobody looks at it again. An arrow is checked twice because two models miss different things. */
const ALWAYS_TWO=[['ask_write','ask_review'],['claim_review','arrow_review']] as const;

/** Off unless explicitly enabled, and never together with the API. `spaces`: every space this process works for. */
export function readLocalClaudeConfig(env:Record<string,string|undefined>,spaces:readonly string[]):LocalClaudeRuntimeConfig|undefined{
  const flag=env.KNOWLEDGE_CLAUDE_LOCAL_ENABLED;
  if(flag===undefined||flag==='0')return undefined;
  if(flag!=='1')throw new Error('KNOWLEDGE_CLAUDE_LOCAL_ENABLED must be 0 or 1');
  if(env.KNOWLEDGE_CLAUDE_ENABLED==='1')throw new Error('Enable either KNOWLEDGE_CLAUDE_ENABLED or KNOWLEDGE_CLAUDE_LOCAL_ENABLED, not both');
  const ledgerFile=env.KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE?.trim();
  if(!ledgerFile||!isAbsolute(ledgerFile))throw new Error('KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE must be an absolute path; every process that uses the command shares it');
  const limit=(name:string,fallback:number)=>{const value=Number(env[name]?.trim()||fallback);
    if(!Number.isSafeInteger(value)||value<1||value>1000)throw new Error(`${name} must be a whole number from 1 to 1000`);return value;};
  const known=<T extends string>(name:string,value:string|undefined,all:readonly T[]):T=>{const found=all.find(item=>item===value);
    if(!found)throw new Error(`${name}: ${value??'(empty)'} is not one of ${all.join(', ')}`);return found;};
  const models={...LOCAL_MODEL_DEFAULTS};
  for(const item of list(env.KNOWLEDGE_CLAUDE_LOCAL_MODELS)){const [role,model]=item.split('=');
    const full=model&&LOCAL_MODELS.find(name=>name.split('-')[1]===model.toLowerCase());
    if(full)throw new Error(`KNOWLEDGE_CLAUDE_LOCAL_MODELS: write ${role}=${full}; the short name ${model} is not accepted`);
    models[known('KNOWLEDGE_CLAUDE_LOCAL_MODELS',role,LOCAL_ROLES)]=known('KNOWLEDGE_CLAUDE_LOCAL_MODELS',model,LOCAL_MODELS);}
  const allowed=list(env.KNOWLEDGE_REVIEW_SAME_MODEL_SPACES),strict=spaces.filter(space=>!allowed.includes(space));
  for(const [writer,reviewer] of WRITTEN_AND_CHECKED)if(models[writer]===models[reviewer]&&(strict.length||!spaces.length))
    throw new Error(`KNOWLEDGE_CLAUDE_LOCAL_MODELS: ${writer} and ${reviewer} must use different models; KNOWLEDGE_REVIEW_SAME_MODEL_SPACES does not name ${strict.join(', ')||'any space of this process'}`);
  for(const [one,other] of ALWAYS_TWO)if(models[one]===models[other])throw new Error(`KNOWLEDGE_CLAUDE_LOCAL_MODELS: ${one} and ${other} must use different models`);
  const roles=list(env.KNOWLEDGE_CLAUDE_ROLES).map(role=>known('KNOWLEDGE_CLAUDE_ROLES',role,LOCAL_ROLES));
  return {roles:new Set(roles.length?roles:LOCAL_ROLES.filter(role=>!ONLY_IF_NAMED.includes(role))),...readSharingRules(env),
    local:{command:env.KNOWLEDGE_CLAUDE_LOCAL_COMMAND?.trim()||'claude',ledgerFile,models,callsPerRound:limit('KNOWLEDGE_CLAUDE_LOCAL_CALLS_PER_ROUND',40),
      callsPerDay:limit('KNOWLEDGE_CLAUDE_LOCAL_CALLS_PER_DAY',200),secondsPerCall:limit('KNOWLEDGE_CLAUDE_LOCAL_SECONDS_PER_CALL',180)}};
}
