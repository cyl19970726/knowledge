import test from 'node:test';
import assert from 'node:assert/strict';
import {SearchResultSchema} from '@commerce/knowledge-contracts/v2';
import {createLibrarySearch,type PassageHit,type PassageSearch,type ReadContext} from '../src/index.ts';

/** Engineering only: every text is synthetic. */
const scope={projectId:'synthetic-project',spaceId:'synthetic-space'},purpose='exploration_reading';
const context:ReadContext={scope,purpose,principal:{id:'finder',clientInstallationId:'finder',projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:[purpose]}};
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const hit={sourceRef:{...scope,domain:'source' as const,objectId:id(1),versionId:id(2),contentDigest:'a'.repeat(64)},title:null,passage:'p2',text:'合成的一段。',score:4};
const look=async(text:string,found:Partial<PassageSearch>={},limit=20,titled:PassageHit[]=[])=>{
  const said:string[]=[],asked:unknown[]=[],titles:unknown[]=[];
  const result=await createLibrarySearch({search:async(...args)=>{asked.push(args);return {hits:[],uncut:0,termsDropped:false,...found};},searchTitles:async(...args)=>{titles.push(args);return titled;}})(context,{text,limit,purpose},text=>void said.push(text));
  return {result,said,asked,titles};
};

test('a hit comes out as a passage that can be cited, and nothing is said when all was looked through',async()=>{
  const {result,said,asked}=await look('合成的船票',{hits:[hit]},7);
  assert.deepEqual(SearchResultSchema.parse(result),{passages:[{cite:{sourceRef:hit.sourceRef,passage:'p2'},title:null,text:'合成的一段。'}],sentences:[]});
  assert.deepEqual(asked,[[context,'合成的船票',7]]);assert.deepEqual(said,[]);
  assert.deepEqual(await look('合成的船票'),{result:{passages:[],sentences:[]},said:[],asked:[[context,'合成的船票',20]],titles:[[context,'合成的船票',20,[]]]},'found nothing, and that is the whole truth');
});

test('whatever was left out is said beside the answer',async()=>{
  assert.deepEqual((await look('船')).said,['这句话没法搜：至少要有两个连着的字。没找到不等于库里没有。']);
  for(const text of ['5月','2%','A股','船票'])assert.deepEqual((await look(text)).said,[],text);
  for(const text of ['为什么','船在哪'])assert.deepEqual((await look(text)).said,['这句话拆不出词，只把整句照字面找了一遍。没找到不等于库里没有。'],text);
  assert.deepEqual((await look('合成的船票',{hits:[hit],uncut:3})).said,['还有 3 份原件没切成段，这次没找过。']);
  assert.deepEqual((await look('合成的船票',{termsDropped:true})).said,['这句话太长，只拿前面一部分词去找了。']);
  await assert.rejects(createLibrarySearch({search:async()=>assert.fail('not asked'),searchTitles:async()=>assert.fail('not asked')})(context,{text:'合成',limit:1,purpose:'marketing_decision'},()=>{}),{code:'PURPOSE_MISMATCH'});
});

test('what only a title has comes last, takes only the room that is left, and is said to be that',async()=>{
  const titled={...hit,sourceRef:{...hit.sourceRef,objectId:id(3)},title:'合成的船票表',passage:'p1',text:'头一段。'};
  const both=await look('合成的船票',{hits:[hit]},3,[titled]);
  assert.deepEqual(both.result.passages.map(item=>[item.title,item.text]),[[null,'合成的一段。'],['合成的船票表','头一段。']]);
  assert.deepEqual(both.said,['最后 1 段是标题对上了才带出来的，正文里没有这些词。先读原文，再看用不用。']);
  assert.deepEqual(both.titles,[[context,'合成的船票',2,[hit.sourceRef]]],'one place is taken, and that source is not looked at again');
  const full=await look('合成的船票',{hits:[hit]},1,[titled]);assert.deepEqual([full.result.passages.length,full.titles,full.said],[1,[],[]]);
});
