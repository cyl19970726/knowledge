import type {z} from 'zod';
import {DEFAULT_RULES,nameKey,type Assignment,type ClaimRef,type Endpoint,type Lease,type Question,type QuestionDraft,type Rules,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

type PortTypes=typeof V2_PORTS;
type Request<N extends keyof PortTypes>=z.infer<PortTypes[N]['request']>;
type Result<N extends keyof PortTypes>=z.infer<PortTypes[N]['result']>;
type Origin=Question['from'];
type State=Question['state'];
type Lane=Question['lane'];

/** Used until a model or a program says otherwise. */
export const DEFAULT_IMPACT:Question['impact']=2;
export const DEFAULT_UNCERTAINTY:Question['uncertainty']=3;
export const DEFAULT_COST_ESTIMATE=5;
/** After this many rounds in a row that brought nothing new, a question makes room for others. */
export const DRY_ROUNDS=2;
/** Lanes in the order they are served. */
export const LANE_ORDER:readonly Lane[]=['fix','person','self'];
const LANE_OF_ORIGIN:Readonly<Record<Origin,Lane>>={person:'person',chat:'person',disputed:'fix',expired:'fix',forecast_due:'fix',unknown:'self',empty_cell:'self'};
/** Every allowed move. Taken to taken is a renewal; anything out of digesting still needs the lease it was handed back with. Whoever holds or digests too long loses it. */
export const QUESTION_MOVES:Readonly<Record<State,readonly State[]>>={
  waiting:['taken'],
  taken:['taken','waiting','digesting','parked'],
  digesting:['answered','parked','waiting'],
  answered:['waiting'],
  parked:['waiting'],
};
const KNOWN_CHARS=2000,MISSING_CHARS=1000;

/** What the library may put on the ledger itself; the public port only takes the origins of `QuestionDraft`. */
export type QuestionSeed=Omit<QuestionDraft,'from'|'wrongClaim'>&{from:Origin}&Partial<Pick<Question,'wrongClaim'|'pageRef'|'impact'|'uncertainty'|'costEstimate'>>;
export interface QuestionPort {
  /** A null key is for callers inside the service: asking the same question twice merges anyway. */
  put(context:CapabilityContext,seed:QuestionSeed,key:string|null):Promise<Result<'putQuestion'>>;
  /** With a round, at most `perRound` different questions of the self lane are handed out in it. */
  take(context:CapabilityContext,request:Request<'takeQuestion'>,key:string|null,self?:{round:number;perRound:number}):Promise<{question:Question;lease:Lease}|null>;
  /** `seconds` goes with a renewal and with a question handed back, `foundNew` with a digested question that is to be looked at once more. */
  settle(context:ReadContext,questionId:string,leaseId:string,to:State,extra?:{seconds:number}|{foundNew:boolean}):Promise<Question>;
  list(context:ReadContext,request:Omit<Request<'questions'>,'purpose'>):Promise<Result<'questions'>>;
}

export function moveQuestion(question:Question,to:State,lease:Question['lease']=null):Question{
  if(!QUESTION_MOVES[question.state].includes(to))throw new KnowledgeError('QUESTION_MOVE_FORBIDDEN',`A ${question.state} question cannot become ${to}`,409);
  return {...question,state:to,lease};
}
export function newQuestion(seed:QuestionSeed,made:Pick<Question,'id'|'createdAt'|'proposedBy'>):Question{
  return {id:made.id,text:seed.text,parent:seed.parent,pageRef:seed.pageRef??null,about:seed.about,wrongClaim:seed.wrongClaim??null,from:seed.from,
    lane:seed.wrongClaim?'fix':LANE_OF_ORIGIN[seed.from],
    impact:seed.impact??DEFAULT_IMPACT,uncertainty:seed.uncertainty??DEFAULT_UNCERTAINTY,costEstimate:seed.costEstimate??DEFAULT_COST_ESTIMATE,
    state:'waiting',why:seed.why,proposedBy:made.proposedBy,reviewedBy:null,lease:null,createdAt:made.createdAt};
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
/** One more round is over and the question stays open. */
export function afterRound(question:Question,dryRounds:number,foundNew:boolean):{question:Question;dryRounds:number}{
  const dry=foundNew?0:dryRounds+1;
  if(dry<DRY_ROUNDS)return {question,dryRounds:dry};
  return {question:{...question,impact:question.impact===3?2:1},dryRounds:0};
}
/** All three abilities can do any question today. */
export const canTake=(_question:Question,can:Request<'takeQuestion'>['can']):boolean=>can.length>0;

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
    const page=question.pageRef&&await options.readPage(context,question.pageRef).catch(unread);
    if(question.pageRef&&!page)warn('这道题挂在一张页上，这次没读到那张页，所以“已经知道的”里没有它。');
    const wrong=question.wrongClaim&&await options.readClaim(context,question.wrongClaim).catch(unread);
    if(question.wrongClaim&&!wrong)warn('这道题指着一句判断说不对，这次没读到那句，所以“已经知道的”里没有它。');
    const known:Assignment['known']=[...wrong?[{text:excerpt(wrong.text,KNOWN_CHARS),claim:question.wrongClaim,pageRef:null}]:[],
      ...page?[{text:excerpt(`${page.title}\n\n${page.body}`,KNOWN_CHARS),claim:null,pageRef:page.ref}]:[]];
    return {assignment:{question,lease,known,missing:[excerpt(question.text,MISSING_CHARS)],lookFor:[],tried:[]}};
  }
  return {
    async putQuestion(context:CapabilityContext,draft:QuestionDraft,key:string){authorizeCapability(context,'questions:write');
      if(LANE_OF_ORIGIN[draft.from]==='person'&&context.principal.actor?.kind!=='human'&&!context.authorization.actions.includes('questions:ask-for-person'))
        throw new KnowledgeError('QUESTION_ORIGIN_FORBIDDEN','Only a person, or whoever may ask for one, can use the person lane',403);
      return put(context,draft,key);},
    async takeQuestion(context:CapabilityContext,request:Request<'takeQuestion'>,key:string,warn?:(text:string)=>void){authorizeCapability(context,'questions:take');return take(context,request,key,undefined,warn);},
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
