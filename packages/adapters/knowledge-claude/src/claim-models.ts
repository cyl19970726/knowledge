import {z} from 'zod';
import {ComparisonSchema,ProposalSchema,ReadingSchema,ReviewSchema,groundsOf,sentenceOf,siftAnswer,siftConclusion,siftPlaces,ConclusionCheckSchema,ConclusionWrittenSchema,PlaceCheckSchema,PlacingSchema,piecesOf,saysOnly,JoinCheckSchema,JoinWrittenSchema,joinPieces,siftJoin,type JoinAsked,type JoinPiece,type Answer,type AskedFor,type BeginCall,type ClaimForReview,type ClaimModels,type ConclusionAsked,type ConclusionDraft,type Desk,type LibraryModels,type Misfit,type PlaceLine,type PlacesAsked,type Tried,type Verdict} from '@commerce/knowledge-application';
import {knowledgeCost,type ClaudeModelPort} from './model-port.ts';
import type {LocalRole} from './config.ts';
import type {Claim} from '@commerce/knowledge-contracts/v2';
import {LIST,asWritten,cells,dayNames,escape,fenced,lay,outputFormat,textsOf} from './model-text.ts';
import {invalidOutput,parseOutput} from './providers.ts';
import {COMPARE_PROMPT,CONCLUDE_PROMPT,CONCLUDE_REVIEW_PROMPT,JOIN_PROMPT,JOIN_REVIEW_PROMPT,MEND_PROMPT,PLACE_PROMPT,PLACE_REVIEW_PROMPT,PROPOSE_PROMPT,READ_PROMPT,REVIEW_PROMPT} from './claim-prompts.ts';

/** Each step has its own job, and each job its own model. */
const ROLES={read:'source_read',propose:'claim_write',mend:'claim_write',compare:'number_compare',review:'claim_review',recheck:'arrow_review',place:'place_write',checkPlaces:'place_review',join:'join_write',checkJoin:'join_review',conclude:'conclude_write',checkConclusion:'conclude_review'} as const satisfies Record<keyof ClaimModels,LocalRole>;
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

const KIND={drives:'谁推着谁',explanation:'解释',forecast:'预测',number:'数',view:'看法',fact:'事实'} as const,SURE={low:'低',medium:'中',high:'高'} as const;
/** Claims as they are put before whoever writes from them or checks what was written. */
const claimLines=(claims:ConclusionAsked['claims'],{sourceOf=()=>'',marksOf=()=>[]}:{sourceOf?:(claim:Claim)=>string;marksOf?:(claim:Claim)=>string[]}={})=>claims.map(({n,claim,from,place})=>{const {text,kind,scope,confidence,state,view,forecast,times,reasoning}=claim,by=view?.saidBy??forecast?.saidBy;return [`${n}. ${escape(text)}`,
    `${KIND[kind]}；范围：${escape(scope??'没写')}；把握：${confidence?SURE[confidence]:'不给'}${[...state==='contested'?['有争']:[],...saysOnly({kind,text}),...marksOf(claim)].map(mark=>`；${mark}`).join('')}`,...by?[`谁说的：${escape(by)}`]:[],`出自：${kind==='explanation'?'几句合起来看出来的':`${sourceOf(claim)}${from.map(name=>escape(name??'不知道谁发的')).join('、')}`}（${times.published??'不知道哪天发的'}）`,...reasoning?.inferred?[`推的那一环：${escape(reasoning.inferred)}`]:[],
    ...place?[`归位：${escape(place.where!)}${place.spot?`，只说其中一处${place.called?`，叫${escape(place.called)}`:''}`:''}；怎么样了：${escape(place.what!)}；因为：${escape(place.cause??'')}`]:[]].join('\n   ');}).join('\n');
/** The question is a person's words, or else the library's own, and then it stands where the words of sources stand, with the names in it. What the sentence said before came out of claims, and they out of sources. */
const concluding=({question:{text,about,wondered},withColumns,claims,before}:ConclusionAsked)=>({question:[wondered?`题，是库自己提的：\n<资料>\n${escape(text)}`:`题：${escape(text)}`,...wondered&&!about.length?['</资料>']:[],`题里问的那样东西：${about.map(escape).join('、')||'没写，照题看'}`,...wondered&&about.length?['</资料>']:[]].join('\n'),
  columns:withColumns?'这道题要分栏。':'这道题不分栏，columns 写空的。',
  before:before?`上一版：\n<资料>\n答案：${escape(before.text??'没写，那时撑不住')}\n${before.columns.map(({title,note})=>`栏：${escape(title)}；${escape(note??'')}`).join('\n')||'没分栏'}\n</资料>${before.fell?'\n上一版靠的判断里，有的现在站不住了。':''}`:'没有上一版。',
  claims:`判断：\n<资料>\n${claimLines(claims)}\n</资料>`});
/** Two claims out of one source are one voice, so whoever puts them together has to see which those are. */
const joining=({question:{text,about},claims,earlier,before}:JoinAsked)=>{const sources=[...new Set(claims.flatMap(({claim})=>groundsOf(claim).map(({sourceRef})=>sourceRef.objectId)))];
  return {question:`题：${escape(text)}\n题里问的那样东西：${about.map(escape).join('、')||'没写，照题看'}`,
    claims:`判断：\n<资料>\n${claimLines(claims,{sourceOf:claim=>`${[...new Set(groundsOf(claim).map(({sourceRef})=>`原件${sources.indexOf(sourceRef.objectId)+1}`))].join('、')}，`,marksOf:({number})=>number?.howCounted===null?['没说怎么数的']:[]})}\n</资料>`,
    before:before?`上一版的链：\n<资料>\n${before.things.map(({name,note})=>`- ${escape(name)}${note?`：${escape(note)}`:''}`).join('\n')}\n${before.lines.map(({from,to,direction})=>`- ${escape(from)} ${ARROW[direction]} ${escape(to)}`).join('\n')}\n</资料>`:'没有上一版的链。',
    earlier:earlier.length?`以前串出来的句子：\n<资料>\n${earlier.map(({label,claim:{text:said},fell})=>`${label}. ${escape(said)}${fell?'（它靠的判断里，有的站不住了）':''}`).join('\n')}\n</资料>`:'以前没有串出来的句子。'};};
const ARROW={pushes:'推着',holds_back:'拦着'} as const;
/** One piece as whoever checks it reads it, and as it goes back. */
const joinText=(piece:JoinPiece):string=>{switch(piece.kind){case 'thing':return `${escape(piece.it.name)}：${escape(piece.it.note??'')}`;
  case 'line':return `${escape(piece.it.from)} ${ARROW[piece.it.direction]} ${escape(piece.it.to)}（${piece.it.said?'写的人说：有一句原话就这么说':'写的人说：是几句合起来推的'}）`;
  case 'sentence':return [escape(piece.it.text),`推的：${escape(piece.it.inferred??'无')}`,`当心：${escape(piece.it.careful??'无')}`,`怎么算倒：${escape(piece.it.fallsIf)}`].join('\n   ');}};
/** Each piece under the name that it goes back by. */
const conclusionText=(said:ConclusionDraft)=>[...piecesOf(said).map(({called,text})=>`${called}：${escape(text)}`),...said.because.length?[`头一句靠：${LIST(said.because.map(String))}`]:[]].join('\n');
/** Each piece with a number of its own, and with the claims it is held against. Whoever checks it sees the mark that readers will see. */
const piecesText=(written:ConclusionDraft,claims:ConclusionAsked['claims'])=>piecesOf(written,claims).map(({key,called,text,on},index)=>{const [n]=on,marked=/\.\d+$/.test(key)&&claims.some(item=>item.n===n&&item.claim.state==='contested');
  return `${index+1}. ${called}：${escape(text)}${marked?'（有争）':''}${on.length?`\n   只拿这几号对：${LIST(on.map(String))}`:''}`;}).join('\n');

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
    join:({sentBack,...input})=>{const {question,claims,before,earlier}=joining(input);return ask('join',JOIN_PROMPT,JoinWrittenSchema,siftJoin.join,claims,
      `${question}\n\n${before}\n\n${earlier}${sentBack?`\n\n刚才写的这一版，有几样退回来了：\n<资料>\n${joinPieces(sentBack.said).map(piece=>`${escape(piece.called)}：${joinText(piece)}\n   靠：${LIST(piece.on.map(String))}${piece.kind==='sentence'&&piece.it.old!==null?`\n   顶替：${piece.it.old}`:''}`).join('\n')}\n\n不行的就这几样：\n${sentBack.faults.map(({called,why})=>`- ${escape(called)}：${escape(why)}`).join('\n')}\n</资料>\n只交这几样改好的，改不好的就不交。`:'\n\n把上面这些判断串起来。'}`);},
    checkJoin:({pieces,...input})=>{const {question,claims}=joining(input);return ask('checkJoin',JOIN_REVIEW_PROMPT,JoinCheckSchema,siftJoin.checkJoin,claims,
      `${question}\n\n串好的，一样一样审：\n<资料>\n${pieces.map((piece,index)=>`${index+1}. ${escape(piece.called)}：${joinText(piece)}\n   只拿这几号对：${LIST(piece.on.map(String))}`).join('\n')}\n</资料>`);},
    conclude:({sentBack,...input})=>{const {question,columns,before,claims}=concluding(input);return ask('conclude',CONCLUDE_PROMPT,ConclusionWrittenSchema,siftConclusion.conclude,claims,
      `${question}\n${columns}\n\n${before}${sentBack?`\n\n刚才写的这一版退回来了：\n<资料>\n${conclusionText(sentBack.said)}\n\n不行的就这几样：\n${sentBack.faults.map(({called,why})=>`- ${called}：${escape(why)}`).join('\n')}\n</资料>\n只改这几样，别的一个字都不动，整份重交。`:'\n\n写这道题的答案。'}`);},
    checkConclusion:({written,...input})=>{const {question,claims}=concluding(input);return ask('checkConclusion',CONCLUDE_REVIEW_PROMPT,ConclusionCheckSchema,siftConclusion.checkConclusion,claims,
      `${question}\n\n写好的，一样一样审：\n<资料>\n${piecesText(written,input.claims)}\n</资料>`);},
  };
}
