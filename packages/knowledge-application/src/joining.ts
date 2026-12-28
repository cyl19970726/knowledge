import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {CHAIN_MAX,goesRound,type Actor,type Chain,type ChainRow,type Claim,type ClaimRef,type Question,type Source,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {ReadContext} from './index.ts';
import {asChecked} from './claim-writing.ts';
import {groundsOf} from './claims.ts';
import {charsIn,conclusionToWrite,heardBy,sameShown,standsBy,whole,type ClaimToWeigh,type ConclusionToWrite,type ShownClaim} from './concluding.ts';
import type {Stood} from './driver-map.ts';
import {ADDRESS,shareableSources,tidy,wrongOf} from './model-cells.ts';
import {notFound} from './quantities.ts';
import type {ClaimModels,DigestNote,NamedSubmission} from './source-digest.ts';
import type {SourceFeaturePort} from './source-features.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

/**
 * Every source is read by itself, so no claim ever says what only several of them together show. This is the one place where that is written: once the sources are worked through,
 * all that stands under a topic is put side by side, and out of it come a chain of steps and a few sentences that lean on several sources each.
 */

/** Written, checked, and what goes back once more each. */
export const CALLS_PER_JOIN=4;
/** With fewer claims, or all of them out of one source, there is nothing to put together. */
export const CLAIMS_TO_JOIN=6;
/** So many claims are put side by side at the most: the newest, since what an older one led to is in the sentences already. */
export const CLAIMS_JOINED=80;
/** How long each piece may be, in the characters of `charsIn`. */
export const CHAIN_CHARS={name:8,note:16,sentence:30,reasoning:80} as const;

/** A sentence of an earlier time, by a letter, so that nobody takes it for the number of a claim. */
export interface EarlierSentence {label:string;claim:Claim;/** Something it leans on fell. */ fell:boolean}
export interface JoinAsked {question:{text:string;about:readonly string[]};claims:readonly ClaimToWeigh[];earlier:readonly EarlierSentence[];
  before:{things:readonly {name:string;note:string|null}[];lines:readonly {from:string;to:string;direction:'pushes'|'holds_back'}[]}|null}
const Numbers=z.array(z.int());
export const JoinWrittenSchema=z.object({
  things:z.array(z.object({name:z.string(),note:z.string().nullable(),from:Numbers})),
  lines:z.array(z.object({from:z.string(),to:z.string(),direction:z.enum(['pushes','holds_back']),because:Numbers,said:z.boolean()})),
  sentences:z.array(z.object({place:z.int(),text:z.string(),because:Numbers,inferred:z.string().nullable(),careful:z.string().nullable(),fallsIf:z.string(),old:z.string().nullable()}))});
export type JoinWritten=z.infer<typeof JoinWrittenSchema>;
/** One line for each piece, by the number that it was shown with. */
export const JoinCheckSchema=z.object({parts:z.array(z.object({part:z.int(),ok:z.boolean(),wrong:z.string().nullable()}))});
export type JoinCheck=z.infer<typeof JoinCheckSchema>;
export const siftJoin={join:whole(JoinWrittenSchema),checkJoin:whole(JoinCheckSchema)};

// ---------------------------------------------------------------- when it is due

export interface JoinToDo extends Pick<ConclusionToWrite,'question'|'claims'|'shown'> {earlier:readonly EarlierSentence[];before:ChainRow|null}
/** One try: what it was shown, and the row that came of it. `failed`: it broke off, so nothing is known of these claims. */
export interface JoinTry {shown:readonly ShownClaim[];row:ChainRow|null;failed:boolean}
/**
 * What there is to put together under this topic, or null: too little, or nothing that was not there the last time. The sentences that came out of it before are no news, or it would set itself going for ever; they are shown beside the claims.
 * After two tries in a row that broke off over the very same claims nobody tries again until these change.
 */
export function joinToDo({tries,claims:all,...given}:Omit<Parameters<typeof conclusionToWrite>[0],'rows'|'lastShown'|'topicId'>&{/** Oldest first. */ tries:readonly JoinTry[]}):JoinToDo|null{
  const claims=all.filter(({kind})=>kind!=='explanation'),due=conclusionToWrite({...given,claims,topicId:given.question.id,rows:[],lastShown:null,atMost:CLAIMS_JOINED});
  if(!due||due.claims.length<CLAIMS_TO_JOIN||sourcesOf(due.claims.map(({claim})=>claim)).size<2)return null;
  const same=sameShown(claims),settled=tries.filter(({failed})=>!failed).at(-1),lately=tries.slice(-2);
  if(settled&&same(settled.shown,due.shown)||lately.length===2&&lately.every(({failed,shown})=>failed&&same(shown,due.shown)))return null;
  // Everybody who hears of all these claims will read what comes of them, so nothing is shown beside them that one of these people is not to hear of.
  const readers=due.claims.map(({claim})=>given.readersOf(claim)).reduce((some,its)=>some.filter(id=>its.includes(id)));
  const before=tries.flatMap(({row,shown})=>row&&shown.every(ref=>heardBy(readers,given.readersOf(ref)))?row:[]).at(-1)??null,stands=standsBy(all,given.tookDown),letters='甲乙丙丁戊己';
  return {question:due.question,claims:due.claims,shown:due.shown,before,earlier:(before?.sentences??[]).flatMap((ref,index)=>{const claim=stands.last(ref,new Set());
    return claim&&isOpen(claim)&&letters[index]?[{label:letters[index],claim,fell:claim.state==='needs_review'}]:[];})};
}
const isOpen=({state}:Claim)=>state==='standing'||state==='contested'||state==='needs_review';
/** The sources right behind these claims, whatever version of them. */
const sourcesOf=(claims:readonly Claim[])=>new Set(claims.flatMap(claim=>groundsOf(claim).map(({sourceRef})=>sourceRef.objectId)));

// ---------------------------------------------------------------- piece by piece

type Thing=JoinWritten['things'][number];type Line=JoinWritten['lines'][number];type JoinedSentence=JoinWritten['sentences'][number];
export type JoinPiece={key:string;called:string;on:readonly number[]}&({kind:'thing';it:Thing}|{kind:'line';it:Line}|{kind:'sentence';it:JoinedSentence});
export interface JoinFault {key:string;called:string;why:string}
export interface JoinSentBack {said:JoinWritten;faults:readonly JoinFault[]}
const thingOf=({name}:Pick<Thing,'name'>)=>({key:`thing ${name}`,called:`“${name}”下面那句`}),lineOf=({from,to}:Pick<Line,'from'|'to'>)=>({key:`line ${from} ${to}`,called:`“${from}”到“${to}”这条线`}),sentenceOf=({place}:Pick<JoinedSentence,'place'>)=>({key:`sentence ${place}`,called:`第 ${place} 句`});
/** In the order in which they are read. A thing without a note says nothing by itself: whether its name is right shows in its lines. */
export const joinPieces=({things,lines,sentences}:JoinWritten):JoinPiece[]=>[
  ...things.flatMap((it):JoinPiece[]=>it.note===null?[]:[{kind:'thing',it,...thingOf(it),on:it.from}]),
  ...lines.map((it):JoinPiece=>({kind:'line',it,...lineOf(it),on:it.because})),...sentences.map((it):JoinPiece=>({kind:'sentence',it,...sentenceOf(it),on:it.because}))];
/** Without the pieces at fault, and without the things that no line touches after that. */
export function joinWithout({things,lines,sentences}:JoinWritten,faults:readonly Pick<JoinFault,'key'>[]):JoinWritten{
  const bad=new Set(faults.map(({key})=>key)),kept=lines.filter(line=>!bad.has(lineOf(line).key)),touched=new Set(kept.flatMap(({from,to})=>[from,to]));
  return {lines:kept,sentences:sentences.filter(item=>!bad.has(sentenceOf(item).key)),things:things.filter(({name})=>touched.has(name)).map(thing=>bad.has(thingOf(thing).key)?{...thing,note:null,from:[]}:thing)};
}
/** The first version with whatever was put right: what nobody had anything against stays as it was, whatever the second one makes of it. */
export function joinMended(first:JoinWritten,faults:readonly JoinFault[],second:JoinWritten):JoinWritten{
  const bad=new Set(faults.map(({key})=>key)),left=joinWithout(first,faults),again=<T>(items:readonly T[],keyOf:(item:T)=>{key:string},had:ReadonlySet<string>)=>items.filter(item=>bad.has(keyOf(item).key)||!had.has(keyOf(item).key));
  // A line that goes back may come again between two other things, so any that was not there is taken for one put right, but no more of them than went back.
  const lines=[...left.lines,...again(second.lines,lineOf,new Set(first.lines.map(line=>lineOf(line).key))).slice(0,first.lines.length-left.lines.length)];
  const named=new Map([...second.things,...first.things.filter(thing=>!bad.has(thingOf(thing).key))].map(thing=>[thing.name,thing])),touched=new Set(lines.flatMap(({from,to})=>[from,to]));
  return {lines,things:[...touched].flatMap(name=>named.get(name)??[]),sentences:[...left.sentences,...again(second.sentences,sentenceOf,new Set(first.sentences.map(item=>sentenceOf(item).key)))].sort((a,b)=>a.place-b.place)};
}

// ---------------------------------------------------------------- writing it

/** The same in the form in which it is checked and stored, and what a program can say against each piece before anybody looks at it. */
export function fitJoin(said:JoinWritten,{claims,earlier}:Pick<JoinAsked,'claims'|'earlier'>):{written:JoinWritten;faults:JoinFault[]}{
  const given=new Map(claims.map(item=>[item.n,item])),faults:JoinFault[]=[],fault=(piece:{key:string;called:string},whys:readonly string[])=>{for(const why of whys)faults.push({...piece,why});},clean=(text:string|null)=>tidy(text)??'';
  const known=(list:readonly number[])=>[...new Set(list)].filter(n=>given.has(n)),unknown=(list:readonly number[])=>{const none=[...new Set(list)].filter(n=>!given.has(n));return none.length?[`给你的判断里没有这几号：${none.join('、')}`]:[];};
  const against=(text:string,most:number,on:readonly number[]):string[]=>{
    const grounds=on.flatMap(n=>{const {claim:{text:words,scope,drives,times:{published}}}=given.get(n)!,[year,month,day]=published?.split('-').map(Number)??[];return [words,scope,drives?.from.name,drives?.to.name,published&&`${year} 年 ${month} 月 ${day} 日`].flatMap(part=>part?[{text:part,publishedAt:published}]:[]);});
    const lost=on.length?notFound({words:[text],amounts:[],spans:[],due:null},grounds):[];
    return [...charsIn(text)>most?[`超过 ${most} 个字`]:[],...ADDRESS.test(text)?['里头有网址']:[],...lost.length?[`这几个数，它靠的判断里没有：${lost.join('、')}`]:[]];};
  const names=new Set<string>(),things=said.things.flatMap(thing=>{const name=clean(thing.name);if(!name||names.has(name))return [];names.add(name);return [{name,note:tidy(thing.note),from:known(thing.from)}];});
  const between=new Set<string>(),lines:Line[]=[];
  for(const line of said.lines){const it={...line,from:clean(line.from),to:clean(line.to),because:known(line.because)},{key}=lineOf(it);
    if(between.has(key))continue;between.add(key);lines.push(it);
    const off=[it.from,it.to].filter(name=>!names.has(name)),long=[it.from,it.to].filter(name=>charsIn(name)>CHAIN_CHARS.name);
    fault(lineOf(it),[...unknown(line.because),...it.because.length?[]:['没写靠哪几句'],...off.length?[`things 里没有${off.map(name=>`“${name}”`).join('、')}`]:[],...long.length?[`${long.map(name=>`“${name}”`).join('、')}超过 ${CHAIN_CHARS.name} 个字`]:[],...it.from===it.to?['两头是同一样东西']:[]]);}
  // The last one that closes a ring is the one at fault, whichever comes round first.
  for(const [index,line] of lines.entries())if(line.from!==line.to&&!goesRound(lines.slice(0,index).filter(item=>item.from!==item.to&&!faults.some(({key})=>key===lineOf(item).key)))&&goesRound(lines.slice(0,index+1).filter(item=>item.from!==item.to&&!faults.some(({key})=>key===lineOf(item).key))))fault(lineOf(line),['从这儿又绕回去了，链只往一头走']);
  for(const thing of things)if(thing.note!==null)fault(thingOf(thing),[...unknown(said.things.find(({name})=>clean(name)===thing.name)!.from),...thing.from.length?[]:['没写出自哪几句'],...against(thing.note,CHAIN_CHARS.note,thing.from)]);
  const places=new Set<number>(),sentences=said.sentences.flatMap(item=>{if(places.has(item.place))return [];places.add(item.place);
    return [{...item,text:clean(item.text),because:known(item.because),inferred:tidy(item.inferred),careful:tidy(item.careful),fallsIf:clean(item.fallsIf)}];}).sort((a,b)=>a.place-b.place);
  for(const item of sentences){const {because,text,inferred,careful,fallsIf,old}=item,from=sourcesOf(because.map(n=>given.get(n)!.claim)),more=[inferred,careful,fallsIf].filter(part=>part!==null);
    fault(sentenceOf(item),[...unknown(said.sentences.find(({place})=>place===item.place)!.because),...text?against(text,CHAIN_CHARS.sentence,because):['没写'],...from.size<2?['靠的是同一份原件，单看它就看得出来，不算串起来']:[],
      ...fallsIf?[]:['没写再找到什么它就倒'],...more.some(part=>charsIn(part)>CHAIN_CHARS.reasoning)?[`“推的”“当心”“怎么算倒”每样最多 ${CHAIN_CHARS.reasoning} 个字`]:[],...more.some(part=>ADDRESS.test(part))?['里头有网址']:[],
      ...old!==null&&!earlier.some(({label})=>label===old)?[`以前的句子里没有${old}`]:[],...old!==null&&sentences.some(other=>other!==item&&other.place<item.place&&other.old===old)?[`${old}前头已经有一句顶了`]:[]]);}
  const many=(items:readonly {key:string;called:string}[],most:number,what:string)=>{for(const piece of items.slice(most))fault(piece,[`最多 ${most} ${what}，多了`]);};
  many(lines.map(lineOf),CHAIN_MAX.lines,'条线');many(sentences.map(sentenceOf),CHAIN_MAX.sentences,'句');
  return {written:{things,lines,sentences},faults};
}

/** What came of it. Without a row the chain that was there stays. `submissions`: the sentences that are new; they go through the same gate as every claim. */
export interface Joined {row:Omit<ChainRow,'round'>|null;submissions:readonly NamedSubmission[];notes:DigestNote[];/** It broke off, so nothing is known of these claims. */ failed?:boolean;/** The models could not be asked, so this was no try at all. */ unasked?:boolean}
export const notJoined=(questionId:string,why:string,said:unknown=null):DigestNote=>({kind:'not_joined',text:why,detail:{question:questionId,said}});
/**
 * Puts together what stands under a topic: one model writes it, a program holds each piece against the claims that the piece leans on, and so does another model. What either turns down goes back once, with the reasons; what is still
 * at fault then is left out, and a note says so. A sentence that was there before and still says the same stays the claim it is.
 */
export function createJoiner({features,mayShare}:{features:Pick<SourceFeaturePort,'readSource'>;mayShare:(source:Source)=>boolean}){
  return async function join({writer,reviewer,models,toDo:{question,claims:waiting,earlier:sentences,before}}:{writer:CapabilityContext;reviewer:Actor;models:Pick<ClaimModels,'join'|'checkJoin'>;toDo:JoinToDo}):Promise<Joined>{
    const shareable=shareableSources({features,mayShare},writer),claims:ClaimToWeigh[]=[],notes:DigestNote[]=[];
    for(const {claim,place} of waiting){const from=await shareable(claim);if(from)claims.push({n:claims.length+1,claim,place,from:from.map(({features:{publisher}})=>publisher)});}
    // What was put together before may retell any of what it was put together from.
    const all=claims.length===waiting.length,earlier=all?sentences:[];
    if(claims.length<CLAIMS_TO_JOIN)return {row:null,submissions:[],notes:[notJoined(question.id,'能给模型看的判断太少，串不起来')]};
    const nameOf=(id:string)=>before!.things.find(thing=>thing.id===id)!.name;
    const asked:JoinAsked={question:{text:question.text,about:question.about.map(({name})=>name)},claims,earlier,before:all&&before?{things:before.things.map(({name,note})=>({name,note})),lines:before.lines.map(({from,to,direction})=>({from:nameOf(from),to:nameOf(to),direction}))}:null};
    /** A piece that nobody said a word about is not taken for a good one. */
    const check=async(written:JoinWritten,only:ReadonlySet<string>|null):Promise<{model:string;faults:JoinFault[]}|null>=>{const pieces=joinPieces(written).filter(({key})=>only?.has(key)??true);if(!pieces.length)return null;
      const {value:{parts},model}=await models.checkJoin({...asked,pieces});
      return {model,faults:pieces.flatMap(({key,called},index)=>{const own=parts.filter(({part})=>part===index+1),no=own.filter(({ok})=>!ok);return own.length?no.map(({wrong})=>({key,called,why:wrongOf(wrong)})):[{key,called,why:'审的人没说这一样行不行'}];})};};
    const wrote=await models.join({...asked,sentBack:null}),first=fitJoin(wrote.value,asked),looked=await check(first.written,null);
    if(!looked)return {row:null,submissions:[],notes:[notJoined(question.id,'写的人说串不起来')]};
    let {written}=first,by=wrote.model,checkedBy=looked.model;const back=[...first.faults,...looked.faults];
    if(back.length){
      const mended=await models.join({...asked,sentBack:{said:written,faults:back}}),had=new Map(joinPieces(joinWithout(written,back)).map(({key,it})=>[key,JSON.stringify(it)]));
      const second=fitJoin(joinMended(written,back,mended.value),asked),cut=(draft:JoinWritten,faults:readonly JoinFault[]):JoinWritten=>{const texts=new Map(joinPieces(draft).map(({key,it})=>[key,it]));
        notes.push(...faults.map(({key,called,why}):DigestNote=>({kind:'join_cut',text:`${called}不要了：${why}`,detail:{question:question.id,said:texts.get(key)??null}})));return joinWithout(draft,faults);};
      written=cut(second.written,second.faults);by=mended.model;
      // Only what is new is looked at again: nobody had anything against the rest.
      const last=await check(written,new Set(joinPieces(written).filter(({key,it})=>had.get(key)!==JSON.stringify(it)).map(({key})=>key)));
      if(last){written=cut(written,last.faults);checkedBy=last.model;}
    }
    const refOf=(n:number):ClaimRef=>{const {claim:{id,version}}=claims[n-1]!;return {id,version};},proposedBy:Actor={principalId:writer.principal.id,kind:'agent',model:by},reviewedBy:Actor={...reviewer,model:checkedBy};
    const submissions:NamedSubmission[]=[],refs=written.sentences.map((item):ClaimRef=>{
      const old=earlier.find(({label})=>label===item.old)??null;
      if(old&&!old.fell&&old.claim.text===item.text)return {id:old.claim.id,version:old.claim.version};
      const made={id:old?.claim.id??randomUUID(),version:randomUUID()},published=item.because.flatMap(n=>claims[n-1]!.claim.times.published??[]).sort().at(-1)??null;
      submissions.push({id:sentenceOf(item).called,made,reviewedBy,...asChecked({text:item.text,kind:'explanation',reasoning:{inferred:item.inferred,careful:item.careful,fallsIf:item.fallsIf},times:{happened:null,published,due:null},
        supports:[],opposes:[],because:item.because.map(refOf),angles:[],scope:null,replaces:old&&{claim:{id:old.claim.id,version:old.claim.version},why:'has_changed'},proposedBy},null)});
      return made;});
    const idOf=new Map(written.things.map(({name},index)=>[name,`t${index+1}`]));
    if(!written.lines.length&&!refs.length)return {row:null,submissions:[],notes:[...notes,notJoined(question.id,'退回改过一次，还是一样都没留下')]};
    return {submissions,notes,row:{questionId:question.id,things:written.things.map(({name,note,from})=>({id:idOf.get(name)!,name,note,from:note===null?[]:from.slice(0,CHAIN_MAX.because).map(refOf)})),
      lines:written.lines.map(({from,to,direction,because,said})=>({from:idOf.get(from)!,to:idOf.get(to)!,direction,because:because.slice(0,CHAIN_MAX.because).map(refOf),said})),sentences:refs,by:proposedBy,reviewedBy}};
  };
}

// ---------------------------------------------------------------- reading it

/** What a topic's chain looks like out of the last row that this reader may have, with the claims as they stood at that moment. */
export function chainFrom(rows:readonly Stood<ChainRow>[],claims:readonly Claim[],tookDown:ReadonlySet<string>):Chain|null{
  const latest=rows.at(-1);if(!latest)return null;
  const {at,value:row}=latest,stands=standsBy(claims,tookDown),holds=(ref:ClaimRef)=>stands.all({because:[ref],columns:[],nearest:[]}),all=[...row.lines.flatMap(({because})=>because),...row.things.flatMap(({from})=>from),...row.sentences];
  const lines=row.lines.flatMap(line=>{const because=line.because.filter(holds);
    return because.length?[{...line,because,weight:Math.min(3,Math.max(1,sourcesOf(because.flatMap(ref=>stands.now(ref)??[])).size)) as 1|2|3}]:[];}),touched=new Set(lines.flatMap(({from,to})=>[from,to]));
  return {...row,at,lines,things:row.things.filter(({id})=>touched.has(id)).map(thing=>thing.from.every(holds)?thing:{...thing,note:null,from:[]}),sentences:row.sentences.filter(holds),needsReview:!all.every(holds)};
}
type Request=z.infer<typeof V2_PORTS['chains']['request']>;
export interface ChainPort {
  /** Of each of these topics that this reader hears of: the rows that were put together from nothing that is kept from them, oldest first. */
  history(context:ReadContext,request:Request):Promise<{rows:ReadonlyMap<string,readonly Stood<ChainRow>[]>;/** Every version of what these rows name. */ claims:readonly Claim[];tookDown:ReadonlySet<string>}>;
}
/** Whoever asks has to be allowed to read both lists it is made of. */
export function createChainReader({port}:{port:ChainPort}){
  return async(context:CapabilityContext,request:Request):Promise<{chains:Chain[]}>=>{
    for(const action of ['claims:read','questions:read'])authorizeCapability(context,action);
    const {rows,claims,tookDown}=await port.history(context,request);
    return {chains:[...new Set(request.questionIds)].flatMap(id=>chainFrom(rows.get(id)??[],claims,tookDown)??[])};
  };
}
