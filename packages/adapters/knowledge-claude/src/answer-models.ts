import {z} from 'zod';
import {AnswerReviewSchema,SplitSchema,WrittenSchema,groundsOf,type AnswerModels,type AskCall,type AskReply,type Desk,type PointMaterial,type Sentence,type SentenceToReview} from '@commerce/knowledge-application';
import {ANSWER_MEND_PROMPT,ANSWER_PROMPT,ANSWER_REVIEW_PROMPT,SPLIT_PROMPT} from './answer-prompts.ts';
import type {LocalRole} from './config.ts';
import {knowledgeCost,type ClaudeModelPort} from './model-port.ts';
import {LIST,asWritten,cells,escape,lay,outputFormat,textsOf} from './model-text.ts';
import {invalidOutput,parseOutput} from './providers.ts';

const ROLES={split:'ask_split',write:'ask_write',review:'ask_review'} as const satisfies Record<keyof AnswerModels,LocalRole>;
export type AnswerRole=typeof ROLES[keyof typeof ROLES];
/** An answer needs every one of them. */
export const ANSWER_ROLES:readonly AnswerRole[]=Object.values(ROLES);

const WANTS={fact:'一件事',number:'一个数',reason:'原因',view:'谁怎么看',forecast:'往后会怎样'} as const;
const disputed=(desk:Desk,labels:readonly string[])=>labels.filter(label=>desk.claim(label)?.state==='contested');
const pointOf=(desk:Desk)=>({point,passages,claims}:PointMaterial)=>[`<点 id="${point.id}">`,`问：${escape(point.asks)}`,`要的是：${WANTS[point.wants]}`,
  ...([['说的是',point.about],['哪段时间',point.when],['哪里',point.where]] as const).flatMap(([name,value])=>value?[`${name}：${escape(value)}`]:[]),
  `翻到的段：${LIST(passages)}`,`翻到的判断：${LIST(claims)}`,`其中还争着的：${LIST(disputed(desk,claims))}`,'</点>'].join('\n');
const laidOut=(desk:Desk)=>`## 翻到的原文\n${lay(desk,()=>true)}\n\n## 库里已有的判断\n${desk.claims().map(({label,claim})=>({label,claim,at:groundsOf(claim).flatMap(cite=>desk.at(cite)??[])})).map(({label,claim,at})=>[`${label}${claim.state==='contested'?'（还争着）':''} ${escape(claim.text)}`,...cells(claim,textsOf(desk,at)),
  `撑它的：${LIST(at)}`,`说反话的：${LIST(claim.opposes.flatMap(cite=>desk.at(cite)??[]))}`].join('｜')).join('\n')||'（没有）'}`;
const sentenceOf=({id,point,text,quotes,claim}:Sentence,beside:readonly string[]=[])=>[`<句子 id="${id}">`,escape(text),`答的是：${point}`,`靠着的段：${quotes.map(({at,quote})=>`${at}“${escape(quote)}”`).join('、')||'没有'}`,`靠着的判断：${claim??'没有'}`,...beside.length?['同一段里别人的预测或看法：',...beside]:[],'</句子>'].join('\n');
/** With the passage they share once more, so that all of it is read together. */
function others({beside,at}:SentenceToReview,desk:Desk):string[]{
  if(!beside.length)return [];
  const stands=new Set(beside.flatMap(({supports,view})=>[...supports,...view?.saidIn?[view.saidIn]:[]].flatMap(cite=>desk.at(cite)??[])));
  return ['<资料>',...beside.map(({text,kind,view,forecast})=>`- “${escape(text)}”，${escape(view?.saidBy??forecast?.saidBy??'不知道谁')}${kind==='forecast'?'预计的':'说的'}${forecast?`；算对：“${escape(forecast.countsAsTrue)}”`:''}`),
    '那一段的原文：',...at.filter(label=>stands.has(label)).map(label=>`[${label}] ${escape(desk.text(label)??'')}`),'</资料>'];
}
const asked=(question:string,today:string)=>`今天是 ${today}。\n<问题>\n${escape(question)}\n</问题>`;

/** `portFor` gives each job its model. Every call goes out under the lane of whoever asks. */
export function createClaudeAnswerModels(portFor:(role:AnswerRole)=>ClaudeModelPort):AnswerModels{
  async function ask(step:keyof AnswerModels,system:string,schema:z.ZodType,material:string|undefined,prompt:string,call:AskCall):Promise<AskReply>{
    const role=ROLES[step],result=await portFor(role).call({role,system,cachedPrefix:material,prompt,outputFormat:outputFormat(schema),...call});
    if(result.outcome==='refused')throw invalidOutput(result,`The model declined to ${step}`);
    if(!result.modelReturned)throw invalidOutput(result,`Nobody can say which model did ${step}`);
    return {raw:asWritten(parseOutput(result,z.unknown(),step)),model:result.modelReturned,cost:knowledgeCost(result)};
  }
  const task=(question:string,today:string,desk:Desk,points:readonly PointMaterial[])=>`${asked(question,today)}\n\n要答的几点：\n${points.map(pointOf(desk)).join('\n\n')}`;
  return {
    split:({question,today},call)=>ask('split',SPLIT_PROMPT,SplitSchema,undefined,asked(question,today),call),
    write:({question,today,desk,points,returned},call)=>ask('write',returned.length?ANSWER_MEND_PROMPT:ANSWER_PROMPT,WrittenSchema,laidOut(desk),
      `${task(question,today,desk,points)}${returned.length?`\n\n退回来的：\n${returned.map(({sentence,problems})=>`${sentenceOf(sentence)}\n${problems.map(problem=>`- ${escape(problem)}`).join('\n')}`).join('\n\n')}`:''}`,call),
    review:({question,today,desk,points,sentences,left},call)=>ask('review',ANSWER_REVIEW_PROMPT,AnswerReviewSchema,laidOut(desk),`${task(question,today,desk,points)}${left.length?`\n\n已经记下、这次不答的几点：\n${left.map(asks=>`- ${escape(asks)}`).join('\n')}`:''}\n\n要审的句子：\n${sentences.map(item=>sentenceOf(item,others(item,desk))).join('\n\n')}`,call),
  };
}
