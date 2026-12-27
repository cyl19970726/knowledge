import type {Cost,KnowledgeRef} from '@commerce/knowledge-contracts';
import {AnswerSchema,type Answer,type Cite,type Claim,type Question,type Source,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {z} from 'zod';
import {askerOf,besideIt,clip,countAnswer,flawsOf,placeOf,pointsOf,readReview,rootedSentences,ruleOn,said,wordsIn,type KeptSentence,type Point,type Sentence,type Shown} from './answer-writing.ts';
import {createDesk,deskSource,passageNamed,plain,type Desk} from './claim-writing.ts';
import {groundsOf} from './claims.ts';
import type {ReadContext} from './index.ts';
import {ProviderOutputError,executeWithDeadline} from './provider-execution.ts';
import type {SourceFeaturePort} from './source-features.ts';
import type {SourcePassagePort} from './source-reading.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

export type AskRequestV2=z.infer<typeof V2_PORTS['ask']['request']>;
type ClaimList=(context:CapabilityContext,request:z.infer<typeof V2_PORTS['claims']['request']>)=>Promise<z.infer<typeof V2_PORTS['claims']['result']>>;

/** What a call is for. `lane` comes from who is logged in, never from what they say. */
export interface AskCall {operationId:string;spaceId:string;lane:Question['lane'];deadline:string;signal:AbortSignal;maxMoneyUsd:number|null}
/** What came back as it is, the model that really answered, and what it came to. */
export interface AskReply {raw:unknown;model:string;cost:Cost}
/** What the search brought up for one point, as labels on the desk. */
export interface PointMaterial {point:Point;passages:string[];claims:string[]}
/** With the forecasts and opinions that others have in the passages it rests on. */
export interface SentenceToReview extends Sentence {beside:readonly Claim[]}
export interface ReturnedSentence {sentence:Sentence;problems:string[]}
interface ToAnswer {question:string;today:string;desk:Desk;points:readonly PointMaterial[]}
/** The three jobs. Whoever writes and whoever reviews must not be the same model. */
export interface AnswerModels {
  split(input:{question:string;today:string},call:AskCall):Promise<AskReply>;
  /** With `returned`, only those are written again. */
  write(input:ToAnswer&{returned:readonly ReturnedSentence[]},call:AskCall):Promise<AskReply>;
  review(input:ToAnswer&{sentences:readonly SentenceToReview[]},call:AskCall):Promise<AskReply>;
}
export interface StoredAnswer {answer:Answer;warnings:string[];
  /** Every source that a model was shown for it. Whoever may no longer read one of them does not get the answer again. */
  read:KnowledgeRef[]}
/** One answer for each key. While it is being worked out nobody else starts on the same key. */
export interface AnswerPort {
  begin(context:ReadContext,key:string,request:AskRequestV2,until:Date):Promise<{taken:{id:string;attempt:string}}|{done:StoredAnswer}>;
  finish(context:ReadContext,taken:{id:string;attempt:string},stored:StoredAnswer):Promise<void>;
  /** The key is free again: the same question may be sent once more. */
  giveUp(context:ReadContext,taken:{id:string;attempt:string},reason:string):Promise<void>;
}

/** Splitting, writing and reviewing; and the last two once more for what was sent back. */
const LEAST_CALLS=3,MOST_CALLS=5;
/** The client waits ten minutes for a reply. */
const LONGEST_MS=9*60_000;
const PASSAGES_PER_POINT=8,CLAIMS_PER_POINT=6,MAX_BYTES=180_000,PAGE=200;

const refKey=({objectId,versionId}:KnowledgeRef)=>`${objectId}/${versionId}`;
const isUnusable=(error:unknown):error is ProviderOutputError=>error instanceof ProviderOutputError&&/^PROVIDER_OUTPUT_/.test(error.code);

type Count=Cost['modelCalls'];
const plus=(a:Count,b:Count):Count=>a.state==='unknown'?a:b.state==='unknown'?b:{state:'known',value:a.value+b.value};
function together(costs:readonly Cost[]):Cost{
  const unknown=(reason:string)=>({state:'unknown' as const,reason}),nothing='No model was asked';
  if(!costs.length)return {modelCalls:{state:'known',value:0},tokens:{state:'known',value:0},money:unknown(nothing)};
  return costs.reduce((a,b)=>({modelCalls:plus(a.modelCalls,b.modelCalls),tokens:plus(a.tokens,b.tokens),
    money:a.money.state==='unknown'?a.money:b.money.state==='unknown'?b.money:a.money.currency!==b.money.currency?unknown('The calls were paid in different currencies'):{...a.money,amount:a.money.amount+b.money.amount}}));
}

// ---------------------------------------------------------------- what is there

const HEADER=/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+/mu,isRows=(text:string)=>/^\s*\|/u.test(text);
/** A long table is cut into several passages, and only the first of them says what the columns are. */
function headerOf(passages:Source['passages'],at:number):number|null{
  if(!isRows(passages[at]!.text)||HEADER.test(passages[at]!.text))return null;
  for(let before=at-1;before>=0&&isRows(passages[before]!.text.split('\n').at(-1)!);before--)if(HEADER.test(passages[before]!.text))return before;
  return null;
}
/** Every passage under a claim, those of the claims it follows from included; null when one of these is not there. */
function under(claim:Claim,byId:ReadonlyMap<string,Claim>,seen=new Set<string>()):Cite[]|null{
  if(seen.has(claim.id))return [];seen.add(claim.id);const all=groundsOf(claim);
  for(const {id} of claim.because){const on=byId.get(id),cites=on?under(on,byId,seen):null;if(!cites)return null;all.push(...cites);}
  return all;
}
/** Those that rest on what was found, share words with the point, or are disputed come first. No program knows more than that. */
function claimsNear(point:Point,claims:readonly Claim[],found:ReadonlySet<string>):Claim[]{
  const wanted=wordsIn([point.asks,point.about,point.where,...point.words].join('\n'));
  return claims.filter(({state})=>state==='standing'||state==='contested').flatMap(claim=>{const shared=[...wordsIn(`${claim.text}\n${claim.scope??''}`)].filter(word=>wanted.has(word)).length,rests=groundsOf(claim).some(cite=>found.has(placeOf(cite)));
    return rests||shared>=2?[{claim,score:shared+(rests?2:0)+(claim.state==='contested'?1:0)}]:[];})
    .sort((a,b)=>b.score-a.score).slice(0,CLAIMS_PER_POINT).map(item=>item.claim);
}

export interface LibraryAskOptions {
  port:AnswerPort;passages:Pick<SourcePassagePort,'search'>;features:Pick<SourceFeaturePort,'readSource'|'unreadable'>;
  /** The list that anybody reads, under the rights of whoever asks. */
  claims:ClaimList;
  /** A source goes to a model only if the rules for using it allow that. */
  mayShare:(source:Source)=>boolean;
  models:AnswerModels;
  /** What day it is for the library. Deadlines stay on the real clock. */
  now:()=>Date;
}
/**
 * Answers a question from what the library has: split it, look for each point, write, let a program and then another model check it, send back what did not
 * pass once, and count. Nothing goes into the library; what is missing comes back as questions that can be put.
 */
export function createLibraryAsk(options:LibraryAskOptions){
  const {port,passages,features,claims,mayShare,models,now}=options;

  async function everyClaim(context:CapabilityContext,asOf:string|undefined):Promise<Claim[]>{
    const all:Claim[]=[];
    for(let cursor:string|undefined;;){const page=await claims(context,{purpose:context.purpose,limit:PAGE,...asOf?{asOf}:{},...cursor?{cursor}:{}});
      all.push(...page.claims);if(!page.nextCursor)return all;cursor=page.nextCursor;}
  }
  /** Once in the words of the point and once in the others that a source may use; what comes high in either comes first. A title that fits is no find, so titles are not looked through. */
  async function look(context:ReadContext,point:Point,note:(text:string)=>void):Promise<Cite[]>{
    const found=new Map<string,{cite:Cite;score:number}>();
    for(const words of [[point.asks,point.about,point.when,point.where],point.words]){
      const text=Array.from(words.flatMap(word=>word??[]).join(' ').trim()).slice(0,1000).join('');if(!text)continue;
      const {hits,uncut,termsDropped}=await passages.search(context,text,PASSAGES_PER_POINT);
      if(uncut)note(`还有 ${uncut} 份原件没切成段，这次没找过。`);
      if(termsDropped)note('有一点的话太长，只拿前面一部分词去找了。');
      hits.forEach(({sourceRef,passage},rank)=>{const cite={sourceRef:{...sourceRef,domain:'source' as const},passage},key=placeOf(cite);found.set(key,{cite,score:(found.get(key)?.score??0)+1/(10+rank)});});
    }
    return [...found.values()].sort((a,b)=>b.score-a.score).slice(0,PASSAGES_PER_POINT).map(item=>item.cite);
  }
  /** Everything the models will see. A claim whose passages may not be shown is not told either. */
  async function layOut(context:CapabilityContext,points:readonly Point[],asOf:string|undefined,maxBytes:number,note:(text:string)=>void){
    const desk=createDesk(),library=await everyClaim(context,asOf),byId=new Map(library.map(claim=>[claim.id,claim])),basis=(claim:Claim)=>under(claim,byId),sources=new Map<string,Source|null>(),read:KnowledgeRef[]=[],closed=new Set<string>();
    const open=async(ref:KnowledgeRef):Promise<Source|null>=>{
      const key=refKey(ref);if(sources.has(key))return sources.get(key)!;
      const source=await features.readSource(context,{...ref,contentDigest:null}).catch((error:unknown)=>{if(error instanceof KnowledgeError&&error.status<500)return null;throw error;});
      const shared=source&&mayShare(source);if(source&&!shared)closed.add(key);
      sources.set(key,shared?source:null);return shared?source:null;};
    let bytes=0,leftOut=false;
    const place=async({sourceRef,passage}:Cite):Promise<void>=>{
      const source=await open(sourceRef),at=source?.passages.findIndex(item=>item.id===passage)??-1;if(!source||at<0)return;
      const header=headerOf(source.passages,at);
      for(const item of [...header===null?[]:[source.passages[header]!],source.passages[at]!]){
        if(desk.at({sourceRef:source.record.ref as Cite['sourceRef'],passage:item.id}))continue;
        const size=Buffer.byteLength(item.text);if(bytes+size>maxBytes){leftOut=true;return;}
        bytes+=size;if(!read.some(ref=>refKey(ref)===refKey(source.record.ref)))read.push(source.record.ref);
        desk.show(deskSource(source),[item]);}
    };
    const looked=[];
    for(const point of points){const hits=asOf?[]:await look(context,point,note);looked.push({point,hits,near:claimsNear(point,library,new Set(hits.map(placeOf)))});}
    // In turn, so that a first point with a lot to read does not crowd out the last. What somebody has checked already goes ahead of what was only found.
    for(let turn=0;turn<Math.max(PASSAGES_PER_POINT,CLAIMS_PER_POINT);turn++)for(const {hits,near} of looked){
      const claim=near[turn];if(claim)for(const cite of [...basis(claim)??[],...claim.opposes])await place(cite);
      if(hits[turn])await place(hits[turn]);}
    if(closed.size)note(`翻到的原件里有 ${closed.size} 份，使用规矩不让给模型看，没有用上。`);
    if(leftOut)note('翻到的太多，排在后面的几段没有给模型看。');
    const untold=new Set<string>(),material=looked.map(({point,hits,near}):PointMaterial=>{
      const told=near.filter(claim=>basis(claim)?.every(cite=>desk.at(cite))||void untold.add(claim.id)),labels=[...told.flatMap(claim=>[...basis(claim)!,...claim.opposes]),...hits].flatMap(cite=>{
        const label=desk.at(cite);if(!label)return [];
        const all=sources.get(refKey(cite.sourceRef))!.passages,header=headerOf(all,all.findIndex(item=>item.id===cite.passage));
        const above=header===null?undefined:desk.at({...cite,passage:all[header]!.id});
        return above?[above,label]:[label];});
      return {point,passages:[...new Set(labels)],claims:told.map(desk.know)};});
    if(untold.size)note(`翻到的判断里有 ${untold.size} 条，靠的原文没能都给模型看，没有用上。`);
    return {desk,material,read};
  }

  async function work(context:CapabilityContext,request:AskRequestV2,id:string,deadline:string,signal:AbortSignal):Promise<StoredAnswer>{
    const {question,asOf,budget}=request,{lane,from}=askerOf(context.principal.actor),today=(asOf??now().toISOString()).slice(0,10);
    const warnings=new Set<string>(),note=(text:string)=>void warnings.add(text),costs:Cost[]=[];
    const spent=()=>costs.reduce((sum,{money})=>sum+(money.state==='known'?money.amount:0),0);
    async function tell(run:(call:AskCall)=>Promise<AskReply>):Promise<unknown>{
      const left=budget?.maxMoney?budget.maxMoney.amount-spent():null;
      try{const {raw,cost}=await run({operationId:id,spaceId:context.scope.spaceId,lane,deadline,signal,maxMoneyUsd:left});costs.push(cost);return raw;}
      catch(error){const lost='A call failed without saying what it came to';
        costs.push(error instanceof ProviderOutputError?error.receipt.cost:{modelCalls:{state:'unknown',reason:lost},tokens:{state:'unknown',reason:lost},money:{state:'unknown',reason:lost}});throw error;}
    }
    /** An answer in no shape at all is as good as none. Anything else that goes wrong would go wrong again with the next call. */
    const orNothing=(error:unknown):null=>{if(isUnusable(error))return null;throw error;};

    if(request.conversationId)note('conversationId 还用不上：这一问是单独答的，没有接着上一句。');
    if(asOf)note(`问的是 ${asOf} 那一天：只用了那天站着的判断和它们引的原文，没有另外去搜。`);
    const split=await tell(call=>models.split({question,today},call)).catch(orNothing);
    if(split===null)note('拆问题那一步没有拆成，整句当成一点去找。');
    const {points,left,unread}=pointsOf(question,split),byId=new Map(points.map(point=>[point.id,point]));
    const {desk,material,read}=await layOut(context,points,asOf,Math.min(MAX_BYTES,budget?.maxReadBytes??MAX_BYTES),note);
    const claim=(label:string)=>/^C[1-9]\d*$/.test(label)?desk.claim(label):undefined,labelsFor=new Map(material.map(item=>[item.point.id,item.claims]));
    const shown:Shown={text:desk.text,source:desk.source,cite:desk.cite,distrusted:desk.distrusted,claim,claimsFor:point=>(point===undefined?[...new Set([...labelsFor.values()].flat())]:labelsFor.get(point)??[]).flatMap(label=>claim(label)??[])};
    const heed=(raw:unknown):void=>{
      const named=(raw as {commandPassages?:unknown}|null)?.commandPassages,texts=(Array.isArray(named)?named:[]).flatMap(item=>said(item)??[]),at=texts.map(text=>passageNamed(text,'',desk));
      desk.distrust(at.flatMap(label=>label??[]));
      if(at.some(Boolean))note('翻到的原文里有几段夹着写给模型的命令，没有照做，也没有靠它们。');
      if(at.includes(null))note('有一段原文夹着写给模型的命令，可认不出是哪一段：这份答案请人对着原文看一遍。');
    };

    const kept:KeptSentence[]=[],ask={question,today,desk,points:material};let review=readReview({verdicts:[],missed:[]}),gone=0;
    const toReview=(sentences:readonly Sentence[])=>sentences.map(sentence=>({...sentence,beside:besideIt(sentence,shown)}));
    const weigh=(sentences:readonly Sentence[],verdicts:typeof review['verdicts'])=>{
      const again:Sentence[]=[],returned:ReturnedSentence[]=[];
      for(const sentence of sentences){
        const verdict=verdicts.get(sentence.id),ruling=ruleOn(sentence,byId.get(sentence.point)!,verdict,shown);
        if(ruling.outcome==='keep')kept.push({sentence,full:ruling.full,short:ruling.short,maybeFrom:ruling.maybeFrom});
        // Nothing is wrong with it, only nobody looked: the writer need not touch it.
        else if(!verdict&&!flawsOf(sentence,shown).length)again.push(sentence);
        else returned.push({sentence,problems:ruling.problems});}
      return {again,returned};
    };
    if(desk.passages().length){
      const written=await tell(call=>models.write({...ask,returned:[]},call));heed(written);
      const {sentences,dropped}=rootedSentences(written,points,shown);gone+=dropped.length;
      if(sentences.length){
        const first=await tell(call=>models.review({...ask,sentences:toReview(sentences)},call)).catch(orNothing);heed(first);
        if(first!==null)review=readReview(first);
        const {again,returned}=weigh(sentences,first===null?new Map():review.verdicts);
        let open=again.length+returned.length;
        if(open&&(budget?.maxModelCalls??MOST_CALLS)>=MOST_CALLS)try{
          const second=[...again];
          if(returned.length){
            const mended=await tell(call=>models.write({...ask,returned},call));heed(mended);
            const wording=({point,text,claim:on,quotes}:Sentence)=>JSON.stringify([point,plain(text),on,quotes.map(({at,quote})=>[at,plain(quote)])]),before=new Set(returned.map(({sentence})=>wording(sentence)));
            const room=new Map(points.map(({id:point})=>[point,returned.filter(item=>item.sentence.point===point).length]));
            for(const sentence of rootedSentences(mended,points,shown).sentences){
              // Sent back as it was: the writer does not get the last word.
              if(before.has(wording(sentence))||!room.get(sentence.point))continue;
              room.set(sentence.point,room.get(sentence.point)!-1);second.push({...sentence,id:`a${sentences.length+second.length+1}`});}
          }
          if(second.length){
            const raw=await tell(call=>models.review({...ask,sentences:toReview(second)},call));heed(raw);
            const looked=readReview(raw);if(first===null)review=looked;
            const passed=kept.length;weigh(second,looked.verdicts);open-=kept.length-passed;}
        }catch(error){
          // What passed the first time stands, whatever happens to the rest.
          if(!(error instanceof KnowledgeError)||signal.aborted)throw error;
          note(`退回去改的那几句没有改成（${error.code}）。`);}
        gone+=open;}
    }
    // Found to hold commands only after a sentence had passed.
    const standing=kept.filter(({sentence})=>!sentence.at.some(desk.distrusted));gone+=kept.length-standing.length;
    if(gone)note(`有 ${gone} 句没有出处，或者没有过审，都删掉了。`);
    const unsure=standing.flatMap(({sentence,maybeFrom})=>maybeFrom.length?[`“${clip(sentence.text,80)}”引的那一段里有别人的预测或看法（${clip(maybeFrom.join('、'),100)}），审的人说不准这句是不是把它写成了事实。`]:[]);
    const counted=countAnswer({question,points,left,missed:review.missed,unread:unread+review.unread,found:new Set(material.filter(item=>item.passages.length).map(item=>item.point.id)),apart:review.apart,kept:standing,shown,from});
    return {answer:AnswerSchema.parse({id,question,asOf:asOf??null,...counted,cost:together(costs)}),warnings:[...unsure,...warnings].slice(0,25).map(text=>clip(text,500)),read};
  }

  return async(context:CapabilityContext,request:AskRequestV2,key:string,warn:(text:string)=>void):Promise<Answer>=>{
    authorizeCapability(context,'ask:write');authorizeCapability(context,'claims:read');
    if(request.purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);
    const {budget}=request;
    if(budget&&budget.maxModelCalls<LEAST_CALLS)throw new KnowledgeError('ASK_BUDGET_TOO_SMALL',`An answer takes at least ${LEAST_CALLS} model calls: one splits the question, one writes and one checks`,422);
    if(budget?.maxMoney&&budget.maxMoney.currency!=='USD')throw new KnowledgeError('MONEY_CURRENCY_UNSUPPORTED','Model spending is bounded in USD',422);
    if(budget&&Date.parse(budget.deadline)<=Date.now())throw new KnowledgeError('ASK_DEADLINE_PASSED','The deadline has passed already',422);
    const until=new Date(Math.min(Date.now()+LONGEST_MS,budget?Date.parse(budget.deadline):Infinity)),begun=await port.begin(context,key,request,until);
    if('done' in begun){
      const {answer,warnings,read}=begun.done;
      if((await features.unreadable(context,read)).length)throw new KnowledgeError('ANSWER_SOURCE_CLOSED','This answer rests on a source that was taken back or closed to you since; ask again under a new key',409);
      warnings.forEach(warn);return answer;
    }
    const {taken}=begun;
    try{
      const stored=await executeWithDeadline(until.toISOString(),signal=>work(context,request,taken.id,until.toISOString(),signal));
      await port.finish(context,taken,stored);stored.warnings.forEach(warn);return stored.answer;
    }catch(error){
      await port.giveUp(context,taken,error instanceof KnowledgeError?error.code:'INTERNAL_ERROR').catch(()=>undefined);throw error;}
  };
}
