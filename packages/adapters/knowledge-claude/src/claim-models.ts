import {zodOutputFormat} from '@anthropic-ai/sdk/helpers/zod';
import {z} from 'zod';
import {ComparisonSchema,ProposalSchema,ReadingSchema,ReviewSchema,groundsOf,siftAnswer,type Answer,type AskedFor,type BeginCall,type ClaimForReview,type ClaimModels,type Desk,type DeskSource,type LibraryModels,type Misfit,type WrittenClaim} from '@commerce/knowledge-application';
import {knowledgeCost,type ClaudeModelPort} from './model-port.ts';
import type {LocalRole} from './config.ts';
import {escapeUntrusted,invalidOutput,parseOutput,unescapeUntrusted} from './providers.ts';
import {COMPARE_PROMPT,MEND_PROMPT,PROPOSE_PROMPT,READ_PROMPT,REVIEW_PROMPT} from './claim-prompts.ts';

/** Each step has its own job, and each job its own model. */
const ROLES={read:'source_read',propose:'claim_write',mend:'claim_write',compare:'number_compare',review:'claim_review',recheck:'arrow_review'} as const satisfies Record<keyof ClaimModels,LocalRole>;
export type ClaimRole=typeof ROLES[keyof typeof ROLES];
/** A library needs every one of them. */
export const CLAIM_ROLES:readonly ClaimRole[]=[...new Set(Object.values(ROLES))];

/** Other people's words, on one line: a line of their own could pass for a label or a heading of ours. */
const escape=(text:string)=>escapeUntrusted(text.replace(/\s*[\n\v\f\r\u0085\u2028\u2029]\s*/gu,' '));
/** A model copies what it was shown, signs that we had escaped included. */
const asWritten=(value:unknown):unknown=>typeof value==='string'?unescapeUntrusted(value):Array.isArray(value)?value.map(asWritten)
  :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([name,item])=>[name,asWritten(item)])):value;
const outputFormat=(schema:z.ZodType)=>{const {type,schema:json}=zodOutputFormat(schema);return {type,schema:json};};
const heading=({title,publisher,publishedAt}:DeskSource)=>`标题：${escape(title??'没有')}\n发的人：${escape(publisher??'不知道')}\n发的日子：${publishedAt??'不知道'}`;
const fenced=(source:DeskSource,passages:readonly {at:string;text:string}[])=>`<资料>\n${heading(source)}\n${passages.map(({at,text})=>`[${at}] ${escape(text)}`).join('\n')}\n</资料>`;
/** The passages by source, each source with its heading. */
function lay(desk:Desk,wanted:(at:string)=>boolean):string{
  return desk.sources().flatMap(source=>{const passages=desk.passages().filter(({at})=>at.startsWith(`${source.label} `)&&wanted(at));return passages.length?[fenced(source,passages)]:[];}).join('\n\n')||'（没有）';
}
/** What the library wondered about is in the words of some source, so it stands where the words of sources stand. */
const listed=(questions:readonly AskedFor[],wondered:boolean)=>{const lines=questions.filter(item=>item.wondered===wondered).map(({text})=>`- ${escape(text)}\n`).join('');
  return lines&&(wondered?`要查的题，是库从别的原件里自己提的：\n<资料>\n${lines}</资料>\n`:`要查的题：\n${lines}`);};
const LIST=(labels:readonly string[])=>labels.join('、')||'没有';
const span=(days:{from:string|null;to:string|null}|null|undefined)=>days?`${days.from??'不知道'} 到 ${days.to??'还没完'}`:'没写';
function cells(draft:WrittenClaim):string[]{
  const {drives,number,forecast,view,times}=draft;
  return [`kind：${draft.kind}`,`范围：${escape(draft.scope??'没写')}`,`哪段日子：${span(times.happened)}`,
    ...drives?[`箭头：${escape(drives.from.name)} ${drives.direction} ${escape(drives.to.name)}，分量 ${drives.weight}`]:[],
    ...number?[`数：${number.value} ${escape(number.unit)}，数的是${escape(number.of)}，${span(number.period)}，怎么数的：${escape(number.howCounted??'原文没写')}`]:[],
    ...forecast?[`预测：看${escape(forecast.lookAt)}，去${escape(forecast.where)}看，${times.due} 见分晓；算对：${escape(forecast.countsAsTrue)}；算错：${escape(forecast.countsAsFalse)}；${escape(forecast.saidBy)}说的，把握 ${forecast.saidOdds??'没给'}`]:[],
    ...view?[`看法：${escape(view.saidBy)}说的`]:[]];
}
const HOW={same:'说的是同一件事，多一家撑它',against:'说反了',has_changed:'那条当时对，现在变了',was_wrong:'那条本来就错'} as const;
const forReviewer=(claim:ClaimForReview)=>[`<判断 id="${claim.id}">`,escape(claim.draft.text),...cells(claim.draft),...claim.statedIn.length?[`${claim.draft.view?'这句是在哪一段说的':'箭头写在哪一段'}：${LIST(claim.statedIn)}`]:[],`撑它的：${LIST(claim.supports)}`,`说反话的：${LIST(claim.opposes)}`,
  ...claim.because.length?[`靠着：${LIST(claim.because)}`]:[],...claim.old?[`和 ${claim.old.label}“${escape(claim.old.text)}”：${HOW[claim.old.how]}`]:[],`搜来的：${LIST(claim.found)}`,...claim.unsaid.said.length?[`没找到的数和日子：${claim.unsaid.said.map(said=>`“${escape(said)}”`).join('、')}；只从这几段里抄：${LIST(claim.unsaid.from)}`]:[],'</判断>'].join('\n');
const known=(desk:Desk)=>desk.claims().map(({label,claim})=>`${label}（${claim.kind}）${escape(claim.text)}｜撑它的：${LIST(groundsOf(claim).flatMap(cite=>desk.at(cite)??[]))}`).join('\n')||'（没有）';

/** Every job through the command on this machine, whose own ledger counts the calls of each round once more. Whoever writes the claims and whoever checks them stand for the two sides. */
export function createLocalLibraryModels(forRole:(role:ClaimRole,round:string|null)=>ClaudeModelPort):LibraryModels{
  return {writer:forRole('claim_write',null).config.model,reviewer:forRole('claim_review',null).config.model,
    forRound:(round,begin)=>createClaudeClaimModels({portFor:role=>forRole(role,round),begin})};
}
/** `portFor` gives each job its model. Every call says beforehand what it is for, and afterwards what it cost. */
export function createClaudeClaimModels(options:{portFor:(role:ClaimRole)=>ClaudeModelPort;begin:BeginCall}):ClaimModels{
  async function ask<T>(step:keyof ClaimModels,system:string,schema:z.ZodType,sift:(raw:unknown)=>{value:T;misfits:Misfit[]}|null,material:string,prompt:string):Promise<Answer<T>>{
    const role=ROLES[step],port=options.portFor(role);
    const {call,end}=await options.begin({step,model:port.config.model});
    try{
      const result=await port.call({role,system,cachedPrefix:material,prompt,outputFormat:outputFormat(schema),operationId:call.operationId,spaceId:call.spaceId,lane:call.lane,deadline:call.deadline,signal:call.signal,maxMoneyUsd:call.maxMoneyUsd});
      if(result.outcome==='refused')throw invalidOutput(result,`The model declined to ${step}`);
      if(!result.modelReturned)throw invalidOutput(result,`Nobody can say which model did ${step}`);
      const sifted=sift(asWritten(parseOutput(result,z.unknown(),step)));
      if(!sifted)throw invalidOutput(result,`${step} output does not match its schema`);
      await end({cost:knowledgeCost(result),modelReturned:result.modelReturned});return {...sifted,model:result.modelReturned};
    }catch(error){await end({failed:error});throw error;}
  }
  const check=(step:'review'|'recheck',{desk,claims,show}:Parameters<ClaimModels['review']>[0])=>ask(step,REVIEW_PROMPT,ReviewSchema,siftAnswer.review,lay(desk,at=>show.includes(at)),
    `要审的判断：\n${claims.map(forReviewer).join('\n\n')}${desk.claims().length?`\n\n库里已有的判断：\n${known(desk)}`:''}`);
  const proposal=(desk:Desk,main:string)=>`## 新原件 ${main}\n${lay(desk,at=>at.startsWith(`${main} `))}\n\n## 库里别的原件里相近的几段\n${lay(desk,at=>!at.startsWith(`${main} `))}\n\n## 库里已有的判断\n${known(desk)}`;
  return {
    read:({source,passages})=>ask('read',READ_PROMPT,ReadingSchema,siftAnswer.reading,fenced(source,passages.map(({id,text})=>({at:id,text}))),'把上面这份的每一段填好。'),
    propose:({desk,main,questions})=>ask('propose',PROPOSE_PROMPT,ProposalSchema,siftAnswer.proposal,proposal(desk,main),
      questions.length?`${listed(questions,false)}${listed(questions,true)}从新原件里提和它们有关的判断。`:'没有指定题。提这份新原件自己最要紧的几条。'),
    mend:({desk,main,claims})=>ask('mend',MEND_PROMPT,ProposalSchema,siftAnswer.proposal,proposal(desk,main),
      `退回来的：\n${claims.map(({claim,problems})=>`${escape(JSON.stringify(claim))}\n${problems.map(({what,changeTo,at,quote})=>`- ${escape(what)}${at?`（${at}：“${escape(quote??'')}”）`:''}${changeTo?`。改成：${escape(changeTo)}`:''}`).join('\n')}`).join('\n\n')}`),
    compare:({desk,a,b})=>{const at=[a,b].map(draft=>draft.supports.flatMap(cite=>desk.at(cite)??[])),from=new Set(at.flat().map(label=>label.split(' ')[0]));
      return ask('compare',COMPARE_PROMPT,ComparisonSchema,siftAnswer.comparison,lay(desk,label=>from.has(label.split(' ')[0]!)),
        [a,b].map((draft,index)=>`${'甲乙'[index]}：${escape(draft.text)}\n${cells(draft).join('\n')}\n撑它的：${LIST(at[index]!)}`).join('\n\n'));},
    review:input=>check('review',input),
    recheck:input=>check('recheck',input),
  };
}
