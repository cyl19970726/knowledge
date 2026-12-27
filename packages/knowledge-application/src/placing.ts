import {z} from 'zod';
import {ONE_SPOT,PLACEMENT_MAX,PLACE_WHOLE,nameKey,placeKey,placementFinder,placementHolds,sameWordsFinder,type Actor,type Claim,type ClaimRef,type Placement,type Question,type Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {sift,type Misfit} from './claim-writing.ts';
import {groundsOf} from './claims.ts';
import {notFound} from './quantities.ts';
import type {Answer,ClaimModels,DigestNote} from './source-digest.ts';
import type {SourceFeaturePort} from './source-features.ts';
import type {CapabilityContext} from './sources.ts';

/** What became of the first time an arrow was asked about: the line it got, where there is one to show, and why it was not used. Null where nobody said so but whoever wrote it, by being unsure. */
export interface Tried {said:Omit<PlaceLine,'n'>|null;why:string|null}
/** One arrow as it is asked about: by a number of its own, since no model copies an id, and with the sources that carry it. */
export interface ArrowToPlace {n:number;claim:Claim;from:readonly {title:string|null;publisher:string|null}[];tried:Tried|null}
export interface PlacesAsked {topic:{text:string;about:readonly string[]};arrows:readonly ArrowToPlace[];
  /** The places this topic has already, as they are spelled: whole parts of it, never one spot, or whoever writes next would take it for its own. */
  known:readonly string[]}
export const PlacingSchema=z.object({arrows:z.array(z.object({n:z.int(),lands:z.boolean(),where:z.string().nullable(),spot:z.boolean(),called:z.string().nullable(),what:z.string().nullable(),cause:z.string(),sure:z.boolean()}))});
export type PlaceLine=z.infer<typeof PlacingSchema>['arrows'][number];
/** `called` is about the name alone: an arrow is not lost over it, it only lies on a spot without one. */
export const PlaceCheckSchema=z.object({arrows:z.array(z.object({n:z.int(),ok:z.boolean(),called:z.boolean(),wrong:z.string().nullable()}))});
export type PlaceVerdict=z.infer<typeof PlaceCheckSchema>['arrows'][number];
const Lines=z.object({arrows:z.array(z.unknown())});
const siftLines=<T>(schema:z.ZodType<T>)=>(raw:unknown):{value:T[];misfits:Misfit[]}|null=>{const outer=Lines.safeParse(raw).data,misfits:Misfit[]=[];return outer?{value:sift('arrow',outer.arrows,schema,misfits),misfits}:null;};
/** What either step gives back, line by line. Null when the answer as a whole has another shape. */
export const siftPlaces={place:siftLines(PlacingSchema.shape.arrows.element),checkPlaces:siftLines(PlaceCheckSchema.shape.arrows.element)};

/**
 * What is still to be placed under one topic: the arrows, those never asked about first and the newest of them leading, and the whole places where something lands already, the first one written leading. `readers`: who hears of the claim.
 * `doubted`: it was in an answer that could not be used at all, or among those that got none, so it may be what spoils one. `again`: an answer of no use came back a moment ago, and this is the last time that the source at hand asks.
 * `unanswered`: the same after no answer at all, with the half that is asked about then.
 */
export interface PlacesToFill {topic:Question;arrows:readonly {claim:Claim;tried:Tried|null;doubted:boolean;readers:readonly string[]}[];known:readonly {where:string;claim:Claim;readers:readonly string[]}[];again:boolean;unanswered?:Half|null}
/** Of what is asked about in one call. */
export type Half='front'|'back';
/** A row without the moment it is written, which is the ledger's to say. */
export type PlacedRow=Omit<Placement,'at'>;

/** One time an arrow was asked about and got no row, from the notes: a program faulted the line, or there was none, or no verdict on it. */
export interface Faulted extends Tried {claim:ClaimRef}
/** What such a note says of its arrow. Null for a note that is about none. */
export function faultedIn({text,detail}:DigestNote):Faulted|null{
  const {claim,said}=(detail??{}) as {claim?:ClaimRef|null;said?:unknown},line=PlacingSchema.shape.arrows.element.omit({n:true}).safeParse(said).data??null;
  return claim?{claim,said:line,why:text}:null;
}
/** So many answers about one arrow under one topic are turned down, and nobody asks again. Those that were of no use as a whole, or never came, are counted apart, up to the same number: the first may be the fault of another arrow in it, but the second was about this one alone. */
const TIMES_ASKED=2;
/** What is said of every arrow of an answer that could not be used as a whole. */
const UNUSABLE='整份答话不能用';
/** What is said of an arrow that was asked about, and no answer came: the model took too long, or its command failed. */
const NO_ANSWER='问了，没等到答话';
const SPOILED=new Set<string|null>([UNUSABLE,NO_ANSWER]);
const keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
/**
 * The arrows in force that are still to be placed under this topic: those nobody has asked about, and after them those whose first answer was turned down, faulted, or unsure of itself. Where a person said something, nobody asks.
 * `claims`: every version of every arrow, oldest first. `elsewhere`: as for the map. `faulted`: of this topic.
 */
export function placesToFill({topic,claims,elsewhere,placements,faulted,readersOf,again,unanswered=null}:{topic:Question;claims:readonly Claim[];elsewhere:ReadonlySet<string>;placements:readonly Placement[];faulted:readonly Faulted[];readersOf:(claim:Claim)=>readonly string[];again:boolean;unanswered?:Half|null}):PlacesToFill|null{
  const find=placementFinder(topic.id,placements,claims),sameWords=sameWordsFinder(claims);
  const byArrow=<T extends {claim:ClaimRef}>(items:readonly T[])=>{const kept=new Map<string,T[]>();for(const item of items)kept.set(keyOf(item.claim),[...kept.get(keyOf(item.claim))??[],item]);return (claim:Claim)=>sameWords(claim).flatMap(key=>kept.get(key)??[]);};
  const rowsOf=byArrow(placements.filter(({questionId})=>questionId===topic.id)),faultsOf=byArrow(faulted);
  /** Undefined for one that is settled, or was asked about often enough. */
  const triedOf=(claim:Claim):{tried:Tried|null;doubted:boolean}|undefined=>{
    const row=find(claim),faults=faultsOf(claim),own=faults.filter(({why})=>!SPOILED.has(why)),spoiled=faults.length-own.length,fault=own[0]??faults[0];
    if(rowsOf(claim).length+own.length>=TIMES_ASKED||spoiled>=TIMES_ASKED||row&&(row.by.kind==='human'||row.sure&&row.wrong===null))return undefined;
    return {doubted:spoiled>0,tried:row?{said:{lands:row.lands,where:row.where,spot:row.spot,called:row.called,what:row.what,cause:row.cause??'',sure:row.sure},why:row.wrong}:fault?{said:fault.said,why:fault.why}:null};};
  const inForce=claims.filter(({kind,state})=>kind==='drives'&&(state==='standing'||state==='contested'));
  const left=inForce.filter(claim=>!sameWords(claim).every(key=>elsewhere.has(key))).flatMap(claim=>{const tried=triedOf(claim);return tried?[{claim,...tried,readers:readersOf(claim)}]:[];}).reverse(),arrows=[...left.filter(({tried})=>!tried),...left.filter(({tried})=>tried)];
  const known=inForce.flatMap(claim=>{const row=find(claim);return row&&placementHolds(row)&&row.where!==PLACE_WHOLE&&!row.spot?[{where:row.where!,claim,readers:readersOf(claim),at:Date.parse(row.at)}]:[];}).sort((a,b)=>a.at-b.at);
  return arrows.length?{topic,arrows,known,again,...unanswered&&{unanswered}}:null;
}

/** One call asks about this many arrows at most, and names this many places. Whatever is left over is asked about the next time. */
export const ARROWS_AT_ONCE=20,PLACES_NAMED=40;
const ADDRESS=/:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|gov|edu|cn|ai|dev|app|co)\b/iu;
/** One line, and nothing in it that a ledger cannot hold. */
const among=(some:readonly string[],all:readonly string[])=>some.every(id=>all.includes(id));
/** As long as the ledger takes. A sign that would be cut in half goes as a whole. */
const WRONG_MAX=500;
const tidy=(text:string|null)=>text?.replace(/[\s\p{Cc}\p{Cs}]+/gu,' ').trim()||null;
/** What a program can say against a line before anybody looks at it, or the line as it would be stored. The place stays as it was written: which two of them are one, only the very same words can say. */
export function fitPlace(line:PlaceLine,claim:Claim):{line:PlaceLine}|{why:string}{
  const where=tidy(line.where),what=tidy(line.what),cause=tidy(line.cause),own=line.lands?tidy(line.called):null;
  if(!cause)return {why:'原因没有短名'};
  if(line.lands?!where||!what:where||what)return {why:line.lands?'说落在题上，没说哪一处、怎么样了':'说不落在题上，又写了哪一处、怎么样了'};
  // 一座码头 is no name, and neither is the place that the spot lies in: two spots that nobody can tell apart would have it in common.
  const {from,to}=claim.drives!,said=[claim.text,claim.scope,from.name,to.name].flatMap(text=>text??[]),spot=line.lands&&(line.spot||ONE_SPOT.test(where!)),called=own&&!ONE_SPOT.test(own)&&!nameKey(where!).includes(nameKey(own))?own:null,cells=[where,called,what,cause].flatMap(text=>text??[]);
  if(spot&&where===PLACE_WHOLE)return {why:'说的是全部，又说只是其中一处'};
  if(called&&!spot)return {why:'没说只是其中一处，又写了它自己的名字'};
  if((where??'').length>PLACEMENT_MAX.where||(called??'').length>PLACEMENT_MAX.called||(what??'').length>PLACEMENT_MAX.what||cause.length>PLACEMENT_MAX.cause)return {why:'写得太长'};
  if(cells.some(text=>ADDRESS.test(text)))return {why:'里头有网址'};
  if(called&&!said.some(text=>nameKey(text).includes(nameKey(called))))return {why:`它自己的名字，判断里没有：${called}`};
  const lost=notFound({words:[what,cause].flatMap(text=>text??[]),amounts:[],spans:[],due:null},said.map(text=>({text,publishedAt:claim.times.published})));
  if(lost.length)return {why:`这几个数，判断里没有：${lost.join('、')}`};
  return {line:{...line,where,spot,called,what,cause}};
}

/**
 * Says where the arrows of one topic land: one model writes a line for each, a program holds the lines against the claims, and another model looks at what is left. Nothing in a claim changes. What the reviewer
 * turns down and what the writer was unsure of is kept with that said, and hangs nowhere. For each arrow it was asked about there is a row or one note, and by these the next source knows what to ask about once more.
 * `unusable` tells an answer that is of no use as a whole from every other failure. Any single arrow may be the cause, and it must not keep the others waiting, nor may they be given up along with it. So the first time that goes back to the caller like every
 * failure, and the second time half of them are asked about: whichever half the bad one is in then, by the answer, is noted, and the rest are as they were. From there on each that was noted is asked about beside new ones, one at a time, and alone if that fails.
 * `silent` tells that no answer came at all. That may be the fault of an arrow as well, or the models are out of order, and only an answer can say which. So half of them are asked about then too. If an answer comes, the other half is noted; if none does, nobody is, and the
 * next source asks about the other half. One that was noted before and is asked about alone is noted once more for that.
 */
export function createPlacer({features,mayShare}:{features:Pick<SourceFeaturePort,'readSource'>;mayShare:(source:Source)=>boolean}){
  return async function placeArrows({writer,reviewer,models,toFill:{topic,arrows:waiting,known:there,again,unanswered=null},unusable=()=>false,silent=()=>false}:{writer:CapabilityContext;reviewer:Actor;models:Pick<ClaimModels,'place'|'checkPlaces'>;toFill:PlacesToFill;unusable?:(error:unknown)=>boolean;silent?:(error:unknown)=>boolean}):Promise<{rows:PlacedRow[];notes:DigestNote[]}>{
    const notes:DigestNote[]=[],rows:PlacedRow[]=[],read=new Map<string,Promise<Source|null>>();
    const sourceOf=(claim:Claim)=>groundsOf(claim).map(({sourceRef,passage})=>{const at=`${sourceRef.objectId}/${sourceRef.versionId}`,
      source=read.get(at)??features.readSource(writer,{...sourceRef,contentDigest:null},[passage]).then(found=>found&&mayShare(found)?found:null).catch((error:unknown)=>{if(error instanceof KnowledgeError&&error.status<500)return null;throw error;});
      read.set(at,source);return source;});
    /** Null where a source may not go to a model: then what was made of it may not either. */
    const sourcesOf=async(claim:Claim)=>{const all=await Promise.all(sourceOf(claim));return all.every(source=>source!==null)?[...new Set(all)].map(({title,features:{publisher}})=>({title,publisher})):null;};
    // What stands in one call may turn up in any of its lines. So it is only about arrows that the very same people hear of, and names no place that one of them would not hear of. The rest wait for the next time.
    const batch:(Omit<ArrowToPlace,'n'>&{doubted:boolean})[]=[],known:string[]=[];let readers:readonly string[]|null=null;
    for(const {claim,tried,doubted,readers:its} of waiting){if(batch.length===ARROWS_AT_ONCE)break;if(readers&&!(among(readers,its)&&among(its,readers))||doubted&&batch.some(arrow=>arrow.doubted))continue;const from=await sourcesOf(claim);if(from){readers??=its;batch.push({claim,from,tried,doubted});}}
    if(!readers)return {rows,notes};
    for(const {where,claim,readers:its} of there){if(known.length===PLACES_NAMED)break;if(among(readers,its)&&!known.some(name=>placeKey(name)===placeKey(where))&&await sourcesOf(claim))known.push(where);}
    // The two halves share no arrow, or one that lies in the middle would never be out of the way. Of a single arrow there is no other half.
    const last=again||unanswered!==null,suspect=batch.find(({doubted})=>doubted),middle=Math.ceil(batch.length/2),half=unanswered==='back'&&batch.length>1?batch.slice(middle):batch.slice(0,middle),now=!last?batch:suspect?[suspect]:half,arrows=now.map(({claim,from,tried},index):ArrowToPlace=>({n:index+1,claim,from,tried}));
    const asked={topic:{text:topic.text,about:topic.about.map(({name})=>name)},arrows,known},refOf=({claim:{id,version}}:{claim:Claim})=>({id,version});
    const note=(why:string,arrow:{claim:Claim}|null,said:unknown)=>{notes.push({kind:'not_placed',text:why,detail:{topic:topic.id,claim:arrow&&refOf(arrow),said}});};
    /** With an answer that could be used. Where that was about one half, the other one has what spoiled the answer before, or kept it from coming. */
    const done=()=>{if(!suspect)for(const arrow of batch)if(!now.includes(arrow))note(again?UNUSABLE:NO_ANSWER,arrow,null);return {rows,notes};};
    const lines:{arrow:ArrowToPlace;line:PlaceLine}[]=[];
    const ask=<T>(answer:Promise<Answer<T>>):Promise<Answer<T>|null>=>answer.catch((error:unknown)=>{const why=!last?null:unusable(error)?UNUSABLE:suspect&&silent(error)?NO_ANSWER:null;if(!why)throw error;
      for(const arrow of arrows)if(!notes.some(({detail})=>(detail as {claim?:ClaimRef|null}).claim?.id===arrow.claim.id))note(why,arrow,lines.find(item=>item.arrow===arrow)?.line??null);
      return null;});
    const misfits=(step:keyof ClaimModels,answer:Answer<unknown>)=>{for(const misfit of answer.misfits)notes.push({kind:'misfit',text:'这一格填了不能填的，只扔这一条',detail:{step,...misfit}});};

    const placed=await ask(models.place(asked));if(!placed)return {rows,notes};misfits('place',placed);
    for(const arrow of arrows){const [line,...more]=placed.value.filter(({n})=>n===arrow.n);
      if(!line){note('写的人没说这一根',arrow,null);continue;}
      if(more.length){note('同一根说了几次，不知道听哪一行',arrow,[line,...more]);continue;}
      const fits=fitPlace(line,arrow.claim);if('why' in fits)note(fits.why,arrow,line);else lines.push({arrow,line:fits.line});}
    for(const line of placed.value)if(!arrows.some(({n})=>n===line.n))note('没有这一号箭头',null,line);
    if(!lines.length)return done();

    // Whoever checks a line is not told that there was one before it.
    const checked=await ask(models.checkPlaces({...asked,arrows:lines.map(({arrow})=>({...arrow,tried:null})),lines:lines.map(({line})=>line)}));if(!checked)return {rows,notes};misfits('checkPlaces',checked);
    for(const {arrow,line:{n,...cells}} of lines){const [verdict,...more]=checked.value.filter(item=>item.n===n);
      if(!verdict||more.length){note('审的人没说清这一行行不行',arrow,cells);continue;}
      const called=verdict.called?cells.called:null;if(called!==cells.called)notes.push({kind:'dropped',text:'审的人说这不是它自己的名字，只扔这一格',detail:{claim:refOf(arrow),called:cells.called}});
      rows.push({claim:refOf(arrow),questionId:topic.id,...cells,called,by:{principalId:writer.principal.id,kind:'agent',model:placed.model},reviewedBy:{...reviewer,model:checked.model},wrong:verdict.ok?null:(tidy(verdict.wrong)??'审的人说不行，没说哪里不行').slice(0,WRONG_MAX).replace(/[\uD800-\uDBFF]$/,'')});}
    return done();
  };
}
