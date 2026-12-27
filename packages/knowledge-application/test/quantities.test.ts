import test from 'node:test';
import assert from 'node:assert/strict';
import {chineseNumber,inOneText,maySay,notFound,numbersIn,readText,type Day,type Named} from '../src/quantities.ts';

/** Every sentence here is made up. */
const values=(text:string)=>numbersIn(text).map(({value})=>value),OUT='2026-05-02';
const claim=(words:string,over:Partial<Named>={}):Named=>({words,amounts:[],spans:[],due:null,...over}),missing=(named:string|Named,texts:string|readonly string[],publishedAt:string|null=OUT)=>
  notFound(typeof named==='string'?claim(named):named,[texts].flat().map(text=>({text,publishedAt})));
test('a Chinese numeral is read the way it is spoken',()=>{
  const said:[string,number][]=[['十',10],['十二',12],['二十',20],['一百零五',105],['一百五',150],['一百十五',115],['三千五百',3500],['三千五',3500],['三千零五',3005],['一万二',12_000],['两万五千',25_000],['一亿两千万',120_000_000],
    ['一万亿',1e12],['二〇一九',2019],['五千万',50_000_000],['十万',100_000],['一百二十亿',12_000_000_000],['三亿零五百万',305_000_000]];
  for(const [run,value] of said)assert.equal(chineseNumber(run),value,run);
  for(const none of ['万','','三五','两三'])assert.equal(chineseNumber(none),null,`${none} is no single number`);
});
test('another way of writing a number is the same number',()=>{
  for(const [value,...ways] of [[50_000,'5 万箱','50,000 箱','５０，０００ 箱','五万箱','５万箱','50000','50 thousand','50 千箱','50k'],[.1,'一成','10%','百分之十','１０％','10 percent','十分之一','1 成','10 个百分点'],[2019,'2019 年','二〇一九年'],[.125,'12.5%','百分之十二点五','八分之一'],
    [3e9,'30 亿','$3bn','3 billion','三十亿元','US$3b','3,000,000,000','$3 B'],[2,'两家','2 家','two plants'],[25,'二十五栋','25 栋','twenty-five'],[.35,'三成半','35%','三成五'],[3.5e8,'三点五亿元','3.5 亿'],[200,'两百台','200 台','two hundred'],
    [2/3,'two thirds','三分之二'],[.25,'one-quarter','25%'],[1.2e12,'1.2 万亿元','1.2 兆日元','1.2 trillion'],[5e6,'5M','five million']] as const)
    for(const way of ways)assert.deepEqual(values(way),[Number(value.toPrecision(12))],way);
  for(const [text,value] of [['40 千瓦',40],['40 兆瓦',40],['40 kW',40],['四十兆瓦',40]] as const)assert.deepEqual(values(text),[value],`${text}: the size belongs to the unit`);
  assert.deepEqual(missing('西码头少了一成，剩 4.5 万箱',['全年少了 10%，','还有 45,000 箱']),[]);
});
test('what is not in the passages is named as the sentence writes it, once',()=>{
  assert.deepEqual(missing('西码头停了两天，少了 5 万箱，又少了 5 万箱','西码头停了三天，少了 4.98 万箱'),['两天','5 万']);assert.deepEqual(missing('少了 5 万箱，也就是 50,000 箱','没说'),['5 万']);
  assert.deepEqual(missing('一共 90 箱','先是 50 箱，后来 40 箱'),['90'],'a sum is not said anywhere');
  assert.deepEqual(missing('用的是 H200','用的是 H100'),['200']);
  assert.deepEqual(missing('来了 5 台','3 月 5 日来了'),['5'],'the number of a day counts nothing');assert.deepEqual(missing('装了 2019 台','2019 年装的'),['2019']);
  assert.deepEqual(missing('停了 5 日','一共 5 天'),[],'and five days are no fifth of a month');assert.deepEqual(missing('停了 5 日','一共 5 台'),['5 日']);
});
test('words that only look like numbers are none',()=>{
  for(const text of ['十分紧张','万一停工','一直在等','统一口径','四处打听','一样的话','不成立','成本高了','统一成本','统一成立','百分之零五','千万别信','someone often waits','第一','只有一处','一家说了','七上八下','她俩去了','一一核对'])assert.deepEqual([values(text),missing(text,'别的')],[[],[]],text);
});

test('what is only said roughly, or in a way no program reads, is never guessed at: the same words, or somebody shows it',()=>{
  for(const [words,...rough] of [['十几家','十几'],['二十几家','二十几'],['几十万箱','几十万'],['两三百家','两三百'],['三五家','三五'],['百分之三五','三五'],['数百台','数百'],['三十多家','三十多'],['30 多家','30 多'],['5 万多箱','5 万多'],['百余台','百余'],['等了两年半','两年半'],['等了 3 个半月','3 个半'],['等了半年','半年'],['等了半个月','半个月'],['少了一半','一半'],['翻了一番','翻了一番'],['涨了一倍','一倍'],['我们俩月','俩'],['廿五台','廿五'],
    ['伍万元','伍万'],['Ⅲ 期','Ⅲ'],['twice as many','twice'],['a threefold rise','threefold'],['年底完工','年底'],['3 月上旬','3 月','上旬'],['春季','春季']] as const){
    assert.deepEqual(missing(words,'没说'),rough,words);assert.deepEqual(missing(words,`原文：${words.replaceAll(' ','')}`),[],`${words}: the same words`);if(!words.includes('月'))assert.deepEqual(values(words),[],`${words} is not read as some number`);}
  assert.deepEqual([missing('30 家','30 多家'),missing('两年','两年半'),missing('年初步定的，三年半导体','没说')],[['30'],['两年'],['三年']],'thirty is not thirty and some');
  assert.deepEqual([missing('上半年','上半年'),missing('下半年','没说'),missing('the first half of 2026','2026 年上半年'),missing('前半年','没说')],[[],['下半年'],[],['半年']]);
});
test('a source that is one long row of signs is read as fast as any other',{timeout:20_000},()=>{
  for(const sign of ['一','千','1','1 ',' ','一二','三三','几','数十','半','两年半','三十多','壹','a','.5','2026 年 ','到 ','two '])readText(sign.repeat(Math.ceil(40_000/sign.length)),OUT);
});
test('two years are neither two days nor two of anything, where a text says which',()=>{
  for(const [words,text,wanted] of [['等三年','三号吊机坏了',['三年']],['等两年','停了两天',['两年']],['等两年','停了 2 days',['两年']],['等两年','two years',[]],['等两年','a two-year wait',[]],['等两年','2 yrs',[]],['等两年','等 2 个年头',[]],['停了 3 天','3 台',['3 天']],['停了 3 天','3 个工作日',[]],['停了 3 天','停 3 日',[]],['停了 3 天','数是 3，',[]],['停了 3 天','每 3 周',['3 天']],
    ['停了 3 个月','3 个',['3 个月']],['停了 3 个月','三个多月',[]],['停了 3 个月','3 months',[]],['办了 10 周年','10 周',['10 周年']],['办了 10 周年','10 年',[]],['停了 48 小时','48 hours',[]],['停了 48 小时','48 天',['48 小时']],['停了 2 周','2 个星期',[]],['连着 3 个季度','3 quarters',[]],['花了 5 日元','5 天',['5']],
    ['装了三台','第三季度',['三台']],['装了三台','第三台',['三台']],['装了三台','三期工程',['三台']],['装了三台','3 座',[]],['第 3 台','三号',[]],['用的是 H200','200 台',['200']],['用的是 H200','H200',[]],['花了 200 元','RMB200',[]],['年化 10%','10%',[]],['10% 年化','10% 月息',[]],['停了两天，等了两年','没说',['两天','两年']]] as const)
    assert.deepEqual(missing(words,text),wanted,`${words} in ${text}`);
});

const at=({year,half,quarter,month,day}:Day)=>[year,month??(quarter?`Q${quarter}`:half?`H${half}`:null),day].map(cell=>cell??'?').join('/');
test('a day is read in every way it is written, and is no number',()=>{
  for(const [text,...days] of [['2026 年 3 月 5 日','2026/3/5'],['2026-03-05','2026/3/5'],['2026/3/5','2026/3/5'],['二〇二六年三月五日','2026/3/5'],['March 5, 2026','2026/3/5'],['5 March 2026','2026/3/5'],['26 年 3 月','2026/3/?'],['2026-03','2026/3/?'],['Mar. 2026','2026/3/?'],['3 月 5 号','2026/3/5'],
    ['2026 年元月','2026/1/?'],['2026 年二季度','2026/Q2/?'],['2026 年第 2 季度','2026/Q2/?'],['Q2 2026','2026/Q2/?'],['2026Q2','2026/Q2/?'],['the second quarter of 2026','2026/Q2/?'],['2026 年下半年','2026/H2/?'],['H2 2026','2026/H2/?'],['the first half of 2026','2026/H1/?'],['2026 年度','2026/?/?'],
    ['今年','2026/?/?'],['去年二季度','2025/Q2/?'],['明年上半年','2027/H1/?'],['前年','2024/?/?'],['后年','2028/?/?'],['next year','2027/?/?'],['last year','2025/?/?'],['次年三月','?/3/?'],['last March','?/3/?'],
    ['3 月到 5 月','2026/3/?','2026/5/?'],['2025 年 3 月到 5 月','2025/3/?','2025/5/?'],['3 月 5 日至 8 日','2026/3/5','2026/3/8'],['3 月 28 日至 2 日','2026/3/28','?/?/2'],['2025 年 5 月到 4 月','2025/5/?','?/4/?'],['2025 年 11 月到 2 月','2025/11/?','?/2/?'],['in March','2026/3/?']] as const)
    {const read=readText(text,OUT);assert.deepEqual([read.days.map(at),read.numbers],[days,[]],text);}
  for(const text of ['13 月','2026 年 40 月','前三季度','第三方','每日','年内','以前年均','4 March units'])assert.deepEqual(readText(text,OUT).days.filter(day=>day.month!==null||day.quarter!==null||day.half!==null).map(at),text.startsWith('4')?['2026/3/4']:[],text);
});
test('a month without a year is that of the nearest year, and only where nothing else is spoken of',()=>{
  for(const [text,out,...days] of [['12 月开工','2026-01-20','2025/12/?'],['2 月开工','2025-12-20','2026/2/?'],['5 月开工','2026-01-20','2026/5/?'],['7 月开工','2026-01-20','?/7/?'],['二季度','2026-08-01','2026/Q2/?'],['上半年','2026-07-05','2026/H1/?'],['3 月开工',null,'?/3/?'],
    ['2024 年批的，3 月开工',OUT,'2024/?/?','?/3/?'],['次年批的，3 月开工',OUT,'?/?/?','?/3/?'],['2026 年批的，3 月开工',OUT,'2026/?/?','2026/3/?'],['今年',null,'?/?/?']] as [string,string|null,...string[]][])
    assert.deepEqual(readText(text,out).days.map(at),days,`${text}, out on ${out}`);
  assert.deepEqual(readText('3 月开工',OUT,false).days.map(at),['?/3/?']);
});
test('a day of a claim is found where a passage names it, and a whole month, quarter, half or year only as such',()=>{
  const spans=(from:string|null,to:string|null)=>claim('',{spans:[{from,to}]});
  for(const [named,text,wanted] of [[spans('2026-04-01','2026-06-30'),'二季度少了',[]],[spans('2026-04-01','2026-06-30'),'4 月到 6 月少了',[]],[spans('2026-04-01','2026-06-30'),'4 月少了',['2026 年第二季度']],[spans('2026-01-01','2026-12-31'),'今年少了',[]],[spans('2026-01-01','2026-12-31'),'上半年少了',['2026 年']],
    [spans('2026-01-01','2026-06-30'),'上半年少了',[]],[spans('2026-07-01','2026-12-31'),'二季度',['2026 年下半年']],[spans('2024-02-01','2024-02-29'),'2024 年 2 月',[]],[spans('2026-02-01','2026-02-28'),'2026 年 2 月 1 日',['2026 年 2 月']],
    [spans('2026-03-05','2026-03-05'),'3 月 5 日停的',[]],[spans('2026-03-05','2026-03-05'),'3 月停的',['2026-03-05']],[spans('2026-03-01',null),'3 月起',[]],[spans('2026-03-02',null),'3 月起',['2026-03-02']],[spans(null,'2026-03-31'),'到 3 月为止',[]],[spans('2026-03-31',null),'3 月',['2026-03-31']],[spans(null,'2026-03-01'),'3 月',['2026-03-01']],
    [spans('2026-03-05','2026-04-07'),'3 月 5 日到 4 月 6 日',['2026-04-07']],[spans('2025-04-01','2025-06-30'),'二季度少了',['2025 年第二季度']],[claim('',{due:'2027-12-31'}),'2027 年见分晓',[]],[claim('',{due:'2027-01-01'}),'2027 年见分晓',[]],[claim('',{due:'2027-06-30'}),'2027 年见分晓',['2027-06-30']]] as [Named,string,string[]][])
    assert.deepEqual(missing(named,text),wanted,`${JSON.stringify(named.spans)} ${named.due} in ${text}`);
  for(const [words,text,wanted] of [['3 月 5 日停的','2026-03-05 停的',[]],['3 月停的','2025 年 3 月停的',[]],['去年停的，去年又停','停了',['去年']],['2026 年 3 月停的','2026 年 3 月 5 日停的',[]],['2026 年停的','2026 年 3 月停的',[]],['二季度停的','2026 年 5 月停的',[]],['2026 年 3 月 5 日停的','2026 年 3 月停的',['2026 年 3 月 5 日']],['2025 年 3 月停的','3 月停的',['2025 年 3 月']],
    ['去年停的','2025 年停的',[]],['今年停的','3 月停的',[]],['去年停的','去年停的',[]],['去年停的','停了',['去年']],['次年三月停的','次年三月停的',[]],['次年三月停的','2027 年三月停的',['次年三月']],['当年就停了','停了',[]]] as const)assert.deepEqual(missing(words,text),wanted,`${words} in ${text}`);
  assert.deepEqual(missing('去年停的','去年停的',null),[],'the same word, though nobody knows which year');assert.deepEqual(missing('去年停的','2025 年停的',null),['去年']);
  assert.deepEqual(notFound(claim('去年停的'),[{text:'2025 年停的',publishedAt:OUT},{text:'别的',publishedAt:'2025-05-02'}]),['去年'],'last year, seen from two years');
  assert.deepEqual(missing(claim('2026 年 3 月停的',{spans:[{from:'2026-03-01',to:'2026-03-31'}]}),'停了'),['2026 年 3 月'],'in its words and in its cells it is one thing to ask');assert.deepEqual(missing(claim('3 月停的',{spans:[{from:'2026-03-01',to:'2026-03-31'}]}),'停了'),['2026 年 3 月']);
  assert.deepEqual(missing(claim('2026 年 3 月 5 日停的',{spans:[{from:'2026-03-01',to:'2026-03-31'}]}),'停了'),['2026 年 3 月 5 日','2026 年 3 月']);
});
test('of a cell the number counts with the size in its unit, and a claim to lean on says all that is in its cells',()=>{
  const cell=(...amounts:string[])=>claim('',{amounts});
  assert.deepEqual([missing(cell('80万箱'),'八十万箱'),missing(cell('80万箱'),'80 箱'),missing(cell('5每 100 箱'),'5 箱'),missing(cell('0.7'),'七成把握'),missing(cell('2027年'),'2027 年投产'),missing(cell('2027箱'),'2027 年投产')],[[],['80万'],[],[],[],['2027']]);
  const base=claim('扩建要等',{amounts:['80万箱'],spans:[{from:'2026-04-01',to:'2026-06-30'},{from:'2026-03-05',to:null}],due:'2028-05-02'});
  assert.deepEqual(notFound({...base,words:'扩建要等，二季度 80 万箱'},[{text:inOneText(base),publishedAt:null}]),[]);assert.deepEqual(missing(claim('4 月 1 日起扩建要等三年'),inOneText(base)),['三年','4 月 1 日'],'a quarter names none of its days');
});
test('of a range both numbers count, though only the last one stands before what is counted',()=>{
  for(const [text,...said] of [['要三至五年','三至五年','五年'],['两到三家','两到三家','三家'],['三—五 台','三—五 台','五 台'],['三至 10 年','三至 10 年','10 年'],['3 至五年','3','五年'],['三到处','三到处']] as const)assert.deepEqual(missing(text,'别的'),text==='三到处'?[]:said,text);
  assert.deepEqual([missing('要 3—5 年','三至五年'),missing('要三至五年','3—5 年'),missing('要三至五年','四到五年'),missing('要三至五年','三到四年')],[[],[],['三至五年'],['五年']]);
});
test('a quote with other numbers in it says something else, and one with none is for the reader to judge',()=>{
  for(const [said,quote,may] of [['两年','要等 2 年才到货',true],['两年','要等三年才到货',false],['两年','要等很久',true],['两年','2024 年签的，等了 24 个月',true],['24 个月','两年',true],['48 小时','两天',true],['两年','等了三年，每 6 个月查一次',false],['两年','等了三个月',true],['近 5 万','49,870 箱',true],['5 万','56,000 箱',false],['5 万','52,000 箱',true],['47','停了五天',false],['两年','来了五台',false],['12%','12.3%',true],['12%','12.7%',false],['12.3%','12%',false],
    ['100','0.1 GW',true],['0.1','100 MW',true],['100','1 GW',false],['5','5 千箱',false],['1.2','多了 20%',true],['0.8','少了 20%',true],['1.3','多了 20%',false],['三分之一','33%',true],['one-third','33%',true],['三分之一','30%',true],['三分之一','40%',false],['三家','2024 年甲、乙、丙签了',true],['三家','2024 年四家签了',false],
    ['2026 年第一季度','前三个月',true],['3','三至五年',true],['5 万','少了 5 箱',true],['5 万','少了 5 亿箱',false],['5 万','少了 50,000 箱',true],['50%','少了一半',true],['50%','从 40 到 20',false],['200','用的是 H200',true],['200','用的是 1200 台',false],['5','15 台',false],['5','5.5 台',false],
    ['五台','五十台',false],['30','30 多家，5 条线',true],['十几家','12 家',true],['年底','12 月完工',true],['一半','50%',true],['三思','三思而行，等了 5 天',true],['two','the network lost 5',false],['two','2 plants',true],
    ['2026-05-02','上周三停的',true],['2026-05-02','三天前停的 5 台',true],['2028-05-02','再等两年',true],['2028-05-02','will take two years',true],['2026-05-02','停了两天',false],['2026-05-02','停了',true],['2026-05-02','5 月 2 日停的',true],['2026-05-02','5 月 3 日停的',false],['2026-05-02','5 月停的',false],['2026-05-02','5 月初停的',true],['2026-05-02','4 月底停的',false],
    ['2026 年','去年停的',false],['2025 年','去年停的',true],['2026 年第二季度','二季度停的',true],['2026 年第二季度','2025 年二季度停的',false],['2026 年第二季度','三季度停的',false],['5 日','停了 5 天',true]] as const)
    assert.equal(maySay(said,{text:quote,publishedAt:OUT}),may,`${said} by ${quote}`);
  assert.equal(maySay('2026 年',{text:'去年停的',publishedAt:null}),true,'nobody knows which year that was, but whoever has read it');
});
