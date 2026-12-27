import test from 'node:test';
import assert from 'node:assert/strict';
import {MONEY_IN_FRONT,sameKind,sizesOf,unitAround,wayOf} from '../src/units.ts';

const words=(row:string)=>row.split('|');
test('what a number is measured in: every word for it, and how much of the plain unit it is',()=>{
  const DOLLAR='USD/CAD/AUD/SGD',MILE=1609.344,FOOT=.3048;
  // Written all small, gb is said for GB.
  for(const [row,kind,size=1] of [['美元|美金|usd|us dollars|u.s. dollars','USD'],['dollars|dollar',DOLLAR],['日元|日圆|日圓|円|yen|jpy','JPY'],['欧元|歐元|euros|euro|eur','EUR'],['英镑|英鎊|pounds sterling|gbp','GBP'],['港元|港币|港幣|hong kong dollars|hkd','HKD'],['韩元|韓元|krw','KRW'],['新台币|新臺幣|台币|twd','TWD'],['瑞士法郎|瑞郎|chf','CHF'],
    ['澳元|aud','AUD'],['加元|cad','CAD'],['新加坡元|sgd','SGD'],['印度卢比|卢比|inr','INR'],['卢布','RUB'],['人民币|块钱|yuan|renminbi|rmb|cny','CNY'],['元','CNY/HKD/TWD'],['分钱','CNY',.01],['cents|cent',DOLLAR,.01],
    ['度电','Wh',1e3],['公里|千米|km','m',1e3],['英里|miles|mile','m',MILE],['英尺|feet','m',FOOT],['米','m'],['厘米|cm','m',1e-2],['毫米|mm','m',1e-3],['微米|μm|µm|um','m',1e-6],['纳米|nm','m',1e-9],['公斤|千克|kg','g',1e3],['斤','g',500],['克','g'],['毫克|mg','g',1e-3],['微克|μg|µg|ug','g',1e-6],['吨|噸|tonnes|tonne|tons|ton|metric tons','g',1e6],
    ['平方米|平米|㎡|square meters|square metres','m2'],['平方公里','m2',1e6],['公顷','m2',1e4],['平方英尺|square feet','m2',FOOT*FOOT],['瓦|瓦特|W|watts|watt','W'],['千瓦|kW|kilowatts|KW|kWp|kWac|kWdc','W',1e3],['兆瓦|MW|megawatts|MWp','W',1e6],['mW','W',1e-3],['吉瓦|GW|gigawatt','W',1e9],['太瓦|TW|terawatts','W',1e12],
    ['瓦时|瓦特时|Wh|watt hours|watt-hours|W·h|W.h','Wh'],['千瓦时|kWh|kilowatt-hours','Wh',1e3],['太瓦时|TWh','Wh',1e12],['PWh|petawatt-hours','Wh',1e15],['字节|bytes|byte','B'],['KB|kB|kb|kilobytes|千字节','B',1e3],['MB|MB/s','B',1e6],['GB|GB/s|GB/sec|gigabytes','B',1e9],['TB','B',1e12],['PB|petabytes','B',1e15],['EB|exabytes','B',1e18],['ZB','B',1e21],
    ['比特|bits|bit|比特/秒|比特每秒','b'],['Mb|Mbps|Mb/s|Mbit','b',1e6],['Gb|Gbps|Gb/s|吉比特每秒','b',1e9],['flops|FLOPS|flop','FLOPS'],['TOPS|TFLOPS|teraflops','FLOPS',1e12],['EFLOPS|exaflops','FLOPS',1e18],['赫兹|赫|Hz|hertz','Hz'],['GHz|吉赫|gigahertz','Hz',1e9],
    ['伏|伏特|volts|volt','V'],['kV|千伏','V',1e3],['mV','V',1e-3],['焦|焦耳|joules|joule','J'],['kJ|千焦','J',1e3],['帕','Pa'],['兆帕','Pa',1e6]] as readonly [string,string,number?][])
    for(const word of words(row)){const {unit,lead,by}=unitAround('',` ${word}，`);assert.deepEqual([unit?.kind,unit&&Number(unit.size.toPrecision(12)),lead,by.trim()],[kind,Number(size.toPrecision(12)),'',word],word);}
  for(const [row,kind] of [['US$|USD|usd |美元','USD'],['HK$|HKD |港币','HKD'],['NT$|新台币','TWD'],['A$|AUD ','AUD'],['C$|CAD ','CAD'],['S$|SGD ','SGD'],['$',DOLLAR],['€|EUR ','EUR'],['£|GBP ','GBP'],['¥','CNY/JPY'],['₩','KRW'],['₹','INR'],['人民币|RMB|rmb |CNY ','CNY']] as const)
    for(const word of words(row)){const {unit,lead,by}=unitAround(`用了 ${word}`,' 亿');assert.deepEqual([unit,lead.trim(),by],[{kind,size:1},word.trim(),''],word);assert.equal(MONEY_IN_FRONT.test(word),/^[^一-龥]/u.test(word),`${word} in front of a unit`);}
  // What follows counts before what stands in front.
  assert.equal(unitAround('$','港元').unit?.kind,'HKD');
  for(const after of ['元素','元件','美元素','瓦拉','瓦隆','米隆','B','b','bps','v','V','J','j','ops','tops','TV','EV','GV','w','kmart','mgmt','kWx','MWs2','台','','cent2']) assert.equal(unitAround('',after).unit,null,`5${after}`);
  for(const before of ['用了','xus$ ','元','块钱','busd','给元','$ 用了'])assert.equal(unitAround(before,'').unit,null,`${before}5`);
  assert.equal(MONEY_IN_FRONT.test('万元'),false);assert.equal(MONEY_IN_FRONT.test('yuanyang'),false);
});
test('two units with more than one meaning are the same kind when one meaning fits both',()=>{
  const of=(kind:string)=>({kind,size:1});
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
