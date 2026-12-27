import test from 'node:test';
import assert from 'node:assert/strict';
import {chineseNumber,maySay,notFound,numbersIn,partsIn,readText,type Day,type Named} from '../src/quantities.ts';
import {seededRandom} from '../../../scripts/runtime/test-random.ts';

/** Every sentence here is made up. */
const values=(text:string)=>numbersIn(text).map(({value})=>value),OUT='2026-05-02';
const claim=(words:string,over:Partial<Named>={}):Named=>({words:[words],amounts:[],spans:[],due:null,...over}),missing=(named:string|Named,texts:string|readonly string[],publishedAt:string|null=OUT)=>
  notFound(typeof named==='string'?claim(named):named,[texts].flat().map(text=>({text,publishedAt})));
test('a Chinese numeral is read the way it is spoken',()=>{
  const said:[string,number][]=[['十',10],['十二',12],['二十',20],['一百零五',105],['一百五',150],['一百十五',115],['三千五百',3500],['三千五',3500],['三千零五',3005],['一万二',12_000],['两万五千',25_000],['一亿两千万',120_000_000],
    ['一万亿',1e12],['二〇一九',2019],['五千万',50_000_000],['十万',100_000],['一百二十亿',12_000_000_000],['三亿零五百万',305_000_000]];
  for(const [run,value] of said)assert.equal(chineseNumber(run),value,run);
  for(const none of ['万','','三五','两三'])assert.equal(chineseNumber(none),null,`${none} is no single number`);
});
/** A whole number the way it is read out, 两 before 百, 千, 万 and 亿 where people say so. */
function readOut(value:number,two='二'):string{
  const DIGIT=[...'零一二三四五六七八九'],group=(value:number)=>{let text='',nought=false;for(const [size,sign] of [[1000,'千'],[100,'百'],[10,'十'],[1,'']] as const){const digit=Math.floor(value/size)%10;if(digit){text+=`${nought&&text?'零':''}${digit===2&&size>10?two:DIGIT[digit]}${sign}`;nought=false;}else nought=true;}return text;};
  let text='',rest=value;for(const [size,sign] of [[1e12,'兆'],[1e8,'亿'],[1e4,'万'],[1,'']] as const){const part=Math.floor(rest/size);rest-=part*size;if(part)text+=`${text&&part<1000?'零':''}${part===2&&sign?two:group(part)}${sign}`;}return text.replace(/^一十/u,'十');
}
test('whatever number is read out in Chinese or in English is that number again',()=>{
  const {next}=seededRandom(7),some=[...Array.from({length:130},(_,index)=>index+1),...Array.from({length:3_000},()=>1+next(10**(1+next(12))))];
  for(const value of some)for(const two of ['二','两']){const text=readOut(value,two);assert.equal(chineseNumber(text),value,text);if(value>10)assert.deepEqual(values(`来了${text}台`),[value],text);}
  assert.equal(chineseNumber('两萬'),20_000);assert.equal(chineseNumber('兩億'),2e8);assert.equal(chineseNumber('三兆'),3e12);assert.equal(chineseNumber('一萬億'),1e12);
  for(const [text,value] of [['一万零二',10_002],['一万〇二',10_002],['一百零二',102],['一百〇二',102],['两百五',250],['十五',15],['两亿五',250_000_000]] as const)assert.equal(chineseNumber(text),value,text);
  const ones='one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen'.split('|'),tens='twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety'.split('|');
  for(let value=2;value<100;value++){const word=value<20?ones[value-1]!:`${tens[Math.floor(value/10)-2]}${value%10?`-${ones[value%10-1]}`:''}`;
    assert.deepEqual([values(`${word} plants`),values(`${word} million boxes`),values(`${word} hundred`),values(`${word} percent`),values(`${word} per cent`),values(`${word} percentage points`)],[[value],[value*1e6],[value*100],[value/100],[value/100],[value/100]],word);}
  assert.deepEqual(values('a dozen'),[12]);
  for(const [index,word] of 'third|fourth|fifth|sixth|seventh|eighth|ninth|tenth'.split('|').entries())assert.deepEqual(values(`the ${word} plant`),[index+3],word);
  for(const [index,word] of 'II|III|IV|V|VI|VII|VIII'.split('|').entries())for(const what of ['Phase','stage','Part','type','Tier'])assert.deepEqual(values(`${what} ${word}`),[index+2],`${what} ${word}`);
  assert.deepEqual([values('Charles II'),values('Phase IX')],[[],[]]);
});
test('what makes a number larger or a part of something, in every way it is written',()=>{
  for(const [row,size] of [['thousand|千|k',1e3],['million|mn|mln|M|百万',1e6],['billion|bn|bln|B|十亿',1e9],['trillion|tn|trn|T|万亿|兆元',1e12],['万|萬',1e4],['亿|億',1e8],['千万',1e7],['百亿',1e10]] as const)for(const word of row.split('|')){assert.deepEqual(values(`3.5${/^[kMBT]$/.test(word)?'':' '}${word}`),[3.5*size],word);if(/^[a-z]/iu.test(word))assert.deepEqual(numbersIn(`$3.5 ${word}`).map(({value,bare})=>[value,bare]),[[3.5*size,3.5]],`$ ${word}`);}
  for(const money of ['$','€','£','¥','₩','usd ','eur ','gbp ','cny ','rmb ','jpy ','hkd '])assert.deepEqual(values(`${money}3 m`),[3e6],money);
  assert.deepEqual([values('3 m'),values('12m wide'),values('12m apart from it'),values('12m users'),values('12m'),values('12m of'),values('3 兆瓦'),values('3 兆美元'),values('3 兆新台币')],[[3],[12],[12],[12e6],[12],[12],[3],[3e12],[3]]);
  for(const beside of 'wide|long|deep|high|tall|thick|away|apart|from|across|above|below|and|diameter|dash|sprint|race'.split('|'))assert.deepEqual(values(`12m ${beside} here`),[12],beside);
  const THIRD=Number((1/3).toPrecision(12)),part=(text:string)=>numbersIn(text).map(({value,unit})=>unit?.kind==='%'?value:null);
  for(const [value,row] of [[THIRD,'三分之一|3 分之 1|1/3|one third|one-third|a third of it|one third of it'],[.25,'四分之一|1/4|one-quarter|a quarter of it|百分之二十五|百分之25|25%|25 pct|25pcts|25 percent|25-percent|25 per cent|25 个百分点|25百分点|25 percentage points|25-percentage-point|2500 bps|2500 bp|2500 个基点|2500 基点|2500 basis points|2.5 成|二成五|两成五'],[.2,'1/5|one fifth|a fifth of it|五分之一|两成|2 成'],[.1,'1/10|a tenth of it|一成|十分之一'],[.6,'three fifths|3/5|六成'],[.75,'three-quarters|3/4|四分之三|七成半|七成五'],[.8,'four fifths|八成'],[.125,'百分之十二点五|百分之12.5|12.5%'],[.99,'百分之九十九|九成九']] as const)for(const text of row.split('|'))assert.deepEqual(part(text),[value],text);
  for(const none of ['3/1','3/3','1/11','11/3','1/3/2026','2/1/3','1/3.5','3.1/4','三成为','两成交','a quarter ago'])assert.ok(!part(none).some(value=>value!==null),none);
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
  assert.deepEqual(missing('西码头停了两天，少了 5 万箱，又少了 5 万箱','西码头停了三天，少了 4.98 万箱'),['两天','5 万箱']);assert.deepEqual(missing('少了 5 万箱，也就是 50,000 箱','没说'),['5 万箱']);
  assert.deepEqual(missing('一共 90 箱','先是 50 箱，后来 40 箱'),['90 箱'],'a sum is not said anywhere');
  assert.deepEqual(missing('用的是 H200','用的是 H100'),['H200']);
  assert.deepEqual(missing('来了 5 台','3 月 5 日来了'),['5 台'],'the number of a day counts nothing');assert.deepEqual(missing('装了 2019 台','2019 年装的'),['2019 台']);
  assert.deepEqual(missing('停了 5 日','一共 5 天'),[],'and five days are no fifth of a month');assert.deepEqual(missing('停了 5 日','一共 5 台'),['5 日']);
});
test('so many points between two shares may be percentage points, and are still what they are called; points of anything else are not',()=>{
  const gap='The day crew met its target on 71% of shifts and the night crew on 43%, a 28-point gap in output.',said=(words:string,text:string)=>missing(words,text).length===0;
  assert.deepEqual([said('白班比夜班高 28 个百分点',gap),maySay('28 个百分点','a 28-point gap',{text:gap,publishedAt:OUT}),missing(claim('',{amounts:['28 个百分点']}),gap)],[true,true,[]]);
  for(const text of ['a 28-point gap','a 28 point lead','a gap of 28 points','a lead of about 28 points','a twenty-eight-point margin','the 28-point output gap'])assert.equal(said('差 28 个百分点',`Of the day crew 71% came, of the night crew 43%, ${text}`),true,text);
  // By whatever name the passage has it, it is there as well.
  for(const words of ['a 28-point gap','差距 28 点','领先 28 分','28-point gap (71% against 43%)'])assert.deepEqual([said(words,gap),maySay('28 点','a 28-point gap',{text:gap,publishedAt:OUT})],[true,true],words);
  // Another number, a share, a share of something else, and shares that are not so far apart or stand in another sentence.
  for(const [words,text] of [['差 27 个百分点',gap],['差 28%',gap],['差 28 个百分点','71% came, 44% stayed, a 28-point gap'],['差 28 个百分点','71% came, a 28-point gap'],['差 28 个百分点','71% came. Of the others 43% did. A 28-point gap was left.'],['差 28 个百分点','71% 的人来了；43% 没来。a 28-point gap'],
    ['差 28 个百分点','71% came, 43% stayed, a 28-point plan'],['差 28 个百分点','71% came, 43% stayed, and the index fell 28 points'],['差 28 个百分点','71% came, 43% stayed, and she had 28 points to lead the table'],['差 28 个百分点','71% came, 43% stayed, and 28 points later they lead'],['差 28 个百分点','71% came, 43% stayed, 28 points lead to a prize'],['差 28 个百分点','71% came, 43% stayed, and 28-point plans lead nowhere'],['差 28 个百分点','The rate went from 4.5% to 4.78%, a 28-point gap'],['差 28 个百分点','up 10 percentage points and 38 percentage points, a 28-point gap'],['差 71 个百分点','The index fell 28% and rose 43%, a 15-point gap']] as const)assert.equal(said(words,text),false,`${words} in ${text}`);
  assert.equal(said('差 71 个百分点','Sales rose 43% at one pier and fell 28% at the other, a 71-point gap'),true,'up and down are that far apart');assert.equal(said('差 15 个百分点','Sales rose 43% at one pier and fell 28% at the other, a 15-point gap'),false);
  // Points of a game, of an index, of a score, of a yield, and those of a plan: what the passage says stays there, and no percentage points come of it.
  for(const [points,text] of [[30,'Smith scored 30 points to lead the team, shooting 55%'],[85,'The index added 85 points to lead gains in Asia, up 0.2%'],[12,'The team shot 45% from the field and held a 12-point lead at halftime'],[10,'A 10-point plan to lead the market; sales rose 5%'],[40,'The yield stood at 4.5%, a 40-point gap over the older bond'],
    [100,'The index has a 100-point lead, up 2%'],[8,'Of those asked 61% answered; a gap of 8 points on a scale of 100'],[30,'The chip uses 20% less power and has a 30 point lead in the benchmark'],[28,'a 28-point lead'],[28,'a lead of 28 points'],[28,'a twenty-eight-point lead']] as const)
    assert.deepEqual([said(`${points} 点`,text),said(`${points} 分`,text),said(`${points} 个百分点`,text),said(`${points}%`,text),maySay(`${points} 点`,text,{text,publishedAt:OUT}),maySay(`${points} 个百分点`,text,{text,publishedAt:OUT})],[true,true,false,false,true,false],text);
});
test('words that only look like numbers are none',()=>{
  for(const text of ['十分紧张','万一停工','一直在等','统一口径','四处打听','一样的话','不成立','成本高了','统一成本','统一成立','百分之零五','千万别信','someone often waits','第一','只有一处','一家说了','七上八下','她俩去了','一一核对'])assert.deepEqual([values(text),missing(text,'别的')],[[],[]],text);
});

test('what is only said roughly, or in a way no program reads, is never guessed at: the same words, or somebody shows it',()=>{
  for(const [words,...rough] of [['十几家','十几'],['二十几家','二十几'],['几十万箱','几十万'],['两三百家','两三百'],['三五家','三五'],['百分之三五','三五'],['数百台','数百'],['三十多家','三十多'],['30 多家','30 多'],['5 万多箱','5 万多'],['百余台','百余'],['等了两年半','两年半'],['等了 3 个半月','3 个半'],['等了半年','半年'],['等了半个月','半个月'],['少了一半','一半'],['翻了一番','翻了一番'],['涨了一倍','一倍'],['我们俩月','俩'],['廿五台','廿五'],
    ['伍万元','伍万'],['Ⅲ 期','Ⅲ'],['twice as many','twice'],['a threefold rise','threefold'],['年底完工','年底'],['3 月上旬','3 月','上旬'],['春季','春季']] as const){
    assert.deepEqual(missing(words,'没说'),rough,words);assert.deepEqual(missing(words,`原文：${words.replaceAll(' ','')}`),[],`${words}: the same words`);if(!words.includes('月'))assert.deepEqual(values(words),[],`${words} is not read as some number`);}
  assert.deepEqual([missing('30 家','30 多家'),missing('两年','两年半'),missing('年初步定的，三年半导体','没说')],[['30 家'],['两年'],['三年']],'thirty is not thirty and some');
  assert.deepEqual([missing('上半年','上半年'),missing('下半年','没说'),missing('the first half of 2026','2026 年上半年'),missing('前半年','没说')],[[],['下半年'],[],['半年']]);
});
test('a source that is one long row of signs is read as fast as any other',{timeout:20_000},()=>{
  for(const sign of ['一','千','1','1 ',' ','一二','三三','几','数十','半','两年半','三十多','壹','a','.5','2026 年 ','到 ','two '])readText(sign.repeat(Math.ceil(40_000/sign.length)),OUT);
});
test('two years are neither two days nor two of anything, where a text says which',()=>{
  for(const [words,text,wanted] of [['等三年','三号吊机坏了',['三年']],['等两年','停了两天',['两年']],['等两年','停了 2 days',['两年']],['等两年','two years',[]],['等两年','a two-year wait',[]],['等两年','2 yrs',[]],['等两年','等 2 个年头',[]],['停了 3 天','3 台',['3 天']],['停了 3 天','3 个工作日',[]],['停了 3 天','停 3 日',[]],['停了 3 天','数是 3，',[]],['停了 3 天','每 3 周',['3 天']],
    ['停了 3 个月','3 个',['3 个月']],['停了 3 个月','三个多月',[]],['停了 3 个月','3 months',[]],['办了 10 周年','10 周',['10 周年']],['办了 10 周年','10 年',[]],['停了 48 小时','48 hours',[]],['停了 48 小时','48 天',['48 小时']],['停了 2 周','2 个星期',[]],['连着 3 个季度','3 quarters',[]],['花了 5 日元','5 天',['5 日元']],
    ['装了三台','第三季度',['三台']],['装了三台','第三台',['三台']],['装了三台','三期工程',['三台']],['装了三台','3 座',[]],['第 3 台','三号',[]],['用的是 H200','200 台',['H200']],['用的是 H200','H200',[]],['花了 200 元','RMB200',[]],['年化 10%','10%',[]],['10% 年化','10% 月息',[]],['停了两天，等了两年','没说',['两天','两年']]] as const)
    assert.deepEqual(missing(words,text),wanted,`${words} in ${text}`);
});

const at=({year,half,quarter,month,day}:Day)=>[year,month??(quarter?`Q${quarter}`:half?`H${half}`:null),day].map(cell=>cell??'?').join('/');
test('a day is read in every way it is written, and is no number',()=>{
  for(const [text,...days] of [['2026 年 3 月 5 日','2026/3/5'],['2026-03-05','2026/3/5'],['2026/3/5','2026/3/5'],['二〇二六年三月五日','2026/3/5'],['March 5, 2026','2026/3/5'],['5 March 2026','2026/3/5'],['26 年 3 月','2026/3/?'],['2026-03','2026/3/?'],['Mar. 2026','2026/3/?'],['3 月 5 号','2026/3/5'],
    ['2026项目按进度','2026/?/?'],['2026 项目','2026/?/?'],
    ['2026 年元月','2026/1/?'],['2026 年二季度','2026/Q2/?'],['2026 年第 2 季度','2026/Q2/?'],['Q2 2026','2026/Q2/?'],['2026Q2','2026/Q2/?'],['the second quarter of 2026','2026/Q2/?'],['2026 年下半年','2026/H2/?'],['H2 2026','2026/H2/?'],['the first half of 2026','2026/H1/?'],['2026 年度','2026/?/?'],
    ['今年','2026/?/?'],['去年二季度','2025/Q2/?'],['明年上半年','2027/H1/?'],['前年','2024/?/?'],['后年','2028/?/?'],['next year','2027/?/?'],['last year','2025/?/?'],['次年三月','?/3/?'],['last March','?/3/?'],
    ['3 月到 5 月','2026/3/?','2026/5/?'],['2025 年 3 月到 5 月','2025/3/?','2025/5/?'],['3 月 5 日至 8 日','2026/3/5','2026/3/8'],['3 月 28 日至 2 日','2026/3/28','?/?/2'],['2025 年 5 月到 4 月','2025/5/?','?/4/?'],['2025 年 11 月到 2 月','2025/11/?','?/2/?'],['in March','2026/3/?']] as const)
    {const read=readText(text,OUT);assert.deepEqual([read.days.map(at),read.numbers],[days,[]],text);}
  for(const text of ['2026项专利','2026 项目标','共有 2026 项目','超过2026项目在建','停了 2026 项目'])assert.deepEqual([readText(text,OUT).days,values(text)],[[],[2026]],text);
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
test('of a cell the number counts with the size in its unit',()=>{
  const cell=(...amounts:string[])=>claim('',{amounts});
  assert.deepEqual([missing(cell('80万箱'),'八十万箱'),missing(cell('80万箱'),'80 箱'),missing(cell('5每 100 箱'),'5 箱'),missing(cell('3年（占全国 35%，2024 年）'),'3 年'),missing(cell('0.7'),'七成把握'),missing(cell('2027年'),'2027 年投产'),missing(cell('2027箱'),'2027 年投产')],[[],['80万箱'],['100 箱'],['35%','2024 年'],[],[],['2027箱']]);
});
test('of a range both numbers count, and the first is as large and of the same thing as the last',()=>{
  for(const [text,...said] of [['要三至五年','三年','五年'],['两到三家','两家','三家'],['三至 10 年','三 年','10 年'],['3 至五年','3年','五年'],['三到处','三到处'],['投资 3-5 亿元','3 亿元','5 亿元'],['占 10-15%','10%','15%'],['$18-20 billion','$18 billion','$20 billion'],['要 5 台到 8 台','5 台','8 台']] as const)assert.deepEqual(missing(text,'别的'),text==='三到处'?[]:said,text);
  assert.deepEqual([missing('要 3—5 年','三至五年'),missing('要三至五年','3—5 年'),missing('要三至五年','四到五年'),missing('要三至五年','三到四年'),missing('投资 3 亿元','投资 3-5 亿元'),missing('投资 3 亿元','投资 3-5 亿美元'),missing('投资 200 亿欧元','$18-20 billion'),missing('跌 3%','下降 3-5%'),missing('涨 5%','下降 3-5%')],[[],[],['三年'],['五年'],[],['3 亿元'],['200 亿欧元'],[],['增加 5%']]);
});
test('300 MW are not 300 GW, dollars are no yuan, and whoever is asked is asked for the number with its unit',()=>{
  // Whoever copies the passage as it stands has not shown it either.
  for(const [text,words,asked] of [['一期 300 MW','一期 300 GW','300 GW'],['储能 1.2 GWh','储能 1.2 TWh','1.2 TWh'],['带宽 2.0 TB/s','带宽 2.0 GB/s','2.0 GB/s'],['跑到 40 PFLOPS','跑到 40 EFLOPS','40 EFLOPS'],['收入 356 亿美元','收入 356 亿元','356 亿元'],['拨款 3 亿美元','拨款 3 亿日元','3 亿日元'],['fiscal 2026 revenue rose','2026 年收入上升','2026 年'],['2026 财年收入上升','2026 年收入上升','2026 年'],
    ['FY2025 收入持平','2025 年收入持平','2025 年'],['备用 50 千瓦','备用 50 兆瓦','50 兆瓦'],['a $3 billion loan','贷款 30 亿元','30 亿元'],['每盘 64 GB','每盘 64 TB','64 TB'],['costs €5bn','花了 50 亿美元','50 亿美元'],['光缆 800 Gbps','光缆 800 Tbps','800 Tbps'],['a $3 billion loan','a $3 million loan','$3 million'],['少了 5 万箱','少了 5 亿箱','5 亿箱'],['卖了 40 亿元','卖了 40 万元','40 万元'],
    ['存 16 Gb','存 16 GB','16 GB'],['5 吨','5 台','5 台'],['跌了 5%','涨了 5%','增加 5%'],['增长 5%','-5%','-5%'],['利润率 5%','利润率 -5%','-5%'],['盈利 30 亿元','亏损 30 亿元','减少 30 亿元'],['收入 2026 年上升','2026 财年收入上升','2026 财年']] as const){
    assert.deepEqual(missing(words,text),asked?[asked]:[],`${words} in ${text}`);if(asked)assert.equal(maySay(asked.replace(/^(?:增加|减少) /u,sign=>sign.startsWith('增')?'增加 ':'减少 '),text,{text,publishedAt:OUT}),asked==='-5%'&&text==='利润率 5%',`${asked} by ${text}`);}
  const cell=(text:string)=>claim('',{amounts:[text]});assert.deepEqual([missing(cell('US$3 billion'),'30 亿美元'),missing(cell('US$3 billion'),'30 亿元'),missing(cell('-5%'),'下降 5%'),missing(cell('-30亿元'),'盈利 30 亿元'),missing(cell('300 MW'),'30 万千瓦')],[[],['US$3 billion'],[],['-30亿元'],[]]);
});
test('the same number in another measure is the same number, where a program only has to move the point or know a name',()=>{
  for(const [words,...texts] of [['120 万千瓦','1.2 GW','1,200 兆瓦','1.2 吉瓦','1.2 gigawatts','1200-megawatt','1200 mw'],['12 亿千瓦时','1.2 TWh','12 亿度电','12 亿度'],['16 GB','16GB','0.016 TB','16 gigabytes','160 亿字节'],['80 PFLOPS','80 petaflops','0.08 EFLOPS','80 PFLOP/s'],['30 亿美元','US$3bn','30 亿美金','3 billion dollars','USD 3bn','$3 billion'],['50 亿元','¥5 billion','RMB 5bn','人民币 50 亿'],['50 亿日元','¥5 billion','5 billion yen'],
    ['300 万吨','3 million tonnes','3 million metric tons'],['5 公里','5 km','5,000 米'],['3 纳米','3 nm','3nm'],['850 公斤','850 kg','0.85 吨'],['3 公顷','3 万平方米'],['0.5 个百分点','50 个基点','50bp','50 basis points'],['10%','ten percent','a tenth of it'],['120 万用户','1.2m users'],['下降 5%','-5%','a 5% decline','fell by about 5%','跌幅 5%','负增长 5%'],['增长 5%','+5%','up 5%','5% growth','涨幅为 5%'],['亏 3 亿元','a loss of 3 亿元','亏损约 3 亿元']] as const)
    for(const text of texts)assert.deepEqual(missing(words,text),[],`${words} in ${text}`);
  // What says nothing of its unit, or of which way, speaks against nothing: a table writes that once, above.
  for(const [words,text] of [['300 GW','300'],['356 亿元','356 亿'],['涨 5%','5%'],['5 MW','5 MW 的机房，12m wide'],['减亏 3 亿元','增 3 亿元'],['降到 5%','升至 5%'],['至少 5 台','多了 5 台'],['GPT-4','GPT-4'],['3 千卡','3,000 张卡'],['300 V','300 v']] as const)assert.deepEqual(missing(words,text),[],`${words} in ${text}`);
  for(const [text,...not] of [['5 B','5 B'],['5 EV cars','5'],['12m wide','12'],['5w 台','5']] as const)assert.deepEqual(numbersIn(text).map(({unit,value})=>[unit,value]),[[null,text==='5 B'?5:Number(not[0].replace(/\D/gu,''))]],text);
});
test('the number of an item, a note, a picture or an hour is no number to anything else',()=>{
  for(const text of ['3. 工期没定','一、概况\n3、工期没定','（3）工期没定','没定。3. 再说','见[3]','见【3】','见图 3','见表 3','见附件 3','see Figure 3','Table 3 shows','15:03','下午 3 点半','三点二十分','3 p.m.','用 3G 网'])assert.deepEqual([missing('来了 3 台',text),numbersIn(text)],[['3 台'],[]],text);
  for(const text of ['3.5 台','3 台','一共 3，','发表 3 篇','代表 3 家','关注 3 点','table 3 million'])assert.equal(numbersIn(text).length,1,text);
  assert.deepEqual([missing('见图 3','见图 3'),missing('见图 3','来了 3 台'),missing('15:30 停的','15：30 停的'),missing('15:30 停的','15:20 停的')],[[],['图 3'],[],['15:30']],'and in a claim it has to be there as it is written');
});
test('what was wrongly refused though it was copied rightly: both the program and whoever is asked know it now',()=>{
  for(const [text,words] of [['revenue in FY26 was flat','2026 财年收入持平'],['1Q26 出货持平','2026 年第一季度出货持平'],['26Q1 出货持平','2026 年第一季度出货持平'],['1H25 出货持平','2025 年上半年出货持平'],['2025 年 1 至 9 月进了 40 船','2025 年前三季度进了 40 船'],['2025 年前三季度进了 40 船','2025 年 1 至 9 月进了 40 船'],['opens in the second half of this year','2026 年下半年开工'],['signed on 03/12/2026','2026 年 3 月 12 日签的'],['日期 20260312','2026 年 3 月 12 日签的'],
    ['装机 1.2 GW','装机 120 万千瓦'],['装机 120 万千瓦','装机 1.2 GW'],['利率降了 50 个基点','利率降了 0.5 个百分点'],['rates fell 25 basis points','利率降了 0.25 个百分点'],['1.2m users signed up','有 120 万用户']] as const)assert.deepEqual(missing(words,text),[],`${words} in ${text}`);
  for(const [said,text] of [['2026 财年','in FY26'],['2026 财年第一季度','Q1 FY2026'],['2026 年第一季度','1Q26 出货'],['2025 年前三季度','2025 年 1 至 9 月'],['2026 年下半年','the second half of this year'],['2026 年 12 月 3 日','on 03/12/2026'],['120 万千瓦','装机 1.2 GW'],['0.5 个百分点','50 个基点'],['35.6 亿美元','in $ millions. Port 3,560'],['356 亿元','单位：亿元。港口 356'],['数百亿','tens of billions of yuan'],['一半','占比过半'],['两家','both of them']] as const)assert.equal(maySay(said,text,{text,publishedAt:OUT}),true,`${said} by ${text}`);
});
test('what a program can work out it does not leave to whoever is asked: four ways to copy just anything',()=>{
  const lengths=[['三年','12 个月就到'],['三年','等了 2 天'],['三年','停了 48 小时'],['36 个月','要等两年'],['两年','等了 18 个月'],['5 天','等三周'],['6 个月','等三个季度']],rounded=[['10 亿','用了 14.9 亿'],['100','来了 149 台'],['1 亿','用了 1.4 亿'],['5 万','来了 5.4 万'],['20%','占 24%'],['1000','来了 1,300 台'],['2 倍','涨到 2.4 倍'],['97%','翻了一番']],
    silent=[['356 亿','数据中心收入'],['93%','收入同比增长'],['三年','新吊机要等'],['120','来了不少'],['三家','来了不少'],['1.5 倍','涨了很多'],['2 倍','涨了很多'],['十几家','来了不少'],['2026 年 3 月 5 日','公司公布规则'],['2025 年','收入上升'],['2026 年第一季度','收入上升'],['年底','公司公布规则']],sizes=[['5','来了 5000 台'],['5 万','来了 5 台'],['1.3 倍','少了 30%'],['0.7 倍','多了 30%'],['5 亿','用了 5 元'],['300','来了 30 万台']];
  for(const [said,quote] of [...lengths,...rounded,...silent,...sizes] as [string,string][])assert.equal(maySay(said,quote,{text:quote,publishedAt:OUT}),false,`${said} by ${quote}`);
  for(const [said,quote,may] of [['24 个月','两年',true],['两年','104 周',true],['18 个月','等一年半',true],['12 个月','a year',true],['半年','6 个月',true],['一年半','18 个月',true],['一半','48%',true],['十几家','12 家',true],['十几家','30 家',false],['三十多','36 家',true],['三十多','46 家',false],['5 万多','53,000 箱',true],['两三百','230 家',true],['两三百','530 家',false],['几十万','30 万箱',true],['50%','占一半',true],['48%','占一半',false],['两倍','翻了一番',true],['100%','翻了一番',true],['3 倍','翻了一番',false],['15 家','十几家',false]] as [string,string,boolean][])
    assert.equal(maySay(said,quote,{text:quote,publishedAt:OUT}),may,`${said} by ${quote}`);
  // Sizes count where the passage writes them, and nothing is won by leaving out what comes after the number.
  const table='单位：万箱。东港 5，西港 300 MW，等了 18 个月，下降 5%';
  for(const [said,quote,may] of [['5 万箱','东港 5',true],['5 亿箱','东港 5',false],['300 GW','西港 300',false],['300 MW','西港 300',true],['18 天','等了 18',false],['增加 5%','5%',false],['减少 5%','5%',true],['5 万箱','不在里面 5',false]] as [string,string,boolean][])assert.equal(maySay(said,quote,{text:table,publishedAt:OUT}),may,`${said} by ${quote}, cut out of a line`);
  // A day that has to be worked out: yesterday is no day of last year, and what somebody still waits for is not over.
  for(const [said,quote,may] of [['2026-05-01','昨天停的',true],['2025-05-01','昨天停的',false],['2026-04-29','上周三停的',true],['2026-01-10','上周三停的',false],['2027 年 11 月','还要等 18 个月',true],['2025-03-05','还要等 18 个月',false],['2024-11-02','18 个月前停的',true],['2027-11-02','18 个月前停的',false],['2026 年 12 月','年底完工',true],['2026 年 3 月','年底完工',false],['2026 年第一季度','上季度停的',true],['2026 年','fiscal 2026 revenue',false],['2026 财年','2026 年收入',false]] as [string,string,boolean][])
    assert.equal(maySay(said,quote,{text:quote,publishedAt:OUT}),may,`${said} by ${quote}`);
  assert.equal(maySay('2023-03-07','两天后复工',{text:'2023 年 3 月 5 日停的，两天后复工',publishedAt:OUT}),true,'counted from another day of the passage');
});
test('other ways of writing it that turned up in made-up lines nobody had looked at before',()=>{
  for(const [text,words] of [['毛利率环比 -1.2pct','毛利率环比降 1.2 个百分点'],['市占率约 1/3','占三分之一'],['前五大客户占 71%','前五名客户占 71%'],['its third plant','第三座厂'],['Phase II','二期'],['Phase IV','第四期'],['每股 12 cents','每股 0.12 美元'],['每度电 5 分钱','每度 0.05 元'],['a 12-percent increase','涨了 12%'],['Canada: $2 billion','20 亿加元'],['港幣 20 億元','20 亿港元'],['third quarter','三季度']] as const)assert.deepEqual(missing(words,text),[],`${words} in ${text}`);
  for(const [text,words] of [['3/2 的比分','占三分之二'],['1/3/2026','占三分之一'],['Phase II','三期'],['its third plant','第四座厂'],['5 分钱','5 元'],['C$2 billion','20 亿美元']] as const)assert.notDeepEqual(missing(words,text),[],`${words} in ${text}`);
  for(const [said,quote,may] of [['十年','a decade ago',true],['二十年','two decades ago',true],['二十年','a decade ago',false],['三个季度','for a third straight quarter',true],['三个季度','连续第三个季度',true],['四个季度','连续第三个季度',false],['60%','three in five firms',true],['60%','3 out of 5 firms',true],['40%','three in five firms',false],['2026 财年','截至 2026 年 3 月 31 日止年度',true],['2027 财年','截至 2026 年 3 月 31 日止年度',false],['2026 财年','2026 年 3 月',false],
    ['去年','同比下滑',true],['去年','sales were flat YoY',true],['今年','同比下滑',false],['2025 年','同比下滑',true],['2024 年','同比下滑',false],['2025-05-02','同比下滑',false],['2025 年第一季度','一季度同比下滑',true],['2025 年第二季度','一季度同比下滑',false]] as [string,string,boolean][])assert.equal(maySay(said,quote,{text:quote,publishedAt:OUT}),may,`${said} by ${quote}`);
});
/** The blocks of 2025 that have a name, with their months. */
const BLOCKS:readonly [string,number,number][]=[['2025 年',1,12],['2025 年上半年',1,6],['2025 年下半年',7,12],['2025 年前三季度',1,9],['2025 年 1 至 5 月',1,5],...[1,2,3,4].map(quarter=>[`2025 年第${'一二三四'[quarter-1]}季度`,quarter*3-2,quarter*3] as [string,number,number]),...[1,2,5,9,12].map(month=>[`2025 年 ${month} 月`,month,month] as [string,number,number])];
const iso=(month:number,day:number)=>new Date(Date.UTC(2025,month-1,day)).toISOString().slice(0,10),later=(from:string,days:number)=>new Date(Date.parse(from)+days*86_400_000).toISOString().slice(0,10);
test('so many months to the last day of one are the block of the year that they make up, and no other',()=>{
  const NAMES=['January','February','March','April','May','June','July','August','September','October','November','December'];
  for(const [months,zh,en] of [[3,'三','three'],[6,'六','six'],[9,'九','nine'],[12,'十二','twelve']] as const)for(let end=1;end<=12;end++){
    const last=Number(iso(end+1,0).slice(8)),from=end-months+1;
    for(const text of [`the ${en} months ended ${NAMES[end-1]} ${last}, 2025`,`${months} months ending ${NAMES[end-1]} ${last}, 2025`,`2025 年 ${end} 月 ${last} 日止${zh}个月`])for(const [name,first,to] of BLOCKS){
      // In words the last day alone is enough for whatever it lies in, and in a cell it is not. Of a year that is none of the calendar it says no more than its month.
      const there=first===from&&to===end,books=months===12&&end<12;assert.equal(missing(name,text).length===0,there||first<=end&&end<=to&&!/前三|至/u.test(name)&&(!books||first===to),`${name} in ${text}`);
      assert.equal(notFound({words:[],amounts:[],due:null,spans:[{from:iso(first,1),to:iso(to+1,0)}]},[{text,publishedAt:OUT}]).length===0,there,`the days of ${name} in ${text}`);}}
  // The days of a block, and its name.
  for(const [name,first,to] of BLOCKS)for(const [other,a,b] of BLOCKS)assert.equal(notFound({words:[],amounts:[],due:null,spans:[{from:iso(first,1),to:iso(to+1,0)}]},[{text:`${other}停了`,publishedAt:OUT}]).length===0,first===a&&to===b||/至/u.test(other)&&first===to&&[a,b].includes(first),`the days of ${name} in ${other}`);
  assert.deepEqual([[iso(1,1),iso(6,0)],[iso(1,1),iso(5,30)],[iso(2,1),iso(6,0)],['2024-01-01',iso(6,0)]].map(([from,to])=>notFound({words:[],amounts:[],due:null,spans:[{from:from!,to:to!}]},[{text:'没写',publishedAt:OUT}])),[['2025 年 1 至 5 月'],['2025-01-01','2025-05-30'],['2025-02-01','2025-05-31'],['2024-01-01','2025-05-31']]);
});
test('a day that somebody counts to is as near as the words say, to the day',()=>{
  for(const [name,first,to] of [...BLOCKS,['2025-03-05',3,3] as [string,number,number]]){const [from,end]=name==='2025-03-05'?[name,name]:[iso(first,1),iso(to+1,0)];
    for(const [quote,back,ahead] of [['昨天停的',14,0],['明天开工',0,14],['当天停的',14,14],['上个月停的',62,62],['上季度停的',190,190],['20 天前停的',36,0],['再等 20 天',0,36],['a week later',21,21],['30 days later',47,47]] as const)
      for(const [out,may] of [[later(from,-ahead-1),false],[later(from,-ahead),true],[later(end,back),true],[later(end,back+1),false]] as const)assert.equal(maySay(name,quote,{text:quote,publishedAt:out}),may,`${name} by ${quote}, out on ${out}`);}
});
test('a month without a year is the nearest one, and none when it is too far to tell',()=>{
  for(const [text,out,year] of [['9 月 29 日','2026-05-02',2026],['9 月 30 日','2026-05-02',null],['12 月 3 日','2026-05-02',2025],['12 月 2 日','2026-05-02',null],['1 月 5 日','2025-12-30',2026],['9 月','2026-05-02',2026],['10 月','2026-05-02',null],['12 月','2026-05-02',2025],['11 月','2026-05-02',null],['第三季度','2026-03-18',2026],['第三季度','2026-03-17',null],['第三季度','2027-01-12',2026],['第三季度','2027-01-13',null],
    ['第一季度','2025-09-18',2026],['第一季度','2025-09-17',null],['上半年','2025-11-02',2026],['上半年','2025-11-01',null],['上半年','2026-08-29',2026],['上半年','2026-08-30',null],['下半年','2026-05-04',2026],['下半年','2026-05-03',null],['下半年','2027-02-28',2026],['下半年','2027-03-01',null],['前三季度','2026-04-18',2026],['前三季度','2026-04-17',null],['前三季度','2027-02-12',2026],['前三季度','2027-02-13',null]] as [string,string,number|null][])
    assert.deepEqual(readText(`${text}停了`,out).days.map(day=>day.year),[year],`${text}, out on ${out}`);
  // Not where the text speaks of another year, leads to one that nobody can name, or keeps books of its own.
  for(const [text,years] of [['2025 年停了，5 月 3 日复工',[2025,null]],['2026 年停了，5 月 3 日复工',[2026,2026]],['次年停了，5 月 3 日复工',[null,null]],['2025 财年停了，第一季度复工',[2025,null]],['2025 财年停了，5 月 3 日复工',[2025,2026]],['fiscal 2025, and in the first quarter',[2025,null]]] as [string,(number|null)[]][])assert.deepEqual(readText(text,OUT).days.map(day=>day.year),years,text);
  assert.deepEqual([readText('5 月 3 日',null).days[0]!.year,readText('5 月 3 日',OUT,false).days[0]!.year],[null,null]);
});
test('whatever the second of two days leaves out is what the first one said, when it comes after it',()=>{
  for(const [text,days] of [['2025 年 3 月至 5 月','2025.3 2025.5'],['2025 年 11 月至 2 月','2025.11 ?.2'],['2025 年 3 月、3 月','2025.3 2025.3'],['2025 年一季度到三季度','2025q1 2025q3'],['2025 年四季度到一季度','2025q4 ?q1'],['2025 年二季度到一季度','2025q2 ?q1'],['2025 年三季度和四季度','2025q3 2025q4'],['2025 年上半年和下半年','2025h1 2025h2'],['2025 年下半年和上半年','2025h2 ?h1'],['2025 年 3 月停了，5 月复工','2025.3 ?.5'],
    ['2025 年 3 月到三季度','2025.3 ?q3'],['3 月至 5 月','?.3 ?.5'],['5 月 3 日至 8 日','?.5.3 ?.5.8'],['2025 年 5 月 3 日至 8 日','2025.5.3 2025.5.8'],['2025 年 5 月 3 日至 6 月 8 日','2025.5.3 2025.6.8'],['5 月 8 日至 3 日','?.5.8 ?..3'],['5 月 8 日、8 日','?.5.8 ?..8'],['5 月 3 日停了，8 日复工','?.5.3 ?..8'],['5 月至 8 日','?.5 ?..8'],['2025 年 5 月 3 日至 9 月','2025.5.3 ?.9'],['2025 年第一季度至前三季度','2025q1 ?f9'],['次年 3 月至 5 月','!.3 ?.5']] as const)
    assert.equal(readText(text,null,false).days.map(day=>`${day.elsewhere?'!':day.year??'?'}${day.unit==='day'||day.unit==='month'?`.${day.month??''}${day.day?`.${day.day}`:''}`:day.unit==='year'?'':`${day.unit[0]}${day[day.unit]}`}`).join(' '),days,text);
});
test('a span that says its year only at the end says it for both of its ends, and one that runs over New Year began in the year before, where nothing speaks against it',()=>{
  const ends=(text:string,out:string|null=null,guess=true)=>readText(text,out,guess).days.map(({year,quarter,half,month,day,unit})=>`${year??'?'}${unit==='quarter'?`q${quarter}`:unit==='half'?`h${half}`:unit==='year'?'':`.${month}${day?`.${day}`:''}`}`).join(' ');
  for(const [text,days] of [['from January 1 to August 31, 2025','2025.1.1 2025.8.31'],['Jan. 1 through Aug. 31, 2025','2025.1.1 2025.8.31'],['Jan. 1st–Aug. 31st, 2025','2025.1.1 2025.8.31'],['1 January to 31 August 2025','2025.1.1 2025.8.31'],['between January 1 and August 31, 2025','2025.1.1 2025.8.31'],['January 1 to August 2025','2025.1.1 2025.8'],
    ['January to August 2025','2025.1 2025.8'],['from January to August, 2025','2025.1 2025.8'],['Jan-Aug 2025','2025.1 2025.8'],['Between January and August 2025','2025.1 2025.8'],['January until 31 August 2025','2025.1 2025.8.31'],['Q1 to Q3 2025','2025q1 2025q3'],['from the first quarter through the third quarter of 2025','2025q1 2025q3'],['from February to Q3 2025','2025.2 2025q3'],
    ['March 5–8, 2025','2025.3.5 2025.3.8'],['from March 5 to 8, 2025','2025.3.5 2025.3.8'],['moved from April 3 to 10 May 2025','2025.4.3 2025.5.10'],['3 April to May 10, 2025','2025.4.3 2025.5.10'],
    // Either of two years, no span at all, or a year that stands with one of the two only.
    ['March 5 to March 5, 2026','?.3.5 2026.3.5'],['5 月至 2025 年 9 月','?.5 2025.9'],['5 月 1 日至 2025-09-20','?.5.1 2025.9.20'],['on March 5 and May 8, 2025','?.3.5 2025.5.8'],['closed in March and May 2025','?.3 2025.5'],['closed March 3, May 5, 2025','?.3.3 2025.5.5'],['on December 5 — January 2026 was quiet','?.12.5 2026.1'],['March 5 - May 2025 in review','?.3.5 2025.5'],['December 5 - January 2026 in review','?.12.5 2026.1'],['Issue 5 - 8 May 2025','2025.5.8'],['cranes rose from 5 to 8 May 2025','2025.5.8'],['Berth 5-8 May 2025','2025.5.8'],['fiscal 2024, and Q1 to Q3 2025','2024 ?q1 2025q3'],
    ['last March to October 2025','?.3 2025.10'],['in March, up to October 2025','?.3 2025.10'],['March 1, 2024 to October 20, 2025','2024.3.1 2025.10.20'],['March 2024 to October 2025','2024.3 2025.10'],['January 1 to August 31','?.1.1 ?.8.31'],['from January to August','?.1 ?.8'],['March 8 to 5, 2025','?.3.8 2025']] as const)assert.equal(ends(text),days,text);
  // One that would run backwards began in the year before, or years before that: only the day the source came out can tell.
  for(const [text,days,longer] of [['November 1 to January 31, 2026','2025.11.1 2026.1.31','?.11.1 2026.1.31'],['1 November to 31 January 2026','2025.11.1 2026.1.31','?.11.1 2026.1.31'],['November to January 2026','2025.11 2026.1','?.11 2026.1'],['between November and January 2026','2025.11 2026.1','?.11 2026.1'],['Q4 to Q1 2026','2025q4 2026q1','?q4 2026q1'],['November 5 to November 4, 2026','2025.11.5 2026.11.4','?.11.5 2026.11.4'],['11 月 1 日至 2026 年 1 月 31 日','2025.11.1 2026.1.31','?.11.1 2026.1.31'],['11 月到 2026 年 1 月','2025.11 2026.1','?.11 2026.1'],['四季度至 2026 年上半年','2025q4 2026h1','?q4 2026h1']] as const){
    for(const out of ['2025-07-20','2025-12-20','2026-02-05','2026-12-05','2028-05-01'])assert.equal(ends(text,out),days,`${text}, out ${out}`);for(const out of ['2024-12-05','2025-03-01',null])assert.equal(ends(text,out),longer,`${text}, out ${out}`);}
  for(const [text,out,days] of [['从 7 月 1 日到 2028 年 6 月 30 日','2026-06-20','?.7.1 2028.6.30'],['服务期从 7 月到 2028 年 6 月','2026-06-20','?.7 2028.6'],['The contract runs from July 1 to June 30, 2028','2026-06-20','?.7.1 2028.6.30'],['The contract runs from July 1 to June 30, 2028','2027-06-20','2027.7.1 2028.6.30'],['11 月到 2027 年 3 月','2025-12-05','?.11 2027.3'],['from July to 2028','2026-06-20','?.7 2028'],['from May 1 to April 30, 2029','2026-06-20','?.5.1 2029.4.30'],['from March to November 2028','2026-02-20','?.3 2028.11'],['from March to November 2028','2028-02-20','2028.3 2028.11'],
    // The year that stands before it is the one meant, where there is one.
    ['2024 年 11 月、12 月至 2026 年 1 月','2026-06-20','2024.11 2024.12 2026.1'],['2024 年签的约，11 月 1 日至 2026 年 1 月 31 日有效','2026-06-20','2024 ?.11.1 2026.1.31'],['2024 年签的约。11 月 1 日至 2026 年 1 月 31 日有效','2026-06-20','2024 2025.11.1 2026.1.31'],['2025 年的展期从 11 月 1 日至 2026 年 1 月 31 日','2026-06-20','2025 2025.11.1 2026.1.31'],
    // A start that lies in the last block says nothing of its year, and is read as any day without one.
    ['港口从 7 月到 2026 年底限流','2026-06-20','2026.7 2026'],['from July through 2026','2026-06-20','2026.7 2026'],['from July to 2026','2026-06-20','2026.7 2026'],['July 15 through 2026','2026-06-20','2026.7.15 2026'],['三季度至 2026 年底','2026-06-20','2026q3 2026'],['9 月至 2026 年下半年末','2026-06-20','2026.9 2026h2'],['August 15 to Q3 2026','2026-06-20','2026.8.15 2026q3'],['7 月到 2026 年底','2025-07-20','?.7 2026']] as const)assert.equal(ends(text,out),days,`${text}, out ${out}`);
  for(const out of ['2024-12-20',OUT,'2026-12-05'])assert.equal(ends('January 1 to August 31, 2025',out),'2025.1.1 2025.8.31',out);
  assert.deepEqual([readText('March 5 to 8, 2025').numbers,readText('5 to 8 March 2025').numbers.map(({value})=>value),readText('January to 30 units').numbers.length],[[],[5],1],'and what may be no day of it stays a number');
  // What a claim may say of it, and what it may not.
  for(const [text,out,right,wrong] of [['港口从 7 月到 2026 年底限流','2026-06-20',['2026 年 7 月','2026 年下半年'],['2025 年 7 月']],['The port will limit traffic from July through 2026','2026-06-20',['2026 年 7 月'],['2025 年 7 月']],['三季度至 2026 年底分批交付','2026-06-20',['2026 年第三季度'],['2025 年第三季度']],['9 月至 2026 年下半年末停航','2026-06-20',['2026 年 9 月'],['2025 年 9 月']],['Closed August 15 to Q3 2026','2026-06-20',['2026 年 8 月 15 日'],['2025 年 8 月 15 日']],
    ['从 7 月 1 日到 2028 年 6 月 30 日','2026-06-20',[],['2027 年 7 月 1 日']],['11 月到 2027 年 3 月停航','2025-12-05',[],['2026 年 11 月']],['Tariffs rise from July to 2028','2026-06-20',[],['2027 年 7 月','2028 年 7 月']],['2024 年 11 月、12 月至 2026 年 1 月停航','2026-06-20',['2024 年 12 月'],['2025 年 12 月']]] as const){
    for(const words of right)assert.deepEqual([missing(words,text,out),maySay(words,text,{text,publishedAt:out})],[[],true],`${words} in ${text}`);for(const words of wrong)assert.equal(missing(words,text,out).length,1,`${words} in ${text}`);}
  // Whoever shows it for a day whose year stays open is believed, as anybody is who copies a day without one.
  for(const [words,text] of [['2026 年 7 月 1 日','从 7 月 1 日到 2028 年 6 月 30 日'],['2026 年 7 月','from July to 2028']] as const)assert.deepEqual([missing(words,text,'2026-06-20').length,maySay(words,text,{text,publishedAt:'2026-06-20'})],[1,true],words);
  // Both the claim and whoever copies the passage have it, by its days, by its months and as so many months of the year.
  for(const text of ['The port turned away 40 ships from January 1 to August 31, 2025.','The port turned away 40 ships (Jan. 1 through Aug. 31, 2025).','Between 1 January and 31 August 2025 the port turned away 40 ships.'])for(const [words,there] of [['2025 年 1 月 1 日至 8 月 31 日',true],['2025 年 1 至 8 月',true],['2025 年前 8 个月',true],['2025 年 1 月到 8 月',true],['2024 年 1 月 1 日',false],['2025 年 1 至 7 月',false],['2025 年 1 月 2 日',false],['2026 年 1 至 8 月',false]] as const){
    assert.equal(missing(words,text,'2026-12-05').length===0,there,`${words} in ${text}`);if(!/日至|月到/u.test(words))assert.equal(maySay(words,text.slice(0,-1),{text,publishedAt:'2026-12-05'}),there,`${words} by ${text}`);}
  const cell=(from:string,to:string,text:string)=>missing(claim('',{spans:[{from,to}]}),text,'2026-02-05');
  assert.deepEqual([cell('2025-01-01','2025-08-31','January 1 to August 31, 2025'),cell('2025-01-01','2025-08-31','January to August 2025'),cell('2025-04-01','2025-06-30','April 1 to June 30, 2025'),cell('2025-01-01','2025-12-31','from January 1 to December 31, 2025'),cell('2025-11-01','2026-01-31','November 1 to January 31, 2026'),cell('2025-01-01','2025-08-31','January 1 to August 30, 2025'),cell('2026-11-01','2026-01-31','November 1 to January 31, 2026')],
    [[],[],[],[],[],['2025 年 1 至 8 月'],['2026-11-01']]);
});
test('a text says of which months and years it speaks only in part, and whether that may be their last day',()=>{
  for(const [text,parts] of [['4 月中旬起限流',[[null,4,false]]],['2026 年 4 月上旬',[[2026,4,false]]],['2026 年四月下旬',[[2026,4,true]]],['4 月初到 9 月底',[[null,4,false],[null,9,true]]],['2025 年底',[[2025,null,true]]],['2025 年中',[[2025,null,false]]],['2025 年春天',[[2025,null,false]]],['4 月第二周',[[null,4,false]]],
    ['since mid-April 2026',[[2026,4,false]]],['in early April',[[null,4,false]]],['until late 2025',[[2025,null,true]]],['by the end of June 2025',[[2025,6,true]]],['late in April',[[null,4,true]]],['in the spring of 2025',[[2025,null,false]]],
    // Half of another word is no part of a year, and to fall is no season. With 美国 behind it 年中 is one.
    ['2025 年初步统计船多',[]],['2025 年初次停航',[]],['2025 年中美航线减班',[]],['2025 年中期业绩',[]],['2025 年中小码头停工',[]],['2025 年中标的吊机',[]],['2025 年中美国航线减班',[[2025,null,false]]],['2025 年中日本航线减班',[[2025,null,false]]],['2025 年初，船多',[[2025,null,false]]],
    ['2025 年中期起限流',[[2025,null,false]]],['到 2025 年中期，船多',[[2025,null,false]]],['2025 年中期以前完工',[[2025,null,false]]],['拖到 2025 年中期',[[2025,null,false]]],['2025 年中期选举',[]],['2025 年中期报告',[]],['2025 年中期前景',[]],['2025 年中期就业',[]],['2025 年中期到期的票据',[]],
    ['volumes will fall in 2025',[]],['prices fall April 2026',[]],['volumes may fall 2025 again',[]],['the fall in 2025 was steep',[]],['in the fall of 2025',[[2025,null,false]]],['Fall 2025 brought fog',[[2025,null,false]]],['since fall 2025',[[2025,null,false]]],['in the autumn of 2025',[[2025,null,false]]],
    ['2025 年中国船多',[]],['2026 年 4 月起限流',[]],['from April 2026',[]],['2026 年 4 月 16 日',[]],['the late ferry left in April 2026',[]]] as const)assert.deepEqual(partsIn(text).map(({year,month,late})=>[year,month,late]),parts,text);
});
test('every way to write a day, a month, a quarter, a half and the first months of a year is that block, and those of somebody’s books are not',()=>{
  const read=(text:string)=>readText(text,OUT).days.map(({year,half,quarter,first,month,day,unit,fiscal,elsewhere})=>[unit,year,half,quarter,first,month,day,fiscal,elsewhere]),ZH=['一','二','三','四','五','六','七','八','九','十','十一','十二'],EN=['January','February','March','April','May','June','July','August','September','October','November','December'],NTH=['first','second','third','fourth'],two=(value:number)=>String(value).padStart(2,'0');
  const is=(texts:readonly string[],unit:string,cells:(number|null)[],fiscal=false)=>{for(const text of texts)assert.deepEqual(read(`说的是 ${text}。`),[[unit,...cells,fiscal,false]],text);};
  is(['2026 年','2026','今年','本年','二〇二六年','2026 年度','this year'],'year',[2026,null,null,null,null,null]);is(['去年','上年','last year'],'year',[2025,null,null,null,null,null]);is(['前年'],'year',[2024,null,null,null,null,null]);is(['明年','next year'],'year',[2027,null,null,null,null,null]);is(['后年'],'year',[2028,null,null,null,null,null]);
  for(const quarter of [1,2,3,4]){const zh=ZH[quarter-1]!,nth=NTH[quarter-1]!,half=quarter>2?2:1,cells=[2026,half,quarter,null,null,null];
    is([`2026 年第${zh}季度`,`2026 年${zh}季度`,`2026 年 ${quarter} 季度`,`2026 年第 ${quarter} 季`,`今年${zh}季度`,`${quarter}Q26`,`${quarter}Q2026`,`${quarter}Q’26`,`26Q${quarter}`,`2026Q${quarter}`,`2026 Q${quarter}`,`Q${quarter}'26`,`Q${quarter} ’26`,`Q${quarter} 2026`,`Q${quarter} of 2026`,`the ${nth} quarter of 2026`,`${nth}-quarter 2026`,`the ${nth} quarter of this year`],'quarter',cells);
    is([`FY26 Q${quarter}`,`FY26Q${quarter}`,`FY2026 ${quarter}Q`,`Q${quarter} FY26`,`${quarter}Q FY2026`,`the ${nth} quarter of fiscal 2026`,`the ${nth} fiscal quarter of FY2026`,`the ${nth} quarter of the fiscal year 2026`,`2026 财年第${zh}季度`,`2026 财年 ${quarter} 季度`,`2026 财年 Q${quarter}`,`2026 财年第${zh}财季`],'quarter',cells,true);is([`fiscal ${nth} quarter`,`fiscal ${nth}-quarter`],'quarter',[null,half,quarter,null,null,null],true);}
  for(const half of [1,2]){const cells=[2026,half,null,null,null,null],zh=half===1?'上':'下',nth=NTH[half-1]!;
    is([`2026 年${zh}半年`,`今年${zh}半年`,`${half}H26`,`${half}H2026`,`26H${half}`,`2026H${half}`,`H${half}'26`,`H${half} 2026`,`H${half} of 2026`,`the ${nth} half of 2026`,`${nth}-half 2026`,`the ${nth} half of this year`],'half',cells);is([`FY26 H${half}`,`FY26 ${half}H`,`H${half} FY26`,`${half}H FY26`,`the ${nth} half of fiscal 2026`,`2026 财年${zh}半年`,`2026 财年${zh}半财年`],'half',cells,true);}
  is(['FY26','FY2026','FY 26','FY’26',"FY'26",'fiscal 2026','fiscal year 2026','fiscal-year 2026','the 2026 fiscal year','2026 财年','26 财年','2026 财政年度','2026 会计年度'],'year',[2026,null,null,null,null,null],true);
  for(let month=1;month<=12;month++){const quarter=Math.ceil(month/3),half=month>6?2:1,zh=ZH[month-1]!,en=EN[month-1]!,short=month===5?'May':month===9?'Sept.':`${en.slice(0,3)}.`,cells=[2026,half,quarter,null,month,null];
    is([`2026 年 ${month} 月`,`2026 年 ${month} 月份`,`2026 年${zh}月`,`二〇二六年${zh}月`,`26 年 ${month} 月`,`今年 ${month} 月`,`2026-${two(month)}`,`2026/${month}`,`${en} 2026`,`${en}, 2026`,`${en} of 2026`,`${short} 2026`,`${en.slice(0,3)} 2026`],'month',cells);
    is(['in','of','since','by','until','from','to','through','during','early','late','mid'].map(word=>`${word} ${en}`),'month',[month>9?month===12?2025:null:2026,half,quarter,null,month,null]);
    for(const day of [5,13,28]){const whole=[2026,half,quarter,null,month,day];is([`2026 年 ${month} 月 ${day} 日`,`2026 年 ${month} 月 ${day} 号`,`2026-${two(month)}-${two(day)}`,`2026/${month}/${day}`,`2026.${month}.${day}`,`2026${two(month)}${two(day)}`,`${en} ${day}, 2026`,`${short} ${day} 2026`,`${en} ${day}th, 2026`,`${day} ${en} 2026`,`${day}th of ${en}, 2026`,`${two(day)}.${two(month)}.2026`,...day>12?[`${day}/${month}/2026`,`${month}/${day}/2026`]:[`${month}/${day}/2026`]],'day',whole);}}
  is(['二〇二六年三月二十一日','2026 年三月二十一日'],'day',[2026,1,1,null,3,21]);is(['2026 年元月'],'month',[2026,1,1,null,1,null]);
  for(const [index,word] of 'two|three|four|five|six|seven|eight|nine|ten|eleven'.split('|').entries()){const months=index+2,half=months===3||months===6?1:null,quarter=months===3?1:null,unit=quarter?'quarter':half?'half':'first',cells=[2026,half,quarter,half?null:months,null,null],zh=ZH[months-1]!;
    is([`2026 年前 ${months} 个月`,`2026 年前${zh}个月`,`今年前${zh}个月`,`2026 年 1 至 ${months} 月`,`2026 年 1-${months} 月`,`2026 年 1 月至 ${months} 月`,`2026 年 1～${months} 月份`,`2026 年一到${zh}月`,`the first ${word} months of 2026`,`the first ${months} months of 2026`,`the first ${word} months of this year`],unit,cells);is([`the first ${word} months of fiscal 2026`,`the first ${word} months of FY26`,`2026 财年前 ${months} 个月`,`2026 财年的前${zh}个月`],unit,cells,true);}
  is(['2026 年前三季度','2026 年前 3 季度','2026 年前三个季度','今年前三季度','the first three quarters of 2026'],'first',[2026,null,null,9,null,null]);is(['2026 财年前三季度','2026 财年前三个季度','2026 财年前 3 财季','the first three quarters of fiscal 2026'],'first',[2026,null,null,9,null,null],true);is(['2026 财年前两季度'],'half',[2026,1,null,null,null,null],true);is(['2026 年前两季度','2026 年前二季度','2026 年前 2 个季度','the first two quarters of 2026'],'half',[2026,1,null,null,null,null]);
  // Words that lead to a day which nobody can name.
  for(const [text,unit] of [['次年','year'],['同年','year'],['当年','year'],['翌年','year'],['次年三月','month'],['last March','month'],['next March','month']] as const)assert.deepEqual(readText(`说的是 ${text}。`,OUT).days.map(day=>[day.unit,day.year,day.elsewhere]),[[unit,null,true]],text);
  for(const none of ['说明年','每年今日','前几年','那以后年年','声明年','证明年','第 2026 号','2026%','2026 台','2026.5','$2026','12026','20261','说 20 日本人','20 日元','20 日均','前三月','头三月','a may day','marching 5'])assert.deepEqual(readText(none,OUT).days.filter(day=>day.unit!=='day'||day.month!==null||/日[本元均]/u.test(none)).map(({said})=>said),[],none);
});
test('the first months of a year are at least two and at most eleven',()=>{for(const [months,unit,first] of [[1,'year',null],[2,'first',2],[3,'quarter',null],[5,'first',5],[6,'half',null],[9,'first',9],[11,'first',11],[12,'year',null]] as const)assert.deepEqual(readText(`2025 年前 ${months} 个月停了`).days.map(day=>[day.unit,day.first,day.half,day.quarter]),[[unit,first,months===3||months===6?1:null,months===3?1:null]],`${months}`);});
test('of a range the first number is as large as the last one, and of the same thing, unless it says so itself',()=>{
  for(const [text,said] of [['3-5 亿元','3 亿元=300000000 5 亿元=500000000'],['3 万至 5 亿元','3 万=30000 5 亿元=500000000'],['3 天至 5 年','3 天=3 5 年=5'],['3 至 5 年','3 年=3 5 年=5'],['3%-5%','3%=0.03 5%=0.05'],['3-5%','3%=0.03 5%=0.05'],['$18-20 billion','$18 billion=18000000000 $20 billion=20000000000'],['$18-20','$18=18 $20=20'],['$18 to 20 台','$18=18 20 台=20'],['$3-€5','$3=3 €5=5'],['三至五亿元','三亿元=300000000 五亿元=500000000'],['三至五百台','三百台=300 五百台=500'],['3 吨至 5 公斤','3 吨=3 5 公斤=5'],
    ['3，5 亿元','3=3 5 亿元=500000000'],['3 到 5 号','3=3 5 号=5'],['3 to 5 km','3 km=3 5 km=5'],['下降 3-5%','3%=0.03- 5%=0.05-'],['下降 3% 至增长 5%','3%=0.03- 5%=0.05+'],['3% 至下降 5%','3%=0.03 5%=0.05-']] as const)
    assert.equal(numbersIn(text).map(({said,value,way})=>`${said}=${value}${way<0?'-':way>0?'+':''}`).join(' '),said,text);
  assert.deepEqual(numbersIn('$18-20').map(({unit})=>unit?.kind),['USD/CAD/AUD/SGD','USD/CAD/AUD/SGD']);assert.deepEqual(numbersIn('$18 to 20 台').map(({unit})=>unit?.kind),['USD/CAD/AUD/SGD',undefined]);
});
test('two thousand of something are no year',()=>{
  for(const [text,days,numbers] of [['用了 2,000 GB',0,1],['用了 2000 公里',0,1],['用了 US$ 2000',0,1],['用了 2000 美元',0,1],['2020 停了',1,0],['2020 台',0,1],['20 日停了，用了 5 GB',1,1],['20260312 GB',1,0]] as const){const read=readText(text);assert.deepEqual([read.days.length,read.numbers.length],[days,numbers],text);}
  for(const [text,days] of [['13 月 5 日','?.5'],['5 月 32 日',''],['5 月 31 日','5.31'],['5 月 0 日',''],['12 月 1 日','12.1'],['1 月 1 日','1.1'],['0 月 1 日','?.1'],['32 日',''],['31 日','?.31']] as const)assert.equal(readText(text).days.map(day=>`${day.month??'?'}.${day.day??'?'}`).join(' '),days,text);
});
test('what a number counts, by the word after it, and what only looks like a number of something',()=>{
  const of=(text:string)=>numbersIn(text).map(item=>item.of);
  for(const [row,is] of [['小时|个小时|小時|钟头|个钟头|hour|hours|hr|hrs','hour'],['年|周年|财年|year|years|yr|yrs|-year','year'],['天|日|个工作日|个交易日|个自然日|day|days','day'],['周|週|个星期|星期|礼拜|week|weeks','week'],['个月|個月|月|month|months','month'],['个季度|季度|季|quarters','quarter'],['号|號|期|届|屆|代','name'],['个|個|家|條|条|份|点|點|秒|倍|座|栋|棟|台|臺|辆|輛|艘|次|位|名|人|块|塊|里|度|级|級|层|層|间|間|项|項|笔|筆|件|单|單|股|票|张|張|页|頁|种|種|类|類|折|岁|歲|所|只|隻|头|頭|段|批|套|组|組|箱|大','thing']] as const)
    for(const word of row.split('|'))assert.deepEqual(of(`有 47${word.startsWith('-')?'':' '}${word}，`),[is],word);
  assert.deepEqual([of('第 47 家'),of('第47'),of('H200 台'),of('A-3'),of('GPT-4'),of('有 47'),of('47 x'),of('47 monthly')],[['name'],['name'],['name'],['name'],['name'],[null],[null],[null]]);
  assert.deepEqual(['5 台','5家','5 个工作日','5 千家','五大','三家'].map(text=>numbersIn(text)[0]!.said),['5 台','5家','5 个工作日','5 千家','五大','三家']);
  for(const none of ['十分重要','万一停了','千万别停','三三两两','七七八八','四处漏水三思而行','一家停了','一一说明','两本'])assert.deepEqual(values(none).filter(value=>none!=='两本'||value!==2),[],none);
  for(const [text,said] of [['十分之一','0.1'],['千万吨','10000000'],['千万台','10000000'],['千万人','10000000'],['千万瓦','10000000'],['三到五台','3 5'],['三至五台','3 5'],['三-五台','3 5'],['三~5 台','3 5'],['1,2345','1 2345'],['3,5','3 5'],['3，5','3 5'],['12,345,678','12345678'],['1，234','1234'],['a,123','123'],['五千瓦','5'],['五千字节','5'],['五千比特','5'],['五兆瓦','5'],['五兆日元','5000000000000'],['五兆韩元','5000000000000'],['五兆美元','5000000000000'],['5 兆台币','5'],['5 兆新台元','5000000000000'],['三点五兆瓦','3.5'],['三点五兆元','3500000000000'],['三点五','3.5'],['二〇一九台','2019'],['3 亿度','300000000']] as const)assert.equal(values(text).join(' '),said,text);
  assert.deepEqual([numbersIn('3 亿度')[0]!.unit?.kind,numbersIn('3 亿度电')[0]!.unit?.kind,numbersIn('30 度')[0]!.unit,numbersIn('30 度电')[0]!.unit?.kind],['Wh','Wh',null,'Wh']);
});
test('which one of a list, a page or a day’s hours is no number, and is there only when the very words are',()=>{
  for(const none of ['3. 港口','(3) 港口','3) 港口','3、港口','停了。3、港口','停了；3) 港口','[3]','[12-15]','[3,5,7]','【3】','图 3','图3-1','图 3.1','表 3','附件 3','注 3','figure 3','fig. 3','Figs. 3','tables 3','chart 3','exhibit 3','notes 3','appendix 3','section 3.2','chapter 3','items 3','page 3','15:30','09:05:30','23:59','3 点钟','三点钟','三点半','3 点 20 分','三点二十分','三点五分','3 pm','11 a.m.','5G','3G','2D','3D']){assert.deepEqual([values(none),readText(none).rough.length],[[],1],none);assert.deepEqual([missing(none,none).length,missing(none,'别的').length],[0,1],none);}
  for(const [text,...is] of [['代表 3',3],['发表 3',3],['外表 3',3],['填表 3',3],['报表 3',3],['列表 3',3],['手表 3',3],['仪表 3',3],['关注 3',3],['投注 3',3],['图 3 台',3],['图 3%',.03],['图 3 万',30_000],['图 1234',1234],['table 3 percent',.03],['table 3%',.03],['item 3 million',3e6],['25:30',25,30],['15:75',15,75],['1:3',1,3],['12:30:75',12,30,75],['115:30',115,30],['3.5 港口',3.5],['来了 3. 又走了',3],['7G',7],['4D',4],['1.5G',1.5],['5Gx',5],['3 点 5 台',3,5]] as readonly (readonly [string,...number[]])[])assert.deepEqual(values(text),is,text);
});
test('every way to say it only roughly is read as rough, and words that hold the same signs are not',()=>{
  for(const text of '十几台|二十几台|三四十家|两三百|三四|几十|幾十|数百|几千万|三十多|30 多|5 万余|5 万餘|百余|两年半|3 个月半|两天半|两周半|3 倍半|两小时半|两小時半|两个半|兩個半|半年|半天|半个月|半月|半小时|半个小时|半小時|半个钟头|一半|过半|過半|大半|翻番|翻了一番|翻了番|翻一倍|翻倍|一倍|哥俩|哥仨|廿五|卅|伍万|叁拾|Ⅲ|①|half|halved|twice|double|doubled|triple|tripled|quadruple|quadrupled|tenfold|twofold|dozens|hundreds|thousands|millions|billions'.split('|'))assert.deepEqual([readText(text).rough.length,missing(text,text).length,missing(text,'没说').length],[1,0,1],text);
  for(const none of '半导体|一一|三思|他俩|她俩|它俩|咱俩|你俩|我俩|两年半导体|behalf|hundred|一四五六七八九十五|halfway'.split('|'))assert.deepEqual(readText(none).rough,[],none);
});
test('which words lead to another day, and which way they lead',()=>{
  const by=(day:number,quote:string)=>maySay(later(OUT,day),quote,{text:quote,publishedAt:OUT}),UNITS=['小时','天','周','星期','个星期','礼拜','个礼拜','个月','季度','个季度','年'],EN=['hour','day','week','month','quarter','year'];
  for(const quote of [...UNITS.map(unit=>`2 ${unit}前`),'2 天之前','2 天以前','前 2 天','头 2 天','頭 2 天','昨天','昨日','前天','yesterday',...EN.flatMap(unit=>['ago','earlier','before'].map(word=>`2 ${unit}s ${word}`)),'two weeks ago','a week ago','an hour ago'])assert.deepEqual([by(0,quote),by(1,quote)],[true,false],quote);
  for(const quote of [...['再','还','還','要','等','未来','今后'].map(word=>`${word} 2 天`),...UNITS.map(unit=>`还要 2 ${unit}`),'明天','明日','tomorrow',...['in','within','for','another','next','take','takes','wait'].map(word=>`${word} 2 days`),...EN.map(unit=>`2 ${unit}s from now`),'for 2 more weeks'])assert.deepEqual([by(0,quote),by(-1,quote)],[true,false],quote);
  for(const quote of ['2 天后','2 天後','2 天内','2 天內','2 天之后','2 天以后','过 2 天','過 2 天','今天','后天','今日','次日','翌日','当日','同日','当天','上周','下周','本周','这周','上星期','上个星期','上个礼拜','周三','周日','星期天','礼拜一','2 days later','2 days after','today','last week','next week','this week','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])assert.deepEqual([by(0,quote),by(-14,quote),by(14,quote),by(-45,quote),by(45,quote)],[true,true,true,false,false],quote);
  for(const quote of ['上个月','下月','last month','this month','next month'])assert.deepEqual([by(-62,quote),by(62,quote),by(-63,quote),by(63,quote)],[true,true,false,false],quote);for(const quote of ['上季度','本季度','last quarter','next quarter'])assert.deepEqual([by(-190,quote),by(190,quote),by(-191,quote),by(191,quote)],[true,true,false,false],quote);
  for(const quote of ['停了 2 天','两天停工','后来停了','day by day','the weekday'])assert.equal(by(0,quote),false,quote);
  for(const [said,quote,is] of [['2026 年第四季度','2026 年底',true],['2026 年第一季度','2026 年底',false],['2026 年下半年','今年年底',true],['2026 年上半年','今年年底',false],['2026 年 3 月 5 日','2026 年初',true],['2026 年 3 月 5 日','2026 年底',false],['2026 年','今年年底',true],['5 日','年底',false],['2026 年 5 月 2 日','5 月初',true],['2026 年 3 月','2026 年 3 月停的，年底复工',true]] as const)assert.equal(maySay(said,quote,{text:quote,publishedAt:OUT}),is,`${said} by ${quote}`);
  // About when: by the months that the word can mean.
  for(const [row,months] of [['年初|early in the year',[1,2,3]],['年中|mid-year',[5,6,7,8]],['年底|年末|late in the year|by the end of the year|by the end of this year',[10,11,12]],['春天|in spring',[2,3,4,5]],['夏季|in summer',[5,6,7,8]],['秋天|in autumn',[8,9,10,11]],['冬天|in winter',[1,2,11,12]]] as const)for(const quote of row.split('|'))for(let month=1;month<=12;month++)assert.equal(maySay(`2026 年 ${month} 月`,quote,{text:quote,publishedAt:OUT}),(months as readonly number[]).includes(month),`${month} by ${quote}`);
});
test('a share of more or less is that many times, and only for what is said in times',()=>{
  const may=(said:string,quote:string)=>maySay(said,quote,{text:quote,publishedAt:OUT});
  for(const [said,quote,is] of [['1.2 倍','多了 20%',true],['1.2 times','多了 20%',true],['1.2','多了 20%',true],['0.2 倍','多了 20%',true],['0.8 倍','多了 20%',false],['0.8 倍','少了 20%',true],['1.2 倍','少了 20%',false],['1.2 倍','差 20%',true],['0.8 倍','差 20%',true],['1.2 台','多了 20%',false],['1.2 天','多了 20%',false],['20%','1.2 倍',false],['3 倍','3 times',true],['three times','3 倍',true],
    ['三分之一','33%',true],['三分之一','33.3%',true],['one third','33%',true],['two thirds','67%',true],['33%','三分之一',true],['34%','三分之一',false],['七分之二','29%',true],['20%','19%',true],['20%','18.9%',false],['24 个月','24 台',false],['两年','两家',false],['2','2 年',true]] as const)assert.equal(may(said,quote),is,`${said} by ${quote}`);
});
test('what is said without a number still says how many: each such word stands for its number, and for no other',()=>{
  const may=(said:string,quote:string)=>maySay(said,quote,{text:quote,publishedAt:OUT}),LENGTH:readonly [string,string,number][]=[['小时','hour',1/24],['天','day',1],['周','week',7],['个月','month',365/12],['个季度','quarter',365/4],['年','year',365]];
  // Lengths of time, in days.
  for(const [zh,en,days] of LENGTH){const as=(count:number)=>`${Number((days*count).toPrecision(6))} 天`,far=(count:number)=>`${Number((days*count*1.2).toPrecision(6))} 天`;if(zh==='天')continue;
    for(const [quote,count] of [[`一${zh}`,1],[`半${zh}`,.5],[`a ${en}`,1],[`one ${en}`,1],[`half a ${en}`,.5],[`half ${en}`,.5],...zh==='年'||zh==='小时'?[[`两${zh}半`,2.5],[`3 ${zh}半`,3.5]] as const:zh==='周'?[]:[[`两${zh.replace(/^个/u,'个半')}`,2.5]] as const] as readonly (readonly [string,number])[])assert.deepEqual([may(as(count),`等了${quote}`),may(far(count),`等了${quote}`)],[true,false],`${as(count)} by ${quote}`);
    for(const [index,word] of ['second','third','fourth'].entries())for(const how of ['straight','consecutive'])assert.deepEqual([may(as(index+2),`for the ${word} ${how} ${en}`),may(far(index+2),`for the ${word} ${how} ${en}`)],[true,false],`${word} ${how} ${en}`);}
  assert.deepEqual([may('10 年','a decade ago'),may('30 年','three decades ago'),may('20 年','three decades ago'),may('5 年','连续第五年'),may('6 年','连续第五年')],[true,true,false,true,false]);
  // Shares and multiples. Whoever says it exactly needs more than words that say it roughly; the other way round is fine.
  for(const [row,exact,near,far] of [['占一半|half of it|halved',['50%','一半','0.5'],['48%','0.52'],['40%','60%','2 倍']],['翻了一番|翻番|翻倍|涨了一倍|doubled|twice as many|twofold',['2 倍','两倍','100%'],['2.05 倍'],['3 倍','50%','1.5 倍']],['tripled|threefold',['3 倍'],['2.9 倍'],['2 倍','4 倍']],['quadrupled|fourfold',['4 倍'],['4.1 倍'],['2 倍','3 倍']],['占比过半|大半|過半',['50%'],['51%','80%'],['40%','2 倍']]] as const)
    for(const words of row.split('|'))for(const [list,by,to] of [[exact,true,true],[near,false,true],[far,false,false]] as const)for(const said of list)assert.deepEqual([may(said,words),may(words,said)],[by,to],`${said} and ${words}`);
  for(const [quote,yes,no] of [['three in five firms',['60%','五分之三'],['50%','三成']],['3 out of 5 firms',['60%'],['40%']],['3 in every 5 firms',['60%'],['40%']],['one in four firms',['25%'],['40%']]] as const)assert.deepEqual([...yes,...no].map(said=>may(said,quote)),[...yes.map(()=>true),...no.map(()=>false)],quote);
  // Roughly how many.
  for(const [row,yes,no] of [['十几家',['11 家','15 家','19 家'],['10 家','20 家','30 家']],['二十几家',['22 家','29 家'],['20 家','30 家']],['十几万家',['12 万家'],['12 家','20 万家']],['几十家|数十家',['20 家','99 家'],['10 家','100 家']],['几百万家',['300 万家'],['300 家','3000 万家']],['三四十家',['30 家','35 家','40 家'],['29 家','41 家','3 家']],['三四家',['3 家','4 家'],['5 家']],['三十多家',['33 家','39 家'],['29 家','41 家']],['30 多家',['36 家'],['46 家']],['5 万余家',['5.5 万家'],['6.5 万家']],
    ['a couple of plants|双方|二者',['2 家'],['3 家']],['dozens of plants',['24 家','100 家'],['10 家','200 家']],['hundreds of plants',['300 家'],['50 家','3000 家']],['thousands of plants',['3000 家'],['300 家']],['tens of thousands of plants',['3 万家'],['3000 家','30 万家']],['hundreds of millions',['3 亿'],['3000 万']],['tens of billions',['300 亿'],['3 亿']],['hundreds of thousands',['30 万'],['3 万']],['thousands of millions',['30 亿'],['3 亿']]] as const)
    for(const words of row.split('|'))assert.deepEqual([...yes,...no].map(quote=>may(words,quote)),[...yes.map(()=>true),...no.map(()=>false)],words);
  assert.deepEqual([may('15 家','十几家'),may('35 家','三四十家'),may('30 家','三十多家'),may('两家','both plants'),may('2','a pair of plants'),may('3 家','both plants')],[false,false,true,true,true,false]);
  assert.deepEqual([may('十几家','二三十家'),may('二十几家','二三十家'),may('数百家','hundreds of plants'),may('几千家','hundreds of plants'),may('一年半','18 个月'),may('一年半','两年'),may('一半','half of it'),may('一半','两家')],[false,true,true,false,true,false,true,false]);
});
test('a size above a column counts only where the passage writes it',()=>{
  for(const [row,size] of [['千元|thousands of yuan|in thousands|$k|$\'000',1e3],['万元|萬元',1e4],['百万元|百萬元|$ millions|in million|$ mn|$ mm|$m',1e6],['千万元',1e7],['亿元|億元',1e8],['十亿元|$ billions|in billion|$ bn',1e9],['万亿元|$ trillions|in trillion|$ tn',1e12]] as const)for(const head of row.split('|')){
    const text=`单位：${head}。东港 7`;assert.equal(maySay(`${7*size}`,'东港 7',{text,publishedAt:OUT}),true,`${7*size} under ${head}`);assert.equal(maySay(`${7*size*1000}`,'东港 7',{text,publishedAt:OUT}),false,`${7*size*1000} under ${head}`);}
  for(const head of ['千瓦','千米','千克','千字节','千赫'])assert.equal(maySay('7000','东港 7',{text:`单位：${head}。东港 7`,publishedAt:OUT}),false,head);
});
test('a quote is read as fast as a passage, however long the row of signs',{timeout:20_000},()=>{
  for(const sign of ['一','千','1 ','三三','两年','a ','2026 年 ','3 月'])for(const said of ['2026-05-02','5 万箱','十几家'])maySay(said,sign.repeat(Math.ceil(20_000/sign.length)),{text:sign.repeat(Math.ceil(40_000/sign.length)),publishedAt:OUT});
});
test('a quote with other numbers in it says something else',()=>{
  for(const [said,quote,may] of [['两年','要等 2 年才到货',true],['两年','要等三年才到货',false],['两年','要等很久',false],['两年','2024 年签的，等了 24 个月',true],['24 个月','两年',true],['48 小时','两天',true],['两年','等了三年，每 6 个月查一次',false],['两年','等了三个月',false],['近 5 万','49,870 箱',true],['5 万','56,000 箱',false],['5 万','52,000 箱',true],['47','停了五天',false],['两年','来了五台',false],['12%','12.3%',true],['12%','12.7%',false],['12.3%','12%',false],
    ['100 MW','0.1 GW',true],['0.1 GW','100 MW',true],['100 MW','1 GW',false],['100','0.1 GW',false],['5','5 千箱',false],['1.2','多了 20%',true],['0.8','少了 20%',true],['1.3','多了 20%',false],['三分之一','33%',true],['one-third','33%',true],['三分之一','30%',false],['三分之一','40%',false],['三家','2024 年甲、乙、丙签了',true],['三家','2024 年四家签了',false],
    ['2026 年第一季度','前三个月',true],['3','三至五年',true],['5 万','少了 5 箱',false],['5 万','少了 5 亿箱',false],['5 万','少了 50,000 箱',true],['50%','少了一半',true],['50%','从 40 到 20',false],['200','用的是 H200',true],['200','用的是 1200 台',false],['5','15 台',false],['5','5.5 台',false],
    ['五台','五十台',false],['30','30 多家，5 条线',true],['十几家','12 家',true],['年底','12 月完工',true],['一半','50%',true],['三思','三思而行，等了 5 天',true],['two','the network lost 5',false],['two','2 plants',true],
    ['2026-05-02','上周三停的',true],['2026-05-02','三天前停的 5 台',true],['2028-05-02','再等两年',true],['2028-05-02','will take two years',true],['2026-05-02','停了两天',false],['2026-05-02','停了',false],['2026-05-02','5 月 2 日停的',true],['2026-05-02','5 月 3 日停的',false],['2026-05-02','5 月停的',false],['2026-05-02','5 月初停的',true],['2026-05-02','4 月底停的',false],
    ['2026 年','去年停的',false],['2025 年','去年停的',true],['2026 年第二季度','二季度停的',true],['2026 年第二季度','2025 年二季度停的',false],['2026 年第二季度','三季度停的',false],['5 日','停了 5 天',true]] as const)
    assert.equal(maySay(said,quote,{text:quote,publishedAt:OUT}),may,`${said} by ${quote}`);
  assert.equal(maySay('2026 年','去年停的',{text:'去年停的',publishedAt:null}),true,'nobody knows which year that was, but whoever has read it');
});
test('words without a number stand only for so many as somebody can count in them by name',()=>{
  const may=(said:string,quote:string,text=quote)=>maySay(said,quote,{text,publishedAt:OUT});
  for(const [said,quote,is] of [['三家','北港、东港和南港停了',true],['三家','北港和东港停了',false],['四家','北港和东港停了',false],['两家','北港和东港停了',true],['两家','北港停了',false],['3','北港、东港和南港停了',true],['10 家','甲、乙、丙停了',true],['11 家','甲、乙、丙、丁、戊、己、庚、辛、壬、癸和子停了',false],
    ['3.5 家','甲、乙、丙、丁停了',false],['三天','北港、东港和南港停了',false],['3 吨','北港、东港和南港停了',false],['3 倍','北港、东港和南港停了',false],['3%','北港、东港和南港停了',false],['三家','North, East and South stopped',true],['0 家','北港停了',false],['0 家','北港、东港和南港停了',false],['0 家','没有一家停',true],['0 家','无一停工',true],['0','no port stopped',true],['0','the north port stopped',false],['0 吨','没有一家停',false],['1 家','北港停了',true],['三家','甲、乙和丙共 5 家停了',false],['三家','甲、乙和丙停了一半',false],['三家','甲、乙和丙等十几家停了',false],['三家','甲、乙和丙的 5G 停了',true]] as const)assert.equal(may(said,quote),is,`${said} by ${quote}`);
});
test('what is said roughly is shown by as many, said roughly or not, and never by words alone',()=>{
  const may=(said:string,quote:string,text=quote)=>maySay(said,quote,{text,publishedAt:OUT});
  for(const [said,quote,is] of [['十几家','12 家停了',true],['十几家','20 家停了',false],['十几家','十几家停了',true],['十几家','几十家停了',false],['十几家','二十几家停了',false],['一半','48%',true],['一半','过半',true],['一半','十几家',false],['一半','60%',false],['两年半','30 个月',true],['两年半','两年半',true],['两年半','三十个月',true],['两年半','三年半',false],['两年半','十几个月',false],['半年','6 个月',true],['半年','两个季度',true],['半年','半年',true],['半年','半天',false],['半年','过半',false],['十几家','两年半',false],['十几家','多家停了',false],['几十台','30 台',true],['几十台','300 台',false],
    ['不久','停了 3 天',true],['不久','停了十几天',true],['不久','停于 3 月',true],['不久','上周停的',true],['不久','今年年底',true],['不久','图 3 里的',true],['不久','北港停了',false]] as const)assert.equal(may(said,quote),is,`${said} by ${quote}`);
});
test('said roughly, the very words are there only where no larger number ends in them',()=>{
  for(const [said,text,there] of [['十几家','二十几家停了',false],['十几家','停了十几家',true],['十几家','二十几家停了，又停了十几家',true],['几十台','坏了几十台',true],['百余人','三百余人',false],['百余人','来了百余人',true],['三十多','一百三十多',false],['三十多','130 和三十多',true],['两年半','十两年半',false],['一半','占一半',true],['半年','两个半年',true]] as const)assert.deepEqual(missing(said,text).length,there?0:1,`${said} in ${text}`);
});
test('a day of the year before is meant where a text compares with it, and only as large as it says',()=>{
  const may=(said:string,quote:string,text=quote,publishedAt:string|null=OUT)=>maySay(said,quote,{text,publishedAt});
  for(const [said,quote,text,is] of [['2025 年','同比增长','同比增长 5%',true],['2024 年','同比增长','同比增长 5%',false],['2024 年','同比增长','2025 年同比增长 5%',true],['2025 年第三季度','同比增长','2026 年第三季度同比增长 5%',true],['2025 年第二季度','同比增长','2026 年第三季度同比增长 5%',false],['2025 年第三季度','同比增长','同比增长 5%',false],['2025 年 3 月 5 日','同比增长','2026 年 3 月 5 日同比增长',false],['去年','同比增长','同比增长 5%',true],['上年','同比增长','同比增长 5%',true],['今年','同比增长','同比增长 5%',false],['2025 年','增长','增长 5%',false]] as const)assert.equal(may(said,quote,text),is,`${said} by ${quote} in ${text}`);
  assert.deepEqual([may('2025 年','同比增长','同比增长 5%',null),may('去年','同比增长','同比增长 5%',null)],[false,true]);
});
test('a day that is led to is counted from any day that the passage names, and by the longest time it says',()=>{
  const may=(said:string,quote:string,text=quote,publishedAt:string|null=OUT)=>maySay(said,quote,{text,publishedAt});
  for(const [said,quote,text,is] of [['2026 年 3 月 8 日','3 天后复工','2026 年 3 月 5 日停工，3 天后复工',true],['2026 年 3 月 30 日','3 天后复工','2026 年 3 月 5 日停工，3 天后复工',false],['2026 年 3 月 8 日','3 天后复工','停工，3 天后复工',false],['2026 年 3 月 1 日','3 天后复工','2026 年 3 月 5 日停工，3 天后复工',true],['2026 年 3 月 1 日','还要 3 天','2026 年 3 月 5 日说，还要 3 天',false],['2026 年 3 月 8 日','3 天前','2026 年 3 月 5 日说，3 天前停的',false],['2026 年 3 月 2 日','3 天前','2026 年 3 月 5 日说，3 天前停的',true],
    ['2026 年 7 月 1 日','两个月后复工','两个月后复工',true],['2026 年 11 月 1 日','两个月后复工','两个月后复工',false],['2026 年 5 月 30 日','十几天后复工','十几天后复工',true],['2026 年 9 月 30 日','十几天后复工','十几天后复工',false],['2026 财年','3 天后复工','3 天后复工',false]] as const)assert.equal(may(said,quote,text),is,`${said} by ${quote} in ${text}`);
  assert.equal(may('2026 年 3 月 8 日','3 天后复工','停工，3 天后复工',null),true);
});
test('of a day the same cells must say the same, and one that somebody’s books call so may be named by its last day',()=>{
  const may=(said:string,quote:string,text=quote,publishedAt:string|null=OUT)=>maySay(said,quote,{text,publishedAt});
  for(const [said,quote,is] of [['2026 年 3 月','2026 年 3 月 5 日',true],['2026 年 3 月 5 日','2026 年 3 月',false],['2026 年 3 月','2026 年',false],['2026 年 3 月','3 月',true],['2026 年 3 月','4 月',false],['3 月','2026 年 3 月',true],['2026 年','今年',true],['2026 年第一季度','2026 年 3 月',true],['2026 年第二季度','2026 年 3 月',false],['2026 年','2025 年',false],
    ['2026 财年','2026 财年',true],['2026 财年','2026 年',false],['2026 年','2026 财年',false],['2026 财年','截至 2026 年 3 月 31 日止年度',true],['2026 财年','2026 年 3 月 31 日',false],['2025 财年','截至 2026 年 3 月 31 日止年度',false],['2026 财年','the year ended March 31, 2026',true],['2026 财年第一季度','截至 2026 年 3 月 31 日止年度',false],['2026 年前三季度','2026 年 9 月 30 日止 9 个月',true]] as const)assert.equal(may(said,quote),is,`${said} by ${quote}`);
});
test('a quote is looked for as it is written, and its number is read with all that stands around it',()=>{
  const may=(said:string,quote:string,text:string)=>maySay(said,quote,{text,publishedAt:OUT});
  for(const [said,quote,text,is] of [['300','300','共 300 MW',true],['300 GW','300','共 300 MW',false],['300 MW','300','共 300 MW',true],['12','12','共 1234 台',false],['1234','12','共 1234 台',true],['5 台','来了','来了 5 台',false],['5 台','来了 5','来了 5 台',true],['5 台','5  台','来了 5 台',true],['5 台','没有这句','来了 5 台',false],['5 台','','来了 5 台',false],['5 台','5 台','来了 6 台',true],['5 台','5 台又 5 台','来了 5 台',true]] as const)assert.equal(may(said,quote,text),is,`${said} by ${quote} in ${text}`);
});
test('two ways to say it roughly are held against each other as well',()=>{
  const may=(said:string,quote:string)=>maySay(said,quote,{text:quote,publishedAt:OUT});
  for(const [said,quote,is] of [['半年','half a year',true],['半年','half a month',false],['两年半','两个半月',false],['两个半月','两个月半',true],['两年半','十年半',false],['翻了一番','涨了一倍',true],['翻了一番','twice as many',true],['一半','翻倍',false],['十几家','十多家',true],['十几家','三十多家',false],['十几家','一半',false],['一半','十几家',false],['二三十家','二十多家',true],['二三十家','四五十家',false],['过半','80%',true],['过半','30%',false],['过半','8 家',false],['dozens','几十家',true],['dozens','几百家',false],['半年','十几家',false],['十几家','半年',false]] as const)assert.equal(may(said,quote),is,`${said} by ${quote}`);
  // A cell that begins with a year is that year, and none of somebody's books.
  const cell=(unit:string,text:string)=>missing({words:[],amounts:[unit],spans:[],due:null},text).length;
  assert.deepEqual([cell('2025 年','2025 年停的'),cell('2025 年','2024 年停的'),cell('2025 年','2025 财年停的'),cell('2025 年','2025 年 3 月停的'),cell('80 万箱（占全国 35%）','80 万箱，占 35%'),cell('80 万箱（占全国 35%）','80 万箱'),cell('80 万箱（占全国 35%）','占 35%')],[0,1,1,0,0,1,1]);
});
test('0.38 元 for a kWh are not 0.38 元 for a MWh, and whoever is asked hears for how much of it',()=>{
  for(const [said,text,...asked] of [['0.38 元/千瓦时','0.38 元/兆瓦时','0.38 元/千瓦时'],['每千瓦时 0.38 元','每兆瓦时 0.38 元','0.38 元/千瓦时'],['$40/MWh','$40/kWh','$40/MWh'],['40 美元/兆瓦时','$40 per MWh'],['400 元/兆瓦时','0.4 元/千瓦时'],['0.38 元/度','每千瓦时 0.38 元'],['5 元/千克','5 元/克','5 元/千克'],['5 元/吨','5 元/千瓦','5 元/吨'],['5 元/吨','5 元/箱'],['5 元/吨','5 元'],['5 元','5 元/吨'],['30-40 美元/兆瓦时','30-40 美元/千瓦时','30 美元/兆瓦时','40 美元/兆瓦时']] as const)assert.deepEqual(missing(said,text),asked,`${said} in ${text}`);
  for(const [said,quote,text,is] of [['0.38 元/千瓦时','0.38 元','每兆瓦时 0.38 元',false],['0.38 元/千瓦时','0.38','每千瓦时 0.38 元',true],['0.38 元/千瓦时','0.38','0.38 元/兆瓦时',false],['0.4 元/千瓦时','380 元','380 元/兆瓦时',true],['0.4 元/千瓦时','380 元','380 元/千瓦时',false]] as const)assert.equal(maySay(said,quote,{text,publishedAt:OUT}),is,`${said} by ${quote} in ${text}`);
});
test('元 alone is 人民币 to whoever reads it, so it is not found where a passage names another money, and neither of those for the other',()=>{
  for(const [words,text,asked] of [['营收 3,675 亿元','营收约新台币 3,675 亿元','3675 亿元'],['营收 3,675 亿元','营收新台币约 3,675 亿元','3675 亿元'],['营收 3,675 亿元','营收 3,675 亿元新台币','3675 亿元'],['营收 3,675 亿元','營收 3,675 億元（新臺幣）','3675 亿元'],['营收 9,899 亿元人民币','营收 9,899 亿元新台币','9899 亿元人民币'],['营收 200 亿元人民币','营收 200 亿港元','200 亿元人民币'],
    ['募资 40 亿港元','募资 40 亿元人民币','40 亿港元'],['募资 40 亿元','raised HK$4.0 billion','40 亿元'],['股价 300 元','收报 300 港元','300 元'],['股价 300 元','收于 NT$300','300 元'],['投 100 亿美元','总投资 100 亿令吉','100 亿美元'],['投 100 亿美元','总投资 100 亿迪拉姆','100 亿美元'],['投 100 亿美元','a THB 10 billion plan','100 亿美元'],['投 100 亿令吉','100 亿泰铢','100 亿令吉'],
    ['赚了 3 亿元','赚新台币 3 至 5 亿元','3 亿元'],['赚了 5 元','赚新台币 3 元至 5 元','5 元'],['赚了 3 亿元','赚 3 亿元到 5 亿元新台币','3 亿元']] as const){
    assert.deepEqual(missing(words,text),[asked],`${words} in ${text}`);assert.equal(maySay(asked,text,{text,publishedAt:OUT}),false,`${asked} by ${text}`);}
  // Whose it is may be told more exactly than the passage does; whoever reads both has to say whether that is so.
  for(const [words,text] of [['营收 3,675 亿新台币','营收新台币 3,675 亿元'],['营收新台币 3,675 亿元','营收 3,675 亿元'],['募资 40 亿港元','募资 40 亿元'],['募资 40 亿元','募资 40 亿元'],['募资 40 亿元','募资 40 亿元人民币'],['募资 40 亿元','募资人民币约 40 亿元'],['募资 40 亿元','raised RMB4.0 billion'],['募资 40 亿元','raised ¥4.0 billion'],['汇率 7.1 元','1 港元 7.1 元'],['投 100 亿坡元','S$10 billion'],['投 100 亿令吉','RM10 billion'],['赚了 5 亿元','赚人民币 3 至 5 亿元']] as const)
    assert.deepEqual(missing(words,text),[],`${words} in ${text}`);
  // As a cell writes it, the money before what makes the number larger or after it.
  assert.deepEqual(['新台币3675亿元','3675亿元新台币','NT$367.5 billion','3675亿元','HK$3675亿'].map(amount=>missing({...claim(''),amounts:[amount]},'营收新台币 3,675 亿元').length),[0,0,0,1,1]);
});
test('a single day of a year does not tell of that year where a passage speaks of the years of somebody’s books',()=>{
  for(const [words,text,asked='2026 年'] of [['2026 年营收','fiscal year ended January 25, 2026'],['2026 年营收','2026 财年（截至 2026 年 1 月 25 日）营收'],['2026 年营收','2026 年 2 月 25 日公布：2026 财年营收'],['2026 年营收','FY26 revenue, as told on 2026-02-25'],['2026 年营收','fourth-quarter results for the period ended January 25, 2026, the last of its fiscal year'],
    ['2026 年资本开支','截至 2026 年 3 月 31 日止年度资本开支'],['2026 年资本开支','截至二〇二六年三月三十一日止年度资本开支'],['2026 年资本开支','截至 2026 年 3 月底止财政年度资本开支'],['2026 年资本开支','截至 2026 年 3 月 31 日的会计年度资本开支'],['2026 年营收','for the year ended March 31, 2026'],['2026 年营收','for the year ended 31 March 2026'],['2026 年营收','for the years ending March 2026'],
    ['2026 年第一季度营收','2026 财年第四季度（截至 2026 年 1 月 25 日）营收','2026 年第一季度'],['2026 年上半年营收','2026 财年（截至 2026 年 1 月 25 日）营收','2026 年上半年']] as const)assert.deepEqual(missing(words,text),[asked],`${words} in ${text}`);
  for(const [words,text] of [['2026 年营收','截至 2026 年 12 月 31 日止年度营收'],['2026 年营收','截至二〇二六年十二月三十一日止年度营收'],['2026 年营收','for the fiscal year ended December 31, 2026'],['2026 年营收','for the year ended 31 December 2026'],['2026 年营收','2026 财年营收，2026 年全年也涨了'],['2026 年第一季度营收','2026 财年第四季度，也就是 2026 年第一季度'],['2026 年第一季度营收','2026 财年第四季度，2026 年 1 至 3 月'],
    ['2026 年停产','2026 年 3 月 5 日停产'],['2026 年停产','2026 年 3 月 31 日的年度大会上说停产'],['2026 年 1 月收尾','2026 财年（截至 2026 年 1 月 25 日）'],['2026 年 1 月 25 日收尾','2026 财年（截至 2026 年 1 月 25 日）'],['2026 财年营收','2026 财年（截至 2026 年 1 月 25 日）营收'],['2026 财年营收','2026 财年第一季度营收'],['2026 年营收','for the year ended December 2026'],['2026 年 12 月 31 日','for the year ended December 31, 2026'],['2026 年 12 月 31 日','for the year ended 31 December 2026'],['2026 年 12 月 31 日','截至二〇二六年十二月三十一日止年度']] as const)assert.deepEqual(missing(words,text),[],`${words} in ${text}`);
  // Every word for such a year, and every way to say that one ended.
  for(const word of ['财年','财季','财政年度','会计年度','財政年度','會計年度','fiscal year','FY'])assert.deepEqual(missing('2026 年营收',`本${word}营收涨了，2026 年 2 月 25 日公布`),['2026 年'],word);
  for(const end of ['31 日止年度','31 日止的年度','31 日的年度','底止年度','止年度','31 日止财政年度','31 日止会计年度','31 日止財政年度','31 日止會計年度','31 日止财年'])assert.deepEqual([missing('2026 年营收',`截至 2026 年 3 月${/^\d/u.test(end)?' ':''}${end}营收`),missing('2026 年营收',`截至 2026 年 12 月${/^\d/u.test(end)?' ':''}${end}营收`)],[['2026 年'],[]],end);
  // In any of its passages, and as the number of a cell.
  const twice=(text:string)=>notFound(claim('2026 年营收'),['2026 年 2 月 25 日公布','2026 财年营收',text].map(text=>({text,publishedAt:OUT})));assert.deepEqual([twice('涨了'),twice('2026 年涨了')],[['2026 年'],[]]);
  assert.deepEqual(['2026 财年，2026 年 2 月 25 日','2026 年 2 月 25 日','2026 财年，2026 年'].map(text=>missing({...claim(''),amounts:['2026 年']},text)),[['2026 年'],[],[]]);
  // Whoever is asked may still show the day: something can have happened on it in 2026.
  assert.equal(maySay('2026 年','2026 年 2 月 25 日宣布',{text:'2026 年 2 月 25 日宣布，2026 财年营收涨了',publishedAt:OUT}),true);
});
test('a price for so many tokens is held against the price for one, however many it was said for',()=>{
  for(const [words,text] of [['每百万 token 3 美元','$3 per million tokens'],['每百万 token 3 美元','$3/M tokens'],['每百万 token 3 美元','$3 / MTok'],['每百万 token 3 美元','$3 per 1M input tokens'],['每百万 token 3 美元','$0.003 per 1K tokens'],['每千 token 0.003 美元','$3 per 1,000,000 tokens'],['每 100 万 token 3 美元','$3 per million tokens'],['每千 token 0.0008 元','0.8 元/百万 tokens'],['3 美元/百万 token','每百万 token 的价格是 3 美元'],
    ['每百万输入 token 3 美元','Price per 1M tokens: input $3, output $15'],['每百万 token 输入 3 美元，输出 15 美元','$3/$15 per million tokens'],['每个 token 0.000003 美元','$3 per million tokens'],['每百万 token 耗电 2 千瓦时','2 kWh per million tokens'],['每百万 token 3 美元','按每百万 token 计价。输入 3 美元'],['每百万 token 3 美元','1M tokens cost $3'],['百万 token 3 美元','每百万 token 3 美元']] as const)assert.deepEqual(missing(words,text),[],`${words} in ${text}`);
  for(const [words,text,...asked] of [['每千 token 3 美元','$3 per million tokens','3 美元/千 token'],['每百万 token 3 美元','$3 per 1K tokens','3 美元/百万 token'],['每百万 token 5 美元','$3 per million tokens','5 美元/百万 token'],['每百万 token 3 元','$3 per million tokens','3 元/百万 token'],['每千 token 3 美元','Price for 1M tokens: $3','每千 token'],['每百万 token 3 美元','只要 $3','每百万 token'],
    ['每千 token 的价格，输入 3 美元','per 1M tokens, input $3','每千 token'],['上下文 100 万 token','$3 per million tokens','100 万']] as const)assert.deepEqual(missing(words,text),asked,`${words} in ${text}`);
  // In a cell, with the money in front or behind.
  assert.deepEqual(['3美元/百万 token','$3/M tokens','USD3 per 1M tokens','3美元/千 token','$3 per 1K tokens'].map(amount=>missing({...claim(''),amounts:[amount]},'$3 per million tokens').length),[0,0,0,1,1]);
  for(const [said,quote,may,text=quote] of [['3 美元/千 token','$3 per million tokens',false],['3 美元/千 token','$3 per million tokens',false,'卖给 5 千家，$3 per million tokens'],['3 美元/百万 token','$3 per 1M tokens',true],['5 美元/百万 token','$3 per 1M tokens',false],['每百万 token','per million tokens',true],['每百万 token','for 1M tokens',true],['每千 token','per million tokens',false],['每千 token','$3',false,'per 1K tokens, $3']] as [string,string,boolean,string?][])assert.equal(maySay(said,quote,{text,publishedAt:OUT}),may,`${said} by ${quote}`);
});
