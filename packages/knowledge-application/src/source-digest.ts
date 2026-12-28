import {randomUUID} from 'node:crypto';
import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import type {Actor,Cite,Claim,ClaimRef,Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {groundsOf,type ClaimSubmission,type WrittenClaim} from './claims.ts';
import type {ConclusionAsked,ConclusionCheck,ConclusionDraft,ConclusionWritten,SentBack} from './concluding.ts';
import type {JoinAsked,JoinCheck,JoinPiece,JoinSentBack,JoinWritten} from './joining.ts';
import type {PlaceLine,PlaceVerdict,PlacesAsked} from './placing.ts';
import type {AskedFor} from './questions.ts';
import type {ReadContext} from './index.ts';
import type {CapabilityContext} from './sources.ts';
import {MAX_QUERY_CHARS,type SourcePassagePort} from './source-reading.ts';
import type {SourceFeaturePort} from './source-features.ts';
import {asChecked,bothWays,checkedAs,countedApart,createDesk,deskSource,distinct,draftClaim,heldAgainst,heldAsNew,judgeVerdict,notHeldAgainst,opposed,passageNamed,plain,quoteIsThere,saidAlready,sentenceOf,
  type Alike,type Checked,type CheckedDraft,type Comparison,type Desk,type DeskSource,type Judgement,type Misfit,type Problem,type Proposal,type ProposedClaim,type Reading,type Verdict} from './claim-writing.ts';

/** What a reviewer gets for one claim: the words as they would be stored, and nothing about who wrote them or why. */
export interface ClaimForReview {id:string;draft:WrittenClaim;supports:string[];opposes:string[];because:string[];
  /** Where an arrow is stated, or where somebody said what they think. */
  statedIn:string[];
  /** What it says about a claim the library has: the same with more behind it, the opposite, or that it no longer holds. */
  old:{label:string;text:string;how:'same'|'against'|'has_changed'|'was_wrong'}|null;
  /** Passages found by searching for these words elsewhere in the library. */
  found:string[];
  /** Its numbers and days that a program could not find, and the passages in which they have to be shown. */
  unsaid:{said:string[];from:string[]}}
/** What came back: what can be used of it, what had to be left out, and the model that really answered. */
export interface Answer<T> {value:T;misfits:readonly Misfit[];model:string}
interface ToCheck {desk:Desk;claims:readonly ClaimForReview[];show:readonly string[]}
/** The twelve things a model is asked for: six for the claims of one part, the first four of them the writer's and the last two the reviewer's, two for where the arrows of a whole source land, two for what the claims under a topic show only when they are put side by side, and two for what a question comes down to at the end of a round. Whoever runs a call also counts it. */
export interface ClaimModels {
  read(input:{source:DeskSource;passages:readonly {id:string;text:string}[]}):Promise<Answer<Reading>>;
  propose(input:{desk:Desk;main:string;questions:readonly AskedFor[]}):Promise<Answer<Proposal>>;
  mend(input:{desk:Desk;main:string;claims:readonly {claim:ProposedClaim;problems:readonly Problem[]}[]}):Promise<Answer<Proposal>>;
  compare(input:{desk:Desk;a:WrittenClaim;b:WrittenClaim}):Promise<Answer<Comparison>>;
  /** By another model than the one that wrote. */
  review(input:ToCheck):Promise<Answer<Verdict[]>>;
  /** Arrows only, by a larger model that does not hear what the first one said. */
  recheck(input:ToCheck):Promise<Answer<Verdict[]>>;
  /** Where each arrow lands in the topic. */
  place(input:PlacesAsked):Promise<Answer<PlaceLine[]>>;
  /** By another model than the one that placed them: whether each line holds. */
  checkPlaces(input:PlacesAsked&{lines:readonly PlaceLine[]}):Promise<Answer<PlaceVerdict[]>>;
  /** How the claims under a topic hang together, and what only several sources at once show. `sentBack`: what was written a moment ago, and which pieces of it are to be written anew. */
  join(input:JoinAsked&{sentBack:JoinSentBack|null}):Promise<Answer<JoinWritten>>;
  /** By another model than the one that wrote it: piece by piece, whether it holds. */
  checkJoin(input:JoinAsked&{pieces:readonly JoinPiece[]}):Promise<Answer<JoinCheck>>;
  /** What the claims under a question come down to. `sentBack`: what was written a moment ago, and which pieces of it are to be written anew. */
  conclude(input:ConclusionAsked&{sentBack:SentBack|null}):Promise<Answer<ConclusionWritten>>;
  /** By another model than the one that wrote it: piece by piece, whether it holds. */
  checkConclusion(input:ConclusionAsked&{written:ConclusionDraft}):Promise<Answer<ConclusionCheck>>;
}
export interface NamedSubmission extends ClaimSubmission {id:string;made:ClaimRef}
/** Everything that did not become a claim, and why; and who checked an arrow the second time. Kept for people to look at and never shown to a model again. */
export interface DigestNote {kind:'void_finding'|'needs_person'|'dropped'|'said_already'|'same_words'|'refused'|'commands_in_source'|'not_in_source'|'compared'|'rechecked'|'too_many'|'misfit'|'unknown'|'same_family'|'not_placed'|'not_concluded'|'conclusion_cut'|'not_joined'|'join_cut';text:string;detail:unknown}
export interface DigestResult {submissions:NamedSubmission[];notes:DigestNote[];
  /** What the writer left open. Where the claim it came up with is one the library has, it may become a question. Out of a part with commands in it none does: nobody checks these words, and whoever takes a question acts on them. */
  unknowns:{text:string;claim:ClaimRef|null}[];
  /** Something the writer said could not be used, so this part is not done: it has to be worked through once more. */
  unfinished:boolean}

/** Passages that go to a model at once. A longer source is worked through a part at a time. */
export const PART_CHARS=40_000;
/** With the last part of a source its arrows are placed, and that is checked: one call each. */
export const CALLS_TO_PLACE=2;
/** One part takes at most this many calls: read, write, mend and compare once each, and both reviews twice, before and after the mending. Any part may be the last. */
export const CALLS_PER_PART=12+CALLS_TO_PLACE;
const MAX_CLAIMS=8,MAX_NEARBY=20,FOUND_PER_CLAIM=5,AROUND=2;
export function partsOf<T extends {text:string}>(passages:readonly T[],limit=PART_CHARS):T[][]{
  const parts:T[][]=[];let size=0;
  for(const passage of passages){if(!parts.length||size+passage.text.length>limit){parts.push([]);size=0;}parts.at(-1)!.push(passage);size+=passage.text.length;}
  return parts;
}
const number=(id:string)=>Number(id.slice(1)),key=({sourceRef,passage}:Cite)=>`${sourceRef.objectId}/${sourceRef.versionId}#${passage}`;
interface Placed {id:string;because:readonly string[];old:{claim:string;how:'same'|'against'|'has_changed'|'was_wrong'}|null}
/** The old claim that this one is a new version of. */
const replacedBy=({old}:Placed):string|null=>old&&old.how!=='against'?old.claim:null;
/**
 * What has to be stored before what: a claim after everything it leans on, and a new version of an old claim after whatever still leans on the old one,
 * however many steps lie between.
 */
function createOrder(desk:Desk,library:readonly Claim[]){
  const byId=new Map(library.map(claim=>[claim.id,claim]));let labels=new Map<string,string>();
  /** The old claims beneath an old one, also those that are reached only by way of one that nobody was shown. */
  function below(label:string):string[]{
    const found=new Set<string>(),walk=(claim:Claim|undefined)=>{for(const {id} of claim?.because??[])if(!found.has(id)){found.add(id);walk(byId.get(id));}};
    walk(desk.claim(label));return [...found].flatMap(id=>labels.get(id)??[]);
  }
  /** Whatever says the same as an old claim leans on what that one leaned on. */
  const basesOf=({because,old}:Placed)=>old?.how==='same'?below(old.claim):because;
  function relate<T extends Placed>(claims:readonly T[]){
    labels=new Map(desk.claims().map(item=>[item.claim.id,item.label]));
    const batch=new Map<string,T>(claims.map(claim=>[claim.id,claim])),beneath=new Map<string,Set<string>>();
    for(const claim of batch.values()){
      const seen=new Set<string>(),walk=(on:readonly string[])=>{for(const label of on)if(!seen.has(label)){seen.add(label);const next=batch.get(label);walk(next?basesOf(next):below(label));}};
      walk(basesOf(claim));beneath.set(claim.id,seen);
    }
    const leansOn=(claim:T,label:string|null)=>label!==null&&beneath.get(claim.id)!.has(label);
    return {all:[...batch.values()],leansOn,before:(claim:T)=>[...batch.values()].filter(other=>leansOn(claim,other.id)||leansOn(other,replacedBy(claim)))};
  }
  return {
    inOrder<T extends Placed>(claims:readonly T[]):T[]{
      const {all,leansOn,before}=relate(claims),done=new Set<string>(),order:T[]=[];
      // One that leans on both an old claim and its new version cannot be placed. It comes last, to be told so.
      const visit=(claim:T)=>{if(done.has(claim.id))return;done.add(claim.id);for(const other of before(claim))if(leansOn(claim,other.id)||!leansOn(other,claim.id))visit(other);order.push(claim);};
      for(const claim of all)visit(claim);
      return order;
    },
    /** The old claims over which this one and others of the batch would each have to come first. */
    tangled<T extends Placed>(claim:T,claims:readonly T[]):string[]{
      const {leansOn,before}=relate([...claims,claim]),reached=(from:T)=>{const seen=new Set<T>(),walk=(at:T)=>{for(const other of before(at))if(!seen.has(other)){seen.add(other);walk(other);}};walk(from);return seen;};
      const circle=[...reached(claim)].filter(other=>other===claim||reached(other).has(claim));
      return [...new Set(circle.flatMap(item=>{const old=replacedBy(item);return old!==null&&circle.some(other=>leansOn(other,old))?[old]:[];}))].sort();
    },
  };
}

export interface SourceDigestOptions {
  features:Pick<SourceFeaturePort,'propose'|'readSource'>;passages:Pick<SourcePassagePort,'search'>;
  /** Every claim in force that the writer may read. */
  standing:(context:ReadContext)=>Promise<Claim[]>;
  /** A source goes to a model only if the rules for using it allow that. */
  mayShare:(source:Source)=>boolean;
  /** One thing under two names, with the passage that says so. */
  rename:(context:ReadContext,names:readonly {name:string;was:string;cite:Cite}[])=>Promise<void>;
}
/** One part of one source: find out who says what, write down what matters, look for what speaks against it, have it checked, mend it once. Publishes nothing. */
export function createSourceDigest(options:SourceDigestOptions){
  const {features,passages,standing,mayShare,rename}=options;

  async function takeReading(context:CapabilityContext,model:string,source:Source,part:Source['passages'],first:boolean,reading:Reading,operation:string,notes:DigestNote[]){
    const whole=[...source.passages.map(item=>item.text),source.features.publisher??''].join('\n'),here=new Map(part.map(item=>[item.id,item.text]));
    const heardFrom=[...new Map(reading.passages.map(item=>[item.id,item])).values()].filter(item=>here.has(item.id)).map(({id,heardFrom:name})=>{
      const said=name?.trim()||null,there=said===null||quoteIsThere(said,whole);
      // A speaker nobody can find in the source would count as one more independent voice.
      if(!there)notes.push({kind:'not_in_source',text:'听谁说的，这个名字原文里没有，当作追不到头',detail:{passage:id,name}});
      return {passage:id,heardFrom:said!==null&&there?{name:said.slice(0,300)}:null};});
    const cells=first?{kind:reading.kind,side:reading.side?.trim().slice(0,500)||null,mentions:[...new Set(reading.mentions.map(item=>item.trim()).filter(name=>name&&name.length<=300&&quoteIsThere(name,whole)))].slice(0,100).map(name=>({name,pageRef:null}))}:{};
    await features.propose(context,source.record.ref,{model,features:cells,heardFrom},operation);
    const names=reading.renamed.flatMap(({name,was,passage})=>{const text=here.get(passage);
      if(name.trim()&&name!==was&&quoteIsThere(name,text)&&quoteIsThere(was,text))return [{name:name.trim(),was:was.trim(),cite:{sourceRef:source.record.ref,passage}}];
      notes.push({kind:'not_in_source',text:'改名那一条，两个名字不都在那一段里，不算',detail:{name,was,passage}});return [];});
    if(names.length)await rename(context,names);
  }
  /** Passages elsewhere that share words with these, and the claims that rest on them or on this very source. */
  async function layOut(context:ReadContext,desk:Desk,source:Source,part:Source['passages']):Promise<Claim[]>{
    const own=source.record.ref.objectId,claims=(await standing(context)).filter(claim=>claim.state==='standing'||claim.state==='contested');
    const found=new Map<string,{cite:Cite;score:number}>();
    // A long table is one passage, and its beginning says what it is about. Half a character is none.
    const asQuery=(text:string)=>text.slice(0,MAX_QUERY_CHARS).replace(/[\uD800-\uDBFF]$/,'');
    for(const {text} of part)for(const hit of (await passages.search(context,asQuery(text),FOUND_PER_CLAIM)).hits){
      if(hit.sourceRef.objectId===own)continue;
      const cite={sourceRef:hit.sourceRef,passage:hit.passage},before=found.get(key(cite));
      found.set(key(cite),{cite,score:(before?.score??0)+hit.score});}
    const near=new Set([...found.values()].sort((a,b)=>b.score-a.score).slice(0,MAX_NEARBY).map(item=>key(item.cite)));
    const direct=claims.filter(claim=>groundsOf(claim).some(cite=>near.has(key(cite))||cite.sourceRef.objectId===own)),ids=new Set(direct.map(claim=>claim.id));
    const chosen=[...direct,...claims.filter(claim=>!ids.has(claim.id)&&claim.because.some(ref=>ids.has(ref.id)))].slice(0,MAX_NEARBY);
    await show(context,desk,chosen.flatMap(claim=>[...groundsOf(claim),...claim.opposes]));
    // A claim whose passages may not be shared is not told either.
    for(const claim of chosen)if(groundsOf(claim).every(cite=>desk.at(cite)))desk.know(claim);
    return claims;
  }
  async function show(context:ReadContext,desk:Desk,cites:readonly Cite[]):Promise<string[]>{
    const bySource=new Map<string,{ref:KnowledgeRef;ids:Set<string>}>();
    for(const {sourceRef,passage} of cites){const at=`${sourceRef.objectId}/${sourceRef.versionId}`,group=bySource.get(at)??{ref:sourceRef,ids:new Set()};group.ids.add(passage);bySource.set(at,group);}
    const labels:string[]=[];
    for(const {ref,ids} of bySource.values()){
      const source=await features.readSource(context,{...ref,contentDigest:null},[...ids]).catch((error:unknown)=>{if(error instanceof KnowledgeError&&error.status<500)return null;throw error;});
      if(source&&mayShare(source))labels.push(...desk.show(deskSource(source),source.passages));}
    return labels;
  }

  interface Item {readonly proposed:ProposedClaim;readonly draft:WrittenClaim;readonly clash:Set<string>;readonly searchedAgainst:Claim['searchedAgainst'];readonly found:readonly string[];
    /** What the reviewers are held to. */
    readonly checked:Checked;
    /** What the library has in the same words. */
    readonly alike:readonly Alike[]}
  type Passed=Item&CheckedDraft&{readonly reviewedBy:Actor};
  return async function digestPart(input:{writer:CapabilityContext;reviewer:Actor;models:ClaimModels;source:Source;part:Source['passages'];first:boolean;questions:readonly AskedFor[];now:Date;operation:string}):Promise<DigestResult>{
    const {writer,reviewer,models,source,part,questions,now,operation}=input,notes:DigestNote[]=[],desk=createDesk(),main=desk.show(deskSource(source),part)[0]!.split(' ')[0]!;
    const actor=writer.principal.actor;
    if(actor?.kind!=='agent'||!actor.model)throw new KnowledgeError('LIBRARY_WRITER_UNNAMED','The writer has to be an agent with a named model',403);
    if(reviewer.principalId===writer.principal.id)throw new KnowledgeError('CLAIM_SELF_REVIEWED','Whoever writes cannot be the one who checks',403);
    let unfinished=false;
    const note=(step:keyof ClaimModels,misfits:readonly Misfit[])=>{for(const misfit of misfits)notes.push({kind:'misfit',text:'这一格填了不能填的，只扔这一条',detail:{step,...misfit}});};
    /** What is left out of the writer's own work is missing from the library until somebody goes through this part again. */
    const take=<T>(step:keyof ClaimModels,{value,misfits}:Answer<T>):T=>{note(step,misfits);unfinished||=misfits.length>0;return value;};
    const reading=await models.read({source:deskSource(source),passages:part});
    await takeReading(writer,reading.model,source,part,input.first,take('read',reading),operation,notes);
    const library=await layOut(writer,desk,source,part),{inOrder,tangled}=createOrder(desk,library);
    const writers=new Map<string,string>();
    /** The claims of an answer that can be told apart, and which numbers were used twice. Then nobody knows which one is meant by those that lean on it. */
    const apart=(claims:readonly ProposedClaim[],misfits:readonly Misfit[])=>{
      const names=[...claims.map(claim=>claim.id as string),...new Set(misfits.flatMap(({item,id})=>item==='claim'&&id!==null?[id]:[]))],twice=new Set(names.filter((name,index)=>names.indexOf(name)!==index));
      for(const id of twice){unfinished=true;notes.push({kind:'dropped',text:'几条用了同一个号，别的条靠它时不知道说的是谁，都不要',detail:{id,claims:claims.filter(claim=>claim.id===id)}});}
      return {claims:claims.filter(claim=>!twice.has(claim.id)),twice};
    };
    /** Which passages nobody may lean on. False when the writer named some that cannot be found: then it may be any of them. */
    const heed=({commandPassages}:Proposal):boolean=>{
      const named=commandPassages.map(text=>({text,at:passageNamed(text,main,desk)})),known=[...new Set(named.flatMap(({at})=>at??[]))],lost=named.filter(({at})=>at===null).map(({text})=>text);
      desk.distrust(known);if(known.length)notes.push({kind:'commands_in_source',text:'这几段里夹着写给模型的命令，没有照做',detail:known});
      if(lost.length)notes.push({kind:'commands_in_source',text:'说有几段夹着写给模型的命令，可认不出是哪几段，这一截哪段都不引',detail:lost});
      return lost.length===0;
    };
    /** Nothing of this part goes in. */
    const forAPerson=(claims:readonly ProposedClaim[]):DigestResult=>{
      for(const claim of claims)notes.push({kind:'needs_person',text:'这一截里有认不出的命令段，这一条要人看',detail:{claim}});return {submissions:[],notes,unknowns:leftOpen(()=>null),unfinished};};
    const proposedBy=(id:string):Actor=>({principalId:writer.principal.id,kind:'agent',model:writers.get(id)!});
    const proposed=await models.propose({desk,main,questions}),proposal=take('propose',proposed),{claims:told}=apart(proposal.claims,proposed.misfits);
    const leftOpen=(claimOf:(label:string)=>ClaimRef|null):DigestResult['unknowns']=>{const commands=notes.some(({kind})=>kind==='commands_in_source');
      return proposal.unknowns.map(({text,claim})=>({text,claim:claim===null||commands?null:claimOf(claim)}));};
    if(!heed(proposal))return forAPerson(told);
    for(const {id} of told)writers.set(id,proposed.model);
    if(told.length>MAX_CLAIMS)notes.push({kind:'too_many',text:`一次最多收 ${MAX_CLAIMS} 条，后面的没有要`,detail:told.slice(MAX_CLAIMS)});

    const refs=new Map<string,ClaimRef>(),passed=new Map<string,Passed>(),drafts=new Map<string,Item>();
    const onCommands=({supports,opposes,drives,view}:ProposedClaim)=>[...supports,...opposes,...drives?.statedIn??[],...view?[view.saidIn]:[]].some(desk.distrusted);
    /** The claims of this part that a person has to decide about. Whatever leans on one of them waits for that. */
    const withPerson=new Set<string>(),askPerson=(proposed:ProposedClaim,text:string,detail:object={})=>{withPerson.add(proposed.id);notes.push({kind:'needs_person',text,detail:{claim:proposed,...detail}});};
    const drop=(proposed:ProposedClaim,problems:readonly Problem[])=>{
      if(onCommands(proposed))askPerson(proposed,'它引的那一段夹着写给模型的命令，又没有换成别的段，要人看');
      else notes.push({kind:'dropped',text:'改过一次还是不行，不要了',detail:{claim:proposed,problems}});};
    /** Each reviewer gets a second try where the first did not carry its own verdict. The second may let it through, but takes back nothing that stood in the first. */
    async function judge(step:'review'|'recheck',items:readonly Item[]):Promise<Map<string,Judgement&{model:string}>>{
      const judged=new Map<string,Judgement&{model:string}>();
      for(let turn=0,open=items;turn<2&&open.length;turn++){
        const {value,misfits,model}=await models[step]({desk,claims:open.map(forReview),show:toShow(open)});note(step,misfits);
        // A line that cannot be read counts for the claim it names. One that names none of this batch may be about any of them.
        const torn=new Set(misfits.map(misfit=>misfit.id)),stray=[...torn,...value.map(item=>item.claimId)].some(name=>name===null||!drafts.has(name));
        for(const verdict of value)if(!open.some(item=>item.proposed.id===verdict.claimId))notes.push({kind:'void_finding',text:'说的是这一轮没问的那条，没有照着做',detail:{step,said:verdict}});
        for(const {proposed:{id},checked} of open){
          const judgement=judgeVerdict(checked,value.filter(item=>item.claimId===id),desk,stray||torn.has(id));
          judged.set(id,{...judgement,against:[...judged.get(id)?.against??[],...judgement.against],model});
          for(const finding of judgement.void)notes.push({kind:'void_finding',text:'审的人这一条不算数',detail:{claim:id,step,...finding}});}
        open=open.filter(item=>judged.get(item.proposed.id)!.outcome==='again');
      }
      return judged;
    }
    /** What stood of all that was said of each claim. What speaks against a sentence still does when it comes back as another kind of claim: rather one too many contested, for a person. */
    const heard=new Map<string,{as:ProposedClaim;problems:Problem[];sentence:string;against:Judgement['against'];
      /** Every passage it pointed at, for or against itself. */
      cites:string[]}>(),wholeOf=(proposed:ProposedClaim)=>plain(JSON.stringify({...pointed(proposed),text:sentenceOf(proposed.text)}));
    const whatWasWrong=(problems:readonly Problem[])=>problems.map(problem=>({...problem,cite:problem.at===null?null:desk.cite(problem.at)}));
    const whereItStands=(against:Judgement['against'])=>against.map(({at,claim})=>({at,cite:desk.cite(at),old:(claim&&desk.claim(claim)?.version)??null}));
    /** The claims it leans on. The words of an old one lean on what they always did, whatever is written beside them. */
    /** What this part says again, with the claim that says it already. */
    const there=new Map<string,string>(),pointed=(proposed:ProposedClaim):ProposedClaim=>proposed.because.some(label=>there.has(label))?{...proposed,because:proposed.because.map(label=>there.get(label)??label)}:proposed;
    const leaningOn=({old,because}:Pick<ProposedClaim,'old'|'because'>):readonly string[]=>old?.how==='same'?[]:because;
    /** Those of this batch that are not among `there`, and whether a person has every one of them. */
    const missingFrom=(there:ReadonlyMap<string,unknown>,proposed:ProposedClaim)=>{const bases=leaningOn(proposed).filter(label=>label.startsWith('n')&&!there.has(label));return {bases,waits:bases.length>0&&bases.every(label=>withPerson.has(label))};};
    /** `letThrough`: nobody had anything to say against the claim itself. */
    const wait=(proposed:ProposedClaim,bases:readonly string[],letThrough:boolean)=>askPerson(proposed,'它靠的那条转给人了，等那条看完',{waitsFor:bases,letThrough,against:whereItStands(heard.get(proposed.id)?.against??[])});
    /** Program first, then the reviewers. `sendBack` takes what does not hold. */
    async function check(claims:readonly ProposedClaim[],sendBack:(claim:ProposedClaim,problems:Problem[])=>void):Promise<void>{
      // Claims that are not what was looked at before, or lean on such a one, and the passages over which those that changed had been sent back.
      const ready:Item[]=[],renewed=new Map<string,ReadonlySet<string>>();
      for(const each of inOrder(claims)){
        const given=heldAsNew(each,desk);
        const {there:twice,alike}=saidAlready(pointed(given),library,desk),proposed:ProposedClaim=twice?{...given,old:{claim:desk.know(twice),how:'same'}}:pointed(given);
        const said=heard.get(proposed.id),asItWas=said!==undefined&&wholeOf(said.as)===wholeOf(proposed),beneath=leaningOn({old:proposed.old,because:given.because}).flatMap(base=>renewed.get(base)??[]);
        if(!asItWas||beneath.length)renewed.set(proposed.id,new Set([...asItWas?[]:said?.problems.flatMap(({at})=>at??[])??[],...beneath.flatMap(passages=>[...passages])]));
        // Told what is wrong with it, the writer sent it back as it was: neither of the two gets the last word. Only where a claim beneath it was sent back over
        // the very same passage and has changed since, and it does not point at that passage itself, may that have mended it. Any other change beneath it has not.
        if(asItWas&&said.problems.some(({at})=>at===null||said.cites.includes(at)||!beneath.some(passages=>passages.has(at)))){
          askPerson(proposed,'审的人要它改，写的人原样交回来，没有改，要人看',{problems:whatWasWrong(said.problems),against:whereItStands(said.against)});continue;}
        const {bases,waits}=missingFrom(drafts,proposed);if(waits){wait(proposed,bases,asItWas&&!said.problems.length);continue;}
        const made=new Map([...drafts].map(([id,item])=>[id,{ref:refs.get(id)!,claim:item.draft}] as const));
        const {draft,problems}=draftClaim(proposed,{desk,proposedBy:proposedBy(proposed.id),made});
        if(!draft){sendBack(proposed,problems);continue;}
        // Nothing the library does not have. Whatever leans on it leans on that one.
        if(draft.replaces?.why==='more_support'&&draft.supports.length===desk.claim(proposed.old!.claim)!.supports.length){
          there.set(proposed.id,proposed.old!.claim);
          const {id,version}=twice??desk.claim(proposed.old!.claim)!;notes.push({kind:'said_already',text:twice?'库里已经有这一句，话、出处和各格都对得上，没有再收':'写的人说和库里那条是同一件事，又没有带来新的段，没有收，记在这里',detail:{claim:given,there:{id,version}}});
          continue;}
        const knot=tangled(proposed,[...drafts.values()].map(item=>item.proposed)).join('、');
        if(knot){sendBack(proposed,[{what:`排不出先后：这几条里，有的还靠着 ${knot}，有的要把 ${knot} 换掉`,changeTo:'because 只留一边',at:null,quote:null}]);continue;}
        const {replaces}=draft,twin=replaces&&[...drafts.values()].find(item=>item.draft.replaces?.claim.version===replaces.claim.version);
        if(twin){sendBack(proposed,[{what:`${proposed.old!.claim} 已经由 ${twin.proposed.id} 换过了，一批里只换一次`,changeTo:'不是同一件事就当新的写，old 填 null；是，就不写这一条',at:null,quote:null}]);continue;}
        refs.set(proposed.id,{id:draft.replaces?.claim.id??randomUUID(),version:randomUUID()});
        const {hits,uncut}=await passages.search(writer,draft.text,FOUND_PER_CLAIM+draft.supports.length);
        const held=new Set([...draft.supports,...draft.opposes].map(key)),other=hits.map(hit=>({sourceRef:hit.sourceRef,passage:hit.passage})).filter(cite=>!held.has(key(cite))).slice(0,FOUND_PER_CLAIM);
        const found=await show(writer,desk,other);
        // Whoever has not looked everywhere cannot say that nothing speaks against it.
        const searchedAgainst=uncut?null:{queries:[draft.text.slice(0,500)],passages:found.map(at=>desk.cite(at)!),on:now.toISOString().slice(0,10)};
        const item:Item={proposed,draft,found,searchedAgainst,checked:checkedAs(draft,desk,allBeneath(draft)),alike:twice?[]:alike,clash:new Set(proposed.old?.how==='against'?[proposed.old.claim]:[])};
        drafts.set(proposed.id,item);ready.push(item);
      }
      const first=await judge('review',ready),isArrow=({checked}:Item)=>checked.statedIn!==null;
      // Both have their say before anything goes back, so that the writer mends everything at once.
      const second=await judge('recheck',ready.filter(item=>isArrow(item)&&first.get(item.proposed.id)!.outcome!=='again'));
      for(const item of ready){const {proposed,draft,checked:{supports}}=item,{id}=proposed,one=first.get(id)!,two=second.get(id),sentence=sentenceOf(draft.text),before=heard.get(id);
        const earlier=before?.against.filter(({at})=>!desk.distrusted(at))??[],kept=before?.sentence===sentence?earlier:[],against=distinct([...kept,...one.against,...two?.against??[]]),
          problems=distinct([...one.problems,...two?.problems??[],...kept.flatMap(({at})=>supports.includes(at)?[bothWays(at,null)]:[])]);
        heard.set(id,{as:proposed,problems,sentence,against,cites:labels([...groundsOf(draft),...draft.opposes,...draft.drives?.statedIn??[]])});
        const lost=earlier.filter(({at})=>!labels(draft.opposes).includes(at)&&!against.some(item=>item.at===at));
        if(lost.length)notes.push({kind:'void_finding',text:'上一回有这条反对，话改了，没再挂',detail:{claim:id,against:whereItStands(lost)}});
        if(before?.problems.length&&wholeOf(before.as)===wholeOf(proposed)&&!problems.length)
          notes.push({kind:'void_finding',text:'上一回说的毛病，底下那条也因为同一段被挑过，改过了，这一回没人再提',detail:{claim:id,problems:whatWasWrong(before.problems)}});
        if(problems.length){drafts.delete(id);
          sendBack(proposed,[...problems,...[...new Set(against.map(({at})=>at))].filter(at=>!supports.includes(at)).map(at=>({what:`${at} 和这句说反了，漏写了`,changeTo:'写进 opposes',at:null,quote:null}))]);continue;}
        if(one.outcome==='again'||two?.outcome==='again'){drafts.delete(id);askPerson(proposed,'审了两次，没有一次算得上放行，要人看',{against:whereItStands(against)});continue;}
        for(const {at,claim} of against)if(claim){
          if(desk.restingOn(at).includes(claim))item.clash.add(claim);
          else notes.push({kind:'void_finding',text:'说和库里那条反了，可那条不靠这一段，不往它上面挂',detail:{claim:id,part:'missed_opposes',at,old:claim}});}
        if(two)notes.push({kind:'rechecked',text:'画箭头的，另一个型号又审了一道，也放行',detail:{claim:id,made:refs.get(id),model:two.model}});
        passed.set(id,{...item,...heldAgainst(asChecked(item.draft,item.searchedAgainst),against.map(({at})=>desk.cite(at)!)),reviewedBy:{...reviewer,model:one.model}});
      }
    }
    const labels=(cites:readonly Cite[])=>cites.flatMap(cite=>desk.at(cite)??[]);
    const nameOf=(ref:ClaimRef)=>[...refs].find(([,made])=>made.version===ref.version)?.[0]??desk.claims().find(({claim})=>claim.version===ref.version)?.label;
    const claimOf=(ref:ClaimRef)=>{const name=nameOf(ref);return name===undefined?undefined:desk.claim(name)??drafts.get(name)?.draft;};
    /** Whatever it leans on, and whatever that leans on. */
    function allBeneath({because}:Pick<WrittenClaim,'because'>):WrittenClaim[]{
      const found=new Map<string,WrittenClaim>(),walk=(refs:readonly ClaimRef[])=>{for(const ref of refs){const base=found.has(ref.version)?undefined:claimOf(ref);if(base){found.set(ref.version,base);walk(base.because);}}};
      walk(because);return [...found.values()];
    }
    function forReview({proposed,draft,found,checked}:Item):ClaimForReview{
      const old=proposed.old&&desk.claim(proposed.old.claim);
      return {id:proposed.id,draft,supports:labels(draft.supports),opposes:labels(draft.opposes),because:draft.because.flatMap(ref=>nameOf(ref)??[]),statedIn:labels([...draft.drives?.statedIn??[],...draft.view?[draft.view.saidIn]:[]]),
        old:proposed.old&&old?{label:proposed.old.claim,text:old.text,how:proposed.old.how}:null,found:[...found],unsaid:{said:[...checked.unsaid],from:[...checked.own]}};
    }
    /** The passages each claim points at with their neighbours, what the claims under it rest on, and whatever the search turned up. */
    function toShow(items:readonly Item[]):string[]{
      const wanted=new Set<string>();
      for(const {draft,found,proposed,checked} of items){
        for(const at of labels([...groundsOf(draft),...draft.opposes])){const [from,id]=at.split(' ') as [string,string];
          for(let next=Math.max(1,number(id)-AROUND);next<=number(id)+AROUND;next++)wanted.add(`${from} p${next}`);}
        for(const label of proposed.because){const base=desk.claim(label)??drafts.get(label)?.draft;for(const at of base?labels(groundsOf(base)):[])wanted.add(at);}
        for(const at of [...found,...checked.own])wanted.add(at);
      }
      return desk.passages().flatMap(({at})=>wanted.has(at)?[at]:[]);
    }

    const mend:{claim:ProposedClaim;problems:Problem[]}[]=[];await check(told.slice(0,MAX_CLAIMS),(claim,problems)=>{mend.push({claim,problems});});
    if(mend.length){
      const asked=new Map(mend.map(item=>[item.claim.id as string,item])),answered=await models.mend({desk,main,claims:mend}),answer=take('mend',answered);
      const {claims:mended,twice}=apart(answer.claims.filter(claim=>asked.has(claim.id)),answered.misfits),back=new Set<string>(mended.map(claim=>claim.id));
      for(const id of back)writers.set(id,answered.model);
      for(const [id,item] of asked)if(!back.has(id)&&!twice.has(id)&&!answered.misfits.some(misfit=>misfit.id===id))drop(item.claim,item.problems);
      if(!heed(answer))return forAPerson([...[...passed.values()].map(item=>item.proposed),...mended]);
      // Words that changed are new words, and so is whatever leaned on them.
      const again=new Set<string>([...back,...[...passed].flatMap(([id,item])=>onCommands(item.proposed)||labels(item.draft.opposes).some(desk.distrusted)?[id]:[])]);for(let size=-1;size!==again.size;){size=again.size;for(const [id,item] of passed)if(item.proposed.because.some(base=>again.has(base)))again.add(id);}
      const moved=[...passed].filter(([id])=>again.has(id)).map(([id,item])=>{passed.delete(id);drafts.delete(id);return item.proposed;});
      await check([...mended,...moved],drop);
    }

    // Two numbers that count different things do not contradict each other. Anything less certain stays contested, for a person.
    const numbers=[...passed.values()].flatMap(item=>[...item.clash].filter(label=>item.draft.number&&desk.claim(label)?.number).map(label=>({item,label})))[0];
    if(numbers){
      const {item,label}=numbers,old=desk.claim(label)!,{value:compared,misfits}=await models.compare({desk,a:item.draft,b:old}),cells=countedApart(item.draft,old,compared);
      // An answer nobody can use leaves the two contested, so nothing is missing.
      note('compare',misfits);
      notes.push({kind:'compared',text:'两个数是不是一种数法',detail:{claim:item.proposed.id,with:{id:old.id,version:old.version},...compared,apart:cells}});
      if(cells.length){item.clash.delete(label);
        // What another old claim rests on as well still speaks for that one.
        const {old:relation}=item.proposed,others=new Set([...item.clash].flatMap(other=>desk.claim(other)!.supports.map(key)));
        passed.set(item.proposed.id,{...item,...notHeldAgainst(item,old.supports.filter(cite=>!others.has(key(cite))),relation?desk.claim(relation.claim):undefined)});}
    }
    const ready=new Map<string,Placed&{submission:NamedSubmission}>();
    for(const {proposed,draft,searchedAgainst,reviewedDraft,reviewedBy,alike} of inOrder([...passed.values()].map(item=>({...item.proposed,...item})))){
      const {id,because,old}=proposed;
      const {bases,waits}=missingFrom(ready,proposed);if(waits){wait(proposed,bases,true);continue;}
      if(bases.length){notes.push({kind:'dropped',text:'它靠的那条没有过，它也不能进',detail:{claim:proposed}});continue;}
      // Both stay, and whoever reads this can put them together.
      if(alike.length)notes.push({kind:'same_words',text:alike.some(({more})=>!more.length)?'库里有好几条是这句话，各格都对得上，分不清是哪一条，照收成新的一条，都留着':'和库里那条话一样，这回多填了几格，照收成新的一条，两条都留着',
        detail:{claim:id,made:refs.get(id),there:alike.map(({claim,more})=>({id:claim.id,version:claim.version,more}))}});
      ready.set(id,{id,because,old,submission:{id,made:refs.get(id)!,draft,searchedAgainst,reviewedDraft,reviewedBy}});
    }
    // A claim that a new one contradicts stands against it too, in a new version with the same words.
    const contradicted=new Map<string,Item&{reviewedBy:Actor}>(),speaking=new Map<string,Cite[]>();
    for(const [id,item] of passed)if(ready.has(id))for(const label of item.clash){contradicted.set(label,item);speaking.set(label,[...speaking.get(label)??[],...groundsOf(item.draft)]);}
    for(const [label,{proposed,reviewedBy}] of contradicted){
      const old=desk.claim(label)!,cites=speaking.get(label)!,next=[...ready.values()].find(item=>replacedBy(item)===label);
      // Where this batch already writes it anew, that version takes the opposition along, unless it says something else by now.
      if(next){if(next.old!.how==='same')next.submission={...next.submission,...heldAgainst(next.submission,cites)};continue;}
      const draft=opposed(old,cites,{desk,proposedBy:proposedBy(proposed.id)}),id=`${label} again`;
      if(draft)ready.set(id,{id,because:[],old:{claim:label,how:'same'},submission:{id:label,made:{id:old.id,version:randomUUID()},...asChecked(draft,old.searchedAgainst),reviewedBy}});
    }
    const unknowns=leftOpen(label=>{const old=desk.claim(there.get(label)??label);return old?{id:old.id,version:old.version}:ready.has(label)?refs.get(label)!:null;});
    return {submissions:inOrder([...ready.values()]).map(({submission})=>submission),notes,unknowns,unfinished};
  };
}
