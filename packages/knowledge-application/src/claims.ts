import {z} from 'zod';
import {ActorSchema,ClaimDraftSchema,ClaimSchema,DEFAULT_RULES,claimsToReview,confidenceOf,driveIsBacked,independentCounter,latestSame,nameKey,saysTheSame,saysTheSameAgainstMore,saysTheSameWithLess,
  type Actor,type Cite,type Claim,type ClaimDraft,type ClaimRef,type CountedSource,type HeardFrom,type Passage,type Rules,type SourceFeatures,type StateChange,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {KnowledgeRef,Scope} from '@commerce/knowledge-contracts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

type PortTypes=typeof V2_PORTS;
type Request<N extends keyof PortTypes>=z.infer<PortTypes[N]['request']>;
type Result<N extends keyof PortTypes>=z.infer<PortTypes[N]['result']>;
type SourceKey=Pick<KnowledgeRef,'objectId'|'versionId'>;

const SubmissionSchema=z.strictObject({draft:ClaimDraftSchema,searchedAgainst:ClaimSchema.shape.searchedAgainst,reviewedBy:ActorSchema});
/** What goes through the gate: the writer's words, the search for the opposite, and whoever checked them. All of it is frozen once published. */
export type ClaimSubmission=z.infer<typeof SubmissionSchema>;
export type ClaimOutcome='withdrawn'|'came_true'|'came_false';
/** `publishedAt` is also the last time anybody looked at these words: looking again means publishing a new version. */
export interface LedgerClaim {claim:Claim;publishedAt:string}
/** One claim after a change, the state it was in before, and what caused it. Null for `from` means that the claim is new. */
export interface ClaimMove {claim:Claim;from:Claim['state']|null;because:StateChange['because']}
/** A source as a program counts it: where each passage leads. The words are only there to compare copies, and empty in a source that has none. */
export interface CountableSource {ref:KnowledgeRef;revoked:boolean;features:SourceFeatures;passages:readonly Pick<Passage,'id'|'text'|'heardFrom'>[]}
/** Sources by exact version, and all that was published here under one of these names. Every copy of any of them comes along, also what was handed over before. */
export interface SourceWant {versions:readonly SourceKey[];publishers:readonly string[]}
/**
 * All a write works from. `claims` is every version in the space, oldest first. It is read whole on each write: made for some thousands of claims,
 * and for far more than that this has to be cut up first.
 */
export interface ClaimLedger {claims:readonly LedgerClaim[];aliases:ReadonlyMap<string,string>;
  /** Every name that a source here was published under. */
  publishers:readonly string[];rules:Rules;now:Date;sources:(want:SourceWant)=>Promise<CountableSource[]>}
export interface ClaimPort {
  publish(context:ReadContext,submission:ClaimSubmission,rules:Rules):Promise<Claim>;
  /** Only the claims that came out differently. */
  restate(context:ReadContext,rules:Rules):Promise<Claim[]>;
  settle(context:ReadContext,claim:ClaimRef,to:ClaimOutcome,by:Actor):Promise<Claim>;
  claims(context:ReadContext,request:Omit<Request<'claims'>,'purpose'>):Promise<Result<'claims'>>;
  changes(context:ReadContext,request:Omit<Request<'changes'>,'purpose'>):Promise<Result<'changes'>>;
}

/** What the other ports ask the ledger, under the rights of whoever asks them. */
export interface ClaimLookup {
  /** Null for a claim that is not there, or that this reader gets nothing of. */
  find(context:ReadContext,ref:ClaimRef):Promise<{text:string}|null>;
  /** By passage of this exact version, the claims it supports, without those replaced or withdrawn. */
  leaningOn(context:ReadContext,sourceRef:KnowledgeRef):Promise<ReadonlyMap<string,readonly ClaimRef[]>>;
}

const DAY=86_400_000;
/** The contract's ceiling for `independent`. */
const MAX_INDEPENDENT=1000;
function refuse(code:string,message:string,status=422):never{throw new KnowledgeError(code,message,status);}
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
const refOf=({id,version}:ClaimRef):ClaimRef=>({id,version});
const sourceKey=({objectId,versionId}:SourceKey)=>`${objectId}/${versionId}`;
const citeKey=({sourceRef,passage}:Cite)=>`${sourceKey(sourceRef)}/${passage}`;
const inForce=({state}:Pick<Claim,'state'>)=>state==='standing'||state==='contested'||state==='needs_review';
/** What a claim falls with: the passages that support it and, for a view, the one where it was said. */
const groundsOf=(claim:ClaimDraft):Cite[]=>[...claim.supports,...claim.view?[claim.view.saidIn]:[]];
function groupBy<T>(items:Iterable<T>,key:(item:T)=>string):Map<string,T[]>{
  const groups=new Map<string,T[]>();
  for(const item of items){const group=groups.get(key(item));if(group)group.push(item);else groups.set(key(item),[item]);}
  return groups;
}
/** A new version keeps its id, so the versions of one claim are all that `latestSame` has to see. */
function versionsOf(claims:readonly Claim[]){
  const byId=groupBy(claims,claim=>claim.id),versions=(ref:ClaimRef)=>byId.get(ref.id)??[];
  return {find:(ref:ClaimRef)=>versions(ref).find(claim=>claim.version===ref.version),latest:(ref:ClaimRef)=>latestSame(ref,versions(ref))};
}
/** Every claim under this one, all the way down, each as its latest version that says the same. */
function below(claim:Pick<Claim,'because'>,latest:(ref:ClaimRef)=>Claim|null):Claim[]{
  const found=new Map<string,Claim>(),queue=[...claim.because];
  for(const ref of queue){const next=latest(ref);if(next&&!found.has(keyOf(next))){found.set(keyOf(next),next);queue.push(...next.because);}}
  return [...found.values()];
}

/** Every name of a page leads to that page, however it is written, and a name that two pages share leads to neither. */
export function aliasesOf(pages:readonly {objectId:string;names:readonly string[]}[]):Map<string,string>{
  const owners=new Map<string,Set<string>>();
  for(const {objectId,names} of pages)for(const name of names.map(nameKey))owners.set(name,(owners.get(name)??new Set()).add(objectId));
  return new Map([...owners].flatMap(([name,ids])=>ids.size===1?[[name,[...ids][0]!] as const]:[]));
}
/**
 * All that `countIndependent` may look at for these passages: the cited sources, every copy of them, and hop by hop wherever a passage may lead,
 * which is a source that is pointed at or all that a named speaker published. Too much changes no count, too little makes one too high. A source that
 * was taken back is fetched, so that the gate can say so, but it leads nowhere and counts for nothing.
 */
async function gatherSources(cites:readonly Cite[],{aliases,publishers,sources:fetch}:Pick<ClaimLedger,'aliases'|'publishers'|'sources'>){
  const pages=new Map([...aliases].map(([name,page])=>[nameKey(name),page])),placeOf=(name:string)=>pages.get(nameKey(name))??nameKey(name),names=groupBy(publishers,placeOf);
  const placeFrom=(from:HeardFrom)=>'sourceRef' in from?sourceKey(from.sourceRef):'pageRef' in from?from.pageRef.objectId:placeOf(from.name);
  const found=new Map<string,CountableSource>(),copies=new Map<string,CountableSource[]>(),published=new Map<string,CountableSource[]>(),seen=new Set<string>();
  const add=(group:Map<string,CountableSource[]>,key:string,source:CountableSource)=>{const held=group.get(key);if(held)held.push(source);else group.set(key,[source]);};
  /** Copies come along with whatever is asked for, so what is here is here with all of them. */
  async function take(versions:readonly SourceKey[],publishers:readonly string[]){
    const wanted=[...new Map(versions.map(ref=>[sourceKey(ref),ref])).values()].filter(ref=>!found.has(sourceKey(ref)));
    for(const source of wanted.length||publishers.length?await fetch({versions:wanted,publishers}):[]){
      if(found.has(sourceKey(source.ref)))continue;
      found.set(sourceKey(source.ref),source);if(source.revoked)continue;
      const {fingerprint,publisher}=source.features;
      add(copies,fingerprint,source);if(publisher!==null)add(published,placeOf(publisher),source);
    }
  }
  const copiesOf=(source:CountableSource)=>copies.get(source.features.fingerprint)??[];
  const live=(ref:SourceKey)=>{const source=found.get(sourceKey(ref));return source&&!source.revoked?copiesOf(source):[];};
  const heardIn=(sources:readonly CountableSource[])=>sources.flatMap(source=>source.passages.flatMap(({heardFrom})=>heardFrom??[]));
  /** A passage says itself where it leads, unless it does not know or a copy may tell otherwise: then it may be anyone who is named in the text. */
  function leadsOf({sourceRef,passage}:Cite):HeardFrom[]{
    const text=live(sourceRef),said=text.length===1?text[0]!.passages.find(item=>item.id===passage)?.heardFrom:null;
    return said?[said]:heardIn(text);
  }
  /** Whoever has words of their own here is not followed any further. */
  const speaksHere=(place:string)=>(published.get(place)??[]).some(source=>copiesOf(source).length===1&&heardIn([source]).some(from=>placeFrom(from)===place));
  await take(cites.map(cite=>cite.sourceRef),[]);
  for(let ahead=cites.flatMap(leadsOf);ahead.length;){
    const next=[...new Map(ahead.map(from=>[placeFrom(from),from]))].filter(([place])=>!seen.has(place));
    await take(next.flatMap(([,from])=>'sourceRef' in from?[from.sourceRef]:[]),next.flatMap(([place,from])=>'sourceRef' in from?[]:names.get(place)??[]));
    ahead=next.flatMap(([place,from])=>{seen.add(place);
      return 'sourceRef' in from?heardIn(live(from.sourceRef)):speaksHere(place)?[]:heardIn((published.get(place)??[]).flatMap(copiesOf));});
  }
  // It reads no more of a record than the ref, and no more was fetched.
  const count=independentCounter([...copies.values()].flat().map(({ref,features,passages})=>({record:{ref},features,passages}) as unknown as CountedSource),aliases);
  return {
    source:(ref:SourceKey)=>found.get(sourceKey(ref)),
    count:(cited:readonly Cite[])=>count(cited.filter(cite=>!found.get(sourceKey(cite.sourceRef))?.revoked)),
  };
}
/** Works out what is never frozen, for any claim on the ledger or about to be. */
async function weigher(ledger:ClaimLedger,cites:readonly Cite[]){
  const {latest}=versionsOf(ledger.claims.map(item=>item.claim)),publishedAt=new Map(ledger.claims.map(item=>[keyOf(item.claim),item.publishedAt]));
  const sources=await gatherSources(cites,ledger),known=new Map<string,Pick<Claim,'independent'|'confidence'>>();
  const expired=(claim:ClaimRef)=>ledger.now.getTime()-Date.parse(publishedAt.get(keyOf(claim))??ledger.now.toISOString())>ledger.rules.reviewAfterDays*DAY;
  function weigh(claim:Claim):Pick<Claim,'independent'|'confidence'>{
    const done=known.get(keyOf(claim));if(done)return done;
    const reasoned=claim.kind==='explanation'||claim.kind==='forecast';
    const {independent,traced,firstHand}=sources.count([claim,...reasoned?below(claim,latest):[]].flatMap(item=>item.supports));
    // A claim only leans on earlier ones, so this comes to an end. One that is settled keeps the confidence it had.
    const confidenceUnder=(ref:ClaimRef)=>{const on=latest(ref);return on&&(inForce(on)?weigh(on):on).confidence;};
    const weight={independent:Math.min(independent,MAX_INDEPENDENT),confidence:claim.kind==='forecast'||claim.kind==='view'?null:confidenceOf({traced,firstHand,
      opposition:claim.opposes.length?'noted':'none',rivalsAgree:false,expired:expired(claim),searchedAgainst:claim.searchedAgainst!==null,
      leansOn:claim.kind==='explanation'?claim.because.map(confidenceUnder):[]},ledger.rules.confidence)};
    known.set(keyOf(claim),weight);return weight;
  }
  return {source:sources.source,expired,weigh};
}
/** Names the nearest claim that no longer holds this one up, or nothing if all of them do. Followed one by one they lead to the first that fell. */
function fallenUnder(claims:readonly Claim[]):(claim:Claim)=>{claim:ClaimRef}|undefined{
  const {latest}=versionsOf(claims),marked=new Set(claimsToReview(claims).map(keyOf));
  const holds=(on:Claim|null)=>on!==null&&!marked.has(keyOf(on))&&(inForce(on)||on.state==='came_true');
  return claim=>{const ref=marked.has(keyOf(claim))?claim.because.find(item=>!holds(latest(item))):undefined;return ref&&{claim:refOf(latest(ref)??ref)};};
}
/** The moves themselves, then every claim above that has to be looked at again because of them. */
function withReviews(before:readonly Claim[],moves:readonly ClaimMove[]):ClaimMove[]{
  const claims=[...new Map([...before,...moves.map(move=>move.claim)].map(claim=>[keyOf(claim),claim])).values()],fallen=fallenUnder(claims);
  return [...moves,...claims.flatMap((claim):ClaimMove[]=>{const because=fallen(claim);
    return because&&claim.state!=='needs_review'?[{claim:{...claim,state:'needs_review'},from:claim.state,because}]:[];})];
}

/** The gate, then the ledger as it stands with the new claim in it. Every refusal has its own code, so that the writer can be told what to mend. */
export async function publishClaim({draft,searchedAgainst,reviewedBy}:ClaimSubmission,scope:Scope,ledger:ClaimLedger,made:ClaimRef):Promise<ClaimMove[]>{
  if(reviewedBy.principalId===draft.proposedBy.principalId)refuse('CLAIM_SELF_REVIEWED','Whoever wrote a claim cannot be the one who checks it',403);
  const leans=[...groundsOf(draft),...draft.opposes],cites=[...leans,...searchedAgainst?.passages??[]];
  for(const ref of [...cites.map(cite=>cite.sourceRef),...draft.angles,draft.drives?.from.pageRef,draft.drives?.to.pageRef])
    if(ref&&(ref.projectId!==scope.projectId||ref.spaceId!==scope.spaceId))refuse('REF_SCOPE_MISMATCH','A claim can only point at sources and pages of its own space',403);
  const claims=ledger.claims.map(item=>item.claim),{find,latest}=versionsOf(claims);
  const {source:sourceOf,weigh}=await weigher(ledger,[...cites,...draft.replaces&&find(draft.replaces.claim)?.supports||[],...below(draft,latest).flatMap(claim=>claim.supports)]);
  for(const {sourceRef,passage} of cites){
    const source=sourceRef.domain==='source'?sourceOf(sourceRef):undefined,at=`${passage} of ${sourceKey(sourceRef)}`;
    if(!source?.passages.some(item=>item.id===passage))refuse('CLAIM_PASSAGE_UNKNOWN',`There is no passage ${at}`);
    if(sourceRef.contentDigest!==null&&sourceRef.contentDigest!==source.ref.contentDigest)refuse('SOURCE_DIGEST_MISMATCH',`Another digest is stored for ${at}`,409);
  }
  // What was only searched may be gone by now: nothing leans on it.
  for(const {sourceRef} of leans)if(sourceOf(sourceRef)?.revoked)refuse('CLAIM_SOURCE_WITHDRAWN',`Source ${sourceKey(sourceRef)} was taken back`,409);
  for(const ref of draft.because){
    const basis=find(ref);
    if(!basis)refuse('CLAIM_BASIS_UNKNOWN',`No claim ${keyOf(ref)} is on the ledger`);
    if(basis.state!=='standing'&&basis.state!=='contested')refuse('CLAIM_BASIS_NOT_IN_FORCE',`Claim ${keyOf(ref)} is ${basis.state}, so nothing new may lean on it`,409);
    if(basis.number&&basis.number.howCounted===null)refuse('CLAIM_BASIS_NOT_COUNTED',`Claim ${keyOf(ref)} is a number that does not say how it was counted`);
  }
  const old=draft.replaces?find(draft.replaces.claim):undefined;
  if(draft.replaces){
    const {why,claim:{version}}=draft.replaces,wordsOf=(claim:ClaimDraft):ClaimDraft=>({...claim,supports:[],opposes:[]});
    if(!old)refuse('CLAIM_REPLACED_UNKNOWN',`No version ${version} is on the ledger`);
    if(old.replacedBy)refuse('CLAIM_ALREADY_REPLACED',`Version ${version} was already replaced by ${old.replacedBy.version}`,409);
    if(old.kind!==draft.kind)refuse('CLAIM_REPLACED_KIND',`A ${old.kind} claim cannot become a ${draft.kind} claim`);
    if(why==='more_support'){if(!saysTheSame(old,draft))refuse('CLAIM_NOT_MORE_SUPPORT','More support means the same words and cells, no support lost, and nothing else moved');}
    else if(why==='more_opposition'){if(!saysTheSameAgainstMore(old,draft))refuse('CLAIM_NOT_MORE_OPPOSITION','More opposition means the same words and cells, no support lost, and at least one more passage against them');}
    else if(why==='less_support'){
      const left=new Set(draft.supports.map(citeKey));
      if(!saysTheSameWithLess(old,draft)||old.supports.some(cite=>!left.has(citeKey(cite))&&!sourceOf(cite.sourceRef)?.revoked))
        refuse('CLAIM_NOT_LESS_SUPPORT','Less support means the same words and cells without the passages of a source that was taken back, and nothing else moved');}
    else if(saysTheSame(wordsOf(old),wordsOf(draft)))refuse('CLAIM_WORDS_UNCHANGED',`The words are the same, so the reason cannot be ${why}`);
  }
  const fresh:Claim={...draft,id:old?.id??made.id,version:made.version,searchedAgainst,reviewedBy,independent:0,confidence:null,
    state:draft.opposes.length?'contested':'standing',replacedBy:null,replacedWhy:null,judgedBy:null};
  const claim:Claim={...fresh,...weigh(fresh)};
  if(!driveIsBacked(draft,claim.independent))refuse('CLAIM_DRIVE_UNBACKED','A direction needs a passage that says so, or two independent sources');
  const moves:ClaimMove[]=[{claim,from:null,because:draft.opposes[0]?{sourceRef:draft.opposes[0].sourceRef}:null}];
  if(old&&draft.replaces)moves.push({claim:{...old,state:inForce(old)?'replaced':old.state,replacedBy:refOf(claim),replacedWhy:draft.replaces.why},from:old.state,because:{claim:refOf(claim)}});
  const all=withReviews(claims,moves);
  if(all.slice(moves.length).some(move=>move.claim.version===claim.version))refuse('CLAIM_LEANS_ON_REPLACED','What this claim leans on rests on the claim it replaces');
  return all;
}
/** Ends a claim. Only a forecast comes true or false, and never by the word of whoever proposed it. */
export function settleClaim(ref:ClaimRef,to:ClaimOutcome,by:Actor,claims:readonly Claim[]):ClaimMove[]{
  const claim=versionsOf(claims).find(ref);
  if(!claim)refuse('CLAIM_UNKNOWN',`No claim ${keyOf(ref)} is on the ledger`,404);
  if(!inForce(claim))refuse('CLAIM_SETTLED',`Claim ${keyOf(ref)} is already ${claim.state}`,409);
  if(to!=='withdrawn'&&claim.kind!=='forecast')refuse('CLAIM_NOT_A_FORECAST','Only a forecast comes true or false');
  if(to!=='withdrawn'&&by.principalId===claim.proposedBy.principalId)refuse('CLAIM_SELF_JUDGED','Whoever proposed a forecast cannot judge it',403);
  return withReviews(claims,[{claim:{...claim,state:to,judgedBy:to==='withdrawn'?null:by},from:claim.state,because:null}]);
}
/**
 * Works everything out again from the ledger, the sources as they are now, the rules and the day. The state follows from those alone, so a second
 * run finds nothing to change. What was replaced, withdrawn or judged is left as it is, and a forecast past its day waits for someone to judge it.
 */
export async function restateClaims(ledger:ClaimLedger):Promise<ClaimMove[]>{
  const claims=ledger.claims.map(item=>item.claim),fallen=fallenUnder(claims),{source:sourceOf,expired,weigh}=await weigher(ledger,claims.flatMap(groundsOf));
  return claims.filter(inForce).flatMap((claim):ClaimMove[]=>{
    const gone=groundsOf(claim).find(cite=>sourceOf(cite.sourceRef)?.revoked),because=gone?{sourceRef:gone.sourceRef}:fallen(claim);
    const state=because||expired(claim)?'needs_review':claim.opposes.length?'contested':'standing',next:Claim={...claim,...weigh(claim),state};
    if(next.state===claim.state&&next.independent===claim.independent&&next.confidence===claim.confidence)return [];
    return [{claim:next,from:claim.state,because:because??null}];
  });
}

/**
 * The claims this reader gets nothing of, by `id/version`: those with a passage from a source that does not name them as a reader, and those that lean on
 * such a claim, all the way up, because an explanation retells what is under it. Pass them oldest first: a claim only leans on earlier ones.
 */
export function hiddenClaims(claims:readonly (ClaimRef&{sources:readonly string[];because:readonly ClaimRef[]})[],readable:ReadonlySet<string>):Set<string>{
  const hidden=new Set<string>();
  for(const claim of claims)if(claim.sources.some(id=>!readable.has(id))||claim.because.some(ref=>hidden.has(keyOf(ref))))hidden.add(keyOf(claim));
  return hidden;
}

/** One ledger per space: every version of every claim, frozen, with what a program works out about it beside it. */
export function createClaimApplication(options:{port:ClaimPort;rules?:Rules}){
  const {port,rules=DEFAULT_RULES}=options;
  function mayRead(context:CapabilityContext,purpose:string){authorizeCapability(context,'claims:read');
    if(purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);}
  return {
    async claims(context:CapabilityContext,request:Request<'claims'>){mayRead(context,request.purpose);return port.claims(context,request);},
    async changes(context:CapabilityContext,request:Request<'changes'>){mayRead(context,request.purpose);return port.changes(context,request);},
    /** For the service itself. Never routed: whoever calls these has already decided the caller may. */
    internal:{
      async publish(context:ReadContext,submission:ClaimSubmission){
        const parsed=SubmissionSchema.safeParse(submission);
        if(!parsed.success)throw new KnowledgeError('CLAIM_DRAFT_INVALID',parsed.error.message,422);
        return port.publish(context,parsed.data,rules);},
      restate:(context:ReadContext)=>port.restate(context,rules),
      settle:async(context:ReadContext,claim:ClaimRef,to:ClaimOutcome,by:Actor)=>port.settle(context,claim,to,ActorSchema.parse(by)),
    },
  };
}
export type ClaimApplication=ReturnType<typeof createClaimApplication>;
