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
}
const HAN_DIGITS='零一二三四五六七八九',SCALE:Record<string,number>={十:10,百:100,千:1e3,万:1e4,亿:1e8,thousand:1e3,k:1e3,million:1e6,mn:1e6,m:1e6,billion:1e9,bn:1e9,b:1e9,trillion:1e12,tn:1e12,t:1e12};
const NUM=String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?)`,DIGIT='[零〇一二两三四五六七八九]',HAN_SCALE='(?:[十万亿]|百(?!分)|千(?![瓦克米伏]))',WESTERN='(?:thousand|million|billion|trillion|mn|bn|tn)(?![a-z])',LETTER='[kmbt](?![a-z0-9])';
const PERCENT='%|percent|per cent|pct',TENTHS='成(?![为本功立交员长果熟就都了])';
const FIGURE=new RegExp(`(?:(?<![a-z0-9.])(?<arabic>${NUM}(?:\\s?${HAN_SCALE}+(?:(?:${NUM}|${DIGIT})${HAN_SCALE}+)*)?)|(?<han>(?:${DIGIT}|${HAN_SCALE})+))`+
  `(?:\\s?(?<western>${WESTERN})|(?<letter>${LETTER}))?(?:\\s?(?<unit>年|月|日(?![元本均])|号|季度?|‰|${PERCENT}|${TENTHS}))?`,'gu');
/** Behind a lone character that may be a word like any other. 三家 and 两个 only sum up what was said. */
const COUNTED=/^\s?(?:[年月日号天周成倍艘人次名条元块吨座位台辆份部间所支只张套层代期季档线批轮岁股]|个(?:月|季|小时|星期|百分点|基点|点))/u;
const GLUE='的了和与或及在是到至起前后初末底以比由被把对从为有';

const NAMES=['jan(?:uary)?','feb(?:ruary)?','mar(?:ch)?','apr(?:il)?','may','june?','july?','aug(?:ust)?','sept?(?:ember)?','oct(?:ober)?','nov(?:ember)?','dec(?:ember)?'];
const DAY=String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
const MONTHS=NAMES.map(name=>({dayFirst:new RegExp(`(?<![a-z\\d.,])${DAY}\\s(?:of\\s)?${name}(?![a-z])\\.?`,'gu'),dayLast:new RegExp(`(?<![a-z])${name}\\.?\\s${DAY}(?![\\d%]|[.,]\\d|\\s?${WESTERN})`,'gu'),
  // "Demand may fall" is no month.
  alone:new RegExp(name==='may'?'(?<=(?<![a-z])(?:in|by|since|of|from|until|till|to|early|late|mid|this|last|next|and|through|before|after)[\\s-])may(?![a-z])|(?<![a-z])may(?=\\s\\d)':`(?<![a-z])${name}(?![a-z])\\.?`,'gu')}));
const SEPARATOR=String.raw`\s?(?:[-~～–—至到]|to(?![a-z]))\s?`;
const SHARED_DAY=new RegExp(String.raw`(?<![\d.])(\d{1,2})(?=\s?[-~～–—、,，至到和或]\s?\d{1,2}\s?([年月日号]))`,'gu');
const SHARED=new RegExp(`(?<![\\d.,a-z])(${NUM})(?=${SEPARATOR}\\$?${NUM}\\s?(${WESTERN}|${LETTER}|[十百千]?万亿|[十百千]?[万亿]|季度|${PERCENT}|${TENTHS}))`,'gu');

function plainOf(text:string):string{
  // The full-width comma stays: it ends a clause and never groups digits.
  let plain=text.replace(/[\uff01-\uff0b\uff0d-\uff5e]/gu,char=>String.fromCharCode(char.charCodeAt(0)-0xfee0)).replace(/\u00a0/gu,' ').toLowerCase();
  plain=plain.replace(/(?<![a-z])(?:us\$|hk\$|nt\$|usd|rmb|cny|eur|gbp|hkd|jpy)\s?(?=\d)/gu,' $')
    .replace(/(?<![a-z0-9])q([1-4])(?![a-z0-9])/gu,' $1季度 ').replace(/(?<![a-z0-9.])([1-4])q(\d{2})(?![a-z0-9])/gu,' 20$2年$1季度 ')
    .replace(/(?<![a-z0-9])fy\s?(?:20)?(\d{2})(?![a-z0-9])/gu,' 20$1年 ');
  MONTHS.forEach(({dayFirst,dayLast,alone},index)=>{plain=plain.replace(dayFirst,` ${index+1}月$1日 `).replace(dayLast,` ${index+1}月$1日 `).replace(alone,` ${index+1}月 `);});
  plain=plain.replace(/(?<![\d.])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/gu,'$1年$3月$4日').replace(/(?<![\d.])((?:19|20)\d{2})[-/.](0[1-9]|1[0-2])(?!\d)/gu,'$1年$2月');
  // 5-6月 speaks of two months, 1、2、3日 of three days, and $90-95 billion twice of billions.
  for(let before='';before!==plain;){before=plain;plain=plain.replace(SHARED_DAY,'$1$2');}
  return plain.replace(SHARED,'$1$2');
}
/** 1万2千 is 12,000 and 三亿五千万 is 350,000,000. */
function valueOf(run:string):number{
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
function isNumber(run:string,before:string,after:string):boolean{
  if(/^[百千万亿]/u.test(run)||/[几数]$/u.test(before)||/^几/u.test(after))return false;
  // 一天 is any day, but 一季度 and 一月 are the first ones.
  if(run.length===1)return run==='一'?/^\s?[月季]/u.test(after)||/月\s?$/u.test(before)&&/^\s?[日号]/u.test(after):COUNTED.test(after);
  return /[十百千万亿]/u.test(run)||run.length===4||/^\s?年/u.test(after);
}
/** Numbers as digits or as words. A digit that belongs to a name, as in HBM3, is none. */
export function figuresIn(text:string):Figure[]{
  const plain=plainOf(text),figures:Figure[]=[];
  for(const found of plain.matchAll(FIGURE)){
    const {arabic,han,western,letter,unit}=found.groups!,run=arabic??han!,start=found.index,end=start+found[0].length;
    if(han!==undefined&&!isNumber(han,plain.slice(0,start),plain.slice(start+han.length)))continue;
    const value=valueOf(run),kind:Unit|null=unit===undefined?null:unit==='号'?'日':unit.startsWith('季')?'季':unit==='年'||unit==='月'||unit==='日'?unit:'%';
    const scaled=western?value*SCALE[western]!:letter?value*SCALE[letter]!:value,open=letter!==undefined&&!/\$\s?$/u.test(plain.slice(0,start));
    const values=(open?[value,scaled]:[scaled]).map(one=>unit==='成'?one*10:unit==='‰'?one/10:one);
    const next=/^\s?(\p{Script=Han})/u.exec(plain.slice(end))?.[1];
    figures.push({shown:found[0].trim(),values,unit:kind??(/百分之\s?$/u.test(plain.slice(0,start))?'%':null),counts:next!==undefined&&!GLUE.includes(next)});
  }
  return figures;
}

const same=(a:number,b:number)=>Math.abs(a-b)<=Math.abs(a)*1e-9;
const meet=(there:readonly number[],here:readonly number[])=>there.some(a=>here.some(b=>same(a,b)));
const mayBeYear=({values:[value],counts}:Figure)=>!counts&&Number.isInteger(value)&&value!>=1900&&value!<=2100;
interface Ground {figures:Figure[];isTable:boolean;scales:number[];hasPercent:boolean}
/** The cells of a table keep their unit in the header. */
function groundOf(text:string):Ground{
  const plain=plainOf(text),isTable=/\|[^\n]*\||\t|单位\s?[:：]|\bin (?:thousands|millions|billions)\b/u.test(plain);
  const words=isTable?[...plain.matchAll(/(?<![\d十百千万亿零〇一二两三四五六七八九]\s?)([十百千]?万亿|[十百千]?[万亿]|[百千])(?=美元|元|日元|港元|欧元|吨|人|股|台|片|颗|套|件|美金)|(?<!\d\s?)(?<![a-z])(thousand|million|billion|trillion|mn|bn)s?(?![a-z])|\$\s?([kmb])(?![a-z0-9])/gu)]:[];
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
/** The numbers of `text` that none of the texts behind it has, as they are written there. */
export function strayFigures(text:string,behind:readonly string[]):string[]{
  const grounds=behind.map(groundOf);
  return [...new Set(figuresIn(text).filter(here=>!grounds.some(ground=>ground.figures.some(there=>bears(ground,there,here)))).map(figure=>figure.shown))];
}
/** Whether both speak of the same amount. A year is none: everything in a report shares it. */
export function shareAmount(text:string,other:string):boolean{
  const ground=groundOf(other);
  return figuresIn(text).some(here=>here.unit!=='年'&&!mayBeYear(here)&&ground.figures.some(there=>there.unit!=='年'&&bears(ground,there,here)));
}
