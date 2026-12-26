import {z} from 'zod';
import {ActorSchema,ClaimDraftSchema,ClaimSchema,DEFAULT_RULES,claimsToReview,confidenceOf,countIndependent,driveIsBacked,latestSame,saysTheSame,saysTheSameAgainstMore,
  type Actor,type Cite,type Claim,type ClaimDraft,type ClaimRef,type HeardFrom,type Passage,type Rules,type Source,type SourceFeatures,type StateChange,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {KnowledgeRef,Scope} from '@commerce/knowledge-contracts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

type PortTypes=typeof V2_PORTS;
type Request<N extends keyof PortTypes>=z.infer<PortTypes[N]['request']>;
type Result<N extends keyof PortTypes>=z.infer<PortTypes[N]['result']>;
type SourceKey=Pick<KnowledgeRef,'objectId'|'versionId'>;

const SubmissionSchema=z.strictObject({draft:ClaimDraftSchema,searchedAgainst:ClaimSchema.shape.searchedAgainst,reviewedBy:ActorSchema});
/** Whether something has the shape of a claim at all; the gate looks at everything else. */
export function parseSubmission(value:ClaimSubmission):ClaimSubmission{
  const parsed=SubmissionSchema.safeParse(value);
  if(!parsed.success)throw new KnowledgeError('CLAIM_DRAFT_INVALID',parsed.error.message,422);
  return parsed.data;
}
/** What goes through the gate: the writer's words, the search for the opposite, and whoever checked them. All of it is frozen once published. */
export type ClaimSubmission=z.infer<typeof SubmissionSchema>;
export type ClaimOutcome='withdrawn'|'came_true'|'came_false';
/** `publishedAt` is also the last time anybody looked at these words: looking again means publishing a new version. */
export interface LedgerClaim {claim:Claim;publishedAt:string}
/** One claim after a change, the state it was in before, and what caused it. Null for `from` means that the claim is new. */
export interface ClaimMove {claim:Claim;from:Claim['state']|null;because:StateChange['because']}
/** A source as a program counts it: where each passage leads, never what it says. */
export interface CountableSource {ref:KnowledgeRef;revoked:boolean;features:SourceFeatures;passages:readonly Pick<Passage,'id'|'heardFrom'>[]}
/** Sources by exact version, and all that these publishers have here, also what was handed over before. */
export interface SourceWant {versions:readonly SourceKey[];publishers:readonly string[]}
/**
 * All a write works from. `claims` is every version in the space, oldest first. It is read whole on each write: made for some thousands of claims,
 * and for far more than that this has to be cut up first.
 */
export interface ClaimLedger {claims:readonly LedgerClaim[];aliases:ReadonlyMap<string,string>;rules:Rules;now:Date;sources:(want:SourceWant)=>Promise<CountableSource[]>}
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
  /** Every claim that is neither replaced, withdrawn nor judged. */
  inForce(context:ReadContext):Promise<Claim[]>;
}

const DAY=86_400_000;
/** The contract's ceiling for `independent`. */
const MAX_INDEPENDENT=1000;
function refuse(code:string,message:string,status=422):never{throw new KnowledgeError(code,message,status);}
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
const refOf=({id,version}:ClaimRef):ClaimRef=>({id,version});
const sourceKey=({objectId,versionId}:SourceKey)=>`${objectId}/${versionId}`;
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

/**
 * Every name of a page leads to that page, and a name that two pages share leads to neither. Names that a source says are one and the same lead to
 * one place, to their page if they have just one. Two voices taken for one only ever count for less.
 */
export function aliasesOf(pages:readonly {objectId:string;names:readonly string[]}[],renamed:readonly {name:string;was:string}[]=[]):Map<string,string>{
  const owners=new Map<string,Set<string>>(),same=new Map<string,Set<string>>();
  for(const {objectId,names} of pages)for(const name of names)owners.set(name,(owners.get(name)??new Set()).add(objectId));
  for(const {name,was} of renamed){const all=new Set([name,was].flatMap(item=>[item,...same.get(item)??[]]));for(const item of all)same.set(item,all);}
  const leads=new Map([...owners].flatMap(([name,ids])=>ids.size===1?[[name,[...ids][0]!] as const]:[]));
  for(const names of new Set(same.values())){
    const ids=new Set([...names].flatMap(name=>[...owners.get(name)??[]]));
    if(ids.size<2)for(const name of names)leads.set(name,[...ids][0]??[...names].sort()[0]!);
  }
  return leads;
}
/**
 * The cited sources and, hop by hop, wherever their cited passages lead: a source that is pointed at, or all that a named speaker published. A source
 * that was taken back is fetched, so that the gate can say so, but it leads nowhere and counts for nothing.
 */
async function gatherSources(cites:readonly Cite[],aliases:ClaimLedger['aliases'],fetch:ClaimLedger['sources']){
  const placeOf=(name:string)=>aliases.get(name)??name,names=groupBy(aliases.keys(),placeOf);
  const placeFrom=(from:HeardFrom)=>'sourceRef' in from?sourceKey(from.sourceRef):'pageRef' in from?from.pageRef.objectId:placeOf(from.name);
  const speakerOf=({features:{publisher}}:CountableSource)=>publisher===null?null:placeOf(publisher);
  const found=new Map<string,CountableSource>(),stops=new Map<string,{sources:CountableSource[];leads:HeardFrom[]}>();
  const live=(ref:SourceKey)=>{const source=found.get(sourceKey(ref));return source&&!source.revoked?[source]:[];};
  const leadOf=({sourceRef,passage}:Cite)=>live(sourceRef).flatMap(source=>source.passages.find(item=>item.id===passage)?.heardFrom??[]);
  /** `countIndependent` goes on only from a stop that passes on one other speaker. Each source there may be the copy of one more, who then is no other. */
  function leadsOf(sources:readonly CountableSource[]):HeardFrom[]{
    const others=new Map(sources.flatMap(source=>source.passages.flatMap(({heardFrom})=>heardFrom&&placeFrom(heardFrom)!==speakerOf(source)?[[placeFrom(heardFrom),heardFrom] as const]:[])));
    return others.size>sources.length+1?[]:[...others.values()];
  }
  async function take(versions:readonly SourceKey[],publishers:readonly string[]){
    const wanted=[...new Map(versions.map(ref=>[sourceKey(ref),ref])).values()].filter(ref=>!found.has(sourceKey(ref)));
    const taken=wanted.length||publishers.length?await fetch({versions:wanted,publishers}):[];
    for(const source of taken)found.set(sourceKey(source.ref),source);
    return groupBy(taken.filter(source=>!source.revoked),source=>speakerOf(source)??'');
  }
  await take(cites.map(cite=>cite.sourceRef),[]);
  for(let ahead=cites.flatMap(leadOf);ahead.length;){
    const next=[...new Map(ahead.map(from=>[placeFrom(from),from]))].filter(([place])=>!stops.has(place));
    const published=await take(next.flatMap(([,from])=>'sourceRef' in from?[from.sourceRef]:[]),next.flatMap(([place,from])=>'sourceRef' in from?[]:names.get(place)??('name' in from?[from.name]:[])));
    ahead=next.flatMap(([place,from])=>{const sources='sourceRef' in from?live(from.sourceRef):published.get(place)??[],leads=leadsOf(sources);stops.set(place,{sources,leads});return leads;});
  }
  /** Claim by claim, not over all that was fetched: a claim then counts the same whatever else is on the ledger, and in far less time. */
  function reachedFrom(cited:readonly Cite[]):CountableSource[]{
    const reached=new Set(cited.flatMap(cite=>live(cite.sourceRef))),places=new Set(cited.flatMap(leadOf).map(placeFrom));
    for(const place of places){const stop=stops.get(place);for(const source of stop?.sources??[])reached.add(source);for(const lead of stop?.leads??[])places.add(placeFrom(lead));}
    return [...reached];
  }
  return {
    source:(ref:SourceKey)=>found.get(sourceKey(ref)),
    count(cited:readonly Cite[]){
      const kept=cited.filter(cite=>!found.get(sourceKey(cite.sourceRef))?.revoked);
      // It reads the ref, the features and where the passages lead. Neither the rest of the record nor any words were fetched.
      return countIndependent(kept,reachedFrom(kept).map(({ref,features,passages})=>({record:{ref},features,passages}) as Source),aliases);
    },
  };
}
/** Works out what is never frozen, for any claim on the ledger or about to be. */
async function weigher(ledger:ClaimLedger,cites:readonly Cite[]){
  const {latest}=versionsOf(ledger.claims.map(item=>item.claim)),publishedAt=new Map(ledger.claims.map(item=>[keyOf(item.claim),item.publishedAt]));
  const sources=await gatherSources(cites,ledger.aliases,ledger.sources),known=new Map<string,Pick<Claim,'independent'|'confidence'>>();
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
  const {source:sourceOf,weigh}=await weigher(ledger,[...cites,...below(draft,latest).flatMap(claim=>claim.supports)]);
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
      publish:async(context:ReadContext,submission:ClaimSubmission)=>port.publish(context,parseSubmission(submission),rules),
      restate:(context:ReadContext)=>port.restate(context,rules),
      settle:async(context:ReadContext,claim:ClaimRef,to:ClaimOutcome,by:Actor)=>port.settle(context,claim,to,ActorSchema.parse(by)),
    },
  };
}
export type ClaimApplication=ReturnType<typeof createClaimApplication>;
