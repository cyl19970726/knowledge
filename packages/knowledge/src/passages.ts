import {KnowledgeError} from './types.ts';

/** Offsets count UTF-16 units of the exact stored text: `text.slice(start,end)===passage.text`. */
export interface SourcePassage {id:string;start:number;end:number;text:string}
type Span=[start:number,end:number];
interface Block {start:number;end:number;heading:boolean;title:boolean;rows:boolean}

/** Both limits come from the public contract. */
const MAX_LENGTH=20_000,MAX_COUNT=5_000;
const PROSE=600,ROWS=1_200;
// Character classes are spelled out: \p{…} and Intl.Segmenter change with the runtime, and a frozen cut must not.
const HEADING=/^ {0,3}#{1,6}[ \t]+\S/;
const ROW=/^\s*(?:\||[-*+•·][ \t]|\d{1,3}(?:[.)）][ \t]|、)|[（(]\d{1,3}[)）]|[^\s][^\t]*\t)/;
/** A short line on its own without closing punctuation is taken for the title of what follows. */
const isTitle=(line:string)=>line.trim().length<=40&&!/^\s*(?:[-*+•·]\s|\|)|[。！？!?….；;，,]\s*$/.test(line);
/** Initials, a few abbreviations, list numbers and decimals do not end a sentence. */
const SENTENCE=/(?:[。！？；…]+|(?<!(?:\b(?:[A-Za-z]|Mr|Mrs|Ms|Dr|No|vs|Fig)|^[ \t]*\d{1,3})(?=\.))(?<![.!?;])[.!?;]+(?=["'”’)\]]*(?:[\s\u2E80-\uFFFF]|$)))["'”’」』）】》)\]]*/gm;
const LINE=/\n/g,CLAUSE=/[，、：]|\s+/g;

function blocks(text:string):Block[]{
  const found:Block[]=[];let at=0,open=false;
  for(const line of text.split('\n')){
    const start=at,end=at+line.length,heading=HEADING.test(line),last=found.at(-1);at=end+1;
    if(!line.trim()){open=false;continue;}
    if(open&&last&&(last.heading||!heading)){
      if(last.heading)last.rows=ROW.test(line);
      last.end=end;last.heading&&=heading;last.title=false;
    }else found.push({start,end,heading,title:!heading&&isTitle(line),rows:ROW.test(line)});
    open=true;
  }
  const joined:Block[]=[];
  for(const next of found){
    const last=joined.at(-1);
    const list=!!last&&last.rows&&next.rows&&next.end-last.start<=ROWS;
    if(last&&(list||last.heading||last.title&&!next.title))
      Object.assign(last,{end:next.end,heading:next.heading,title:next.title&&!list,rows:next.rows});
    else joined.push(next);
  }
  return joined;
}
/** Packs whole units into even pieces; a unit far over the limit is cut again at the next weaker kind of break. */
function pieces(text:string,[start,end]:Span,limit:number,breaks:readonly RegExp[]):Span[]{
  if(end-start<=limit)return [[start,end]];
  const out:Span[]=[];let from=start,prev=start;
  if(!breaks.length){ // One unbroken run: there is no good place to cut, only a surrogate pair to keep whole.
    for(;end-from>ROWS;from=prev){
      prev=from+ROWS;if(/[\uD800-\uDBFF]/.test(text[prev-1]))prev--;
      out.push([from,prev]);
    }
    return [...out,[from,end]];
  }
  const aim=(end-start)/Math.ceil((end-start)/limit);
  const stops=[...text.slice(start,end).matchAll(breaks[0])].map(match=>start+match.index+match[0].length);
  for(const stop of [...stops,end]){
    if(stop-prev>2*limit){out.push(...pieces(text,[from,stop],limit,breaks.slice(1)));from=stop;}
    else if(stop-from>=aim){out.push([from,stop]);from=stop;}
    prev=stop;
  }
  if(from<end)out.push([from,end]);
  return out;
}
function trim(text:string,[start,end]:Span):Span[]{
  const part=text.slice(start,end),body=part.trim(),from=start+part.length-part.trimStart().length;
  return body?[[from,from+body.length]]:[];
}
function join(spans:readonly Span[],room:number):Span[]{
  const out:Span[]=[];
  for(const [start,end] of spans){const last=out.at(-1);
    if(last&&end-last[0]<=room)last[1]=end;else out.push([start,end]);}
  return out;
}
function cutV1(text:string):Span[]{
  let spans=blocks(text).flatMap(block=>{
    const lines=text.slice(block.start,block.end).split('\n').filter(line=>line.trim());
    const rows=lines.filter(line=>ROW.test(line)).length*2>=lines.length;
    return pieces(text,[block.start,block.end],rows?ROWS:PROSE,rows?[LINE,SENTENCE,CLAUSE]:[SENTENCE,LINE,CLAUSE]);
  }).flatMap(span=>trim(text,span));
  for(let room=40;spans.length>MAX_COUNT&&room<2*MAX_LENGTH;room*=2)spans=join(spans,Math.min(room,MAX_LENGTH));
  // Nothing but whitespace still gets one passage, so "already cut" never looks like "not cut yet".
  return spans.length||!text?spans:[[0,Math.min(text.length,MAX_LENGTH)]];
}
/**
 * A released cutter is frozen: passage ids that were handed out must keep their meaning. Change the way of cutting by
 * adding a version, never by editing one. Sources stored before the version was recorded belong to version 1 for good.
 */
const CUTTERS:Readonly<Record<number,(text:string)=>Span[]>>={1:cutV1};
export const PASSAGE_CUT_VERSION=1;
export function cutPassages(text:string,version:number=PASSAGE_CUT_VERSION):SourcePassage[]{
  const cutter=CUTTERS[version];
  if(!cutter)throw new KnowledgeError('PASSAGE_CUT_UNKNOWN','This source was cut by a version this build does not know',409);
  return cutter(text).map(([start,end],at)=>({id:`p${at+1}`,start,end,text:text.slice(start,end)}));
}
/** Read from the opening passage; null rather than a guess when the text does not start with a title. */
export function sourceTitle(opening:string):string|null{
  const [line,next]=opening.split('\n',2);
  const title=(HEADING.test(line)?line.replace(/^\s*#+/,''):next!==undefined&&!next.trim()&&isTitle(line)?line:'').trim();
  return title.length<=500&&/[\p{L}\p{N}]/u.test(title)?title:null;
}
