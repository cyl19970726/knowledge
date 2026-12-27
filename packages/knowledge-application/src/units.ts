/**
 * What stands around a number and makes it another one: what it is measured in, and whether something went up or down by it. 300 MW are not 300 GW,
 * 356 亿美元 are not 356 亿元, and a fall of 5% is no rise of 5%. Only what is plain to see is read; everything else is null, and speaks against nothing.
 */
export interface Unit {
  /** What it measures: W, Wh, B, USD, % and so on. Two with a stroke between them may be either: ¥ is CNY/JPY. */
  kind:string;
  /** How much of the plain unit one of it is: a GW is 1e9 W. */
  size:number;
  /** What it is said for one of: 元/千瓦时, $ per MWh. Only what can be measured, for a price per box may be one per day in other words. */
  per?:Unit}

const named=<T>(table:Readonly<Record<string,T>>)=>(word:string)=>table[word.toLowerCase().replace(/\s+/gu,' ')],anyOf=(table:object)=>Object.keys(table).sort((a,b)=>b.length-a.length).map(word=>word.replace(/[$.]/gu,'\\$&').replaceAll(' ','\\s+')).join('|');
/** Whose dollar or whose 元 it is, a text of one country seldom says. */
export const HERE='CNY/HKD/TWD';
const DOLLAR='USD/CAD/AUD/SGD';
const MONEY_NAMES:Readonly<Record<string,string>>={美元:'USD',美金:'USD',日元:'JPY',日圆:'JPY',日圓:'JPY',円:'JPY',欧元:'EUR',歐元:'EUR',英镑:'GBP',英鎊:'GBP',港元:'HKD',港币:'HKD',港幣:'HKD',韩元:'KRW',韓元:'KRW',新台币:'TWD',新台幣:'TWD',新臺幣:'TWD',台币:'TWD',台幣:'TWD',臺幣:'TWD',瑞士法郎:'CHF',瑞郎:'CHF',
  澳元:'AUD',加元:'CAD',新加坡元:'SGD',坡元:'SGD',新元:'SGD',印度卢比:'INR',卢比:'INR',卢布:'RUB',马来西亚令吉:'MYR',令吉:'MYR',林吉特:'MYR',阿联酋迪拉姆:'AED',迪拉姆:'AED',沙特里亚尔:'SAR',卡塔尔里亚尔:'QAR',里亚尔:'SAR/QAR',
  泰铢:'THB',泰銖:'THB',越南盾:'VND',印尼盾:'IDR',人民币:'CNY',人民幣:'CNY',元:HERE,块钱:'CNY'};
const MONEY_WORDS:Readonly<Record<string,string>>={'us dollars':'USD','u.s. dollars':'USD',dollars:DOLLAR,dollar:DOLLAR,usd:'USD','hong kong dollars':'HKD',hkd:'HKD',yuan:'CNY',renminbi:'CNY',rmb:'CNY',cny:'CNY',yen:'JPY',jpy:'JPY',euros:'EUR',euro:'EUR',eur:'EUR','pounds sterling':'GBP',gbp:'GBP',krw:'KRW',twd:'TWD',inr:'INR',chf:'CHF',aud:'AUD',cad:'CAD',sgd:'SGD',
  'new taiwan dollars':'TWD',ntd:'TWD','singapore dollars':'SGD',ringgit:'MYR',myr:'MYR',rm:'MYR',dirhams:'AED',aed:'AED',riyals:'SAR/QAR',sar:'SAR',qar:'QAR',baht:'THB',thb:'THB',vnd:'VND',rupiah:'IDR',idr:'IDR'};
const MONEY_SIGNS:Readonly<Record<string,string>>={us$:'USD',hk$:'HKD',nt$:'TWD',a$:'AUD',c$:'CAD',s$:'SGD',$:DOLLAR,'€':'EUR','£':'GBP','¥':'CNY/JPY','₩':'KRW','₹':'INR'};
const MONEY_AFTER=new RegExp(`^\\s*(?:(${anyOf(MONEY_NAMES)})(?![素件])|[\\s-]*(${anyOf(MONEY_WORDS)})\\b)`,'iu'),MONEY_BEFORE=new RegExp(`(?:(${anyOf(MONEY_NAMES).replace(/\|(?:元|块钱)(?=\||$)/gu,'')})|(?<![a-z])(?:(${anyOf(MONEY_SIGNS)})|(${anyOf(MONEY_WORDS)})))\\s?$`,'iu');
/** The sign or the word for money that a unit begins with, which belongs in front of the number: US$ billion, 新台币亿元. */
export const MONEY_IN_FRONT=new RegExp(`^\\s*(?:(?:${anyOf(MONEY_SIGNS)})|(?:${anyOf(MONEY_WORDS)})\\b|(?:${anyOf(MONEY_NAMES)})(?=\\s*[十百千万萬亿億]))\\s*`,'iu');
/** What says whose 元 it is, behind it or in front of the number: 亿元人民币, 新台币约 30 亿元. */
const WHOSE=Object.fromEntries(Object.entries({...MONEY_NAMES,...MONEY_WORDS,...MONEY_SIGNS}).flatMap(([word,kind])=>{const only=kind.split('/').filter(one=>HERE.split('/').includes(one));return only.length===1&&word!=='块钱'?[[word,only[0]!]]:[];}));
const WHOSE_AFTER=new RegExp(`^\\s*元\\s*[（(]?\\s*(${anyOf(WHOSE)})[）)]?`,'iu'),WHOSE_BEFORE=new RegExp(`(?<![a-z])(?<![\\d十百千万萬亿億]\\s?)(${anyOf(WHOSE)})\\s*(?:大?约|将?近|逾|超过?|达|共计?|合计|总计)?\\s*$`,'iu');

const ZH_SIZES:Readonly<Record<string,number>>={千:1e3,兆:1e6,吉:1e9,太:1e12,毫:1e-3,微:1e-6,纳:1e-9,厘:1e-2},ZH_BASES:Readonly<Record<string,string>>={瓦特时:'Wh',瓦时:'Wh',瓦特:'W',瓦:'W',字节:'B',比特:'b',赫兹:'Hz',赫:'Hz',米:'m',克:'g',焦耳:'J',焦:'J',伏特:'V',伏:'V',帕:'Pa'};
const ZH=new RegExp(`^\\s*([${Object.keys(ZH_SIZES).join('')}])?(${anyOf(ZH_BASES)})(?![拉隆点])(?:每秒|/秒)?`,'u');
const WHOLE:Readonly<Record<string,Unit>>={分钱:{kind:'CNY',size:.01},度电:{kind:'Wh',size:1e3},公里:{kind:'m',size:1e3},英里:{kind:'m',size:1609.344},英尺:{kind:'m',size:.3048},公斤:{kind:'g',size:1e3},斤:{kind:'g',size:500},吨:{kind:'g',size:1e6},噸:{kind:'g',size:1e6},平方米:{kind:'m2',size:1},平米:{kind:'m2',size:1},'㎡':{kind:'m2',size:1},平方公里:{kind:'m2',size:1e6},公顷:{kind:'m2',size:1e4},平方英尺:{kind:'m2',size:.09290304}};
const EN_WHOLE:Readonly<Record<string,Unit>>={cents:{kind:DOLLAR,size:.01},cent:{kind:DOLLAR,size:.01},tonnes:{kind:'g',size:1e6},tonne:{kind:'g',size:1e6},tons:{kind:'g',size:1e6},ton:{kind:'g',size:1e6},'metric tons':{kind:'g',size:1e6},miles:{kind:'m',size:1609.344},mile:{kind:'m',size:1609.344},feet:{kind:'m',size:.3048},
  'square meters':{kind:'m2',size:1},'square metres':{kind:'m2',size:1},'square feet':{kind:'m2',size:.09290304}};
const WHOLE_AFTER=new RegExp(`^(?:\\s*(${anyOf(WHOLE)})|[\\s-]*(${anyOf(EN_WHOLE)})\\b)`,'iu');
const EN_SIZES:Readonly<Record<string,number>>={k:1e3,m:1e6,g:1e9,t:1e12,p:1e15,e:1e18,z:1e21,kilo:1e3,mega:1e6,giga:1e9,tera:1e12,peta:1e15,exa:1e18};
const EN=/^[\s-]{0,2}(kilo|mega|giga|tera|peta|exa|[kmgtpez])?(watt[\s-]?hours?|watts?|w[·.]?h|w|flops?|ops|hertz|hz|bytes?|bits?|bps|b|volts?|v|joules?|j)(?:p|ac|dc|ps|\/s(?:ec)?)?(?![a-z\d])/iu,SMALL=/^[\s-]{0,2}(k|c|m|n|[μµu])m(?![a-z\d])|^[\s-]{0,2}(k|m|[μµu])g(?![a-z\d])/u,SMALL_SIZES:Readonly<Record<string,number>>={k:1e3,c:1e-2,m:1e-3,n:1e-9};
function english(after:string):[Unit,string]|null{
  const [text='',before='',base='']=EN.exec(after)??[];if(!text)return null;
  const word=base.toLowerCase(),kind=/^w.*h/u.test(word)?'Wh':/^w/u.test(word)?'W':/^f|^ops/u.test(word)?'FLOPS':/^h/u.test(word)?'Hz':/^v/u.test(word)?'V':/^j/u.test(word)?'J':/^bit/u.test(word)||base==='bps'||base==='b'&&before!==before.toLowerCase()?'b':'B';
  // 5 B, 3 V, 5 EV and five tops are other things, and 5w is said for 5 万. A small m before a capital is a thousandth.
  if(!before&&/^(?:b|bps|v|j|ops)$/u.test(word)||!before&&base==='w'||word==='v'&&!/^[km]$/iu.test(before)||word==='ops'&&base!=='OPS')return null;
  return [{kind,size:before==='m'&&/^[A-Z]/u.test(base)?1e-3:before?EN_SIZES[before.toLowerCase()]!:1},text];
}
interface Around {unit:Unit|null;lead:string;by:string}
/** What comes after a number, but for money. */
function measured(after:string):Around{
  const whole=WHOLE_AFTER.exec(after);if(whole)return {unit:whole[1]?WHOLE[whole[1]]!:named(EN_WHOLE)(whole[2]!)!,lead:'',by:whole[0]};
  const zh=ZH.exec(after);if(zh)return {unit:{kind:ZH_BASES[zh[2]!]!,size:zh[1]?ZH_SIZES[zh[1]]!:1},lead:'',by:zh[0]};
  const small=SMALL.exec(after);if(small)return {unit:{kind:small[1]?'m':'g',size:SMALL_SIZES[small[1]??small[2]!]??1e-6},lead:'',by:small[0]};
  const found=english(after);return found?{unit:found[0],lead:'',by:found[1]}:{unit:null,lead:'',by:''};
}
function counted(before:string,after:string):Around{
  const money=MONEY_AFTER.exec(after),said=money&&(money[1]?named(MONEY_NAMES)(money[1]):named(MONEY_WORDS)(money[2]!));
  if(said===HERE){
    const behind=WHOSE_AFTER.exec(after),ahead=behind?null:WHOSE_BEFORE.exec(before),whose=behind??ahead;
    if(whose)return {unit:{kind:named(WHOSE)(whose[1]!)!,size:1},lead:ahead?.[0]??'',by:behind?.[0]??money![0]};
  }
  if(said)return {unit:{kind:said,size:1},lead:'',by:money![0]};
  const front=MONEY_BEFORE.exec(before),sign=front&&(front[1]?named(MONEY_NAMES)(front[1]):front[2]?named(MONEY_SIGNS)(front[2]):named(MONEY_WORDS)(front[3]!));
  if(sign)return {unit:{kind:sign,size:1},lead:front[0],by:''};
  return measured(after);
}
const PER=/^\s*(?:\/|每|per\b)\s*/iu,PER_BEFORE=/每([^\d每，。、；：,;:]{1,12})$/u;
/** What words cost is said for a thousand or a million tokens, and one is a thousand times the other. Tokens are measured only there: elsewhere they are counted like anything else. */
const MANY:Readonly<Record<string,number>>={千:1e3,万:1e4,萬:1e4,十万:1e5,百万:1e6,百萬:1e6,千万:1e7,亿:1e8,億:1e8,十亿:1e9,thousand:1e3,k:1e3,million:1e6,mn:1e6,m:1e6,billion:1e9,bn:1e9,b:1e9};
const TOKENS=`(\\d{1,12}(?:\\.\\d{1,3})?)?[\\s-]{0,2}一?(${anyOf(MANY)})?\\s?[个個]?[\\s-]{0,2}(?:(?:输入|输出|輸入|輸出|缓存|命中|推理|文本|input|output|cached|prompt|completion|reasoning|text)[\\s-]{0,2}){0,3}(?:tokens?|tok|词元|詞元)(?![a-z])`;
const TOKENS_AFTER=new RegExp(`^${TOKENS}`,'iu'),TOKENS_BEFORE=new RegExp(`(?:每|\\bper\\b)\\s{0,2}(${TOKENS})[^\\d每，。；,;\\n]{0,12}$`,'iu'),PER_TOKENS=new RegExp(`(?:\\/|每|\\bper\\b)\\s{0,2}(${TOKENS})`,'giu');
const manyOf=(number:string|undefined,size:string|undefined)=>Number(number??1)*(size?named(MANY)(size)!:1);
/** For how many tokens something is said, wherever a text says it: at a price or, once for all of them, above the prices. For one is not worth a word. */
export const forTokens=(plain:string):{value:number;said:string;at:number;end:number}[]=>[...plain.matchAll(PER_TOKENS)].flatMap(({0:all,1:words,2:number,3:size,index:at})=>number||size?[{value:manyOf(number,size),said:`每${words!}`,at,end:at+all.length}]:[]);
/** 度 alone is one of electricity only where something costs so much for each. */
function perOne(text:string):Around{
  const tokens=TOKENS_AFTER.exec(text);if(tokens)return {unit:{kind:'token',size:manyOf(tokens[1],tokens[2])},lead:'',by:tokens[0]};
  const [,many='',of='']=/^(万|萬)?(.*)$/su.exec(text)!,{unit,by}=/^度(?!电|電)/u.test(of)?{unit:{kind:'Wh',size:1e3},by:'度'}:measured(of);
  return {unit:unit&&{...unit,size:unit.size*(many?1e4:1)},lead:'',by:many+by};
}
/** What a number is measured in, by what stands before and after it, and the words that say so. `per`: the words for what it is said for one of, where they stand before the number. */
export function unitAround(before:string,after:string):Around&{per:string}{
  const {unit,lead,by}=counted(before,after);if(!unit)return {unit,lead,by,per:''};
  const rest=after.slice(by.length),[mark]=PER.exec(rest)??[],under=mark===undefined?null:perOne(rest.slice(mark.length));
  if(under?.unit)return {unit:{...unit,per:under.unit},lead,by:`${by}${mark}${under.by}`,per:''};
  const ahead=before.slice(0,before.length-lead.length),over=perOne((TOKENS_BEFORE.exec(ahead)?.[1]??PER_BEFORE.exec(ahead)?.[1]??'').trimStart());
  return over.unit?{unit:{...unit,per:over.unit},lead,by,per:`/${over.by.trim()}`}:{unit,lead,by,per:''};
}
/** Whether what is said can be measured as it is there; what one of the two does not say speaks against nothing. Only 元 without a word more is read as 人民币: where the others are named, it is neither. */
export const sameKind=(said:Unit,there:Unit):boolean=>(said.kind===HERE?['CNY']:said.kind.split('/')).some(kind=>there.kind.split('/').includes(kind))&&(!said.per||!there.per||sameKind(said.per,there.per));
/** Of two amounts said in one breath, 新台币 3 元至 5 元, both are the same money. */
export const inMoneyOf=(unit:Unit|null,other:Unit|null):Unit|null=>unit?.kind===HERE&&other&&HERE.split('/').includes(other.kind)?{...unit,kind:other.kind}:unit;
/** How large each of them is beside the other. */
export const sizesOf=(a:Unit,b:Unit):[number,number]=>a.per&&b.per?[a.size/a.per.size,b.size/b.per.size]:[a.size,b.size];

// ---------------------------------------------------------------- up or down

const BETWEEN='(?:了|大?约|将?近|超过?|逾|达|至少|不到|幅度?|率|为|是|\\s|by|of|about|nearly|almost|roughly|around|approximately|more than|less than|over|some|an?)*$';
const DOWN=new RegExp(`(?:负增长|净流出|[减減]少|下[降跌滑调]|降低|回落|缩减|萎缩|亏损|[降跌减亏]|少(?=了)|\\b(?:fell|falls?|falling|dropp?(?:ed|s)?|declin(?:ed?|es|ing)|decreas(?:ed?|es|ing)|down|lower|lost|loss(?:es)?|shrank|slid|cut|reduced|reduction))${BETWEEN}`,'iu');
const UP=new RegExp(`(?:[减扭]亏|[增上提攀](?:长|加|升|涨|高|调)|盈利|净赚|[涨增升赚]|[多高](?=了)|\\b(?:rose|rises?|rising|grew|grows?|growth|increas(?:ed?|es|ing)|up|gain(?:ed|s)?|profits?|higher|climbed|jumped|surged|added))${BETWEEN}`,'iu');
const THEN='^\\s*(?:的\\s*)?(?:(?:year[- ]over[- ]year|yoy|annual|quarterly|net)\\s+)?',DOWN_AFTER=new RegExp(`${THEN}(?:(?:降幅|跌幅|下[降跌滑]|减少|亏损)(?![到至为])|(?:declines?|decreases?|drops?|falls?|loss(?:es)?|lower|less|fewer|reductions?|cuts?)\\b)`,'iu'),
  UP_AFTER=new RegExp(`${THEN}(?:(?:增幅|涨幅|增长|增加|上[升涨]|盈利)(?![到至为])|(?:increases?|growth|rises?|gains?|jumps?|higher|more|profits?)\\b)`,'iu');
/** 1 up, -1 down, -2 written with a minus sign, 0 where nothing says so. A stroke after a number, a counted thing or a letter is no minus: 3-5%, GPT-4. */
export type Way=-2|-1|0|1;
export function wayOf(before:string,after:string):Way{
  if(/(?:(?<![\d%)a-z十百千万亿年月日号台个家元])[-−–]|负\s?)$/iu.test(before))return -2;if(/\+$/u.test(before))return 1;
  const [down,up]=[DOWN.exec(before),UP.exec(before)];
  // 减亏 is up and 负增长 down: whichever begins first says it.
  if(down||up)return !up||down&&down.index<up.index?-1:1;
  return DOWN_AFTER.test(after)?-1:UP_AFTER.test(after)?1:0;
}
