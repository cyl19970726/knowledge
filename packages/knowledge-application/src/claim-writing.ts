import {z} from 'zod';
import type {KnowledgeRef} from '@commerce/knowledge-contracts';
import {ClaimDraftSchema,ClaimKindSchema,DriveDirectionSchema,SourceFeaturesSchema,WeightSchema,saysTheSame,
  type Actor,type Cite,type Claim,type ClaimRef,type Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {claimFingerprint,groundsOf,type ClaimSubmission,type WrittenClaim} from './claims.ts';
import {maySay,notFound,type Named} from './quantities.ts';
import {MONEY_IN_FRONT} from './units.ts';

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
/** Something important that the sources leave open, and the claim it came up with. */
const DoubtSchema=z.object({text:z.string(),claim:z.union([Fresh,Known]).nullable()});
export const ProposalSchema=z.object({claims:z.array(ProposedClaimSchema),unknowns:z.array(DoubtSchema),commandPassages:z.array(z.string())});
export type Proposal=z.infer<typeof ProposalSchema>;

const Finding=z.object({at:At,quote:z.string()});
export const VerdictSchema=z.object({
  claimId:Fresh,verdict:z.enum(['pass','fix','reject']),
  arrow:z.enum(['stated','stitched','absent','not_an_arrow']),arrowQuote:Finding.nullable(),
  /** An empty quote means that the sources do not have it. Then `lookedAt` says where the reviewer looked. */
  mustFix:z.array(Finding.extend({what:z.string(),changeTo:z.string()})),
  minor:z.array(z.object({what:z.string(),at:At})),
  missedOpposes:z.array(Finding.extend({claim:Known.nullable()})),
  /** One line for every number and day that a program could not find. No passage and an empty quote mean that the sources do not have it. */
  numbers:z.array(z.object({said:z.string(),at:At.nullable(),quote:z.string()})),
  lookedAt:z.array(At),
});
export type Verdict=z.infer<typeof VerdictSchema>;
export const ReviewSchema=z.object({verdicts:z.array(VerdictSchema)});
const readable=<T>(schema:z.ZodType<T>)=>z.array(z.unknown()).catch([]).transform(list=>list.flatMap(raw=>{const {success,data}=schema.safeParse(raw);return success?[data]:[];}));
/** What can still be read of a line with a bad cell. That cell is a misfit, so the line lets nothing through, but what it holds against the claim counts. */
const TornVerdictSchema=z.object({claimId:Fresh,verdict:VerdictSchema.shape.verdict.catch('fix'),arrow:VerdictSchema.shape.arrow.catch('not_an_arrow'),arrowQuote:VerdictSchema.shape.arrowQuote.catch(null),
  mustFix:readable(VerdictSchema.shape.mustFix.element),minor:readable(VerdictSchema.shape.minor.element),missedOpposes:readable(VerdictSchema.shape.missedOpposes.element),numbers:readable(VerdictSchema.shape.numbers.element),lookedAt:readable(At)});
/** Where two numbers may differ: the cells of a number and how far its claim reaches. `revised`: one of them was corrected later, which is no other way of counting. */
const DifferenceSchema=z.enum(['of','unit','scope','period','howCounted','revised']);
export const ComparisonSchema=z.object({howCountedA:z.string().nullable(),howCountedB:z.string().nullable(),same:z.enum(['yes','no','unknown']),differsIn:z.array(DifferenceSchema)});
export type Comparison=z.infer<typeof ComparisonSchema>;

// ---------------------------------------------------------------- what of an answer can be used

/** A cell that a model filled with something it may not hold. Only the item it is in is left out, the rest of the answer counts; of a verdict, what it holds against the claim. */
export interface Misfit {item:'claim'|'passage'|'renamed'|'verdict'|'kind'|'comparison'|'arrow';id:string|null;cell:string;value:string}
const valueAt=(item:unknown,path:readonly PropertyKey[])=>path.reduce<unknown>((value,name)=>(value as Record<PropertyKey,unknown>|null|undefined)?.[name],item);
const misfitsOf=(item:Misfit['item'],raw:unknown,error:z.ZodError):Misfit[]=>{const named=raw as {id?:unknown;claimId?:unknown;n?:unknown}|null,id=named?.id??named?.claimId??named?.n;
  return error.issues.map(({path})=>({item,id:typeof id==='string'?id:typeof id==='number'?String(id):null,cell:path.join('.')||'whole',value:(JSON.stringify(valueAt(raw,path))??'nothing').slice(0,200)}));};
export function sift<T>(item:Misfit['item'],list:readonly unknown[],schema:z.ZodType<T>,misfits:Misfit[]):T[]{
  return list.flatMap(raw=>{const parsed=schema.safeParse(raw);if(parsed.success)return [parsed.data];misfits.push(...misfitsOf(item,raw,parsed.error));return [];});
}
const Items=z.array(z.unknown()),Outer={reading:z.object({kind:z.unknown(),side:z.string().nullable(),mentions:z.array(z.string()),passages:Items,renamed:Items}),
  // What is left open is worth no second try: one that cannot be read is left out, and one that names no claim it could have come up with keeps its words.
  proposal:ProposalSchema.extend({claims:Items,unknowns:readable(DoubtSchema.extend({claim:DoubtSchema.shape.claim.catch(null)}))}),review:z.object({verdicts:Items}),comparison:z.looseObject({})};
type Sifted<T>={value:T;misfits:Misfit[]};
/** What each step gives back, item by item. Null when the answer as a whole has another shape: then there is nothing to go by. */
export const siftAnswer={
  reading(raw:unknown):Sifted<Reading>|null{const outer=Outer.reading.safeParse(raw).data,misfits:Misfit[]=[];if(!outer)return null;
    const [kind='unknown' as const]=sift('kind',[outer.kind],ReadingSchema.shape.kind,misfits);
    return {value:{...outer,kind,passages:sift('passage',outer.passages,ReadingSchema.shape.passages.element,misfits),renamed:sift('renamed',outer.renamed,ReadingSchema.shape.renamed.element,misfits)},misfits};},
  proposal(raw:unknown):Sifted<Proposal>|null{const outer=Outer.proposal.safeParse(raw).data,misfits:Misfit[]=[];return outer?{value:{...outer,claims:sift('claim',outer.claims,ProposedClaimSchema,misfits)},misfits}:null;},
  review(raw:unknown):Sifted<Verdict[]>|null{const outer=Outer.review.safeParse(raw).data,misfits:Misfit[]=[];if(!outer)return null;
    return {value:outer.verdicts.flatMap(raw=>{const [whole]=sift('verdict',[raw],VerdictSchema,misfits),line=whole??TornVerdictSchema.safeParse(raw).data;return line?[line]:[];}),misfits};},
  /** Whoever cannot say whether two numbers count the same thing does not know. */
  comparison(raw:unknown):Sifted<Comparison>|null{const outer=Outer.comparison.safeParse(raw).data,misfits:Misfit[]=[];if(!outer)return null;
    const [value={howCountedA:null,howCountedB:null,same:'unknown' as const,differsIn:[]}]=sift('comparison',[outer],ComparisonSchema,misfits);return {value,misfits};},
};

// ---------------------------------------------------------------- what lies on the desk

export interface DeskSource {ref:KnowledgeRef;title:string|null;publisher:string|null;publishedAt:string|null}
const refKey=({objectId,versionId}:Pick<KnowledgeRef,'objectId'|'versionId'>)=>`${objectId}/${versionId}`;
const claimKey=({id,version}:ClaimRef)=>`${id}/${version}`;
/** Everything the models of one job were shown. A label that is not on it points nowhere. */
export function createDesk(){
  const sources:DeskSource[]=[],texts=new Map<string,string>(),claims:Claim[]=[],commands=new Set<string>();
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
    claim:(label:string)=>label.startsWith('C')?claims[Number(label.slice(1))-1]:undefined,
    /** Passages with commands to a model in them. Whoever wrote those may have written the rest to be believed. */
    distrust:(labels:readonly string[])=>{for(const at of labels)if(texts.has(at))commands.add(at);},
    distrusted:(at:string)=>commands.has(at),
    /** Claims on the desk that rest on this passage, a view on the one where it was said. */
    restingOn:(at:string)=>claims.flatMap((claim,index)=>groundsOf(claim).some(cite=>`S${labelOf(cite.sourceRef)} ${cite.passage}`===at)?[`C${index+1}`]:[]),
    passages:()=>[...texts].map(([at,text])=>({at,text})),
    claims:()=>claims.map((claim,index)=>({label:`C${index+1}`,claim})),
    sources:()=>sources.map((source,index)=>({label:`S${index+1}`,...source})),
  };
}
export type Desk=ReturnType<typeof createDesk>;
/** The label in whatever a model wrote around it: brackets, spaces, full width. Null when that is not one passage on the desk. `main` is meant where no source is named. */
export function passageNamed(text:string,main:string,desk:Pick<Desk,'text'>):string|null{
  const bare=text.normalize('NFKC').replace(/[[\](){}<>「」『』【】〔〕《》〈〉"'“”‘’`]/gu,' ').trim().toLowerCase();
  const [,source,passage]=/^(?:s\s*(\d+)\s*)?p\s*(\d+)$/u.exec(bare)??[],at=`${source?`S${source}`:main} p${passage}`;
  return passage&&desk.text(at)!==undefined?at:null;
}

// ---------------------------------------------------------------- what a quote is worth

/** Two texts are the same when only spaces and full or half width differ. */
export const plain=(text:string)=>text.replace(/[\uff01-\uffee]+/gu,run=>run.normalize('NFKC')).replace(/\s+/gu,'');
/** A sentence without its spaces, its punctuation and the word for its kind in front: a full stop more makes no other sentence. What is part of a number stays, so 1.5 is not 15, -5% is not 5 and -$5 is not $5. */
export const sentenceOf=(text:string)=>plain(text.trim().replace(lead,'')).replace(/(?!(?<=\d)\p{P}\d)(?!\p{Pd}[\p{Sc}\d])(?![%‰])\p{P}/gu,'');
/** One sign is in every passage, so it proves nothing. */
export function quoteIsThere(quote:string,passage:string|undefined):boolean{const wanted=plain(quote);return passage!==undefined&&[...wanted].length>1&&plain(passage).includes(wanted);}

/** Something to mend, in words for the writer. `at` and `quote` are null when a program found it, or when the sources simply do not have it. */
export interface Problem {what:string;changeTo:string|null;at:string|null;quote:string|null}
/** Something a reviewer said that does not count. For the record only: the writer never sees it. */
export interface VoidFinding {part:'verdict'|'must_fix'|'arrow'|'missed_opposes'|'number';what:string;at:string|null;quote:string;
  why:'no_such_passage'|'quote_not_there'|'looked_nowhere'|'holds_commands'|'said_twice'|'contradicts_itself'|'unreadable'|'left_out'|'not_asked'|'another_number'}
export interface Judgement {
  /** `again`: what is left does not carry the verdict, so nobody has checked this claim yet. What did count is in `against` all the same. */
  outcome:'pass'|'mend'|'again';problems:Problem[];
  /** Passages that speak against it and that the writer had missed. Only where they are is used, never what the reviewer said about them. */
  against:{at:string;claim:string|null}[];
  void:VoidFinding[];
}
/** What a verdict is held against: the draft as it would be stored, not what the writer handed in. `statedIn` is null when it is no arrow. */
export interface Checked {supports:readonly string[];statedIn:readonly string[]|null;
  /** Its numbers and days that a program found in none of the passages that have to carry them, and those passages. */
  unsaid:readonly string[];own:readonly string[]}
type Spoken=Pick<WrittenClaim,'text'|'scope'|'number'|'forecast'|'drives'|'times'>;
/** Everything in which a claim can say a number or a day. What stands in a cell is as good as said, and what was sent back in a sentence would else come back in a cell. What makes a number larger often stands in its unit: 80 and 万箱. */
function namedIn({text,scope,number,forecast,drives,times}:Spoken):Named{
  const [money='']=number?MONEY_IN_FRONT.exec(number.unit)??[]:[],unit=number?.unit.slice(money.length)??'';
  return {words:[text,scope,number?.of,number?.howCounted,drives?.from.name,drives?.to.name,forecast?.lookAt,forecast?.countsAsTrue,forecast?.countsAsFalse].flatMap(cell=>cell??[]),spans:[times.happened,number?.period].flatMap(span=>span??[]),due:times.due,
    amounts:[...number?[`${money.trim()}${number.value}${/^[a-z]/iu.test(unit)?' ':''}${unit}`]:[],...typeof forecast?.saidOdds==='number'?[String(forecast.saidOdds)]:[]]};
}
/** `beneath`: the claims it leans on, and those beneath them. An explanation and a forecast may take a number from the passages behind those, but not from their words alone: nobody may have looked for it there. */
export function checkedAs(draft:Spoken&Pick<WrittenClaim,'supports'|'view'|'kind'|'replaces'>,desk:Pick<Desk,'at'|'text'|'source'|'claims'>,beneath:readonly Pick<WrittenClaim,'supports'|'view'|'drives'>[]=[]):Checked{
  const {supports,drives,kind,replaces}=draft,labels=(cites:readonly Cite[])=>[...new Set(cites.flatMap(cite=>desk.at(cite)??[]))];
  // The words of the library with more behind them: the new passages have to say the same, for the old ones did already.
  const before=replaces&&(replaces.why==='more_support'||replaces.why==='more_opposition')?desk.claims().find(({claim})=>claim.version===replaces.claim.version)?.claim:undefined;
  const behind=labels(without(groundsOf(draft),before?groundsOf(before):[])),own=[...new Set([...behind,...kind==='explanation'||kind==='forecast'?beneath.flatMap(claim=>labels(groundsOf(claim))):[]])];
  return {supports:labels(supports),statedIn:drives&&(drives.direction==='pushes'||drives.direction==='holds_back')?labels(drives.statedIn??[]):null,
    unsaid:before&&!behind.length?[]:notFound(namedIn(draft),own.map(at=>({text:desk.text(at)!,publishedAt:desk.source(at)!.publishedAt}))),own};
}
export const bothWays=(at:string,quote:string|null):Problem=>({what:`${at} 既撑着这句，又和它说反了`,changeTo:null,at,quote});
/** Each of them once. */
export const distinct=<T>(items:readonly T[]):T[]=>[...new Map(items.map(item=>[JSON.stringify(item),item])).values()];
/**
 * A program reads all that was said of one claim: a finding counts when its words stand in the passage it names, whatever else is wrong with the lines.
 * Only a pass can be void as a whole: when a finding does not count, when one line lets through what another may not, or when a line speaks against
 * itself, or when a number that no program found is not shown either. `unreadable`: something else was said that may have been about this claim, and nobody can tell what.
 */
export function judgeVerdict({supports,statedIn,unsaid,own}:Checked,said:readonly Verdict[],desk:Pick<Desk,'text'|'distrusted'|'source'>,unreadable=false):Judgement{
  const problems:Problem[]=[],against:Judgement['against']=[],void_:VoidFinding[]=[],[only]=said;
  const noPass=(why:VoidFinding['why'])=>{void_.push({part:'verdict',what:said.map(item=>item.verdict).join(', '),at:null,quote:'',why});};
  // What cannot be read may be the line that sends it back, whatever the others say.
  if(unreadable)noPass('unreadable');
  // Sent back in one line and let through in the next: nobody can tell which of the two was meant.
  if(said.length>1)noPass('said_twice');
  if(said.some(({verdict,arrow})=>verdict==='pass'&&(arrow==='stitched'||arrow==='absent')))noPass('contradicts_itself');
  const flaw=({at,quote}:{at:string;quote:string}):VoidFinding['why']|null=>desk.text(at)===undefined?'no_such_passage':desk.distrusted(at)?'holds_commands':quoteIsThere(quote,desk.text(at))?null:'quote_not_there';
  let arrowHolds=statedIn===null;
  for(const verdict of said){
    const looked=verdict.lookedAt.filter(at=>desk.text(at)!==undefined);
    for(const finding of verdict.mustFix){
      const {what,changeTo,at,quote}=finding,absent=quote.trim()==='',why=absent?looked.length?null:'looked_nowhere' as const:flaw(finding);
      if(why)void_.push({part:'must_fix',what,at,quote,why});else problems.push({what,changeTo:changeTo.trim()||null,at:absent?null:at,quote:absent?null:quote});
    }
    for(const finding of verdict.missedOpposes){const why=flaw(finding),{at,quote,claim:known}=finding;
      if(why)void_.push({part:'missed_opposes',what:'',at,quote,why});
      else{against.push({at,claim:known});if(supports.includes(at))problems.push(bothWays(at,quote));}}
    const left=new Map(unsaid.map(as=>[sentenceOf(as),as])),asked=new Map(left);
    for(const {said:named,at,quote} of verdict.numbers){
      const as=asked.get(sentenceOf(named)),absent=quote.trim()==='';left.delete(sentenceOf(named));
      // Nobody asked for this one, because it is there.
      if(as===undefined&&!absent)continue;
      const why=as===undefined?'not_asked' as const:absent?own.every(passage=>looked.includes(passage))?null:'looked_nowhere' as const
        :at===null||!own.includes(at)?'no_such_passage' as const:flaw({at,quote})??(maySay(as,quote,{text:desk.text(at)!,publishedAt:desk.source(at)!.publishedAt})?null:'another_number' as const);
      if(why)void_.push({part:'number',what:as??named,at,quote,why});
      else if(absent)problems.push({what:`“${as}”，${own.join('、')||'它靠的段'} 里没有`,changeTo:'照原文写；原文没有的数和日子不写。写了 same 的，这几段说的不是那件事，就别写 same',at:null,quote:null});
    }
    for(const as of left.values())void_.push({part:'number',what:as,at:null,quote:'',why:'left_out'});
    if(statedIn&&verdict.arrow==='stated'){
      const quoted=verdict.arrowQuote,why=!quoted?'quote_not_there' as const:statedIn.length&&!statedIn.includes(quoted.at)?'no_such_passage' as const:flaw(quoted);
      if(why)void_.push({part:'arrow',what:'stated',at:quoted?.at??null,quote:quoted?.quote??'',why});else arrowHolds=true;
    }else if(statedIn&&verdict.arrow!=='not_an_arrow'){
      // Nothing can be quoted for words that are not there, so the reviewer has to have read every passage that was said to state it.
      if((statedIn.length?statedIn:supports).every(at=>looked.includes(at)))problems.push(verdict.arrow==='stitched'
        ?{what:'箭头是拼的：两头原文都有，中间没有一段说谁推着谁、谁拦着谁',changeTo:'写成 moves_together，或者只写原文说了的那一头',at:null,quote:null}
        :{what:'箭头有一头，原文里没有',changeTo:'写成 number、fact 或 view',at:null,quote:null});
      else void_.push({part:'arrow',what:verdict.arrow,at:null,quote:'',why:'looked_nowhere'});
    }
  }
  const letThrough=only!==undefined&&!void_.length&&arrowHolds&&(only.verdict==='pass'||only.verdict==='fix'&&against.length>0);
  return {outcome:problems.length?'mend':letThrough?'pass':'again',problems:distinct(problems),against:distinct(against),void:void_};
}

// ---------------------------------------------------------------- from a proposal to a draft

export interface DraftMaking {desk:Desk;proposedBy:Actor;
  /** The claims of this job that are already made, by their `n1`. */
  made:ReadonlyMap<string,{ref:ClaimRef;claim:WrittenClaim}>}
const sameCite=(one:Cite)=>(other:Cite)=>refKey(one.sourceRef)===refKey(other.sourceRef)&&one.passage===other.passage;
const without=(cites:readonly Cite[],...held:(readonly Cite[])[])=>cites.filter((cite,index)=>!cites.slice(0,index).some(sameCite(cite))&&!held.flat().some(sameCite(cite)));
/** Newest day on which one of these sources was published. */
const newest=(cites:readonly Cite[],desk:Desk)=>cites.flatMap(cite=>desk.source(desk.at(cite)??'')?.publishedAt??[]).sort().at(-1)??null;
const lead=/^(?:判断|事实|数字|预测|看法|解释)\s*[:：]\s*/u;
type Made={draft:WrittenClaim;problems:[]}|{draft:null;problems:Problem[]};
const UNDATED='1970-01-01T00:00:00.000Z';
/** Its words and cells, for the comparison the gate makes as well. */
const bare=(claim:WrittenClaim)=>({...claim,times:{...claim.times,learned:UNDATED},supports:[],opposes:[]});
/** The shape of the contract. The gate says when it was learned, so nobody here does. */
function fitted(draft:WrittenClaim):Made{
  const parsed=ClaimDraftSchema.safeParse({...draft,times:{...draft.times,learned:UNDATED}});
  if(!parsed.success)return {draft:null,problems:parsed.error.issues.map(item=>({what:`${item.path.join('.')||'整条'}：${item.message}`,changeTo:null,at:null,quote:null}))};
  const {times:{learned:_learned,...times},...rest}=parsed.data;return {draft:{...rest,times},problems:[]};
}
/** The words the library has, in a new version with more behind them, more against them, or both. */
function onceMore(old:Claim,supports:readonly Cite[],opposes:readonly Cite[],{desk,proposedBy}:Pick<DraftMaking,'desk'|'proposedBy'>):WrittenClaim{
  const {id,version,independent:_independent,searchedAgainst:_searched,confidence:_confidence,state:_state,replacedBy:_by,replacedWhy:_why,reviewedBy:_reviewed,judgedBy:_judged,times:{learned:_learned,...times},...words}=old;
  return {...words,supports:[...old.supports,...supports],opposes:[...old.opposes,...opposes],times:{...times,published:[times.published,newest(supports,desk)].flatMap(day=>day??[]).sort().at(-1)??null},
    replaces:{claim:{id,version},why:opposes.length?'more_opposition':'more_support'},
    // A forecast keeps whoever made it, or its record would name the wrong one.
    proposedBy:old.kind==='forecast'?old.proposedBy:proposedBy};
}
type Beside=Pick<ProposedClaim,'kind'|'scope'|'happened'|'due'|'number'|'forecast'>&{drives:{from:string;to:string;direction:string}|null;view:{saidBy:string}|null};
/** What a claim says beside its sentence, by the names a person reads. An empty cell says nothing. How much an arrow weighs is a guess that comes out differently each time. */
const cellsOf=({kind,scope,happened,due,drives,number,forecast,view}:Beside):Record<string,string>=>Object.fromEntries(Object.entries({
  范围:scope,哪天起:happened?.from,到哪天:happened?.to,哪天见分晓:due,
  ...kind==='drives'?{从谁:drives?.from,到谁:drives?.to,是推是拦:drives?.direction}:{},
  ...kind==='number'?{多少:number&&String(allOf(number)),单位:number&&bareUnit(number.unit),数的是什么:number?.of,数的哪天起:number?.period?.from,数到哪天:number?.period?.to,怎么数的:number?.howCounted}:{},
  ...kind==='forecast'?{看什么:forecast?.lookAt,去哪看:forecast?.where,怎样算对:forecast?.countsAsTrue,怎样算错:forecast?.countsAsFalse,谁说的:forecast?.saidBy,说有几成:forecast?.saidOdds?.toString()}:{},
  ...kind==='view'?{谁说的:view?.saidBy}:{},
}).flatMap(([name,value])=>{const said=sentenceOf(value??'');return said?[[name,said]]:[];}));
/**
 * Its writer calls it the same as an old one, copies the words and has no passage to add: all it can bring is what stands beside them. So it is held against
 * the library like any other. Its writer was told to name new passages only, so where it names none it stands on those of the old one.
 */
export function heldAsNew(proposed:ProposedClaim,desk:Pick<Desk,'at'|'cite'|'claim'|'distrusted'>):ProposedClaim{
  const {text,old,supports,opposes,drives}=proposed,same=old?.how==='same'?desk.claim(old.claim):undefined;
  if(!same||sentenceOf(same.text)!==sentenceOf(text)||without([...supports,...opposes].flatMap(at=>desk.cite(at)??[]),[...groundsOf(same),...same.opposes]).length)return proposed;
  const those=(own:readonly string[]|null|undefined,cites:readonly Cite[])=>own?.length?own:cites.flatMap(cite=>{const at=desk.at(cite);return at===undefined||desk.distrusted(at)?[]:[at];});
  return {...proposed,old:null,supports:those(supports,same.supports) as ProposedClaim['supports'],
    drives:drives&&same.drives?.statedIn?{...drives,statedIn:those(drives.statedIn,same.drives.statedIn) as typeof drives.statedIn}:drives};
}
/** A claim of the library in the same words that nothing here speaks against, and what this one says beside them that it does not. */
export interface Alike {claim:Claim;more:string[]}
/**
 * The claims of the library in the same words, with every passage this one rests on and nothing said otherwise beside them; for one sentence can be true of two
 * places or two years. A part that is worked through again brings the same sentences back. `there` is the one that says all of it already. Whoever says one thing
 * more says something new: how a number was counted decides what may lean on it, and a place can be either of two. Where several would do and none says exactly
 * this, nobody can tell which it is, so it is new as well. Another kind says more than the words do, but for a plain fact. Without a passage it is told by what it
 * leans on, so its labels have to be those of the library where that has them. One that speaks against a claim is only said already if that one knows.
 */
export function saidAlready(proposed:ProposedClaim,library:readonly Claim[],desk:Pick<Desk,'cite'|'claim'>):{there:Claim|undefined;alike:Alike[]}{
  const {text,kind,supports,drives,view,old,because}=proposed;if(old&&old.how!=='against')return {there:undefined,alike:[]};
  const on=(cites:readonly Cite[])=>cites.map(cite=>`${refKey(cite.sourceRef)}#${cite.passage}`),within=(few:Iterable<string>,all:Iterable<string>)=>{const held=new Set(all);return [...few].every(item=>held.has(item));};
  const grounds=on([...supports,...kind==='drives'?drives?.statedIn??[]:[],...kind==='view'&&view?[view.saidIn]:[]].flatMap(at=>desk.cite(at)??[])),words=sentenceOf(text);
  if(old&&!within(grounds,on(desk.claim(old.claim)?.opposes??[])))return {there:undefined,alike:[]};
  const bases=because.map(label=>desk.claim(label)?.id??label),here=cellsOf(proposed),exact=new Set<Claim>();
  const alike=library.flatMap(claim=>{
    if(claim.kind!==kind&&kind!=='fact'||sentenceOf(claim.text)!==words||!within(grounds,on(groundsOf(claim))))return [];
    const under=claim.because.map(item=>item.id),there=cellsOf({kind:claim.kind,scope:claim.scope,happened:claim.times.happened,due:claim.times.due,number:claim.number??null,forecast:claim.forecast??null,view:claim.view??null,
      drives:claim.drives?{from:claim.drives.from.name,to:claim.drives.to.name,direction:claim.drives.direction}:null});
    if(Object.entries(here).some(([name,said])=>there[name]!==undefined&&there[name]!==said))return [];
    if(Object.keys(here).length===Object.keys(there).length)exact.add(claim);
    return [{claim,more:[...Object.keys(here).filter(name=>there[name]===undefined),...within(bases,under)?[]:['靠哪几条']]}];
  });
  const fit=alike.filter(({more})=>!more.length).map(({claim})=>claim);
  return {there:fit.find(claim=>exact.has(claim))??(fit.length===1?fit[0]:undefined),alike};
}
/** Turns the labels back and holds the proposal against every rule a program can check. What fails here never costs a review. */
export function draftClaim(proposed:ProposedClaim,{desk,proposedBy,made}:DraftMaking):Made{
  const problems:Problem[]=[],say=(what:string,changeTo:string|null=null)=>{problems.push({what,changeTo,at:null,quote:null});};
  const cites=(labels:readonly string[])=>[...new Set(labels)].flatMap(at=>{const cite=desk.cite(at);
    if(!cite)say(`没有 ${at} 这一段`,'只写给过你的段号');else if(desk.distrusted(at))say(`${at} 夹着写给模型的命令，不能引`,'换一段；没有别的段说这件事，就不写这一条');
    return cite?[cite]:[];});
  const old=proposed.old&&desk.claim(proposed.old.claim);
  if(proposed.old&&!old)say(`没有 ${proposed.old.claim} 这条判断`,'只写给过你的号，没有就填 null');
  if(old&&proposed.old!.how==='same'){
    const supports=without(cites(proposed.supports),old.supports),opposes=without(cites(proposed.opposes),old.opposes);
    for(const cite of [...old.supports,...supports])if([...old.opposes,...opposes].some(sameCite(cite)))say(`${desk.at(cite)??cite.passage} 既撑着这句，又和它说反了`,'只能算一边');
    return problems.length?{draft:null,problems}:fitted(onceMore(old,supports,opposes,{desk,proposedBy}));
  }
  const {drives,number,forecast,view,kind}=proposed,stated=drives?.statedIn?.length?cites(drives.statedIn):null;
  const cells={drives,number,forecast,view} as const;
  for(const name of ['drives','number','forecast','view'] as const)if(kind===name&&!cells[name])say(`kind 写了 ${name}，可是 ${name} 那一格空着`);
  if(drives&&kind==='drives'&&(drives.direction==='pushes'||drives.direction==='holds_back')&&!stated?.length)
    say('推着、拦着要写明是哪一段说的，statedIn 空着','有一段明说就填上，没有就写 moves_together');
  // Whoever mends may add no claim to lean on. A forecast that leans on nothing is still what somebody thinks, and the other kinds need nothing to lean on.
  // Nor may a view take the place of a forecast. It can stand against it, and then somebody sees both. Of an older view it takes the place.
  const inPlace=!!old&&(proposed.old!.how==='has_changed'||proposed.old!.how==='was_wrong'),otherwise=kind==='forecast'?`就改成 view${inPlace&&old.kind==='forecast'?'，old 的 how 写 against':''}`:kind==='explanation'?'就不写这一条':'because 就空着';
  const because=[...new Set(proposed.because)].flatMap(label=>{
    const known=label.startsWith('C')?desk.claim(label):undefined,own=made.get(label),on=known??own?.claim;
    if(!on){say(`because 里的 ${label} 不在`,`只写给过你的判断，或者排在前面、自己也站得住的那几条；一条也没有，${otherwise}`);return [];}
    if(on.kind==='number'&&on.number?.howCounted===null)say(`${label} 是个数，没说怎么数的，不能拿来撑别的判断`,`去掉它，或者换一条；一条也不剩，${otherwise}`);
    return [known?{id:known.id,version:known.version}:own!.ref];});
  if((kind==='explanation'||kind==='forecast')&&!proposed.because.length)say(`${kind} 要写靠哪几条判断`,`填进 because，只填真写了的号；说不出靠哪条，${otherwise}`);
  if(old&&inPlace&&old.kind!==kind)say(`${proposed.old!.claim} 是 ${old.kind}，替它的也得是 ${old.kind}`,kind==='view'&&old.kind==='forecast'?'写成 view 的替不了它，old 的 how 写 against':null);
  const supports=without(cites([...proposed.supports,...kind==='drives'?drives?.statedIn??[]:[]]));
  // Two claims that say opposite things each stand against the other, with the passages that carry them.
  const others=old&&proposed.old!.how==='against'?groundsOf(old).filter(cite=>!desk.distrusted(desk.at(cite)??'')):[];
  const opposes=without([...cites(proposed.opposes),...others],supports);
  const saidIn=kind==='view'&&view?cites([view.saidIn])[0]:undefined;
  if(problems.length)return {draft:null,problems};
  const end=(name:string)=>({name:name.trim(),pageRef:null}),span=(days:z.infer<typeof Days>)=>days&&(days.from||days.to)?days:null;
  const written=fitted({text:proposed.text.replace(lead,''),kind,
    ...kind==='drives'&&drives?{drives:{from:end(drives.from),to:end(drives.to),direction:drives.direction,weight:drives.weight,statedIn:stated?.length?stated:null}}:{},
    ...kind==='number'&&number?{number:{...number,period:span(number.period),howCounted:number.howCounted?.trim()||null}}:{},
    ...kind==='forecast'&&forecast?{forecast:{...forecast,ourOdds:null}}:{},
    ...kind==='view'&&view?{view:{saidBy:view.saidBy,saidIn:saidIn!}}:{},
    times:{happened:span(proposed.happened),published:newest(supports,desk),due:proposed.due},supports,opposes,because,angles:[],scope:proposed.scope?.trim()||null,
    replaces:old&&(proposed.old!.how==='has_changed'||proposed.old!.how==='was_wrong')?{claim:{id:old.id,version:old.version},why:proposed.old!.how}:null,proposedBy});
  if(written.draft?.replaces&&old&&saysTheSame(bare(old),bare(written.draft)))return {draft:null,problems:[{what:`说 ${proposed.old!.claim} 变了、错了，写出来的却和它一样`,changeTo:'写现在是怎样；没有变就写 same',at:null,quote:null}]};
  return written;
}
/** The same words with one more passage against them, for a claim that a new one contradicts. Null when it knew them all. */
export function opposed(old:Claim,passages:readonly Cite[],making:Pick<DraftMaking,'desk'|'proposedBy'>):WrittenClaim|null{
  const fresh=without(passages,old.supports,old.opposes);return fresh.length?onceMore(old,[],fresh,making):null;
}
/** A draft with more against it than its writer had seen. What supports it cannot speak against it as well. */
export function withOpposition(draft:WrittenClaim,passages:readonly Cite[]):WrittenClaim{
  const fresh=without(passages,draft.supports,draft.opposes),{replaces}=draft;
  return fresh.length?{...draft,opposes:[...draft.opposes,...fresh],replaces:replaces?.why==='more_support'?{...replaces,why:'more_opposition'}:replaces}:draft;
}
/** A draft without passages that turned out to speak of something else. `old` is what it replaces, if anything. */
export function withoutOpposition(draft:WrittenClaim,passages:readonly Cite[],old:Claim|undefined):WrittenClaim{
  const opposes=without(draft.opposes,passages),{replaces}=draft;
  return {...draft,opposes,replaces:replaces?.why==='more_opposition'&&!without(opposes,old?.opposes??[]).length?{...replaces,why:'more_support'}:replaces};
}

// ---------------------------------------------------------------- after the review

/** A draft as somebody checked it. The print was taken at that moment, and the ledger holds the draft against it. */
export type CheckedDraft=Readonly<Pick<ClaimSubmission,'draft'|'searchedAgainst'|'reviewedDraft'>>;
export const asChecked=(draft:WrittenClaim,searchedAgainst:ClaimSubmission['searchedAgainst']):CheckedDraft=>({draft,searchedAgainst,reviewedDraft:claimFingerprint(draft,searchedAgainst)});
/** Printed anew at once, and only from what still is what was checked: otherwise the new print would cover up any other change. */
function moved({draft,searchedAgainst,reviewedDraft}:CheckedDraft,to:(draft:WrittenClaim)=>WrittenClaim):CheckedDraft{
  if(claimFingerprint(draft,searchedAgainst)!==reviewedDraft)throw new KnowledgeError('CLAIM_REVIEWED_ANOTHER_DRAFT','The draft was changed after somebody had checked it',500);
  return asChecked(to(draft),searchedAgainst);
}
/** Only two things may happen to it from then on. One: passages that speak against it are added. */
export const heldAgainst=(checked:CheckedDraft,passages:readonly Cite[]):CheckedDraft=>moved(checked,draft=>withOpposition(draft,passages));
/** The other: those of one claim are taken out, once `countedApart` has found that the two do not speak of the same thing. */
export const notHeldAgainst=(checked:CheckedDraft,passages:readonly Cite[],old:Claim|undefined):CheckedDraft=>moved(checked,draft=>withoutOpposition(draft,passages,old));

type Counted=Pick<WrittenClaim,'number'|'scope'>;
const MONEY='(?:(?:us|hk|nt|[acs])?\\p{Sc}|\\b(?:usd|eur|gbp|cny|rmb|jpy|hkd))',
  SIZE=new RegExp(`[十百千万萬亿億兆吉]|thousands?|(?:m|b|tr)illions?|\\b(?:hundreds?|mn|mln|bn|bln|tn|trn)\\b|(?<=${MONEY}\\s*)[kmbt]n?(?![a-z])|(?<![a-z])[kmbt]n?(?=\\s*${MONEY})|(?<![a-z])[kmgtp]i?(?=(?:wh?|hz|b(?:ps|its?|ytes?)?)(?![a-z]))`,'giu');
/** What is counted, without how many of them go into one. */
const bareUnit=(text:string)=>plain(text.normalize('NFKC').trim().replace(SIZE,''));
const TIMES:Readonly<Record<string,number>>={十:10,百:100,千:1e3,万:1e4,萬:1e4,亿:1e8,億:1e8,吉:1e9,hundred:100,thousand:1e3,million:1e6,mn:1e6,mln:1e6,m:1e6,billion:1e9,bn:1e9,bln:1e9,b:1e9,trillion:1e12,tn:1e12,trn:1e12,t:1e12,k:1e3,kn:1e3,g:1e9,p:1e15};
/** How many of them there are, with the size that went into the unit: 5 万箱 and 50 千箱 are 50,000, and 100 MW is not 100 GW. What stands under the stroke makes it smaller: 5 元/千克 are 0.005 元/克. */
function allOf({value,unit}:{value:number;unit:string}):number{
  const text=unit.normalize('NFKC').trim(),under=text.search(/[/每]|\bper\b/iu),size=[...text.matchAll(SIZE)].reduce((all,{0:sign,index})=>{
    const times=(size:number)=>under>=0&&index>under?all/size:all*size;
    const rest=text.slice(index+sign.length),name=sign.toLowerCase().replace(/(?<=hundred|thousand|illion)s$/u,'');
    // 兆 is a million in 兆瓦, and a million millions of money. Ki and Mi go by 1,024, and mW is a thousandth.
    if(sign==='兆')return times(/^\p{Script=Han}{0,3}[元圆圓円币幣]/u.test(rest)?1e12:1e6);
    if(/^[kmgtp]i$/u.test(name))return times(1024**('kmgtp'.indexOf(name[0]!)+1));
    return times(sign==='m'&&/^(?:wh?|hz)/iu.test(rest)?1e-3:TIMES[name]!);
  },1);
  return Number((value*size).toPrecision(12));
}
/** The cells a model named in which two numbers really are not counted alike. An empty cell, one that only says more than the other, and more or fewer noughts to the same unit are no difference. */
export function countedApart(a:Counted,b:Counted,{same,differsIn}:Comparison):Comparison['differsIn']{
  if(same!=='no'||!a.number||!b.number)return [];
  const [one,other]=[a.number,b.number],apart=(first:string|null,second:string|null)=>{const [x,y]=[plain(first??''),plain(second??'')];return !x.includes(y)&&!y.includes(x);};
  const day=(end:'from'|'to')=>apart(one.period?.[end]??null,other.period?.[end]??null);
  const differs={of:()=>apart(one.of,other.of),unit:()=>apart(bareUnit(one.unit),bareUnit(other.unit)),scope:()=>apart(a.scope,b.scope),period:()=>day('from')||day('to'),
    howCounted:()=>apart(one.howCounted,other.howCounted),revised:()=>false};
  return [...new Set(differsIn)].filter(name=>differs[name]());
}
export const deskSource=(source:Pick<Source,'record'|'title'|'features'>):DeskSource=>({ref:source.record.ref,title:source.title,publisher:source.features.publisher,publishedAt:source.features.publishedAt});
