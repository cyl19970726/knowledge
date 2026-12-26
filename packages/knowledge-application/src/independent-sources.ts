import type {Cite,HeardFrom,Source} from '@commerce/knowledge-contracts/v2';

type CountedSource=Pick<Source,'record'|'features'|'passages'>;
type VersionKey=Pick<Cite['sourceRef'],'objectId'|'versionId'>;
/** Where a passage leads. `key` tells one speaker from another; it is empty when the passage leads nowhere. */
interface Origin {key:string;traced:boolean;firstHand:boolean}
const NOWHERE:Origin={key:'',traced:false,firstHand:false};
const keyOf=(ref:VersionKey)=>`${ref.objectId}/${ref.versionId}`;

/**
 * How many independent originals stand behind these passages, in the words `confidenceOf` takes.
 * - A passage counts through whoever it has it from, never through the source that repeats it. Null is not taken for the source's own words.
 * - One speaker counts once however many sources it wrote, and so do copies with one fingerprint: they count as the earliest of them.
 * - Anyone named counts as one speaker, first-hand only in an original of its own. Whatever leads nowhere, a null first of all, adds one at most together.
 *
 * `sources` holds the cited ones and those their passages point at. `aliases` maps every name of a thing to one key: the object id of
 * its page if it has one, so that a name and a `pageRef` meet. For a reasoned claim, pass the cites of everything below it.
 */
export function countIndependent(cites:readonly Cite[],sources:readonly CountedSource[],aliases:ReadonlyMap<string,string>=new Map()):{independent:number;traced:number;firstHand:number}{
  const byKey=new Map(sources.map(source=>[keyOf(source.record.ref),source])),earliest=new Map<string,CountedSource>();
  const age=(source:CountedSource)=>`${source.features.publishedAt??'9999-12-31'} ${keyOf(source.record.ref)}`;
  for(const source of sources){
    const held=earliest.get(source.features.fingerprint);
    if(!held||age(source)<age(held))earliest.set(source.features.fingerprint,source);
  }
  const original=(source:CountedSource)=>earliest.get(source.features.fingerprint)??source;
  const nameKey=(name:string)=>aliases.get(name)??name;
  const placeOf=(from:HeardFrom)=>'sourceRef' in from?keyOf(from.sourceRef):'pageRef' in from?from.pageRef.objectId:nameKey(from.name);
  const isOwn=(source:CountedSource,from:HeardFrom)=>!('sourceRef' in from)&&[source,original(source)].some(({features})=>
    features.publisher!==null&&nameKey(features.publisher)===placeOf(from));
  const itself=(source:CountedSource):Origin=>{
    const {publisher,fingerprint,kind}=original(source).features;
    return {key:publisher===null?fingerprint:nameKey(publisher),traced:true,firstHand:kind==='original_document'||kind==='data'};
  };
  function trace(source:CountedSource|undefined,from:HeardFrom|null|undefined,seen:Set<string>):Origin{
    if(!source||!from)return NOWHERE;
    if(!('sourceRef' in from))return isOwn(source,from)?itself(source):{key:placeOf(from),traced:true,firstHand:false};
    const place=placeOf(from),next=byKey.get(place);
    if(!next||seen.has(place))return NOWHERE;
    seen.add(place);
    // The pointer names a whole source, not a passage. A report, or a source nobody has sorted yet, may only be passing something on.
    const told=next.passages.flatMap(item=>item.heardFrom??[]),others=new Map(told.filter(item=>!isOwn(next,item)).map(item=>[placeOf(item),item]));
    const speaks=told.some(item=>isOwn(next,item)),mayRelay=next.features.kind==='report'||next.features.kind==='unknown';
    if(others.size?speaks&&!mayRelay:speaks||!mayRelay)return itself(next);
    return others.size===1?trace(next,[...others.values()][0],seen):NOWHERE;
  }
  const origins=cites.map(cite=>{
    const source=byKey.get(keyOf(cite.sourceRef));
    return trace(source,source?.passages.find(item=>item.id===cite.passage)?.heardFrom,new Set([keyOf(cite.sourceRef)]));
  });
  const traced=new Set(origins.filter(item=>item.traced).map(item=>item.key));
  const loose=origins.some(item=>!item.traced);
  return {independent:traced.size+(loose?1:0),traced:traced.size,firstHand:new Set(origins.filter(item=>item.firstHand).map(item=>item.key)).size};
}
