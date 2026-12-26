import type {z} from 'zod';
import {DEFAULT_RULES,type Assignment,type Lease,type Question,type QuestionDraft,type Rules,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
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
/** Every allowed move. Taken to taken is a renewal; anything out of digesting still needs the lease it was handed back with. */
export const QUESTION_MOVES:Readonly<Record<State,readonly State[]>>={
  waiting:['taken'],
  taken:['taken','waiting','digesting','parked'],
  digesting:['answered','parked','waiting'],
  answered:['waiting'],
  parked:['waiting'],
};
const KNOWN_CHARS=2000,MISSING_CHARS=1000;

/** What the library may put on the ledger itself; the public port only takes the origins of `QuestionDraft`. */
export type QuestionSeed=Omit<QuestionDraft,'from'>&{from:Origin}&Partial<Pick<Question,'pageRef'|'impact'|'uncertainty'|'costEstimate'>>;
export interface QuestionPort {
  /** A null key is for callers inside the service: asking the same question twice merges anyway. */
  put(context:CapabilityContext,seed:QuestionSeed,key:string|null):Promise<Result<'putQuestion'>>;
  /** With a round, at most `perRound` different questions of the self lane are handed out in it. */
  take(context:CapabilityContext,request:Request<'takeQuestion'>,key:string|null,self?:{round:number;perRound:number}):Promise<Question|null>;
  /** `leaseSeconds` goes with a renewal, `foundNew` with a digested question that is to be looked at once more. */
  settle(context:ReadContext,questionId:string,leaseId:string,to:State,extra?:{leaseSeconds:number}|{foundNew:boolean}):Promise<Question>;
  list(context:ReadContext,request:Omit<Request<'questions'>,'purpose'>):Promise<Result<'questions'>>;
}

export function moveQuestion(question:Question,to:State,lease:Lease|null=null):Question{
  if(!QUESTION_MOVES[question.state].includes(to))throw new KnowledgeError('QUESTION_MOVE_FORBIDDEN',`A ${question.state} question cannot become ${to}`,409);
  return {...question,state:to,lease};
}
export function newQuestion(seed:QuestionSeed,made:Pick<Question,'id'|'createdAt'|'proposedBy'>):Question{
  return {id:made.id,text:seed.text,parent:seed.parent,pageRef:seed.pageRef??null,about:seed.about,from:seed.from,lane:LANE_OF_ORIGIN[seed.from],
    impact:seed.impact??DEFAULT_IMPACT,uncertainty:seed.uncertainty??DEFAULT_UNCERTAINTY,costEstimate:seed.costEstimate??DEFAULT_COST_ESTIMATE,
    state:'waiting',why:seed.why,proposedBy:made.proposedBy,reviewedBy:null,lease:null,createdAt:made.createdAt};
}
/** The same question again. A person moves it out of the self lane and reopens it; the library asking itself changes nothing. */
export function askAgain(question:Question,from:Origin):Question{
  if(LANE_OF_ORIGIN[from]!=='person')return question;
  const asked:Question=question.lane==='self'?{...question,from,lane:'person'}:question;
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

// Signs that carry meaning (5% is not 5, C# is not C, a != b is not a = b) are never treated as punctuation.
const GAP=/((?:(?![%‰#&@*/\\]|!=)[\s\p{P}])+)/u;
const spaced=(char:string)=>/[\p{L}\p{M}]/u.test(char)&&!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(char);
/**
 * Two texts with the same key are the same question: only spaces, full or half width, case and punctuation differ.
 * Where dropping a mark could turn one number or word into another (1.5 and 15, -5 and 5, not able and notable), it stays.
 */
export function questionKey(text:string):string{
  const plain=text.replace(/[\uff01-\uffee]+/gu,run=>run.normalize('NFKC')).normalize('NFC').toLowerCase();
  const parts=plain.split(GAP);
  return parts.map((part,index)=>{
    if(index%2===0)return part;
    const before=[...parts[index-1]].at(-1)??'',after=[...parts[index+1]][0]??'',marks=part.replace(/\s+/gu,'');
    if(/\p{N}/u.test(after))return /\p{N}/u.test(before)?marks||' ':/[\p{Pd}.]$/u.exec(marks)?.[0]??'';
    return spaced(before)&&spaced(after)?' ':'';
  }).join('')||plain;
}

const excerpt=(text:string,max:number)=>text.slice(0,max).replace(/[\ud800-\udbff]$/,'').trim();
/** One ledger per space: what the library still has to look up, whoever asked. */
export function createQuestionApplication(options:{port:QuestionPort;rules?:Rules;
  /** The page as it stands now, under the rights of a page read; null when this reader gets none. */
  readPage:(context:ReadContext,pageRef:KnowledgeRef)=>Promise<{ref:KnowledgeRef;title:string;body:string}|null>}){
  const {port}=options,perRound=(options.rules??DEFAULT_RULES).limits.selfQuestionsPerRound;
  async function put(context:CapabilityContext,seed:QuestionSeed,key:string|null){
    for(const ref of [seed.pageRef,...seed.about.map(item=>item.pageRef)])
      if(ref&&(ref.projectId!==context.scope.projectId||ref.spaceId!==context.scope.spaceId))
        throw new KnowledgeError('REF_SCOPE_MISMATCH','A question can only point at pages of its own space',403);
    return port.put(context,seed,key);
  }
  async function take(context:CapabilityContext,request:Request<'takeQuestion'>,key:string|null,round?:number):Promise<Result<'takeQuestion'>>{
    const question=await port.take(context,request,key,round===undefined?undefined:{round,perRound});
    if(!question?.lease)return {assignment:null};
    const page=question.pageRef&&await options.readPage(context,question.pageRef);
    const known:Assignment['known']=page?[{text:excerpt(`${page.title}\n\n${page.body}`,KNOWN_CHARS),claim:null,pageRef:page.ref}]:[];
    return {assignment:{question,lease:question.lease,known,missing:[excerpt(question.text,MISSING_CHARS)],lookFor:[]}};
  }
  return {
    async putQuestion(context:CapabilityContext,draft:QuestionDraft,key:string){authorizeCapability(context,'questions:write');
      if(LANE_OF_ORIGIN[draft.from]==='person'&&context.principal.actor?.kind!=='human'&&!context.authorization.actions.includes('questions:ask-for-person'))
        throw new KnowledgeError('QUESTION_ORIGIN_FORBIDDEN','Only a person, or whoever may ask for one, can use the person lane',403);
      return put(context,draft,key);},
    async takeQuestion(context:CapabilityContext,request:Request<'takeQuestion'>,key:string){authorizeCapability(context,'questions:take');return take(context,request,key);},
    async questions(context:CapabilityContext,request:Request<'questions'>){authorizeCapability(context,'questions:read');
      if(request.purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);
      return port.list(context,request);},
    /** For the service itself. Never routed: whoever calls these has already decided the caller may. */
    internal:{
      put:(context:CapabilityContext,seed:QuestionSeed)=>put(context,seed,null),
      take:(context:CapabilityContext,request:Request<'takeQuestion'>,round?:number)=>take(context,request,null,round),
      renew:(context:ReadContext,questionId:string,leaseId:string,leaseSeconds:number)=>port.settle(context,questionId,leaseId,'taken',{leaseSeconds}),
      giveUp:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'waiting'),
      handBack:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'digesting'),
      /** Digested without an answer: back in line, and lower once it keeps bringing nothing new. */
      lookAgain:(context:ReadContext,questionId:string,leaseId:string,foundNew:boolean)=>port.settle(context,questionId,leaseId,'waiting',{foundNew}),
      answered:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'answered'),
      park:(context:ReadContext,questionId:string,leaseId:string)=>port.settle(context,questionId,leaseId,'parked'),
    },
  };
}
export type QuestionApplication=ReturnType<typeof createQuestionApplication>;
