/**
 * Which numbers and days a sentence names, and whether the passages behind it name them too. Another way of writing the same number is the same number:
 * 5 万 and 50,000, 一成 and 10%, 二〇一九年 and 2019. Nothing is worked out: a sum, a difference or a rounded number is not found, and somebody who can read has to
 * show where it is said. So this may ask once too often, and it never says that a number is right.
 */
export interface Quantity {
  /** As it is written, with what makes it larger and the sign of a part. */
  said:string;value:number}

const DIGITS:Readonly<Record<string,number>>={'〇':0,'零':0,'一':1,'二':2,'两':2,'兩':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
const TENS:Readonly<Record<string,number>>={'十':10,'百':100,'千':1000},SIZES:Readonly<Record<string,number>>={'万':1e4,'萬':1e4,'亿':1e8,'億':1e8,'兆':1e12};
const WORDS:Readonly<Record<string,number>>={thousand:1e3,k:1e3,million:1e6,mn:1e6,mln:1e6,m:1e6,billion:1e9,bn:1e9,bln:1e9,b:1e9,trillion:1e12,tn:1e12,trn:1e12,t:1e12};
const ENGLISH:Readonly<Record<string,number>>={two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,
  eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,dozen:12};
/** What is counted. A Chinese numeral says a number only before one of these, or when it is written with more than one sign: 十分 and 万一 are words. */
const COUNTED='[个個家条條份年月日天周週号號点點秒倍座栋棟台臺辆輛艘次位名人元块塊吨噸斤米里度瓦兆吉平立层層间間期届屆代项項笔筆件单單股票张張页頁种種类類级級小公千美欧歐英港日韩韓季成折岁歲处處所只隻头頭段批套组組]';
const NOT_COUNTED=/^(?:十分|万一|一一|千万(?!["“‘]?[个元吨人美瓦])|四处|三三两两|七七八八)/u;
const MONEY='(?:[$€£¥₩]|\\b(?:usd|eur|gbp|cny|rmb|jpy|hkd)\\s?)';

/** Of a run of Chinese signs: 三千五百, 二〇一九, 十二, 一亿两千万. Null when it is not a number. */
export function chineseNumber(run:string):number|null{
  const signs=[...run];if(!signs.length)return null;
  if(signs.every(sign=>sign in DIGITS))return Number(signs.map(sign=>DIGITS[sign]).join(''));
  let whole=0,part=0,digit:number|null=null,last=10;
  for(const sign of signs){
    if(sign in DIGITS){digit=DIGITS[sign]!;continue;}
    if(sign in TENS){part+=(digit??(part||whole?0:1))*TENS[sign]!;last=TENS[sign]!;digit=null;continue;}
    if(sign in SIZES){const size=SIZES[sign]!;part+=digit??0;digit=null;if(!part&&!whole)return null;
      // 一万亿 is a 万 of 亿, and 一亿两千万 an 亿 and some 万.
      if(size>1e4&&whole&&whole<size){whole=(whole+part)*size;}else whole+=part*size;
      part=0;last=size;continue;}
    return null;
  }
  // 三千五 is 3,500 and 一万二 is 12,000, but 三千零五 is 3,005.
  if(digit!==null)part+=signs.at(-2)==='零'||signs.at(-2)==='〇'?digit:last>10?digit*last/10:digit;
  return whole+part;
}

const near=(value:number)=>Number(value.toPrecision(12));
/** Everything a text says in numbers, in the order it stands there. A lone 一 is mostly no number, and is left to whoever reads. */
export function numbersIn(text:string):Quantity[]{
  const plain=text.normalize('NFKC').replace(/(?<=\d)[,，](?=\d{3}(?!\d))/gu,''),found:(Quantity&{at:number})[]=[],taken:[number,number][]=[];
  const free=(at:number,length:number)=>!taken.some(([from,to])=>at<to&&at+length>from);
  const add=(match:RegExpMatchArray,value:number|null)=>{const at=match.index!,said=match[0].trim();if(value===null||!Number.isFinite(value)||!free(at,match[0].length))return;taken.push([at,at+match[0].length]);found.push({said,value:near(value),at});};
  const run='[〇零一二两兩三四五六七八九十百千万萬亿億兆]+',value=(sign:string)=>/^\d/.test(sign)?Number(sign):chineseNumber(sign);
  // A part of something, in all the ways it is written.
  for(const match of plain.matchAll(new RegExp(`百分之(\\d+(?:\\.\\d+)?|${run})(?:点(${run}))?`,'gu'))){const whole=value(match[1]!),rest=match[2]?[...match[2]].map(sign=>DIGITS[sign]).join(''):'';add(match,whole===null?null:Number(`${whole}${rest?`.${rest}`:''}`)/100);}
  for(const match of plain.matchAll(new RegExp(`(\\d+|${run})分之(\\d+|${run})`,'gu'))){const [below,above]=[value(match[1]!),value(match[2]!)];add(match,below&&above!==null?above/below:null);}
  for(const match of plain.matchAll(/(\d+(?:\.\d+)?|[一二两三四五六七八九])\s*成(?:([一二三四五六七八九半]))?(?![为為立本员員就果长長熟功分交])/gu))add(match,(value(match[1]!)??0)/10+(match[2]==='半'?.05:(DIGITS[match[2]??'']??0)/100));
  for(const match of plain.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b|per cent\b|个百分点|percentage points?\b)/giu))add(match,Number(match[1])/100);
  // 1.2 亿, 3 千万, $3bn, 5 million, 200k.
  for(const match of plain.matchAll(/(\d+(?:\.\d+)?)\s*([十百千]?[万萬亿億兆]+|[十百千](?![万萬亿億兆]))/gu)){let size=1;for(const sign of match[2]!)size*=TENS[sign]??SIZES[sign]!;add(match,Number(match[1])*size);}
  for(const match of plain.matchAll(/(\d+(?:\.\d+)?)[\s-]*(thousand|million|billion|trillion|mn|mln|bn|bln|tn|trn)s?\b/giu))add(match,Number(match[1])*WORDS[match[2]!.toLowerCase()]!);
  for(const match of plain.matchAll(new RegExp(`${MONEY}(\\d+(?:\\.\\d+)?)([kmbt])\\b`,'giu')))add(match,Number(match[1])*WORDS[match[2]!.toLowerCase()]!);
  for(const match of plain.matchAll(/\d+(?:\.\d+)?/gu))add(match,Number(match[0]));
  // 三点五亿, then every other numeral that counts something.
  for(const match of plain.matchAll(new RegExp(`(${run})点([〇零一二三四五六七八九]+)([万萬亿億兆]*)(?!\\s*[钟鐘分])`,'gu'))){const whole=chineseNumber(match[1]!);let size=1;for(const sign of match[3]!)size*=SIZES[sign]!;
    add(match,whole===null?null:Number(`${whole}.${[...match[2]!].map(sign=>DIGITS[sign]).join('')}`)*size);}
  for(const match of plain.matchAll(new RegExp(run,'gu'))){const rest=plain.slice(match.index!);
    if(match[0]==='一'||NOT_COUNTED.test(rest)||[...match[0]].length===1&&!new RegExp(`^.\\s*${COUNTED}`,'u').test(rest))continue;add(match,chineseNumber(match[0]));}
  for(const match of plain.matchAll(new RegExp(`\\b(${Object.keys(ENGLISH).join('|')})(?:-(${Object.keys(ENGLISH).slice(0,8).join('|')}|one))?(?:\\s+(hundred|thousand|million|billion|trillion))?\\b`,'giu'))){
    const [tens,ones]=[ENGLISH[match[1]!.toLowerCase()]!,match[2]?.toLowerCase()],size=match[3]?.toLowerCase();add(match,(tens+(ones?ones==='one'?1:ENGLISH[ones]!:0))*(size?size==='hundred'?100:WORDS[size]!:1));}
  return found.sort((a,b)=>a.at-b.at).map(({said,value:is})=>({said,value:is}));
}
/** Those numbers of a sentence that none of these texts has, as the sentence writes them, each once. */
export function numbersMissing(sentence:string,texts:readonly string[]):string[]{
  const there=new Set(texts.flatMap(text=>numbersIn(text).map(({value})=>value)));
  return [...new Set(numbersIn(sentence).filter(({value})=>!there.has(value)).map(({said})=>said))];
}
