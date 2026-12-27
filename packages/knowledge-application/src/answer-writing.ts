import {z} from 'zod';
import type {Answer,Cite,Claim,ClaimRef,Question,QuestionDraft} from '@commerce/knowledge-contracts/v2';
import type {PrincipalActor} from './index.ts';
import {shareAmount,strayFigures} from './figures.ts';
import {questionKey} from './questions.ts';

/**
 * What programs do for an answer. A model splits the question into points, another writes a sentence or two for each, a third says what each sentence
 * really answers. Whether the question is answered is counted here, point by point, and never asked of a model.
 * `S1 p3` is a passage, `C1` a claim, `q1` a point and `a1` a sentence, so a model never copies an id.
 */
export const MAX_POINTS=5;
const MAX_WORDS=8,MAX_SENTENCES=15,MAX_CITES=20,MAX_MISSED=5,MAX_LEFT=10,MAX_DRAFTS=20;

export const SplitPointSchema=z.object({
  /** The point as a question of its own: who, what, when and where are all in it. */
  asks:z.string(),about:z.string().nullable(),when:z.string().nullable(),where:z.string().nullable(),
  wants:z.enum(['fact','number','reason','view','forecast']),
  /** Other words under which a source may speak of it. */
  words:z.array(z.string()),
});
export const WrittenSentenceSchema=z.object({point:z.string(),text:z.string(),at:z.array(z.string()),claim:z.string().nullable()});
/** How something is said to be: it is so, somebody means to do it, somebody expects it, or somebody thinks so. */
const SaidAsSchema=z.enum(['fact','plan','forecast','view']);
export const SentenceVerdictSchema=z.object({
  sentence:z.string(),
  /** The question that this sentence really answers. Comes first, so that it is written down before the verdict. */
  reallyAnswers:z.string(),
  answers:z.enum(['this','part','other']),
  /** For `part`: what is still missing. */
  short:z.string().nullable(),
  /** How the passages or the claim have it, and how the sentence has it. */
  thereSaidAs:SaidAsSchema,hereSaidAs:SaidAsSchema,
  /** Whatever the sentence says that is not behind it: another subject, place or time, or more than was said. */
  notBehindIt:z.string().nullable(),
  /** A condition that the source puts on it and the sentence leaves out. Without its "if", a guess reads as a sure thing. */
  conditionLeftOut:z.string().nullable(),
});
export type SentenceVerdict=z.infer<typeof SentenceVerdictSchema>;
const Outer={split:z.object({points:z.array(z.unknown())}),written:z.object({sentences:z.array(z.unknown())}),
  review:z.object({verdicts:z.array(z.unknown()),missed:z.unknown()})};

const clip=(text:string,max:number)=>{const chars=Array.from(text.trim());return chars.length>max?`${chars.slice(0,max-1).join('')}…`:chars.join('');};
const tidy=(text:unknown)=>typeof text==='string'&&text.trim()||null;

// ---------------------------------------------------------------- the points

export interface Point extends z.infer<typeof SplitPointSchema> {id:string}
/** `left`: points beyond the limit. They are not looked for, and the answer says so. `unread`: how many more there were that nobody could read. */
export function pointsOf(question:string,raw:unknown):{points:Point[];left:string[];unread:number}{
  const whole:Omit<Point,'id'>={asks:question,about:null,when:null,where:null,wants:'fact',words:[]},distinct=new Map<string,Omit<Point,'id'>>(),wordings=new Map<string,number>();
  let unread=0;
  for(const item of Outer.split.safeParse(raw).data?.points??[]){
    // One bad cell does not cost the point.
    const cells=(item??{}) as Partial<Record<keyof z.infer<typeof SplitPointSchema>,unknown>>,asks=tidy(cells.asks);
    if(!asks){unread++;continue;}
    const point={asks:clip(asks,500),about:tidy(cells.about),when:tidy(cells.when),where:tidy(cells.where),wants:SplitPointSchema.shape.wants.safeParse(cells.wants).data??'fact',
      words:[...new Set((Array.isArray(cells.words)?cells.words:[]).flatMap(word=>tidy(word)??[]).map(word=>clip(word,50)))].slice(0,MAX_WORDS)};
    const wording=questionKey(point.asks),key=JSON.stringify([wording,point.about,point.when,point.where]);
    if(!distinct.has(key)){distinct.set(key,point);wordings.set(wording,(wordings.get(wording)??0)+1);}
  }
  const usable=[...distinct.values()],[only]=usable;
  // One point is the question itself, and the words of whoever asked are the better ones: put back, they meet the same question again.
  if(usable.length<2)return {points:[{id:'q1',...only??whole,asks:question}],left:[],unread:0};
  // The same words about two years are two points. Each then says which it is.
  const points=usable.map(point=>{
    const apart=wordings.get(questionKey(point.asks))!>1?[point.about,point.when,point.where].filter(cell=>cell&&!point.asks.includes(cell)):[];
    return apart.length?{...point,asks:clip(`${point.asks}（${apart.join('，')}）`,500)}:point;
  });
  return {points:points.slice(0,MAX_POINTS).map((point,index)=>({id:`q${index+1}`,...point})),left:points.slice(MAX_POINTS,MAX_POINTS+MAX_LEFT).map(point=>point.asks),unread};
}

// ---------------------------------------------------------------- what a sentence rests on

/** What the models of one answer were shown. A label that is not on it points nowhere. */
export interface Shown {
  text(at:string):string|undefined;source(at:string):{title:string|null;publishedAt:string|null}|undefined;cite(at:string):Cite|undefined;claim(label:string):Claim|undefined;
  /** Every claim that was shown for a point, whether or not a sentence names it. */
  claimsFor(point:string):readonly Claim[];
}
export interface Sentence {id:string;point:string;text:string;at:string[];claim:string|null}
export interface DroppedSentence {text:string;why:'nothing_behind_it'|'no_such_point'|'unreadable'|'too_many'}
/** A sentence with neither a passage nor a claim behind it goes at once: no reviewer is asked about it. */
export function rootedSentences(raw:unknown,points:readonly Point[],shown:Shown):{sentences:Sentence[];dropped:DroppedSentence[]}{
  // Each point has its share, so that a long answer to the first does not leave the last without one.
  const sentences:Sentence[]=[],dropped:DroppedSentence[]=[],known=new Set(points.map(point=>point.id)),share=Math.floor(MAX_SENTENCES/Math.max(points.length,1));
  for(const item of Outer.written.safeParse(raw).data?.sentences??[]){
    const {data}=WrittenSentenceSchema.safeParse(item),drop=(why:DroppedSentence['why'])=>{dropped.push({text:clip(data?.text??JSON.stringify(item)??'',500),why});};
    if(!data?.text.trim()){drop('unreadable');continue;}
    const at=[...new Set(data.at.map(label=>label.trim()))].filter(label=>shown.cite(label)).slice(0,MAX_CITES),claim=data.claim!==null&&shown.claim(data.claim.trim())?data.claim.trim():null,point=data.point.trim();
    if(!known.has(point))drop('no_such_point');
    else if(!at.length&&!claim)drop('nothing_behind_it');
    else if(sentences.filter(other=>other.point===point).length>=share)drop('too_many');
    else sentences.push({id:`a${sentences.length+1}`,point,text:clip(data.text,2000),at,claim});
  }
  return {sentences,dropped};
}

// ---------------------------------------------------------------- what a program can check by itself

/** Everything a claim says in its own words and cells. */
function wordsOf({text,scope,number,forecast,view,times}:Claim):string[]{
  const days=[times.happened?.from,times.happened?.to,times.due,times.published,number?.period?.from,number?.period?.to];
  return [text,scope,number&&`${number.value}${number.unit}`,number?.of,number?.howCounted,forecast?.lookAt,forecast?.where,forecast?.countsAsTrue,forecast?.countsAsFalse,forecast?.saidBy,
    forecast&&forecast.saidOdds!==null?`${Math.round(forecast.saidOdds*1000)/10}%`:null,view?.saidBy,...days].flatMap(word=>word??[]);
}
const bare=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const placeOf=({sourceRef:{objectId,versionId},passage}:Cite)=>`${objectId} ${versionId} ${passage}`;
const pairsOf=(text:string)=>{const chars=Array.from(bare(text).replace(/[\p{P}\p{S}]/gu,''));return new Set(chars.slice(1).map((char,at)=>chars[at]+char));};
/** Whether the text says what the claim says: the same amount, or without one most of its words. */
function tells(text:string,claim:Claim):boolean{
  if(shareAmount(claim.text,claim.text))return shareAmount(text,claim.text);
  const there=pairsOf(claim.text),here=pairsOf(text),shared=[...there].filter(pair=>here.has(pair)).length;
  return shared>0&&shared>=Math.min(there.size,here.size)*0.6;
}
/** The forecasts and opinions that a sentence passes on: the one it names, and any that it tells from the very passage without naming it. */
function heardIn({text,at,claim:label,point}:SentenceBody,shown:Shown):Claim[]{
  const named=label?shown.claim(label):undefined,places=new Set(at.flatMap(item=>{const cite=shown.cite(item);return cite?[placeOf(cite)]:[];}));
  const told=shown.claimsFor(point).filter(claim=>[...claim.supports,...claim.view?.saidIn?[claim.view.saidIn]:[]].some(cite=>places.has(placeOf(cite)))&&tells(text,claim));
  return [...new Map([...named?[named]:[],...told].map(claim=>[claim.id,claim])).values()].filter(claim=>claim.kind==='forecast'||claim.kind==='view');
}
type SentenceBody=Pick<Sentence,'point'|'text'|'at'|'claim'>;
/** What a program finds wrong with a sentence by itself, in words for the writer. */
export function flawsOf(sentence:SentenceBody,shown:Shown):string[]{
  const {text,at,claim:label}=sentence,claim=label?shown.claim(label):undefined;
  const behind=[...at.flatMap(item=>[shown.text(item),shown.source(item)?.title,shown.source(item)?.publishedAt]),...claim?wordsOf(claim):[]].flatMap(words=>words??[]);
  const flaws=strayFigures(text,behind).map(figure=>`“${figure}”在它靠的原文和判断里找不到：照原文的数和日期写，没有就别写`);
  for(const {kind,view,forecast} of heardIn(sentence,shown)){
    const speaker=view?.saidBy??forecast?.saidBy;
    if(speaker&&!bare(text).includes(bare(speaker)))flaws.push(kind==='forecast'?`这是预测，要写明是“${speaker}”预计的`:`这是一家之言，要写明是“${speaker}”说的`);
  }
  return flaws;
}

// ---------------------------------------------------------------- what the reviewer said

/** The verdict on each sentence. One that cannot be read, and two on the same sentence, leave it as if nobody had looked at it. `unread`: things the question asks for and nobody looked for, of which only the number is known. */
export function readReview(raw:unknown):{verdicts:Map<string,SentenceVerdict>;missed:string[];unread:number}{
  const {verdicts:items=[],missed:said}=Outer.review.safeParse(raw).data??{},verdicts=new Map<string,SentenceVerdict>(),spoilt=new Set<string>();
  for(const item of items){
    const {data}=SentenceVerdictSchema.safeParse(item),id=tidy((item as {sentence?:unknown}|null)?.sentence);
    if(id===null)continue;
    if(!data?.reallyAnswers.trim()||verdicts.has(id))spoilt.add(id);else verdicts.set(id,data);
  }
  for(const id of spoilt)verdicts.delete(id);
  const missed:string[]=[];let unread=0;
  for(const item of Array.isArray(said)?said:[said]){const text=tidy(item);if(text)missed.push(clip(text,500));else if(typeof item!=='string'&&item!==null)unread++;}
  return {verdicts,missed,unread};
}
/** `mend`: not as it stands. The writer gets one more try, and what is no better then does not appear in the answer. */
export type Ruling={outcome:'keep';full:boolean;short:string|null}|{outcome:'mend';problems:string[]};
const SAID_AS={fact:'已经是这样',plan:'计划',forecast:'预测',view:'一家之言'} as const;
export function ruleOn(sentence:Sentence,point:Point,verdict:SentenceVerdict|undefined,shown:Shown):Ruling{
  const problems=flawsOf(sentence,shown);
  if(!verdict)return {outcome:'mend',problems:[...problems,'审的人没有说这一句行不行']};
  const heard=heardIn(sentence,shown).map(claim=>claim.kind),there=heard.includes('forecast')?'forecast':heard.includes('view')?'view':verdict.thereSaidAs;
  if(verdict.answers==='other')problems.push(`这句答的是“${clip(verdict.reallyAnswers,300)}”，不是问的“${clip(point.asks,300)}”`);
  if(there!=='fact'&&verdict.hereSaidAs!==there)problems.push(`原文是${SAID_AS[there]}，这句说成了${SAID_AS[verdict.hereSaidAs]}`);
  const beyond=tidy(verdict.notBehindIt);if(beyond)problems.push(`原文没有这么说：${clip(beyond,300)}`);
  const condition=tidy(verdict.conditionLeftOut);if(condition)problems.push(`原文有前提，这句没带上：${clip(condition,300)}`);
  return problems.length?{outcome:'mend',problems}:{outcome:'keep',full:verdict.answers==='this'&&!tidy(verdict.short),short:tidy(verdict.short)};
}

// ---------------------------------------------------------------- the count

/** Who asks is read from the login. Anything but a person spends what the library keeps for itself, never what is kept for people. */
export const askerOf=(actor:PrincipalActor|undefined):{lane:Extract<Question['lane'],'person'|'self'>;from:QuestionDraft['from']}=>actor?.kind==='human'?{lane:'person',from:'person'}:{lane:'self',from:'unknown'};
export interface KeptSentence {sentence:Sentence;full:boolean;short:string|null}
export interface AnswerCount {question:string;points:readonly Point[];left:readonly string[];missed:readonly string[];
  /** Points, and things the reviewer missed, that nobody could read. */
  unread:number;
  /** Points for which the search brought up anything at all. */
  found:ReadonlySet<string>;kept:readonly KeptSentence[];shown:Shown;from:QuestionDraft['from']}
/** Answered only when each point is: by a sentence that says all of it, with nothing disputed among what was found for it. Every gap is named and comes with a question that can be put back as it is. */
export function countAnswer({question,points,left,missed,unread,found,kept,shown,from}:AnswerCount):Pick<Answer,'state'|'statements'|'missing'|'questionDrafts'>{
  const gaps:{asks:string;why:string}[]=[],statements:Answer['statements']=[];
  for(const point of points){
    const own=kept.filter(item=>item.sentence.point===point.id),named=own.flatMap(({sentence:{claim}})=>claim?shown.claim(claim)??[]:[]);
    for(const {sentence:{text,at,claim:label}} of own){
      const claim=label?shown.claim(label):undefined,ref:ClaimRef|null=claim?{id:claim.id,version:claim.version}:null,cites=at.flatMap(item=>shown.cite(item)??[]);
      if(!ref&&!cites.length)continue;
      // One sentence may answer two points, each time from other passages. Two claims stay two.
      const twin=statements.find(other=>other.text===text&&(!other.claim||!ref||other.claim.id===ref.id&&other.claim.version===ref.version));
      if(!twin)statements.push({text,cites,claim:ref});
      else{twin.claim??=ref;twin.cites=[...new Map([...twin.cites,...cites].map(cite=>[placeOf(cite),cite])).values()].slice(0,MAX_CITES);}
    }
    // The writer may well tell one side and not name the claim.
    const contested=[...named,...shown.claimsFor(point.id)].find(claim=>claim.state==='contested'),short=own.flatMap(item=>item.short??[]);
    if(!own.length)gaps.push({asks:point.asks,why:found.has(point.id)?'翻到的几段都没有答到这件事':'没找到'});
    else if(contested)gaps.push({asks:point.asks,why:`“${clip(contested.text,300)}”两边说法对不上，哪边对还没定`});
    else if(!own.some(item=>item.full))gaps.push({asks:point.asks,why:short.length?`只答到一截，还差：${clip(short.join('；'),300)}`:'只答到一截'});
  }
  const asked=new Set([question,...points.map(point=>point.asks)].map(questionKey));
  const fresh=(texts:readonly string[])=>texts.filter(text=>{const key=questionKey(text);return !asked.has(key)&&!!asked.add(key);});
  gaps.push(...fresh(left).map(asks=>({asks,why:`一次最多答 ${MAX_POINTS} 点，这一点没有去找`})),...fresh(missed).slice(0,MAX_MISSED).map(asks=>({asks,why:'拆问题的时候漏了，没有去找'})));
  if(unread)gaps.push({asks:question,why:`里头还有 ${unread} 点没读出来，没有去找`});
  return {state:!statements.length?'unanswered':gaps.length?'partial':'answered',statements,
    missing:gaps.map(({asks,why})=>`${clip(asks,500)}：${why}`),
    questionDrafts:gaps.slice(0,MAX_DRAFTS).map(({asks,why})=>({text:asks,parent:null,about:[],from,why:clip(asks===question?`问的时候${why}`:`有人问“${clip(question,300)}”，这一点${why}`,1000),wrongClaim:null}))};
}
