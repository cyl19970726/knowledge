import {planWikiLexicalQuery} from './wiki-lexical-query.ts';

const MAX_TERMS=64,MAX_LITERAL=64;
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const HAN='(?![的了和与或及在是有为把被对从到这那我你他])\\p{Script=Han}',LONE_HAN=new RegExp(`^${HAN}$`,'u');
/** A number and what it counts, as in 5月, 2% or 5 GW; and a single letter in front of a character, as in A股. */
const MEASURE=new RegExp(`(?<![a-z0-9])([0-9]{1,3}(?:,[0-9]{3}){1,4}(?:\\.[0-9]{1,9})?|[0-9]{1,15}(?:\\.[0-9]{1,9})?) ?([%‰°]|[a-z]{1,4}(?![a-z])|${HAN})`,'gu');
const LETTERED=new RegExp(`(?<![a-z0-9])([a-z]) ?(${HAN})`,'gu');

/** A term without a `pattern` is found as it is spelled. A pattern means the same in JavaScript and in PostgreSQL. */
export interface PassageTerm {spellings:readonly string[];pattern:string|null;weight:number}
/** Without words of its own the query is one `literal` term. No terms at all means that it cannot be looked for: it has fewer than two characters. */
export interface PassageQuery {terms:PassageTerm[];termsDropped:boolean;literal:boolean}

/** The longer the better, up to four characters. 200 is not in 1200. */
const plain=(text:string):PassageTerm=>({spellings:[text],pattern:/^[0-9]+$/.test(text)?`(?<![0-9])${text}(?![0-9])`:null,weight:Math.min(Array.from(text).length,4)});
/** Weighs little: it settles between passages that share the words. */
const spaced=(first:string,second:string,pattern:string):PassageTerm=>({spellings:[`${first}${second}`,`${first} ${second}`],pattern,weight:1});
/** 2月 is not in 12月, nor 2% in 0.2% or 200元 in 1,200元. A day may follow anything but a digit, as in 2026.5月. */
function measured(number:string,unit:string):PassageTerm[]{
  const isDate=/^[年月日号]$/u.test(unit),before=isDate?'[0-9]':'[0-9]|[0-9][.,]',after=/^[a-z]/.test(unit)?'(?![a-z])':'';
  const numbers=isDate&&number.includes('.')?[number,number.split('.')[1]!]:[number];
  return numbers.map(value=>spaced(value,unit,`(?<!${before})${value.replaceAll('.','\\.')} ?${unit}${after}`));
}
/** What a query looks for in the passages. The page planner drops single characters, and a name the dictionary does not know falls apart into exactly those, so they are paired up. */
export function planPassageQuery(query:string):PassageQuery{
  const text=query.normalize('NFKC').toLowerCase(),plan=planWikiLexicalQuery(query);
  const measures=[...[...text.matchAll(MEASURE)].flatMap(([,number,unit])=>measured(number!,unit!)),
    ...[...text.matchAll(LETTERED)].map(([,letter,han])=>spaced(letter!,han!,`(?<![a-z0-9])${letter} ?${han}`))];
  const loose=Array.from(segmenter.segment(text),({segment})=>LONE_HAN.test(segment)?segment:' ').join('');
  const pairs=loose.split(' ').flatMap(run=>{const chars=Array.from(run);return chars.slice(1).map((char,at)=>chars[at]+char);});
  const words=(found:readonly string[])=>found.filter(term=>Array.from(term).length>1).map(plain);
  const all=[...new Map([...words(plan.terms),...measures,...words(pairs)].map(term=>[term.pattern??` ${term.spellings[0]}`,term])).values()];
  if(all.length)return {terms:all.slice(0,MAX_TERMS),termsDropped:plan.termsTruncated||all.length>MAX_TERMS,literal:false};
  const literal=Array.from(text.replace(/[\p{Cc}\p{Cs}]+/gu,' ').trim());
  return {terms:literal.length<2?[]:[plain(literal.slice(0,MAX_LITERAL).join(''))],termsDropped:plan.termsTruncated||literal.length>MAX_LITERAL,literal:literal.length>1};
}
