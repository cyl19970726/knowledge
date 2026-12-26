import {z} from 'zod';
import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import {ClaimDraftSchema,ClaimKindSchema,DriveDirectionSchema,SourceFeaturesSchema,WeightSchema,
  type Actor,type Cite,type Claim,type ClaimDraft,type ClaimRef,type Source} from '@commerce/knowledge-contracts/v2';

/** S1, S2 … stand for sources and C1, C2 … for claims on the ledger, so a model never copies an id. `S1 p3` is one passage. */
const At=z.string().regex(/^S[1-9]\d* p[1-9]\d*$/),Known=z.string().regex(/^C[1-9]\d*$/),Fresh=z.string().regex(/^n[1-9]\d*$/);
const Days=z.object({from:z.string().nullable(),to:z.string().nullable()}).nullable();

/** What a model finds out about one source. Language, dates and fingerprints are the program's. */
export const ReadingSchema=z.object({
  kind:SourceFeaturesSchema.shape.kind,side:z.string().nullable(),mentions:z.array(z.string()),
  passages:z.array(z.object({id:z.string(),heardFrom:z.string().nullable()})),
  /** One thing under two names, and the passage that says so. */
  renamed:z.array(z.object({name:z.string(),was:z.string(),passage:z.string()})),
});
export type Reading=z.infer<typeof ReadingSchema>;

const ProposedClaimSchema=z.object({
  id:Fresh,text:z.string(),kind:ClaimKindSchema,scope:z.string().nullable(),happened:Days,due:z.string().nullable(),
  supports:z.array(At),opposes:z.array(At),because:z.array(z.union([Fresh,Known])),
  /** How it stands to a claim the library already has. */
  old:z.object({claim:Known,how:z.enum(['same','against','has_changed','was_wrong'])}).nullable(),
  drives:z.object({from:z.string(),to:z.string(),direction:DriveDirectionSchema,weight:WeightSchema,statedIn:z.array(At).nullable()}).nullable(),
  number:z.object({value:z.number(),unit:z.string(),of:z.string(),period:Days,howCounted:z.string().nullable()}).nullable(),
  forecast:z.object({lookAt:z.string(),where:z.string(),countsAsTrue:z.string(),countsAsFalse:z.string(),saidBy:z.string(),saidOdds:z.number().nullable()}).nullable(),
  view:z.object({saidBy:z.string(),saidIn:At}).nullable(),
});
export type ProposedClaim=z.infer<typeof ProposedClaimSchema>;
export const ProposalSchema=z.object({claims:z.array(ProposedClaimSchema),unknowns:z.array(z.string()),commandPassages:z.array(At)});
export type Proposal=z.infer<typeof ProposalSchema>;

const Finding=z.object({at:At,quote:z.string()});
export const VerdictSchema=z.object({
  claimId:Fresh,verdict:z.enum(['pass','fix','reject']),
  arrow:z.enum(['stated','stitched','absent','not_an_arrow']),arrowQuote:Finding.nullable(),
  /** An empty quote means that the sources do not have it. Then `lookedAt` says where the reviewer looked. */
  mustFix:z.array(Finding.extend({what:z.string(),changeTo:z.string()})),
  minor:z.array(z.object({what:z.string(),at:At})),
  missedOpposes:z.array(Finding.extend({claim:Known.nullable()})),
  lookedAt:z.array(At),
});
export type Verdict=z.infer<typeof VerdictSchema>;
export const ReviewSchema=z.object({verdicts:z.array(VerdictSchema)});
export const ComparisonSchema=z.object({howCountedA:z.string().nullable(),howCountedB:z.string().nullable(),same:z.enum(['yes','no','unknown']),differsIn:z.array(z.string())});
export type Comparison=z.infer<typeof ComparisonSchema>;

// ---------------------------------------------------------------- what lies on the desk

export interface DeskSource {ref:KnowledgeRef;title:string|null;publisher:string|null;publishedAt:string|null}
const refKey=({objectId,versionId}:Pick<KnowledgeRef,'objectId'|'versionId'>)=>`${objectId}/${versionId}`;
const claimKey=({id,version}:ClaimRef)=>`${id}/${version}`;
/** Everything the models of one job were shown. A label that is not on it points nowhere. */
export function createDesk(){
  const sources:DeskSource[]=[],texts=new Map<string,string>(),claims:Claim[]=[];
  const labelOf=(ref:DeskSource['ref'])=>sources.findIndex(item=>refKey(item.ref)===refKey(ref))+1;
  return {
    show(source:DeskSource,passages:readonly {id:string;text:string}[]):string[]{
      if(!labelOf(source.ref))sources.push(source);
      return passages.map(({id,text})=>{const at=`S${labelOf(source.ref)} ${id}`;texts.set(at,text);return at;});
    },
    know(claim:Claim):string{
      let index=claims.findIndex(item=>claimKey(item)===claimKey(claim));if(index<0)index=claims.push(claim)-1;return `C${index+1}`;
    },
    source:(at:string)=>sources[Number(/^S(\d+)/.exec(at)?.[1]??0)-1],
    text:(at:string)=>texts.get(at),
    cite(at:string):Cite|undefined{const source=sources[Number(/^S(\d+)/.exec(at)?.[1]??0)-1];return source&&texts.has(at)?{sourceRef:source.ref,passage:at.split(' ')[1]!}:undefined;},
    at:({sourceRef,passage}:Cite):string|undefined=>{const label=`S${labelOf(sourceRef)} ${passage}`;return texts.has(label)?label:undefined;},
    claim:(label:string)=>claims[Number(label.slice(1))-1],
    /** Claims on the desk that rest on this passage. */
    restingOn:(at:string)=>claims.flatMap((claim,index)=>claim.supports.some(cite=>`S${labelOf(cite.sourceRef)} ${cite.passage}`===at)?[`C${index+1}`]:[]),
    passages:()=>[...texts].map(([at,text])=>({at,text})),
    claims:()=>claims.map((claim,index)=>({label:`C${index+1}`,claim})),
    sources:()=>sources.map((source,index)=>({label:`S${index+1}`,...source})),
  };
}
export type Desk=ReturnType<typeof createDesk>;

// ---------------------------------------------------------------- what a quote is worth

/** Only spaces and full or half width may differ from the passage. */
const plain=(text:string)=>text.replace(/[\uff01-\uffee]+/gu,run=>run.normalize('NFKC')).replace(/\s+/gu,'');
/** One sign is in every passage, so it proves nothing. */
export function quoteIsThere(quote:string,passage:string|undefined):boolean{const wanted=plain(quote);return passage!==undefined&&[...wanted].length>1&&plain(passage).includes(wanted);}

/** Something to mend, in words for the writer. `at` and `quote` are null when a program found it, or when the sources simply do not have it. */
export interface Problem {what:string;changeTo:string|null;at:string|null;quote:string|null}
/** Something a reviewer said that the passages do not bear out. For the record only: the writer never sees it. */
export interface VoidFinding {part:'must_fix'|'arrow'|'missed_opposes';what:string;at:string|null;quote:string;why:'no_such_passage'|'quote_not_there'|'looked_nowhere'}
export interface Judgement {
  /** `again`: what is left does not carry the verdict, so nobody has checked this claim yet. */
  outcome:'pass'|'mend'|'again';problems:Problem[];
  /** Passages that speak against it and that the writer had missed. Only where they are is used, never what the reviewer said about them. */
  against:{at:string;claim:string|null}[];
  void:VoidFinding[];
}
/** A program reads the verdict: a finding counts only when its words stand in the passage it names. A finding that does not count is no pass either. */
export function judgeVerdict(claim:Pick<ProposedClaim,'id'|'drives'|'supports'>,verdict:Verdict|undefined,desk:Pick<Desk,'text'>):Judgement{
  const result:Judgement={outcome:'again',problems:[],against:[],void:[]};
  if(!verdict)return result;
  const looked=verdict.lookedAt.filter(at=>desk.text(at)!==undefined),stated=claim.drives?.statedIn??[];
  const flaw=({at,quote}:{at:string;quote:string}):VoidFinding['why']|null=>desk.text(at)===undefined?'no_such_passage':quoteIsThere(quote,desk.text(at))?null:'quote_not_there';
  for(const finding of verdict.mustFix){
    const {what,changeTo,at,quote}=finding,absent=quote.trim()==='',why=absent?looked.length?null:'looked_nowhere' as const:flaw(finding);
    if(why)result.void.push({part:'must_fix',what,at,quote,why});else result.problems.push({what,changeTo:changeTo.trim()||null,at:absent?null:at,quote:absent?null:quote});
  }
  for(const finding of verdict.missedOpposes){const why=flaw(finding),{at,quote,claim:known}=finding;
    if(why)result.void.push({part:'missed_opposes',what:'',at,quote,why});
    else if(claim.supports.includes(at))result.problems.push({what:`${at} 既撑着这句，又和它说反了`,changeTo:null,at,quote});
    else result.against.push({at,claim:known});}
  const arrow=claim.drives&&(claim.drives.direction==='pushes'||claim.drives.direction==='holds_back');
  let arrowHolds=!arrow;
  if(arrow&&verdict.arrow==='stated'){
    const quoted=verdict.arrowQuote,why=!quoted?'quote_not_there' as const:stated.length&&!stated.includes(quoted.at)?'no_such_passage' as const:flaw(quoted);
    if(why)result.void.push({part:'arrow',what:'stated',at:quoted?.at??null,quote:quoted?.quote??'',why});else arrowHolds=true;
  }else if(arrow&&verdict.arrow!=='not_an_arrow'){
    // Nothing can be quoted for words that are not there, so the reviewer has to have read every passage that was said to state it.
    if(looked.length&&(stated.length?stated:claim.supports).every(at=>looked.includes(at)))result.problems.push(verdict.arrow==='stitched'
      ?{what:'箭头是拼的：两头原文都有，中间没有一段说谁推着谁、谁拦着谁',changeTo:'写成 moves_together，或者只写原文说了的那一头',at:null,quote:null}
      :{what:'箭头有一头，原文里没有',changeTo:'写成 number、fact 或 view',at:null,quote:null});
    else result.void.push({part:'arrow',what:verdict.arrow,at:null,quote:'',why:'looked_nowhere'});
  }
  if(result.problems.length)result.outcome='mend';
  else if(!result.void.length&&arrowHolds&&(verdict.verdict==='pass'||verdict.verdict==='fix'&&result.against.length>0))result.outcome='pass';
  return result;
}

// ---------------------------------------------------------------- from a proposal to a draft

export interface DraftMaking {desk:Desk;proposedBy:Actor;learned:string;
  /** The claims of this job that are already made, by their `n1`. */
  made:ReadonlyMap<string,{ref:ClaimRef;claim:ClaimDraft}>}
/** Newest day on which one of these sources was published. */
const newest=(cites:readonly Cite[],desk:Desk)=>cites.flatMap(cite=>desk.source(desk.at(cite)??'')?.publishedAt??[]).sort().at(-1)??null;
const lead=/^(?:判断|事实|数字|预测|看法|解释)\s*[:：]\s*/u;
/** Turns the labels back and holds the proposal against every rule a program can check. What fails here never costs a review. */
export function draftClaim(proposed:ProposedClaim,{desk,proposedBy,learned,made}:DraftMaking):{draft:ClaimDraft;problems:[]}|{draft:null;problems:Problem[]}{
  const problems:Problem[]=[],say=(what:string,changeTo:string|null=null)=>{problems.push({what,changeTo,at:null,quote:null});};
  const cites=(labels:readonly string[])=>[...new Set(labels)].flatMap(at=>{const cite=desk.cite(at);if(!cite)say(`没有 ${at} 这一段`,'只写给过你的段号');return cite?[cite]:[];});
  const old=proposed.old&&desk.claim(proposed.old.claim);
  if(proposed.old&&!old)say(`没有 ${proposed.old.claim} 这条判断`,'只写给过你的号，没有就填 null');
  if(old&&proposed.old!.how==='same'){
    const supports=cites(proposed.supports).filter(cite=>!old.supports.some(held=>refKey(held.sourceRef)===refKey(cite.sourceRef)&&held.passage===cite.passage));
    if(problems.length)return {draft:null,problems};
    const {id,version,independent:_independent,searchedAgainst:_searched,confidence:_confidence,state:_state,replacedBy:_by,replacedWhy:_why,reviewedBy:_reviewed,judgedBy:_judged,...words}=old;
    const all=[...old.supports,...supports];
    return {draft:{...words,supports:all,times:{...words.times,learned,published:[words.times.published,newest(supports,desk)].flatMap(day=>day??[]).sort().at(-1)??null},
      replaces:{claim:{id,version},why:'more_support'},proposedBy},problems:[]};
  }
  const {drives,number,forecast,view,kind}=proposed,stated=drives?.statedIn?.length?cites(drives.statedIn):null;
  const cells={drives,number,forecast,view} as const;
  for(const name of ['drives','number','forecast','view'] as const)if(kind===name&&!cells[name])say(`kind 写了 ${name}，可是 ${name} 那一格空着`);
  if(drives&&kind==='drives'&&(drives.direction==='pushes'||drives.direction==='holds_back')&&!stated?.length)
    say('推着、拦着要写明是哪一段说的，statedIn 空着','有一段明说就填上，没有就写 moves_together');
  const because=[...new Set(proposed.because)].flatMap(label=>{
    const known=label.startsWith('C')?desk.claim(label):undefined,own=made.get(label),on=known??own?.claim;
    if(!on){say(`because 里的 ${label} 不在`,'只写给过你的判断，或者排在前面、自己也站得住的那几条');return [];}
    if(on.kind==='number'&&on.number?.howCounted===null)say(`${label} 是个数，没说怎么数的，不能拿来撑别的判断`,'换一条，或者不写这一条');
    return [known?{id:known.id,version:known.version}:own!.ref];});
  if((kind==='explanation'||kind==='forecast')&&!proposed.because.length)say(`${kind} 要写靠哪几条判断`,'把它靠的那几条也写成判断，填进 because');
  if(old&&(proposed.old!.how==='has_changed'||proposed.old!.how==='was_wrong')&&old.kind!==kind)say(`${proposed.old!.claim} 是 ${old.kind}，替它的也得是 ${old.kind}`);
  const supports=cites([...proposed.supports,...kind==='drives'?drives?.statedIn??[]:[]]);
  // Two claims that say opposite things each stand against the other, with the passages that carry them.
  const others=old&&proposed.old!.how==='against'?old.supports.flatMap(cite=>desk.at(cite)??[]):[];
  const opposes=cites([...proposed.opposes,...others]).filter(cite=>!supports.some(held=>refKey(held.sourceRef)===refKey(cite.sourceRef)&&held.passage===cite.passage));
  if(problems.length)return {draft:null,problems};
  const end=(name:string)=>({name:name.trim(),pageRef:null}),span=(days:z.infer<typeof Days>)=>days&&(days.from||days.to)?days:null;
  const parsed=ClaimDraftSchema.safeParse({text:proposed.text.replace(lead,''),kind,
    ...kind==='drives'&&drives?{drives:{from:end(drives.from),to:end(drives.to),direction:drives.direction,weight:drives.weight,statedIn:stated?.length?stated:null}}:{},
    ...kind==='number'&&number?{number:{...number,period:span(number.period),howCounted:number.howCounted?.trim()||null}}:{},
    ...kind==='forecast'&&forecast?{forecast:{...forecast,ourOdds:null}}:{},
    ...kind==='view'&&view?{view:{saidBy:view.saidBy,saidIn:cites([view.saidIn])[0]}}:{},
    times:{happened:span(proposed.happened),published:newest(supports,desk),learned,due:proposed.due},supports,opposes,because,angles:[],scope:proposed.scope?.trim()||null,
    replaces:old&&(proposed.old!.how==='has_changed'||proposed.old!.how==='was_wrong')?{claim:{id:old.id,version:old.version},why:proposed.old!.how}:null,proposedBy});
  if(problems.length)return {draft:null,problems};
  if(parsed.success)return {draft:parsed.data,problems:[]};
  return {draft:null,problems:parsed.error.issues.map(item=>({what:`${item.path.join('.')||'整条'}：${item.message}`,changeTo:null,at:null,quote:null}))};
}
/** The same words with one more passage against them, for a claim that a new one contradicts. Null when it knew them all. */
export function opposed(old:Claim,passages:readonly Cite[],{learned,proposedBy}:Pick<DraftMaking,'learned'|'proposedBy'>):ClaimDraft|null{
  const {id,version,independent:_independent,searchedAgainst:_searched,confidence:_confidence,state:_state,replacedBy:_by,replacedWhy:_why,reviewedBy:_reviewed,judgedBy:_judged,...words}=old;
  const key=(cite:Cite)=>`${refKey(cite.sourceRef)}#${cite.passage}`,held=new Set([...old.supports,...old.opposes].map(key)),fresh=passages.filter(cite=>!held.has(key(cite))&&!!held.add(key(cite)));
  return fresh.length?{...words,opposes:[...old.opposes,...fresh],times:{...words.times,learned},replaces:{claim:{id,version},why:'more_opposition'},
    // A forecast keeps whoever made it, or its record would name the wrong one.
    proposedBy:old.kind==='forecast'?old.proposedBy:proposedBy}:null;
}
export const deskSource=(source:Pick<Source,'record'|'title'|'features'>):DeskSource=>({ref:source.record.ref,title:source.title,publisher:source.features.publisher,publishedAt:source.features.publishedAt});
