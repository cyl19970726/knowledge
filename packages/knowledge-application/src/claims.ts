import {z} from 'zod';
import {ActorSchema,ClaimDraftSchema,ClaimSchema,DEFAULT_RULES,claimsToReview,confidenceOf,driveIsBacked,independentCounter,latestSame,nameGroups,nameKey,saysTheSame,saysTheSameAgainstMore,saysTheSameWithLess,
  type Actor,type Cite,type Claim,type ClaimDraft,type ClaimRef,type CountedSource,type HeardFrom,type Passage,type Rules,type SourceFeatures,type StateChange,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {KnowledgeRef,Scope} from '@commerce/knowledge-contracts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import type {ReadContext} from './index.ts';
import {areTwoFamilies} from './reviews.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

type PortTypes=typeof V2_PORTS;
type Request<N extends keyof PortTypes>=z.infer<PortTypes[N]['request']>;
type Result<N extends keyof PortTypes>=z.infer<PortTypes[N]['result']>;
type SourceKey=Pick<KnowledgeRef,'objectId'|'versionId'>;

/** What a writer hands in: a draft without the moment it was learned, which is when it goes through the gate. */
export type WrittenClaim=Omit<ClaimDraft,'times'>&{times:Omit<ClaimDraft['times'],'learned'>};
const SubmissionSchema=z.strictObject({draft:z.record(z.string(),z.unknown()),searchedAgainst:ClaimSchema.shape.searchedAgainst,reviewedBy:ActorSchema,reviewedDraft:z.string().regex(/^[a-f0-9]{64}$/)});
/**
 * What goes through the gate: the writer's words, the search for the opposite, and whoever checked them, with the `claimFingerprint` of the very
 * draft they read. All of it is frozen once published.
 */
export type ClaimSubmission=Omit<z.infer<typeof SubmissionSchema>,'draft'>&{draft:WrittenClaim};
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
  /** Every name that a source here was published under, version by version, without the sources that were taken back. */
  signed:readonly {objectId:string;name:string}[];rules:Rules;now:Date;sources:(want:SourceWant)=>Promise<CountableSource[]>}
export interface ClaimPort {
  /** All of them or none, in this order, and once for each key. */
  publish(context:ReadContext,submissions:readonly ClaimSubmission[],rules:Rules,key:string):Promise<Claim[]>;
  /** Only the claims that came out differently. */
  restate(context:ReadContext,rules:Rules):Promise<Claim[]>;
  settle(context:ReadContext,claim:ClaimRef,to:ClaimOutcome,by:Actor,key:string):Promise<Claim>;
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
/** Every claim of a batch is weighed on its own, under the lock that all writers share. */
const MAX_AT_ONCE=50;
function refuse(code:string,message:string,status=422):never{throw new KnowledgeError(code,message,status);}
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
const refOf=({id,version}:ClaimRef):ClaimRef=>({id,version});
const sourceKey=({objectId,versionId}:SourceKey)=>`${objectId}/${versionId}`;
const citeKey=({sourceRef,passage}:Cite)=>`${sourceKey(sourceRef)}/${passage}`;
const inForce=({state}:Pick<Claim,'state'>)=>state==='standing'||state==='contested'||state==='needs_review';
/** What a claim falls with: the passages that support it and, for a view, the one where it was said. */
export const groundsOf=(claim:Pick<ClaimDraft,'supports'|'view'>):Cite[]=>[...claim.supports,...claim.view?[claim.view.saidIn]:[]];
const learnedAt=({times,...rest}:WrittenClaim,learned:string):ClaimDraft=>({...rest,times:{...times,learned}});
/** The draft as it will be kept. A cell that is left out and one set to undefined come out the same, and so do spaces around the words. */
function parseWritten(value:WrittenClaim):WrittenClaim{
  if('learned' in Object(value.times))refuse('CLAIM_DRAFT_INVALID','When it was learned is not for the writer to say');
  const parsed=ClaimDraftSchema.safeParse(learnedAt(value,'1970-01-01T00:00:00.000Z'));
  if(!parsed.success)refuse('CLAIM_DRAFT_INVALID',parsed.error.message);
  const {times:{learned:_learned,...times},...rest}=parsed.data;
  return JSON.parse(JSON.stringify({...rest,times})) as WrittenClaim;
}
/**
 * What a reviewer signs: the draft, and the search for the opposite that was made before they read it. If anything in either changed since, it has
 * another fingerprint, and the gate turns it away.
 */
export function claimFingerprint(draft:WrittenClaim,searchedAgainst:ClaimSubmission['searchedAgainst']):string{
  const searched=ClaimSchema.shape.searchedAgainst.safeParse(searchedAgainst);
  if(!searched.success)refuse('CLAIM_DRAFT_INVALID',searched.error.message);
  return digest({draft:parseWritten(draft),searchedAgainst:searched.data});
}
/** Whether something has the shape of a claim at all; the gate looks at everything else. */
function parseSubmission(value:ClaimSubmission):ClaimSubmission{
  const parsed=SubmissionSchema.safeParse(value);
  if(!parsed.success)refuse('CLAIM_DRAFT_INVALID',parsed.error.message);
  return {...parsed.data,draft:parseWritten(value.draft)};
}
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
 * Every name of a page leads to that page, however it is written, and a name that two pages share leads to neither. Names that a source says are one
 * and the same lead to one place, to their page if they have just one. Two voices taken for one only ever count for less.
 */
export function aliasesOf(pages:readonly {objectId:string;names:readonly string[]}[],renamed:readonly {name:string;was:string}[]=[]):Map<string,string>{
  const owners=new Map<string,Set<string>>(),same=new Map<string,Set<string>>();
  for(const {objectId,names} of pages)for(const name of names.map(nameKey))owners.set(name,(owners.get(name)??new Set()).add(objectId));
  for(const {name,was} of renamed){const all=new Set([name,was].map(nameKey).flatMap(item=>[item,...same.get(item)??[]]));for(const item of all)same.set(item,all);}
  const leads=new Map([...owners].flatMap(([name,ids])=>ids.size===1?[[name,[...ids][0]!] as const]:[]));
  for(const names of new Set(same.values())){
    const ids=new Set([...names].flatMap(name=>[...owners.get(name)??[]]));
    if(ids.size<2)for(const name of names)leads.set(name,[...ids][0]??[...names].sort()[0]!);
  }
  return leads;
}
/**
 * All that `countIndependent` may look at for `cites`: the cited sources, every copy of them, and hop by hop wherever a passage may lead, which is a
 * source that is pointed at or all that a named speaker published under any of their names. Too much changes no count, too little makes one too high.
 * What is only `lookedAt` leads nowhere. A source that was taken back is fetched, so that it can be told, but it counts for nothing.
 */
async function gatherSources(cites:readonly Cite[],lookedAt:readonly Cite[],{aliases,signed,sources:fetch}:Pick<ClaimLedger,'aliases'|'signed'|'sources'>){
  const groupOf=nameGroups(aliases,signed),names=groupBy(new Set(signed.map(item=>item.name)),groupOf);
  const placeOf=(from:HeardFrom)=>'sourceRef' in from?sourceKey(from.sourceRef):groupOf('pageRef' in from?from.pageRef.objectId:from.name);
  const found=new Map<string,CountableSource>(),copies=new Map<string,CountableSource[]>(),published=new Map<string,CountableSource[]>(),seen=new Set<string>();
  const add=(group:Map<string,CountableSource[]>,key:string,source:CountableSource)=>{const held=group.get(key);if(held)held.push(source);else group.set(key,[source]);};
  /** Copies come along with whatever is asked for, so what is here is here with all of them. */
  async function take(versions:readonly SourceKey[],publishers:readonly string[]){
    const wanted=[...new Map(versions.map(ref=>[sourceKey(ref),ref])).values()].filter(ref=>!found.has(sourceKey(ref)));
    for(const source of wanted.length||publishers.length?await fetch({versions:wanted,publishers}):[]){
      if(found.has(sourceKey(source.ref)))continue;
      found.set(sourceKey(source.ref),source);if(source.revoked)continue;
      const {fingerprint,publisher}=source.features;
      add(copies,fingerprint,source);if(publisher!==null)add(published,groupOf(publisher),source);
    }
  }
  const copiesOf=(source:CountableSource)=>copies.get(source.features.fingerprint)??[];
  const live=(ref:SourceKey)=>{const source=found.get(sourceKey(ref));return source&&!source.revoked?copiesOf(source):[];};
  /** Everyone these texts have it from. Whoever published a text themselves speaks right there, so that leads no further. */
  const heardIn=(sources:Iterable<CountableSource>)=>[...new Set(sources)].flatMap(source=>{
    const {publisher}=source.features,here=publisher===null?null:groupOf(publisher);
    return source.passages.flatMap(({heardFrom})=>heardFrom&&placeOf(heardFrom)!==here?[heardFrom]:[]);});
  /** A passage says itself where it leads. One that does not know or has a copy beside it may lead wherever the text does. */
  function leadsOf({sourceRef,passage}:Cite):HeardFrom[]{
    const text=live(sourceRef),said=text.length===1?text[0]!.passages.find(item=>item.id===passage):undefined;
    return heardIn(said?.heardFrom?[{...text[0]!,passages:[said]}]:text);
  }
  await take([...cites,...lookedAt].map(cite=>cite.sourceRef),[]);
  for(let ahead=cites.flatMap(leadsOf);ahead.length;){
    const next=[...new Map(ahead.map(from=>[placeOf(from),from]))].filter(([place])=>!seen.has(place));
    for(const [place] of next)seen.add(place);
    await take(next.flatMap(([,from])=>'sourceRef' in from?[from.sourceRef]:[]),next.flatMap(([place,from])=>'sourceRef' in from?[]:names.get(place)??[]));
    ahead=heardIn(next.flatMap(([place,from])=>'sourceRef' in from?live(from.sourceRef):(published.get(place)??[]).flatMap(copiesOf)));
  }
  // It reads no more of a record than the ref, and no more was fetched. The names come in their groups, also those that nothing fetched here joins.
  const count=independentCounter([...copies.values()].flat().map(({ref,features,passages})=>({record:{ref},features,passages}) as unknown as CountedSource),
    new Map([...aliases].flat().concat(signed.map(item=>item.name)).map(name=>[name,groupOf(name)])));
  return {
    source:(ref:SourceKey)=>found.get(sourceKey(ref)),
    count:(cited:readonly Cite[])=>count(cited.filter(cite=>!found.get(sourceKey(cite.sourceRef))?.revoked)),
  };
}
/** Works out what is never frozen, for any claim on the ledger or about to be. `counted` are the passages behind them, `lookedAt` all others they name. */
async function weigher(ledger:ClaimLedger,counted:readonly Cite[],lookedAt:readonly Cite[]){
  const {latest}=versionsOf(ledger.claims.map(item=>item.claim)),publishedAt=new Map(ledger.claims.map(item=>[keyOf(item.claim),item.publishedAt]));
  const sources=await gatherSources(counted,lookedAt,ledger),known=new Map<string,Pick<Claim,'independent'|'confidence'>>();
  const expired=(claim:ClaimRef)=>ledger.now.getTime()-Date.parse(publishedAt.get(keyOf(claim))??ledger.now.toISOString())>ledger.rules.reviewAfterDays*DAY;
  const revoked=(cite:Cite)=>!!sources.source(cite.sourceRef)?.revoked;
  /** What still speaks against it. Opposition from a source that was taken back stays written down and counts for nothing. */
  const against=(claim:ClaimDraft)=>claim.opposes.find(cite=>!revoked(cite));
  function weigh(claim:Claim):Pick<Claim,'independent'|'confidence'>{
    const done=known.get(keyOf(claim));if(done)return done;
    const reasoned=claim.kind==='explanation'||claim.kind==='forecast';
    const {independent,traced,firstHand}=sources.count([claim,...reasoned?below(claim,latest):[]].flatMap(item=>item.supports));
    // A claim only leans on earlier ones, so this comes to an end. One that is settled keeps the confidence it had.
    const confidenceUnder=(ref:ClaimRef)=>{const on=latest(ref);return on&&(inForce(on)?weigh(on):on).confidence;};
    const weight={independent:Math.min(independent,MAX_INDEPENDENT),confidence:claim.kind==='forecast'||claim.kind==='view'?null:confidenceOf({traced,firstHand,
      opposition:against(claim)?'noted':'none',rivalsAgree:false,expired:expired(claim),searchedAgainst:claim.searchedAgainst!==null,
      leansOn:claim.kind==='explanation'?claim.because.map(confidenceUnder):[]},ledger.rules.confidence)};
    known.set(keyOf(claim),weight);return weight;
  }
  return {...sources,expired,revoked,against,weigh};
}
/**
 * Names what no longer holds a claim up: its own source that was taken back, or else the nearest claim that fell or rests on such a source, all the way
 * up. Followed one by one they lead to the first that fell. A claim that is only overdue takes none down with it.
 */
function fallenUnder(claims:readonly Claim[],revoked:(cite:Cite)=>boolean=()=>false):(claim:Claim)=>NonNullable<StateChange['because']>|null{
  const {latest}=versionsOf(claims),lost=new Map(claims.filter(inForce).flatMap(claim=>{const cite=groundsOf(claim).find(revoked);return cite?[[keyOf(claim),cite.sourceRef] as const]:[];}));
  const marked=new Set(claimsToReview(claims.map(claim=>lost.has(keyOf(claim))?{...claim,state:'withdrawn' as const}:claim)).map(keyOf));
  const holds=(on:Claim|null)=>on!==null&&!lost.has(keyOf(on))&&!marked.has(keyOf(on))&&(inForce(on)||on.state==='came_true'&&!on.replacedBy);
  return claim=>{
    const sourceRef=lost.get(keyOf(claim));if(sourceRef)return {sourceRef};
    const ref=marked.has(keyOf(claim))?claim.because.find(item=>!holds(latest(item))):undefined;return ref?{claim:refOf(latest(ref)??ref)}:null;
  };
}
/** The moves themselves, then every claim above that has to be looked at again because of them. */
function withReviews(before:readonly Claim[],moves:readonly ClaimMove[]):ClaimMove[]{
  const claims=[...new Map([...before,...moves.map(move=>move.claim)].map(claim=>[keyOf(claim),claim])).values()],fallen=fallenUnder(claims);
  return [...moves,...claims.flatMap((claim):ClaimMove[]=>{const because=fallen(claim);
    return because&&claim.state!=='needs_review'?[{claim:{...claim,state:'needs_review'},from:claim.state,because}]:[];})];
}

/** The gate, then the ledger as it stands with the new claim in it. Every refusal has its own code, so that the writer can be told what to mend. */
export async function publishClaim({draft:handedIn,searchedAgainst,reviewedBy,reviewedDraft}:ClaimSubmission,scope:Scope,ledger:ClaimLedger,made:ClaimRef):Promise<ClaimMove[]>{
  const written=parseWritten(handedIn);
  if(reviewedBy.principalId===written.proposedBy.principalId)refuse('CLAIM_SELF_REVIEWED','Whoever wrote a claim cannot be the one who checks it',403);
  if(reviewedDraft!==claimFingerprint(handedIn,searchedAgainst))refuse('CLAIM_REVIEWED_ANOTHER_DRAFT','What was checked is not this draft, so it has to be checked again',409);
  const {proposedBy,replaces}=written,wordsKept=replaces&&replaces.why!=='was_wrong'&&replaces.why!=='has_changed';
  // A forecast that keeps its words keeps whoever made it, who need not be the one that found more on it.
  if(ledger.rules.reviewerModel==='must_differ'&&proposedBy.kind!=='human'&&reviewedBy.kind!=='human'&&!(written.kind==='forecast'&&wordsKept)&&!areTwoFamilies(proposedBy.model??'',reviewedBy.model??''))
    refuse('CLAIM_SAME_MODEL','A claim has to be checked by another model than the one that wrote it, and by one this service knows',403);
  const draft=learnedAt(written,ledger.now.toISOString()),cites=[...groundsOf(draft),...draft.opposes,...searchedAgainst?.passages??[]];
  for(const ref of [...cites.map(cite=>cite.sourceRef),...draft.angles,draft.drives?.from.pageRef,draft.drives?.to.pageRef])
    if(ref&&(ref.projectId!==scope.projectId||ref.spaceId!==scope.spaceId))refuse('REF_SCOPE_MISMATCH','A claim can only point at sources and pages of its own space',403);
  const claims=ledger.claims.map(item=>item.claim),{find,latest}=versionsOf(claims),old=draft.replaces?find(draft.replaces.claim):undefined,under=below(draft,latest);
  const {source:sourceOf,count,revoked,against,weigh}=await weigher(ledger,[draft,...under].flatMap(claim=>claim.supports),
    [...cites,...old?.supports??[],...under.flatMap(claim=>[...groundsOf(claim),...claim.opposes])]);
  for(const {sourceRef,passage} of cites){
    const source=sourceRef.domain==='source'?sourceOf(sourceRef):undefined,at=`${passage} of ${sourceKey(sourceRef)}`;
    if(!source?.passages.some(item=>item.id===passage))refuse('CLAIM_PASSAGE_UNKNOWN',`There is no passage ${at}`);
    if(sourceRef.contentDigest!==null&&sourceRef.contentDigest!==source.ref.contentDigest)refuse('SOURCE_DIGEST_MISMATCH',`Another digest is stored for ${at}`,409);
  }
  // What was only searched may be gone by now: nothing leans on it. Nor does anything on the opposition that the replaced version already had.
  const held=new Set(old?.opposes.map(citeKey)),fallen=fallenUnder(claims,revoked);
  for(const cite of [...groundsOf(draft),...draft.opposes.filter(item=>!held.has(citeKey(item)))])if(revoked(cite))refuse('CLAIM_SOURCE_WITHDRAWN',`Source ${sourceKey(cite.sourceRef)} was taken back`,409);
  // A forecast that came true holds up what leaned on it already, so that can be looked at again; nothing new may lean on it.
  const leaned=new Set(old?.because.map(item=>item.id));
  for(const ref of draft.because){
    const basis=find(ref);
    if(!basis)refuse('CLAIM_BASIS_UNKNOWN',`No claim ${keyOf(ref)} is on the ledger`);
    if(basis.state!=='standing'&&basis.state!=='contested'&&!(basis.state==='came_true'&&!basis.replacedBy&&leaned.has(basis.id)))refuse('CLAIM_BASIS_NOT_IN_FORCE',`Claim ${keyOf(ref)} is ${basis.state}, so nothing new may lean on it`,409);
    if(fallen(basis))refuse('CLAIM_BASIS_SOURCE_WITHDRAWN',`Claim ${keyOf(ref)} rests on a source that was taken back, so nothing new may lean on it`,409);
    if(basis.number&&basis.number.howCounted===null)refuse('CLAIM_BASIS_NOT_COUNTED',`Claim ${keyOf(ref)} is a number that does not say how it was counted`);
  }
  if(draft.replaces){
    const {why,claim:{version}}=draft.replaces,wordsOf=(claim:ClaimDraft):ClaimDraft=>({...claim,supports:[],opposes:[]});
    if(!old)refuse('CLAIM_REPLACED_UNKNOWN',`No version ${version} is on the ledger`);
    if(old.replacedBy)refuse('CLAIM_ALREADY_REPLACED',`Version ${version} was already replaced by ${old.replacedBy.version}`,409);
    if(old.kind!==draft.kind)refuse('CLAIM_REPLACED_KIND',`A ${old.kind} claim cannot become a ${draft.kind} claim`);
    // What leans on a forecast that came true goes on to lean on its new version, which would then hold itself up.
    if(old.state==='came_true'&&under.some(claim=>keyOf(claim)===keyOf(old)))refuse('CLAIM_LEANS_ON_REPLACED','What this claim leans on rests on the claim it replaces');
    if(why==='more_support'){if(!saysTheSame(old,draft))refuse('CLAIM_NOT_MORE_SUPPORT','More support means the same words and cells, no support lost, and nothing else moved');}
    else if(why==='more_opposition'){if(!saysTheSameAgainstMore(old,draft))refuse('CLAIM_NOT_MORE_OPPOSITION','More opposition means the same words and cells, no support lost, and at least one more passage against them');}
    else if(why==='less_support'){
      const left=new Set(draft.supports.map(citeKey));
      if(!saysTheSameWithLess(old,draft)||old.supports.some(cite=>!left.has(citeKey(cite))&&!revoked(cite)))
        refuse('CLAIM_NOT_LESS_SUPPORT','Less support means the same words and cells without the passages of a source that was taken back, and nothing else moved');}
    else if(saysTheSame(wordsOf(old),wordsOf(draft)))refuse('CLAIM_WORDS_UNCHANGED',`The words are the same, so the reason cannot be ${why}`);
  }
  const opposed=against(draft),fresh:Claim={...draft,id:old?.id??made.id,version:made.version,searchedAgainst,reviewedBy,independent:0,confidence:null,
    state:opposed?'contested':'standing',replacedBy:null,replacedWhy:null,judgedBy:null};
  const claim:Claim={...fresh,...weigh(fresh)};
  if(!driveIsBacked(draft,count(draft.supports).traced))refuse('CLAIM_DRIVE_UNBACKED','A direction needs a passage that says so, or two independent sources that can be traced');
  const moves:ClaimMove[]=[{claim,from:null,because:opposed?{sourceRef:opposed.sourceRef}:null}];
  if(old&&draft.replaces)moves.push({claim:{...old,state:inForce(old)?'replaced':old.state,replacedBy:refOf(claim),replacedWhy:draft.replaces.why},from:old.state,because:{claim:refOf(claim)}});
  const all=withReviews(claims,moves);
  if(all.slice(moves.length).some(move=>move.claim.version===claim.version))refuse('CLAIM_LEANS_ON_REPLACED','What this claim leans on rests on the claim it replaces');
  return all;
}
/**
 * Several at once: one after the other, each seeing those before it, and all of them or none. Two claims that speak against each other go in like
 * this, each with the passage against it. With `turnedAway` the gate keeps out only what it refuses, and so whatever leans on that, and tells which.
 */
export async function publishClaims(submissions:readonly ClaimSubmission[],scope:Scope,ledger:ClaimLedger,make:(index:number)=>ClaimRef,
  turnedAway?:(index:number,error:KnowledgeError)=>void):Promise<{published:Claim[];moves:ClaimMove[]}>{
  const held=new Map(ledger.claims.map(item=>[keyOf(item.claim),item])),moves:ClaimMove[]=[],made:ClaimRef[]=[];
  for(const [index,submission] of submissions.entries()){
    const next=await publishClaim(submission,scope,{...ledger,claims:[...held.values()]},make(index)).catch((error:unknown)=>{
      if(turnedAway&&error instanceof KnowledgeError&&error.status<500){turnedAway(index,error);return null;}
      throw error instanceof KnowledgeError&&submissions.length>1?new KnowledgeError(error.code,`Claim ${index+1} of ${submissions.length}: ${error.message}`,error.status):error;});
    if(!next)continue;
    for(const {claim} of next)held.set(keyOf(claim),{claim,publishedAt:held.get(keyOf(claim))?.publishedAt??ledger.now.toISOString()});
    moves.push(...next);made.push(next[0]!.claim);
  }
  return {published:made.map(ref=>held.get(keyOf(ref))!.claim),moves};
}
/** Ends a claim. Only a forecast comes true or false, never by the word of whoever proposed it, and it cannot have failed before its day. */
export function settleClaim(ref:ClaimRef,to:ClaimOutcome,by:Actor,claims:readonly Claim[],now:Date):ClaimMove[]{
  const claim=versionsOf(claims).find(ref);
  if(!claim)refuse('CLAIM_UNKNOWN',`No claim ${keyOf(ref)} is on the ledger`,404);
  if(!inForce(claim))refuse('CLAIM_SETTLED',`Claim ${keyOf(ref)} is already ${claim.state}`,409);
  if(to!=='withdrawn'&&claim.kind!=='forecast')refuse('CLAIM_NOT_A_FORECAST','Only a forecast comes true or false');
  if(to!=='withdrawn'&&by.principalId===claim.proposedBy.principalId)refuse('CLAIM_SELF_JUDGED','Whoever proposed a forecast cannot judge it',403);
  if(to==='came_false'&&now.toISOString().slice(0,10)<claim.times.due!)refuse('CLAIM_NOT_DUE',`It may still come true: the day to look is ${claim.times.due}`,409);
  return withReviews(claims,[{claim:{...claim,state:to,judgedBy:to==='withdrawn'?null:by},from:claim.state,because:null}]);
}
/**
 * Works everything out again from the ledger, the sources as they are now, the rules and the day. The state follows from those alone, so a second
 * run finds nothing to change. What was replaced, withdrawn or judged is left as it is, and a forecast past its day waits for someone to judge it.
 */
export async function restateClaims(ledger:ClaimLedger):Promise<ClaimMove[]>{
  const claims=ledger.claims.map(item=>item.claim),{revoked,against,expired,weigh}=await weigher(ledger,claims.flatMap(claim=>claim.supports),claims.flatMap(claim=>[...groundsOf(claim),...claim.opposes]));
  const fallen=fallenUnder(claims,revoked);
  return claims.filter(inForce).flatMap((claim):ClaimMove[]=>{
    const under=fallen(claim),state=under||expired(claim)?'needs_review':against(claim)?'contested':'standing',next:Claim={...claim,...weigh(claim),state};
    if(next.state===claim.state&&next.independent===claim.independent&&next.confidence===claim.confidence)return [];
    // Opposition only ever goes away with its source.
    const dropped=claim.state==='contested'&&state==='standing'?claim.opposes.find(revoked):undefined;
    return [{claim:next,from:claim.state,because:under??(dropped?{sourceRef:dropped.sourceRef}:null)}];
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

/** Who hears of each claim, by `id/version`: exactly those from whom `hiddenClaims` keeps nothing of it. In the same order, and with whoever may read each source. */
export function claimReaders(claims:Parameters<typeof hiddenClaims>[0],readersOf:ReadonlyMap<string,readonly string[]>):Map<string,string[]>{
  const readers=new Map<string,string[]>();
  for(const claim of claims){const [first=[],...others]=[...claim.sources.map(id=>readersOf.get(id)??[]),...claim.because.map(ref=>readers.get(keyOf(ref))??[])];readers.set(keyOf(claim),first.filter(id=>others.every(list=>list.includes(id))));}
  return readers;
}

/** The rules as they hold in one space: its owner may let a model check what its own kind wrote. Two principals it takes there as well. */
export const rulesIn=(rules:Rules,sameModelSpaces:readonly string[],{spaceId}:Pick<Scope,'spaceId'>):Rules=>sameModelSpaces.includes(spaceId)?{...rules,reviewerModel:'may_match'}:rules;
/** One ledger per space: every version of every claim, frozen, with what a program works out about it beside it. */
export function createClaimApplication(options:{port:ClaimPort;rules?:Rules;
  /** Spaces whose owner lets a model check what its own kind wrote. */
  sameModelSpaces?:readonly string[]}){
  const {port,rules=DEFAULT_RULES,sameModelSpaces=[]}=options;
  const rulesOf=({scope}:ReadContext):Rules=>rulesIn(rules,sameModelSpaces,scope);
  function mayRead(context:CapabilityContext,purpose:string){authorizeCapability(context,'claims:read');
    if(purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);}
  return {
    /** Whoever may not read questions is not told of any, and not told either that there was none. */
    async claims(context:CapabilityContext,request:Request<'claims'>):Promise<Result<'claims'>>{mayRead(context,request.purpose);const {foundFor,...listed}=await port.claims(context,request);
      return foundFor&&context.authorization.actions.includes('questions:read')?{...listed,foundFor}:listed;},
    async changes(context:CapabilityContext,request:Request<'changes'>){mayRead(context,request.purpose);return port.changes(context,request);},
    /** For the service itself. Never routed: whoever calls these has already decided the caller may. */
    internal:{
      async publish(context:ReadContext,submissions:readonly ClaimSubmission[],key:string){
        if(!submissions.length||submissions.length>MAX_AT_ONCE)refuse('CLAIM_BATCH_SIZE',`Between one and ${MAX_AT_ONCE} claims go in at once`);
        return port.publish(context,submissions.map(parseSubmission),rulesOf(context),key);},
      restate:(context:ReadContext)=>port.restate(context,rulesOf(context)),
      settle:async(context:ReadContext,claim:ClaimRef,to:ClaimOutcome,by:Actor,key:string)=>port.settle(context,claim,to,ActorSchema.parse(by),key),
    },
  };
}
export type ClaimApplication=ReturnType<typeof createClaimApplication>;
