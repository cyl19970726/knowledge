import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cutPassages,sourceTitle,type SourcePassage} from '../src/passages.ts';

/** Every text here is synthetic. */
const MIXED=`# 合成示例：书船

## 春季里

靠岸次数比往常多三次。
船上的儿童书，已经借空了。

| 项 | 数 |
|---|---|
| 甲 | 1 |

- 第一条

- 第二条

新码头

修好了以后，船会停得稳。Mr. Smith said so. It cost 3.14 USD.
`;
const texts=(passages:readonly SourcePassage[])=>passages.map(item=>item.text);
/** The promise the ids rest on: exact slices in order, nothing lost but whitespace, inside the contract's limits. */
function assertFaithful(text:string):SourcePassage[]{
  const passages=cutPassages(text);
  assert.deepEqual(cutPassages(text),passages,'the same text is cut the same way');
  let rebuilt='',at=0;
  for(const [index,item] of passages.entries()){
    assert.equal(item.id,`p${index+1}`);
    assert.equal(text.slice(item.start,item.end),item.text);
    assert.ok(item.text.length>=1&&item.text.length<=20_000,`${item.id} has ${item.text.length}`);
    const gap=text.slice(at,item.start);
    assert.ok(item.start>=at&&!gap.trim(),`only whitespace before ${item.id}`);
    assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(item.text),'a surrogate pair stays whole');
    rebuilt+=gap+item.text;at=item.end;
  }
  assert.ok(!text.slice(at).trim(),'only whitespace after the last passage');
  assert.equal(rebuilt+text.slice(at),text);
  assert.ok(passages.length>=1&&passages.length<=5000,`${passages.length} passages`);
  return passages;
}

test('headings stay with what they head, tables and lists stay in one piece',()=>{
  assert.deepEqual(texts(assertFaithful(MIXED)),[
    '# 合成示例：书船\n\n## 春季里\n\n靠岸次数比往常多三次。\n船上的儿童书，已经借空了。',
    '| 项 | 数 |\n|---|---|\n| 甲 | 1 |\n\n- 第一条\n\n- 第二条',
    '新码头\n\n修好了以后，船会停得稳。Mr. Smith said so. It cost 3.14 USD.']);
  const table=`# 合成表\n\n${Array.from({length:400},(_,row)=>`| 第 ${row} 行。还有话 | ${row}. 数 |`).join('\n')}`;
  const rows=assertFaithful(table);
  assert.ok(rows.length>1&&rows.length<10);
  assert.ok(rows[0].text.startsWith('# 合成表\n\n| 第 0 行'));
  assert.ok(rows.slice(1).every(item=>item.text.startsWith('| 第 ')&&item.text.endsWith(' 数 |')),'a long table breaks between rows');
});

test('version 1 is frozen: ids already handed out keep their meaning',()=>{
  const text=[MIXED,'合成的一句话，用来凑长度。'.repeat(120),'A synthetic sentence, e.g. about the U.S. market. '.repeat(60),
    '没有标点只有空格 '.repeat(300),'😀'.repeat(3000),'1. one\n2. two\n\n3. three\n'].join('\n\n');
  const spans=assertFaithful(text).map(item=>[item.start,item.end]);
  assert.equal(createHash('sha256').update(JSON.stringify(spans)).digest('hex'),
    'a455a397ac12648671827ce06f5476d281855c6502206dd9eca8ac7becb10cdb','Never update this value: add a cutter version instead');
  assert.deepEqual(cutPassages(text,1),cutPassages(text));
  assert.throws(()=>cutPassages(text,99),{code:'PASSAGE_CUT_UNKNOWN'});
});

test('long prose without blank lines breaks at the end of a sentence in Chinese and in English',()=>{
  const chinese=assertFaithful('合成的一句话，用来凑长度。他说：“真的？”然后走了。'.repeat(100));
  assert.ok(chinese.length>2&&chinese.every(item=>item.text.length<=1200&&/[。”]$/.test(item.text)));
  const english=assertFaithful('A synthetic sentence, e.g. about the U.S. market, cost 3.14 dollars. Did it? "Yes." '.repeat(60));
  assert.ok(english.length>2&&english.every(item=>item.text.length<=1200&&/(?:dollars\.|it\?|Yes\.")$/.test(item.text)));
  assert.ok(assertFaithful('没有句号，只有逗号的长话'.repeat(400)).slice(0,-1).every(item=>item.text.endsWith('，')&&item.text.length<=1200));
  assert.ok(assertFaithful(`# 合成标题\n\n${'没有标点的一长串'.repeat(6000)}`)[0].text.startsWith('# 合成标题\n\n没有'));
});

test('more than five thousand paragraphs are joined, never dropped',()=>{
  const text=Array.from({length:12_000},(_,index)=>`${index}。`).join('\n\n'),passages=assertFaithful(text);
  assert.ok(passages.length>1000,'joined no more than needed');
  assert.ok(passages.at(-1)!.text.endsWith('11999。'));
});

test('any text is kept whole, including the awkward ones',()=>{
  for(const text of ['x',' ',' '.repeat(50_000),'\n\n\n甲\r\n\r\n乙\r\n','😀'.repeat(20_000),`x${'😀'.repeat(20_000)}`,`${' '.repeat(90_000)}x`,'.'.repeat(99_999)+'a','# '.repeat(9000),
    '# 只有标题\n\n## 还是标题','---\n\n---','\uFEFF甲\u3000\n\u3000\n乙'])assertFaithful(text);
  assert.deepEqual(cutPassages(''),[]);
  let seed=7;const next=(below:number)=>(seed=(seed*1103515245+12345)%2147483648)%below;
  const parts=['甲乙丙','。','，',' ','\n','\n\n','# ','- ','| a | b |\n','1. ','1、','word ','. ','😀','…','”','\t','\r\n','\u3000','长'.repeat(700),'long '.repeat(300)];
  for(let round=0;round<300;round++)assertFaithful(`甲${Array.from({length:1+next(200)},()=>parts[next(parts.length)]).join('')}`);
});

test('a title is read from the opening passage and never guessed',()=>{
  const title=(text:string)=>sourceTitle(cutPassages(text)[0].text);
  assert.equal(title(MIXED),'合成示例：书船');
  assert.equal(title('合成的标题\n\n正文在这里。'),'合成的标题');
  for(const text of ['正文直接开始。\n\n第二段。','没有空行的第一行\n第二行。','只有一行','---\n\n正文。'])assert.equal(title(text),null,text);
});
