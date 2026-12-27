import {z} from 'zod';
import {PLACEMENT_MAX,PLACE_WHOLE,nameKey,placementFinder,placementHolds,type Actor,type Claim,type Placement,type Question,type Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {sift,type Misfit} from './claim-writing.ts';
import {groundsOf} from './claims.ts';
import {notFound} from './quantities.ts';
import type {Answer,ClaimModels,DigestNote} from './source-digest.ts';
import type {SourceFeaturePort} from './source-features.ts';
import type {CapabilityContext} from './sources.ts';

/** One arrow as it is asked about: by a number of its own, since no model copies an id, and with the sources that carry it. */
export interface ArrowToPlace {n:number;claim:Claim;from:readonly {title:string|null;publisher:string|null}[]}
export interface PlacesAsked {topic:{text:string;about:readonly string[]};arrows:readonly ArrowToPlace[];
  /** The places this topic has already, as they are spelled. */
  known:readonly string[]}
export const PlacingSchema=z.object({arrows:z.array(z.object({n:z.int(),lands:z.boolean(),where:z.string().nullable(),what:z.string().nullable(),cause:z.string(),sure:z.boolean()}))});
export type PlaceLine=z.infer<typeof PlacingSchema>['arrows'][number];
export const PlaceCheckSchema=z.object({arrows:z.array(z.object({n:z.int(),ok:z.boolean(),wrong:z.string().nullable()}))});
export type PlaceVerdict=z.infer<typeof PlaceCheckSchema>['arrows'][number];
const Lines=z.object({arrows:z.array(z.unknown())});
const siftLines=<T>(schema:z.ZodType<T>)=>(raw:unknown):{value:T[];misfits:Misfit[]}|null=>{const outer=Lines.safeParse(raw).data,misfits:Misfit[]=[];return outer?{value:sift('arrow',outer.arrows,schema,misfits),misfits}:null;};
/** What either step gives back, line by line. Null when the answer as a whole has another shape. */
export const siftPlaces={place:siftLines(PlacingSchema.shape.arrows.element),checkPlaces:siftLines(PlaceCheckSchema.shape.arrows.element)};

/** What is still to be placed under one topic: the arrows, the newest first, and what lands there already, the first one written leading. */
export interface PlacesToFill {topic:Question;arrows:readonly Claim[];known:readonly {where:string;claim:Claim}[]}
/** A row without the moment it is written, which is the ledger's to say. */
export type PlacedRow=Omit<Placement,'at'>;

/** The arrows in force that nobody has placed under this topic. `claims`: every version of every arrow, oldest first, with the question it came in for. What came in for none may belong to any topic. */
export function placesToFill({topic,claims,placements,isUnder}:{topic:Question;claims:readonly {claim:Claim;questionId:string|null}[];placements:readonly Placement[];isUnder:(questionId:string)=>boolean}):PlacesToFill|null{
  const find=placementFinder(topic.id,placements,claims.map(({claim})=>claim)),inForce=claims.filter(({claim:{kind,state}})=>kind==='drives'&&(state==='standing'||state==='contested'));
  const arrows=inForce.filter(({claim,questionId})=>(questionId===null||isUnder(questionId))&&!find(claim)).map(({claim})=>claim).reverse();
  const known=inForce.flatMap(({claim})=>{const row=find(claim);return row&&placementHolds(row)&&row.where!==PLACE_WHOLE?[{where:row.where!,claim,at:Date.parse(row.at)}]:[];}).sort((a,b)=>a.at-b.at);
  return arrows.length?{topic,arrows,known}:null;
}

/** One call asks about this many arrows at most, and names this many places. Whatever is left over is asked about the next time. */
export const ARROWS_AT_ONCE=20,PLACES_NAMED=40;
const DISTRICT=/[省市州县]$/u,ADDRESS=/:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|gov|edu|cn|ai|dev|app|co)\b/iu;
/** 青石 and 青石省 are one place, 青石省 and 青石市 are two. Of a single letter nothing is taken away: 贵州 is not 贵. */
const oneApart=(short:string,long:string)=>[...short].length>1&&DISTRICT.test(long)&&long.slice(0,-1)===short;
const COUNTED=['两二','三','四','五','六','七','八','九','十'];
/** The places that one name puts together: 青石、白沙和东湾, with or without 三省 at the end. 青石、白沙等三省 leaves one out and stays as it is. */
function placesIn(where:string):{name:string;spot:boolean}[]{
  const names=nameKey(where).split(/[、,;]|(?<=..)[和及与](?=..)/u).map(name=>name.trim()),counted=/^(.+?)等?([两二三四五六七八九十])个?[省市州县]$/u.exec(names.at(-1)!);
  if(counted&&COUNTED[names.length-2]?.includes(counted[2]!))names[names.length-1]=counted[1]!;
  return names.map(name=>{const spot=/^(.+?)的?一处$/u.exec(name);return {name:spot?.[1]??name,spot:spot!==null};});
}
/** One spot in a province is never the province, nor are two of its places three. */
function samePlace(one:string,other:string):boolean{
  const rest=placesIn(other),mine=placesIn(one),without=(alike:(a:string,b:string)=>boolean)=>({name,spot}:typeof rest[number])=>{const at=rest.findIndex(place=>place.spot===spot&&alike(name,place.name));if(at>=0)rest.splice(at,1);return at<0;};
  return mine.length===rest.length&&!mine.filter(without((a,b)=>a===b)).some(without((a,b)=>oneApart(a,b)||oneApart(b,a)));
}
/** The spelling that is there already, or this one. */
export const spelledAs=(where:string,known:readonly string[]):string=>known.find(name=>nameKey(name)===nameKey(where))??known.find(name=>samePlace(where,name))??where;
/** One line, and nothing in it that a ledger cannot hold. */
const tidy=(text:string|null)=>text?.replace(/[\s\p{Cc}\p{Cs}]+/gu,' ').trim()||null;
/** What a program can say against a line before anybody looks at it, or the line as it would be stored. */
export function fitPlace(line:PlaceLine,claim:Claim,known:readonly string[]):{line:PlaceLine}|{why:string}{
  const where=tidy(line.where),what=tidy(line.what),cause=tidy(line.cause),cells=[where,what,cause].flatMap(text=>text??[]);
  if(!cause)return {why:'原因没有短名'};
  if(line.lands?!where||!what:where||what)return {why:line.lands?'说落在题上，没说哪一处、怎么样了':'说不落在题上，又写了哪一处、怎么样了'};
  if((where??'').length>PLACEMENT_MAX.where||(what??'').length>PLACEMENT_MAX.what||cause.length>PLACEMENT_MAX.cause)return {why:'写得太长'};
  if(cells.some(text=>ADDRESS.test(text)))return {why:'里头有网址'};
  const {from,to}=claim.drives!,said=[claim.text,claim.scope,from.name,to.name].flatMap(text=>text??[]),
    lost=notFound({words:[what,cause].flatMap(text=>text??[]),amounts:[],spans:[],due:null},said.map(text=>({text,publishedAt:claim.times.published})));
  if(lost.length)return {why:`这几个数，判断里没有：${lost.join('、')}`};
  return {line:{...line,where:where&&where!==PLACE_WHOLE?spelledAs(where,known):where,what,cause}};
}

/**
 * Says where the arrows of one topic land: one model writes a line for each, a program holds the lines against the claims, and another model looks at what is left. Nothing in a claim changes. What the reviewer
 * turns down and what the writer was unsure of is kept with that said, so that it is not asked again, and hangs nowhere. What got no line that counts is asked about the next time.
 */
export function createPlacer({features,mayShare}:{features:Pick<SourceFeaturePort,'readSource'>;mayShare:(source:Source)=>boolean}){
  return async function placeArrows({writer,reviewer,models,toFill:{topic,arrows:waiting,known:there}}:{writer:CapabilityContext;reviewer:Actor;models:Pick<ClaimModels,'place'|'checkPlaces'>;toFill:PlacesToFill}):Promise<{rows:PlacedRow[];notes:DigestNote[]}>{
    const notes:DigestNote[]=[],rows:PlacedRow[]=[],read=new Map<string,Promise<Source|null>>();
    const sourceOf=(claim:Claim)=>groundsOf(claim).map(({sourceRef,passage})=>{const at=`${sourceRef.objectId}/${sourceRef.versionId}`,
      source=read.get(at)??features.readSource(writer,{...sourceRef,contentDigest:null},[passage]).then(found=>found&&mayShare(found)?found:null).catch((error:unknown)=>{if(error instanceof KnowledgeError&&error.status<500)return null;throw error;});
      read.set(at,source);return source;});
    /** Null where a source may not go to a model: then what was made of it may not either. */
    const sourcesOf=async(claim:Claim)=>{const all=await Promise.all(sourceOf(claim));return all.every(source=>source!==null)?[...new Set(all)].map(({title,features:{publisher}})=>({title,publisher})):null;};
    const arrows:ArrowToPlace[]=[],known:string[]=[];
    for(const claim of waiting){if(arrows.length===ARROWS_AT_ONCE)break;const from=await sourcesOf(claim);if(from)arrows.push({n:arrows.length+1,claim,from});}
    if(!arrows.length)return {rows,notes};
    for(const {where,claim} of there){if(known.length===PLACES_NAMED)break;if(!known.includes(where)&&await sourcesOf(claim))known.push(where);}
    const asked={topic:{text:topic.text,about:topic.about.map(({name})=>name)},arrows,known},refOf=({claim:{id,version}}:ArrowToPlace)=>({id,version});
    const note=(why:string,arrow:ArrowToPlace|undefined,said:unknown)=>{notes.push({kind:'not_placed',text:why,detail:{topic:topic.id,claim:arrow?refOf(arrow):null,said}});};
    const misfits=(step:keyof ClaimModels,answer:Answer<unknown>)=>{for(const misfit of answer.misfits)notes.push({kind:'misfit',text:'这一格填了不能填的，只扔这一条',detail:{step,...misfit}});};

    const placed=await models.place(asked);misfits('place',placed);
    const lines:{arrow:ArrowToPlace;line:PlaceLine}[]=[],spelled=[...known];
    for(const line of placed.value){const arrow=arrows.find(({n})=>n===line.n);
      if(!arrow){note('没有这一号箭头',arrow,line);continue;}
      if(placed.value.filter(({n})=>n===line.n).length>1){note('同一根说了几次，不知道听哪一行',arrow,line);continue;}
      const fits=fitPlace(line,arrow.claim,spelled);if('why' in fits){note(fits.why,arrow,line);continue;}
      lines.push({arrow,line:fits.line});if(fits.line.where)spelled.push(fits.line.where);}
    if(!lines.length)return {rows,notes};

    const checked=await models.checkPlaces({...asked,arrows:lines.map(({arrow})=>arrow),lines:lines.map(({line})=>line)});misfits('checkPlaces',checked);
    for(const {arrow,line:{n,...cells}} of lines){const [verdict,...more]=checked.value.filter(item=>item.n===n);
      if(!verdict||more.length){note('审的人没说清这一行行不行',arrow,{line:cells,verdicts:more.length+(verdict?1:0)});continue;}
      rows.push({claim:refOf(arrow),questionId:topic.id,...cells,by:{principalId:writer.principal.id,kind:'agent',model:placed.model},reviewedBy:{...reviewer,model:checked.model},wrong:verdict.ok?null:(tidy(verdict.wrong)??'审的人说不行，没说哪里不行').slice(0,500)});}
    return {rows,notes};
  };
}
