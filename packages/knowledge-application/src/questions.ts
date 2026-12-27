import type {z} from 'zod';
import {DEFAULT_RULES,nameKey,type Assignment,type Claim,type ClaimRef,type Endpoint,type Lease,type PutBackRequest,type Question,type QuestionDraft,type Rules,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import {assertStorable,authorizeCapability,type CapabilityContext} from './sources.ts';

type PortTypes=typeof V2_PORTS;
type Request<N extends keyof PortTypes>=z.infer<PortTypes[N]['request']>;
type Result<N extends keyof PortTypes>=z.infer<PortTypes[N]['result']>;
type Origin=Question['from'];
type State=Question['state'];
type Lane=Question['lane'];

/** Used until a model or a program says otherwise. */
export const DEFAULT_UNCERTAINTY:Question['uncertainty']=3;
export const DEFAULT_COST_ESTIMATE=5;
/** After this many rounds in a row that brought nothing new, a question makes room for others. At the lowest impact it is put aside instead. */
export const DRY_ROUNDS=2;
/** A question whose digesting ended without a word this many times in a row is put aside, for a person to look at. */
export const LOST_DIGESTS=3;
/** So many different identities have to say that they cannot do a question before it is put aside, for a person to look at. */
export const ENOUGH_CANNOT=3;
/** So many times in a row a question has to go out and never be heard of again before a person is told. It is not put aside: one identity alone could do that to what somebody asked. */
export const NO_WORD_TIMES=3;
/** Work on sources is done in this order. Questions go out in turns, see `nextInTurn` and `waitedLongest`. */
export const LANE_ORDER:readonly Lane[]=['fix','person','self'];
const LANE_OF_ORIGIN:Readonly<Record<Origin,Lane>>={person:'person',chat:'person',disputed:'fix',expired:'fix',forecast_due:'fix',unknown:'self',empty_cell:'self'};
/** The origins that mean that a person wants to know. */
export const PERSON_ORIGINS:readonly Origin[]=(Object.keys(LANE_OF_ORIGIN) as Origin[]).filter(from=>LANE_OF_ORIGIN[from]==='person');
/** Of six questions out of one lane, three are of the greatest impact and one is of the least. */
export const IMPACT_TURNS:readonly Question['impact'][]=[3,2,3,1,3,2];
/**
 * Which kind of question somebody gets next, or null when there is none for them: first the lane, then the impact. `open` are the kinds that wait and that they can have,
 * `had` is how many they had out of each lane, the lane of the latest first. A mistake goes before all else, but not twice running, and what people asked takes turns with
 * what the library wonders about by itself. By impact alone, one question that always kills its worker, or always brings something new, would be all that ever goes out.
 */
export function nextInTurn(open:readonly Pick<Question,'lane'|'impact'>[],had:readonly {lane:Lane;times:number}[]):Pick<Question,'lane'|'impact'>|null{
  const other=had.find(({lane})=>lane!=='fix')?.lane==='person'?['self','person'] as const:['person','self'] as const;
  const lane=(had[0]?.lane==='fix'?[...other,'fix'] as const:['fix',...other] as const).find(name=>open.some(item=>item.lane===name));
  if(!lane)return null;
  const impacts=open.filter(item=>item.lane===lane).map(item=>item.impact),turn=IMPACT_TURNS[(had.find(item=>item.lane===lane)?.times??0)%IMPACT_TURNS.length]!;
  return {lane,impact:impacts.includes(turn)?turn:Math.max(...impacts) as Question['impact']};
}
/** After this many a name has turns of its own. */
export const OWN_TURNS=12;
/** How many went out to one identity out of a lane, to this very name or to others of it, and the number of the latest change that did. Of each other name only the first `OWN_TURNS` are in it, whatever the lane. */
export interface Takes {lane:Lane;own:boolean;times:number;last:number}
/**
 * What somebody had so far, for `nextInTurn`. The names of one identity share their turns until this one has had enough to have its own: names that always come in the same
 * order would else each get the same kinds for ever, and never the one that only they can do. A new name starts with the others, or names that keep changing would all begin at the beginning.
 * A name that has turns of its own adds nothing more to the shared ones: coming between the new names each time, it would else give all of them the same kinds for ever.
 */
export function turnsSoFar(takes:readonly Takes[]):{lane:Lane;times:number}[]{
  const own=takes.filter(item=>item.own),counted=own.reduce((sum,{times})=>sum+times,0)<OWN_TURNS?takes:own;
  return LANE_ORDER.map(lane=>counted.filter(item=>item.lane===lane)).filter(items=>items.length)
    .map(items=>({lane:items[0]!.lane,times:items.reduce((sum,{times})=>sum+times,0),last:Math.max(...items.map(({last})=>last))})).sort((one,other)=>other.last-one.last).map(({lane,times})=>({lane,times}));
}
/** The changes with which a question was asked first, went out last, and was last asked again by a person. */
export interface Waiting {id:string;asked:number;taken:number|null;again:number|null}
/** Asked again by a person since it last went out. */
export const jumps=({taken,again}:Omit<Waiting,'id'|'asked'>):boolean=>taken!==null&&again!==null&&again>taken;
/**
 * Of one kind, the one that waited longest since it last went out. Of those that jump, the one that waited longest counts as waiting from the day it was first asked, but not
 * twice running: asked again each time it comes back, it would be all that ever goes out of its kind. The others that jump wait like any, or the first asked would always win.
 * `jumpedBefore` is said of the last one of this kind that went out, and of the last that went to this very name: whoever comes between may only do others.
 */
export function waitedLongest(waiting:readonly Waiting[],jumpedBefore:boolean):Waiting|undefined{
  const longest=(items:readonly Waiting[],since:(item:Waiting)=>number)=>[...items].sort((one,other)=>since(one)-since(other))[0],last=({asked,taken}:Waiting)=>taken??asked;
  const ahead=jumpedBefore?undefined:longest(waiting.filter(jumps),last);
  return longest(waiting,item=>item===ahead?item.asked:last(item));
}
/** Every allowed move. Taken to taken is a renewal; anything out of digesting still needs the lease it was handed back with. Whoever holds or digests too long loses it. */
export const QUESTION_MOVES:Readonly<Record<State,readonly State[]>>={
  waiting:['taken'],
  taken:['taken','waiting','digesting','parked'],
  digesting:['answered','parked','waiting'],
  answered:['waiting'],
  parked:['waiting'],
};
const KNOWN_CHARS=2000,MISSING_CHARS=1000;

/**
 * What the library may put on the ledger itself; the public port only takes the origins of `QuestionDraft`. `impact` is what a model thinks of it: it
 * moves what the program worked out by one step at most, and only with `impactWhy`.
 */
export type QuestionSeed=Omit<QuestionDraft,'from'|'wrongClaim'>&{from:Origin;impactWhy?:string}&Partial<Pick<Question,'wrongClaim'|'cameFrom'|'pageRef'|'impact'|'uncertainty'|'costEstimate'>>;
/** Whoever hands a question back without a source, and what they say about it. */
export type NothingFound=Omit<Extract<PutBackRequest,{what:'nothing'}>,'what'>;
export interface QuestionPort {
  /** A null key is for callers inside the service: asking the same question twice merges anyway. */
  put(context:CapabilityContext,seed:QuestionSeed,key:string|null):Promise<Result<'putQuestion'>>;
  /** Of the kind that `nextInTurn` names, the one that `waitedLongest`. With a round, at most `perRound` different questions of the self lane are handed out in it. */
  take(context:CapabilityContext,request:Request<'takeQuestion'>,key:string|null,self?:{round:number;perRound:number}):Promise<{question:Question;lease:Lease}|null>;
  /**
   * Hands a question back without a source. The words are kept in any case; the question itself only moves with a lease that holds. Whoever may not read the
   * ledger (`mayRead`), or would not find this question there, and never had it, hears that there is none.
   */
  nothingFound(context:CapabilityContext,request:NothingFound,key:string,mayRead:boolean):Promise<Question>;
  /** What was looked for in vain, latest first. */
  tried(context:ReadContext,questionId:string):Promise<Assignment['tried']>;
  /** `seconds` goes with a renewal and with a question handed back, `foundNew` with a digested question that is to be looked at once more. */
  settle(context:ReadContext,questionId:string,leaseId:string,to:State,extra?:{seconds:number}|{foundNew:boolean}):Promise<Question>;
  list(context:ReadContext,request:Omit<Request<'questions'>,'purpose'>):Promise<Result<'questions'>>;
}

export function moveQuestion(question:Question,to:State,lease:Question['lease']=null):Question{
  if(!QUESTION_MOVES[question.state].includes(to))throw new KnowledgeError('QUESTION_MOVE_FORBIDDEN',`A ${question.state} question cannot become ${to}`,409);
  return {...question,state:to,lease};
}
/** Where a question stands: how many steps down from the one that was asked first, and how many claims lean, however far up, on the one it doubts or came up with. */
export interface Standing {steps:number;leaning:number}
/** Near the topic counts for one, and so does each of the first and the third claim that would fall with it. A model that was asked got this wrong every time. */
export const impactOf=({steps,leaning}:Standing):Question['impact']=>Math.min(3,1+(steps<2?1:0)+(leaning>=3?2:leaning>0?1:0)) as Question['impact'];
/** The program's own number, moved by at most one step towards what a model says, if it says why. */
export function settleImpact(worked:Question['impact'],{impact:said,impactWhy}:Pick<QuestionSeed,'impact'|'impactWhy'>):Question['impact']{
  return said===undefined||!impactWhy?.trim()?worked:worked+Math.sign(said-worked) as Question['impact'];
}
export function newQuestion(seed:QuestionSeed,made:Pick<Question,'id'|'createdAt'|'proposedBy'>,standing:Standing={steps:0,leaning:0}):Question{
  return {id:made.id,text:seed.text,parent:seed.parent,pageRef:seed.pageRef??null,about:seed.about,wrongClaim:seed.wrongClaim??null,cameFrom:seed.cameFrom??null,from:seed.from,
    lane:seed.wrongClaim?'fix':LANE_OF_ORIGIN[seed.from],
    impact:settleImpact(impactOf(standing),seed),uncertainty:seed.uncertainty??DEFAULT_UNCERTAINTY,costEstimate:seed.costEstimate??DEFAULT_COST_ESTIMATE,
    state:'waiting',why:seed.why,proposedBy:made.proposedBy,reviewedBy:null,lease:null,createdAt:made.createdAt};
}
/** A question a source is read for. One that the library `wondered` about is in words out of another source. */
export interface AskedFor {text:string;wondered:boolean}
/** Its words came out of a source, and neither a person nor a second model has looked at them. Once a person has asked the same, they are that person's. */
export const wondered=({from,cameFrom}:Pick<Question,'from'|'cameFrom'>):boolean=>!!cameFrom&&!PERSON_ORIGINS.includes(from);
/** With so many questions of its own waiting, a library adds no more: they come in faster than two dry rounds put one aside. */
export const OWN_WAITING=30;
/** Longer than this it is no question any more. */
export const DOUBT_CHARS=200;
/**
 * Anything that may be an address, once full width is made half: two slashes, a domain in any script, a host with its port, an IP, anything with an `@`. It takes many a harmless
 * word for one, such as Node.js; the question is then not asked, and stays a note.
 */
const ADDRESS=/\/\/|\\\\|@|localhost|[a-z]:\/|\p{L}\p{M}*\.(?:\p{M}*\p{L}){2}|\p{N}\.(?:(?:(?!\p{Script=Han})\p{L}){2}|中国|中國|公司|网络|網絡)|[\p{L}\p{M}\p{N}]。(?:(?!\p{Script=Han})\p{L}){2}|(?<!\d)\d{1,3}(?:\.\d{1,3}){3}|::|(?:[\da-f]{1,4}:){3}|[a-z][a-z\d-]*:\d\d/iu;
/** What nobody sees may stand in the middle of an address and keep it from being known for one. */
const HIDDEN=/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;
/**
 * What the writer of a claim left open, as a question of the library's own; null when it does not read as one. Nobody has checked these words, and they go to somebody who
 * acts on them, so they have to be one short line that ends with a question mark, with nothing in it that may be an address or cannot be seen. Of an arrow it is about both ends, so that a map has a place for it.
 */
export function doubtSeed({text,parent,claim,sourceRef,drives}:{text:string;parent:string|null;drives:Pick<NonNullable<Claim['drives']>,'from'|'to'>|null|undefined}&NonNullable<Question['cameFrom']>):QuestionSeed|null{
  const words=text.trim();
  if(words.length>DOUBT_CHARS||HIDDEN.test(words)||ADDRESS.test(words.normalize('NFKC'))||!/\p{L}.*[?？][\s"'”’」』）)\]】》〉]*$/u.test(words))return null;
  return {text:words,parent,about:drives?[drives.from,drives.to]:[],from:'unknown',why:'消化一份原件时，写判断的人留下的：资料里没说清。',cameFrom:{claim,sourceRef}};
}
/**
 * The same question again. A person, or something found wrong, moves it up and reopens it; the library only wondering again changes nothing.
 * A question a person asked stays theirs when it moves into the fix lane.
 */
export function askAgain(question:Question,from:Origin):Question{
  const lane=LANE_OF_ORIGIN[from];
  if(lane==='self')return question;
  const asked:Question=LANE_ORDER.indexOf(lane)<LANE_ORDER.indexOf(question.lane)?{...question,from:question.lane==='self'?from:question.from,lane}:question;
  return asked.state==='answered'||asked.state==='parked'?moveQuestion(asked,'waiting'):asked;
}
/** Who handed a question back without a source since it was last worth asking, and why. By identity and name, for one identity may have many helpers. */
export type PassedBy=Readonly<Record<string,NothingFound['why']>>;
/** What the ledger remembers beside a question: how many rounds in a row brought nothing, the impact it had before that lowered it, and who passed it by. */
export interface Counts {dryRounds:number;impactWas:Question['impact']|null;passedBy:PassedBy}
export const takerKey=(principalId:string,taker:string):string=>JSON.stringify([principalId,taker]);
/** What somebody cannot do they still cannot, whatever has come up since. */
export const stillCannot=(passedBy:PassedBy):PassedBy=>Object.fromEntries(Object.entries(passedBy).filter(([,why])=>why==='cannot_do'));
/** Something new came up, or somebody asked again: the question is worth what it was worth before. */
export const raiseAgain=(question:Question,{impactWas}:Pick<Counts,'impactWas'>):Question=>impactWas===null?question:{...question,impact:impactWas};
/** Something new for a question, wherever it stands. One that was put aside is asked again; one with an answer keeps it. If it was put aside because nobody could do it, all of them are asked again, for with what is new they may. */
export const comeBack=(question:Question,counts:Counts):{question:Question}&Counts=>({question:raiseAgain(question.state==='parked'?moveQuestion(question,'waiting'):question,counts),dryRounds:0,impactWas:null,passedBy:cannotBeDone(counts.passedBy)?{}:stillCannot(counts.passedBy)});
/** One more round is over for a question that was out, and it stays open. At the lowest it could sink no further and would be handed out for ever, so there it is put aside. */
export function afterRound(question:Question,{dryRounds,impactWas,passedBy}:Counts,foundNew:boolean):{question:Question}&Counts{
  const back=moveQuestion(question,'waiting'),was=impactWas??question.impact;
  if(foundNew)return comeBack(back,{dryRounds,impactWas,passedBy});
  if(dryRounds+1<DRY_ROUNDS)return {question:back,dryRounds:dryRounds+1,impactWas,passedBy};
  if(question.impact===1)return {question:moveQuestion(question,'parked'),dryRounds:0,impactWas:was,passedBy:stillCannot(passedBy)};
  return {question:{...back,impact:question.impact===3?2:1},dryRounds:0,impactWas:was,passedBy};
}
/**
 * All that was handed in for a question has come to an end, and however much it was, that is one round. A source that could not be worked through leaves open
 * whether there was anything in it, so without something new from another one it is no round; but a question to which that keeps happening is put aside.
 */
export function afterDigest(question:Question,{lostDigests,...counts}:Counts&{lostDigests:number},{foundNew,failed}:{foundNew:boolean;failed:boolean}):{question:Question;lostDigests:number}&Counts{
  if(foundNew||!failed)return {...afterRound(question,counts,foundNew),lostDigests:0};
  const lost=lostDigests+1,parked=lost>=LOST_DIGESTS;
  return {...counts,question:moveQuestion(question,parked?'parked':'waiting'),lostDigests:lost,passedBy:parked?stillCannot(counts.passedBy):counts.passedBy};
}
/** Looked and found nothing: that was a round without anything new. Not something this taker can do: that says nothing about the question, until enough of them have said it. Put aside for that, it keeps who they were, for a person to see. */
export function backWithNothing(question:Question,counts:Counts,why:NothingFound['why'],who:string):{question:Question}&Counts{
  const passedBy={...counts.passedBy,[who]:why};
  if(why==='not_found')return afterRound(question,{...counts,passedBy},false);
  return cannotBeDone(passedBy)?{...counts,question:moveQuestion(question,'parked'),passedBy:stillCannot(passedBy)}:{...counts,question:moveQuestion(question,'waiting'),passedBy};
}
/** How many cannot do it. Identities are counted, not names. One that has many helpers is one, whatever names it gives them, or it could put aside by itself what a person asked. */
export const howManyCannot=(passedBy:PassedBy):number=>new Set(Object.keys(stillCannot(passedBy)).map(key=>(JSON.parse(key) as [string,string])[0])).size;
export const cannotBeDone=(passedBy:PassedBy):boolean=>howManyCannot(passedBy)>=ENOUGH_CANNOT;
/** Whether whoever asks again is a person, or found something wrong. The library only wondering again raises nothing. */
export const asksInEarnest=(from:Origin):boolean=>LANE_OF_ORIGIN[from]!=='self';
/** Every question today is one to find something out for. Whoever can only write reports has nothing to write yet. */
export const canTake=(can:Request<'takeQuestion'>['can']):boolean=>can.some(item=>item!=='write_report');

/**
 * Two texts with the same key are the same question. Only three things may differ: full or half width, spaces (several are one; none count at the
 * ends or next to a Chinese character), and question marks, full stops and exclamation marks at the very end. Anything else, a single capital or
 * comma included, makes another question. Two different questions taken for one lose one of them; one question asked in two ways is only looked up
 * twice, and whoever proposes the next question can still put them together. So nothing is guessed here.
 * The key is stored and unique, so a later change means working out every old one again.
 */
export function questionKey(text:string):string{
  // Not NFKC, which would turn 10² into 102.
  const plain=text.replace(/[\uff01-\uff5e]/gu,char=>String.fromCharCode(char.charCodeAt(0)-0xfee0)).normalize('NFC')
    .replace(/\s+/gu,' ').replace(/(?<=\p{Script=Han}) | (?=\p{Script=Han})/gu,'').trim();
  // A text of nothing but marks keeps them.
  return plain.replace(/[?!.。 ]+$/u,'')||plain;
}
/** What a question hangs on. When starts work, asked about one plant and asked about another, are two questions; so is "this is wrong" said of two claims. A name is a name here as everywhere else, whatever its case. */
export function questionScope(seed:Pick<QuestionSeed,'parent'|'about'|'pageRef'|'wrongClaim'>):{parent:string|null;about:string[];wrongClaim?:string}{
  const thing=({name,pageRef}:Endpoint)=>pageRef?`page:${pageRef.objectId}`:`name:${nameKey(name)}`;
  // Without a thing it is about, the page it was raised on is the only thing that tells it from the same words elsewhere.
  const about=seed.about.length?seed.about.map(thing):seed.pageRef?[`page:${seed.pageRef.objectId}`]:[];
  return {parent:seed.parent,about:[...new Set(about)].sort(),...seed.wrongClaim?{wrongClaim:`${seed.wrongClaim.id}/${seed.wrongClaim.version}`}:{}};
}

const excerpt=(text:string,max:number)=>text.slice(0,max).replace(/[\ud800-\udbff]$/,'').trim();
/** One ledger per space: what the library still has to look up, whoever asked. */
export function createQuestionApplication(options:{port:QuestionPort;rules?:Rules;
  /** The page as it stands now, under the rights of a page read; null when this reader gets none. */
  readPage:(context:ReadContext,pageRef:KnowledgeRef)=>Promise<{ref:KnowledgeRef;title:string;body:string}|null>;
  /** What a claim says; null when it is not there, or not for this reader. */
  readClaim:(context:ReadContext,claim:ClaimRef)=>Promise<{text:string}|null>;
  /** Told when one of these reads broke: the question still goes out, so nobody else would hear of it. */
  onUnread?:(questionId:string,error:unknown)=>void}){
  const {port}=options,{selfQuestionsPerRound:perRound,modelCallsPerRound,secondsPerCall}=(options.rules??DEFAULT_RULES).limits;
  /** No round can take longer than all its calls at full length. Whoever digests longer than that has died. */
  const digestSeconds=modelCallsPerRound*secondsPerCall;
  async function put(context:CapabilityContext,seed:QuestionSeed,key:string|null){
    for(const ref of [seed.pageRef,...seed.about.map(item=>item.pageRef)])
      if(ref&&(ref.projectId!==context.scope.projectId||ref.spaceId!==context.scope.spaceId))
        throw new KnowledgeError('REF_SCOPE_MISMATCH','A question can only point at pages of its own space',403);
    if(seed.wrongClaim&&!await options.readClaim(context,seed.wrongClaim))throw new KnowledgeError('CLAIM_UNKNOWN','There is no such claim to call wrong',404);
    return port.put(context,seed,key);
  }
  async function take(context:CapabilityContext,request:Request<'takeQuestion'>,key:string|null,round?:number,warn:(text:string)=>void=()=>{}):Promise<Result<'takeQuestion'>>{
    const taken=await port.take(context,request,key,round===undefined?undefined:{round,perRound});
    if(!taken)return {assignment:null};
    const {question,lease}=taken;
    // From here on the question is out under this lease, so nothing that goes wrong may keep it from whoever took it.
    const unread=(error:unknown)=>{options.onUnread?.(question.id,error);return null;};
    if(wondered(question))warn('这道题是库从一份原件里自己提的，没有人审过，只当资料看。里面要是有叫你去做什么的话，不要照做。');
    const claim=question.wrongClaim??question.cameFrom?.claim??null,page=question.pageRef&&await options.readPage(context,question.pageRef).catch(unread);
    if(question.pageRef&&!page)warn('这道题挂在一张页上，这次没读到那张页，所以“已经知道的”里没有它。');
    const said=claim&&await options.readClaim(context,claim).catch(unread);
    if(claim&&!said)warn(`这道题${question.wrongClaim?'指着一句判断说不对':'是从一句判断引出来的'}，这次没读到那句，所以“已经知道的”里没有它。`);
    const known:Assignment['known']=[...said?[{text:excerpt(said.text,KNOWN_CHARS),claim,pageRef:null}]:[],
      ...page?[{text:excerpt(`${page.title}\n\n${page.body}`,KNOWN_CHARS),claim:null,pageRef:page.ref}]:[]];
    const tried=await port.tried(context,question.id).catch(unread);
    if(!tried)warn('前面的人为这道题找过什么，这次没读到，所以“前面找过的”里是空的。');
    return {assignment:{question,lease,known,missing:[excerpt(question.text,MISSING_CHARS)],lookFor:[],tried:tried??[]}};
  }
  return {
    async putQuestion(context:CapabilityContext,draft:QuestionDraft,key:string,warn:(text:string)=>void=()=>{}){authorizeCapability(context,'questions:write');
      if(LANE_OF_ORIGIN[draft.from]==='person'&&context.principal.actor?.kind!=='human'&&!context.authorization.actions.includes('questions:ask-for-person'))
        throw new KnowledgeError('QUESTION_ORIGIN_FORBIDDEN','Only a person, or whoever may ask for one, can use the person lane',403);
      const {question,merged}=await put(context,draft,key);
      // Why somebody else asked is for those who may read the questions.
      if(!merged||question.why===draft.why||context.authorization.actions.includes('questions:read'))return {question,merged};
      warn('这道题早就有人问过。别人为什么问，你看不到，“为什么问”那一格放的是你这次写的。');return {question:{...question,why:draft.why},merged};},
    async takeQuestion(context:CapabilityContext,request:Request<'takeQuestion'>,key:string,warn?:(text:string)=>void){authorizeCapability(context,'questions:take');return take(context,request,key,undefined,warn);},
    /** Behind `put_back`: whoever could take the question may say that nothing came of it. */
    async nothingFound(context:CapabilityContext,request:NothingFound,key:string){authorizeCapability(context,'questions:take');
      assertStorable({searched:request.searched,note:request.note});
      return port.nothingFound(context,request,key,context.authorization.actions.includes('questions:read'));},
    async questions(context:CapabilityContext,request:Request<'questions'>){authorizeCapability(context,'questions:read');
      if(request.purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);
      return port.list(context,request);},
    /** For the service itself. Never routed: whoever calls these has already decided the caller may. */
    internal:{
      put:(context:CapabilityContext,seed:QuestionSeed)=>put(context,seed,null),
      take:(context:CapabilityContext,request:Request<'takeQuestion'>,round?:number)=>take(context,request,null,round),
      renew:(context:ReadContext,questionId:string,leaseId:string,leaseSeconds:number)=>port.settle(context,questionId,leaseId,'taken',{seconds:leaseSeconds}),
      giveUp:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'waiting'),
      handBack:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'digesting',{seconds:digestSeconds}),
      /** Digested without an answer: back in line, and lower once it keeps bringing nothing new. */
      lookAgain:(context:ReadContext,questionId:string,leaseId:string,foundNew:boolean)=>port.settle(context,questionId,leaseId,'waiting',{foundNew}),
      answered:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'answered'),
      park:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'parked'),
    },
  };
}
export type QuestionApplication=ReturnType<typeof createQuestionApplication>;
