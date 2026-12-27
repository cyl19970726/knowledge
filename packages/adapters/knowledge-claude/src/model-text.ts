import {zodOutputFormat} from '@anthropic-ai/sdk/helpers/zod';
import type {z} from 'zod';
import {partsIn,readText,type Desk,type DeskSource,type WrittenClaim} from '@commerce/knowledge-application';
import {escapeUntrusted,unescapeUntrusted} from './providers.ts';

/** Other people's words, on one line: a line of their own could pass for a label or a heading of ours. */
export const escape=(text:string)=>escapeUntrusted(text.replace(/\s*[\n\v\f\r\u0085\u2028\u2029]\s*/gu,' '));
/** A model copies what it was shown, signs that we had escaped included. */
export const asWritten=(value:unknown):unknown=>typeof value==='string'?unescapeUntrusted(value):Array.isArray(value)?value.map(asWritten)
  :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([name,item])=>[name,asWritten(item)])):value;
export const outputFormat=(schema:z.ZodType)=>{const {type,schema:json}=zodOutputFormat(schema);return {type,schema:json};};
const heading=({title,publisher,publishedAt}:DeskSource)=>`标题：${escape(title??'没有')}\n发的人：${escape(publisher??'不知道')}\n发的日子：${publishedAt??'不知道'}`;
export const fenced=(source:DeskSource,passages:readonly {at:string;text:string}[])=>`<资料>\n${heading(source)}\n${passages.map(({at,text})=>`[${at}] ${escape(text)}`).join('\n')}\n</资料>`;
/** The passages by source, each source with its heading. */
export function lay(desk:Desk,wanted:(at:string)=>boolean):string{
  return desk.sources().flatMap(source=>{const passages=desk.passages().filter(({at})=>at.startsWith(`${source.label} `)&&wanted(at));return passages.length?[fenced(source,passages)]:[];}).join('\n\n')||'（没有）';
}
/** What these passages say. */
export const textsOf=(desk:Desk,labels:readonly string[]):string[]=>labels.flatMap(at=>desk.text(at)??[]);
export const LIST=(labels:readonly string[])=>labels.join('、')||'没有';
type Days={from:string|null;to:string|null};
const yearOf=(day:string)=>`${Number(day.slice(0,4))} 年`,monthOf=(day:string)=>`${yearOf(day)} ${Number(day.slice(5,7))} 月`,isLast=(day:string)=>new Date(Date.parse(day)+86_400_000).getUTCDate()===1;
type Speaks=Pick<WrittenClaim,'text'>;
/**
 * Whether somebody has to see the very day: the claim says it in its own words, or the passages say only that it was some time in that month or year, so that whoever wrote the cell guessed the day.
 * With 4 月中旬 in the source, the first of April is a guess. Of the last day 年底 and late April speak well enough, and in a claim of one whole year 年底 is that last day and says nothing of the first.
 */
const toBeSeen=({text}:Speaks,day:string,end:'from'|'to',grounds:readonly string[],wholeYear=false)=>{
  const [year,month,date]=day.split('-').map(Number);
  return readText(text).days.some(item=>item.unit==='day'&&item.month===month&&item.day===date)
    ||[text,...grounds].some(words=>partsIn(words).some(part=>(part.year===null||part.year===year)&&(part.month??(end==='from'?1:12))===month&&!(part.late&&(end==='to'||wholeYear&&part.month===null))));
};
/**
 * A cell can only hold days, so "from 2019 to 2023" stands in it as 2019-01-01 and 2023-12-31, and whoever holds that against the source finds that nobody said those days.
 * Where the ends are those of whole years or months they are called by these, for they are the same days. The cell keeps them.
 */
function endsOf(claim:Speaks,{from,to}:Days,grounds:readonly string[]):Days{
  const whole=(begins:string,isEnd:(day:string)=>boolean)=>(from??begins).endsWith(begins)&&(to===null||isEnd(to));
  const name=from!==null&&toBeSeen(claim,from,'from',grounds,from.endsWith('-01-01')&&to===`${from.slice(0,4)}-12-31`)||to!==null&&toBeSeen(claim,to,'to',grounds)?null:whole('-01-01',day=>day.endsWith('-12-31'))?yearOf:whole('-01',isLast)?monthOf:null;
  return name?{from:from&&name(from),to:to&&name(to)}:{from,to};
}
const dueOf=(claim:Speaks,due:string|null,grounds:readonly string[])=>due===null||!isLast(due)||toBeSeen(claim,due,'to',grounds)?due:`${(due.endsWith('-12-31')?yearOf:monthOf)(due)}底`;
function span(claim:Speaks,days:Days|null|undefined,grounds:readonly string[]):string{
  if(!days)return '没写';
  const {from,to}=endsOf(claim,days,grounds),[year]=/^\d+ 年 /u.exec(from??'')??[];
  if(from!==null&&from===to&&from!==days.from)return from;
  return `${from??'不知道'}${/[年月]$/u.test(from??'')?'':' '}到 ${(year&&to?.startsWith(year)?to.slice(year.length):to)??'还没完'}`;
}
/** The days in the cells of a claim that go by another name, with that name. `grounds`: the passages that carry it. */
export function dayNames({text,times,number}:Pick<WrittenClaim,'text'|'times'|'number'>,grounds:readonly string[]):Map<string,string>{
  const spans=[times.happened,number?.period].flatMap(days=>days?[[days,endsOf({text},days,grounds)] as const]:[]);
  return new Map([[times.due,dueOf({text},times.due,grounds)] as const,...spans.flatMap(([days,ends])=>[[days.from,ends.from],[days.to,ends.to]] as const)].flatMap(([day,name])=>day!==null&&name!==null&&name!==day?[[day,name] as const]:[]));
}
export function cells(draft:WrittenClaim,grounds:readonly string[]):string[]{
  const {drives,number,forecast,view,times}=draft;
  return [`kind：${draft.kind}`,`范围：${escape(draft.scope??'没写')}`,`哪段日子：${span(draft,times.happened,grounds)}`,
    ...drives?[`箭头：${escape(drives.from.name)} ${drives.direction} ${escape(drives.to.name)}，分量 ${drives.weight}`]:[],
    ...number?[`数：${number.value} ${escape(number.unit)}，数的是${escape(number.of)}，${span(draft,number.period,grounds)}，怎么数的：${escape(number.howCounted??'原文没写')}`]:[],
    ...forecast?[`预测：看${escape(forecast.lookAt)}，去${escape(forecast.where)}看，${dueOf(draft,times.due,grounds)} 见分晓；算对：${escape(forecast.countsAsTrue)}；算错：${escape(forecast.countsAsFalse)}；${escape(forecast.saidBy)}说的，把握 ${forecast.saidOdds??'没给'}`]:[],
    ...view?[`看法：${escape(view.saidBy)}说的`]:[]];
}
