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
/** So many rounds of a day are for sentences alone at the most, those in which a model was asked and never about a source. While the models cannot be asked a sentence is due again after every pause, and that would use up the rounds of the day before the next source comes. */
export const ROUNDS_TO_CONCLUDE=2;
/** So many claims go into one sentence at the most. */
export const CLAIMS_SHOWN=40;
/** How long each piece may be, in characters. Punctuation does not count, and a Latin letter or a digit is half a character, as wide as it is. */
export const CONCLUSION_CHARS={answer:36,title:6,note:14,short:16} as const;
export const charsIn=(text:string)=>[...text.replace(/[\p{P}\p{Z}\s]/gu,'')].reduce((sum,sign)=>sum+(/^[\x21-\x7e]$/u.test(sign)?.5:1),0);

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
/** One line for each piece, by the number that it was shown with. */
export const ConclusionCheckSchema=z.object({parts:z.array(z.object({part:z.int(),ok:z.boolean(),wrong:z.string().nullable()}))});
export type ConclusionCheck=z.infer<typeof ConclusionCheckSchema>;
export const whole=<T>(schema:z.ZodType<T>)=>(raw:unknown):{value:T;misfits:Misfit[]}|null=>{const {success,data}=schema.safeParse(raw);return success?{value:data,misfits:[]}:null;};
/** An answer of another shape is of no use, in whatever part of it that is. */
export const siftConclusion={conclude:whole(ConclusionWrittenSchema),checkConclusion:whole(ConclusionCheckSchema)};

// ---------------------------------------------------------------- what stands under a question

/** What a question is to be written from. `shown` tells it from what the last one was written from. */
export interface ConclusionToWrite {question:Question;withColumns:boolean;claims:readonly {claim:Claim;place:Placement|null}[];
  before:(Pick<ConclusionRow,'text'|'because'|'columns'|'nearest'>&{fell:boolean;/** All that whoever wrote it was shown, since its words may retell any of that. */ from:readonly Claim[]})|null;shown:readonly ShownClaim[]}
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
/** Why a version may make room for one in the same words. */
const SAME_WORDS:readonly NonNullable<Claim['replaces']>['why'][]=['more_support','more_opposition','less_support'];
/** By which version a claim was first said, going back over those that say the same with more or less behind them, or with more against them. */
function firstSaid(claims:readonly Claim[],over:readonly NonNullable<Claim['replaces']>['why'][]):(ref:ClaimRef)=>string{
  const versions=new Map(claims.map(claim=>[keyOf(claim),claim]));
  return ref=>{let key=keyOf(ref);for(let at=versions.get(key);at?.replaces&&over.includes(at.replaces.why)&&versions.has(keyOf(at.replaces.claim));at=versions.get(key))key=keyOf(at.replaces.claim);return key;};
}
/** What was shown, in a form that stays the same while nothing but more support comes in. With more against a claim, or once somebody disputes it, there is something new to weigh. */
export function sameShown(claims:readonly Claim[]):(one:readonly ShownClaim[],other:readonly ShownClaim[])=>boolean{
  const first=firstSaid(claims,['more_support']),keys=(shown:readonly ShownClaim[])=>shown.map(item=>`${first(item)} ${item.state}`).sort().join('\n');
  return (one,other)=>keys(one)===keys(other);
}
/** Whether everybody among these readers hears of what `its` readers hear of. */
export const heardBy=(readers:readonly string[],its:readonly string[])=>readers.every(id=>its.includes(id));
/**
 * The claims that stand or are contested under this question, and what it says now. Null where there are none, or the same ones as the last time somebody wrote about them.
 * `cameInFor`: the question that a version of a claim came in for, null for none. `under`: this question and every one below it. What came in for none may belong to any topic, but not to a small question under one.
 * What is written may retell any claim that was shown, so all of them are ones that the same people hear of: those who hear of the most claims here, and among equals the larger circle. The others stay out.
 * Of more than `CLAIMS_SHOWN` those stay that the last sentence names, then those that came in for this very question, then the newest. Others stay then than when that sentence was written, and this alone is nothing new.
 */
export function conclusionToWrite({question,topicId,claims,cameInFor,under,placements,rows,lastShown,readersOf,tookDown,atMost=CLAIMS_SHOWN}:{/** So many claims at the most. */ atMost?:number;question:Question;/** Whose map its arrows lie on, null where no person asked anything above it. It has columns if it is that topic itself. */ topicId:string|null;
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
  const earlier=rows.filter(({shown})=>shown.every(ref=>heardBy(readers,readersOf(ref)))),last=earlier.at(-1)??null,stands=standsBy(claims,tookDown),order=new Map(claims.map((claim,index)=>[claim,index]));
  const keptFor=(row:ConclusionRow|undefined)=>{const named=new Set(row?namedIn(row).map(ref=>keyOf(stands.now(ref)??ref)):[]),rank=(claim:Claim)=>named.has(keyOf(claim))?0:its(claim)?1:2;return [...heard].sort((a,b)=>rank(a)-rank(b)||order.get(b)!-order.get(a)!).slice(0,atMost).sort((a,b)=>order.get(a)!-order.get(b)!);};
  const shownOf=(some:readonly Claim[])=>some.map(({id,version,state})=>({id,version,state})),kept=keptFor(last?.row),shown=shownOf(kept),same=sameShown(claims);
  if(lastShown&&(same(shown,lastShown)||last&&same(last.shown,lastShown)&&same(shownOf(keptFor(earlier.at(-2)?.row)),lastShown)))return null;
  const placed=topicId===null?()=>null:placementFinder(topicId,placements,claims);
  return {question,withColumns:isTopic,shown,before:last&&{text:last.row.text,because:last.row.because,columns:last.row.columns,nearest:last.row.nearest,fell:!stands.all(last.row),from:claims.filter(claim=>last.shown.some(ref=>keyOf(ref)===keyOf(claim)))},
    claims:kept.map(claim=>{const place=claim.kind==='drives'?placed(claim):null;return {claim,place:place&&placementHolds(place)?place:null};})};
}

// ---------------------------------------------------------------- piece by piece

/** What was written, or what is left of it. The line under a title and the short words for a claim may be missing. */
export interface ConclusionDraft {answer:string|null;because:readonly number[];nearest:readonly number[];columns:readonly {title:string;note:string|null;claims:readonly {n:number;short:string|null}[]}[]}
/** One thing in it that is right or wrong by itself. `called`: what models and notes call it. `on`: the claims that it is held against, and no others. */
export interface Piece {key:string;called:string;text:string;on:readonly number[]}
/** `out`: the claim itself has no place there, and not only its short words are wrong. */
export interface Fault {key:string;called:string;why:string;out?:true}
export interface SentBack {said:ConclusionDraft;faults:readonly Pick<Fault,'called'|'why'>[]}
const SENTENCE={key:'answer',called:'头一句'},COLUMNS={key:'columns',called:'分栏'};
const titleOf=(at:number)=>({key:`${at}.title`,called:`第 ${at+1} 栏的标题`}),noteOf=(at:number)=>({key:`${at}.note`,called:`第 ${at+1} 栏标题下那句`}),shortOf=(at:number,index:number,n:number)=>({key:`${at}.${index}`,called:`第 ${at+1} 栏里 ${n} 号的短说法`});
const EXPECTED=/预计|预期|(?<![不尽])可能(?!性)|也许|或许|有望/u,ONE_PARTY=/表示|认为|指出|声称|宣称|透露|(?:判断|估算|估计)[，,：:]|(?<![名对简俗职统人号通])称(?![为作重呼])|(?<![小据传听解])说(?![明法服成])/u;
/** What a short sentence loses first of what a claim says: that it is only expected, and that it is one party who says so. A program has only its words to go by. So whoever writes and whoever checks is told to look, and nothing is turned down over it. */
export const saysOnly=({kind,text}:Pick<Claim,'kind'|'text'>):string[]=>[...kind==='forecast'||EXPECTED.test(text)?['只是预计或可能']:[],...kind==='forecast'||kind==='view'||ONE_PARTY.test(text)?['一家说的']:[]];
/**
 * In the order in which they are read. Whoever checks them names them by their place in this list, from one. With the claims at hand the sentence is asked about once more for each that it leans on and that is only expected, or only one party's word:
 * looked at as a whole it passes too easily.
 */
export function piecesOf({answer,because,nearest,columns}:ConclusionDraft,claims:readonly Pick<ClaimToWeigh,'n'|'claim'>[]=[]):Piece[]{
  if(answer===null)return [{...SENTENCE,text:`没写，说判断撑不住；最靠近的是 ${nearest.join('、')}`,on:[]}];
  const only=because.flatMap(n=>{const its=claims.find(item=>item.n===n),marks=its?saysOnly(its.claim):[];return marks.length?[{key:SENTENCE.key,called:`${SENTENCE.called}（靠的 ${n} 号）`,text:marks.join('、'),on:[n]}]:[];});
  return [{...SENTENCE,text:answer,on:because},...only,...columns.flatMap(({title,note,claims},at)=>{const on=claims.map(({n})=>n);
    return [{...titleOf(at),text:title,on},...note===null?[]:[{...noteOf(at),text:note,on}],...claims.flatMap(({n,short},index)=>short===null?[]:[{...shortOf(at,index,n),text:short,on:[n]}])];})];
}
/** What is left once each piece at fault is out: without its title a column goes, and without two of them all do. Null where it is the sentence, since nothing stands without that. */
export function withoutFaults(draft:ConclusionDraft,faults:readonly Fault[]):ConclusionDraft|null{
  const bad=({key}:{key:string})=>faults.some(fault=>fault.key===key),out=({key}:{key:string})=>faults.some(fault=>fault.key===key&&fault.out);if(bad(SENTENCE))return null;
  const columns=draft.columns.flatMap(({title,note,claims},at)=>bad(titleOf(at))?[]:[{title,note:bad(noteOf(at))?null:note,claims:claims.flatMap(({n,short},index)=>{const its=shortOf(at,index,n);return out(its)?[]:[{n,short:bad(its)?null:short}];})}]);
  return {...draft,columns:columns.length<2?[]:columns};
}
/**
 * The second version, with every piece as it was that nobody had anything against: whoever writes is told to leave those alone, and this makes sure of it. A column is found again by its title, or else by the claims in it.
 * Which claims stand in a column only changes where its title was at fault, or a claim that has no place there. New columns count only where there were too few.
 */
export function onlyMended(first:ConclusionDraft,faults:readonly Fault[],second:ConclusionDraft):ConclusionDraft{
  const bad=({key}:{key:string})=>faults.some(fault=>fault.key===key),{answer,because,nearest}=bad(SENTENCE)?second:first;
  if(first.answer===null||answer===null)return bad(SENTENCE)?second:first;
  const staying=new Set(first.columns.filter((_column,at)=>!bad(titleOf(at))).map(({title})=>title)),taken=new Set<ConclusionDraft['columns'][number]>();
  const columns=first.columns.flatMap(({title,note,claims},at)=>{
    const shared=(column:ConclusionDraft['columns'][number])=>column.claims.filter(({n})=>claims.some(item=>item.n===n)).length,free=second.columns.filter(column=>!taken.has(column));
    const now=!bad(titleOf(at))&&free.find(column=>column.title===title)||free.filter(column=>!staying.has(column.title)&&shared(column)).sort((a,b)=>shared(b)-shared(a))[0];if(now)taken.add(now);
    if(bad(titleOf(at))&&!now)return [];
    const kept=claims.filter(({n},index)=>!bad(shortOf(at,index,n))),anew=(n:number)=>second.columns.flatMap(column=>column.claims).find(item=>item.n===n)?.short??null;
    const moves=bad(titleOf(at))||faults.some(({key,out})=>out&&key.startsWith(`${at}.`)),which=moves&&now?now.claims:claims;
    return [{title:bad(titleOf(at))?now!.title:title,note:bad(noteOf(at))?now?.note??null:note,claims:which.map(({n})=>kept.find(item=>item.n===n)??{n,short:anew(n)})}];});
  return {answer,because,nearest,columns:bad(COLUMNS)?[...columns,...second.columns.filter(column=>!taken.has(column))]:columns};
}

// ---------------------------------------------------------------- writing it

/** The same in the form in which it is checked and stored, and what a program can say against each piece before anybody looks at it. */
export function fitConclusion(said:ConclusionDraft,{claims,withColumns}:Pick<ConclusionAsked,'claims'|'withColumns'>):{written:ConclusionDraft;faults:Fault[]}{
  const given=new Map(claims.map(item=>[item.n,item])),faults:Fault[]=[],answer=tidy(said.answer),distinct=(list:readonly number[])=>[...new Set(list)],unknown=(list:readonly number[])=>list.filter(n=>!given.has(n));
  const fault=(piece:{key:string;called:string},whys:readonly string[],out=false)=>{for(const why of whys)faults.push({key:piece.key,called:piece.called,why,...out&&{out}});};
  /** Numbers are held against the very claims that a piece leans on, and not against all there are. One that leans on none is at fault for that already. `beside`: all that is read together with it. */
  const against=(text:string,most:number,on:readonly number[],beside=text):string[]=>{
    // Whoever writes is shown on which day the source came out, so the year of an old one may be named.
    const grounds=on.flatMap(n=>{const {claim:{text:words,scope,drives,times:{published}}}=given.get(n)!,[year,month,day]=published?.split('-').map(Number)??[];return [words,scope,drives?.from.name,drives?.to.name,published&&`${year} 年 ${month} 月 ${day} 日`].flatMap(part=>part?[{text:part,publishedAt:published}]:[]);});
    const missing=(from:typeof grounds)=>!on.length?[]:notFound({words:[text],amounts:[],spans:[],due:null},from),lost=missing(grounds);
    return [...charsIn(text)>most?[`超过 ${most} 个字`]:[],...ADDRESS.test(text)?['里头有网址']:[],...lost.length?[`这几个数，它靠的判断里没有：${lost.join('、')}`]:[],
      ...SHARES.flatMap(({of,cut,parts,told})=>{const bare=told(beside)?[]:missing(grounds.map(ground=>({...ground,text:ground.text.replace(cut,found=>found.replace(parts,''))}))).filter(as=>!lost.includes(as));return bare.length?[`判断里的 ${bare.join('、')} 说的是${of}，这层意思没写出来`]:[];})];};
  const none=(list:readonly number[])=>unknown(list).length?[`给你的判断里没有这几号：${unknown(list).join('、')}`]:[];
  if(answer===null){const nearest=distinct(said.nearest).slice(0,CONCLUSION_MAX.nearest);fault(SENTENCE,nearest.length?none(nearest):['没写答案，也没说哪几句最靠近']);return {written:{answer,because:[],nearest,columns:[]},faults};}
  const because=distinct(said.because),known=because.filter(n=>given.has(n));
  fault(SENTENCE,[...because.length?none(because):['没写靠哪几句'],...because.length>CONCLUSION_MAX.because?[`靠的超过 ${CONCLUSION_MAX.because} 句`]:[],...known.length&&known.every(n=>given.get(n)!.claim.state==='contested')?['靠的全是有争的，有争的不能单独撑答案']:[],
    ...answer.split(/[。；！？;!?]+/u).filter(part=>part.trim()).length>2?['超过两小句']:[],...against(answer,CONCLUSION_CHARS.answer,known)]);
  const columns=!withColumns?[]:said.columns.map(({title,note,claims:items})=>({title:tidy(title)??'',note:tidy(note),claims:items.map(({n,short})=>({n,short:tidy(short)}))})),seen=new Set<number>();
  if(withColumns&&columns.length<2)fault(COLUMNS,[`要分二到四栏，写了 ${columns.length} 栏`]);
  for(const [at,{title,note,claims:items}] of columns.entries()){const on:number[]=[];
    for(const [index,{n,short}] of items.entries()){const its=shortOf(at,index,n),noPlace=!given.has(n)?'给你的判断里没有这一号':seen.has(n)?'前头已经放过这一号，一句只放一回':on.length===CONCLUSION_MAX.inColumn?`一栏最多 ${CONCLUSION_MAX.inColumn} 句`:null;
      if(noPlace){fault(its,[noPlace],true);continue;}
      seen.add(n);on.push(n);fault(its,short===null?['没写']:against(short,CONCLUSION_CHARS.short,[n]));}
    fault(titleOf(at),[...at>=CONCLUSION_MAX.columns?[`最多 ${CONCLUSION_MAX.columns} 栏，这一栏多了`]:[],...!title?['没写']:columns.findIndex(column=>column.title===title)<at?['前头有一栏也叫这个']:[],...on.length?[]:['这一栏没有判断'],...against(title,CONCLUSION_CHARS.title,on)]);
    fault(noteOf(at),note===null?['没写']:against(note,CONCLUSION_CHARS.note,on,`${title}。${note}`));}
  return {written:{answer,because,nearest:[],columns},faults};
}
/**
 * A number that is only a share of a share: seven tenths of what came on top are not seven tenths of all. `cut` finds the words in which a claim says so, also in “of the new ones, seven tenths”, and `parts` what of them is meant; whatever stands nowhere else is such
 * a number, and `told` looks for anything beside it that says so too: what is new, or for a share of something just named, that thing or its own number. No program can say whether the sense is right, only that nothing of it is there.
 * Of something just named only a share says too little by itself: 其中 6 座停工 are six of them, whatever they are part of.
 */
const NUMERALS='[\\d.,]+|[〇零一二两三四五六七八九十百千]+',OF_ALL=new RegExp(`(?:${NUMERALS})\\s*(?:%|％|成(?![为立本员就果长熟功分交])[一二三四五六七八九半]?|倍)|(?:${NUMERALS})\\s*分之\\s*(?:${NUMERALS})|一半`,'gu');
const SHARES=[
  {of:'新增的、多出来的那一份',cut:/(?:[\d.,]+|[一二两三四五六七八九十百千]+)\s*(?:%|％|成|倍|个百分点)?\s*的?\s*(?:新增|增量|多出来)[^，。；！？,;]*|(?:新增|增量|多出来)(?:[^，。；！？,;]*(?:里|里头|里面|中)[，,])?[^，。；！？,;]*/gu,parts:/[^]+/gu,told:(text:string)=>/增|添|新|涨|(?<![大众诸许很])多(?![数少半是])/u.test(text)},
  {of:'其中的那一份',cut:/其中[^，。；！？,;]*/gu,parts:OF_ALL,told:(text:string)=>/其中|里|中|占|的/u.test(text)||numbersIn(text).length>1},
] as const;

/** What came of it. Without a row the sentence that was there stays. With one, the notes say what was left out of it. */
export interface Concluded {row:Omit<ConclusionRow,'round'>|null;notes:DigestNote[];/** The models could not be asked, so nothing is known against these claims, and this was no try. */ unasked?:boolean}
/** A note on a sentence that was not written. `shown` where it was given up with these very claims, so nobody asks again until they change; without it the next round does. */
export const notConcluded=(questionId:string,why:string,shown:readonly ShownClaim[]|null,said:unknown=null):DigestNote=>({kind:'not_concluded',text:why,detail:{question:questionId,shown,said}});
/**
 * Says in one sentence what a question comes down to, or that nothing carries a sentence yet: one model writes it, a program holds each piece of it against the claims that the piece leans on, and so does another model. What either turns down goes back
 * once, with the reasons, and only that may change. What is turned down after that is left out, and a note says so. Without its sentence nothing of it is written.
 */
export function createConcluder({features,mayShare}:{features:Pick<SourceFeaturePort,'readSource'>;mayShare:(source:Source)=>boolean}){
  return async function conclude({writer,reviewer,models,toWrite:{question,withColumns,claims:waiting,before,shown}}:{writer:CapabilityContext;reviewer:Actor;models:Pick<ClaimModels,'conclude'|'checkConclusion'>;toWrite:ConclusionToWrite}):Promise<Concluded>{
    const shareable=shareableSources({features,mayShare},writer),claims:ClaimToWeigh[]=[],notes:DigestNote[]=[];
    for(const {claim,place} of waiting){const from=await shareable(claim);if(from)claims.push({n:claims.length+1,claim,place,from:from.map(({features:{publisher}})=>publisher)});}
    if(!claims.length)return {row:null,notes:[notConcluded(question.id,'没有一句能给模型看',shown)]};
    // Two columns need two claims.
    let told=before;for(const claim of before?.from??[])if(!await shareable(claim)){told=null;break;}
    const asked:ConclusionAsked={question:{text:question.text,about:question.about.map(({name})=>name),wondered:question.from==='unknown'},withColumns:withColumns&&claims.length>1,claims,before:told&&{text:told.text,columns:told.columns.map(({title,note})=>({title,note})),fell:told.fell}};
    const refOf=(n:number)=>{const {claim:{id,version}}=claims[n-1]!;return {id,version};};
    /** A piece that nobody said a word about is not taken for a good one. */
    const check=async(written:ConclusionDraft):Promise<{model:string;faults:Fault[]}>=>{const {value:{parts},model}=await models.checkConclusion({...asked,written});
      return {model,faults:piecesOf(written,claims).flatMap(({key,called},index)=>{const own=parts.filter(({part})=>part===index+1),no=own.filter(({ok})=>!ok);return own.length?no.map(({wrong})=>({key,called,why:wrongOf(wrong)})):[{key,called,why:'审的人没说这一样行不行'}];})};};
    const rowOf=({answer,because,nearest,columns}:ConclusionDraft,wrote:string,checked:string):Concluded['row']=>({questionId:question.id,text:answer,because:because.map(refOf),nearest:nearest.map(refOf),columns:columns.map(({title,note,claims:items})=>({title,note,claims:items.map(({n,short})=>({claim:refOf(n),short}))})),
      by:{principalId:writer.principal.id,kind:'agent',model:wrote},reviewedBy:{...reviewer,model:checked}});
    // Whoever checks it looks at the first version even where a program has faulted some of it, since it goes back only once.
    const wrote=await models.conclude({...asked,sentBack:null}),first=fitConclusion(wrote.value,asked),looked=await check(first.written),back=[...first.faults,...looked.faults];
    if(!back.length)return {row:rowOf(first.written,wrote.model,looked.model),notes};
    const mended=await models.conclude({...asked,sentBack:{said:first.written,faults:back.map(({called,why})=>({called,why}))}}),{written,faults}=fitConclusion(onlyMended(first.written,back,mended.value),asked);
    /** Leaves out what is at fault, and says so. */
    const cut=(draft:ConclusionDraft,found:readonly Fault[]):ConclusionDraft|null=>{const left=withoutFaults(draft,found),texts=new Map(piecesOf(draft).map(({key,text})=>[key,text]));
      if(!left){notes.push(notConcluded(question.id,`退回改过一次，头一句还是不行，不换：${found.filter(({key})=>key===SENTENCE.key).map(({called,why})=>called===SENTENCE.called?why:`${called}${why}`).join('；')}`,shown,{first:{said:first.written,faults:back},second:{said:draft,faults:found}}));return null;}
      const told=[...found.map(({key,called,why})=>({text:`${called}不要了：${why}`,said:texts.get(key)??null})),...draft.columns.length>1&&!left.columns.length?[{text:'剩下不到两栏，就不分栏了',said:draft.columns}]:[]];
      notes.push(...told.map(({text,said}):DigestNote=>({kind:'conclusion_cut',text,detail:{question:question.id,said}})));return left;};
    const left=cut(written,faults);if(!left)return {row:null,notes};
    const last=await check(left),stays=cut(left,last.faults);
    return {row:stays&&rowOf(stays,mended.model,last.model),notes};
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
  /** How sure a claim is and whether it is contested goes by the last version in the same words, whatever came in for or against it since, just as the list of claims has it. A version in `hidden` is not told of, so it ends before that one. */
  const last=(ref:ClaimRef,hidden:ReadonlySet<string>)=>{const all=versions.get(ref.id)??[],find=(version:string)=>all.find(claim=>claim.version===version);let at=find(ref.version);
    for(let next=at;next&&!hidden.has(keyOf(next));next=next.replacedBy&&next.replacedWhy&&SAME_WORDS.includes(next.replacedWhy)?find(next.replacedBy.version):undefined)at=next;return at;};
  return {now,last,all:(row:Named)=>namedIn(row).every(ref=>{const claim=now(ref);return !!claim&&(claim.state==='standing'||claim.state==='contested'||claim.state==='needs_review'&&!tookDown.has(keyOf(claim))||claim.state==='came_true'&&!claim.replacedBy);})};
}
const LEVELS=['low','medium','high'] as const;
/** One that made room for a next version is no longer contested itself, but it was if anything was said against it. */
const isContested=(claim:Claim|undefined)=>claim?.state==='contested'||claim?.state==='replaced'&&claim.opposes.length>0;
/** What a question says, out of the rows on it that this reader may have, oldest first, and the claims as they stood at that moment. `hidden`: by `id/version`, those of the claims that this reader gets nothing of. That one of them came in may still be why somebody has to look again. */
export function conclusionFrom(rows:readonly Stood<ConclusionRow>[],claims:readonly Claim[],tookDown:ReadonlySet<string>,hidden:ReadonlySet<string>=new Set()):Conclusion|null{
  const latest=rows.at(-1);if(!latest)return null;
  const {at,value:row}=latest,{last,all}=standsBy(claims,tookDown),before=rows.filter(({value})=>value.text!==row.text).at(-1),first=firstSaid(claims,SAME_WORDS),had=new Set(before?.value.because.map(first));
  return {...row,at,columns:row.columns.map(column=>({...column,claims:column.claims.map(item=>({...item,contested:isContested(last(item.claim,hidden))}))})),
    confidence:row.text===null?null:LEVELS[Math.min(...row.because.map(ref=>LEVELS.indexOf(last(ref,hidden)?.confidence??'low')))]!,needsReview:!all(row),
    previous:before?{text:before.value.text,because:before.value.because,round:before.value.round,at:before.at}:null,newBecause:before?row.because.filter(ref=>!had.has(first(ref))):[]};
}

type Request=z.infer<typeof V2_PORTS['conclusions']['request']>;
export interface ConclusionPort {
  /** Of each of these questions that this reader hears of: the rows that name nothing, and were written from nothing, that is kept from them, oldest first. */
  history(context:ReadContext,request:Request):Promise<{rows:ReadonlyMap<string,readonly Stood<ConclusionRow>[]>;/** Every version of what these rows name, also those in `hidden`, which are kept from this reader. */ claims:readonly Claim[];hidden:ReadonlySet<string>;tookDown:ReadonlySet<string>}>;
}
/** Whoever asks has to be allowed to read both lists it is made of. Where there is nothing to give, nobody is told why. */
export function createConclusionReader({port}:{port:ConclusionPort}){
  return async(context:CapabilityContext,request:Request):Promise<{conclusions:Conclusion[]}>=>{
    for(const action of ['claims:read','questions:read'])authorizeCapability(context,action);
    const {rows,claims,tookDown,hidden}=await port.history(context,request);
    return {conclusions:[...new Set(request.questionIds)].flatMap(id=>conclusionFrom(rows.get(id)??[],claims,tookDown,hidden)??[])};
  };
}
