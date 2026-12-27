/**
 * Which numbers and days a claim names, and whether the passages behind it name them too. Another way of writing the same number is the same number:
 * 5 万 and 50,000, 一成 and 10%, 二〇一九年 and 2019. Nothing is worked out: a sum, a difference, a rounded number or "last Wednesday" is not found, and
 * somebody who can read has to show where it is said. So this may ask once too often, and it never says that a number is right.
 */
export interface Quantity {
  /** As it is written, with what makes it larger and the sign of a part. */
  said:string;value:number;
  /** Without those: 5 in 5 万 and in 5%. A table writes them once, above the column. */
  bare:number;
  /** What it counts, where that is plain to see: a length of time, things, or nothing, as in 三号, 第三 and H200. Two years are neither two days nor two of anything. */
  of:'hour'|'day'|'week'|'month'|'quarter'|'year'|'thing'|'name'|null}

const DIGITS:Readonly<Record<string,number>>={'〇':0,'零':0,'一':1,'二':2,'两':2,'兩':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
const TENS:Readonly<Record<string,number>>={'十':10,'百':100,'千':1000},SIZES:Readonly<Record<string,number>>={'万':1e4,'萬':1e4,'亿':1e8,'億':1e8,'兆':1e12};
const WORDS:Readonly<Record<string,number>>={thousand:1e3,k:1e3,million:1e6,mn:1e6,mln:1e6,m:1e6,billion:1e9,bn:1e9,bln:1e9,b:1e9,trillion:1e12,tn:1e12,trn:1e12,t:1e12};
const ENGLISH:Readonly<Record<string,number>>={two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,
  eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,dozen:12};
/** What is counted. A single Chinese numeral says a number only before one of these: 四处 and 三思 are words. */
const COUNTED='[个個家条條份年月日天周週号號点點秒倍座栋棟台臺辆輛艘次位名人元块塊吨噸斤米里度瓦兆吉平立层層间間期届屆代项項笔筆件单單股票张張页頁种種类類级級小公千美欧歐英港韩韓季折岁歲所只隻头頭段批套组組箱]';
/** Of a range the first number is counted as the last one is: 三至五年. */
const UP_TO=`(?:到|至|[-–—~～])\\s*(?:\\d+|[〇零一二两兩三四五六七八九十百千万萬亿億]+)\\s*`;
const NOT_COUNTED=/^(?:十分(?!之)|万一|千万(?!\s*[个個元吨噸人美瓦箱])|三三两两|七七八八)/u;
const MONEY='(?:[$€£¥₩]|\\b(?:usd|eur|gbp|cny|rmb|jpy|hkd)\\s?)',DECIMAL='(?<![\\d.])(\\d+(?:\\.\\d+)?)';
/** 千瓦 and 兆瓦 are units of their own, as kW and MW are. */
const KILO='千(?=[瓦米克卡伏赫焦帕])',MEGA='兆(?!\\s*(?:日|美|韩|韓|新台|台)?[元圆圓円])',NUMERAL='〇零一二两兩三四五六七八九十百千万萬亿億兆',RUN=`(?:(?!${KILO}|${MEGA})[${NUMERAL}])+`,SIZE=`(?:(?!${KILO}|${MEGA})[十百千万萬亿億兆])+`;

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

const near=(value:number)=>Number(value.toPrecision(12));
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
    [new RegExp(`百分之(\\d+(?:\\.\\d+)?|${RUN})(?:点([〇零一二三四五六七八九]+))?`,'gu'),match=>{const whole=signOf(match[1]!),bare=whole===null?NaN:Number(`${whole}${match[2]?`.${digits(match[2])}`:''}`);return [bare/100,bare];},true],
    [new RegExp(`${start}(\\d+|${RUN})分之(\\d+|${RUN})`,'gu'),match=>{const [below,above]=[signOf(match[1]!),signOf(match[2]!)];return [below&&above!==null?above/below:null];},true],
    [new RegExp(`(?:${DECIMAL}|${start}([一二两三四五六七八九]))\\s*成([一二三四五六七八九半])?(?![为為立本员員就果长長熟功分交不品])`,'gu'),match=>{const bare=match[1]?Number(match[1]):DIGITS[match[2]!]!;return [bare/10+(match[3]==='半'?.05:(DIGITS[match[3]??'']??0)/100),bare];},true],
    [new RegExp(`${DECIMAL}\\s*(?:%|percent\\b|per cent\\b|个?百分点|percentage points?\\b)`,'giu'),match=>[Number(match[1])/100,Number(match[1])],true],
    [/\b(one|two|three|four)(?:[- ](thirds?|fifths?)|-(quarters?))\b/giu,match=>[(match[1]!.toLowerCase()==='one'?1:ENGLISH[match[1]!.toLowerCase()]!)/(match[3]?4:/^t/iu.test(match[2]!)?3:5)],true],
    // 1.2 亿, 3 千万, $3bn, 5 million, 200k.
    [new RegExp(`${DECIMAL}\\s*(${SIZE})`,'gu'),match=>[Number(match[1])*sizeOf(match[2]!),Number(match[1])]],
    [new RegExp(`${DECIMAL}[\\s-]*(thousand|million|billion|trillion|mn|mln|bn|bln|tn|trn)s?\\b`,'giu'),match=>[Number(match[1])*WORDS[match[2]!.toLowerCase()]!,Number(match[1])]],
    [new RegExp(`${MONEY}(\\d+(?:\\.\\d+)?)\\s?([kmbt])\\b`,'giu'),match=>[Number(match[1])*WORDS[match[2]!.toLowerCase()]!,Number(match[1])]],
    [new RegExp(`${DECIMAL}([kKMBT])\\b`,'gu'),match=>[Number(match[1])*WORDS[match[2]!.toLowerCase()]!,Number(match[1])]],
    [/\d+(?:\.\d+)?/gu,match=>[Number(match[0])]],
    // 三点五亿, then every other numeral that counts something. A lone 一 is mostly no number, and is left to whoever reads.
    [new RegExp(`${start}(${RUN})点([〇零一二三四五六七八九]+)((?:(?!${MEGA})[万萬亿億兆])*)(?!\\s*[钟鐘分])`,'gu'),match=>{const whole=chineseNumber(match[1]!),bare=whole===null?NaN:Number(`${whole}.${digits(match[2]!)}`);return [bare*sizeOf(match[3]!),bare];}],
    [new RegExp(`${start}(?!一(?![${NUMERAL}]))(?:(?!${KILO}|${MEGA})[${NUMERAL}](?=\\s*(?:${UP_TO})?${COUNTED})(?![${NUMERAL}])|(?=[${NUMERAL}]{2})${RUN})`,'gu'),match=>[NOT_COUNTED.test(match.input!.slice(match.index))?null:chineseNumber(new RegExp(`^${RUN}`,'u').exec(match[0])?.[0]??'')]],
    [new RegExp(`\\b(${names})(?:-(${ones}|one))?(?:\\s+(hundred|thousand|million|billion|trillion))?\\b`,'giu'),match=>{const [one,size]=[match[2]?.toLowerCase(),match[3]?.toLowerCase()];
      return [(ENGLISH[match[1]!.toLowerCase()]!+(one?one==='one'?1:ENGLISH[one]!:0))*(size?size==='hundred'?100:WORDS[size]!:1)];}],
  ];
})();
const LENGTHS=['hour','year','day','week','month','quarter'] as const;
const LENGTH=/^[\s-]*[个個]?(?:多|半|工作|交易|自然)?\s*(?:(小时|小時|钟头|(?:hour|hr)s?\b)|(周?年|(?:year|yr)s?\b)|(天|日(?![元圆円本])|days?\b)|(周|週|星期|礼拜|weeks?\b)|(月|months?\b)|(季|quarters?\b))/iu;
const THING=new RegExp(`^\\s*(?:${KILO}|${MEGA})?${COUNTED}`,'u'),RANGE=new RegExp(`^\\s*${UP_TO}${COUNTED}`,'u'),NAME=/^\s*[号號期届屆代]/u,NAMED=new RegExp(`(?:第\\s*|(?<=[a-z])(?<!${MONEY}))$`,'iu');
/** What a number counts, by what stands around it, and the words that say so. */
function countedBy(before:string,after:string):[Quantity['of'],string]{
  const length=LENGTH.exec(after),[thing='']=THING.exec(after)??[];
  return NAMED.test(before)||NAME.test(after)?['name',thing]:length?[LENGTHS[length.slice(1).findIndex(text=>text!==undefined)]!,length[0]]:[thing?'thing':null,thing];
}
/** What says roughly how many, or says it in a way that is not read here: 十几, 两三百, 三十多, 两年半, 一半, 伍万, twice. No value is guessed at. Every run has an end, or a source that is one long row of numerals would hold up everything. */
const ROUGH=(()=>{
  const digit='[一二两兩三四五六七八九]',size='[十百千万萬亿億]',many=`(?:\\d{1,12}(?:\\.\\d{1,6})?|[${NUMERAL}]{1,9})`,formal='壹贰貳叁叄肆伍陆陸柒捌玖';
  return new RegExp([`(?<![${NUMERAL}])(?!一一)${digit}{2}(?:${size}{1,4}|(?![${NUMERAL}]))`,`[${NUMERAL}]{0,9}[几幾]${size}{1,4}|[${NUMERAL}]{0,9}十[几幾]${size}{0,4}|数${size}{1,4}`,`(?:\\d{1,12}(?:\\.\\d{1,6})?\\s*${size}{0,4}|[${NUMERAL}]{2,9}|${size})\\s*[多余餘]`,
    `${many}\\s*(?:[个個]?月|年|天|周|倍|小时|小時|[个個])半(?![导導])`,`半\\s*(?:[个個]?(?:月|小时|小時|钟头)|年|天)`,'一半|[过過大]半|翻了?一?[番倍]|一倍',`(?<![他她它咱你我])[俩仨]|[廿卅][${NUMERAL}]{0,9}`,`[${formal}][${formal}零拾佰仟万萬亿億]{1,20}`,'[Ⅰ-ⅿ①-⓿]',
    '\\b(?:half|halved|twice|doubled?|tripled?|quadrupled?|[a-z]{1,12}fold|dozens|hundreds|thousands|millions|billions)\\b'].join('|'),'giu');
})();
function scan(plain:string,{free,take}=pages(plain.length)):{numbers:Quantity[];rough:string[]}{
  const found:(Quantity&{at:number})[]=[],rough:string[]=[];
  for(const {index:at,0:text} of plain.matchAll(ROUGH))if(free(at,at+text.length)){take(at,at+text.length);rough.push(text);}
  for(const [way,read,part] of WAYS)for(const match of plain.matchAll(way)){
    const at=match.index,end=at+match[0].length;if(!free(at,end))continue;
    const [value,bare=value]=read(match);if(value===null||bare===null||!Number.isFinite(value))continue;
    // One sign alone, 两, would be no number to whoever is asked for it.
    const [of,by]=part?[null,'']:countedBy(plain.slice(Math.max(0,at-8),at),plain.slice(end,end+16)),lone=!part&&/^\D$/u.test(match[0]),range=lone&&!by?RANGE.exec(plain.slice(end,end+16))?.[0]??'':'';
    take(at,end);found.push({said:`${match[0]}${range||(lone||of!==null&&of!=='thing'&&of!=='name'?by:'')}`.trim(),value:near(value),bare:near(bare),of,at});}
  return {numbers:found.sort((a,b)=>a.at-b.at).map(({at:_at,...number})=>number),rough};
}
/** Everything a text says in numbers, in the order it stands there, those of its days as well. */
export const numbersIn=(text:string):Quantity[]=>scan(legible(text)).numbers;

// ---------------------------------------------------------------- days

const UNITS=['year','half','quarter','month','day'] as const;
/** What a text says of a day, or of the block of days that it names. A cell is null where it does not say. The quarter of a month goes without saying. */
export interface Day extends Record<typeof UNITS[number],number|null> {said:string;unit:typeof UNITS[number];
  /** It says which year, but by words that lead somewhere else: 次年, last March. */
  elsewhere:boolean;
  /** 5 日 may be five days, and 2019 a number like any other. */
  count:number|null}
type Read=Partial<Record<typeof UNITS[number],number>>&{elsewhere?:boolean;count?:number};
const YEAR='(?<!\\d)(?:1[89]|20|21)\\d\\d(?!\\d)',MONTH='(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b\\.?';
const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'],ORDER=['first','second','third','fourth'];
const YEARS_AWAY:Readonly<Record<string,number>>={今年:0,本年:0,去年:-1,上年:-1,前年:-2,明年:1,后年:2,'this year':0,'last year':-1,'next year':1};
const small=(sign:string|undefined)=>sign===undefined?undefined:sign==='元'?1:/^\d/.test(sign)?Number(sign):chineseNumber(sign)??NaN;
/** How days are written, the longest way first. `published` is the year of the source, for those that count from there. */
const DAY_WAYS:readonly [RegExp,(match:RegExpMatchArray,published:number|null)=>Read][]=(()=>{
  const numeral='[一二三四五六七八九十]',away=(word:string|undefined,published:number|null):Read=>{const by=word===undefined?undefined:YEARS_AWAY[word.toLowerCase()];return word===undefined?{}:by===undefined||published===null?{elsewhere:true}:{year:published+by};};
  const head=`(?:(${YEAR}|(?<![${NUMERAL}])[〇零一二三四五六七八九]{4}|(?<!\\d)\\d\\d(?=\\s*年\\s*\\d{1,2}\\s*月))\\s*(?:年度?|(?=[上下]半年|第?[一二三四1-4]\\s*季))|((?<![年以日说證证声])(?:今年|本年|去年|上年|前年|明年|后年|同年|当年|次年|翌年)))`;
  const tail=`(?:(?<![\\d${NUMERAL}])(\\d{1,2}|${numeral}{1,2}|元)\\s*月份?(?:\\s*(\\d{1,2}|${numeral}{1,3})\\s*[日号])?|(?<![前头])(?:第\\s*([1-4一二三四])\\s*季度?|(?<!\\d)([1-4一二三四])\\s*季度)|([上下])半年)`;
  const yearOf=(sign:string|undefined)=>sign===undefined?undefined:/^\d\d$/.test(sign)?2000+Number(sign):/^\d/.test(sign)?Number(sign):chineseNumber(sign)??NaN;
  const within=([month,day,third,quarter,half]:(string|undefined)[]):Read=>({month:small(month),day:small(day),quarter:small(third??quarter),half:half&&half==='上'?1:half?2:undefined});
  const english=(month:string|undefined)=>month===undefined?undefined:MONTHS.indexOf(month.slice(0,3).toLowerCase())+1,number=(text:string|undefined)=>text===undefined?undefined:Number(text);
  return [
    [new RegExp(`(${YEAR})([-/.])(\\d{1,2})\\2(\\d{1,2})(?!\\d)`,'gu'),match=>({year:Number(match[1]),month:Number(match[3]),day:Number(match[4])})],
    [new RegExp(`(${YEAR})[-/](\\d{1,2})(?![\\d/-])`,'gu'),match=>({year:Number(match[1]),month:Number(match[2])})],
    [new RegExp(`${head}\\s*${tail}?`,'gu'),(match,published)=>({year:yearOf(match[1]),...away(match[2],published),...within(match.slice(3))})],
    [new RegExp(tail,'gu'),match=>within(match.slice(1))],
    [new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+(${YEAR}))?`,'gu'),match=>({year:number(match[3]),month:english(match[1]),day:Number(match[2])})],
    [new RegExp(`(?<![\\d.])(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(${YEAR}))?`,'gu'),match=>({year:number(match[3]),month:english(match[2]),day:Number(match[1])})],
    [new RegExp(`\\b${MONTH},?\\s+(?:of\\s+)?(${YEAR})`,'gu'),match=>({year:Number(match[2]),month:english(match[1])})],
    [new RegExp(`\\b(in|of|since|by|until|from|to|through|during|early|late|mid|last|next|this)[\\s-]+${MONTH}`,'gu'),match=>({month:english(match[2]),elsewhere:/last|next/.test(match[1]!)})],
    [new RegExp(`\\b(?:Q([1-4])|(first|second|third|fourth)[ -]quarter)(?:\\s+(?:of\\s+)?(${YEAR}))?`,'giu'),match=>({quarter:match[1]?Number(match[1]):ORDER.indexOf(match[2]!.toLowerCase())+1,year:number(match[3])})],
    [new RegExp(`(${YEAR})\\s*Q([1-4])\\b`,'gu'),match=>({year:Number(match[1]),quarter:Number(match[2])})],
    [new RegExp(`\\b(?:H([12])|(first|second)[ -]half)\\s+(?:of\\s+)?(${YEAR})`,'giu'),match=>({half:match[1]?Number(match[1]):ORDER.indexOf(match[2]!.toLowerCase())+1,year:Number(match[3])})],
    [/\b(?:this|last|next) year\b/giu,(match,published)=>away(match[0],published)],
    [new RegExp(`(?<![\\d.月${NUMERAL}])(\\d{1,2}|${numeral}{1,3})\\s*日(?![本元报均])`,'gu'),match=>({day:match[1]==='一'?NaN:small(match[1]),count:small(match[1])})],
    [new RegExp(`(?<![\\d.$€£¥])${YEAR}(?!\\.\\d|\\s*(?:%|[${NUMERAL}]|${COUNTED}))`,'gu'),match=>({year:Number(match[0]),count:Number(match[0])})],
  ];
})();
/** From one to the other: whatever the second leaves out is what the first one said. */
const JOINED=/^\s*(?:到|至|[-–—~～、,，和与及]|to|and|through|until)\s*$/iu,DAY_MS=86_400_000,SURE_WITHIN=150;
/** A month without a year is that of the year nearest to the day the source came out, unless the passage speaks of another year or it could as well be the next one. */
function nearestYear({month,quarter,half,day}:Day,published:string):number|null{
  const out=Date.parse(published),year=Number(published.slice(0,4)),middle=month?month-1:quarter?quarter*3-2:half===1?3:9;
  const [first]=[year-1,year,year+1].map(year=>({year,away:Math.abs(Date.UTC(year,middle,day??(half&&!quarter?1:15))-out)/DAY_MS})).sort((a,b)=>a.away-b.away);
  return first!.away<=SURE_WITHIN?first!.year:null;
}
/** What a text says in days, and in numbers that are no part of a day. `publishedAt` is the day it came out: this year is that year, and with `guess` a month without a year is the nearest one. */
export function readText(text:string,publishedAt:string|null=null,guess=true):{numbers:Quantity[];rough:string[];days:Day[]}{
  const plain=legible(text),taken=pages(plain.length),found:(Day&{at:number;end:number})[]=[],published=publishedAt===null?null:Number(publishedAt.slice(0,4));
  for(const [way,read] of DAY_WAYS)for(const match of plain.matchAll(way)){
    const at=match.index,end=at+match[0].length;if(!match[0].trim()||!taken.free(at,end))continue;
    const {year=null,month=null,day=null,elsewhere=false,count=null,...said}=read(match,published),quarter=month?Math.ceil(month/3):said.quarter??null,half=quarter?quarter>2?2:1:said.half??null;
    if(month!==null&&!(month>=1&&month<=12)||day!==null&&!(day>=1&&day<=31)||Number.isNaN(year))continue;
    const cells={year,half,quarter,month,day};taken.take(at,end);found.push({...cells,said:match[0].trim(),unit:day!==null?'day':month!==null?'month':said.quarter?'quarter':said.half?'half':'year',elsewhere,count,at,end});}
  found.sort((a,b)=>a.at-b.at);
  const years=new Set(found.flatMap(({year})=>year??[])),doubtful=found.some(item=>item.elsewhere);
  for(const [index,item] of found.entries()){
    const before=found[index-1],joined=before!==undefined&&JOINED.test(plain.slice(before.end,item.at));
    if(joined&&item.unit==='day'&&item.month===null&&before.day!==null&&before.day<item.day!)Object.assign(item,{month:before.month,quarter:before.quarter,half:before.half});
    if(item.year!==null||item.elsewhere||item.half===null)continue;
    if(joined&&before.year!==null&&before.unit===item.unit&&(before.half!<item.half||before.half===item.half&&(before.quarter??0)<=(item.quarter??0)&&(before.month??0)<=(item.month??0)))item.year=before.year;
    else if(guess&&publishedAt!==null&&!doubtful){const year=nearestYear(item,publishedAt);if([...years].every(other=>other===year))item.year=year;}
  }
  return {...scan(plain,taken),days:found.map(({at:_at,end:_end,...day})=>day)};
}
/** Whatever the first one says of its day, the other one says as well. */
const holds=(day:Day,there:Day)=>UNITS.every(cell=>day[cell]===null||day[cell]===there[cell]);

/** The blocks of the calendar that a day lies in, with their first and last day. */
function blocksOf(iso:string):{day:Day;from:string;to:string}[]{
  const [year,month,day]=iso.split('-').map(Number) as [number,number,number],quarter=Math.ceil(month/3),half=quarter>2?2:1,two=(value:number)=>String(value).padStart(2,'0');
  const of=(first:number,last:number)=>({from:`${iso.slice(0,4)}-${two(first)}-01`,to:`${iso.slice(0,4)}-${two(last)}-${two(new Date(Date.UTC(year,last,0)).getUTCDate())}`});
  const none={year,half:null,quarter:null,month:null,day:null,elsewhere:false,count:null};
  return [{day:{...none,said:`${year} 年`,unit:'year'},...of(1,12)},{day:{...none,half,said:`${year} 年${half===1?'上':'下'}半年`,unit:'half'},...of(half*6-5,half*6)},
    {day:{...none,half,quarter,said:`${year} 年第${'一二三四'[quarter-1]}季度`,unit:'quarter'},...of(quarter*3-2,quarter*3)},{day:{...none,half,quarter,month,said:`${year} 年 ${month} 月`,unit:'month'},...of(month,month)},
    {day:{...none,half,quarter,month,day,said:iso,unit:'day'},from:iso,to:iso}];
}
/** What a claim says in numbers and days: in its words, and in its cells. `amounts` are numbers with their unit, and of each only the first number counts. */
export interface Named {words:string;amounts:readonly string[];spans:readonly {from:string|null;to:string|null}[];due:string|null}
export interface Ground {text:string;publishedAt:string|null}
const blockOf=({from,to}:{from:string|null;to:string|null})=>from!==null&&to!==null?blocksOf(from).find(block=>block.from===from&&block.to===to)?.day:undefined;
/** A claim as something to lean on: all that it says, in one text. */
export const inOneText=({words,amounts,spans,due}:Named):string=>[words,...amounts,...spans.flatMap(span=>blockOf(span)?.said??[span.from,span.to]),due].flatMap(text=>text??[]).join('\n');
/** Those that none of these passages has, each once, by the words in which somebody will be asked for them. */
export function notFound({words,amounts,spans,due}:Named,grounds:readonly Ground[]):string[]{
  const read=grounds.map(({text,publishedAt})=>readText(text,publishedAt)),there=read.flatMap(item=>item.days),inDay=({count,unit}:Day)=>count===null?[]:[{value:count,of:unit==='day'?unit:null}];
  const numbers=[...read.flatMap(item=>item.numbers),...there.flatMap(inDay)],among=(all:readonly Pick<Quantity,'value'|'of'>[],{value,of}:Pick<Quantity,'value'|'of'>)=>all.some(other=>other.value===value&&(other.of===null||of===null||other.of===of));
  // This year is the year in which its passages came out, if that is one year.
  const [out,...others]=new Set(grounds.map(({publishedAt})=>publishedAt?.slice(0,4)??null)),said=readText(words,out&&!others.length?grounds[0]!.publishedAt:null,false),missing:Quantity[]=[];
  const inYears=(text:string,value:number)=>/^\d{4}\s*年/u.test(text)&&there.some(day=>day.unit==='year'&&day.year===value);
  for(const number of [...said.numbers,...amounts.flatMap(text=>numbersIn(text).slice(0,1).filter(({value})=>!inYears(text,value)))])if(!among(numbers,number)&&!among(missing,number))missing.push(number);
  // In a cell a whole month is a month, and no single day of it stands for that. An end on the first or last day of a block may stand for the block.
  const has=(day:Day)=>there.some(other=>other.unit===day.unit&&holds(day,other)),days:Day[]=[];
  const end=(iso:string|null,...ends:('from'|'to')[])=>{if(iso===null)return;const blocks=blocksOf(iso);if(!blocks.some(block=>ends.some(name=>block[name]===iso)&&has(block.day)))days.push(blocks.at(-1)!.day);};
  for(const span of spans){const whole=blockOf(span),before=days.length;end(span.from,'from');end(span.to,'to');if(whole&&days.length>before)days.splice(before,2,whole);}
  end(due,'from','to');
  // 次年三月 leads to a day only in the text it stands in, so only the same words are the same day.
  const told=(day:Day)=>there.some(other=>day.elsewhere?squeeze(other.said)===squeeze(day.said):holds(day,other)),names=(day:Day)=>UNITS.some(cell=>day[cell]!==null)||day.said.toLowerCase() in YEARS_AWAY;
  const inWords=said.days.filter(day=>names(day)&&!told(day)&&!inDay(day).some(count=>among(numbers,count))&&!days.some(cell=>cell.unit===day.unit&&holds(day,cell)));
  // What is only said roughly is there when the very words are.
  const texts=grounds.map(({text})=>squeeze(text)),vague=[...said.rough,...legible(words).match(ABOUT)??[]].filter(as=>!texts.some(text=>text.includes(squeeze(as))));
  return [...new Map([...[...missing,...inWords,...days].map(({said})=>said),...vague].map(as=>[squeeze(as),as])).values()];
}

/** Somewhere in a year or a month. */
const ABOUT=/[年月][初底末](?!步)|[上中下]旬|[春夏秋冬][季天]/gu;
const squeeze=(text:string)=>legible(text).replace(/\s+/gu,'');
/** Three days ago, another two years, last Wednesday: what day that is has to be worked out, and the number in it is not the day. */
const LEADS_THERE=(()=>{
  const numeral=`(?:(?<!\\d)\\d{1,3}|[${NUMERAL}半几]+)`,length=`${numeral}\\s*(?:天|周|个?星期|个?礼拜|个月|年|个?季度|小时)`,english=`(?:\\d{1,3}|an?|${Object.keys(ENGLISH).join('|')})(?:\\s+more)?\\s+(?:hour|day|week|month|quarter|year)s?`;
  return new RegExp(`${length}(?:之|以)?[前后內内]|(?<!之|以)[前头頭]\\s*${length}|(?:再|还|還|要|等|过|過|未来|今后)\\s*${length}|[昨今明前后]天|[上下本这]个?(?:周|月|季度|星期|礼拜)|\\b${english}\\s+(?:ago|later|earlier|after|before|from now)\\b|\\b(?:in|within|for|another|next|take|takes|wait)\\s+${english}\\b|\\b(?:yesterday|today|tomorrow)\\b|\\b(?:last|next|this)\\s+(?:week|month|quarter|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b`,'iu');
})();
const ABOUT_WHEN=/[初底末旬中]|\b(?:end|early|late|mid|beginning)\b/iu;
const digitsOf=(value:number)=>value.toExponential().split('e')[0]!.replace(/\D/gu,'').length;
const isLength=(of:Quantity['of'])=>(LENGTHS as readonly unknown[]).includes(of);
/** Whether a number that is not the same can still be it, told more exactly or in another measure: 49,870 for 5 万, 24 个月 for 两年, 0.1 GW for 100 MW, 20% more for 1.2 倍, 33% for 三分之一. A number told more exactly than there is not. */
function canBe(asked:Quantity,there:Quantity,quote:readonly Quantity[]):boolean{
  const {value,said}=asked,plain=value===asked.bare&&there.value===there.bare;
  return near(Number(there.value.toPrecision(digitsOf(value))))===value||plain&&[1e3,1e6].some(size=>near(value*size)===there.value||near(there.value*size)===value)
    ||there.value<there.bare&&([1+there.value,1-there.value].some(rest=>near(rest)===value)||/分之|[a-z]/iu.test(said)&&near(Number(value.toPrecision(digitsOf(there.value))))===there.value)||isLength(asked.of)&&isLength(there.of)&&!quote.some(({of})=>of===asked.of);
}
/**
 * Whether these words from a passage can be what says it. A quote in which a program reads other numbers and none that can be this one says something else. One
 * in which it reads none, 翻了一番 or 上周三, only a reader can judge, and one has.
 */
export function maySay(said:string,{text:quote,publishedAt}:Ground):boolean{
  const [as,words]=[squeeze(said),squeeze(quote)],numeral=`[\\d.${NUMERAL}]`;
  if(!/^[a-z-]*$/iu.test(as)&&new RegExp(`(?<!${numeral})${as.replace(/[^\p{L}\p{N}]/gu,sign=>`\\u{${sign.codePointAt(0)!.toString(16)}}`)}(?!${numeral})`,'u').test(words))return true;
  const asked=readText(said),values=numbersIn(quote),[day]=asked.days,amounts=[...asked.numbers,...asked.days.flatMap(({count})=>count===null?[]:[{value:count,bare:count}])];
  if(amounts.some(({value,bare})=>values.some(item=>item.value===value||item.value===item.bare&&item.bare===bare)))return true;
  const told=readText(quote).numbers;if(asked.numbers.some(number=>told.some(there=>canBe(number,there,told))))return true;
  // Of what no program reads, no program can say that the quote speaks of another number. A year is no other number: 三家 may be three names after it.
  if(!day)return !told.length||!amounts.length;
  if(LEADS_THERE.test(quote))return true;
  const {days}=readText(quote,publishedAt,false);
  return days.length?days.some(item=>UNITS.every(cell=>day[cell]===null||item[cell]===null||day[cell]===item[cell])&&(item.elsewhere||item[day.unit]!==null||ABOUT_WHEN.test(quote))):!values.length;
}
