import test from 'node:test';
import assert from 'node:assert/strict';
import {planPassageQuery} from '../src/passage-query.ts';
import {planWikiLexicalQuery} from '../src/wiki-lexical-query.ts';

/** Every query and every text here is synthetic. */
const terms=(query:string)=>planPassageQuery(query).terms.map(term=>term.spellings[0]);
/** The terms of a query that a text holds, by the same rule as the database: a pattern if there is one, or else the very words. */
const held=(query:string,text:string)=>{const body=text.normalize('NFKC').toLowerCase();
  return planPassageQuery(query).terms.filter(({spellings:[term],pattern})=>pattern===null?body.includes(term!):new RegExp(pattern).test(body)).map(term=>term.spellings[0]);};

test('a number is looked for with what it counts, however they are spaced, and never inside a longer number',()=>{
  for(const query of ['5月','5 月','５月','5月和5 月'])assert.deepEqual(planPassageQuery(query),{terms:[{spellings:['5月','5 月'],pattern:'(?<![0-9])5 ?月',weight:1}],termsDropped:false,literal:false},query);
  const finds:[string,string[],string[]][]=[
    ['5月',['5月靠岸','2026 年 5 月靠岸','４月或５月','运费从30，5月起涨','2026.5月'],['15月','25 月','5个月','五月']],
    ['2%',['涨了2%','涨了 2 %','涨２％','从30涨到40，2%是运费'],['12%','0.2%','2 成']],
    ['2,200元',['要2,200元','要 2,200 元'],['要12,200元']],
    ['3.5倍',['是3.5倍','是 3.5 倍'],['是13.5倍','是5倍','是3x5倍']],
    ['5 GW',['一共5 GW','一共5gw'],['15GW','5 GWh']],['5GW',['一共5 GW','一共5gw'],['15GW','在建15 GW']],['2.5GW',['有 2.5 GW'],['12.5GW','5GW']],['16G',['16GB','16 G'],['116GB','16 GB']],['20℃',['到20 ℃'],['120℃']],
    ['A股',['沪深A股','在 A 股上市','Ａ股'],['XYZ股东大会','3A股','a big 股']],['A 股',['A股'],['XYZ股东']]];
  for(const [query,yes,no] of finds){const measure=planPassageQuery(query).terms.find(term=>term.spellings.length>1)!.spellings[0]!;
    for(const text of yes)assert.ok(held(query,text).includes(measure),`${query} in ${text}`);for(const text of no)assert.ok(!held(query,text).includes(measure),`${query} not in ${text}`);}
  assert.deepEqual(held('5月','15月'),[]);assert.deepEqual(held('2%','0.2%'),[]);assert.deepEqual(held('200','一共1200份，2000元'),[]);assert.deepEqual(held('200','一共200份'),['200']);
  // Whatever is searched for word by word is in itself.
  for(const text of ['第3，5份','1.2.3版','从10涨到30，3倍多','2026.5.1日','5GW','8nm','涨了40，200元起','16GB','2.5，128GW'])assert.ok(held(text,text).length,text);
  for(const [query,text] of [['128GB','单价涨到30，128GB 版缺货'],['Abc2.5VL','Abc 2.5VL'],['Abc4.5o','Abc-4.5o']] as const)assert.ok(held(query,text).some(term=>/^[0-9]/.test(term!)),`${query} in ${text}`);
  const weighed=(query:string,text:string)=>planPassageQuery(query).terms.filter(term=>held(query,text).includes(term.spellings[0])).reduce((sum,term)=>sum+term.weight,0);
  for(const [query,right,wrong] of [['5GW','在建 5 GW','在建15GW'],['8nm','8 nm','28nm']] as const)assert.ok(weighed(query,right)>weighed(query,wrong),query);
  assert.ok(weighed('top 3 for AI','AI chips')>weighed('top 3 for AI','3 for you'),'a number in front of any word is no word');
  assert.ok(weighed('5GW电站','在建 5 GW')>weighed('5GW电站','电站停了'),'letters make a word of it');
  assert.ok(weighed('200元','只要200元')>weighed('200元','要1,200元'));assert.ok(weighed('这 3 个船厂','船厂搬走了')>weighed('这 3 个船厂','仓库里有 3 个苹果'),'a number and what it counts alone weigh less than a word');
});

test('the bare number of a measure is no word: a piece of it is dropped, and what stays weighs as little as the measure',()=>{
  const bare=(query:string)=>planPassageQuery(query).terms.filter(({spellings:[term]})=>/^[0-9]+$/.test(term!)).map(({spellings:[term],weight})=>[term,weight]);
  for(const query of ['12月','12 月','2026.12月的船票','12%','12.5%','3.25%','1,200元','12,345.67亿元','12 ‰','12°','12℃','16GB','5艘','abc 5 月销量','abc 12月销量'])assert.deepEqual(bare(query).filter(([term])=>term!=='2026'),[],query);
  for(const [query,kept] of [['2026年5月',[['2026',1]]],['2026.12月',[['2026',1]]],['1200元',[['1200',1]]],['12艘船',[['12',1]]],['abc 15降价',[['15',1]]],['abc 15 pro',[['15',1]]],['12 和 12月',[['12',2]]],['12 和 12艘',[['12',2]]],['2026-05 到 2026年6月',[['2026',4],['05',2]]],['3.25% 和 1250',[['1250',4]]],['abc 15 月销量',[['15',1]]],['abc 15 日本版',[['15',1]]],['2026-05',[['2026',4],['05',2]]]] as const)
    assert.deepEqual(bare(query),kept,query);
  for(const [query,yes,no] of [['1,200元','要1,200美元','要11,200美元'],['12.5亿元','1.5 或 12.5 billion','312.5 或 12.55 billion'],['5艘','','第 5 名']] as const){if(yes)assert.ok(held(query,yes).length,query);assert.deepEqual(held(query,no),[],query);}
  assert.deepEqual(planPassageQuery('1,200元').terms.map(({weight})=>weight),[1,1]);
  // The comma of a clause in front of a number, which the full-width one becomes.
  for(const [query,text] of [['200%','从30涨到90，200% 的涨幅'],['涨了150%','去年20，今年50，150%的增长'],['1,200元','从30涨到50，1,200 美元起'],['12.5亿元','营收从10涨到30，12.5 billion 是船票']] as const)assert.ok(held(query,text).length,query);
  assert.ok(!held('200元','要1,200元').includes('200元'));
  assert.deepEqual(held('200,000元','要1,200,000美元'),[]);
  assert.deepEqual(held('12月','涨了12%'),[]);assert.ok(held('2026年5月','2026-05-03').includes('2026'));
  assert.deepEqual(['abc 15','abc 14'].map(text=>held('abc 15降价',text).length),[2,1],'one model from the next');
});

test('numbers side by side each keep their own unit, and what counts nothing is no measure',()=>{
  assert.deepEqual(terms('5，6月'),['6月']);assert.deepEqual(terms('2026,300元').filter(term=>term!.endsWith('元')),['300元']);
  assert.ok(terms('运费从30，5月起涨').includes('5月'));assert.ok(terms('2026.5月').includes('5月'));assert.ok(!terms('3.5倍').includes('5倍'));
  assert.ok(terms('船票12月涨了多少').includes('12月'));assert.ok(!terms('船票12月涨了多少').includes('2月'));
  assert.ok(terms('A股的船票').includes('a股'));for(const query of ['ABC股','3A股'])assert.ok(!terms(query).includes(query==='ABC股'?'c股':'a股'),query);
  assert.ok(planPassageQuery(`${'1'.repeat(1000)}月`).terms.every(term=>term.spellings.length===1),'no number is that long');
  for(const query of ['word0 word1','HBM3 涨价'])assert.ok(planPassageQuery(query).terms.every(term=>term.spellings.length===1),`${query}: the number belongs to its word`);
  assert.ok(!terms('船票5的倍数').some(term=>term!.startsWith('5')),'5的 counts nothing');
});

test('what leaves no words is looked for as it stands, and only a single character cannot be',()=>{
  for(const query of ['为什么','？！','a b','前5','船在哪','𠮷的船'])assert.deepEqual(planPassageQuery(query),{terms:[{spellings:[query.normalize('NFKC')],pattern:null,weight:Math.min(Array.from(query).length,4)}],termsDropped:false,literal:true},query);
  for(const query of ['船','的','x','🚢','𠮷',' 船 ','\u0000','\u0000船\u0000','\uD83D','船\uD83D'])assert.deepEqual(planPassageQuery(query),{terms:[],termsDropped:false,literal:false},JSON.stringify(query));
  for(const query of ['？\u0000？','？\uD83D？'])assert.deepEqual(terms(query),['? ?'],'what no database stores is not sent to one');
  assert.deepEqual(terms('。'.repeat(64)),['。'.repeat(64)]);
  assert.deepEqual(planPassageQuery('。'.repeat(65)),{terms:[{spellings:['。'.repeat(64)],pattern:null,weight:4}],termsDropped:true,literal:true});
});

test('the words of the page planner come first, then numbers, then names no dictionary knows',()=>{
  const query='鑫澜宸的船票5月翻了一倍',plan=planWikiLexicalQuery(query).terms,found=terms(query);
  assert.ok(plan.length>1);assert.deepEqual(found.slice(0,plan.length),plan);assert.equal(found[plan.length],'5月');assert.ok(found.indexOf('鑫澜')>plan.length&&found.includes('澜宸'));assert.equal(new Set(found).size,found.length);
  const words=(count:number)=>Array.from({length:count},(_,index)=>`word${index}`).join(' ');
  const numbers=(count:number)=>planPassageQuery(Array.from({length:count},(_,index)=>`${100+index}`).join(' '));
  for(const [count,dropped] of [[24,false],[25,true]] as const)assert.deepEqual([numbers(count).terms.filter(term=>term.pattern!==null).length,numbers(count).termsDropped],[24,dropped],`${count} patterns`);
  for(const [asked,dropped] of [[words(64),false],[words(65),true],[`${words(64)} 5月`,true]] as const)assert.deepEqual([terms(asked).length,planPassageQuery(asked).termsDropped],[64,dropped]);
});
