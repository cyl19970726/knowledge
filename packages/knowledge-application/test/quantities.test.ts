import test from 'node:test';
import assert from 'node:assert/strict';
import {chineseNumber,numbersIn,numbersMissing} from '../src/quantities.ts';

const values=(text:string)=>numbersIn(text).map(({value})=>value);
test('a Chinese numeral is read the way it is spoken',()=>{
  const said:[string,number][]=[['十',10],['十二',12],['二十',20],['一百零五',105],['一百五',150],['三千五百',3500],['三千五',3500],['三千零五',3005],['一万二',12_000],['两万五千',25_000],['一亿两千万',120_000_000],
    ['一万亿',1e12],['二〇一九',2019],['五千万',50_000_000],['十万',100_000],['一百二十亿',12_000_000_000],['三亿零五百万',305_000_000]];
  for(const [run,value] of said)assert.equal(chineseNumber(run),value,run);
  assert.equal(chineseNumber('万'),null);assert.equal(chineseNumber(''),null);
});
test('another way of writing a number is the same number',()=>{
  for(const [value,...ways] of [[50_000,'5 万箱','50,000 箱','五万箱','５万箱','50000','50 thousand','50 千箱'],[.1,'一成','10%','百分之十','１０％','10 percent','十分之一','1 成'],[2019,'2019 年','二〇一九年'],[.125,'12.5%','百分之十二点五','八分之一'],
    [3e9,'30 亿','$3bn','3 billion','三十亿元','US$3b','3,000,000,000'],[2,'两家','2 家','two plants'],[25,'二十五栋','25 栋','twenty-five'],[.35,'三成半','35%','三成五'],[3.5e8,'三点五亿元','3.5 亿'],[200,'两百台','200 台','two hundred']] as const)
    for(const way of ways)assert.deepEqual(values(way),[value],way);
  assert.deepEqual(numbersMissing('西码头少了一成，剩 4.5 万箱',['全年少了 10%，','还有 45,000 箱']),[]);
});
test('what is not in the passages is named as the sentence writes it, once',()=>{
  assert.deepEqual(numbersMissing('西码头停了两天，少了 5 万箱，又少了 5 万箱',['西码头停了三天，少了 4.98 万箱']),['两','5 万']);
  assert.deepEqual(numbersMissing('一共 90 箱',['先是 50 箱，后来 40 箱']),['90'],'a sum is not said anywhere');
  assert.deepEqual(numbersMissing('用的是 H200',['用的是 H100']),['200']);
});
test('words that only look like numbers are none',()=>{
  for(const text of ['十分紧张','万一停工','一直在等','统一口径','四处打听','一样的话','不成立','完成本年的活','千万别信','someone often waits','第一'])assert.deepEqual(values(text),[],text);
});
