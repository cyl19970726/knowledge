import test from 'node:test';
import assert from 'node:assert/strict';
import {planPassageQuery} from '../src/passage-query.ts';
import {planWikiLexicalQuery} from '../src/wiki-lexical-query.ts';

/** Every query here is synthetic. */
const terms=(query:string)=>planPassageQuery(query).terms;

test('a number stays with what it counts, and a letter with its character, however they are spaced',()=>{
  assert.deepEqual(terms('5月'),['5月','5 月']);assert.deepEqual(terms('5月和5月'),terms('5月'),'asked twice, looked for once');assert.deepEqual(terms('5 月'),terms('5月'));assert.deepEqual(terms('５月'),terms('5月'));
  assert.deepEqual(terms('2%'),['2%','2 %']);assert.deepEqual(terms('２％'),terms('2%'));assert.deepEqual(terms('3.5‰'),['3.5‰','3.5 ‰']);
  assert.deepEqual(terms('A股'),['a股']);
  assert.ok(terms('20℃').includes('20°'));assert.ok(terms('船票12月涨了多少').includes('12月'));assert.ok(!terms('船票12月涨了多少').includes('2月'));
  assert.ok(terms('A股的船票').includes('a股'));assert.ok(!terms('ABC股').some(term=>term.includes('c股')),'the last letter of a word is not on its own');
  assert.ok(!terms('船票5的倍数').some(term=>term.startsWith('5')),'5的 counts nothing');
});

test('what leaves no words is looked for as it stands, and only a single character cannot be',()=>{
  for(const query of ['为什么','？！','a b','前5'])assert.deepEqual(planPassageQuery(query),{terms:[query.normalize('NFKC')],termsDropped:false},query);
  for(const query of ['船','的','x','🚢',' 船 ','\u0000','\u0000船\u0000','\uD83D'])assert.deepEqual(planPassageQuery(query),{terms:[],termsDropped:false},JSON.stringify(query));
  assert.deepEqual(terms('？\u0000？'),['? ?'],'what no database stores is not sent to one');
  assert.deepEqual(terms('。'.repeat(64)),['。'.repeat(64)]);
  assert.deepEqual(planPassageQuery('。'.repeat(65)),{terms:['。'.repeat(64)],termsDropped:true});
});

test('the words of the page planner come first and a name no dictionary knows is paired up',()=>{
  const query='鑫澜宸的船票怎么翻了一倍',plan=planWikiLexicalQuery(query).terms,found=terms(query);
  assert.deepEqual(found.slice(0,plan.length),plan);assert.ok(found.includes('鑫澜')&&found.includes('澜宸'));assert.equal(new Set(found).size,found.length);
  const words=(count:number)=>Array.from({length:count},(_,index)=>`word${index}`).join(' ');
  for(const [asked,dropped] of [[words(64),false],[words(65),true],[`${words(64)} 5月`,true]] as const)assert.deepEqual([terms(asked).length,planPassageQuery(asked).termsDropped],[64,dropped]);
});
