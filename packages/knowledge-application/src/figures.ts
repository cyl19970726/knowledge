/**
 * The numbers in a text, and which of a sentence are nowhere in what it rests on. Both languages come out alike: 1.2 billion is 12亿, May is 5月, 三成 is 30%.
 * A sentence copied from its source always passes, for both are read the same way.
 */
type Unit='年'|'月'|'日'|'季'|'%';
export interface Figure {
  shown:string;
  /** More than one where the text leaves it open: 5m is five metres or five million, and the cells of a table may be in 亿元. */
  values:number[];
  unit:Unit|null;
  /** What follows says what is counted, so that 2026 天 is no year. */
  counts:boolean;
  /** One of the small words that only sum up, as in 两个港口, 三家 or two ports. It can stand behind a number, but nobody has to find it in the source. */
  soft:boolean;
}
const HAN_DIGITS='零一二三四五六七八九',SCALE:Record<string,number>={十:10,百:100,千:1e3,万:1e4,亿:1e8,thousand:1e3,k:1e3,million:1e6,mn:1e6,m:1e6,billion:1e9,bn:1e9,b:1e9,trillion:1e12,tn:1e12,t:1e12};
const NUM=String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?)`,DIGIT='[零〇一二两三四五六七八九]',HAN_SCALE='(?:[十万亿]|百(?!分)|千(?![瓦克米伏]))',WESTERN='(?:thousand|million|billion|trillion|mn|bn|tn)(?![a-z])',LETTER='[kmbt](?![a-z0-9])';
const PERCENT='%|percent(?!age)|per cent|pct',TENTHS='成(?![不为本功立交员长果熟就都了])';
const FIGURE=new RegExp(`(?:(?<![a-z0-9.])(?<arabic>${NUM}(?:\\s?${HAN_SCALE}+(?:(?:${NUM}|${DIGIT})${HAN_SCALE}+)*)?)|(?<han>(?:${DIGIT}|${HAN_SCALE})+(?:点${DIGIT}+[十百千万亿]*)?))`+
  `(?:\\s?(?<western>${WESTERN})|(?<letter>${LETTER}))?(?:\\s?(?<unit>年|月|日(?![元本均])|号|季度?|‰|${PERCENT}|${TENTHS}))?`,'gu');
/** Behind a lone character that may be a word like any other. */
const COUNTS=String.raw`(?:[年月日号天周成倍艘人次名条元块吨座位台辆份部间所支只张套层代期季档线批轮岁股]|星期(?![待望间])|个(?:多?月|季|小时|星期(?![待望间])|百分点|基点|点|人(?![工才造类])))`,COUNTED=new RegExp(`^\\s?${COUNTS}`,'u');
/** 2026 behind a quarter is its year, unless it counts something itself. */
const QUARTER_FIRST=new RegExp(String.raw`([1-4])季度[\s']*(20[0-4]\d|(?<=')\d{2})(?![\d年]|[.,]\d|\s?(?:[十百千万亿%‰]|(?:thousand|million|billion|trillion|mn|bn|tn|[kmbt])(?![a-z])|(?!成)${COUNTS}))`,'gu');
const SUMS_UP=/^\s?(?:[个家种款项处类位所件样方边头]|大)/u;
const GLUE='的了和与或及在是到至起前后初末底以比由被把对从为有';

const NAMES=['jan(?:uary)?','feb(?:ruary)?','mar(?:ch)?','apr(?:il)?','may','june?','july?','aug(?:ust)?','sept?(?:ember)?','oct(?:ober)?','nov(?:ember)?','dec(?:ember)?'];
const DAY=String.raw`(\d{1,2})(?:st|nd|rd|th)?`,DAYS=String.raw`${DAY}(?:\s?[-–]\s?(\d{1,2})(?!\d))?`;
const MONTHS=NAMES.map(name=>({dayFirst:new RegExp(`(?<![a-z\\d.,])${DAY}\\s(?:of\\s)?${name}(?![a-z])\\.?`,'gu'),dayLast:new RegExp(`(?<![a-z])${name}\\.?\\s${DAYS}(?![\\d%]|[.,]\\d|\\s?${WESTERN})`,'gu'),
  // "Demand may fall" is no month.
  alone:new RegExp(name==='may'?'(?<=(?<![a-z])(?:in|by|since|of|from|until|till|to|early|late|mid|this|last|next|and|through|before|after)[\\s-])may(?![a-z])|(?<![a-z])may(?=\\s\\d)':`(?<![a-z])${name}(?![a-z])\\.?`,'gu')}));
const SEPARATOR=String.raw`\s?(?:[-~～–—至到]|to(?![a-z]))\s?`;
// A comma may just as well end a clause: 从 30 增至 40，5月起涨价.
const SHARED_DAY=new RegExp(String.raw`(?<![\d.])(\d{1,2})(?=\s?[-~～–—、至到和或]\s?\d{1,2}\s?([年月日号]))`,'gu'),MOST:Record<string,number>={月:12,日:31,号:31};
// "Rose in 2025 to $30 billion" speaks of a year.
const SHARED=new RegExp(`(?<![\\d.,a-z])(?!(?:19|20)\\d{2}\\s?to(?![a-z]))(${NUM})(?=${SEPARATOR}\\$?${NUM}\\s?(${WESTERN}|${LETTER}|[十百千]?万亿|[十百千]?[万亿]|季度|${PERCENT}|${TENTHS}))`,'gu');

/** Behind an English number word up to ten these say how long, how often or how many people, and that is no summing up. */
const MEASURED=/^[\s-](?:days?|nights?|weeks?|months?|hours?|minutes?|times|people|percentage|basis)(?![a-z])/u;
const ONES=['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'],TENS=['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
const WORDS=new RegExp(`(?<![a-z])(?:(${TENS.join('|')})(?:[\\s-](${ONES.slice(0,9).join('|')}))?|(${ONES.join('|')}))(?![a-z])`,'gu'),QUARTER=/(?<![a-z0-9])(?:(first|1st)|(second|2nd)|(third|3rd)|(?:fourth|4th))(?:\s(?:fiscal|financial|calendar))?[\s-]quarter(?![a-z])/gu;
const ORDINALS=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth'],ORDINAL=new RegExp(`(?<![a-z])(${ORDINALS.join('|')})(?=[\\s-](?:generation|round|phase|stage|batch|edition|floor|time|place)(?![a-z]))`,'gu');
/** Stands before a number that was a word. */
const SPELT='\u2060';
function plainOf(text:string):string{
  // The full-width comma stays: it ends a clause and never groups digits.
  let plain=text.replace(/[\uff01-\uff0b\uff0d-\uff5e]/gu,char=>String.fromCharCode(char.charCodeAt(0)-0xfee0)).replace(/[\u00a0\u2060]/gu,' ').toLowerCase();
  plain=plain.replace(/(?<![a-z])(?:us\$|hk\$|nt\$|usd|rmb|cny|eur|gbp|hkd|jpy|krw|twd|sgd|aud|cad|chf|inr)\s?(?=\d)/gu,' $').replace(/(\$\s?\d[\d,.]*)\s(?=[kmbt](?![a-z0-9]))/gu,'$1')
    .replace(QUARTER,(_,first,second,third)=>` ${first?1:second?2:third?3:4}季度 `).replace(WORDS,(_,tens,one,alone)=>SPELT+(tens?(TENS.indexOf(tens)+2)*10+ONES.indexOf(one)+1:ONES.indexOf(alone)+1)).replace(ORDINAL,(_,word)=>SPELT+(ORDINALS.indexOf(word)+1))
    .replace(/\u2060?(?<![\d.,])(\d{1,2})\shundred(?![a-z])(?:\sand\s\u2060?(\d{1,2})(?!\d))?/gu,(_,number,rest)=>`${Number(number)*100+Number(rest??0)}`).replace(/\u2060?(?<![\d.,])(\d{1,2})[\s-]decades?(?![a-z])/gu,(_,number)=>`${Number(number)*10}年 `).replace(/(?<![a-z])decade(?![a-z])/gu,' 10年 ')
    .replace(/(?<=\d)[\s-]years?(?![a-z]|[\s-]old)/gu,'年 ').replace(/(?<!\d)((?:19|20)\d{2})\s?(?=财年|财政年度|[上下]半年)/gu,' $1年 ')
    .replace(/(?<![a-z0-9.])(?:20(\d{2})\s?|(\d{2}))q([1-4])(?![a-z0-9])/gu,(_,full,short,quarter)=>` 20${full??short}年${quarter}季度 `).replace(/(?<![a-z0-9])q([1-4])(?![a-z0-9])/gu,' $1季度 ').replace(/(?<![a-z0-9.])([1-4])q(\d{2})(?![a-z0-9])/gu,' 20$2年$1季度 ')
    .replace(/(?<![a-z0-9])(?:[fc]y\s?(?:20)?|[12]h(?:20)?)(\d{2})e?(?![a-z0-9])/gu,' 20$1年 ');
  // Q1 2026 comes out as 2026Q1 does; Q1 2050 万台 speaks of no year.
  plain=plain.replace(QUARTER_FIRST,(_,quarter,year)=>` 20${year.slice(-2)}年${quarter}季度 `);
  MONTHS.forEach(({dayFirst,dayLast,alone},index)=>{plain=plain.replace(dayFirst,` ${index+1}月$1日 `).replace(dayLast,(_,from,to)=>` ${index+1}月${from}日 ${to?`${to}日 `:''}`).replace(alone,` ${index+1}月 `);});
  plain=plain.replace(/(?<![\d.])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/gu,'$1年$3月$4日').replace(/(?<![\d.])((?:19|20)\d{2})[-/.](0[1-9]|1[0-2])(?!\d|\s?[十百千万亿%$]|\s?(?:thousand|million|billion|trillion))/gu,'$1年$2月');
  // 5-6月 speaks of two months, 1、2、3日 of three days, and $90-95 billion twice of billions.
  for(let before='';before!==plain;){before=plain;plain=plain.replace(SHARED_DAY,(shown,number,unit)=>Number(number)<=(MOST[unit]??99)?number+unit:shown);}
  return plain.replace(SHARED,'$1$2');
}
/** 1万2千 is 12,000 and 三亿五千万 is 350,000,000. */
function valueOf(run:string):number{
  const [,whole,tenths,scales]=/^(.+)点([零〇一二两三四五六七八九]+)(.*)$/u.exec(run)??[];
  if(tenths)return [...scales!].reduce((value,char)=>value*SCALE[char]!,Number(`${valueOf(whole!)}.${[...tenths].map(valueOf).join('')}`));
  let total=0,section=0,current:number|null=null;
  for(const [token] of run.matchAll(/\d[\d,]*(?:\.\d+)?|[零〇一二两三四五六七八九十百千万亿]/gu)){
    const scale=SCALE[token],digit=HAN_DIGITS.indexOf(token.replace('〇','零').replace('两','二'));
    if(scale===undefined)current=digit<0?Number(token.replaceAll(',','')):(current??0)*10+digit;
    else if(scale<1e4){section+=(current??1)*scale;current=null;}
    else if(scale===1e4){total+=(section+(current??0))*scale;section=0;current=null;}
    else{total=(total+section+(current??0))*scale;section=0;current=null;}
  }
  return total+section+(current??0);
}
/** Whether these characters are a number here, and not part of a word as in 万一, 几十 or 五一. */
function kindOf(run:string,before:string,after:string):'number'|'soft'|'word'{
  if(/^[百千万亿]/u.test(run)||/[几数]$/u.test(before)||/^几/u.test(after))return 'word';
  // 一天 is any day, but 一季度, 一月 and 一成 are what they say.
  if(run==='一'&&!(/^\s?[月季]/u.test(after)||/月\s?$/u.test(before)&&/^\s?[日号]/u.test(after)||new RegExp(`^\\s?${TENTHS}`,'u').test(after)))return COUNTED.test(after)||SUMS_UP.test(after)?'soft':'word';
  if(run.length===1)return run==='一'||COUNTED.test(after)?'number':SUMS_UP.test(after)?'soft':'word';
  return /[十百千万亿点]/u.test(run)||run.length===4||/^\s?年/u.test(after)?'number':'word';
}
/** Numbers as digits or as words. A digit that belongs to a name, as in HBM3, is none. */
export function figuresIn(text:string):Figure[]{
  const plain=plainOf(text),figures:Figure[]=[];
  for(const found of plain.matchAll(FIGURE)){
    const {arabic,han,western,letter,unit}=found.groups!,run=arabic??han!,start=found.index,end=start+found[0].length;
    const sort=han===undefined?null:kindOf(han,plain.slice(0,start),plain.slice(start+han.length));
    if(sort==='word')continue;
    const value=valueOf(run),kind:Unit|null=unit===undefined?null:unit==='号'?'日':unit.startsWith('季')?'季':unit==='年'||unit==='月'||unit==='日'?unit:'%';
    const scaled=western?value*SCALE[western]!:letter?value*SCALE[letter]!:value,open=letter!==undefined&&!/\$\s?$/u.test(plain.slice(0,start));
    const values=(open?[value,scaled]:[scaled]).map(one=>unit==='成'?one*10:unit==='‰'?one/10:one);
    const next=/^\s?(\p{Script=Han})/u.exec(plain.slice(end))?.[1];
    figures.push({shown:found[0].trim(),values,unit:kind??(/百分之\s?$/u.test(plain.slice(0,start))?'%':null),counts:next!==undefined&&!GLUE.includes(next),
      soft:sort==='soft'||plain[start-1]===SPELT&&unit===undefined&&!western&&(value===1||value<=10&&!MEASURED.test(plain.slice(end)))});
  }
  return figures;
}

/** Words that say when, counted from the day a text came out: how many years, months, quarters or days from there. */
const FROM_THERE:[RegExp,number,number,number,number][]=[
  [/(?<![以目之此当从])前年/u,-2,0,0,0],[/(?<!过)去年|(?<!以)上年|(?<![a-z])(?:last year|a year (?:ago|earlier)|year-earlier)/iu,-1,0,0,0],[/(?<![说声证表])明年|(?<![未近历将从本原以往])来年|(?<![a-z])next year/iu,1,0,0,0],[/(?<![以之今最])后年/u,2,0,0,0],
  [/(?<!以)上个?月|(?<![a-z])last month/iu,0,-1,0,0],[/(?<!以)下个?月|(?<![a-z])next month/iu,0,1,0,0],[/(?<!以)上个?季|(?<![a-z])last quarter/iu,0,0,-1,0],[/(?<!基)本季|这个?季|(?<![a-z])this quarter/iu,0,0,0,0],[/(?<!以)下个?季|(?<![a-z])next quarter/iu,0,0,1,0],
  [/(?<![以目之此当从])前[天日]/u,0,0,0,-2],[/昨[天日晚夜]|(?<![a-z])yesterday/iu,0,0,0,-1],[/(?<![说声证表])明[天日]|(?<![a-z])tomorrow/iu,0,0,0,1],[/(?<![以之今天最])后天/u,0,0,0,2]];
/** The same said in full, so that 去年 in a text of June 2026 bears out 2025 年. It may find one too many, as in 投产后年产能: that only lets a year pass which the reviewer still has to find in the source. */
export function saidInFull(text:string,publishedAt:string|null):string[]{
  const found=/^(\d{4})-(\d{2})-(\d{2})/.exec(publishedAt??''),ends=[...(/年[底末]|(?<![a-z])(?:year[- ]end|end of (?:the|this|last|next) year)/iu.test(text)?['12月']:[]),.../年初/u.test(text)?['1月']:[]];
  if(!found)return ends;
  const [year,month,day]=found.slice(1).map(Number) as [number,number,number];
  return [...ends,...FROM_THERE.flatMap(([words,years,months,quarters,days])=>{
    if(!words.test(text))return [];
    if(years)return [`${year+years}年`];
    const at=new Date(Date.UTC(year,months||quarters?month-1+months+quarters*3:month-1,months||quarters?1:day+days)),y=at.getUTCFullYear(),m=at.getUTCMonth()+1;
    return [months?`${y}年${m}月`:days?`${y}年${m}月${at.getUTCDate()}日`:`${y}年${Math.ceil(m/3)}季度`];})];
}

const same=(a:number,b:number)=>Math.abs(a-b)<=Math.abs(a)*1e-9;
const meet=(there:readonly number[],here:readonly number[])=>there.some(a=>here.some(b=>same(a,b)));
const mayBeYear=({values:[value],counts}:Figure)=>!counts&&Number.isInteger(value)&&value!>=1900&&value!<=2100;
interface Ground {figures:Figure[];isTable:boolean;scales:number[];hasPercent:boolean}
/** The cells of a table keep their unit in the header. */
function groundOf(text:string):Ground{
  const plain=plainOf(text),isTable=/\|[^\n]*\||\t|单位\s?[:：]|\bin (?:thousands|millions|billions)\b/u.test(plain);
  const words=isTable?[...plain.matchAll(/(?<![\d十百千万亿零〇一二两三四五六七八九]\s?)([十百千]?万亿|[十百千]?[万亿]|[百千])(?=美元|元|日元|港元|欧元|吨|人|股|台|片|颗|套|件|美金|\))|(?<!\d\s?)(?<![a-z])(thousand|million|billion|trillion|mn|bn)s?(?![a-z])|\$\s?([kmb])(?![a-z0-9])/gu)]:[];
  return {figures:figuresIn(text),isTable,hasPercent:/[%‰]|percent|per cent|pct/u.test(plain),scales:words.map(([,han,western,letter])=>han?[...han].reduce((scale,char)=>scale*SCALE[char]!,1):SCALE[western??letter!]!)};
}
function bears({isTable,scales,hasPercent}:Ground,there:Figure,here:Figure):boolean{
  if(there.unit===here.unit&&meet(there.values,here.values))return true;
  // In 2026 the harbour …
  if(there.unit===null&&here.unit==='年')return mayBeYear(there)&&meet(there.values,here.values);
  if(there.unit==='年'&&here.unit===null)return mayBeYear(here)&&meet(there.values,here.values);
  if(!isTable||there.unit!==null)return false;
  return here.unit===null?scales.some(scale=>meet(there.values.map(value=>value*scale),here.values)):here.unit==='%'&&hasPercent&&meet(there.values,here.values);
}
/**
 * The numbers of `text` that nothing behind it has, as they are written there. What is behind it comes source by source: a long table is cut into several
 * passages, and only the first of them has the header.
 */
export function strayFigures(text:string,behind:readonly (readonly string[])[]):string[]{
  const grounds=behind.flatMap(source=>{
    const parts=source.map(groundOf),tables=parts.filter(part=>part.isTable),scales=tables.flatMap(part=>part.scales),hasPercent=tables.some(part=>part.hasPercent);
    return parts.map(part=>part.isTable?{...part,scales,hasPercent}:part);
  });
  return [...new Set(figuresIn(text).filter(here=>!here.soft&&!grounds.some(ground=>ground.figures.some(there=>bears(ground,there,here)))).map(figure=>figure.shown.replace(SPELT,'')))];
}
/** A day is no amount, and neither is a year: everything in a report shares them. */
const amountsIn=(text:string)=>figuresIn(text).filter(figure=>!figure.soft&&(figure.unit===null&&!mayBeYear(figure)||figure.unit==='%'));
/** The amounts of `text` that the other has as well, as they are written in `text`. */
export function sharedAmounts(text:string,other:string):string[]{
  const there=amountsIn(other);
  return [...new Set(amountsIn(text).filter(here=>there.some(figure=>figure.unit===here.unit&&meet(figure.values,here.values))).map(figure=>figure.shown.replace(SPELT,'')))];
}
/** Whether the other has every amount of `text`. */
export const hasAllAmounts=(text:string,other:string):boolean=>new Set(amountsIn(text).map(figure=>figure.shown.replace(SPELT,''))).size===sharedAmounts(text,other).length;
