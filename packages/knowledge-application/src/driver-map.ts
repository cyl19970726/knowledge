import type {z} from 'zod';
import {DEFAULT_RULES,buildDriverMap,momentsOfChange,type Claim,type DriverMap,type Placement,type Question,type Round,type Rules,type V2_PORTS} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import {authorizeCapability,type CapabilityContext} from './sources.ts';

type Request=z.infer<typeof V2_PORTS['map']['request']>;
/** One row of a ledger: how something stood from then on. */
export interface Stood<T> {at:string;value:T}
/** All that the map ever was made of, up to one moment and as one reader may see it, each list in the order it was written. */
export interface MapHistory {
  rounds:readonly Pick<Round,'round'|'startedAt'|'endedAt'>[];
  /** Only the claims that are arrows; nothing else is drawn. */
  claims:readonly Stood<Claim>[];
  /** Where those arrows land in this topic. */
  places:readonly Stood<Placement>[];
  /** By `id/version`, the arrows that came in for a question which is not under this topic. That never changes, so it has no moments. */
  elsewhere:ReadonlySet<string>;
  /** The topic, and every question that hangs next to something. */
  questions:readonly Stood<Question>[];
}
export interface MapPort {
  /** Without `asOf` everything there is. */
  history(context:ReadContext,request:Request):Promise<MapHistory>;
}

/** Reads a ledger from one moment to the next. Of several rows about one thing the one that was written last counts, as in the lists. */
function readAlong<T>(rows:readonly Stood<T>[],keyOf:(value:T)=>string){
  const inTime=rows.map(({at,value},written)=>({at:Date.parse(at),written,key:keyOf(value),value})).sort((a,b)=>a.at-b.at||a.written-b.written);
  const held=new Map<string,typeof inTime[number]>();let next=0;
  return {
    /** When the last change up to this moment was made, or null if there was none since the moment before. */
    to(moment:number):number|null{
      let last:number|null=null;
      for(let row=inTime[next];row&&row.at<=moment;row=inTime[++next])if((held.get(row.key)?.written??-1)<row.written){held.set(row.key,row);last=row.at;}
      return last;
    },
    get:(key:string)=>held.get(key)?.value,
    all:()=>[...held.values()].map(row=>row.value),
  };
}

/** The round that a moment belongs to. One can open in the very moment in which the one before it ends: that moment shows how the one that ended left things. */
function roundAt(rounds:MapHistory['rounds'],moment:number):number{
  const opened=rounds.filter(({startedAt})=>Date.parse(startedAt)<=moment),[before,last]=[opened.at(-2),opened.at(-1)];
  return (before?.endedAt&&last&&Date.parse(last.startedAt)===moment&&Date.parse(before.endedAt)===moment?before:last)?.round??0;
}
/**
 * The map as it stood, and every moment at which it had come to look different: one look for each round that ended, taken as it ended, and one for the
 * moment asked for. A round in which nothing moved looks like the one before it, so nothing is worked out for it. Null where the topic was not there yet.
 */
export function mapFrom(history:MapHistory,{questionId,asOf,now,staleBasis}:{questionId:string;asOf:string|null;now:string;staleBasis:Rules['staleBasis']}):DriverMap|null{
  const claims=readAlong(history.claims,({id,version})=>`${id}/${version}`),questions=readAlong(history.questions,({id})=>id);
  // What a model writes later stands beside what a person wrote. The map knows which of the two counts.
  const places=readAlong(history.places,({claim:{id,version},questionId:topic,by})=>`${id}/${version}/${topic}/${by.kind==='human'}`),stood=()=>({claims:claims.all(),questions:questions.all(),placements:places.all()});
  const until=asOf===null?Infinity:Date.parse(asOf),{rounds}=history,round=roundAt(rounds,until);
  const looks:DriverMap[]=[];let before:ReturnType<typeof stood>|null=null;
  const readTo=(moment:number)=>{const moved=[claims.to(moment),questions.to(moment),places.to(moment)].filter(at=>at!==null);return moved.length?Math.max(...moved):null;};
  const look=(at:string,inRound:number,previous:typeof before)=>{
    const question=questions.get(questionId);
    return question?buildDriverMap({question,...stood(),elsewhere:history.elsewhere,previous,asOf:at,round:inRound,goBackTo:[],staleBasis}):null;
  };
  for(const {round:ended,endedAt} of rounds){
    if(endedAt===null||Date.parse(endedAt)>until)continue;
    const moved=readTo(Date.parse(endedAt)),seen=moved===null?null:look(endedAt,ended,null);if(seen)looks.push(seen);
    if(ended===round-1)before=stood();
  }
  const moved=readTo(until),shown=look(asOf??now,round,before);if(!shown)return null;
  // What came after the last round is dated by its own last change, and belongs to the round of that moment, so that asking twice gives the same moments.
  if(moved!==null)looks.push({...shown,asOf:new Date(moved).toISOString(),round:roundAt(rounds,moved)});
  return {...shown,goBackTo:momentsOfChange(looks)};
}

/**
 * Who drives the topic. Whoever asks has to be allowed to read both lists it is made of, and gets nothing that those two would not have shown.
 * Things have no page of their own here: `pageRef` is what the claims say, and nothing is made up where they name none.
 */
export function createMapReader(options:{port:MapPort;now?:()=>Date;rules?:Rules}){
  const {port,now=()=>new Date(),rules=DEFAULT_RULES}=options;
  return async(context:CapabilityContext,request:Request):Promise<DriverMap>=>{
    for(const action of ['claims:read','questions:read'])authorizeCapability(context,action);
    const history=await port.history(context,request),map=mapFrom(history,{questionId:request.questionId,asOf:request.asOf??null,now:now().toISOString(),staleBasis:rules.staleBasis});
    if(!map)throw new KnowledgeError('QUESTION_UNKNOWN','This question is not in this space, or was not at that time',404);
    return map;
  };
}
