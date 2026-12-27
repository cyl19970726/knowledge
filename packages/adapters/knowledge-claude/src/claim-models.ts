import {z} from 'zod';
import {ComparisonSchema,ProposalSchema,ReadingSchema,ReviewSchema,groundsOf,sentenceOf,siftAnswer,siftPlaces,PlaceCheckSchema,PlacingSchema,type Answer,type AskedFor,type BeginCall,type ClaimForReview,type ClaimModels,type Desk,type LibraryModels,type Misfit,type PlaceLine,type PlacesAsked,type Tried,type Verdict} from '@commerce/knowledge-application';
import {knowledgeCost,type ClaudeModelPort} from './model-port.ts';
import type {LocalRole} from './config.ts';
import {LIST,asWritten,cells,dayNames,escape,fenced,lay,outputFormat,textsOf} from './model-text.ts';
import {invalidOutput,parseOutput} from './providers.ts';
import {COMPARE_PROMPT,MEND_PROMPT,PLACE_PROMPT,PLACE_REVIEW_PROMPT,PROPOSE_PROMPT,READ_PROMPT,REVIEW_PROMPT} from './claim-prompts.ts';

/** Each step has its own job, and each job its own model. */
const ROLES={read:'source_read',propose:'claim_write',mend:'claim_write',compare:'number_compare',review:'claim_review',recheck:'arrow_review',place:'place_write',checkPlaces:'place_review'} as const satisfies Record<keyof ClaimModels,LocalRole>;
export type ClaimRole=typeof ROLES[keyof typeof ROLES];
/** A library needs every one of them. */
export const CLAIM_ROLES:readonly ClaimRole[]=[...new Set(Object.values(ROLES))];

/** What the library wondered about is in the words of some source, so it stands where the words of sources stand. */
const listed=(questions:readonly AskedFor[],wondered:boolean)=>{const lines=questions.filter(item=>item.wondered===wondered).map(({text})=>`- ${escape(text)}\n`).join('');
  return lines&&(wondered?`要查的题，是库从别的原件里自己提的：\n<资料>\n${lines}</资料>\n`:`要查的题：\n${lines}`);};
const HOW={same:'说的是同一件事，多一家撑它',against:'说反了',has_changed:'那条当时对，现在变了',was_wrong:'那条本来就错'} as const;
const carry=(desk:Desk,{supports,statedIn}:ClaimForReview)=>textsOf(desk,[...supports,...statedIn]);
const forReviewer=(desk:Desk)=>(claim:ClaimForReview)=>[`<判断 id="${claim.id}">`,escape(claim.draft.text),...cells(claim.draft,carry(desk,claim)),...claim.statedIn.length?[`${claim.draft.view?'这句是在哪一段说的':'箭头写在哪一段'}：${LIST(claim.statedIn)}`]:[],`撑它的：${LIST(claim.supports)}`,`说反话的：${LIST(claim.opposes)}`,
  ...claim.because.length?[`靠着：${LIST(claim.because)}`]:[],...claim.old?[`和 ${claim.old.label}“${escape(claim.old.text)}”：${HOW[claim.old.how]}`]:[],`搜来的：${LIST(claim.found)}`,...claim.unsaid.said.length?[`没找到的数和日子：${[...askedAs(desk,claim).values()].map(({name})=>`“${escape(name)}”`).join('、')}；只从这几段里抄：${LIST(claim.unsaid.from)}`]:[],'</判断>'].join('\n');
/** What no program found, by the name the reviewer is asked for, and what the program calls it: 2019 年 and 2019-01-01. Two that go by one name are asked for once. */
function askedAs(desk:Desk,claim:ClaimForReview):Map<string,{name:string;as:string[]}>{
  const {draft,unsaid}=claim,names=dayNames(draft,carry(desk,claim)),asked=new Map<string,{name:string;as:string[]}>();
  for(const as of unsaid.said){const name=names.get(as)??as,key=sentenceOf(name);asked.set(key,{name:asked.get(key)?.name??name,as:[...asked.get(key)?.as??[],as]});}
  return asked;
}
/** The reviewer answers by the name it was given. Whoever judges the answer holds it against the very day, as ever. */
const byDay=(desk:Desk,claims:readonly ClaimForReview[])=>(verdict:Verdict):Verdict=>{
  const claim=claims.find(({id})=>id===verdict.claimId),asked=claim&&askedAs(desk,claim);
  return {...verdict,numbers:verdict.numbers.flatMap(line=>asked?.get(sentenceOf(line.said))?.as.map(said=>({...line,said}))??[line])};};
const known=(desk:Desk)=>desk.claims().map(({label,claim})=>`${label}（${claim.kind}）${escape(claim.text)}｜撑它的：${LIST(groundsOf(claim).flatMap(cite=>desk.at(cite)??[]))}`).join('\n')||'（没有）';

const DIRECTION={pushes:'左推着右',holds_back:'左拦着右',moves_together:'两边一起动',comes_before:'左在前，右在后'} as const;
/** A cell that was faulted for its length needs no more than its beginning. */
const lineText=({lands,where,spot,called,what,cause}:Omit<PlaceLine,'n'|'sure'>)=>{const cell=(text:string|null)=>escape([...text??''].slice(0,80).join('')||'没写');
  return `${lands?`落；哪一处：${cell(where)}；${spot?`只说其中一处，${called===null?'判断里没有它自己的名字':`它自己的名字：${cell(called)}`}`:'说的是整个这一处'}；怎么样了：${cell(what)}`:'不落'}；原因：${cell(cause)}`;};
const triedText=({said,why}:Tried)=>[`上次填的：${said?lineText(said):'没有能用的一行'}`,`没用上，因为：${why===null?'上次自己说拿不准':`${escape(why)}${said?.sure===false?'；上次自己也说拿不准':''}`}`];
/** The topic is a person's words; the arrows, the places that were made of others, and what was said of an arrow before, come out of sources. */
const placing=({topic,arrows,known}:PlacesAsked)=>({topic:`题：${escape(topic.text)}\n题里问的那样东西：${topic.about.map(escape).join('、')||'没写，照题看'}`,
  known:`已经有的“哪一处”：\n<资料>\n${known.map(name=>`- ${escape(name)}`).join('\n')||'（没有）'}\n</资料>`,
  arrows:`箭头：\n<资料>\n${arrows.map(({n,claim:{text,scope,drives},from,tried})=>[`${n}. ${escape(text)}`,`范围：${escape(scope??'没写')}`,`左：${escape(drives!.from.name)}`,`右：${escape(drives!.to.name)}（${DIRECTION[drives!.direction]}）`,
    `出自：${from.map(({title,publisher})=>`${escape(title??'没有标题')}（${escape(publisher??'不知道谁发的')}）`).join('；')}`,...tried?triedText(tried):[]].join('\n   ')).join('\n')}\n</资料>`});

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
  const check=(step:'review'|'recheck',{desk,claims,show}:Parameters<ClaimModels['review']>[0])=>ask(step,REVIEW_PROMPT,ReviewSchema,raw=>{const sifted=siftAnswer.review(raw);return sifted&&{...sifted,value:sifted.value.map(byDay(desk,claims))};},lay(desk,at=>show.includes(at)),
    `要审的判断：\n${claims.map(forReviewer(desk)).join('\n\n')}${desk.claims().length?`\n\n库里已有的判断：\n${known(desk)}`:''}`);
  const proposal=(desk:Desk,main:string)=>`## 新原件 ${main}\n${lay(desk,at=>at.startsWith(`${main} `))}\n\n## 库里别的原件里相近的几段\n${lay(desk,at=>!at.startsWith(`${main} `))}\n\n## 库里已有的判断\n${known(desk)}`;
  return {
    read:({source,passages})=>ask('read',READ_PROMPT,ReadingSchema,siftAnswer.reading,fenced(source,passages.map(({id,text})=>({at:id,text}))),'把上面这份的每一段填好。'),
    propose:({desk,main,questions})=>ask('propose',PROPOSE_PROMPT,ProposalSchema,siftAnswer.proposal,proposal(desk,main),
      questions.length?`${listed(questions,false)}${listed(questions,true)}从新原件里提和它们有关的判断。`:'没有指定题。提这份新原件自己最要紧的几条。'),
    mend:({desk,main,claims})=>ask('mend',MEND_PROMPT,ProposalSchema,siftAnswer.proposal,proposal(desk,main),
      `退回来的：\n${claims.map(({claim,problems})=>`${escape(JSON.stringify(claim))}\n${problems.map(({what,changeTo,at,quote})=>`- ${escape(what)}${at?`（${at}：“${escape(quote??'')}”）`:''}${changeTo?`。改成：${escape(changeTo)}`:''}`).join('\n')}`).join('\n\n')}`),
    compare:({desk,a,b})=>{const at=[a,b].map(draft=>draft.supports.flatMap(cite=>desk.at(cite)??[])),from=new Set(at.flat().map(label=>label.split(' ')[0]));
      return ask('compare',COMPARE_PROMPT,ComparisonSchema,siftAnswer.comparison,lay(desk,label=>from.has(label.split(' ')[0]!)),
        [a,b].map((draft,index)=>`${'甲乙'[index]}：${escape(draft.text)}\n${cells(draft,textsOf(desk,at[index]!)).join('\n')}\n撑它的：${LIST(at[index]!)}`).join('\n\n'));},
    review:input=>check('review',input),
    recheck:input=>check('recheck',input),
    place:input=>{const {topic,known,arrows}=placing(input);return ask('place',PLACE_PROMPT,PlacingSchema,siftPlaces.place,`${known}\n\n${arrows}`,`${topic}\n给上面每根箭头填一行。`);},
    checkPlaces:({lines,...input})=>{const {topic,arrows}=placing(input);return ask('checkPlaces',PLACE_REVIEW_PROMPT,PlaceCheckSchema,siftPlaces.checkPlaces,arrows,
      `${topic}\n填好的几行，一行一行审：\n<资料>\n${lines.map(line=>`${line.n}. ${lineText(line)}`).join('\n')}\n</资料>`);},
  };
}
