import {z} from 'zod';
import {CONCLUSION_MAX,latestSame,placementFinder,placementHolds,sameWordsFinder,type Actor,type Claim,type ClaimRef,type Conclusion,type ConclusionRow,type Placement,type Question,type Source,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {ReadContext} from './index.ts';
import type {Misfit} from './claim-writing.ts';
import type {Stood} from './driver-map.ts';
import {ADDRESS,shareableSources,tidy,wrongOf} from './model-cells.ts';
import {notFound,numbersIn} from './quantities.ts';
import type {ClaimModels,DigestNote} from './source-digest.ts';
import type {SourceFeaturePort} from './source-features.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

/** Written, checked, and both once more if it goes back. A round has two questions to write about at the most: one that a person asked, and one under it. */
export const CALLS_PER_CONCLUSION=4,CALLS_TO_CONCLUDE=2*CALLS_PER_CONCLUSION;
/** So many claims go into one sentence at the most. */
export const CLAIMS_SHOWN=40;
/** How long each piece may be, in characters. Punctuation does not count, and a Latin letter or a digit is half a character, as wide as it is. */
export const CONCLUSION_CHARS={answer:36,title:6,note:14,short:16} as const;
const charsIn=(text:string)=>[...text.replace(/[\p{P}\p{Z}\s]/gu,'')].reduce((sum,sign)=>sum+(/^[\x21-\x7e]$/u.test(sign)?.5:1),0);

/** A claim as it stood when it was shown to whoever wrote. */
export type ShownClaim=ClaimRef&Pick<Claim,'state'>;
/** One claim under a question, by a number of its own, since no model copies an id. `place`: where its arrow lands in the topic. */
export interface ClaimToWeigh {n:number;claim:Claim;from:readonly (string|null)[];place:Pick<Placement,'where'|'spot'|'called'|'what'|'cause'>|null}
export interface ConclusionAsked {
  question:{text:string;about:readonly string[];/** The library asked it by itself, so its words are those of some source. */ wondered:boolean};
  /** Whether there are to be columns under the sentence. */
  withColumns:boolean;claims:readonly ClaimToWeigh[];
  /** What it says now. `fell`: something it names holds no longer. */
  before:{text:string|null;columns:readonly {title:string;note:string|null}[];fell:boolean}|null}
export const ConclusionWrittenSchema=z.object({answer:z.string().nullable(),because:z.array(z.int()),columns:z.array(z.object({title:z.string(),note:z.string(),claims:z.array(z.object({n:z.int(),short:z.string()}))})),nearest:z.array(z.int())});
export type ConclusionWritten=z.infer<typeof ConclusionWrittenSchema>;
export const ConclusionCheckSchema=z.object({ok:z.boolean(),wrong:z.string().nullable()});
export type ConclusionCheck=z.infer<typeof ConclusionCheckSchema>;
const whole=<T>(schema:z.ZodType<T>)=>(raw:unknown):{value:T;misfits:Misfit[]}|null=>{const {success,data}=schema.safeParse(raw);return success?{value:data,misfits:[]}:null;};
/** One sentence hangs together, so an answer is taken as a whole or not at all. */
export const siftConclusion={conclude:whole(ConclusionWrittenSchema),checkConclusion:whole(ConclusionCheckSchema)};

// ---------------------------------------------------------------- what stands under a question

/** What a question is to be written from. `shown` tells it from what the last one was written from. */
export interface ConclusionToWrite {question:Question;withColumns:boolean;claims:readonly {claim:Claim;place:Placement|null}[];
  before:(Pick<ConclusionRow,'text'|'because'|'columns'|'nearest'>&{fell:boolean})|null;shown:readonly ShownClaim[]}
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
/** By which version a claim was first said, going back over those that say the same with more or less behind them, or with more against them. */
function firstSaid(claims:readonly Claim[],over:readonly NonNullable<Claim['replaces']>['why'][]):(ref:ClaimRef)=>string{
  const versions=new Map(claims.map(claim=>[keyOf(claim),claim]));
  return ref=>{let key=keyOf(ref);for(let at=versions.get(key);at?.replaces&&over.includes(at.replaces.why)&&versions.has(keyOf(at.replaces.claim));at=versions.get(key))key=keyOf(at.replaces.claim);return key;};
}
/** What was shown, in a form that stays the same while nothing but more support comes in. With more against a claim, or once somebody disputes it, there is something new to weigh. */
function sameShown(claims:readonly Claim[]):(one:readonly ShownClaim[],other:readonly ShownClaim[])=>boolean{
  const first=firstSaid(claims,['more_support']),keys=(shown:readonly ShownClaim[])=>shown.map(item=>`${first(item)} ${item.state}`).sort().join('\n');
  return (one,other)=>keys(one)===keys(other);
}
const heardBy=(readers:readonly string[],its:readonly string[])=>readers.every(id=>its.includes(id));
/**
 * The claims that stand or are contested under this question, and what it says now. Null where there are none, or the same ones as the last time somebody wrote about them.
 * `cameInFor`: the question that a version of a claim came in for, null for none. `under`: this question and every one below it. What came in for none may belong to any topic, but not to a small question under one.
 * What is written may retell any claim that was shown, so all of them are ones that the same people hear of: those who hear of the most claims here, and among equals the larger circle. The others stay out.
 * Of more than `CLAIMS_SHOWN` those stay that the last sentence names, then those that came in for this very question, then the newest.
 */
export function conclusionToWrite({question,topicId,claims,cameInFor,under,placements,rows,lastShown,readersOf,tookDown}:{question:Question;/** Whose map its arrows lie on, null where no person asked anything above it. It has columns if it is that topic itself. */ topicId:string|null;
  /** Every version of every claim, oldest first. */
  claims:readonly Claim[];cameInFor:ReadonlyMap<string,string|null>;under:ReadonlySet<string>;placements:readonly Placement[];
  /** What was written about this question, oldest first. */
  rows:readonly {row:ConclusionRow;shown:readonly ShownClaim[]}[];
  /** What the last one was shown who wrote about it, whatever became of that. */
  lastShown:readonly ShownClaim[]|null;readersOf:(claim:ClaimRef)=>readonly string[];tookDown:ReadonlySet<string>}):ConclusionToWrite|null{
  const sameWords=sameWordsFinder(claims),isTopic=question.id===topicId,cameIn=(claim:Claim)=>sameWords(claim).map(key=>cameInFor.get(key)??null);
  const its=(claim:Claim)=>cameIn(claim).some(id=>id!==null&&under.has(id)),found=claims.filter(claim=>(claim.state==='standing'||claim.state==='contested')&&(its(claim)||isTopic&&cameIn(claim).some(id=>id===null)));
  if(!found.length)return null;
  const circles=new Map<string,{readers:readonly string[];times:number}>();
  for(const claim of found){const readers=[...readersOf(claim)].sort(),key=readers.join('\n');circles.set(key,{readers,times:(circles.get(key)?.times??0)+1});}
  const {readers}=[...circles.values()].sort((a,b)=>b.times-a.times||b.readers.length-a.readers.length)[0]!,heard=found.filter(claim=>heardBy(readers,readersOf(claim)));
  const last=rows.filter(({shown})=>shown.every(ref=>heardBy(readers,readersOf(ref)))).at(-1)?.row??null,stands=standsBy(claims,tookDown),named=new Set(last?namedIn(last).map(ref=>keyOf(stands.now(ref)??ref)):[]);
  const order=new Map(claims.map((claim,index)=>[claim,index])),rank=(claim:Claim)=>named.has(keyOf(claim))?0:its(claim)?1:2;
  const kept=[...heard].sort((a,b)=>rank(a)-rank(b)||order.get(b)!-order.get(a)!).slice(0,CLAIMS_SHOWN).sort((a,b)=>order.get(a)!-order.get(b)!),shown=kept.map(({id,version,state})=>({id,version,state}));
  if(lastShown&&sameShown(claims)(shown,lastShown))return null;
  const placed=topicId===null?()=>null:placementFinder(topicId,placements,claims);
  return {question,withColumns:isTopic,shown,before:last&&{text:last.text,because:last.because,columns:last.columns,nearest:last.nearest,fell:!stands.all(last)},
    claims:kept.map(claim=>{const place=claim.kind==='drives'?placed(claim):null;return {claim,place:place&&placementHolds(place)?place:null};})};
}

// ---------------------------------------------------------------- writing it

/** What a program can say against what was written before anybody looks at it, or the same in the form in which it is checked and stored. */
export function fitConclusion(written:ConclusionWritten,{claims,withColumns}:Pick<ConclusionAsked,'claims'|'withColumns'>):{written:ConclusionWritten}|{why:string}{
  const given=new Map(claims.map(item=>[item.n,item])),faults:string[]=[],answer=tidy(written.answer),distinct=(list:readonly number[])=>[...new Set(list)];
  const because=answer===null?[]:distinct(written.because),nearest=answer===null?distinct(written.nearest).slice(0,CONCLUSION_MAX.nearest):[];
  const columns=answer===null||!withColumns?[]:written.columns.map(({title,note,claims:items})=>({title:tidy(title)??'',note:tidy(note)??'',claims:items.map(({n,short})=>({n,short:tidy(short)??''}))}));
  const inColumns=columns.flatMap(column=>column.claims.map(({n})=>n)),unknown=distinct([...because,...nearest,...inColumns]).filter(n=>!given.has(n));
  if(unknown.length)return {why:`给你的判断里没有这几号：${unknown.join('、')}`};
  const tooLong=(name:string,text:string,most:number)=>{if(charsIn(text)>most)faults.push(`${name}超过 ${most} 个字：“${text}”`);};
  /** Numbers are held against the very claims that a piece leans on, and not against all there are. */
  const numbers=(name:string,text:string,on:readonly number[])=>{
    // Whoever writes is shown on which day the source came out, so the year of an old one may be named.
    const said=on.flatMap(n=>{const {claim:{text:words,scope,drives,times:{published}}}=given.get(n)!,[year,month,day]=published?.split('-').map(Number)??[];return [words,scope,drives?.from.name,drives?.to.name,published&&`${year} 年 ${month} 月 ${day} 日`].flatMap(part=>part?[{text:part,publishedAt:published}]:[]);});
    const missing=(grounds:typeof said)=>notFound({words:[text],amounts:[],spans:[],due:null},grounds),lost=missing(said);
    if(lost.length)faults.push(`${name}里这几个数，它靠的判断里没有：${lost.join('、')}`);
    for(const {of,cut,told} of SHARES){if(told(text))continue;const bare=missing(said.map(ground=>({...ground,text:ground.text.replace(cut,'')}))).filter(as=>!lost.includes(as));
      if(bare.length)faults.push(`${name}里的 ${bare.join('、')}，判断说的是${of}，这层意思没写出来`);}};
  if(answer===null){if(!nearest.length)faults.push('没写答案，也没说哪几句最靠近');}
  else{
    if(!because.length)faults.push('没写答案靠哪几句');
    if(because.length>CONCLUSION_MAX.because)faults.push(`答案靠的超过 ${CONCLUSION_MAX.because} 句`);
    if(because.length&&because.every(n=>given.get(n)!.claim.state==='contested'))faults.push('答案靠的全是有争的，有争的不能单独撑答案');
    tooLong('答案',answer,CONCLUSION_CHARS.answer);if(answer.split(/[。；！？;!?]+/u).filter(part=>part.trim()).length>2)faults.push('答案超过两小句');
    numbers('答案',answer,because);
    if(withColumns&&(columns.length<2||columns.length>CONCLUSION_MAX.columns))faults.push(`要分二到四栏，写了 ${columns.length} 栏`);
    if(new Set(columns.map(({title})=>title)).size<columns.length)faults.push('有两栏的标题一样');
    const twice=distinct(inColumns.filter((n,index)=>inColumns.indexOf(n)<index));if(twice.length)faults.push(`一句只放一栏，这几号放了两回：${twice.join('、')}`);
    for(const {title,note,claims:items} of columns){
      if(!title||!note||!items.length||items.some(({short})=>!short))faults.push(`“${title}”这一栏没填全`);
      if(items.length>CONCLUSION_MAX.inColumn)faults.push(`“${title}”这一栏超过 ${CONCLUSION_MAX.inColumn} 句`);
      tooLong('标题',title,CONCLUSION_CHARS.title);tooLong('标题下那句',note,CONCLUSION_CHARS.note);numbers(`“${title}”的标题和下面那句`,`${title}。${note}`,items.map(({n})=>n));
      for(const {n,short} of items){tooLong(`${n} 号的短说法`,short,CONCLUSION_CHARS.short);numbers(`${n} 号的短说法`,short,[n]);}}
  }
  if([answer??'',...columns.flatMap(({title,note,claims:items})=>[title,note,...items.map(({short})=>short)])].some(text=>ADDRESS.test(text)))faults.push('里头有网址');
  return faults.length?{why:faults.join('；')}:{written:{answer,because,columns,nearest}};
}
/**
 * A number that is only a share of a share: seven tenths of what came on top are not seven tenths of all. `cut` finds the words in which a claim says so, with every number in them, also in “of the new ones, seven tenths”; whatever stands nowhere else is such
 * a number, and `told` looks for anything beside it that says so too: what is new, or for a share of something just named, that thing or its own number. No program can say whether the sense is right, only that nothing of it is there.
 */
const SHARES=[
  {of:'新增的、多出来的那一份',cut:/(?:[\d.,]+|[一二两三四五六七八九十百千]+)\s*(?:%|％|成|倍|个百分点)?\s*的?\s*(?:新增|增量|多出来)[^，。；！？,;]*|(?:新增|增量|多出来)(?:[^，。；！？,;]*(?:里|里头|里面|中)[，,])?[^，。；！？,;]*/gu,told:(text:string)=>/增|新|涨|(?<![大众诸许很])多(?![数少半是])/u.test(text)},
  {of:'其中的那一份',cut:/其中[^，。；！？,;]*/gu,told:(text:string)=>/其中|里|中|占|的/u.test(text)||numbersIn(text).length>1},
] as const;

/** What came of it. Without a row the sentence that was there stays. */
export interface Concluded {row:Omit<ConclusionRow,'round'>|null;notes:DigestNote[]}
/** A note on a sentence that was not written. `shown` where it was given up with these very claims, so nobody asks again until they change; without it the next round does. */
export const notConcluded=(questionId:string,why:string,shown:readonly ShownClaim[]|null,said:unknown=null):DigestNote=>({kind:'not_concluded',text:why,detail:{question:questionId,shown,said}});
/**
 * Says in one sentence what a question comes down to, or that nothing carries a sentence yet: one model writes it, a program holds it against the claims it names, and another model checks it. What either turns down goes back once, with the
 * reason. The second time nothing is written.
 */
export function createConcluder({features,mayShare}:{features:Pick<SourceFeaturePort,'readSource'>;mayShare:(source:Source)=>boolean}){
  return async function conclude({writer,reviewer,models,toWrite:{question,withColumns,claims:waiting,before,shown}}:{writer:CapabilityContext;reviewer:Actor;models:Pick<ClaimModels,'conclude'|'checkConclusion'>;toWrite:ConclusionToWrite}):Promise<Concluded>{
    const shareable=shareableSources({features,mayShare},writer),claims:ClaimToWeigh[]=[],tries:{said:ConclusionWritten;why:string}[]=[];
    for(const {claim,place} of waiting){const from=await shareable(claim);if(from)claims.push({n:claims.length+1,claim,place,from:from.map(({features:{publisher}})=>publisher)});}
    if(!claims.length)return {row:null,notes:[notConcluded(question.id,'没有一句能给模型看',shown)]};
    // Two columns need two claims.
    const asked:ConclusionAsked={question:{text:question.text,about:question.about.map(({name})=>name),wondered:question.from==='unknown'},withColumns:withColumns&&claims.length>1,claims,before:before&&{text:before.text,columns:before.columns.map(({title,note})=>({title,note})),fell:before.fell}};
    const refOf=(n:number)=>{const {claim:{id,version}}=claims[n-1]!;return {id,version};};
    while(tries.length<CALLS_PER_CONCLUSION/2){
      const {value:said,model}=await models.conclude({...asked,sentBack:tries.at(-1)??null}),fits=fitConclusion(said,asked);
      if('why' in fits){tries.push({said,why:fits.why});continue;}
      const {written}=fits,checked=await models.checkConclusion({...asked,written});
      if(!checked.value.ok){tries.push({said,why:wrongOf(checked.value.wrong)});continue;}
      return {notes:[],row:{questionId:question.id,text:written.answer,because:written.because.map(refOf),nearest:written.nearest.map(refOf),columns:written.columns.map(({title,note,claims:items})=>({title,note,claims:items.map(({n,short})=>({claim:refOf(n),short}))})),
        by:{principalId:writer.principal.id,kind:'agent',model},reviewedBy:{...reviewer,model:checked.model}}};
    }
    return {row:null,notes:[notConcluded(question.id,`退回改过一次还是不行，不换：${tries.at(-1)!.why}`,shown,tries)]};
  };
}

// ---------------------------------------------------------------- reading it

type Named=Pick<ConclusionRow,'because'|'columns'|'nearest'>;
/** Every claim that somebody finds in it. */
export const namedIn=({because,columns,nearest}:Named):ClaimRef[]=>[...because,...columns.flatMap(({claims})=>claims.map(({claim})=>claim)),...nearest];
/** Whether what it names still holds, by the rule that explanations go by: another version with the same words and more support is as good, one that is only overdue takes nothing down with it. `tookDown`: by `id/version`, what has to be looked at again because something under it fell. */
export function standsBy(claims:readonly Claim[],tookDown:ReadonlySet<string>){
  const versions=new Map<string,Claim[]>();for(const claim of claims)versions.set(claim.id,[...versions.get(claim.id)??[],claim]);
  const now=(ref:ClaimRef)=>latestSame(ref,versions.get(ref.id)??[]);
  return {now,all:(row:Named)=>namedIn(row).every(ref=>{const claim=now(ref);return !!claim&&(claim.state==='standing'||claim.state==='contested'||claim.state==='needs_review'&&!tookDown.has(keyOf(claim))||claim.state==='came_true'&&!claim.replacedBy);})};
}
const LEVELS=['low','medium','high'] as const;
/** What a question says, out of the rows on it that this reader may have, oldest first, and the claims as they stood at that moment. */
export function conclusionFrom(rows:readonly Stood<ConclusionRow>[],claims:readonly Claim[],tookDown:ReadonlySet<string>):Conclusion|null{
  const latest=rows.at(-1);if(!latest)return null;
  const {at,value:row}=latest,{now,all}=standsBy(claims,tookDown),before=rows.filter(({value})=>value.text!==row.text).at(-1),first=firstSaid(claims,['more_support','more_opposition','less_support']),had=new Set(before?.value.because.map(first));
  return {...row,at,columns:row.columns.map(column=>({...column,claims:column.claims.map(item=>({...item,contested:now(item.claim)?.state==='contested'}))})),
    confidence:row.text===null?null:LEVELS[Math.min(...row.because.map(ref=>LEVELS.indexOf(now(ref)?.confidence??'low')))]!,needsReview:!all(row),
    previous:before?{text:before.value.text,because:before.value.because,round:before.value.round,at:before.at}:null,newBecause:before?row.because.filter(ref=>!had.has(first(ref))):[]};
}

type Request=z.infer<typeof V2_PORTS['conclusions']['request']>;
export interface ConclusionPort {
  /** Of each of these questions that this reader hears of: the rows that name nothing, and were written from nothing, that is kept from them, oldest first. */
  history(context:ReadContext,request:Request):Promise<{rows:ReadonlyMap<string,readonly Stood<ConclusionRow>[]>;/** Every version of what these rows name. */ claims:readonly Claim[];tookDown:ReadonlySet<string>}>;
}
/** Whoever asks has to be allowed to read both lists it is made of. Where there is nothing to give, nobody is told why. */
export function createConclusionReader({port}:{port:ConclusionPort}){
  return async(context:CapabilityContext,request:Request):Promise<{conclusions:Conclusion[]}>=>{
    for(const action of ['claims:read','questions:read'])authorizeCapability(context,action);
    const {rows,claims,tookDown}=await port.history(context,request);
    return {conclusions:[...new Set(request.questionIds)].flatMap(id=>conclusionFrom(rows.get(id)??[],claims,tookDown)??[])};
  };
}
