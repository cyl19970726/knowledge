import test from 'node:test';
import assert from 'node:assert/strict';
import {MONEY_IN_FRONT,forTokens,inMoneyOf,sameKind,sizesOf,unitAround,wayOf} from '../src/units.ts';

const words=(row:string)=>row.split('|');
test('what a number is measured in: every word for it, and how much of the plain unit it is',()=>{
  const DOLLAR='USD/CAD/AUD/SGD',MILE=1609.344,FOOT=.3048;
  // Written all small, gb is said for GB.
  for(const [row,kind,size=1] of [['美元|美金|usd|us dollars|u.s. dollars','USD'],['dollars|dollar',DOLLAR],['日元|日圆|日圓|円|yen|jpy','JPY'],['欧元|歐元|euros|euro|eur','EUR'],['英镑|英鎊|pounds sterling|gbp','GBP'],['港元|港币|港幣|hong kong dollars|hkd','HKD'],['韩元|韓元|krw','KRW'],['新台币|新台幣|新臺幣|台币|台幣|臺幣|twd|ntd|new taiwan dollars','TWD'],['瑞士法郎|瑞郎|chf','CHF'],
    ['澳元|aud','AUD'],['加元|cad','CAD'],['新加坡元|坡元|新元|singapore dollars|sgd','SGD'],['令吉|马来西亚令吉|林吉特|ringgit|rm|myr','MYR'],['迪拉姆|阿联酋迪拉姆|dirhams|aed','AED'],['里亚尔|riyals','SAR/QAR'],['沙特里亚尔|sar','SAR'],['卡塔尔里亚尔|qar','QAR'],['泰铢|泰銖|baht|thb','THB'],['越南盾|vnd','VND'],['印尼盾|rupiah|idr','IDR'],['印度卢比|卢比|inr','INR'],['卢布','RUB'],['人民币|人民幣|块钱|yuan|renminbi|rmb|cny','CNY'],['元','CNY/HKD/TWD'],['分钱','CNY',.01],['cents|cent',DOLLAR,.01],
    ['度电','Wh',1e3],['公里|千米|km','m',1e3],['英里|miles|mile','m',MILE],['英尺|feet','m',FOOT],['米','m'],['厘米|cm','m',1e-2],['毫米|mm','m',1e-3],['微米|μm|µm|um','m',1e-6],['纳米|nm','m',1e-9],['公斤|千克|kg','g',1e3],['斤','g',500],['克','g'],['毫克|mg','g',1e-3],['微克|μg|µg|ug','g',1e-6],['吨|噸|tonnes|tonne|tons|ton|metric tons','g',1e6],
    ['平方米|平米|㎡|square meters|square metres','m2'],['平方公里','m2',1e6],['公顷','m2',1e4],['平方英尺|square feet','m2',FOOT*FOOT],['瓦|瓦特|W|watts|watt','W'],['千瓦|kW|kilowatts|KW|kWp|kWac|kWdc','W',1e3],['兆瓦|MW|megawatts|MWp','W',1e6],['mW','W',1e-3],['吉瓦|GW|gigawatt','W',1e9],['太瓦|TW|terawatts','W',1e12],
    ['瓦时|瓦特时|Wh|watt hours|watt-hours|W·h|W.h','Wh'],['千瓦时|kWh|kilowatt-hours','Wh',1e3],['太瓦时|TWh','Wh',1e12],['PWh|petawatt-hours','Wh',1e15],['字节|bytes|byte','B'],['KB|kB|kb|kilobytes|千字节','B',1e3],['MB|MB/s','B',1e6],['GB|GB/s|GB/sec|gigabytes','B',1e9],['TB','B',1e12],['PB|petabytes','B',1e15],['EB|exabytes','B',1e18],['ZB','B',1e21],
    ['比特|bits|bit|比特/秒|比特每秒','b'],['Mb|Mbps|Mb/s|Mbit','b',1e6],['Gb|Gbps|Gb/s|吉比特每秒','b',1e9],['flops|FLOPS|flop','FLOPS'],['TOPS|TFLOPS|teraflops','FLOPS',1e12],['EFLOPS|exaflops','FLOPS',1e18],['赫兹|赫|Hz|hertz','Hz'],['GHz|吉赫|gigahertz','Hz',1e9],
    ['伏|伏特|volts|volt','V'],['kV|千伏','V',1e3],['mV','V',1e-3],['焦|焦耳|joules|joule','J'],['kJ|千焦','J',1e3],['帕','Pa'],['兆帕','Pa',1e6]] as readonly [string,string,number?][])
    for(const word of words(row)){const {unit,lead,by}=unitAround('',` ${word}，`);assert.deepEqual([unit?.kind,unit&&Number(unit.size.toPrecision(12)),lead,by.trim()],[kind,Number(size.toPrecision(12)),'',word],word);}
  for(const [row,kind] of [['US$|USD|usd |美元','USD'],['HK$|HKD |港币','HKD'],['NT$|新台币','TWD'],['A$|AUD ','AUD'],['C$|CAD ','CAD'],['S$|SGD ','SGD'],['$',DOLLAR],['€|EUR ','EUR'],['£|GBP ','GBP'],['¥','CNY/JPY'],['₩','KRW'],['₹','INR'],['人民币|人民幣|RMB|rmb |CNY ','CNY'],['RM|令吉','MYR']] as const)
    for(const word of words(row)){const {unit,lead,by}=unitAround(`用了 ${word}`,' 亿');assert.deepEqual([unit,lead.trim(),by],[{kind,size:1},word.trim(),''],word);assert.equal(MONEY_IN_FRONT.test(word),/^[^一-龥]/u.test(word),`${word} in front of a unit`);}
  // What follows counts before what stands in front.
  assert.equal(unitAround('$','港元').unit?.kind,'HKD');
  for(const after of ['元素','元件','美元素','瓦拉','瓦隆','米隆','B','b','bps','v','V','J','j','ops','tops','TV','EV','GV','w','kmart','mgmt','kWx','MWs2','台','','cent2']) assert.equal(unitAround('',after).unit,null,`5${after}`);
  for(const before of ['用了','xus$ ','元','块钱','busd','给元','$ 用了'])assert.equal(unitAround(before,'').unit,null,`${before}5`);
  assert.deepEqual(['新台币亿元','人民币 百万元','港元','元','元万','万元'].map(unit=>MONEY_IN_FRONT.exec(unit)?.[0]??null),['新台币','人民币 ',null,null,'元',null]);
  assert.equal(MONEY_IN_FRONT.test('万元'),false);assert.equal(MONEY_IN_FRONT.test('yuanyang'),false);
});
test('whose 元 it is stands behind it or in front of the number, and nothing else changes it',()=>{
  const read=(before:string,after:string)=>{const {unit,lead,by}=unitAround(before,after);return [unit?.kind,lead,by];},HERE='CNY/HKD/TWD';
  for(const [row,kind] of [['人民币|人民幣|RMB|CNY|yuan|renminbi','CNY'],['新台币|新台幣|新臺幣|台币|台幣|臺幣|TWD|NTD|NT$','TWD'],['港币|港幣|港元|HKD|HK$','HKD'],['¥','CNY']] as const)for(const word of words(row)){
    for(const by of [`元${word}`,` 元 ${word}`,`元（${word}）`,`元(${word})`])assert.deepEqual(read('收入 ',by),[kind,'',by],by);
    for(const about of ['','约','大约','近','将近','逾','超','超过','达','共','共计','合计','总计',' '])assert.deepEqual(read(`收入${word}${about}`,'元'),[kind,`${word}${about}`,'元'],`${word}${about}`);
  }
  // What is told behind it counts before what stands in front, and a sum in one money is not told in the money of the next one.
  assert.deepEqual(read('新台币','元人民币'),['CNY','','元人民币']);
  for(const [before,after] of [['1 港元 ','元'],['五百万港币','元'],['港元贷款 ','元'],['港元，','元'],['xhkd ','元'],['US$','元'],['$','元'],['','元，人民币升值'],['','元美元'],['5 ','元块钱'],['块钱','元']] as const)assert.deepEqual(read(before,after),[HERE,'','元'],`${before}5${after}`);
  const money=(kind:string)=>({kind,size:1});
  assert.deepEqual([[HERE,'TWD'],[HERE,'CNY'],[HERE,'USD'],[HERE,HERE],['TWD',HERE],['CNY','TWD']].map(([one,other])=>inMoneyOf(money(one!),money(other!))?.kind),['TWD','CNY',HERE,HERE,'TWD','CNY']);
  assert.deepEqual([inMoneyOf(null,money('TWD')),inMoneyOf(money(HERE),null)],[null,money(HERE)]);
});
test('two units with more than one meaning are the same kind when one meaning fits both, and 元 alone is said of 人民币',()=>{
  const of=(kind:string)=>({kind,size:1});
  // What is said, what is there. A source that only writes 元 does not say whose.
  for(const [a,b,same] of [['CNY/HKD/TWD','CNY',true],['CNY/HKD/TWD','CNY/JPY',true],['CNY/HKD/TWD','CNY/HKD/TWD',true],['CNY/HKD/TWD','HKD',false],['CNY/HKD/TWD','TWD',false],['CNY','CNY/HKD/TWD',true],['HKD','CNY/HKD/TWD',true],['TWD','CNY/HKD/TWD',true],['CNY','TWD',false],['HKD','CNY',false],['SAR/QAR','QAR',true],['USD','MYR',false]] as const)assert.equal(sameKind(of(a),of(b)),same,`${a} ${b}`);
  for(const [a,b,same] of [['CNY/JPY','JPY',true],['JPY','CNY/JPY',true],['CNY/JPY','CNY/HKD/TWD',true],['CNY/JPY','USD',false],['W','Wh',false],['b','B',false]] as const)assert.equal(sameKind(of(a),of(b)),same,`${a} ${b}`);
});
test('whether something went up or down by a number: every word for it, before and after',()=>{
  const DOWN='负增长|净流出|减少|減少|下降|下跌|下滑|下调|降低|回落|缩减|萎缩|亏损|降|跌|减|亏|少了|fell|fall|falls|falling|drop|dropped|drops|decline|declined|declines|declining|decrease|decreased|decreases|decreasing|down|lower|lost|loss|losses|shrank|slid|cut|reduced|reduction',
    UP='减亏|扭亏|增长|增加|上升|上涨|提高|上调|攀升|盈利|净赚|涨|增|升|赚|多了|高了|rose|rise|rises|rising|grew|grow|grows|growth|increase|increased|increases|increasing|up|gain|gained|gains|profit|profits|higher|climbed|jumped|surged|added';
  for(const [row,way] of [[DOWN,-1],[UP,1]] as const)for(const word of words(row)){assert.equal(wayOf(`产量 ${word} `,''),way,word);assert.equal(wayOf(`产量 ${word}没说多少，另有 `,''),0,`${word}, and then something else`);}
  for(const between of '了|大约|约|近|将近|超|超过|逾|达|至少|不到|幅|幅度|率|为|是|by|of|about|nearly|almost|roughly|around|approximately|more than|less than|over|some|a|an'.split('|'))assert.equal(wayOf(`减少 ${between} `,''),-1,between);
  const AFTER_DOWN='降幅|跌幅|下降|下跌|下滑|减少|亏损|decline|declines|decrease|decreases|drop|drops|fall|falls|loss|losses|lower|less|fewer|reduction|reductions|cut|cuts',AFTER_UP='增幅|涨幅|增长|增加|上升|上涨|盈利|increase|increases|growth|rise|rises|gain|gains|jump|jumps|higher|more|profit|profits';
  for(const [row,way] of [[AFTER_DOWN,-1],[AFTER_UP,1]] as const)for(const word of words(row)){assert.equal(wayOf('有 ',` ${word}`),way,`5% ${word}`);if(/^[a-z]/u.test(word)){for(const between of ['year-over-year','year over year','yoy','annual','quarterly','net'])assert.equal(wayOf('有 ',` ${between} ${word}`),way,`${between} ${word}`);assert.equal(wayOf('有 ',` ${word}ish`),0);}else assert.deepEqual([wayOf('有 ',`的${word}`),wayOf('有 ',`${word}到`),wayOf('有 ',`${word}至`),wayOf('有 ',`${word}为`)],[way,0,0,0],word);}
  // A minus is one only where nothing stands before it that a stroke may join.
  for(const [before,way] of [['为 -',-2],['为 −',-2],['为 –',-2],['负',-2],['负 ',-2],['+',1],['3-',0],['5%-',0],['(a)-',0],['GPT-',0],['十-',0],['百-',0],['千-',0],['万-',0],['亿-',0],['年-',0],['月-',0],['日-',0],['号-',0],['台-',0],['个-',0],['家-',0],['元-',0],['',0],['有 ',0]] as const)assert.equal(wayOf(before,''),way,before);
  // The word that begins first says it, and what stands before counts before what comes after.
  for(const [before,after,way] of [['减亏','',1],['负增长','',-1],['下降',' 增长',-1],['增长',' 下降',1],['downfall ','',0],['update ','',0]] as const)assert.equal(wayOf(before,after),way,`${before} 5%${after}`);
});
test('what something costs for one of is read behind the number and before it, where it can be measured',()=>{
  const per=(before:string,after:string)=>{const {unit,by,per}=unitAround(before,after);return [unit?.per?.kind??null,unit?.per?.size??null,by,per];};
  for(const [before,after,...is] of [['','元/千瓦时','Wh',1e3,'元/千瓦时',''],['',' 元 / 兆瓦时，','Wh',1e6,' 元 / 兆瓦时',''],['$','/MWh','Wh',1e6,'/MWh',''],['$',' per MWh','Wh',1e6,' per MWh',''],['','美元每吨','g',1e6,'美元每吨',''],['','元/万吨','g',1e10,'元/万吨',''],['','元/萬噸','g',1e10,'元/萬噸',''],['','元/度','Wh',1e3,'元/度',''],['','元/度电','Wh',1e3,'元/度电',''],['',' cents per kWh','Wh',1e3,' cents per kWh',''],['',' MB/W','W',1,' MB/W',''],
    ['每千瓦时','元','Wh',1e3,'元','/千瓦时'],['每度约 ','元','Wh',1e3,'元','/度'],['每万吨','元','g',1e10,'元','/万吨'],['每 千瓦造价 ','元','W',1e3,'元','/千瓦'],['每千瓦 $','','W',1e3,'','/千瓦'],['每吨用电 ','千瓦时','g',1e6,'千瓦时','/吨'],
    ['每箱','元/吨','g',1e6,'元/吨',''],['每千瓦','元/吨','g',1e6,'元/吨','']] as const)assert.deepEqual(per(before,after),is,`${before}5${after}`);
  for(const [before,after,by] of [['','元/箱','元'],['','元/天','元'],['','元','元'],['','元/100 千瓦时','元'],['','MW/200MWh','MW'],['每箱','元','元'],['每年','元','元'],['每千瓦 3 台，','元','元'],['每千瓦，','元','元'],['每一二三四五六七八九十千瓦','元','元'],['','元 permanent W','元'],['每千瓦每年','元','元'],['','度/吨',''],['每千瓦','台','']] as const)assert.deepEqual(per(before,after),[null,null,by,''],`${before}5${after}`);
  const one=(kind:string,size=1,per?:{kind:string;size:number})=>({kind,size,...per?{per}:{}}),kWh={kind:'Wh',size:1e3},MWh={kind:'Wh',size:1e6},ton={kind:'g',size:1e6};
  assert.deepEqual([sameKind(one('USD',1,kWh),one('USD',1,MWh)),sameKind(one('USD',1,kWh),one('USD',1,ton)),sameKind(one('USD',1,kWh),one('USD')),sameKind(one('USD'),one('USD',1,ton)),sameKind(one('USD',1,kWh),one('EUR',1,kWh))],[true,false,true,true,false]);
  assert.deepEqual([sizesOf(one('W',1e6,kWh),one('W',1e3,MWh)),sizesOf(one('W',1e6,kWh),one('W',1e3)),sizesOf(one('W',1e6),one('W',1e3,MWh)),sizesOf(one('W',1e6),one('W',1e3))],[[1e3,1e-3],[1e6,1e3],[1e6,1e3],[1e6,1e3]]);
});
test('for how many tokens a price is said is read in every way of writing it, before the price and behind it, and once for all of them',()=>{
  const per=(before:string,after:string)=>{const {unit,by,per}=unitAround(before,after);return [unit?.per?.kind??null,unit?.per?.size??null,by,per];};
  for(const [row,size] of [['token|tokens|个 token|词元|詞元|output token|输出 token|輸入 token|輸出詞元|推理 token|文本 token|prompt tokens|completion tokens|reasoning tokens|text tokens|tok',1],['千 token|千个 token|1000 tokens|1K tokens|1k-token|K tokens|thousand tokens|thousand input tokens|千输入 token|ktok',1e3],['万 token|萬詞元',1e4],['十万 token',1e5],
    ['百万 token|百万个 Token|一百万 token|百萬詞元|100 万 token|1M tokens|1m tokens|M tokens|MTok|1 million tokens|million tokens|mn tokens|1000000 tokens|million cached input tokens|百万输出 token|百万缓存命中输入词元|1000K tokens',1e6],['千万 token',1e7],['亿 token|億 token',1e8],['十亿 tokens|billion tokens|bn tokens|1B tokens',1e9]] as const)for(const word of words(row)){
    for(const mark of ['/',' / ',' per ','每'])if(!/^\sper/u.test(mark)||/^[\da-z]/iu.test(word)){
      assert.deepEqual(per('$',`${mark}${word}，`),['token',size,`${mark}${word}`,''],`$5${mark}${word}`);
      assert.deepEqual(forTokens(`价格${mark}${word}，`).map(({value})=>value),size===1?[]:[size],`${mark}${word}`);}
    for(const between of ['',' ','收费 ','的价格是 ','：'])assert.deepEqual(per(`每${word}${between}`,'美元'),['token',size,'美元',`/${word}`],`每${word}${between}5`);
  }
  assert.deepEqual([per('每百万 token $',''),per('per million tokens: $',''),per('cost per 1K tokens is ',' cents')],[['token',1e6,'','/百万 token'],['token',1e6,'','/million tokens'],['token',1e3,' cents','/1K tokens']]);
  // Elsewhere tokens are counted like anything else, and what is no token is none.
  for(const [before,after] of [['每百万 token，','美元'],['每百万 token 3 ','美元'],['','美元/百万 tokenizer'],['','美元/百万用户'],['','美元，百万 token'],['','美元 a million tokens'],['每百万人用 token ','美元']] as const)assert.equal(unitAround(before,after).unit?.per,undefined,`${before}5${after}`);
  assert.deepEqual([unitAround('',' tokens').unit,unitAround('',' 万 token').unit,forTokens('处理百万 token，1M tokens a day, input/output tokens')],[null,null,[]]);
  assert.deepEqual(forTokens('Price per 1M tokens: $3；每千 token 2 美元'),[{value:1e6,said:'每1M tokens',at:6,end:19},{value:1e3,said:'每千 token',at:24,end:32}]);
  const of=(size:number)=>({kind:'USD',size:1,per:{kind:'token',size}});assert.deepEqual([sameKind(of(1e3),of(1e6)),sizesOf(of(1e3),of(1e6)),sameKind(of(1e3),{kind:'USD',size:1,per:{kind:'Wh',size:1e3}})],[true,[1e-3,1e-6],false]);
});
