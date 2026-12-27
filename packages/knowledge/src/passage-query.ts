import {planWikiLexicalQuery} from './wiki-lexical-query.ts';

const MAX_TERMS=64,MAX_LITERAL=64;
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const HAN='(?![的了和与或及在是有为把被对从到这那我你他])\\p{Script=Han}',LONE_HAN=new RegExp(`^${HAN}$`,'u');
/** A number and what it counts, and one letter in front of a character, as in 5月, 2% or A股. */
const MEASURE=new RegExp(`(\\p{Number}[\\p{Number}.,]*) ?([%‰°]|${HAN})`,'gu'),LETTERED=new RegExp(`(?<![\\p{Script=Latin}\\p{Number}])\\p{Script=Latin}${HAN}`,'gu');

/**
 * What a query looks for in the passages. The page planner drops single characters, and a name the dictionary does not know
 * falls apart into exactly those, so they are paired up; so do 5月 and A股, which stay whole. When nothing is left, the query is looked for as it stands.
 * No terms at all means that it cannot be looked for: fewer than two characters.
 */
export function planPassageQuery(query:string):{terms:string[];termsDropped:boolean}{
  const text=query.normalize('NFKC').toLowerCase(),plan=planWikiLexicalQuery(query);
  const measures=[...[...text.matchAll(MEASURE)].flatMap(([,number,unit])=>[`${number}${unit}`,`${number} ${unit}`]),...[...text.matchAll(LETTERED)].map(([term])=>term)];
  const loose=Array.from(segmenter.segment(text),({segment})=>LONE_HAN.test(segment)?segment:' ').join('');
  const pairs=loose.split(' ').flatMap(run=>{const chars=Array.from(run);return chars.slice(1).map((char,at)=>chars[at]+char);});
  const all=[...new Set([...plan.terms,...measures,...pairs])];
  if(all.length)return {terms:all.slice(0,MAX_TERMS),termsDropped:plan.termsTruncated||all.length>MAX_TERMS};
  const literal=Array.from(text.replace(/[\p{Cc}\p{Cs}]+/gu,' ').trim());
  return {terms:literal.length<2?[]:[literal.slice(0,MAX_LITERAL).join('')],termsDropped:plan.termsTruncated||literal.length>MAX_LITERAL};
}
