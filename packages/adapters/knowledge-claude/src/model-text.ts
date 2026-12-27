import {zodOutputFormat} from '@anthropic-ai/sdk/helpers/zod';
import type {z} from 'zod';
import type {Desk,DeskSource,WrittenClaim} from '@commerce/knowledge-application';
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
export const LIST=(labels:readonly string[])=>labels.join('、')||'没有';
const span=(days:{from:string|null;to:string|null}|null|undefined)=>days?`${days.from??'不知道'} 到 ${days.to??'还没完'}`:'没写';
export function cells(draft:WrittenClaim):string[]{
  const {drives,number,forecast,view,times}=draft;
  return [`kind：${draft.kind}`,`范围：${escape(draft.scope??'没写')}`,`哪段日子：${span(times.happened)}`,
    ...drives?[`箭头：${escape(drives.from.name)} ${drives.direction} ${escape(drives.to.name)}，分量 ${drives.weight}`]:[],
    ...number?[`数：${number.value} ${escape(number.unit)}，数的是${escape(number.of)}，${span(number.period)}，怎么数的：${escape(number.howCounted??'原文没写')}`]:[],
    ...forecast?[`预测：看${escape(forecast.lookAt)}，去${escape(forecast.where)}看，${times.due} 见分晓；算对：${escape(forecast.countsAsTrue)}；算错：${escape(forecast.countsAsFalse)}；${escape(forecast.saidBy)}说的，把握 ${forecast.saidOdds??'没给'}`]:[],
    ...view?[`看法：${escape(view.saidBy)}说的`]:[]];
}
