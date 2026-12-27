import {MONEY_IN_FRONT,forTokens,inMoneyOf,sameKind,sizesOf,unitAround,wayOf,type Unit,type Way} from './units.ts';

/**
 * Which numbers and days a claim names, and whether the passages behind it name them too. Another way of writing the same number is the same number:
 * 5 万 and 50,000, 一成 and 10%, 120 万千瓦 and 1.2 GW, 二〇一九年 and 2019. Nothing is worked out: a sum, a difference, a rounded number or "last Wednesday"
 * is not found, and somebody who can read has to show where it is said. So this may ask once too often, and it never says that a number is right.
 */
export interface Quantity {
  /** As it is written, with what makes it larger, what it is measured in and what it counts. */
  said:string;value:number;
  /** Without those: 5 in 5 万 and in 5%. A table writes them once, above the column. */
  bare:number;
  /** What it counts, where that is plain to see: a length of time, things, or nothing, as in 三号, 第三 and H200. Two years are neither two days nor two of anything. */
  of:'hour'|'day'|'week'|'month'|'quarter'|'year'|'thing'|'name'|null;
  unit:Unit|null;
  /** Whether something went up or down by it. */
  way:Way}
/** Where in a text something stands. */
interface Place {at:number;end:number}

const DIGITS:Readonly<Record<string,number>>={'〇':0,'零':0,'一':1,'二':2,'两':2,'兩':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
const TENS:Readonly<Record<string,number>>={'十':10,'百':100,'千':1000},SIZES:Readonly<Record<string,number>>={'万':1e4,'萬':1e4,'亿':1e8,'億':1e8,'兆':1e12};
const WORDS:Readonly<Record<string,number>>={thousand:1e3,k:1e3,million:1e6,mn:1e6,mln:1e6,m:1e6,billion:1e9,bn:1e9,bln:1e9,b:1e9,trillion:1e12,tn:1e12,trn:1e12,t:1e12};
const ENGLISH:Readonly<Record<string,number>>={two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,
  eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,dozen:12},ORDINALS=['third','fourth','fifth','sixth','seventh','eighth','ninth','tenth'];
/** What is counted. A single Chinese numeral says a number only before one of these: 四处 and 三思 are words. */
const COUNTED='[个個家条條份年月日天周週号號点點秒倍座栋棟台臺辆輛艘次位名人元块塊吨噸斤米里度瓦兆吉平立层層间間期届屆代项項笔筆件单單股票张張页頁种種类類级級小公千美欧歐英港韩韓季折岁歲所只隻头頭段批套组組箱]';
/** Of a range the first number is counted as the last one is: 三至五年. */
const UP_TO=`(?:到|至|[-–—~～])\\s*(?:\\d+|[〇零一二两兩三四五六七八九十百千万萬亿億]+)\\s*`;
const NOT_COUNTED=/^(?:十分(?!之)|万一|千万(?!\s*[个個元吨噸人美瓦箱台臺家户戶辆輛件股度条條只隻套名次级級亩平])|三三两两|七七八八)/u;
const MONEY='(?:[$€£¥₩]|\\b(?:usd|eur|gbp|cny|rmb|jpy|hkd)\\s?)',DECIMAL='(?<![\\d.])(\\d+(?:\\.\\d+)?)';
/** 千瓦 and 兆瓦 are units of their own, as kW and MW are. */
const KILO='千(?=[瓦米克伏赫焦帕]|字节|比特)',MEGA='兆(?!\\s*(?:日|美|韩|韓|新台|台)?[元圆圓円])',NUMERAL='〇零一二两兩三四五六七八九十百千万萬亿億兆',RUN=`(?:(?!${KILO}|${MEGA})[${NUMERAL}])+`,SIZE=`(?:(?!${KILO}|${MEGA})[十百千万萬亿億兆])+`;

/** Of a run of Chinese signs: 三千五百, 二〇一九, 十二, 一亿两千万. Null when it is not one number: 三五 is some, and not thirty-five. */
export function chineseNumber(run:string):number|null{
  const signs=[...run];if(!signs.length)return null;
  if(signs.every(sign=>sign in DIGITS))return signs.length===1||signs.length>3?Number(signs.map(sign=>DIGITS[sign]).join('')):null;
  let whole=0,part=0,digit:number|null=null,last=10;
  for(const sign of signs){
    if(sign in DIGITS){digit=DIGITS[sign]!;continue;}
    if(sign in TENS){part+=(digit??1)*TENS[sign]!;last=TENS[sign]!;digit=null;continue;}
    const size=SIZES[sign];if(size===undefined)return null;
    part+=digit??0;digit=null;if(!part&&!whole)return null;
    // 一万亿 is a 万 of 亿, and 一亿两千万 an 亿 and some 万.
    if(size>1e4&&whole&&whole<size)whole=(whole+part)*size;else whole+=part*size;
    part=0;last=size;
  }
  // 三千五 is 3,500 and 一万二 is 12,000, but 三千零五 is 3,005.
  if(digit!==null)part+=signs.at(-2)==='零'||signs.at(-2)==='〇'?digit:last>10?digit*last/10:digit;
  return whole+part;
}

const near=(value:number)=>Number(value.toPrecision(12)),PART:Unit={kind:'%',size:1};
/** Full width is half width. More than that is not made plain, or 10² would be 102. */
const legible=(text:string)=>text.replace(/[\uff01-\uffee]+/gu,run=>run.normalize('NFKC')).replace(/(?<=\d)[,，](?=\d{3}(?!\d))/gu,'');
/** Which signs of a text have been read already. */
function pages(length:number){
  const read=new Uint8Array(length);
  return {free:(from:number,to:number)=>!read.subarray(from,to).includes(1),take:(from:number,to:number)=>{read.fill(1,from,to);}};
}
/** `part`: it says how much of something, so what comes next is not what it counts. */
const WAYS:readonly [way:RegExp,read:(match:RegExpMatchArray)=>[value:number|null,bare?:number],part?:true][]=(()=>{
  const signOf=(sign:string)=>/^\d/.test(sign)?Number(sign):chineseNumber(sign),digits=(run:string)=>[...run].map(sign=>DIGITS[sign]).join(''),sizeOf=(run:string)=>[...run].reduce((size,sign)=>size*(TENS[sign]??SIZES[sign]!),1);
  const names=Object.keys(ENGLISH).join('|'),ones=Object.keys(ENGLISH).slice(0,8).join('|'),start=`(?<![${NUMERAL}\\d])`;
  return [
    // A part of something, in all the ways it is written.
    [new RegExp(`百分之\\s*(\\d+(?:\\.\\d+)?|${RUN})(?:点([〇零一二三四五六七八九]+))?`,'gu'),match=>{const whole=signOf(match[1]!),bare=whole===null?NaN:Number(`${whole}${match[2]?`.${digits(match[2])}`:''}`);return [bare/100,bare];},true],
    [new RegExp(`${start}(\\d+|${RUN})\\s*分之\\s*(\\d+|${RUN})`,'gu'),match=>{const [below,above]=[signOf(match[1]!),signOf(match[2]!)];return [below&&above!==null?above/below:null];},true],
    [new RegExp(`(?:${DECIMAL}|${start}([一二两三四五六七八九]))\\s*成([一二三四五六七八九半])?(?![为為立本员員就果长長熟功分交不品])`,'gu'),match=>{const bare=match[1]?Number(match[1]):DIGITS[match[2]!]!;return [bare/10+(match[3]==='半'?.05:(DIGITS[match[3]??'']??0)/100),bare];},true],
    [new RegExp(`${DECIMAL}[\\s-]*(?:%|pcts?\\b|percent\\b|per cent\\b|个?百分点|percentage[ -]points?\\b)`,'giu'),match=>[Number(match[1])/100,Number(match[1])],true],
    [new RegExp(`${DECIMAL}\\s*(?:个?基点|bps?\\b|basis points?\\b)`,'giu'),match=>[Number(match[1])/1e4,Number(match[1])],true],
    [/(?<![\d./])([1-9])\/([2-9]|10)(?![\d/]|\.\d)/gu,match=>[Number(match[1])<Number(match[2])?Number(match[1])/Number(match[2]):null],true],
    [/\b(one|two|three|four)(?:[- ](thirds?|fifths?)|-(quarters?))\b/giu,match=>[(match[1]!.toLowerCase()==='one'?1:ENGLISH[match[1]!.toLowerCase()]!)/(match[3]?4:/^t/iu.test(match[2]!)?3:5)],true],
    [new RegExp(`\\b(${names})(?:-(${ones}|one))?\\s+(?:percent|per cent|percentage points?)\\b`,'giu'),match=>{const bare=ENGLISH[match[1]!.toLowerCase()]!+(match[2]?ENGLISH[match[2].toLowerCase()]??1:0);return [bare/100,bare];},true],
    [/\b(?:a|one)[ -](third|quarter|fifth|tenth)(?= of\b)/giu,match=>[1/({third:3,quarter:4,fifth:5,tenth:10} as Record<string,number>)[match[1]!.toLowerCase()]!],true],
    // 1.2 亿, 3 千万, $3bn, 5 million, 200k.
    [new RegExp(`${DECIMAL}\\s*(${SIZE})`,'gu'),match=>[Number(match[1])*sizeOf(match[2]!),Number(match[1])]],
    [new RegExp(`${DECIMAL}[\\s-]*(thousand|million|billion|trillion|mn|mln|bn|bln|tn|trn)s?\\b`,'giu'),match=>[Number(match[1])*WORDS[match[2]!.toLowerCase()]!,Number(match[1])]],
    [new RegExp(`${MONEY}(\\d+(?:\\.\\d+)?)\\s?([kmbt])\\b`,'giu'),match=>[Number(match[1])*WORDS[match[2]!.toLowerCase()]!,Number(match[1])]],
    [new RegExp(`${DECIMAL}([kKMBT])\\b`,'gu'),match=>[Number(match[1])*WORDS[match[2]!.toLowerCase()]!,Number(match[1])]],
    // 1.2m users, but 12m wide.
    [new RegExp(`${DECIMAL}m(?=\\s+[A-Za-z]{3})(?!\\s+(?:wide|long|deep|high|tall|thick|away|apart|from|across|above|below|and|diameter|dash|sprint|race)\\b)`,'gu'),match=>[Number(match[1])*1e6,Number(match[1])]],
    [/\d+(?:\.\d+)?/gu,match=>[Number(match[0])]],
    // 三点五亿, then every other numeral that counts something. A lone 一 is mostly no number, and is left to whoever reads.
    [new RegExp(`${start}(${RUN})点([〇零一二三四五六七八九]+)((?:(?!${MEGA})[万萬亿億兆])*)(?!\\s*[钟鐘分])`,'gu'),match=>{const whole=chineseNumber(match[1]!),bare=whole===null?NaN:Number(`${whole}.${digits(match[2]!)}`);return [bare*sizeOf(match[3]!),bare];}],
    [new RegExp(`${start}(?!一(?![${NUMERAL}]))(?:(?!${KILO}|${MEGA})[${NUMERAL}](?=\\s*(?:${UP_TO})?(?:${COUNTED}|大))(?![${NUMERAL}])|(?=[${NUMERAL}]{2})${RUN})`,'gu'),match=>[NOT_COUNTED.test(match.input!.slice(match.index))?null:chineseNumber(match[0])]],
    [/\b(third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/giu,match=>[ORDINALS.indexOf(match[1]!.toLowerCase())+3]],[/\b(?:phase|stage|part|type|tier)\s+(I{2,3}|IV|VI{0,3})\b/giu,match=>[['II','III','IV','V','VI','VII','VIII'].indexOf(match[1]!.toUpperCase())+2]],
    [new RegExp(`\\b(${names})(?:-(${ones}|one))?(?:\\s+(hundred|thousand|million|billion|trillion))?\\b`,'giu'),match=>{const [one,size]=[match[2]?.toLowerCase(),match[3]?.toLowerCase()];
      return [(ENGLISH[match[1]!.toLowerCase()]!+(one?one==='one'?1:ENGLISH[one]!:0))*(size?size==='hundred'?100:WORDS[size]!:1)];}],
  ];
})();
const LENGTHS=['hour','year','day','week','month','quarter'] as const;
const LENGTH=/^[\s-]*[个個]?(?:多|工作|交易|自然)?\s*(?:(小时|小時|钟头|(?:hour|hr)s?\b)|((?:周|财)?年|(?:year|yr)s?\b)|(天|日(?![元圆円本])|days?\b)|(周|週|星期|礼拜|weeks?\b)|(月|months?\b)|(季度?|quarters?\b))/iu;
const THING=new RegExp(`^\\s*(?:(?:${KILO}|${MEGA})?${COUNTED}|大)`,'u'),NAME=/^\s*[号號期届屆代]/u,NAMED=/(?:第\s*|(?<![a-z])[a-z]+-?)$/iu;
/** What a number counts, by what stands around it, and the words before and after it that say so. */
function countedBy(before:string,after:string):{of:Quantity['of'];lead:string;by:string}{
  const [lead='']=NAMED.exec(before)??[],length=LENGTH.exec(after),[thing='']=THING.exec(after)??[];
  if(lead||NAME.test(after))return {of:'name',lead,by:thing};
  return length?{of:LENGTHS[length.slice(1).findIndex(text=>text!==undefined)]!,lead,by:length[0]}:{of:thing?'thing':null,lead,by:/[千兆吉小公美欧歐英港韩韓季平月日天]$/u.test(thing)?'':thing};
}
/** Numbers that only say which one of a list, a page or a day's hours is meant: 3. at the head of a line, [3], 图 3, 15:30. They are there when the very words are, and are no number to anything else. */
const MARKS=new RegExp(['(?<=(?:^|[\\n。;；])\\s{0,4})(?:\\(\\d{1,2}\\)|\\d{1,2}(?:[.、)]))(?!\\s{0,2}\\d)','[\\[【]\\d{1,3}(?:\\s?[-,–]\\s?\\d{1,3}){0,9}[\\]】]',
  `(?:图|(?<![代发外填报列手仪])表|附件|(?<![关投])注)\\s?\\d{1,3}(?:[-.]\\d{1,3})?(?![\\d.]|\\s*(?:%|${COUNTED}|[${NUMERAL}]))`,'\\b(?:fig(?:ure|s)?\\.?|tables?|charts?|exhibits?|notes?|appendix|section|chapter|items?|pages?)\\s?\\d{1,3}(?:[-.]\\d{1,3})?\\b(?!\\s*(?:%|percent|[a-z]+illion))',
  '(?<![\\d:])(?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?(?![\\d:])',`(?:\\d{1,2}|[${NUMERAL}]{1,3})\\s?[点點](?:[钟鐘半]|\\s?(?:\\d{1,2}|[${NUMERAL}]{1,3})\\s?分)`,'\\b\\d{1,2}\\s?[ap]\\.?m\\b','(?<![\\d.])(?:[2-6]G|[23]D)(?![a-z])'].join('|'),'giu');
/** "A 28-point gap" is said of shares, of a game and of an index, but "28 points to lead" and "28-point plans lead" of no gap at all. */
const POINTS=/^[\s-]points?\b/iu,GAP_AFTER=(()=>{const gap='(?:gap|margin|advantage|deficit)\\b',word='(?!(?:to|or|and|but|that|which|who|in|on|at|of|for|from|by|with|as|will|would|can|could|may|it|is|was|are|were|the|an?)\\b)[a-z]+';
  return new RegExp(`^[\\s-](?:point(?:\\s+${word}){0,2}\\s+(?:${gap}|(?<!s\\s+)lead\\b)|points\\s+${gap})`,'iu');})(),GAP_BEFORE=/\b(?:gap|lead|margin|advantage|deficit)\s+of\s+(?:(?:about|around|roughly|nearly|almost|some|just)\s+)?$/iu;
const END='[。！？!?；;\\n]|(?<!\\b[A-Z])\\.\\s+(?=[A-Z"“(])',SENTENCE=new RegExp(END,'u'),SENTENCES=new RegExp(END,'gu'),SENTENCE_WITHIN=400;
/** The signs around a number that are of its own sentence, or as many of them as anybody has to read. */
const sentenceAround=(plain:string,{at,end}:Place):Place=>{const from=Math.max(0,at-SENTENCE_WITHIN),last=[...plain.slice(from,at).matchAll(SENTENCES)].at(-1),after=plain.slice(end,end+SENTENCE_WITHIN).search(SENTENCE);
  return {at:last?from+last.index+last[0].length:from,end:end+(after<0?SENTENCE_WITHIN:after)};};
/** What says roughly how many, or says it in a way that is not read here: 十几, 两三百, 三十多, 两年半, 一半, 伍万, twice. No value is guessed at. Every run has an end, or a source that is one long row of numerals would hold up everything. */
const ROUGH=(()=>{
  const digit='[一二两兩三四五六七八九]',size='[十百千万萬亿億]',many=`(?:\\d{1,12}(?:\\.\\d{1,6})?|[${NUMERAL}]{1,9})`,formal='壹贰貳叁叄肆伍陆陸柒捌玖';
  return new RegExp([`(?<![${NUMERAL}])(?!一一)${digit}{2}(?:${size}{1,4}|(?![${NUMERAL}]))`,`[${NUMERAL}]{0,9}[几幾]${size}{1,4}|[${NUMERAL}]{0,9}十[几幾]${size}{0,4}|数${size}{1,4}`,`(?:\\d{1,12}(?:\\.\\d{1,6})?\\s*${size}{0,4}|[${NUMERAL}]{2,9}|${size})\\s*[多余餘]`,
    `${many}\\s*(?:[个個]?月|年|天|周|倍|小时|小時|[个個])半(?![导導])`,`半\\s*(?:[个個]?(?:月|小时|小時|钟头)|年|天)`,'一半|[过過大]半|翻了?一?[番倍]|一倍',`(?<![他她它咱你我])[俩仨]|[廿卅][${NUMERAL}]{0,9}`,`[${formal}][${formal}零拾佰仟万萬亿億]{1,20}`,'[Ⅰ-ⅿ①-⓿]',
    '\\b(?:half|halved|twice|doubled?|tripled?|quadrupled?|[a-z]{1,12}fold|dozens|hundreds|thousands|millions|billions)\\b'].join('|'),'giu');
})();
const TO=/^\s*(?:到|至|[-–—~～]|to)\s*(?:[$€£¥])?$/iu;
type Found=Quantity&Place;
type Rough=Place&{said:string;mark:boolean};
/** `perTokens`: for how many tokens a price is said, and `inThem` the numbers read there: the 百万 of 每百万 token says how much the price is, and is no number of its own.
 * `gaps`: numbers that may be so many percentage points as well as what they are among `numbers`, because two shares in the same sentence are just that far apart. */
function scan(plain:string,{free,take}=pages(plain.length)):{numbers:Found[];rough:Rough[];perTokens:ReturnType<typeof forTokens>;inThem:Found[];gaps:Found[]}{
  const found:(Found&{lead:string;tail:string;size:number;over:number})[]=[],rough:Rough[]=[];
  for(const way of [MARKS,ROUGH])for(const {index:at,0:said} of plain.matchAll(way))if(free(at,at+said.length)){take(at,at+said.length);rough.push({said,at,end:at+said.length,mark:way===MARKS});}
  for(const [as,read,part] of WAYS)for(const match of plain.matchAll(as)){
    const at=match.index,end=at+match[0].length;if(!free(at,end))continue;
    const [value,bare=value]=read(match);if(value===null||bare===null||!Number.isFinite(value))continue;
    // 3 亿度 is said of electricity, 30 度 of many things.
    const before=plain.slice(Math.max(0,at-24),at),next=plain.slice(end,end+24),after=/[万亿]$/u.test(match[0])?next.replace(/^(\s*度)(?!电)/u,'$1电'):next;
    const measured=part?{unit:PART,lead:'',by:'',per:''}:unitAround(before,after),counts=part?{of:null,lead:'',by:''}:countedBy(measured.lead?'':before,after),by=measured.by||counts.by;
    const way=wayOf(before.slice(0,before.length-measured.lead.length),after.slice(measured.by.length));
    // 五百台: what makes the five larger makes the three of 三至五百台 larger too.
    const grown=/^\D([百千万萬亿億]+)$/u.exec(match[0])?.[1]??'';
    // One sign alone, 两, would be no number to whoever is asked for it.
    take(at,end);found.push({over:end+by.length,said:`${way===-2?'-':''}${measured.lead||counts.lead}${match[0]}${by}${measured.per}`.trim(),lead:measured.lead,size:near([...grown].reduce((size,sign)=>size*(TENS[sign]??SIZES[sign]!),value/bare)),tail:`${/^\d/.test(match[0])?match[0].replace(/^[\d.]+/u,''):grown}${by}`,value:near(value),bare:near(bare),of:counts.of,unit:measured.unit,way,at,end});}
  found.sort((a,b)=>a.at-b.at);
  // Of 3 至 5 亿元 and 10-15% the first number is as large, and of the same thing, as the last one.
  for(let index=found.length-2;index>=0;index--){const [first,last]=[found[index]!,found[index+1]!];
    if(TO.test(plain.slice(first.over,last.at)))[first.unit,last.unit]=[inMoneyOf(first.unit,last.unit),inMoneyOf(last.unit,first.unit)];
    if(!TO.test(plain.slice(first.end,last.at)))continue;
    if(last.way===0)last.way=first.way;
    if(first.lead&&!last.unit&&!last.of)Object.assign(last,{unit:first.unit,said:`${first.lead}${last.said}`});
    if(first.unit&&!(first.lead&&last.unit)||first.of||first.value!==first.bare||last.of==='name')continue;
    Object.assign(first,{value:near(first.value*last.size),unit:last.unit,of:last.of,said:`${first.said}${last.tail}`.trim(),tail:last.tail});}
  const perTokens=forTokens(plain),numbers:Found[]=[],inThem:Found[]=[];
  for(const {lead:_lead,tail:_tail,size:_size,over:_over,...number} of found)(perTokens.some(({at,end})=>number.at>=at&&number.end<=end)?inThem:numbers).push(number);
  const shares=numbers.filter(({unit,said})=>unit===PART&&!/[点點]|point|bp/iu.test(said)),gaps:Found[]=[];let first=0;
  for(const number of numbers){
    const {unit,value,at,end}=number;if(unit||value<=0||!POINTS.test(plain.slice(end,end+8))||!GAP_AFTER.test(plain.slice(end,end+60))&&!GAP_BEFORE.test(plain.slice(Math.max(0,at-40),at)))continue;
    const around=sentenceAround(plain,number),apart=new Set<number>();while(first<shares.length&&shares[first]!.at<around.at)first++;
    for(let index=first;index<shares.length&&shares[index]!.end<=around.end;index++)apart.add(near(shares[index]!.value*(shares[index]!.way<0?-100:100)));
    if([...apart].some(share=>apart.has(near(share+value))))gaps.push({...number,value:near(value/100),unit:PART,of:null});}
  return {numbers,rough,perTokens,inThem,gaps};
}
/** Everything a text says in numbers, in the order it stands there, those of its days as well. */
export const numbersIn=(text:string):Quantity[]=>scan(legible(text)).numbers.map(({at:_at,end:_end,...number})=>number);

// ---------------------------------------------------------------- days

const UNITS=['year','half','quarter','first','month','day'] as const;
/** What a text says of a day, or of the block of days that it names. A cell is null where it does not say. The quarter of a month goes without saying.
 * `first`: that many months from January on, 前三季度 or 1 至 9 月, where no half, quarter or year is the same. */
export interface Day extends Record<typeof UNITS[number],number|null> {said:string;unit:typeof UNITS[number];
  /** It says which year, but by words that lead somewhere else: 次年, last March. */
  elsewhere:boolean;
  /** A year of somebody's books, which begins and ends when they like. FY2026 is not 2026. */
  fiscal:boolean;
  /** 5 日 may be five days, and 2019 a number like any other. */
  count:number|null}
type Read=Partial<Record<typeof UNITS[number],number>>&{elsewhere?:boolean;fiscal?:boolean;count?:number;
  /** 1 至 9 月 names January and September as well. */
  ends?:boolean;
  /** So many months ended on that day. */
  months?:number;
  /** 03/12 is the 12th of March or the 3rd of December. */
  turned?:boolean};
const YEAR='(?<!\\d)(?:1[89]|20|21)\\d\\d(?!\\d)',MONTH='(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b\\.?';
const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'],ORDER=['first','second','third','fourth'];
const YEARS_AWAY:Readonly<Record<string,number>>={今年:0,本年:0,去年:-1,上年:-1,前年:-2,明年:1,后年:2,'this year':0,'last year':-1,'next year':1};
const NOW='(?:this|last|next)\\s+year',FISCAL='(?:FY|fiscal(?:[\\s-]+year)?)',MARK=`[${NUMERAL}]`;
/** From one day to the other in English, and the end of such a span, which says the year for both. */
const NTH='(?:st|nd|rd|th)?',TO_THE='\\s{1,3}(?:to|through|thru|until|till)\\s{1,3}',UNTIL=`(?:${TO_THE}|\\s?[-–]\\s?|—)`,LAST=`(?:\\d{1,2}${NTH}\\s+(?:of\\s+)?)?${MONTH}(?:\\s+\\d{1,2}${NTH})?,?\\s+(?:of\\s+)?${YEAR}`;
const small=(sign:string|undefined)=>sign===undefined?undefined:sign==='元'?1:/^\d/.test(sign)?Number(sign):chineseNumber(sign)??NaN;
/** How days are written, the longest way first. `published` is the year of the source, for those that count from there. */
const DAY_WAYS:readonly [RegExp,(match:RegExpMatchArray,published:number|null)=>Read][]=(()=>{
  const numeral='[一二三四五六七八九十]',away=(word:string|undefined,published:number|null):Read=>{const by=word===undefined?undefined:YEARS_AWAY[word.toLowerCase().replace(/\s+/gu,' ')];return word===undefined?{}:by===undefined||published===null?{elsewhere:true}:{year:published+by};};
  const head=`(?:(${YEAR}|(?<![${NUMERAL}])[〇零一二三四五六七八九]{4}|(?<!\\d)\\d\\d(?=\\s*年\\s*\\d{1,2}\\s*月))\\s*(?:年度?|(?=[上下]半年|第?[一二三四1-4]\\s*季))|((?<![年以日说證证声])(?:今年|本年|去年|上年|前年|明年|后年|同年|当年|次年|翌年)))`;
  const tail=`(?:(?<![\\d${NUMERAL}前头頭])(\\d{1,2}|${numeral}{1,2}|元)\\s*月份?(?:\\s*(\\d{1,2}|${numeral}{1,3})\\s*[日号])?|(?<![前头])(?:第\\s*([1-4一二三四])\\s*季度?|(?<!\\d)([1-4一二三四])\\s*季度)|([上下])半年)`;
  const yearOf=(sign:string|undefined)=>sign===undefined?undefined:/^\d\d$/.test(sign)?2000+Number(sign):/^\d/.test(sign)?Number(sign):chineseNumber(sign)??NaN;
  const within=([month,day,third,quarter,half]:(string|undefined)[]):Read=>({month:small(month),day:small(day),quarter:small(third??quarter),half:half&&half==='上'?1:half?2:undefined});
  const english=(month:string|undefined)=>month===undefined?undefined:MONTHS.indexOf(month.slice(0,3).toLowerCase())+1,number=(text:string|undefined)=>text===undefined?undefined:Number(text);
  const yearIn=(sign:string|undefined)=>sign===undefined?undefined:Number(sign.length===2?`20${sign}`:sign),block=(quarter:string|undefined,half:string|undefined):Read=>({quarter:quarter?Number(quarter):undefined,half:half?Number(half):undefined}),within2=(name:string|undefined,sort:string|undefined):Read=>name===undefined?{}:/^h/iu.test(sort!)?{half:ORDER.indexOf(name.toLowerCase())+1}:{quarter:ORDER.indexOf(name.toLowerCase())+1};
  const said=(year:string|undefined,word:string|undefined,published:number|null):Read=>year?{year:Number(year)}:away(word,published),months=(sign:string)=>ENGLISH[sign.toLowerCase()]??small(sign)??NaN;
  return [
    [new RegExp(`\\bfirst\\s+(two|three|four|five|six|seven|eight|nine|ten|eleven|\\d{1,2})\\s+(months|quarters)(?:\\s+of\\s+(?:(${YEAR})|(${NOW})|${FISCAL}\\s*(${YEAR}|\\d\\d)))?\\b`,'giu'),(match,published)=>({...said(match[3],match[4],published),...match[5]?{year:yearIn(match[5]),fiscal:true}:{},first:months(match[1]!)*(/^q/iu.test(match[2]!)?3:1)})],
    // Of somebody's books, before any of it is taken for a year of the calendar.
    [new RegExp(`(?:\\b(?:(first|second|third|fourth)[ -](?:fiscal[ -])?(quarter|half)|(?:Q([1-4])|([1-4])Q|H([12])|([12])H))\\s?(?:of\\s+)?(?:the\\s+)?|\\b)(?:FY\\s?['’]?(${YEAR}|\\d\\d)|fiscal(?:[\\s-]+year)?\\s+(${YEAR}))(?!\\d)(?:\\s?(?:Q([1-4])|H([12])|([1-4])Q|([12])H))?`,'giu'),
      match=>({year:yearIn(match[7]??match[8]),...block(match[3]??match[4]??match[9]??match[11],match[5]??match[6]??match[10]??match[12]),...within2(match[1],match[2]),fiscal:true})],
    [new RegExp(`(?<!\\d)(${YEAR}|\\d\\d)\\s*(?:财年|财政年度|会计年度|fiscal year)(?:\\s*的?\\s*(?:前\\s*([二两三23])\\s*个?\\s*财?季度?|前\\s*(\\d{1,2}|${numeral}{1,2})\\s*个月|第?\\s*([1-4一二三四])\\s*财?季度?|([上下])半(?:财?年)?|Q([1-4])))?`,'giu'),
      match=>({year:yearIn(match[1]),...within([undefined,undefined,match[4],match[6],match[5]]),...match[2]?{first:small(match[2])!*3}:match[3]?{first:small(match[3])}:{},fiscal:true})],
    [/\bfiscal[\s-]+(first|second|third|fourth)[ -](quarter|half)\b/giu,match=>({...within2(match[1],match[2]),fiscal:true})],
    // From January on.
    [new RegExp(`(?:${head}\\s*)?前\\s*([二两三23])\\s*(?:个\\s*)?季度?`,'gu'),(match,published)=>({year:yearOf(match[1]),...away(match[2],published),first:small(match[3])!*3})],
    [new RegExp(`${head}\\s*的?\\s*前\\s*(\\d{1,2}|${numeral}{1,2})\\s*个月`,'gu'),(match,published)=>({year:yearOf(match[1]),...away(match[2],published),first:small(match[3])})],
    [new RegExp(`(?:${head}\\s*)?(?<![\\d.]|${MARK})[1一]\\s*(?:月份?\\s*)?(?:至|到|[-–—~～])\\s*(\\d{1,2}|${numeral}{1,2})\\s*月份?(?!\\s*(?:\\d{1,2}|${numeral}{1,3})\\s*[日号])`,'gu'),(match,published)=>({year:yearOf(match[1]),...away(match[2],published),first:small(match[3]),ends:true})],
    [new RegExp(`\\b(three|six|nine|twelve|3|6|9|12)\\s+months\\s+end(?:ed|ing)\\s+${MONTH}\\s+(\\d{1,2})(?:,?\\s+(${YEAR}))?`,'giu'),match=>({year:number(match[4]),month:english(match[2]),day:Number(match[3]),months:months(match[1]!)})],
    [new RegExp(`(${YEAR})\\s*年\\s*(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*日\\s*止\\s*的?\\s*([三六九]|十二|3|6|9|12)\\s*个月`,'gu'),match=>({year:Number(match[1]),month:Number(match[2]),day:Number(match[3]),months:small(match[4])})],
    // A year of twelve months that ended on that day: one of the calendar only if that was the last of December.
    [new RegExp(`(${YEAR}|(?<![${NUMERAL}])[〇零一二三四五六七八九]{4})\\s*年\\s*(\\d{1,2}|${numeral}{1,2})\\s*月(?:\\s*(\\d{1,2}|${numeral}{1,3})\\s*日|\\s*底)?(?=\\s*(?:止\\s*的?|(?<=截[至止][^。；\\n]{0,24})的)\\s*(?:财政|会计|財政|會計)?(?:年度|财年))`,'gu'),match=>({year:yearOf(match[1]),month:small(match[2]),day:small(match[3]),months:12})],
    [new RegExp(`(?<=\\byears?\\s{1,3}end(?:ed|ing)\\s{1,3}(?:on\\s{1,3})?)(?:${MONTH}(?:\\s+(\\d{1,2})(?!\\d))?|(\\d{1,2})\\s+${MONTH})(?:,?\\s+(${YEAR}))?`,'giu'),match=>({year:number(match[5]),month:english(match[1]??match[4]),day:number(match[2]??match[3]),months:12})],
    // 1Q26, 26Q1, 1H25, Q1'26.
    [new RegExp(`(?<![\\w.])(?:([1-4])Q|([12])H)\\s?['’]?(${YEAR}|\\d\\d)(?!\\d)`,'giu'),match=>({year:yearIn(match[3]),...block(match[1],match[2])})],
    [new RegExp(`(?<![\\w.])(?:(${YEAR})\\s*|(\\d\\d))(?:Q([1-4])|H([12]))(?!\\d)`,'giu'),match=>({year:yearIn(match[1]??match[2]),...block(match[3],match[4])})],
    [/\b(?:Q([1-4])|H([12]))\s?['’](\d\d)(?!\d)/giu,match=>({year:yearIn(match[3]),...block(match[1],match[2])})],
    [/(?<!\d)(20\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/gu,match=>({year:Number(match[1]),month:Number(match[2]),day:Number(match[3]),count:Number(match[0])})],
    [new RegExp(`(?<![\\d/.])(\\d{1,2})([/.])(\\d{1,2})\\2(${YEAR})`,'gu'),match=>{const [one,two]=[Number(match[1]),Number(match[3])],dayFirst=two<=12&&(one>12||match[2]==='.');return {year:Number(match[4]),month:dayFirst?two:one,day:dayFirst?one:two,turned:one<=12&&two<=12};}],
    [new RegExp(`(${YEAR})([-/.])(\\d{1,2})\\2(\\d{1,2})(?!\\d)`,'gu'),match=>({year:Number(match[1]),month:Number(match[3]),day:Number(match[4])})],
    [new RegExp(`(${YEAR})[-/](\\d{1,2})(?![\\d/-])`,'gu'),match=>({year:Number(match[1]),month:Number(match[2])})],
    [new RegExp(`${head}\\s*${tail}?`,'gu'),(match,published)=>({year:yearOf(match[1]),...away(match[2],published),...within(match.slice(3))})],
    [new RegExp(tail,'gu'),match=>within(match.slice(1))],
    [new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+(${YEAR}))?`,'gu'),match=>({year:number(match[3]),month:english(match[1]),day:Number(match[2])})],
    [new RegExp(`(?<![\\d.])(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(${YEAR}))?`,'gu'),match=>({year:number(match[3]),month:english(match[2]),day:Number(match[1])})],
    // Of a span each end may say only what the other one does not: March 5 to 8, 2025, January to August 2025. Of 5 to 8 March 2025 the 5 may be a number: cranes rose from 5 to 8.
    [new RegExp(`(?<=\\b${MONTH}\\s{1,3}(\\d{1,2})${NTH}${UNTIL})(\\d{1,2})${NTH},\\s*(${YEAR})`,'gu'),match=>({year:Number(match[2])<Number(match[3])?Number(match[4]):NaN,month:english(match[1]),day:Number(match[3])})],
    [new RegExp(`(?<!\\d${NTH}\\s{1,3}(?:of\\s{1,3})?|\\b(?:last|next)[\\s-]{1,3})\\b${MONTH}(?=${UNTIL}${LAST})|(?<=\\b[Bb]etween\\s{1,3})${MONTH}(?=\\s+and\\s+${LAST})`,'gu'),match=>({month:english(match[1]??match[3])})],
    [new RegExp(`\\b${MONTH},?\\s+(?:of\\s+)?(${YEAR})`,'gu'),match=>({year:Number(match[2]),month:english(match[1])})],
    [new RegExp(`\\b(in|of|since|by|until|from|to|through|during|early|late|mid|last|next|this)[\\s-]+${MONTH}`,'gu'),match=>({month:english(match[2]),elsewhere:/last|next/.test(match[1]!)})],
    [new RegExp(`\\b(?:Q([1-4])|(first|second|third|fourth)[ -]quarter)(?:\\s+(?:of\\s+)?(?:(${YEAR})|(${NOW})))?`,'giu'),(match,published)=>({quarter:match[1]?Number(match[1]):ORDER.indexOf(match[2]!.toLowerCase())+1,...said(match[3],match[4],published)})],
    [new RegExp(`\\b(?:H([12])|(first|second)[ -]half)\\s+(?:of\\s+)?(?:(${YEAR})|(${NOW}))`,'giu'),(match,published)=>({half:match[1]?Number(match[1]):ORDER.indexOf(match[2]!.toLowerCase())+1,...said(match[3],match[4],published)})],
    [new RegExp(`\\b${NOW}\\b`,'giu'),(match,published)=>away(match[0],published)],
    [new RegExp(`(?<![\\d.月${NUMERAL}])(\\d{1,2}|${numeral}{1,3})\\s*日(?![本元报均])`,'gu'),match=>({day:match[1]==='一'?NaN:small(match[1]),count:small(match[1])})],
    // Of 2026 项目 the 项 counts nothing: they are the projects of that year. But 共有 2026 项目 is how many there are.
    [new RegExp(`(?<![\\d.$€£¥])${YEAR}(?!\\.\\d|\\s*(?:%|[${NUMERAL}]|(?!(?<![共约約超過过近达達了满滿]有?\\s*${YEAR}\\s*)项目(?!标))${COUNTED}))`,'gu'),match=>({year:Number(match[0]),count:Number(match[0])})],
  ];
})();
/** From one to the other: whatever the second leaves out is what the first one said. */
const JOINED=/^\s*(?:到|至|[-–—~～、,，和与及]|to|and|through|until)\s*$/iu,DAY_MS=86_400_000,SURE_WITHIN=150;
/** From the one to the other, and no list of days. An em dash with spaces around it begins another clause. */
const RUNS=/^(?:\s*(?:到|至|[-–~～])\s*|——?|\s+(?:to|through|thru|until|till)(?:\s+the)?\s+)$/iu;
const runsTo=(plain:string,one:Day&Place,next:Day&Place)=>{const words=plain.slice(one.end,next.at);
  return RUNS.test(words)&&(one.unit===next.unit||/\p{L}/u.test(words))||/^\s+and(?:\s+the)?\s+$/iu.test(words)&&/\bbetween(?:\s+the)?\s+$/iu.test(plain.slice(Math.max(0,one.at-20),one.at));};
/**
 * The year of the first day of a span that says it only once, at its end. Null where it could be either of two, and then somebody has to look.
 * English says it there for both, March 1 to October 31, 2025, unless the day is just as plain without it because the source came out near to it. Chinese does not, 5 月至 2025 年 9 月.
 * In neither does a span run backwards: 11 月至 2026 年 1 月 began in the year before or, where that was still far off when the source came out, in one before that. A start that lies in the last block,
 * 7 月到 2026 年底, says nothing of its year. `spoken`: the last day before it that says its year.
 */
function yearBehind(plain:string,one:Day&Place,next:Day&Place,publishedAt:string|null,spoken:Day&Place|undefined):number|null{
  if(next.year===null||one.fiscal||next.fiscal||!runsTo(plain,one,next))return null;
  const {year}=next,begins=(year:number)=>spanOf({...one,year})![0],[from,to]=spanOf(next)!;
  if(begins(year)>to)return publishedAt===null||begins(year-1)-Date.parse(publishedAt)>SURE_WITHIN*DAY_MS||spoken&&spoken.year!<year-1&&!SENTENCE.test(plain.slice(spoken.end,one.at))?null:year-1;
  const atTheEnd=/[a-z].*(?:\d\d|\byear)$/iu.test(plain.slice(one.at,next.end))&&!/^\d{4}/u.test(next.said),near=publishedAt===null?null:nearestYear(one,publishedAt);
  return begins(year)<from&&atTheEnd&&(near===null||near>=year)?year:null;
}
/** A month without a year is that of the year nearest to the day the source came out, unless the passage speaks of another year or it could as well be the next one. */
function nearestYear({month,quarter,half,first:months,day}:Day,published:string):number|null{
  const out=Date.parse(published),year=Number(published.slice(0,4)),middle=month?month-1:quarter?quarter*3-2:months?months-1:half===1?3:9;
  const [first]=[year-1,year,year+1].map(year=>({year,away:Math.abs(Date.UTC(year,middle,day??(half&&!quarter?1:15))-out)/DAY_MS})).sort((a,b)=>a.away-b.away);
  return first!.away<=SURE_WITHIN?first!.year:null;
}
/** What a text says in days, and in numbers that are no part of a day. `publishedAt` is the day it came out: this year is that year, and with `guess` a month without a year is the nearest one. `also`: what else its days may be called. */
function readAll(text:string,publishedAt:string|null,guess:boolean){
  const plain=legible(text),taken=pages(plain.length),found:(Day&Place&{ends:boolean;turned:boolean;months:number|null})[]=[],published=publishedAt===null?null:Number(publishedAt.slice(0,4));
  for(const [way,read] of DAY_WAYS)for(const match of plain.matchAll(way)){
    const at=match.index,end=at+match[0].length;if(!match[0].trim()||!taken.free(at,end))continue;
    const {year=null,month=null,day=null,elsewhere=false,fiscal=false,count=null,ends=false,turned=false,months=null,...said}=read(match,published),run=said.first??null,quarter=month?Math.ceil(month/3):run===3?1:said.quarter??null,half=quarter?quarter>2?2:1:run===6?1:said.half??null;
    if(month!==null&&!(month>=1&&month<=12)||day!==null&&!(day>=1&&day<=31)||Number.isNaN(year)||run!==null&&!(run>1&&run<12))continue;
    // 2,000 GB is no year.
    if(count!==null&&day===null&&unitAround(plain.slice(Math.max(0,at-24),at),plain.slice(end,end+24)).unit)continue;
    const first=run===3||run===6?null:run,cells={year,half,quarter,first,month,day};
    taken.take(at,end);found.push({...cells,said:match[0].trim(),unit:day!==null?'day':month!==null?'month':quarter!==null?'quarter':half!==null?'half':first!==null?'first':'year',elsewhere,fiscal,count,ends,turned,months,at,end});}
  found.sort((a,b)=>a.at-b.at);
  const years=new Set(found.flatMap(({year,fiscal})=>fiscal?[]:year??[])),doubtful=found.some(item=>item.elsewhere),books=/财年|财季|(?:财政|会计|財政|會計)年度|fiscal|\bFY/iu.test(plain)||found.some(({months,month})=>months===12&&month!==12);
  let spoken:typeof found[number]|undefined;
  for(const [index,item] of found.entries()){
    const before=found[index-1],joined=before!==undefined&&JOINED.test(plain.slice(before.end,item.at));
    if(joined&&item.unit==='day'&&item.month===null&&before.day!==null&&before.day<item.day!)Object.assign(item,{month:before.month,quarter:before.quarter,half:before.half});
    if(item.year!==null&&!item.fiscal)spoken=item;
    if(item.year!==null||item.elsewhere||item.half===null&&item.first===null)continue;
    const next=found[index+1],behind=next&&(item.month!==null||!books)?yearBehind(plain,item,next,publishedAt,spoken):null;
    if(behind!==null)item.year=behind;
    else if(joined&&before.year!==null&&before.unit===item.unit&&item.first===null&&(before.half!<item.half!||before.half===item.half&&(before.quarter??0)<=(item.quarter??0)&&(before.month??0)<=(item.month??0)))item.year=before.year;
    // Whose third quarter that is, nobody can tell where years of somebody's books are spoken of.
    else if(guess&&publishedAt!==null&&!doubtful&&(item.month!==null||!books)){const year=nearestYear(item,publishedAt);if([...years].every(other=>other===year))item.year=year;}
  }
  const monthsOf=(item:typeof found[number],...names:number[])=>names.map(month=>({...item,first:null,unit:item.day===null?'month' as const:'day' as const,month,quarter:Math.ceil(month/3),half:month>6?2:1}));
  const also=found.flatMap(item=>item.ends?monthsOf(item,1,item.first??(item.quarter?3:6)):item.turned?monthsOf({...item,day:item.month},item.day!):item.months?blocksEnding(item,item.months):[]);
  // From the first of January to the 31st of August is 1 至 8 月.
  for(const [index,item] of found.entries()){const next=found[index+1];if(!next||item.fiscal||next.fiscal||!runsTo(plain,item,next))continue;
    const [from]=spanOf(item)??[],[,to]=spanOf(next)??[],block=from!==undefined&&to!==undefined&&from<to?blockOf({from:isoOf(from),to:isoOf(to)}):undefined;if(block)also.push({...item,...block,ends:false,turned:false,months:null,end:next.end});}
  return {plain,...scan(plain,taken),days:found,also,books};
}
/** The nine months to the 30th of September are the first three quarters, and the twelve to the last day of a year that year. */
const blocksEnding=<T extends Day>(item:T,months:number):T[]=>{
  const {month}=item,block={...item,day:null,month:null};
  return months===9&&month===9?[{...block,unit:'first',first:9,half:null,quarter:null}]:months===6&&(month===6||month===12)?[{...block,unit:'half',quarter:null}]:months===12&&month===12?[{...block,unit:'year',half:null,quarter:null}]:months===3&&month!%3===0?[{...block,unit:'quarter'}]:[];
};
const withoutPlace=<T extends Place>({at:_at,end:_end,...rest}:T)=>rest;
export function readText(text:string,publishedAt:string|null=null,guess=true):{numbers:Quantity[];rough:string[];days:Day[]}{
  const {numbers,rough,days}=readAll(text,publishedAt,guess);
  return {numbers:numbers.map(withoutPlace),rough:rough.map(({said})=>said),days:days.map(({ends:_ends,turned:_turned,months:_months,...day})=>withoutPlace(day))};
}
// 年初步 and the 年中期 of 中期业绩 are half of another word, and 年中美 is two countries where no 国 follows. Things fall far more often than it is fall, so that is a season only right before its year, or as the fall of it.
const PART_AFTER=/^份?的?\s*(?:(下旬|下半月|[底末])|[上中]旬|上半月|初(?![步次级始])|中(?!国|[美英德法韩](?![国院])|日(?!本)|俄(?!罗)|欧(?![洲盟元])|[东央小型标止断]|期(?!起|前(?![景瞻途])|后|以[前后来]|之[前后]|左右|至|到(?!期)|开[始工]|完[工成]|投产|才|就(?!业)|已|将|\P{L}|$))|[春夏秋冬]|第.{1,2}周)/u,
  PART_BEFORE=/\b(?:(late|end)|early|mid|middle|spring|summer|autumn|winter)(?:\s+(?:in|of))?[\s-]+(?:[a-z]+\.?,?\s*(?:of\s+)?)?(?:\d{4})?$|\b(?:the\s+fall\s+of|(?<!\b(?:will|to|not|do|does|did|may|might|can|could|would|should|must)\s+)fall)\s+\d{4}$/iu;
/** The months and years of which a text speaks only in part: mid-April, 4 月中旬, 2025 年底. `late`: it may be the last day. */
export function partsIn(text:string):{year:number|null;month:number|null;late:boolean}[]{
  const {plain,days}=readAll(text,null,false);
  return days.flatMap(({year,month,unit,at,end})=>{const part=unit==='month'||unit==='year'?PART_AFTER.exec(plain.slice(end,end+8))??PART_BEFORE.exec(plain.slice(Math.max(0,at-16),end)):null;return part?[{year,month,late:part[1]!==undefined}]:[];});
}
/** Whatever the first one says of its day, the other one says as well. */
const holds=(day:Day,there:Day)=>day.fiscal===there.fiscal&&UNITS.every(cell=>day[cell]===null||day[cell]===there[cell]);

/** The blocks of the calendar that a day lies in, with their first and last day. */
function blocksOf(iso:string):{day:Day;from:string;to:string}[]{
  const [year,month,day]=iso.split('-').map(Number) as [number,number,number],quarter=Math.ceil(month/3),half=quarter>2?2:1,two=(value:number)=>String(value).padStart(2,'0');
  const of=(first:number,last:number)=>({from:`${iso.slice(0,4)}-${two(first)}-01`,to:`${iso.slice(0,4)}-${two(last)}-${two(new Date(Date.UTC(year,last,0)).getUTCDate())}`});
  const none={year,half:null,quarter:null,first:null,month:null,day:null,elsewhere:false,fiscal:false,count:null};
  return [{day:{...none,said:`${year} 年`,unit:'year'},...of(1,12)},{day:{...none,half,said:`${year} 年${half===1?'上':'下'}半年`,unit:'half'},...of(half*6-5,half*6)},
    {day:{...none,half,quarter,said:`${year} 年第${'一二三四'[quarter-1]}季度`,unit:'quarter'},...of(quarter*3-2,quarter*3)},{day:{...none,half,quarter,month,said:`${year} 年 ${month} 月`,unit:'month'},...of(month,month)},
    {day:{...none,half,quarter,month,day,said:iso,unit:'day'},from:iso,to:iso}];
}
/** Its first and its last day, where it says which year. */
const spanOf=({year,half,quarter,first,month,day}:Day):[number,number]|null=>{
  if(year===null)return null;
  const from=month?month-1:quarter?quarter*3-3:half?half*6-6:0,to=month??(quarter?quarter*3:half?half*6:first??12);
  return day===null?[Date.UTC(year,from,1),Date.UTC(year,to,0)]:[Date.UTC(year,from,day),Date.UTC(year,from,day)];
};
const isoOf=(day:number)=>new Date(day).toISOString().slice(0,10);
/** What a claim says in numbers and days: in its words, and in its cells. `words`: one cell each. `amounts`: a number with its unit. */
export interface Named {words:readonly string[];amounts:readonly string[];spans:readonly {from:string|null;to:string|null}[];due:string|null}
export interface Ground {text:string;publishedAt:string|null}
const blockOf=({from,to}:{from:string|null;to:string|null}):Day|undefined=>{
  if(from===null||to===null)return undefined;
  const blocks=blocksOf(from),last=blocksOf(to).find(({day})=>day.unit==='month')!,first=Number(to.slice(5,7));
  // 1 至 9 月 begins with the year and ends with a month.
  return blocks.find(block=>block.from===from&&block.to===to)?.day??(blocks[0]!.from===from&&last.to===to&&from.slice(0,4)===to.slice(0,4)?{...blocks[0]!.day,first,unit:'first',said:`${from.slice(0,4)} 年 1 至 ${first} 月`}:undefined);
};
type Counted=Pick<Quantity,'value'|'of'|'unit'|'way'>;
const inDay=({count,unit}:Day):Counted[]=>count===null?[]:[{value:count,of:unit==='day'?unit:null,unit:null,way:0}];
/** Whether two numbers can be of one thing at all: by what they are measured in, by what they count, and by whether it went up or down. What one of them does not say speaks against nothing. */
const comparable=(a:Counted,b:Counted)=>!(a.way>0&&b.way<0||a.way<0&&b.way>0)&&(a.unit&&b.unit?sameKind(a.unit,b.unit):a.unit?b.of===null:b.unit?a.of===null:a.of===null||b.of===null||a.of===b.of);
/** In the plain unit where both have one, and else as they are written. */
const inFull=(a:Counted,b:Counted):[number,number]=>{if(!a.unit||!b.unit)return [a.value,b.value];const [one,other]=sizesOf(a.unit,b.unit);return [near(a.value*one),near(b.value*other)];};
const same=(a:Counted,b:Counted)=>{const [one,other]=inFull(a,b);return one===other&&comparable(a,b)&&!(a.way===-2&&b.way===0||b.way===-2&&a.way===0);};
/** 28 个百分点, and not 28%: only this may be a gap of 28 points. */
const inPoints=({said}:Pick<Quantity,'said'>)=>/百分点|percentage[ -]points?/iu.test(said);
/** Those that none of these passages has, each once, by the words in which somebody will be asked for them. */
export function notFound({words,amounts,spans,due}:Named,grounds:readonly Ground[]):string[]{
  const read=grounds.map(({text,publishedAt})=>readAll(text,publishedAt,true)),there:Day[]=read.flatMap(({days,also})=>[...days,...also]),books=read.some(item=>item.books);
  const numbers=[...read.flatMap(item=>[...item.numbers,...item.inThem] as Counted[]),...there.flatMap(inDay)],among=(all:readonly Counted[],number:Counted)=>all.some(other=>same(number,other));
  // Where a passage speaks of somebody's books, a single day of 2026 does not say that anything is told of 2026: 2026 财年 may have ended on it in January.
  const saysBlock=(unit:Day['unit'],other:Day)=>!books||unit==='day'||unit==='month'||(unit==='year'?other.unit==='year':other.unit!=='day');
  const inYears=(text:string,value:number)=>/^\d{4}\s*年/u.test(text)&&there.some(day=>!day.fiscal&&day.year===value&&saysBlock('year',day));
  const counted=amounts.map(text=>{const plain=legible(text),[first]=scan(plain).numbers;return {number:first&&!inYears(plain,first.value)?[first]:[],rest:first?plain.slice(first.end):plain};});
  // This year is the year in which its passages came out, if that is one year.
  const [out,...others]=new Set(grounds.map(({publishedAt})=>publishedAt?.slice(0,4)??null)),cells=[...words,...counted.map(({rest})=>rest)],said=cells.map(text=>readAll(text,out&&!others.length?grounds[0]!.publishedAt:null,false)),missing:Quantity[]=[];
  const gaps=read.flatMap(item=>item.gaps);
  for(const number of [...said.flatMap(item=>item.numbers),...counted.flatMap(({number})=>number)])if(!among(numbers,number)&&!(inPoints(number)&&among(gaps,number))&&!among(missing,number))missing.push(number);
  // 每千 token 3 美元 is a thousand times 每百万 token 3 美元. Where the price itself was held against one for so many tokens, that has been seen to.
  const all=[...said.flatMap(item=>item.numbers),...counted.flatMap(({number})=>number)],forMany=said.flatMap(item=>item.perTokens).filter(({value})=>{
    const priced=all.filter(({unit})=>unit?.per?.kind==='token'&&unit.per.size===value),bare={value,of:null,unit:null,way:0} as const;
    return !(priced.length?priced.every(number=>among(missing,number))||priced.some(number=>among(numbers.filter(({unit})=>unit?.per),number)):false)&&!read.some(item=>item.perTokens.some(other=>other.value===value))&&!among(numbers,bare);});
  // In a cell a whole month is a month, and no single day of it stands for that. An end on the first or last day of a block may stand for the block.
  const has=(day:Day)=>there.some(other=>other.unit===day.unit&&holds(day,other)),days:Day[]=[];
  const end=(iso:string|null,...ends:('from'|'to')[])=>{if(iso===null)return;const blocks=blocksOf(iso);if(!blocks.some(block=>ends.some(name=>block[name]===iso)&&has(block.day)))days.push(blocks.at(-1)!.day);};
  for(const span of spans){const whole=blockOf(span),before=days.length;if(whole&&has(whole))continue;end(span.from,'from');end(span.to,'to');if(whole&&days.length>before)days.splice(before,2,whole);}
  end(due,'from','to');
  // 次年三月 leads to a day only in the text it stands in, so only the same words are the same day.
  const told=(day:Day)=>there.some(other=>day.elsewhere?squeeze(other.said)===squeeze(day.said):holds(day,other)&&(day.fiscal||saysBlock(day.unit,other))),names=(day:Day)=>UNITS.some(cell=>day[cell]!==null)||day.said.toLowerCase() in YEARS_AWAY;
  const inWords=said.flatMap(item=>item.days).filter(day=>names(day)&&!told(day)&&!inDay(day).some(count=>among(numbers,count))&&!days.some(cell=>cell.unit===day.unit&&holds(day,cell)));
  // What is only said roughly is there when the very words are.
  const texts=grounds.map(({text})=>squeeze(text)),vague=[...said.flatMap(item=>item.rough.map(({said})=>said)),...cells.flatMap(text=>legible(text).match(ABOUT)??[])].filter(as=>!texts.some(text=>standsIn(text,squeeze(as))));
  // Where the same number stands, but the other way round, whoever is asked has to hear which way.
  const named=(number:Quantity)=>number.way===1||number.way===-1?numbers.some(other=>same({...number,way:0},{...other,way:0}))?`${number.way>0?'增加':'减少'} ${number.said}`:number.said:number.said;
  return [...new Map([...missing.map(named),...forMany.map(({said})=>said),...[...inWords,...days].map(({said})=>said),...vague].map(as=>[squeeze(as),as])).values()];
}

/** Somewhere in a year or a month. */
const ABOUT=/[年月][初底末](?!步)|[上中下]旬|[春夏秋冬][季天]/gu;
const squeeze=(text:string)=>legible(text).replace(/\s+/gu,'');
/** Whether these very words stand there: 十几家 do not in 二十几家. Both without their spaces. */
const standsIn=(text:string,words:string)=>{
  const cut=new RegExp(`^[\\d${NUMERAL}几幾数]`,'u').test(words)?new RegExp(`[\\d.${NUMERAL}]$`,'u'):null;
  for(let at=text.indexOf(words);at>=0;at=text.indexOf(words,at+1))if(!cut?.test(text.slice(Math.max(0,at-1),at)))return true;
  return false;
};

// ---------------------------------------------------------------- what somebody shows

/** Three days ago, another two years, last Wednesday: what day that is has to be worked out, and the number in it is not the day. */
const LEADS_THERE=(()=>{
  const numeral=`(?:(?<!\\d)\\d{1,3}|[${NUMERAL}半几]{1,8})`,length=`${numeral}\\s*(?:天|周|个?星期|个?礼拜|个月|年|个?季度|小时)`,english=`(?:\\d{1,3}|an?|${Object.keys(ENGLISH).join('|')})(?:\\s+more)?\\s+(?:hour|day|week|month|quarter|year)s?`;
  return new RegExp([`(?<back>${length}(?:之|以)?前|(?<!之|以)[前头頭]\\s*${length}|[昨前]天|昨日|\\b${english}\\s+(?:ago|earlier|before)\\b|\\byesterday\\b)`,`(?<ahead>(?:再|还|還|要|等|未来|今后)\\s*${length}|明天|明日|\\b(?:in|within|for|another|next|take|takes|wait)\\s+${english}\\b|\\b${english}\\s+from now\\b|\\btomorrow\\b)`,
    `${length}(?:之|以)?[后後內内]|[过過]\\s*${length}|[今后]天|[今次翌当同]日|当天|[上下本这]个?(?:周|月|季度|星期|礼拜)|(?:周|星期|礼拜)[一二三四五六日天]|\\b${english}\\s+(?:later|after)\\b|\\btoday\\b|\\b(?:last|next|this)\\s+(?:week|month|quarter)\\b|\\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b`].join('|'),'iu');
})();
const ABOUT_WHEN=/[初底末旬中]|[春夏秋冬]|\b(?:end|early|late|mid|beginning|spring|summer|autumn|winter)\b/iu,ABOUT_MONTHS:readonly [RegExp,readonly number[]][]=[[/年初|\bearly\b/iu,[1,2,3]],[/年中|\bmid\b/iu,[5,6,7,8]],[/年[底末]|\blate\b|\bend of (?:the|this) year\b/iu,[10,11,12]],[/春|\bspring\b/iu,[2,3,4,5]],[/夏|\bsummer\b/iu,[5,6,7,8]],[/秋|\bautumn\b/iu,[8,9,10,11]],[/冬|\bwinter\b/iu,[11,12,1,2]]];
/** Against the same months of the year before: no day, but a year or a part of one. */
const YEAR_BEFORE=/同比|年同期|\by(?:ear)?[ -]?o(?:ver|n)?[ -]?y(?:ear)?\b/iu;
/** How far a number may be from the one it is said for: 49,870 for 5 万, but not 1.4 亿 for 1 亿. */
const WITHIN=.05,digitsOf=(value:number)=>value.toExponential().split('e')[0]!.replace(/\D/gu,'').length,about=(value:number,there:number)=>Math.abs(value-there)<=Math.abs(value)*WITHIN+1e-12,cutTo=(value:number,digits:number)=>near(Number(value.toPrecision(digits)));
const IN_DAYS:Readonly<Record<string,number>>={hour:1/24,day:1,week:7,month:365/12,quarter:365/4,year:365},isLength=(of:Quantity['of']):of is typeof LENGTHS[number]=>of!==null&&of in IN_DAYS;
/** What is written once above a column, or in a note beneath it, and makes every number of it larger. */
const SIZES_ABOVE:readonly [RegExp,number][]=[[/千(?![瓦米克伏赫焦帕字比])|\bthousands?\b|\bk\b|'000|,000s/iu,1e3],[/[万萬]/u,1e4],[/百[万萬]|\bmillions?\b|\bmn\b|\bmm?\b/iu,1e6],[/千[万萬]/u,1e7],[/[亿億]/u,1e8],[/十[亿億]|\bbillions?\b|\bbn\b/iu,1e9],[/[万萬][亿億]|\btrillions?\b|\btn\b/iu,1e12]];
/** Half, twice, a year and a half, 三十多: no number for a program that looks for numbers, and still plain enough to hold one against. */
interface Spoken extends Place {lo:number;hi:number;of:typeof LENGTHS[number]|null;share:boolean;
  /** Twice as much is a hundred percent more. */
  or?:number}
const SPOKEN:readonly [RegExp,(match:RegExpMatchArray)=>Omit<Spoken,'at'|'end'>|null][]=(()=>{
  const number=`(\\d{1,6}(?:\\.\\d{1,3})?|[${NUMERAL}]{1,6})`,length='(小时|小時|钟头|年|天|日|周|星期|礼拜|月|季度?|hours?|years?|days?|weeks?|months?|quarters?)',digit='([一二两兩三四五六七八九])',sizes='([十百千万萬亿億]{0,4})';
  const lengthOf=(word:string)=>LENGTHS[LENGTH.exec(word.replace(/^季$/u,'季度'))!.slice(1).findIndex(text=>text!==undefined)]!,exact=(value:number,of:Spoken['of'],share=false)=>Number.isFinite(value)?{lo:value,hi:value,of,share}:null;
  const words=Object.keys(ENGLISH).join('|'),countOf=(word:string)=>/^\d/.test(word)?Number(word):ENGLISH[word.toLowerCase()]??1,valueOf=(sign:string)=>/^\d/.test(sign)?Number(sign):chineseNumber(sign)??NaN,sizeOf=(run:string)=>[...run].reduce((size,sign)=>size*(TENS[sign]??SIZES[sign]!),1),between=(lo:number,hi:number)=>Number.isFinite(lo)?{lo,hi,of:null,share:false}:null;
  return [
    [new RegExp(`${number}\\s*[个個]?${length}半(?![导導])`,'gu'),match=>exact(valueOf(match[1]!)+.5,lengthOf(match[2]!))],[new RegExp(`${number}\\s*[个個]半${length}`,'gu'),match=>exact(valueOf(match[1]!)+.5,lengthOf(match[2]!))],
    [new RegExp(`半\\s*[个個]?${length}|\\bhalf (?:an? )?${length}`,'giu'),match=>exact(.5,lengthOf(match[1]??match[2]!))],[new RegExp(`(?<!${MARK}|[第\\d])一\\s*[个個]?${length}|\\b(?:an?|one)[ -]${length}\\b`,'giu'),match=>exact(1,lengthOf(match[1]??match[2]!))],
    [new RegExp(`\\b(second|third|fourth) (?:straight|consecutive) ${length}\\b`,'giu'),match=>exact(ORDER.indexOf(match[1]!.toLowerCase())+1,lengthOf(match[2]!))],[new RegExp(`连续第\\s*${number}\\s*[个個]?${length}`,'gu'),match=>exact(valueOf(match[1]!),lengthOf(match[2]!))],
    [new RegExp(`(?:\\b(${words}) )?\\bdecades?\\b`,'giu'),match=>exact(10*(match[1]?ENGLISH[match[1].toLowerCase()]!:1),'year')],[new RegExp(`\\b(one|${words}|\\d{1,3}) (?:in|out of) (?:every )?(${words}|\\d{1,3})\\b`,'giu'),match=>exact(near(countOf(match[1]!)/countOf(match[2]!)),null,true)],
    [/一半|\bhalf\b|\bhalved\b/giu,()=>exact(.5,null,true)],[/翻了?一?[番倍]|一倍|\bdoubled?\b|\btwice\b|\btwofold\b/giu,()=>({lo:2,hi:2,or:1,of:null,share:true})],[/[过過大]半/gu,()=>({lo:.5,hi:1,of:null,share:true})],[/\bboth\b|\bpair\b|\bcouple\b|双方|二者/giu,()=>({lo:2,hi:2,of:null,share:false})],[/\btripled?\b|\bthreefold\b/giu,()=>exact(3,null,true)],[/\bquadrupled?\b|\bfourfold\b/giu,()=>exact(4,null,true)],
    [new RegExp(`(${MARK}{0,6}?)十[几幾]${sizes}`,'gu'),match=>{const tens=(match[1]?valueOf(match[1]):1)*10,size=sizeOf(match[2]!);return between((tens+1)*size,(tens+9)*size);}],[new RegExp(`[几幾数]([十百千万萬亿億]{1,4})`,'gu'),match=>between(2*sizeOf(match[1]!),9.99*sizeOf(match[1]!))],
    [new RegExp(`(?<!${MARK})${digit}${digit}${sizes}(?!${MARK})`,'gu'),match=>between(DIGITS[match[1]!]!*sizeOf(match[3]!),DIGITS[match[2]!]!*sizeOf(match[3]!))],
    [/\b(?:(tens|hundreds|thousands) of )?(dozens|hundreds|thousands|millions|billions)\b/giu,match=>{const size=({dozens:12,hundreds:100,thousands:1e3,millions:1e6,billions:1e9} as Record<string,number>)[match[2]!.toLowerCase()]!*(match[1]?({tens:10,hundreds:100,thousands:1e3} as Record<string,number>)[match[1].toLowerCase()]!:1);return between(size,9.99*size);}],
    // 三十多 is less than forty, and 5 万多 less than six.
    [new RegExp(`(?:(\\d{1,12}(?:\\.\\d{1,6})?)\\s*${sizes}|(${MARK}{1,9}))\\s*[多余餘]`,'gu'),match=>{const value=near(match[1]?Number(match[1])*sizeOf(match[2]!):valueOf(match[3]!));let step=1;while(value>0&&value%(step*10)===0)step*=10;return between(value,value+step);}],
  ];
})();
function spokenIn(plain:string):Spoken[]{
  const taken=pages(plain.length),found:Spoken[]=[];
  for(const [way,read] of SPOKEN)for(const match of plain.matchAll(way)){const at=match.index,end=at+match[0].length,as=taken.free(at,end)?read(match):null;if(as){taken.take(at,end);found.push({...as,at,end});}}
  return found;
}
/** Where in a text these words stand, whatever the spaces between them. */
function placesOf(plain:string,quote:string):[number,number][]{
  const signs:string[]=[],at:number[]=[];for(let index=0;index<plain.length;index++)if(!/\s/u.test(plain[index]!)){signs.push(plain[index]!);at.push(index);}
  const row=signs.join(''),wanted=squeeze(quote),places:[number,number][]=[];
  if(wanted)for(let from=row.indexOf(wanted);from>=0&&places.length<50;from=row.indexOf(wanted,from+1))places.push([at[from]!,at[from+wanted.length-1]!+1]);
  return places;
}
/** Whether one number can be the other, told more exactly or in another measure: 49,870 for 5 万, 24 个月 for 两年, 20% more for 1.2 倍, 33% for 三分之一. One told more exactly than there cannot. `above`: the sizes that the passage names. */
function canBe(asked:Quantity,there:Quantity,above:readonly number[]):boolean{
  const close=(value:number,other:number)=>value===other||about(value,other)&&(cutTo(other,digitsOf(value))===value||/分之|\bthirds?\b/iu.test(asked.said)&&cutTo(value,digitsOf(other))===other);
  if(isLength(asked.of)&&isLength(there.of)&&asked.of!==there.of)return about(asked.value*IN_DAYS[asked.of]!,there.value*IN_DAYS[there.of]!);
  if(there.unit===PART&&asked.unit===null&&(asked.of===null||/(?:倍|times)$/iu.test(asked.said)))return [there.value,...there.way>=0?[1+there.value]:[],...there.way<=0?[1-there.value]:[]].some(rest=>close(asked.value,near(rest)));
  if(!comparable(asked,there))return false;
  const [value,other]=inFull(asked,there);return close(value,other)||there.value===there.bare&&(there.unit?.size??1)===1&&!there.unit?.per&&above.some(size=>close(value,near(other*size)));
}
const crosses=(asked:Spoken,there:Quantity)=>asked.of?isLength(there.of)&&about(asked.lo*IN_DAYS[asked.of]!,there.value*IN_DAYS[there.of]!)
  :asked.share?(there.unit===PART||there.of===null||/(?:倍|times)$/iu.test(there.said))&&(there.value>=asked.lo&&there.value<=asked.hi||[asked.lo,asked.or??asked.lo].some(value=>about(value,there.value))):there.unit!==PART&&there.value>=asked.lo&&there.value<=asked.hi;
/**
 * Whether these words can be what says it. They are read where they stand in their passage, so nothing is won by leaving out what comes after the number.
 * What a program can work out, it does: 12 个月 are no three years. Words in which it reads no number can only stand for one that somebody may have counted, 三家
 * by their names one after the other, and words without a day only for one that they lead to, 上周三. Whether they speak of the same thing is for whoever has read them.
 */
export function maySay(said:string,quote:string,{text,publishedAt}:Ground):boolean{
  const asked=readAll(said,null,false),plain=legible(text),places=placesOf(plain,quote);if(!places.length)return text!==quote&&squeeze(quote)!==''&&maySay(said,quote,{text:quote,publishedAt});
  const inside=<T extends Place>(items:readonly T[])=>items.filter(({at,end})=>places.some(([from,to])=>at<to&&end>from)),there=readAll(text,publishedAt,false),words=squeeze(quote),as=squeeze(said);
  if(!asked.numbers.length&&!asked.days.length&&asked.perTokens.length)return asked.perTokens.every(({value})=>[...inside(there.perTokens),...inside(there.numbers),...inside(there.inThem)].some(other=>other.value===value));
  const amounts:Quantity[]=[...asked.numbers,...asked.days.flatMap(day=>inDay(day).map(count=>({...count,said:day.said,bare:count.value})))],told:Quantity[]=[...inside(there.numbers),...inside(there.inThem),...inside(there.days).flatMap(day=>inDay(day).map(count=>({...count,said:day.said,bare:count.value})))];
  const loose=inside(spokenIn(plain)),names=quote.match(/[、,，/&和与及]|\band\b/giu)?.length??0,above=SIZES_ABOVE.flatMap(([word,size])=>word.test(plain)?[size]:[]),[day]=asked.days;
  if(amounts.some(number=>[...told,...inPoints(number)?inside(there.gaps):[]].some(other=>canBe(number,other,above))||loose.some(other=>crosses(other,number)&&(other.of!==null||(other.share?[other.lo,other.or].includes(number.value):about(number.value,other.lo))))))return true;
  if(!day&&amounts.length)return !told.length&&!loose.length&&!inside(there.rough).some(({mark})=>!mark)&&amounts.some(({value,of,unit,said})=>Number.isInteger(value)&&(value===0?/[没沒无無未]|\b(?:no|none|not|never)\b/iu.test(quote):value<=10&&names>=Math.min(value-1,2))&&!unit&&(of===null||of==='thing')&&!/倍$/u.test(said));
  if(!day){
    if(standsIn(words,as))return true;
    // Said only roughly, or in a way that no program reads.
    const rough=spokenIn(asked.plain);if(rough.length)return rough.some(one=>told.some(other=>crosses(one,other))||loose.some(other=>one.of&&other.of?about(one.lo*IN_DAYS[one.of]!,other.lo*IN_DAYS[other.of]!):!one.of&&!other.of&&one.share===other.share&&one.lo<=other.hi&&other.lo<=one.hi));
    return told.length>0||loose.length>0||inside(there.rough).length>0||inside(there.days).length>0||LEADS_THERE.test(quote)||ABOUT_WHEN.test(quote);
  }
  if(standsIn(words,as)&&!day.fiscal)return true;
  if(day.unit!=='day'&&YEAR_BEFORE.test(quote)){
    const years=[publishedAt?Number(publishedAt.slice(0,4)):null,...there.days.map(({year})=>year)].filter(year=>year!==null);
    if(day.elsewhere?/^(?:去年|上年|last year)/iu.test(as):years.some(year=>year-1===day.year)&&(day.unit==='year'||there.days.some(item=>item[day.unit]===day[day.unit])))return true;
  }
  // Yesterday is no day of last year, and nobody waits for a day that is over. It may be counted from the day the source came out, or from another day that the passage names.
  const lead=LEADS_THERE.exec(quote);
  if(lead&&!day.fiscal){
    const lengths=[...told.flatMap(({value,of})=>isLength(of)?[value*IN_DAYS[of]!]:[]),...loose.flatMap(({hi,of,end})=>{const kind=of??LENGTHS[LENGTH.exec(plain.slice(end,end+24))?.slice(1).findIndex(word=>word!==undefined)??-1];return kind?[hi*IN_DAYS[kind]!]:[];})],reach=Math.max(0,...lengths)*1.1+(/季|quarter/iu.test(quote)?190:/月|month/iu.test(quote)?62:14),span=spanOf(day);
    const from=[...publishedAt===null?[]:[Date.parse(publishedAt)],...there.days.flatMap(item=>spanOf(item)??[])];
    if(!span||!from.length||from.some(start=>start>=span[0]-(lead.groups?.back?0:reach)*DAY_MS&&start<=span[1]+(lead.groups?.ahead?0:reach)*DAY_MS))return true;
  }
  const days=[...inside(there.days),...inside(there.also)],seasons=ABOUT_MONTHS.flatMap(([word,months])=>word.test(quote)?[months]:[]);
  const near=(months:readonly number[])=>day.month!==null?months.includes(day.month):day.quarter!==null?months.some(month=>Math.ceil(month/3)===day.quarter):day.half===null||months.some(month=>(month>6?2:1)===day.half);
  if(!days.length)return day.month===null&&day.unit==='day'?false:seasons.some(near);
  // A year of somebody's books may be named by the day it ends on.
  return days.some(item=>(item.fiscal===day.fiscal||day.fiscal&&day.unit==='year'&&/年度|\byears? end/iu.test(quote))&&UNITS.every(cell=>day[cell]===null||item[cell]===null||day[cell]===item[cell])&&(item.elsewhere||item[day.unit]!==null||(seasons.length?seasons.some(near):ABOUT_WHEN.test(quote))));
}
