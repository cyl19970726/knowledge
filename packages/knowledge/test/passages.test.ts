import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cutPassages,sourceTitle,type SourcePassage} from '../src/passages.ts';
import {seededRandom} from '../../../scripts/runtime/test-random.ts';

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
const FROZEN={headings:'3d2cd16639f73152',lists:'60fccb956ece826e',notLists:'bc75692a11b4b9c0',titles:'7dd34ff015835a12',listLength:'6132d333717afb21',halfRows:'bdd8344fbae53fcf',proseLength:'ca5dee3d0e46433f',rowLength:'1cadfdaec6a96ec7',sentences:'0e947f0f36d035fa',notSentences:'175e40659b814648',numberedLines:'c0ae47d69d5671b3',numberedInProse:'65649012bee5f85a',longRow:'96c9cb9f852783aa',clauses:'6a6f677537a017db',unbroken:'7a117221086e88f1',mixedBreaks:'fe80e3cb47c365d4',carriageReturns:'0cc2735240219154',fiveThousand:'4ec8b8d8492b0971',oneMore:'3e7ad4aa8c053d78',thirtyThousand:'7453806448472043',titleThenHeading:'2fec9181dad5b6ae',longRowOfBoth:'d0580039e5007ad0',listWithGaps:'c34d87c33036b4dd',stopBeforeBracket:'c0c2436a6478879a'};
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

/** One text per rule of version 1, each cut on its own, so that a change to any rule moves at least one of these. */
const fill=(length:number)=>'长'.repeat(length),around=(lines:readonly string[])=>lines.map(line=>`前一段。\n\n${line}\n\n后一段。`).join('\n\n');
const RULES:Record<string,string>={
  headings:around(['# 一级','   ### 缩三格。','    # 缩四格。','###### 六级。','####### 七级。','#\t制表符。','#没有空格。','# 标题\n下一行。\n# 紧跟的标题','正文。\n# 正文里的标题','# 标题\n- 一条\n- 两条\n\n- 三条']),
  lists:['| 甲 |','- 甲。','* 甲。','+ 甲。','• 甲。','· 甲。','-\t甲。','1. 甲。','12) 甲。','123） 甲。','1、甲。','12、甲。','1.\t甲。','(1)甲。','（12）甲。','(123）甲。','甲\t乙。','  - 甲。']
    .map(row=>`${row}\n\n${row}\n\n段落。`).join('\n\n'),
  notLists:['-甲。','1.甲。','1234. 甲。','1234、甲。','(1234)甲。','()甲。',' \t甲。','－ 甲。'].map(row=>`${row}\n\n${row}\n\n段落。`).join('\n\n'),
  titles:around([fill(39),fill(40),fill(41),`  ${fill(40)}  `,...'。！？!?….；;，,'].map(item=>[...item].length===1?`短句${item}`:item).concat(['短句。  ','两行\n标题','标题一\n\n标题二','- 甲\n\n标题','| 甲','1. 甲\n\n2. 乙'])),
  listLength:[1190,1194,1195,1196,1200].map(length=>`- ${fill(length-7)}\n\n- 甲\n\n段落。`).join('\n\n'),
  halfRows:[1,2,3].map(rows=>Array.from({length:4},(_,at)=>`${at<rows?'- ':''}${'一句。'.repeat(100)}`).join('\n')).join('\n\n'),
  proseLength:[599,600,601,1199,1200,1201,1202].map(length=>`${'一句话。'.repeat(400).slice(0,length)}`).join('\n\n'),
  rowLength:[1199,1200,1201,2400,2401].map(length=>`${'- 一条。\n'.repeat(400).slice(0,length)}`).join('\n\n段落。\n\n'),
  sentences:['。','！','？','；','…','……','.','!','?',';','...','?!','。”','。’','。」','。』','。）','。】','。》','.)','.]','."',".'",'.”','.’','。)'].map(end=>`${`一句${end} `.repeat(160)}`).join('\n\n'),
  notSentences:['A. ','Mr. ','Mrs. ','Ms. ','Dr. ','No. ','vs. ','Fig. ','3.14 ','a.b ','.a ','etc. ','Prof. ','12. ','x!y ','.中','A... '].map(mark=>`${`一句${mark}话，再一句。`.repeat(90)}\n${`${mark}话`.repeat(200)}`).join('\n\n'),
  numberedLines:[1,12,123,1234].map(number=>`${`${number}. ${fill(70)} ${number}.${fill(20)}\n`.repeat(16)}`).join('\n\n'),
  numberedInProse:['1','12','123','1234','  12','\t12'].map(number=>`${fill(300)}\n${fill(400)}\n${number}. ${fill(700)}`).join('\n\n'),
  longRow:`- ${'一句。'.repeat(1000)}\n- 乙。`,
  clauses:['，','、','：',' ','\t','　',',',':'].map(mark=>`${`一小截${mark}`.repeat(500)}`).join('\n\n'),
  unbroken:[1200,1201,2400,2401].flatMap(length=>[fill(length),`长${'😀'.repeat(length/2)}`]).join('\n\n'),
  mixedBreaks:`${fill(1300)}。${'一句。'.repeat(100)}\n${'没有句号的一行\n'.repeat(200)}${`${fill(50)}，`.repeat(40)}`,
  carriageReturns:'# 标题\r\n\r\n正文。\r\n下一行。\r\n\r\n- 甲\r\n\r\n- 乙\r\n',
  fiveThousand:Array.from({length:5000},(_,at)=>`${at}。`).join('\n\n'),
  oneMore:Array.from({length:5001},(_,at)=>`${at}。`).join('\n\n'),
  thirtyThousand:Array.from({length:30_000},(_,at)=>`第 ${at} 段。`).join('\n\n'),
  titleThenHeading:'短标题\n\n# 一级标题\n\n正文。\n\n又一个短标题\n\n## 二级标题\n\n### 三级标题\n\n正文。',
  longRowOfBoth:`- ${'一截，又一截，一整句的末尾。'.repeat(400)}\n- 乙。`,
  listWithGaps:Array.from({length:8},(_,at)=>`- ${at}${'一句。'.repeat(30)}`).join('\n\n\n'),
  stopBeforeBracket:`${'一句.「下一句」又一句.【再一句】'.repeat(120)}`,
};
test('every rule of version 1 is frozen, one by one',()=>{
  const cut=Object.fromEntries(Object.entries(RULES).map(([name,text])=>
    [name,createHash('sha256').update(JSON.stringify(assertFaithful(text).map(item=>[item.start,item.end]))).digest('hex').slice(0,16)]));
  assert.deepEqual(cut,FROZEN,'Never update these values: add a cutter version instead');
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
  const {next,pick}=seededRandom(7),texts=new Set<string>();
  const parts=['甲乙丙','。','，',' ','\n','\n\n','# ','- ','| a | b |\n','1. ','1、','word ','. ','😀','…','”','\t','\r\n','\u3000','长'.repeat(700),'long '.repeat(300)];
  for(let round=0;round<300;round++)texts.add(`甲${Array.from({length:1+next(200)},()=>pick(parts)).join('')}`);
  assert.ok(texts.size>290);for(const text of texts)assertFaithful(text);
});

test('a title is read from the opening passage and never guessed',()=>{
  const title=(text:string)=>sourceTitle(cutPassages(text)[0].text);
  assert.equal(title(MIXED),'合成示例：书船');
  assert.equal(title('合成的标题\n\n正文在这里。'),'合成的标题');
  for(const text of ['正文直接开始。\n\n第二段。','没有空行的第一行\n第二行。','只有一行','---\n\n正文。'])assert.equal(title(text),null,text);
});
