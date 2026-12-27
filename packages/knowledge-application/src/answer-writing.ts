import {z} from 'zod';
import type {Answer,Cite,Claim,ClaimRef,Question,QuestionDraft} from '@commerce/knowledge-contracts/v2';
import type {PrincipalActor} from './index.ts';
import {questionKey} from './questions.ts';

/**
 * What programs do for an answer. A model splits the question into points, another writes a sentence or two for each, a third says what each sentence
 * really answers. Whether the question is answered is counted here, point by point, and never asked of a model.
 * `S1 p3` is a passage, `C1` a claim, `q1` a point and `a1` a sentence, so a model never copies an id.
 */
export const MAX_POINTS=5;
const MAX_WORDS=8,MAX_SENTENCES=15,MAX_MISSED=5,MAX_LEFT=10;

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
  review:z.object({verdicts:z.array(z.unknown()),missed:z.array(z.unknown())})};

const clip=(text:string,max:number)=>{const chars=Array.from(text.trim());return chars.length>max?`${chars.slice(0,max-1).join('')}…`:chars.join('');};
const tidy=(text:string|null)=>text?.trim()||null;

// ---------------------------------------------------------------- the points

export interface Point extends z.infer<typeof SplitPointSchema> {id:string}
/** `left`: points beyond the limit. They are not looked for, and the answer says so. */
export function pointsOf(question:string,raw:unknown):{points:Point[];left:string[]}{
  const whole:Omit<Point,'id'>={asks:question,about:null,when:null,where:null,wants:'fact',words:[]};
  const usable=(Outer.split.safeParse(raw).data?.points??[]).flatMap(item=>{const {data}=SplitPointSchema.safeParse(item);
    return data?.asks.trim()?[{asks:clip(data.asks,500),about:tidy(data.about),when:tidy(data.when),where:tidy(data.where),wants:data.wants,
      words:[...new Set(data.words.map(word=>clip(word,50)).filter(Boolean))].slice(0,MAX_WORDS)}]:[];});
  const distinct=[...new Map(usable.reverse().map(point=>[questionKey(point.asks),point])).values()].reverse(),[only]=distinct;
  // One point is the question itself, and the words of whoever asked are the better ones: put back, they meet the same question again.
  const points=distinct.length>1?distinct:[only?{...only,asks:question}:whole];
  return {points:points.slice(0,MAX_POINTS).map((point,index)=>({id:`q${index+1}`,...point})),left:points.slice(MAX_POINTS,MAX_POINTS+MAX_LEFT).map(point=>point.asks)};
}

// ---------------------------------------------------------------- what a sentence rests on

/** What the models of one answer were shown. A label that is not on it points nowhere. */
export interface Shown {text(at:string):string|undefined;source(at:string):{title:string|null;publishedAt:string|null}|undefined;cite(at:string):Cite|undefined;claim(label:string):Claim|undefined}
export interface Sentence {id:string;point:string;text:string;at:string[];claim:string|null}
export interface DroppedSentence {text:string;why:'nothing_behind_it'|'no_such_point'|'unreadable'|'too_many'}
/** A sentence with neither a passage nor a claim behind it goes at once: no reviewer is asked about it. */
export function rootedSentences(raw:unknown,points:readonly Point[],shown:Shown):{sentences:Sentence[];dropped:DroppedSentence[]}{
  const sentences:Sentence[]=[],dropped:DroppedSentence[]=[],known=new Set(points.map(point=>point.id));
  for(const item of Outer.written.safeParse(raw).data?.sentences??[]){
    const {data}=WrittenSentenceSchema.safeParse(item),drop=(why:DroppedSentence['why'])=>{dropped.push({text:clip(data?.text??JSON.stringify(item)??'',500),why});};
    if(!data?.text.trim()){drop('unreadable');continue;}
    const at=[...new Set(data.at.map(label=>label.trim()))].filter(label=>shown.cite(label)).slice(0,20),claim=data.claim!==null&&shown.claim(data.claim.trim())?data.claim.trim():null;
    if(!known.has(data.point))drop('no_such_point');
    else if(!at.length&&!claim)drop('nothing_behind_it');
    else if(sentences.length>=MAX_SENTENCES)drop('too_many');
    else sentences.push({id:`a${sentences.length+1}`,point:data.point,text:clip(data.text,2000),at,claim});
  }
  return {sentences,dropped};
}

// ---------------------------------------------------------------- numbers and days

interface Figure {shown:string;value:number;scale:number;unit:'年'|'月'|'日'|'%'|null}
const MONTHS=['jan(?:uary)?','feb(?:ruary)?','mar(?:ch)?','apr(?:il)?','may','june?','july?','aug(?:ust)?','sept?(?:ember)?','oct(?:ober)?','nov(?:ember)?','dec(?:ember)?'].map(name=>new RegExp(`(?<![a-z])${name}(?![a-z])\\.?`,'gu'));
const HAN_SCALE:Record<string,number>={十:10,百:100,千:1000,万:1e4,亿:1e8},LATIN_SCALE:Record<string,number>={thousand:1e3,million:1e6,mn:1e6,billion:1e9,bn:1e9,trillion:1e12,tn:1e12};
const FIGURE=/(?<![a-z0-9.])(\d{1,3}(?:,\d{3})+(?!\d)|\d+)(\.\d+)?\s?(?:([十百千]?万亿|[十百千]?[万亿]|千|百(?!分))|(thousand|million|billion|trillion|mn|bn|tn)(?![a-z]))?\s?(年|月|日|号|%|percent|per cent|pct)?/gu;
/** Numbers written as digits. A digit that belongs to a name, as in Q3 or H100, is none. Both languages come out alike: 1.2 billion is 12亿, May is 5月. */
export function figuresIn(text:string):Figure[]{
  let plain=text.replace(/[\uff01-\uff5e]/gu,char=>String.fromCharCode(char.charCodeAt(0)-0xfee0)).toLowerCase();
  MONTHS.forEach((name,index)=>{plain=plain.replace(name,`${index+1}月 `);});
  plain=plain.replace(/(?<![\d.])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/gu,'$1年$3月$4日').replace(/(?<![\d.])(\d{4})-(0[1-9]|1[0-2])(?!\d)/gu,'$1年$2月')
    // 5-6月 speaks of two months, and 3、4日 of two days.
    .replace(/(?<![\d.年])(\d{1,2})(?=\s?[-~～–—、,至到]\s?\d{1,2}\s?([月日号]))/gu,'$1$2');
  return [...plain.matchAll(FIGURE)].map(([shown,whole,fraction='',han,latin,unit])=>({shown:shown.trim(),value:Number(whole!.replaceAll(',','')+fraction),
    scale:han?[...han].reduce((scale,char)=>scale*HAN_SCALE[char]!,1):latin?LATIN_SCALE[latin]!:1,
    unit:unit==='号'?'日':unit==='年'||unit==='月'||unit==='日'?unit:unit?'%':null}));
}
const same=(a:number,b:number)=>Math.abs(a-b)<=Math.abs(a)*1e-9;
/** A table keeps its unit in the header, so a bare number there may carry one here. A month has to be a month in both. */
const bears=(there:Figure,here:Figure)=>(there.unit===here.unit||here.unit===null||there.unit===null&&here.unit!=='月')&&
  (same(there.value*there.scale,here.value*here.scale)||there.unit===null&&there.scale===1&&same(there.value,here.value));

/** Everything a claim says in its own words and cells. */
function wordsOf({text,scope,number,forecast,view,times}:Claim):string[]{
  const days=[times.happened?.from,times.happened?.to,times.due,times.published,number?.period?.from,number?.period?.to];
  return [text,scope,number&&`${number.value}${number.unit}`,number?.of,number?.howCounted,forecast?.lookAt,forecast?.where,forecast?.countsAsTrue,forecast?.countsAsFalse,forecast?.saidBy,
    forecast&&forecast.saidOdds!==null?`${Math.round(forecast.saidOdds*1000)/10}%`:null,view?.saidBy,...days].flatMap(word=>word??[]);
}
const speakerOf=(claim:Claim|undefined)=>claim?.view?.saidBy??claim?.forecast?.saidBy??null;
const bare=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
/** What a program finds wrong with a sentence by itself, in words for the writer. */
export function flawsOf({text,at,claim:label}:Pick<Sentence,'text'|'at'|'claim'>,shown:Shown):string[]{
  const claim=label?shown.claim(label):undefined;
  const behind=[...at.flatMap(item=>[shown.text(item),shown.source(item)?.title,shown.source(item)?.publishedAt]),...claim?wordsOf(claim):[]].flatMap(words=>words?figuresIn(words):[]);
  const loose=[...new Set(figuresIn(text).filter(here=>!behind.some(there=>bears(there,here))).map(figure=>figure.shown))];
  const flaws=loose.map(figure=>`“${figure}”在它靠的原文和判断里找不到：照原文的数和日期写，没有就别写`),speaker=speakerOf(claim);
  if(speaker&&!bare(text).includes(bare(speaker)))flaws.push(claim!.kind==='forecast'?`这是预测，要写明是“${speaker}”预计的`:`这是一家之言，要写明是“${speaker}”说的`);
  return flaws;
}

// ---------------------------------------------------------------- what the reviewer said

/** The verdict on each sentence. One that cannot be read, and two on the same sentence, leave it as if nobody had looked at it. */
export function readReview(raw:unknown):{verdicts:Map<string,SentenceVerdict>;missed:string[]}{
  const {verdicts:items=[],missed=[]}=Outer.review.safeParse(raw).data??{},verdicts=new Map<string,SentenceVerdict>(),spoilt=new Set<string>();
  for(const item of items){
    const {data}=SentenceVerdictSchema.safeParse(item),named=(item as {sentence?:unknown}|null)?.sentence,id=typeof named==='string'?named.trim():null;
    if(id===null)continue;
    if(!data||verdicts.has(id))spoilt.add(id);else verdicts.set(id,data);
  }
  for(const id of spoilt)verdicts.delete(id);
  return {verdicts,missed:missed.flatMap(text=>typeof text==='string'&&text.trim()?[clip(text,500)]:[])};
}
/** `mend`: not as it stands. The writer gets one more try, and what is no better then does not appear in the answer. */
export type Ruling={outcome:'keep';full:boolean;short:string|null}|{outcome:'mend';problems:string[]};
const SAID_AS={fact:'已经是这样',plan:'计划',forecast:'预测',view:'一家之言'} as const;
export function ruleOn(sentence:Sentence,point:Point,verdict:SentenceVerdict|undefined,shown:Shown):Ruling{
  const problems=flawsOf(sentence,shown);
  if(!verdict)return {outcome:'mend',problems:[...problems,'审的人没有说这一句行不行']};
  const kind=sentence.claim?shown.claim(sentence.claim)?.kind:undefined,there=kind==='forecast'||kind==='view'?kind:verdict.thereSaidAs;
  if(verdict.answers==='other')problems.push(`这句答的是“${clip(verdict.reallyAnswers,300)}”，不是问的“${clip(point.asks,300)}”`);
  if(there!=='fact'&&verdict.hereSaidAs!==there)problems.push(`原文是${SAID_AS[there]}，这句说成了${SAID_AS[verdict.hereSaidAs]}`);
  const beyond=tidy(verdict.notBehindIt);if(beyond)problems.push(`原文没有这么说：${clip(beyond,300)}`);
  const condition=tidy(verdict.conditionLeftOut);if(condition)problems.push(`原文有前提，这句没带上：${clip(condition,300)}`);
  return problems.length?{outcome:'mend',problems}:{outcome:'keep',full:verdict.answers==='this',short:tidy(verdict.short)};
}

// ---------------------------------------------------------------- the count

/** Who asks is read from the login. Anything but a person spends what the library keeps for itself, never what is kept for people. */
export const askerOf=(actor:PrincipalActor|undefined):{lane:Extract<Question['lane'],'person'|'self'>;from:QuestionDraft['from']}=>actor?.kind==='human'?{lane:'person',from:'person'}:{lane:'self',from:'unknown'};
export interface KeptSentence {sentence:Sentence;full:boolean;short:string|null}
export interface AnswerCount {question:string;points:readonly Point[];left:readonly string[];missed:readonly string[];
  /** Points for which the search brought up anything at all. */
  found:ReadonlySet<string>;kept:readonly KeptSentence[];shown:Shown;from:QuestionDraft['from']}
/** Answered only when each point is: by a sentence that says just that and that nobody disputes. Every gap is named and comes with a question that can be put back as it is. */
export function countAnswer({question,points,left,missed,found,kept,shown,from}:AnswerCount):Pick<Answer,'state'|'statements'|'missing'|'questionDrafts'>{
  const gaps:{asks:string;why:string}[]=[],statements=new Map<string,Answer['statements'][number]>();
  for(const point of points){
    const own=kept.filter(item=>item.sentence.point===point.id);
    for(const {sentence:{text,at,claim:label}} of own){
      const claim=label?shown.claim(label):undefined,ref:ClaimRef|null=claim?{id:claim.id,version:claim.version}:null,cites=at.flatMap(item=>shown.cite(item)??[]);
      if(ref||cites.length)statements.set(text,{text,cites,claim:ref});
    }
    const contested=own.some(({sentence:{claim}})=>claim!==null&&shown.claim(claim)?.state==='contested'),short=own.flatMap(item=>item.short??[]);
    if(!own.length)gaps.push({asks:point.asks,why:found.has(point.id)?'翻到的几段都没有答到这件事':'没找到'});
    else if(contested)gaps.push({asks:point.asks,why:'两边说法对不上，哪边对还没定'});
    else if(!own.some(item=>item.full))gaps.push({asks:point.asks,why:short.length?`只答到一截，还差：${clip(short.join('；'),300)}`:'只答到一截'});
  }
  const asked=new Set([question,...points.map(point=>point.asks)].map(questionKey));
  for(const [texts,why] of [[left,`一次最多答 ${MAX_POINTS} 点，这一点没有去找`],[missed.slice(0,MAX_MISSED),'拆问题的时候漏了，没有去找']] as const)
    for(const asks of texts){const key=questionKey(asks);if(!asked.has(key)){asked.add(key);gaps.push({asks,why});}}
  return {state:!statements.size?'unanswered':gaps.length?'partial':'answered',statements:[...statements.values()],
    missing:gaps.map(({asks,why})=>`${clip(asks,500)}：${why}`),
    questionDrafts:gaps.slice(0,20).map(({asks,why})=>({text:asks,parent:null,about:[],from,why:clip(asks===question?`问的时候${why}`:`有人问“${clip(question,300)}”，这一点${why}`,1000),wrongClaim:null}))};
}
