import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {CHAIN_MAX,ChainRowSchema,goesRound,type Actor,type Chain,type ChainRow,type Claim,type ClaimRef,type Question,type Source,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {ReadContext} from './index.ts';
import {asChecked} from './claim-writing.ts';
import {groundsOf} from './claims.ts';
import {CALLS_TO_CONCLUDE,charsIn,conclusionToWrite,heardBy,sameShown,standsBy,whole,type ClaimToWeigh,type ConclusionToWrite,type ShownClaim} from './concluding.ts';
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
/** What has to be left for it: the sentences after it are to be written as well. */
export const CALLS_TO_JOIN=CALLS_PER_JOIN+CALLS_TO_CONCLUDE;
/** With fewer claims, or all of them out of one source, there is nothing to put together. */
export const CLAIMS_TO_JOIN=6;
/** So many claims are put side by side at the most: the newest, since what an older one led to is in the sentences already. */
export const CLAIMS_JOINED=80;
/** How long each piece may be, in the characters of `charsIn`. */
export const CHAIN_CHARS={name:8,note:16,sentence:30,reasoning:80} as const;

const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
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

/** `from`: all that whoever wrote it was shown, since its words may retell any of that. */
type From={from:readonly Claim[]};
export interface JoinToDo extends Pick<ConclusionToWrite,'question'|'claims'|'shown'> {earlier:readonly (EarlierSentence&From)[];before:(Pick<ChainRow,'things'|'lines'>&From)|null;
  /** By `id/version`: who hears of this claim, but not of all that are shown here. */ beyond:ReadonlyMap<string,readonly string[]>}
/** One try: what it was shown, and the row that came of it. `failed`: it broke off, so nothing is known of these claims. */
export interface JoinTry {shown:readonly ShownClaim[];row:ChainRow|null;failed:boolean}
/**
 * What there is to put together under this topic, or null: too little, or nothing that was not there the last time. The sentences that came out of it before are no news, or it would set itself going for ever; they are shown beside the claims,
 * also those that the last chain does not name: they stand until another takes their place, and whoever does not know of one writes it a second time.
 * After two tries in a row that broke off over the very same claims nobody tries again until these change.
 */
export function joinToDo({tries,claims:all,...given}:Omit<Parameters<typeof conclusionToWrite>[0],'rows'|'lastShown'|'topicId'>&{/** Oldest first. */ tries:readonly JoinTry[]}):JoinToDo|null{
  const claims=all.filter(({kind})=>kind!=='explanation'),due=conclusionToWrite({...given,claims,topicId:given.question.id,rows:[],lastShown:null,atMost:CLAIMS_JOINED});
  if(!due||due.claims.length<CLAIMS_TO_JOIN||sourcesOf(due.claims.map(({claim})=>claim)).size<2)return null;
  const same=sameShown(claims),settled=tries.filter(({failed})=>!failed).at(-1),lately=tries.slice(-2);
  if(settled&&same(settled.shown,due.shown)||lately.length===2&&lately.every(({failed,shown})=>failed&&same(shown,due.shown)))return null;
  // Everybody who hears of all these claims will read what comes of them, so nothing is shown beside them that one of these people is not to hear of.
  const readers=due.claims.map(({claim})=>given.readersOf(claim)).reduce((some,its)=>some.filter(id=>its.includes(id)));
  const rows=tries.flatMap(({row,shown})=>row&&shown.every(ref=>heardBy(readers,given.readersOf(ref)))?[{row,shown:new Set(shown.map(keyOf))}]:[]),last=rows.at(-1),stands=standsBy(all,given.tookDown),fromOf=(shown:ReadonlySet<string>)=>all.filter(claim=>shown.has(keyOf(claim)));
  // By the version that was written then: the row that it came with tells from what.
  const said=new Map<string,{claim:Claim;shown:ReadonlySet<string>}>();
  for(const {row,shown} of rows)for(const ref of row.sentences){const claim=stands.last(ref,new Set()),known=said.get(ref.id);said.delete(ref.id);if(claim)said.set(ref.id,{claim,shown:known&&keyOf(known.claim)===keyOf(claim)?known.shown:shown});}
  return {question:due.question,claims:due.claims,shown:due.shown,before:last?{things:last.row.things,lines:last.row.lines,from:fromOf(last.shown)}:null,
    beyond:new Map(due.claims.map(({claim})=>[keyOf(claim),given.readersOf(claim).filter(id=>!readers.includes(id))])),
    earlier:[...said.values()].filter(({claim})=>isOpen(claim)).slice(-LETTERS.length).map(({claim,shown},index)=>({label:LETTERS[index]!,claim,fell:claim.state==='needs_review',from:fromOf(shown)}))};
}
const LETTERS='甲乙丙丁戊己庚辛壬癸';
const isOpen=({state}:Claim)=>state==='standing'||state==='contested'||state==='needs_review';
/** The sources right behind these claims, whatever version of them. */
const sourcesOf=(claims:readonly Claim[])=>new Set(claims.flatMap(claim=>groundsOf(claim).map(({sourceRef})=>sourceRef.objectId)));

// ---------------------------------------------------------------- piece by piece

/** What somebody counts who speaks of the claims themselves: 两个数, 三处, 两座码头. A few of them, and no figure: 两年, 三成, 五次, 三人 and 2 号 are held against what they say. */
const OF_CLAIMS=/^[一两二三四五六]\s*[^\p{N}\s年月日天周季岁小时分秒成倍折半元角亿万千百十点号%人次吨米里斤克度级块]?$/u;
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
  // A line that goes back may come again between two other things, or as two steps, so any that was not there is taken for one put right.
  const lines=[...left.lines,...again(second.lines,lineOf,new Set(first.lines.map(line=>lineOf(line).key)))],touched=new Set(lines.flatMap(({from,to})=>[from,to]));
  // A note that nobody could put right goes, and the thing stays: the lines at it are no worse for that.
  const named=new Map([...first.things.map(thing=>bad.has(thingOf(thing).key)?{...thing,note:null,from:[]}:thing),...again(second.things,thingOf,new Set(first.things.map(thing=>thingOf(thing).key)))].map(thing=>[thing.name,thing])),oldOf=new Map(first.sentences.map(({place,old})=>[place,old]));
  // Nor does one put right take the place that a good one, which nobody sent back, already has.
  const held=new Set(left.sentences.flatMap(({old})=>old??[])),placed=(old:string|null)=>old!==null&&held.has(old)?null:old;
  return {lines,things:[...touched].flatMap(name=>named.get(name)??[]),sentences:[...left.sentences,...again(second.sentences,sentenceOf,new Set(first.sentences.map(item=>sentenceOf(item).key))).map(item=>({...item,old:placed(item.old??oldOf.get(item.place)??null)}))].sort((a,b)=>a.place-b.place)};
}

// ---------------------------------------------------------------- writing it

/**
 * The same in the form in which it is checked and stored, and what a program can say against each piece before anybody looks at it. `tellsMore`: whether some hear of all these claims who do not hear of all that were shown. They would get a sentence that
 * leans on these, and its words may retell the rest.
 */
export function fitJoin(said:JoinWritten,{claims,earlier}:Pick<JoinAsked,'claims'|'earlier'>,tellsMore:(on:readonly number[])=>boolean=()=>false):{written:JoinWritten;faults:JoinFault[]}{
  const given=new Map(claims.map(item=>[item.n,item])),faults:JoinFault[]=[],fault=(piece:{key:string;called:string},whys:readonly string[])=>{for(const why of whys)faults.push({...piece,why});},clean=(text:string|null)=>tidy(text)??'';
  const known=(list:readonly number[])=>[...new Set(list)].filter(n=>given.has(n)),unknown=(list:readonly number[])=>{const none=[...new Set(list)].filter(n=>!given.has(n));return none.length?[`给你的判断里没有这几号：${none.join('、')}`]:[];};
  const lostIn=(words:readonly string[],on:readonly number[]):string[]=>!on.length?[]:notFound({words:[...words],amounts:[],spans:[],due:null},on.flatMap(n=>{const {claim:{text,scope,drives,times:{published}}}=given.get(n)!,[year,month,day]=published?.split('-').map(Number)??[];
    return [text,scope,drives?.from.name,drives?.to.name,published&&`${year} 年 ${month} 月 ${day} 日`].flatMap(part=>part?[{text:part,publishedAt:published}]:[]);}));
  const against=(text:string,most:number,on:readonly number[]):string[]=>{const lost=lostIn([text],on);return [...charsIn(text)>most?[`超过 ${most} 个字`]:[],...ADDRESS.test(text)?['里头有网址']:[],...lost.length?[`这几个数，它靠的判断里没有：${lost.join('、')}`]:[]];};
  const disputed=(on:readonly number[])=>on.length&&on.every(n=>given.get(n)!.claim.state==='contested')?['靠的全是有争的，有争的不能单独撑']:[],uncounted=(on:readonly number[])=>on.filter(n=>given.get(n)!.claim.number?.howCounted===null);
  const names=new Set<string>(),things=said.things.flatMap(thing=>{const name=clean(thing.name);if(!name||names.has(name))return [];names.add(name);return [{name,note:tidy(thing.note),from:known(thing.from)}];});
  const between=new Set<string>(),lines:Line[]=[];
  for(const line of said.lines){const it={...line,from:clean(line.from),to:clean(line.to),because:known(line.because)},{key}=lineOf(it);
    if(between.has(key))continue;between.add(key);lines.push(it);
    const off=[it.from,it.to].filter(name=>!names.has(name)),long=[it.from,it.to].filter(name=>charsIn(name)>CHAIN_CHARS.name);
    fault(lineOf(it),[...unknown(line.because),...it.because.length?[]:['没写靠哪几句'],...off.length?[`things 里没有${off.map(name=>`“${name}”`).join('、')}`]:[],...long.length?[`${long.map(name=>`“${name}”`).join('、')}超过 ${CHAIN_CHARS.name} 个字`]:[],...it.from===it.to?['两头是同一样东西']:[],...disputed(it.because)]);}
  // The last one that closes a ring is the one at fault, whichever comes round first.
  for(const [index,line] of lines.entries())if(line.from!==line.to&&!goesRound(lines.slice(0,index).filter(item=>item.from!==item.to&&!faults.some(({key})=>key===lineOf(item).key)))&&goesRound(lines.slice(0,index+1).filter(item=>item.from!==item.to&&!faults.some(({key})=>key===lineOf(item).key))))fault(lineOf(line),['从这儿又绕回去了，链只往一头走']);
  for(const thing of things)if(thing.note!==null)fault(thingOf(thing),[...unknown(said.things.find(({name})=>clean(name)===thing.name)!.from),...thing.from.length?[]:['没写出自哪几句'],...against(thing.note,CHAIN_CHARS.note,thing.from)]);
  const places=new Set<number>(),sentences=said.sentences.flatMap(item=>{if(places.has(item.place))return [];places.add(item.place);
    return [{...item,text:clean(item.text),because:known(item.because),inferred:tidy(item.inferred),careful:tidy(item.careful),fallsIf:clean(item.fallsIf)}];}).sort((a,b)=>a.place-b.place),taken=new Set<string>();
  for(const item of sentences){const {because,text,inferred,careful,fallsIf,old}=item,from=sourcesOf(because.map(n=>given.get(n)!.claim)),more=[inferred,careful,fallsIf].filter(part=>part!==null),lost=lostIn([inferred,careful].filter(part=>part!==null),because).filter(number=>!OF_CLAIMS.test(number)),bare=uncounted(because);
    // Whoever says the same as before without saying so means the same sentence, unless another one says that it takes that place.
    item.old=earlier.find(({label,claim})=>!taken.has(label)&&(old===null?claim.text===text&&!sentences.some(other=>other.old===label):label===old))?.label??null;if(item.old!==null)taken.add(item.old);
    // What held it up fell, so it cannot stand on something else without a word of it changed: the ledger would not know what for.
    const was=earlier.find(({label})=>label===item.old),why=was?.claim.reasoning,unchanged=was?.fell===true&&was.claim.text===text&&why?.inferred===inferred&&why.careful===careful&&why.fallsIf===fallsIf;
    fault(sentenceOf(item),[...unknown(said.sentences.find(({place})=>place===item.place)!.because),...text?against(text,CHAIN_CHARS.sentence,because):['没写'],...from.size<2?['靠的是同一份原件，单看它就看得出来，不算串起来']:[],
      ...fallsIf?[]:['没写再找到什么它就倒'],...more.some(part=>charsIn(part)>CHAIN_CHARS.reasoning)?[`“推的”“当心”“怎么算倒”每样最多 ${CHAIN_CHARS.reasoning} 个字`]:[],...more.some(part=>ADDRESS.test(part))?['里头有网址']:[],...lost.length?[`“推的”“当心”里这几个数，它靠的判断里没有：${lost.join('、')}`]:[],
      ...disputed(because),...bare.length?[`${bare.join('、')} 号没说是怎么数的，不能拿来撑一句`]:[],...tellsMore(because)?['有人读得到它靠的这几号，却读不到给你看的别的判断，会漏出去。换几号靠，不然就不交']:[],
      ...unchanged?['它原来靠的倒了，话却一个字没变：照现在靠的，把“推的”“当心”“怎么算倒”重写']:[],
      ...old===null||item.old===old?[]:[earlier.some(({label})=>label===old)?`${old}前头已经有一句顶了`:`以前的句子里没有${old}`]]);}
  const many=(items:readonly {key:string;called:string}[],most:number,what:string)=>{for(const piece of items.slice(most))fault(piece,[`最多 ${most} ${what}，多了`]);};
  many(lines.map(lineOf),CHAIN_MAX.lines,'条线');many(sentences.map(sentenceOf),CHAIN_MAX.sentences,'句');
  const on=new Set<string>();for(const line of lines){if(faults.some(({key})=>key===lineOf(line).key))continue;const all=new Set([...on,line.from,line.to]);if(all.size>CHAIN_MAX.things)fault(lineOf(line),[`链上最多 ${CHAIN_MAX.things} 样东西，加上这条就多了`]);else for(const name of all)on.add(name);}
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
  return async function join({writer,reviewer,models,toDo:{question,claims:waiting,earlier:sentences,before,beyond}}:{writer:CapabilityContext;reviewer:Actor;models:Pick<ClaimModels,'join'|'checkJoin'>;toDo:JoinToDo}):Promise<Joined>{
    const shareable=shareableSources({features,mayShare},writer),claims:ClaimToWeigh[]=[],notes:DigestNote[]=[];
    for(const {claim,place} of waiting){const from=await shareable(claim);if(from)claims.push({n:claims.length+1,claim,place,from:from.map(({features:{publisher}})=>publisher)});}
    const told=async({from}:From)=>{for(const claim of from)if(!await shareable(claim))return false;return true;},earlier:EarlierSentence[]=[],chain=before&&await told(before)?before:null;
    for(const {from,...sentence} of sentences)if(await told({from}))earlier.push(sentence);
    if(claims.length<CLAIMS_TO_JOIN)return {row:null,submissions:[],notes:[notJoined(question.id,'能给模型看的判断太少，串不起来')]};
    const nameOf=(id:string)=>chain!.things.find(thing=>thing.id===id)!.name;
    const fit=(written:JoinWritten)=>fitJoin(written,asked,on=>{const [some=[],...rest]=on.map(n=>beyond.get(keyOf(claims[n-1]!.claim))??[]);return some.some(id=>rest.every(list=>list.includes(id)));});
    const asked:JoinAsked={question:{text:question.text,about:question.about.map(({name})=>name)},claims,earlier,before:chain?{things:chain.things.map(({name,note})=>({name,note})),lines:chain.lines.map(({from,to,direction})=>({from:nameOf(from),to:nameOf(to),direction}))}:null};
    /** A piece that nobody said a word about is not taken for a good one. */
    const check=async(written:JoinWritten,only:ReadonlySet<string>|null):Promise<{model:string;faults:JoinFault[]}|null>=>{const pieces=joinPieces(written).filter(({key})=>only?.has(key)??true);if(!pieces.length)return null;
      const {value:{parts},model}=await models.checkJoin({...asked,pieces});
      return {model,faults:pieces.flatMap(({key,called},index)=>{const own=parts.filter(({part})=>part===index+1),no=own.filter(({ok})=>!ok);return own.length?no.map(({wrong})=>({key,called,why:wrongOf(wrong)})):[{key,called,why:'审的人没说这一样行不行'}];})};};
    const wrote=await models.join({...asked,sentBack:null}),first=fit(wrote.value),looked=await check(first.written,null);
    if(!looked)return {row:null,submissions:[],notes:[notJoined(question.id,'写的人说串不起来')]};
    let {written}=first,by=wrote.model,checkedBy=looked.model;const back=[...first.faults,...looked.faults];
    if(back.length){
      const mended=await models.join({...asked,sentBack:{said:written,faults:back}}),had=new Map(joinPieces(joinWithout(written,back)).map(({key,it})=>[key,JSON.stringify(it)]));
      const second=fit(joinMended(written,back,mended.value)),cut=(draft:JoinWritten,faults:readonly JoinFault[]):JoinWritten=>{const texts=new Map(joinPieces(draft).map(({key,it})=>[key,it]));
        notes.push(...faults.map(({key,called,why}):DigestNote=>({kind:'join_cut',text:`${called}不要了：${why}`,detail:{question:question.id,said:texts.get(key)??null}})));return joinWithout(draft,faults);};
      written=cut(second.written,second.faults);by=mended.model;
      // Only what is new is looked at again: nobody had anything against the rest.
      const last=await check(written,new Set(joinPieces(written).filter(({key,it})=>had.get(key)!==JSON.stringify(it)).map(({key})=>key)));
      if(last){written=cut(written,last.faults);checkedBy=last.model;}
    }
    // Also where nobody had anything against it: a thing that no line touches is no part of the chain.
    written=joinWithout(written,[]);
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
    const row:Joined['row']={questionId:question.id,things:written.things.map(({name,note,from})=>({id:idOf.get(name)!,name,note,from:note===null?[]:from.slice(0,CHAIN_MAX.because).map(refOf)})),
      lines:written.lines.map(({from,to,direction,because,said})=>({from:idOf.get(from)!,to:idOf.get(to)!,direction,because:because.slice(0,CHAIN_MAX.because).map(refOf),said})),sentences:refs,by:proposedBy,reviewedBy};
    // The ledger would throw out all of it, the sentences too, and nobody would hear why.
    const {error}=ChainRowSchema.safeParse({...row,round:1});return error?{row:null,submissions:[],notes:[...notes,notJoined(question.id,`写成的不合账上的格式：${error.issues[0]!.message}`,written)]}:{row,submissions,notes};
  };
}

// ---------------------------------------------------------------- reading it

/** What a topic's chain looks like out of the last row that this reader may have, with the claims as they stood at that moment. `hidden`: by `id/version`, those that this reader gets nothing of. So a step is no heavier for a source that they are not told of. */
export function chainFrom(rows:readonly Stood<ChainRow>[],claims:readonly Claim[],tookDown:ReadonlySet<string>,hidden:ReadonlySet<string>=new Set()):Chain|null{
  const latest=rows.at(-1);if(!latest)return null;
  const {at,value:row}=latest,stands=standsBy(claims,tookDown),holds=(ref:ClaimRef)=>stands.all({because:[ref],columns:[],nearest:[]}),all=[...row.lines.flatMap(({because})=>because),...row.things.flatMap(({from})=>from),...row.sentences];
  const lines=row.lines.flatMap(line=>{const because=line.because.filter(holds);
    return because.length?[{...line,because,weight:Math.min(3,Math.max(1,sourcesOf(because.flatMap(ref=>stands.last(ref,hidden)??[])).size)) as 1|2|3}]:[];}),touched=new Set(lines.flatMap(({from,to})=>[from,to]));
  return {...row,at,lines,things:row.things.filter(({id})=>touched.has(id)).map(thing=>thing.from.every(holds)?thing:{...thing,note:null,from:[]}),sentences:row.sentences.filter(holds),needsReview:!all.every(holds)};
}
type Request=z.infer<typeof V2_PORTS['chains']['request']>;
export interface ChainPort {
  /** Of each of these topics that this reader hears of: the rows that were put together from nothing that is kept from them, oldest first. */
  history(context:ReadContext,request:Request):Promise<{rows:ReadonlyMap<string,readonly Stood<ChainRow>[]>;/** Every version of what these rows name, also those in `hidden`, which are kept from this reader. */ claims:readonly Claim[];hidden:ReadonlySet<string>;tookDown:ReadonlySet<string>}>;
}
/** Whoever asks has to be allowed to read both lists it is made of. */
export function createChainReader({port}:{port:ChainPort}){
  return async(context:CapabilityContext,request:Request):Promise<{chains:Chain[]}>=>{
    for(const action of ['claims:read','questions:read'])authorizeCapability(context,action);
    const {rows,claims,tookDown,hidden}=await port.history(context,request);
    return {chains:[...new Set(request.questionIds)].flatMap(id=>chainFrom(rows.get(id)??[],claims,tookDown,hidden)??[])};
  };
}
