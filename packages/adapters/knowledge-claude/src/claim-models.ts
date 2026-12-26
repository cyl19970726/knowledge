import {zodOutputFormat} from '@anthropic-ai/sdk/helpers/zod';
import type {z} from 'zod';
import type {Cost} from '@commerce/knowledge-contracts';
import type {ClaimDraft} from '@commerce/knowledge-contracts/v2';
import {ComparisonSchema,ProposalSchema,ReadingSchema,ReviewSchema,type ClaimForReview,type ClaimModels,type Desk,type DeskSource} from '@commerce/knowledge-application';
import {knowledgeCost,type ClaudeModelPort} from './model-port.ts';
import type {SpendLane} from './ledger.ts';
import {escapeUntrusted as escape,invalidOutput,parseOutput} from './providers.ts';
import {COMPARE_PROMPT,MEND_PROMPT,PROPOSE_PROMPT,READ_PROMPT,REVIEW_PROMPT} from './claim-prompts.ts';

/** What a call is for. All of it is required: a call that does not say its lane would eat into what is kept for people. */
export interface ClaimCall {operationId:string;spaceId:string;lane:SpendLane;deadline:string;signal:AbortSignal;maxMoneyUsd:number|null}
/** Asked right before each call; may refuse it. The function it gives back takes what the call came to. */
export type BeginCall=(call:{step:keyof ClaimModels;model:string})=>Promise<{call:ClaimCall;end:(outcome:{cost:Cost;modelReturned:string|null}|{failed:unknown})=>Promise<void>}>;

const outputFormat=(schema:z.ZodType)=>{const {type,schema:json}=zodOutputFormat(schema);return {type,schema:json};};
const heading=({title,publisher,publishedAt}:DeskSource)=>`标题：${escape(title??'没有')}\n发的人：${escape(publisher??'不知道')}\n发的日子：${publishedAt??'不知道'}`;
const fenced=(source:DeskSource,passages:readonly {at:string;text:string}[])=>`<资料>\n${heading(source)}\n${passages.map(({at,text})=>`[${at}] ${escape(text)}`).join('\n')}\n</资料>`;
/** The passages by source, each source with its heading. */
function lay(desk:Desk,wanted:(at:string)=>boolean):string{
  return desk.sources().flatMap(source=>{const passages=desk.passages().filter(({at})=>at.startsWith(`${source.label} `)&&wanted(at));return passages.length?[fenced(source,passages)]:[];}).join('\n\n')||'（没有）';
}
const LIST=(labels:readonly string[])=>labels.join('、')||'没有';
const span=(days:{from:string|null;to:string|null}|null|undefined)=>days?`${days.from??'不知道'} 到 ${days.to??'还没完'}`:'没写';
function cells(draft:ClaimDraft):string[]{
  const {drives,number,forecast,view,times}=draft;
  return [`kind：${draft.kind}`,`范围：${escape(draft.scope??'没写')}`,`哪段日子：${span(times.happened)}`,
    ...drives?[`箭头：${escape(drives.from.name)} ${drives.direction} ${escape(drives.to.name)}，分量 ${drives.weight}`]:[],
    ...number?[`数：${number.value} ${escape(number.unit)}，数的是${escape(number.of)}，${span(number.period)}，怎么数的：${escape(number.howCounted??'原文没写')}`]:[],
    ...forecast?[`预测：看${escape(forecast.lookAt)}，去${escape(forecast.where)}看，${times.due} 见分晓；算对：${escape(forecast.countsAsTrue)}；算错：${escape(forecast.countsAsFalse)}；${escape(forecast.saidBy)}说的，把握 ${forecast.saidOdds??'没给'}`]:[],
    ...view?[`看法：${escape(view.saidBy)}说的`]:[]];
}
const HOW={same:'说的是同一件事，多一家撑它',against:'说反了',has_changed:'那条当时对，现在变了',was_wrong:'那条本来就错'} as const;
const forReviewer=(claim:ClaimForReview)=>[`<判断 id="${claim.id}">`,escape(claim.draft.text),...cells(claim.draft),`撑它的：${LIST(claim.supports)}`,`说反话的：${LIST(claim.opposes)}`,
  ...claim.because.length?[`靠着：${LIST(claim.because)}`]:[],...claim.old?[`和 ${claim.old.label}“${escape(claim.old.text)}”：${HOW[claim.old.how]}`]:[],`搜来的：${LIST(claim.found)}`,'</判断>'].join('\n');
const known=(desk:Desk)=>desk.claims().map(({label,claim})=>`${label}（${claim.kind}）${escape(claim.text)}｜撑它的：${LIST(claim.supports.flatMap(cite=>desk.at(cite)??[]))}`).join('\n')||'（没有）';

/** The writer and the reviewer are two ports with two models. Every call says beforehand what it is for, and afterwards what it cost. */
export function createClaudeClaimModels(options:{writer:ClaudeModelPort;reviewer:ClaudeModelPort;begin:BeginCall}):ClaimModels{
  async function ask<T>(port:ClaudeModelPort,step:keyof ClaimModels,role:string,system:string,schema:z.ZodType<T>,material:string,prompt:string):Promise<T>{
    const {call,end}=await options.begin({step,model:port.config.model});
    try{
      const result=await port.call({role,system,cachedPrefix:material,prompt,outputFormat:outputFormat(schema),operationId:call.operationId,spaceId:call.spaceId,lane:call.lane,deadline:call.deadline,signal:call.signal,maxMoneyUsd:call.maxMoneyUsd});
      if(result.outcome==='refused')throw invalidOutput(result,`The model declined to ${step}`);
      const value=parseOutput(result,schema,step);await end({cost:knowledgeCost(result),modelReturned:result.modelReturned});return value;
    }catch(error){await end({failed:error});throw error;}
  }
  const {writer,reviewer}=options;
  const proposal=(desk:Desk,main:string)=>`## 新原件 ${main}\n${lay(desk,at=>at.startsWith(`${main} `))}\n\n## 库里别的原件里相近的几段\n${lay(desk,at=>!at.startsWith(`${main} `))}\n\n## 库里已有的判断\n${known(desk)}`;
  return {
    read:({source,passages})=>ask(writer,'read','claim_write',READ_PROMPT,ReadingSchema,fenced(source,passages.map(({id,text})=>({at:id,text}))),'把上面这份的每一段填好。'),
    propose:({desk,main,questions})=>ask(writer,'propose','claim_write',PROPOSE_PROMPT,ProposalSchema,proposal(desk,main),
      questions.length?`要查的题：\n${questions.map(text=>`- ${escape(text)}`).join('\n')}\n从新原件里提和它们有关的判断。`:'没有指定题。提这份新原件自己最要紧的几条。'),
    mend:({desk,main,claims})=>ask(writer,'mend','claim_write',MEND_PROMPT,ProposalSchema,proposal(desk,main),
      `退回来的：\n${claims.map(({claim,problems})=>`${escape(JSON.stringify(claim))}\n${problems.map(({what,changeTo,at,quote})=>`- ${escape(what)}${at?`（${at}：“${escape(quote??'')}”）`:''}${changeTo?`。改成：${escape(changeTo)}`:''}`).join('\n')}`).join('\n\n')}`),
    compare:({desk,a,b})=>{const at=[a,b].map(draft=>draft.supports.flatMap(cite=>desk.at(cite)??[])),from=new Set(at.flat().map(label=>label.split(' ')[0]));
      return ask(writer,'compare','claim_write',COMPARE_PROMPT,ComparisonSchema,lay(desk,label=>from.has(label.split(' ')[0]!)),
        [a,b].map((draft,index)=>`${'甲乙'[index]}：${escape(draft.text)}\n${cells(draft).join('\n')}\n撑它的：${LIST(at[index]!)}`).join('\n\n'));},
    review:async({desk,claims,show})=>(await ask(reviewer,'review','claim_review',REVIEW_PROMPT,ReviewSchema,lay(desk,at=>show.includes(at)),
      `要审的判断：\n${claims.map(forReviewer).join('\n\n')}${desk.claims().length?`\n\n库里已有的判断：\n${known(desk)}`:''}`)).verdicts,
  };
}
