import type {z} from 'zod';
import {DEFAULT_RULES,type Actor,type Question,type Rules,type Source,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {Cost,KnowledgeRef,Scope} from '@commerce/knowledge-contracts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import type {OnStored,PutBackJob} from './library-sources.ts';
import {LANE_ORDER,type AskedFor} from './questions.ts';
import {createConcluder,notConcluded,type Concluded,type ConclusionToWrite} from './concluding.ts';
import {createJoiner,notJoined,type Joined,type JoinToDo} from './joining.ts';
import {createPlacer,type PlacedRow,type PlacesToFill} from './placing.ts';
import {CALLS_PER_PART,partsOf,type ClaimModels,type DigestNote,type DigestResult,type NamedSubmission,type createSourceDigest} from './source-digest.ts';
import type {SourceFeaturePort} from './source-features.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

type PortTypes=typeof V2_PORTS;
type Request=z.infer<PortTypes['rounds']['request']>;
type Result=z.infer<PortTypes['rounds']['result']>;
export type Lane=Question['lane'];

/** The lanes that share what is not kept for people. A call without a lane is in none of them. */
export const isOtherLane=(lane:Lane|null|undefined):boolean=>!!lane&&lane!=='person';
/** Of what those lanes share, the library's own wondering gets at most this much, so that something is left to mend what is wrong. */
export const SELF_SHARE=0.5;
/**
 * The one rule behind every ledger, in dollars or in calls. The day's cap holds for everyone. Within it all lanes other than `person`
 * together stop at `1 − personShare`; a call without a lane, or a day without a share, only knows the cap. Whoever also counts what the
 * `self` lane has used holds it to its part of that.
 */
export function limitReached(input:{used:number;usedByOthers:number;usedBySelf?:number;amount:number;cap:number;lane?:Lane|null;personShare?:number}):'day'|'lane'|null{
  const {used,usedByOthers,usedBySelf,amount,cap,lane,personShare}=input;
  if(used+amount>cap)return 'day';
  if(personShare===undefined||!isOtherLane(lane))return null;
  // The margin only absorbs binary rounding: a fifth of 200 calls is 40, not 39.
  const others=cap*(1-personShare)+1e-9;
  return usedByOthers+amount>others||lane==='self'&&usedBySelf!==undefined&&usedBySelf+amount>others*SELF_SHARE?'lane':null;
}
/** Calls made on one day, by lane. */
export type CallsByLane=Readonly<Record<Lane,number>>;
/** The lanes in which a whole part still fits into the day, in the order they are served. */
export function lanesOpen(used:CallsByLane,{modelCallsPerDay:cap,personShare}:Rules['limits'],amount=CALLS_PER_PART):Lane[]{
  const usedByOthers=used.fix+used.self;
  return LANE_ORDER.filter(lane=>!limitReached({used:usedByOthers+used.person,usedByOthers,usedBySelf:used.self,amount,cap,lane,personShare}));
}

/** What several calls came to together. One that is still running, or ended without a word, leaves the total unknown rather than too small. */
export function sumCost(costs:readonly Cost[],defaultCurrency='USD'):Cost{
  const count=(key:'tokens'|'modelCalls')=>costs.every(cost=>cost[key].state==='known')?
    {state:'known' as const,value:costs.reduce((sum,cost)=>sum+(cost[key].state==='known'?cost[key].value:0),0)}:{state:'unknown' as const,reason:'At least one call did not say what it used'};
  const currencies=new Set(costs.flatMap(({money})=>money.state==='known'&&money.amount>0?[money.currency]:[]));
  return {modelCalls:count('modelCalls'),tokens:count('tokens'),money:costs.every(({money})=>money.state==='known')&&currencies.size<=1?
    {state:'known',amount:costs.reduce((sum,{money})=>sum+(money.state==='known'?money.amount:0),0),currency:[...currencies][0]??defaultCurrency,source:'sum_of_calls'}:
    {state:'unknown',reason:'At least one call has no known price, or currencies differ'}};
}

/** What a call is for. All of it is required: a call that does not say its lane would eat into what is kept for people. */
export interface ClaimCall {operationId:string;spaceId:string;lane:Lane;deadline:string;signal:AbortSignal;maxMoneyUsd:number|null}
export type CallOutcome={cost:Cost;modelReturned:string|null}|{failed:unknown};
/** Asked right before each call; may refuse it. The function it gives back takes what the call came to. */
export type BeginCall=(call:{step:keyof ClaimModels;model:string})=>Promise<{call:ClaimCall;end:(outcome:CallOutcome)=>Promise<void>}>;
/** The models behind a library. `writer` and `reviewer` are the full names of the two that write the claims and check them. `round` lets a ledger beside this one keep its own count. */
export interface LibraryModels {writer:string;reviewer:string;forRound(round:string,begin:BeginCall):ClaimModels}

/** One part of one source, handed out inside an open round. */
export interface DigestTask {round:number;job:string;sourceRef:KnowledgeRef;purpose:string;lane:Lane;part:number;
  /** Tells one attempt from the next, also after a restart. */
  attempt:number;questions:AskedFor[]}
/** One question that the round at its end has something to say about, and what the calls for it are counted under. */
export interface ConclusionTask extends ConclusionToWrite,Pick<DigestTask,'round'|'job'|'part'|'lane'|'attempt'> {/** Each time it is given out it is another one, and only the last may be handed in, and once. */ turn:string}
/** One topic whose claims are to be put side by side, before anybody says what it comes down to. */
export interface JoinTask extends JoinToDo,Pick<DigestTask,'round'|'job'|'part'|'lane'|'attempt'> {/** As for a sentence. */ turn:string}
/** Why a part goes back: `later` once the models can be asked again, `again` because this attempt came to nothing, `never` because no other one would do better. */
export type GiveBack='later'|'again'|'never';
/** One round at a time in each space. Every write is one transaction, so whoever stops halfway loses at most one part. With the end of a round, some of what its writers left open becomes questions. */
export interface RoundPort {
  /** The same source always leads to the same job. A round is open when this answers. */
  enqueue(context:CapabilityContext,stored:Parameters<OnStored>[1]):Promise<NonNullable<PutBackJob>>;
  /** Goes on with the open round, or opens one if a part is waiting that the day still has room for. */
  open(scope:Scope):Promise<boolean>;
  /**
   * The same where no source is waiting that the day still has room for, for a question of a person alone: one that the last try came to nothing for, whose claims are others since the last sentence, or that has claims of its own and never had one.
   * Not after the second try in a row from the same claims, not for more than `ROUNDS_TO_CONCLUDE` in a day, and never for a small question, or the small ones would use up the rounds of a day.
   */
  openToConclude(context:ReadContext):Promise<boolean>;
  /**
   * Runs this only if nobody else is working in the space, and first puts back what they left lying. `lost` tells that somebody else may work there from
   * now on; that may only be heard a moment later, and `look` makes sure. A sentence that they left lying has its turn once more, but only once in a round.
   */
  alone(scope:Scope,run:(lost:AbortSignal,look:()=>Promise<void>)=>Promise<void>):Promise<boolean>;
  /** The next part. Null when nothing is left that may be done now; every round has then ended, but for one that was stopped in the middle of a sentence. */
  next(context:ReadContext):Promise<DigestTask|null>;
  begin(scope:Scope,task:Pick<DigestTask,'round'|'job'|'part'|'lane'>,call:{step:keyof ClaimModels;model:string}):Promise<{end(outcome:CallOutcome):Promise<void>}>;
  rename(context:ReadContext,names:Parameters<Parameters<typeof createSourceDigest>[0]['rename']>[1]):Promise<void>;
  /**
   * The claims, what did not become one, and that the part is done: all of it or nothing, and only by the attempt that has the part now. An `unfinished` part keeps its claims and is worked through
   * once more in a later round; when it stays that way the source is left for a person.
   * With the last part the source is through, unless there are arrows to place: then these come back, and the job stays open until `place` or `giveBack`. Its claims are in by then, whatever becomes of that.
   */
  finish(context:ReadContext,task:DigestTask,done:{last:boolean;submissions:readonly NamedSubmission[];notes:readonly DigestNote[];unfinished:boolean}):Promise<PlacesToFill|null>;
  /** Where the arrows land, and that the source is through. */
  place(context:ReadContext,task:DigestTask,placed:{rows:readonly PlacedRow[];notes:readonly DigestNote[]}):Promise<void>;
  /**
   * A source of which only the placing is left is never given up over it: it is through then, and its arrows are asked about with the next one under their topic.
   * `reason` begins with a code, and only that is ever told outside. With `endRound` the round ends as well, and leaves the rest in line. Changes nothing
   * once this attempt no longer has the part, so it can be said late.
   */
  giveBack(context:ReadContext,task:DigestTask,why:GiveBack,reason:string,options?:{endRound:boolean}):Promise<void>;
  /**
   * To be asked first of all, before `toConclude`: the topic that this round puts together, once every source is worked through that anybody handed in. Null until then, where nothing is new under any topic, and where the calls that are left
   * would not do for this and for the sentences after it. Given out once in a round.
   */
  toJoin(context:ReadContext):Promise<JoinTask|null>;
  /** The chain and its new sentences, or why there is none: all of it or nothing. A sentence that the gate turns away is left out. `stopped` as for a sentence. */
  join(context:ReadContext,task:JoinTask,joined:Joined,stopped?:boolean):Promise<void>;
  /**
   * To be asked before `next`: once the open round has nothing left that it may do, what it still has to write about, first the question of a person and then one under it. Null until then, and where there is nothing new to say.
   * Each of the two is given out once in a round, whatever becomes of it.
   */
  toConclude(context:ReadContext):Promise<ConclusionTask|null>;
  /** The sentence, or why there is none. One that says the same as before from the same claims is not written down again. `stopped`: the service was, so this was no turn, and the question has it again when somebody goes on with the round. */
  conclude(context:ReadContext,task:ConclusionTask,said:Concluded,stopped?:boolean):Promise<void>;
  rounds(context:ReadContext,request:Request):Promise<Omit<Result,'limits'>>;
}

/** The models cannot be asked now; that says nothing about the source. */
const LATER=new Set(['MODEL_LOGIN_REQUIRED','MODEL_RATE_LIMITED','MODEL_UNAVAILABLE','MODEL_CALL_LIMIT_REACHED','MODEL_LANE_BUDGET_EXCEEDED','MODEL_DAILY_BUDGET_EXCEEDED','MODEL_LEDGER_DAMAGED','MODEL_COMMAND_UNCHECKED']);
/** The writer may not read the source, not show it to a model, or not work for what it was handed in for. No other attempt would change that. */
const NEVER=new Set(['SOURCE_UNREADABLE','SOURCE_FORBIDDEN','SOURCE_PURPOSE_FORBIDDEN','PURPOSE_FORBIDDEN','MODEL_DISCLOSURE_FORBIDDEN']);
/** A model did answer, and nothing of it could be used. */
const OF_NO_USE=new Set(['PROVIDER_OUTPUT_INVALID','PROVIDER_OUTPUT_TRUNCATED','MODEL_ADDED_ADDRESS']);
export const isOfNoUse=(code:string)=>OF_NO_USE.has(code);
/** A model was asked and never answered. What was asked may be why, or the model is out of order. Whatever else goes wrong, a model that is out of reach or a process that ends, says nothing about what was asked. */
const NO_ANSWER=new Set(['MODEL_CALL_STOPPED','MODEL_COMMAND_FAILED']);
export const isNoAnswer=(code:string)=>NO_ANSWER.has(code);
export function howToGiveBack(error:unknown):GiveBack{
  if(!(error instanceof KnowledgeError))return 'again';
  return LATER.has(error.code)?'later':NEVER.has(error.code)?'never':'again';
}
/** How long to leave the models alone after they could not be asked, longer each time in a row. */
export const RETRY_MINUTES=[15,30,60,120,240] as const;
const MINUTE=60_000;
/** Each space that is worked in holds a connection all the while, and takes others for its writes. */
export const SPACES_AT_ONCE=3;
const LOST='LOCK_LOST: The connection that kept others out broke',STOPPED='SERVICE_STOPPED: The service was stopped';
const reasonOf=(error:unknown)=>(error instanceof KnowledgeError?`${error.code}: ${error.message}`:`UNEXPECTED_ERROR: ${error instanceof Error?error.message:'no more is known'}`).slice(0,1000);

/**
 * Works through what was handed in, one part at a time, and never two in one space. `now` is the library's clock and dates what is written;
 * deadlines and pauses go by the real one.
 */
export function createRoundRunner(options:{port:RoundPort;digest:ReturnType<typeof createSourceDigest>;features:Pick<SourceFeaturePort,'readSource'>;
  mayShare:(source:Source)=>boolean;models:LibraryModels;writer:Omit<CapabilityContext,'purpose'|'scope'>;reviewer:Actor;scopes:readonly Scope[];
  now:()=>Date;rules?:Rules;report?:(message:string)=>void;realNow?:()=>number}){
  const {port,digest,features,mayShare,models,writer,reviewer,scopes,now,rules=DEFAULT_RULES,report=()=>undefined,realNow=Date.now}=options,{limits}=rules,placeArrows=createPlacer({features,mayShare}),conclude=createConcluder({features,mayShare}),join=createJoiner({features,mayShare});
  // A round that has not enough calls for one part could never do anything, and neither could the next.
  if(limits.modelCallsPerRound<CALLS_PER_PART)throw new Error(`A round needs at least ${CALLS_PER_PART} model calls`);
  const stopping=new AbortController(),working=new Map<string,Promise<void>>(),again=new Set<string>(),pauses=new Map<string,{failures:number;until:number}>();
  /** How often each space was looked at since the start. */
  const woken=new Map<string,number>();
  const keyOf=(scope:Scope)=>`${scope.projectId}/${scope.spaceId}`,served=new Set(scopes.map(keyOf));
  const contextOf=(scope:Scope):ReadContext=>({scope,principal:writer.principal,purpose:writer.principal.purposes[0]!});
  /** Parts that could not even be handed back, by space: the ledger was out of reach, which says nothing about the source. */
  const owed=new Map<string,DigestTask>();
  let busy=0;const inLine:(()=>void)[]=[];
  async function inTurn(run:()=>Promise<void>):Promise<void>{
    if(busy<SPACES_AT_ONCE)busy++;else await new Promise<void>(resolve=>{inLine.push(resolve);});
    // Whoever comes next takes over the place as it is.
    try{await run();}finally{const next=inLine.shift();if(next)next();else busy--;}
  }

  const operationOf=({job,part,attempt}:Pick<DigestTask,'job'|'part'|'attempt'>)=>`${job}/${part}/${attempt}`;
  /** The models for one attempt at one part, or at one sentence. Each call has its own number, whichever step it is for. */
  function modelsFor(scope:Scope,task:Pick<DigestTask,'round'|'job'|'part'|'lane'|'attempt'>,halt:AbortSignal):ClaimModels{
    let calls=0;
    return models.forRound(`${keyOf(scope)}/${task.round}`,async call=>{
      halt.throwIfAborted();
      const {end}=await port.begin(scope,task,call),deadline=realNow()+limits.secondsPerCall*1000;
      return {call:{operationId:`${operationOf(task)}/${++calls}`,spaceId:scope.spaceId,lane:task.lane,deadline:new Date(deadline).toISOString(),
        signal:AbortSignal.any([halt,AbortSignal.timeout(Math.max(1,deadline-realNow()))]),maxMoneyUsd:null},end};});
  }
  async function work(context:CapabilityContext,task:DigestTask,models:ClaimModels):Promise<{last:boolean}&DigestResult>{
    if(!writer.principal.purposes.includes(task.purpose))throw new KnowledgeError('PURPOSE_FORBIDDEN','The writer may not work for the purpose this was handed in for',403);
    const source=await features.readSource(context,task.sourceRef);
    if(!source)throw new KnowledgeError('SOURCE_UNREADABLE','The writer cannot read this source',404);
    if(!mayShare(source))throw new KnowledgeError('MODEL_DISCLOSURE_FORBIDDEN','The rules for using this source do not let a model see it',403);
    const parts=partsOf(source.passages),part=parts[task.part],last=task.part>=parts.length-1;
    // Nothing of it is left to read, only to place.
    if(!part)return {last,submissions:[],notes:[],unknowns:[],unfinished:false};
    return {last,...await digest({writer:context,reviewer,models,source,part,first:task.part===0,questions:task.questions,now:now(),operation:operationOf(task)})};
  }
  /** Puts side by side what stands under a topic, so that what is said of it after that can lean on it. What comes to nothing is left to the next round, as with a sentence. True where nothing more is to be asked now. */
  async function putTogether(context:ReadContext,halt:AbortSignal,lost:AbortSignal,{answered,rest}:{answered():void;rest():void}):Promise<boolean>{
    const task=halt.aborted?null:await port.toJoin(context);if(!task)return false;
    try{const joined=await join({writer:{...writer,...context},reviewer,models:modelsFor(context.scope,task,halt),toDo:task});halt.throwIfAborted();await port.join(context,task,joined);answered();return false;}
    catch(error){
      if(lost.aborted)return true;
      const {question:{id}}=task,why=halt.aborted?STOPPED:reasonOf(error),unasked=howToGiveBack(error)==='later';if(!halt.aborted)report(`Putting together what stands under ${id} came to nothing: ${why}`);
      await port.join(context,task,{row:null,submissions:[],notes:[notJoined(id,`没串成，下一圈再串：${why}`)],failed:true,unasked:unasked||halt.aborted},halt.aborted);
      if(unasked&&!halt.aborted)rest();return unasked||halt.aborted;
    }
  }
  /** What a round that is about to end has to say. No source waits for it and no round fails over it: what comes to nothing is left to the next round. */
  async function sayWhatItComesTo(context:ReadContext,halt:AbortSignal,lost:AbortSignal,{answered,rest}:{answered():void;rest():void}):Promise<void>{
    if(await putTogether(context,halt,lost,{answered,rest}))return;
    for(let task=halt.aborted?null:await port.toConclude(context);task;task=await port.toConclude(context)){
      const {question:{id}}=task;
      try{const said=await conclude({writer:{...writer,...context},reviewer,models:modelsFor(context.scope,task,halt),toWrite:task});halt.throwIfAborted();await port.conclude(context,task,said);answered();}
      catch(error){
        // Whoever goes on here may be somebody else by now.
        if(lost.aborted)return;
        const why=halt.aborted?STOPPED:reasonOf(error),unasked=howToGiveBack(error)==='later';if(!halt.aborted)report(`Saying what ${id} comes down to came to nothing: ${why}`);
        await port.conclude(context,task,{row:null,notes:[notConcluded(id,`没写成，下一圈再写：${why}`,null)],unasked},halt.aborted);
        if(halt.aborted)return;if(unasked){rest();return;}
      }
    }
  }
  async function run(scope:Scope):Promise<void>{
    if(stopping.signal.aborted)return;
    const key=keyOf(scope),context=contextOf(scope);
    // Whatever is handed in during a pause is tried at once. That it fails as well is no news, so the pause stays what it was.
    let resting=(pauses.get(key)?.until??0)>realNow();const answered=()=>{resting=false;pauses.delete(key);};
    const rest=()=>{if(resting)return;resting=true;const failures=(pauses.get(key)?.failures??0)+1;pauses.set(key,{failures,until:realNow()+RETRY_MINUTES[Math.min(failures,RETRY_MINUTES.length)-1]!*MINUTE});};
    // Said before anybody looks for what was left lying, or it would be taken for the part that killed its process.
    const late=owed.get(key);if(late){await port.giveBack(context,late,'later',LOST);owed.delete(key);}
    await port.alone(scope,async(lost,look)=>{
      const halt=AbortSignal.any([stopping.signal,lost]);
      const giveBack=async(task:DigestTask,why:GiveBack,reason:string,options?:{endRound:boolean})=>port.giveBack(context,task,why,reason,options).catch((error:unknown)=>{owed.set(key,task);throw error;});
      const next=async()=>{if(halt.aborted)return null;await sayWhatItComesTo(context,halt,lost,{answered,rest});return lost.aborted?null:port.next(context);};
      for(let task=await next();task;task=await next()){
        let doing=`Digesting ${task.job}, part ${task.part},`;
        try{const at={...writer,scope,purpose:task.purpose},asked=modelsFor(scope,task,halt),{last,submissions,notes,unknowns,unfinished}=await work(at,task,asked);
          lost.throwIfAborted();
          const toFill=await port.finish(at,task,{last,submissions,unfinished,notes:[...notes,...unknowns.map(({text,claim})=>({kind:'unknown' as const,text,detail:{claim}}))]});
          if(toFill){doing=`Placing the arrows of ${task.job}`;const codeIn=(error:unknown,among:(code:string)=>boolean)=>error instanceof KnowledgeError&&among(error.code);
            // A call that this service broke off itself says nothing of what was asked.
            const placed=await placeArrows({writer:at,reviewer,models:asked,toFill,unusable:error=>codeIn(error,isOfNoUse),silent:error=>!halt.aborted&&codeIn(error,isNoAnswer)});lost.throwIfAborted();await port.place(at,task,placed);}
          answered();
        }catch(error){
          const why=howToGiveBack(error);
          // When the whole ledger went down, the work may hear of it before the connection that keeps others out does.
          if(why==='again'&&!halt.aborted)await look();
          // Told to stop, or no longer alone: the round stays open, and whoever looks next goes on with it.
          if(halt.aborted){await giveBack(task,'later',lost.aborted?LOST:STOPPED);return;}
          report(`${doing} came to nothing (${why}): ${reasonOf(error)}`);
          await giveBack(task,why,reasonOf(error),{endRound:why==='later'});
          if(why==='later'){rest();return;}
        }
        // One part each, then the next space has its turn.
        if(inLine.length){again.add(key);return;}
      }
    });
  }
  /** Returns at once. Whatever arrives while the space is being worked in is looked at before that ends. */
  function wake(scope:Scope):void{
    const key=keyOf(scope);if(stopping.signal.aborted)return;woken.set(key,(woken.get(key)??0)+1);
    if(working.has(key)){again.add(key);return;}
    working.set(key,(async()=>{do{again.delete(key);await inTurn(()=>run(scope)).catch(error=>report(`The round in ${scope.spaceId} broke off: ${reasonOf(error)}`));}while(again.has(key)&&!stopping.signal.aborted);})()
      .finally(()=>{working.delete(key);}));
  }
  async function tick():Promise<void>{
    for(const scope of scopes){if(stopping.signal.aborted)return;
      const key=keyOf(scope),before=woken.get(key);if(working.has(key)||(pauses.get(key)?.until??0)>realNow())continue;
      // What came in while the ledger was asked has woken it already. Once more would try again at once what has just failed, or cut a pause short.
      if((await port.open(scope)||await port.openToConclude(contextOf(scope)))&&woken.get(key)===before)wake(scope);}
  }
  const idle=async()=>{while(working.size)await Promise.all(working.values());};
  return {
    /** Where the writer is not at home nobody would ever do the job, so there is none and the source is only kept. */
    onStored:(async(context,stored)=>{if(!served.has(keyOf(context.scope)))return null;const job=await port.enqueue(context,stored);wake(context.scope);return job;}) satisfies OnStored,
    /** Goes on with whatever is open or waiting and fits into the day. To be called at the start and every few minutes. */
    tick,
    /** Resolves once nothing is being worked on. */
    idle,
    async stop(){stopping.abort();await idle();},
  };
}
export type RoundRunner=ReturnType<typeof createRoundRunner>;

export function createRoundReader(options:{port:Pick<RoundPort,'rounds'>;rules?:Rules}){
  const {port,rules=DEFAULT_RULES}=options;
  return async(context:CapabilityContext,request:Request):Promise<Result>=>{authorizeCapability(context,'rounds:read');return {...await port.rounds(context,request),limits:rules.limits};};
}
