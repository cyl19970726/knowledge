import test from 'node:test';
import assert from 'node:assert/strict';
import {figuresIn,hasAllAmounts,saidInFull,sharedAmounts,strayFigures} from '../src/figures.ts';

/** Every number and every sentence here is made up. */
const read=(text:string)=>figuresIn(text).filter(figure=>!figure.soft).map(({values,unit})=>`${values.join('/')}${unit??''}`).join(' ');

test('a number comes out the same however it is written',()=>{
  const alike:[string,...string[]][]=[
    ['1200000000','12亿','12 亿','1.2 billion','$1.2B','US$1.2bn','十二亿','1,200 million','USD1.2 billion','RMB12亿'],['12000','1万2千','1.2万','一万二千','12,000','12 thousand'],
    ['350000000','3亿5千万','三亿五千万','3.5亿'],['12000000000000','12万亿','十二万亿','$12 trillion'],['30000000','3千万','三千万','30 million'],['1050','一千零五十','1,050'],['12','12','十二艘','12 艘','twelve ferries'],['200','200','两百','two hundred ferries'],['150','one hundred and fifty'],['300000000','3亿','three hundred million'],['2','第二代','第二轮','第二期','2'],
    ['30%','三成','3 成','30%','30％','30 percent','百分之三十','百分之 30','300‰'],['10% 15%','10-15%','10%至15%','10% to 15%'],['90000000000 95000000000','$90-95 billion','900亿到950亿','900-950亿','$90B to $95B'],
    ['2026年','2026年','二〇二六年','FY2026','fy26'],['2026年 5月','2026年5月','2026-05','2026/05','2026.05'],['5月 2026','May 2026','5月，2026'],['2季','Q2','second quarter'],['3季','Q3','第三季度','3季度','the third quarter'],['4季','Q4','fourth-quarter','4th quarter'],['1季','Q1','第一季度','一季度','the first quarter','1st fiscal quarter'],['2026年 1季','2026 年第一季度','1Q26','2026年Q1','2026Q1','2026 Q1','26Q1','Q1 2026','Q1 2026 营收',"Q1'26",'first quarter 2026'],['10年','10 年','十年','10 years','a 10-year loan','ten years','over the past decade'],['20年','二十年','two decades','a two-decade low'],['8','8 weeks','eight weeks','八周','八星期','八个多月'],['2年','两年','two years'],['25年','25 years','twenty-five years'],
    ['2026年','2026 财年','2026财年','CY2026','FY26E','1H26','2026 上半年'],['3','三个月','3 months'],['3.2','3.2 个百分点','3.2 percentage points','3.2pp'],['10%','一成','10%'],['9.5%','百分之九点五','9.5%'],['1250000000','十二点五亿','12.5亿','$1.25 B'],['9900000000','KRW99亿','99亿'],
    ['5月 3日 5日','May 3-5','5月3日、5日'],['195012000000','1950.12 亿元'],
    ['5月 12日','5月12日','May 12','12 May','12th of May','五月十二日','5 月 12 号'],['1月 1日','一月一日','Jan 1','1 月 1 号'],['1月 2月 3月','1、2、3月','1月、2月、3月'],['3月 4月','3和4月','3-4月'],['30 40 5月','从 30 增至 40，5月起'],['3 4 5月','从 3 增至 4，5月起'],['40 5月','40 和 5月'],['2025 30000000000','in 2025 to $30 billion'],['2024 12%','in 2024 to 12%'],
    ['5/5000000','5m'],['5','5 m']];
  for(const [plain,...ways] of alike)for(const way of ways)assert.equal(read(way),plain,way);
});

test('what is no number is left alone',()=>{
  for(const text of ['万一停航','等了一天','一年一次','一日游','统一调度','一家公司','两个港口','这三家','几十人','数百万','十几天','五一放假','四川','十分重要','一成不变','翻了一番','two ports','ten ports','one of the ports','one day','the second generation','hundreds of ports','两个人工智能项目','三个人才中心','the second time','HBM3','型号 X100','Demand may fall','三分之二','千万别停'])assert.equal(read(text),'',text);
  assert.equal(read('5 千瓦'),'5','kilo belongs to the unit');assert.equal(read('2 个百分点'),'2');assert.equal(read('100 日元'),'100','no day');assert.equal(read('10²'),'10');assert.equal(read('增至 12，300 名旅客'),'12 300','a full-width comma ends a clause');
});

const HARBOUR='2026 年 5 月，东港的渡轮停了 12 天，票价涨了 3.5%。',TABLE='| 码头 | 收入（亿元） | 增速（%） |\n| 东港 | 12.5 | 8.1 |\n| 2025 | 9.9 | 7 |';
test('a number has to be there with what it counts',()=>{
  const cases:[string,string,string[]][]=[
    ['东港停了 5 天',HARBOUR,['5']],['东港停了 2026 天',HARBOUR,['2026']],['票价涨了 12%',HARBOUR,['12%']],['停了 12 亿天',HARBOUR,['12 亿']],['停了十三天',HARBOUR,['十三']],['票价涨了五成',HARBOUR,['五成']],['停了十二天',HARBOUR,[]],['3月停了 12 天',HARBOUR,['3月']],
    ['2026 的 5 月停了 12 天',HARBOUR,[]],['计划花 40 亿元','计划增加到 40 艘。',['40 亿']],['一季度出货 2050 万台','Q1 2050 万台，Q2 2080 万台',[]],['三季度营收 2000 万元','3季度 2000 万元',[]],['一季度卖了 2030 艘','Q1 2030艘',[]],['一季度收入 20.5 亿元','Q1 2050 million',[]],['2026 年一季度成本涨了','Q1 2026 成本涨了',[]],['2026年有 12 艘','In 2026 the harbour had 12 boats.',[]],['12 日停航','停了 12 天。',['12 日']],['用了 40 年','有 40 艘。',['40 年']],
    ['收入 5 亿美元','Revenue was $500M.',[]],['收入 500 亿美元','Revenue was $500M.',['500 亿']],['收入 12 亿美元','It made $1.2B.',[]],['有 70 亿个参数','A 7B model.',[]],
    ['收入 12.5 亿元，增长 8.1%',TABLE,[]],['收入 12.5 万元',TABLE,['12.5 万']],['2025 年 9.9 亿元',TABLE,[]],['12.5 月',TABLE,['12.5 月']],['8.1%','| 码头 | 艘 |\n| 东港 | 8.1 |',['8.1%']],
    ['收入 440.62 亿美元','($ in millions)\n| Total | 44,062 |',[]],['收入 44,062 亿美元','($ in millions)\n| Total | 44,062 |',['44,062 亿']],['收入 4.4 亿元','单位：百万元\n东港 440 西港 12',[]],['收入 440 亿元','| 东港 | 440 |',['440 亿']],
    ['用了 10 年','It took 10 years.',[]],['停了两年','It stopped for two years.',[]],['停了三个月','It stopped for three months.',[]],['2026 年第一季度','the first quarter of 2026',[]],['2026 财年收入涨了 5%','FY2026 revenue rose 5%.',[]],['涨 3.2 个百分点','up 3.2 percentage points',[]],
    ['2025 年收入增至 300 亿美元','Revenue increased in 2025 to $30 billion.',[]],['2024 年升到 12%','Its share rose in 2024 to 12%.',[]],['从 30 增至 40','从 30 增至 40，5月起涨价。',[]],['停了 3 年','It stopped for two years.',['3 年']],
    ['It stopped for thirteen days.','It stopped for 12 days.',['13']],['It stopped for nine days.','It stopped for 12 days.',['9']],['nine people left','12 people left',['9']],['a nine-day halt','a 12-day halt',['9']],['第二次停航','the second time',[]],['nine ports','12 ports',[]],['forty ferries','12 ferries',['40']],['停了三个人','two people',['三']],['第二代的船','a second-generation ship',[]],['第三期工程','the third phase',[]],['第三期工程','the second phase',['三']],
    ['3 家船厂','三家船厂停工。',[]],['3 家船厂','two yards',['3']],['停了 1 天','停了一天。',[]],['三家船厂','船厂停工。',[]],['有 2 个港口','two ports',[]],['涨了一成','涨了 5%。',['一成']],['占百分之九点五','占 9%。',['九点五']],['收入 5 亿元','| 收入（亿） |\n| 5 |',[]],
    ['5 月下降','Demand may fall.',['5 月']],['5 月下降','Demand fell in May.',[]],['5月12日停航','Service stops on 12 May 2026.',[]],['第三季度停航','Closed in Q3.',[]],['第二季度停航','Closed in Q3.',['2季度','二季度']]];
  for(const [text,source,stray] of cases){const got=strayFigures(text,[[source]]);assert.ok(stray.length===2?stray.includes(got[0]!):JSON.stringify(got)===JSON.stringify(stray),`${text} ⟂ ${source}: ${JSON.stringify(got)}`);}
  assert.deepEqual(strayFigures('停了 12 天，涨了 9%',[['停了 12 天。'],['涨了 9%。']]),[]);assert.deepEqual(strayFigures('没有数',[]),[]);
});

test('a copy of the source always passes',()=>{
  const sources=[HARBOUR,TABLE,'Revenue was $44.06 billion, up 69% from a year ago; Q2 FY26 guidance is $45.0 billion, plus or minus 2%.','预计 2026 年下半年 3-5 亿美元，同比增长 10-15%，其中 1、2、3月 占三成。','一万二千名旅客，十二万亿的盘子，百分之 40 来自 5 千瓦的小船。','RMB99亿 or USD99 million by 2026/05; 12 May 2026.'];
  for(const source of sources)for(const part of [source,...source.split(/(?<=[，。；;\n])/u)])assert.deepEqual(strayFigures(part,[[source]]),[],part);
});

test('a long table is cut up, and its header speaks for every part of it',()=>{
  const header='| 码头 | 收入（亿元） | 增速（%） |\n| 西港 | 9 | 1 |',rest='| 东港 | 12.5 | 8.4 |',text='东港收入 12.5 亿元，增长 8.4%';
  assert.deepEqual(strayFigures(text,[[header,rest]]),[]);assert.deepEqual(strayFigures(text,[[header],[rest]]),['12.5 亿','8.4%'],'not the header of another source');assert.deepEqual(strayFigures(text,[[rest]]),['12.5 亿','8.4%']);
  assert.deepEqual(strayFigures('有 12.5 亿元',[[header,'东港有 12.5 艘。']]),['12.5 亿'],'only a table borrows');
});

test('words that say when come out as the day, month or year they mean',()=>{
  const on='2026-01-31';
  for(const [text,full] of [['去年',['2025年']],['上年同期',['2025年']],['a year ago',['2025年']],['前年',['2024年']],['明年',['2027年']],['来年',['2027年']],['后年',['2028年']],['next year',['2027年']],['上个月',['2025年12月']],['last month',['2025年12月']],['下月',['2026年2月']],
    ['上季度',['2025年4季度']],['本季度',['2026年1季度']],['下个季度',['2026年2季度']],['昨天',['2026年1月30日']],['前天',['2026年1月29日']],['明日',['2026年2月1日']],['后天',['2026年2月2日']],['Yesterday',['2026年1月30日']],['去年年底',['12月','2025年']],['年初',['1月']],['by the end of the year',['12月']]] as const)assert.deepEqual(saidInFull(text,on),full,text);
  for(const text of ['以上年份','三年以上年限','过去年均','目前年产','此前年份','说明年份','以后年度','说明天气','以前日期','目前天气','今后天气','先天后天','以上月份','以下月份','基本季节','未来年景','yesteryear'])assert.deepEqual(saidInFull(text,on),[],text);
  assert.deepEqual(saidInFull('去年',null),[]);assert.deepEqual(saidInFull('去年底',null),['12月']);
});

test('two texts share an amount, and never by a day or a year alone',()=>{
  for(const [text,other,shared,all] of [['到了 40 艘','40 艘以上',['40'],true],['涨了百分之十二','增长 12%',['十二'],true],['停了 12 天','12%',[],false],['30 艘，40 艘','40 艘',['40'],false],['40 艘','30 艘，40 艘',['40'],true],['涨了五成，又涨了 50%','50%',['五成','50%'],true],
    ['没有数','40 艘',[],true],['两个港口停了','两个港口',[],true],['2026 年 12 月 31 日','2026 年 12 月 31 日以前，两个港口',[],true],['2026 年 40 日','40 艘',[],true],['写于 2026','截至 2026，40 艘',[],true]] as const)assert.deepEqual([sharedAmounts(text,other),hasAllAmounts(text,other)],[shared,all],`${text} ⟂ ${other}`);
});
