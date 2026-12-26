import {randomUUID} from 'node:crypto';
import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import type {Actor,Cite,Claim,ClaimDraft,ClaimRef,Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import type {CapabilityContext} from './sources.ts';
import type {SourcePassagePort} from './source-reading.ts';
import type {SourceFeaturePort} from './source-features.ts';
import {createDesk,deskSource,draftClaim,judgeVerdict,opposed,quoteIsThere,type Comparison,type Desk,type DeskSource,type Judgement,type Problem,type Proposal,type ProposedClaim,type Reading,type Verdict} from './claim-writing.ts';

/** What the reviewer gets for one claim: the words as they would be stored, and nothing about who wrote them or why. */
export interface ClaimForReview {id:string;draft:ClaimDraft;supports:string[];opposes:string[];because:string[];
  /** What it says about a claim the library has: the same with more behind it, the opposite, or that it no longer holds. */
  old:{label:string;text:string;how:'same'|'against'|'has_changed'|'was_wrong'}|null;
  /** Passages found by searching for these words elsewhere in the library. */
  found:string[]}
/** The five things a model is asked for. The first four are the writer's, the last is the reviewer's. Whoever runs a call also counts it. */
export interface ClaimModels {
  read(input:{source:DeskSource;passages:readonly {id:string;text:string}[]}):Promise<Reading>;
  propose(input:{desk:Desk;main:string;questions:readonly string[]}):Promise<Proposal>;
  mend(input:{desk:Desk;main:string;claims:readonly {claim:ProposedClaim;problems:readonly Problem[]}[]}):Promise<Proposal>;
  compare(input:{desk:Desk;a:ClaimDraft;b:ClaimDraft}):Promise<Comparison>;
  review(input:{desk:Desk;claims:readonly ClaimForReview[];show:readonly string[]}):Promise<Verdict[]>;
}
export interface NamedSubmission {id:string;made:ClaimRef;draft:ClaimDraft;searchedAgainst:Claim['searchedAgainst'];reviewedBy:Actor}
/** Everything that did not become a claim, and why. Kept for people to look at and never shown to a model again. */
export interface DigestNote {kind:'void_finding'|'needs_person'|'dropped'|'refused'|'commands_in_source'|'not_in_source'|'compared'|'too_many';text:string;detail:unknown}
export interface DigestResult {submissions:NamedSubmission[];notes:DigestNote[];
  /** Open points the writer named. They become questions once the ledger of questions takes part in a round. */
  unknowns:string[]}

/** Passages that go to a model at once. A longer source is worked through a part at a time. */
export const PART_CHARS=40_000;
/** One part takes at most this many calls: read, write, review twice, compare, mend, review the mended twice. */
export const CALLS_PER_PART=8;
const MAX_CLAIMS=8,MAX_NEARBY=20,FOUND_PER_CLAIM=5,AROUND=2;
export function partsOf<T extends {text:string}>(passages:readonly T[],limit=PART_CHARS):T[][]{
  const parts:T[][]=[];let size=0;
  for(const passage of passages){if(!parts.length||size+passage.text.length>limit){parts.push([]);size=0;}parts.at(-1)!.push(passage);size+=passage.text.length;}
  return parts;
}
const number=(id:string)=>Number(id.slice(1)),key=({sourceRef,passage}:Cite)=>`${sourceRef.objectId}/${sourceRef.versionId}#${passage}`;
/** A claim comes after everything it leans on. What leans on itself, or on nothing here, keeps its place and is refused later. */
function basesFirst(claims:readonly ProposedClaim[]):ProposedClaim[]{
  const byId=new Map(claims.map(claim=>[claim.id,claim])),done=new Set<string>(),order:ProposedClaim[]=[];
  const visit=(claim:ProposedClaim)=>{if(done.has(claim.id))return;done.add(claim.id);for(const id of claim.because){const base=byId.get(id as ProposedClaim['id']);if(base)visit(base);}order.push(claim);};
  for(const claim of byId.values())visit(claim);
  return order;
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
  async function layOut(context:ReadContext,desk:Desk,source:Source,part:Source['passages']):Promise<void>{
    const own=source.record.ref.objectId,claims=(await standing(context)).filter(claim=>claim.state==='standing'||claim.state==='contested');
    const found=new Map<string,{cite:Cite;score:number}>();
    for(const {text} of part)for(const hit of (await passages.search(context,text,FOUND_PER_CLAIM)).hits){
      if(hit.sourceRef.objectId===own)continue;
      const cite={sourceRef:hit.sourceRef,passage:hit.passage},before=found.get(key(cite));
      found.set(key(cite),{cite,score:(before?.score??0)+hit.score});}
    const near=new Set([...found.values()].sort((a,b)=>b.score-a.score).slice(0,MAX_NEARBY).map(item=>key(item.cite)));
    const direct=claims.filter(claim=>claim.supports.some(cite=>near.has(key(cite))||cite.sourceRef.objectId===own)),ids=new Set(direct.map(claim=>claim.id));
    const chosen=[...direct,...claims.filter(claim=>!ids.has(claim.id)&&claim.because.some(ref=>ids.has(ref.id)))].slice(0,MAX_NEARBY);
    await show(context,desk,chosen.flatMap(claim=>[...claim.supports,...claim.opposes]));
    // A claim whose passages may not be shared is not told either.
    for(const claim of chosen)if(claim.supports.every(cite=>desk.at(cite)))desk.know(claim);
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

  interface Item {proposed:ProposedClaim;draft:ClaimDraft;clash:Set<string>;searchedAgainst:Claim['searchedAgainst'];found:string[]}
  return async function digestPart(input:{writer:CapabilityContext;reviewer:Actor;models:ClaimModels;source:Source;part:Source['passages'];first:boolean;questions:readonly string[];now:Date;operation:string}):Promise<DigestResult>{
    const {writer,reviewer,models,source,part,questions,now,operation}=input,notes:DigestNote[]=[],desk=createDesk(),main=desk.show(deskSource(source),part)[0]!.split(' ')[0]!;
    const actor=writer.principal.actor;
    if(actor?.kind!=='agent'||!actor.model)throw new KnowledgeError('LIBRARY_WRITER_UNNAMED','The writer has to be an agent with a named model',403);
    const proposedBy:Actor={principalId:writer.principal.id,kind:'agent',model:actor.model};
    if(reviewer.principalId===proposedBy.principalId)throw new KnowledgeError('CLAIM_SELF_REVIEWED','Whoever writes cannot be the one who checks',403);
    await takeReading(writer,actor.model,source,part,input.first,await models.read({source:deskSource(source),passages:part}),operation,notes);
    await layOut(writer,desk,source,part);
    const proposal=await models.propose({desk,main,questions});
    if(proposal.commandPassages.length)notes.push({kind:'commands_in_source',text:'这几段里夹着写给模型的命令，没有照做',detail:proposal.commandPassages});
    if(proposal.claims.length>MAX_CLAIMS)notes.push({kind:'too_many',text:`一次最多收 ${MAX_CLAIMS} 条，后面的没有要`,detail:proposal.claims.slice(MAX_CLAIMS)});

    const refs=new Map<string,ClaimRef>(),passed=new Map<string,Item>(),drafts=new Map<string,Item>();
    const drop=(proposed:ProposedClaim,problems:readonly Problem[])=>{notes.push({kind:'dropped',text:'改过一次还是不行，不要了',detail:{claim:proposed,problems}});};
    /** Program first, then the reviewer. Gives back what the writer has to mend. */
    async function check(claims:readonly ProposedClaim[]):Promise<{claim:ProposedClaim;problems:Problem[]}[]>{
      const mend:{claim:ProposedClaim;problems:Problem[]}[]=[],ready:Item[]=[];
      for(const proposed of basesFirst(claims)){
        const made=new Map([...drafts].map(([id,item])=>[id,{ref:refs.get(id)!,claim:item.draft}] as const));
        const {draft,problems}=draftClaim(proposed,{desk,proposedBy,learned:now.toISOString(),made});
        if(!draft){mend.push({claim:proposed,problems});continue;}
        if(draft.replaces?.why==='more_support'&&draft.supports.length===desk.claim(proposed.old!.claim)!.supports.length)continue;
        refs.set(proposed.id,{id:draft.replaces?.claim.id??randomUUID(),version:randomUUID()});
        const {hits,uncut}=await passages.search(writer,draft.text,FOUND_PER_CLAIM+draft.supports.length);
        const held=new Set([...draft.supports,...draft.opposes].map(key)),other=hits.map(hit=>({sourceRef:hit.sourceRef,passage:hit.passage})).filter(cite=>!held.has(key(cite))).slice(0,FOUND_PER_CLAIM);
        const found=await show(writer,desk,other);
        // Whoever has not looked everywhere cannot say that nothing speaks against it.
        const searchedAgainst=uncut?null:{queries:[draft.text.slice(0,500)],passages:found.map(at=>desk.cite(at)!),on:now.toISOString().slice(0,10)};
        const item:Item={proposed,draft,found,searchedAgainst,clash:new Set(proposed.old?.how==='against'?[proposed.old.claim]:[])};
        drafts.set(proposed.id,item);ready.push(item);
      }
      const verdicts=new Map<string,Judgement>();
      for(let turn=0,open=ready;turn<2&&open.length;turn++){
        const said=new Map((await models.review({desk,claims:open.map(forReview),show:toShow(open)})).map(item=>[item.claimId as string,item]));
        for(const {proposed} of open){const judged=judgeVerdict(proposed,said.get(proposed.id),desk);verdicts.set(proposed.id,judged);
          for(const finding of judged.void)notes.push({kind:'void_finding',text:'审的人这一条，引的话对不上，不算数',detail:{claim:proposed.id,...finding}});}
        open=open.filter(({proposed})=>verdicts.get(proposed.id)!.outcome==='again');
      }
      for(const item of ready){const {proposed}=item,{outcome,problems,against}=verdicts.get(proposed.id)!;
        if(outcome==='mend'){drafts.delete(proposed.id);mend.push({claim:proposed,problems});continue;}
        if(outcome==='again'){drafts.delete(proposed.id);notes.push({kind:'needs_person',text:'审了两次，引的话都撑不住它的说法，要人看',detail:{claim:proposed}});continue;}
        const more=against.map(({at})=>desk.cite(at)!).filter(cite=>![...item.draft.supports,...item.draft.opposes].some(held=>key(held)===key(cite)));
        const {replaces}=item.draft;
        item.draft={...item.draft,opposes:[...item.draft.opposes,...more],replaces:more.length&&replaces?.why==='more_support'?{...replaces,why:'more_opposition'}:replaces};
        for(const {claim} of against)if(claim&&desk.claim(claim))item.clash.add(claim);
        passed.set(proposed.id,item);
      }
      return mend;
    }
    const labels=(cites:readonly Cite[])=>cites.flatMap(cite=>desk.at(cite)??[]);
    function forReview({proposed,draft,found}:Item):ClaimForReview{
      const old=proposed.old&&desk.claim(proposed.old.claim);
      const nameOf=(ref:ClaimRef)=>[...refs].find(([,made])=>made.version===ref.version)?.[0]??desk.claims().find(({claim})=>claim.version===ref.version)?.label;
      return {id:proposed.id,draft,supports:labels(draft.supports),opposes:labels(draft.opposes),because:draft.because.flatMap(ref=>nameOf(ref)??[]),
        old:proposed.old&&old?{label:proposed.old.claim,text:old.text,how:proposed.old.how}:null,found};
    }
    /** The passages each claim points at with their neighbours, what the claims under it rest on, and whatever the search turned up. */
    function toShow(items:readonly Item[]):string[]{
      const wanted=new Set<string>();
      for(const {draft,found,proposed} of items){
        for(const at of labels([...draft.supports,...draft.opposes])){const [from,id]=at.split(' ') as [string,string];
          for(let next=Math.max(1,number(id)-AROUND);next<=number(id)+AROUND;next++)wanted.add(`${from} p${next}`);}
        for(const label of proposed.because)for(const at of labels((desk.claim(label)??drafts.get(label)?.draft)?.supports??[]))wanted.add(at);
        for(const at of found)wanted.add(at);
      }
      return desk.passages().flatMap(({at})=>wanted.has(at)?[at]:[]);
    }

    const mend=await check(proposal.claims.slice(0,MAX_CLAIMS));
    if(mend.length){
      const asked=new Map(mend.map(item=>[item.claim.id as string,item])),answer=await models.mend({desk,main,claims:mend});
      const mended=[...new Map(answer.claims.filter(claim=>asked.has(claim.id)).map(claim=>[claim.id,claim])).values()],back=new Set<string>(mended.map(claim=>claim.id));
      for(const [id,item] of asked)if(!back.has(id))drop(item.claim,item.problems);
      // Words that changed are new words, and so is whatever leaned on them.
      const again=new Set<string>(back);for(let size=-1;size!==again.size;){size=again.size;for(const [id,item] of passed)if(item.proposed.because.some(base=>again.has(base)))again.add(id);}
      const moved=[...passed].filter(([id])=>again.has(id)).map(([id,item])=>{passed.delete(id);drafts.delete(id);return item.proposed;});
      for(const {claim,problems} of await check([...mended,...moved]))drop(claim,problems);
    }

    // Two numbers that count different things do not contradict each other. Anything less certain stays contested, for a person.
    const numbers=[...passed.values()].flatMap(item=>[...item.clash].filter(label=>item.draft.number&&desk.claim(label)?.number).map(label=>({item,label})))[0];
    if(numbers){
      const {item,label}=numbers,old=desk.claim(label)!,compared=await models.compare({desk,a:item.draft,b:old});
      notes.push({kind:'compared',text:'两个数是不是一种数法',detail:{claim:item.proposed.id,with:{id:old.id,version:old.version},...compared}});
      if(compared.same==='no'){item.clash.delete(label);const theirs=new Set(old.supports.map(key));item.draft={...item.draft,opposes:item.draft.opposes.filter(cite=>!theirs.has(key(cite)))};}
    }
    const submissions:NamedSubmission[]=[],out=new Set<string>();
    for(const [id,{proposed,draft,searchedAgainst}] of [...passed].sort(([a],[b])=>order(a)-order(b))){
      if(proposed.because.some(label=>label.startsWith('n')&&!out.has(label))){notes.push({kind:'dropped',text:'它靠的那条没有过，它也不能进',detail:{claim:proposed}});continue;}
      out.add(id);submissions.push({id,made:refs.get(id)!,draft,searchedAgainst,reviewedBy:reviewer});
    }
    // A claim that a new one contradicts stands against it too, in a new version with the same words.
    const contradicted=new Map<string,Cite[]>();
    for(const [id,item] of passed)if(out.has(id))for(const label of item.clash)contradicted.set(label,[...contradicted.get(label)??[],...item.draft.supports]);
    for(const [label,cites] of contradicted){
      const old=desk.claim(label)!;if(submissions.some(item=>item.draft.replaces?.claim.version===old.version))continue;
      const draft=opposed(old,cites,{learned:now.toISOString(),proposedBy});
      if(draft)submissions.push({id:label,made:{id:old.id,version:randomUUID()},draft,searchedAgainst:old.searchedAgainst,reviewedBy:reviewer});
    }
    return {submissions,notes,unknowns:proposal.unknowns};

    /** In the order in which they can be stored: a claim after everything it leans on. */
    function order(id:string):number{
      const depth=(at:string,seen:readonly string[]):number=>seen.includes(at)?0:1+Math.max(0,...(passed.get(at)?.proposed.because??[]).filter(label=>passed.has(label)).map(label=>depth(label,[...seen,at])));
      return depth(id,[]);
    }
  };
}
