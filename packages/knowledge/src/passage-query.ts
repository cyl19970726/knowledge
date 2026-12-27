import {planWikiLexicalQuery} from './wiki-lexical-query.ts';

/** PostgreSQL keeps 32 patterns at hand and compiles any other one anew for every passage. */
const MAX_TERMS=64,MAX_PATTERNS=24,MAX_LITERAL=64;
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const HAN='(?![的了和与或及在是有为把被对从到这那我你他])\\p{Script=Han}',LONE_HAN=new RegExp(`^${HAN}$`,'u');
/** A number and what it counts, as in 5月, 2% or 5 GW; and a single letter in front of a character, as in A股. */
const MEASURE=new RegExp(`(?<![a-z0-9]|[0-9]\\.)([0-9]{1,3}(?:,[0-9]{3}){1,4}(?:\\.[0-9]{1,9})?|[0-9]{1,15}(?:\\.[0-9]{1,9})?)( ?)([%‰°]|[a-z]{1,4}(?![a-z])|${HAN})`,'gu');
/** What can only be a unit. Any other word behind a number may just come next, as in "abc 15 pro", where 15 is part of the name. */
const SURE_UNIT=/^[年月日号%‰°]$/u,DATE_UNIT=/^[年月日号]$/u;
const LETTERED=new RegExp(`(?<![a-z0-9])([a-z]) ?(${HAN})`,'gu');

/** A term without a `pattern` is found as it is spelled. A pattern means the same in JavaScript and in PostgreSQL. */
export interface PassageTerm {spellings:readonly string[];pattern:string|null;weight:number}
/** Without words of its own the query is one `literal` term. No terms at all means that it cannot be looked for: it has fewer than two characters. */
export interface PassageQuery {terms:PassageTerm[];termsDropped:boolean;literal:boolean}

/** The longer the better, up to four characters. 200 is not in 1200. */
const plain=(text:string):PassageTerm=>({spellings:[text],pattern:/^[0-9]+$/.test(text)?`(?<![0-9])${text}(?![0-9])`:null,weight:Math.min(Array.from(text).length,4)});
/** Weighs little, for it only settles between passages that share the words; but 5gw in one piece is a word like any other. */
const spaced=(first:string,second:string,pattern:string,isWord=false):PassageTerm=>({spellings:[`${first}${second}`,`${first} ${second}`],pattern,weight:isWord?Math.min(first.length+second.length,4):1});
/** Three digits behind a comma may be the rest of a longer number. */
const notAfter=(number:string,grouped=true)=>grouped&&/^[0-9]{3}(?![0-9])/.test(number)?'[0-9]|[0-9][.,]':'[0-9]|[0-9][.]';
/**
 * 2月 is not in 12月, nor 2% in 0.2% or 200元 in 1,200元; but it is in 40,2%, where the comma only ends a clause, and so does the one in 90,200%. A day may follow anything but a digit, as in
 * 2026.5月. Letters written right behind a number may go on: 16g is in 16gb, as it would be without a pattern, and 200gb is in 1,200gb.
 */
function measured(number:string,space:string,unit:string):PassageTerm[]{
  const isDate=DATE_UNIT.test(unit),latin=/^[a-z]/.test(unit),before=isDate?'[0-9]':notAfter(number,!latin&&!SURE_UNIT.test(unit)),counted=latin?`(?:${unit}| ${unit}(?![a-z]))`:` ?${unit}`;
  const numbers=isDate&&number.includes('.')?[number,number.split('.')[1]!]:[number];
  return numbers.map(value=>spaced(value,unit,`(?<!${before})${value.replaceAll('.','\\.')}${counted}`,latin&&!space));
}
/** The number of a measure by itself. Behind 月 or % it says nothing, 12月 is not 12%, but a year is written in many ways. 16gb in one piece is one word, and a single digit is in everything. In "abc 15 月销量" the number belongs to the name in front of it. */
function lone(number:string,space:string,unit:string,isNamed:boolean):PassageTerm[]{
  const isDate=DATE_UNIT.test(unit),years=isDate?number.split('.').filter(part=>part.length>2):[];
  const isWhole=number.length>1&&(isDate?isNamed&&space!=='':!SURE_UNIT.test(unit)&&(space!==''||!/^[a-z]/.test(unit)));
  return [...new Set([...years,...isWhole?[number]:[]])].map(value=>/^[0-9]+$/.test(value)?{...plain(value),weight:1}:{spellings:[value],pattern:`(?<!${notAfter(value)})${value.replaceAll('.','\\.')}(?![0-9])`,weight:1});
}
/** What a query looks for in the passages. The page planner drops single characters, and a name the dictionary does not know falls apart into exactly those, so they are paired up. */
export function planPassageQuery(query:string):PassageQuery{
  const text=query.normalize('NFKC').toLowerCase(),plan=planWikiLexicalQuery(query);
  const counted=[...text.matchAll(MEASURE)],rest=text.replace(MEASURE,' ');
  const measures=[...counted.flatMap(([,number,space,unit])=>measured(number!,space!,unit!)),
    ...[...text.matchAll(LETTERED)].map(([,letter,han])=>spaced(letter!,han!,`(?<![a-z0-9])${letter} ?${han}`))];
  const loose=Array.from(segmenter.segment(text),({segment})=>LONE_HAN.test(segment)?segment:' ').join('');
  const pairs=loose.split(' ').flatMap(run=>{const chars=Array.from(run);return chars.slice(1).map((char,at)=>chars[at]+char);});
  const words=(found:readonly string[])=>found.filter(term=>Array.from(term).length>1).map(plain);
  // The planner has 5gw as well, and without a pattern it would be in 15gw. In abcd2.5vl nothing else stands for 5vl, so there it stays.
  const ofPlanner=plan.terms.filter(term=>!/^[0-9]+[a-z]+$/.test(term)||!measures.some(({spellings:[own]})=>own!.endsWith(term)));
  // It also has the bare 12 of 12月 and the 25 of 3.25%.
  const others=words(ofPlanner.filter(term=>!/^[0-9]+$/.test(term)||new RegExp(`(?<![0-9])${term}(?![0-9])`).test(rest)));
  // Where the number also stands by itself, it keeps its weight.
  const bare=counted.flatMap(({index,1:number,2:space,3:unit})=>lone(number!,space!,unit!,/[a-z] $/.test(text.slice(0,index)))).filter(({pattern})=>!others.some(own=>own.pattern===pattern));
  const all=[...new Map([...others,...measures,...bare,...words(pairs)].map(term=>[term.pattern??` ${term.spellings[0]}`,term])).values()];
  let patterns=0;const terms=all.filter(term=>term.pattern===null||++patterns<=MAX_PATTERNS).slice(0,MAX_TERMS);
  if(all.length)return {terms,termsDropped:plan.termsTruncated||all.length>terms.length,literal:false};
  const literal=Array.from(text.replace(/[\p{Cc}\p{Cs}]+/gu,' ').trim());
  return {terms:literal.length<2?[]:[plain(literal.slice(0,MAX_LITERAL).join(''))],termsDropped:plan.termsTruncated||literal.length>MAX_LITERAL,literal:literal.length>1};
}
