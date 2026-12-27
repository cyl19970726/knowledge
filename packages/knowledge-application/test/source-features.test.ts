import test from 'node:test';
import assert from 'node:assert/strict';
import {SourceFeaturesSchema} from '@commerce/knowledge-contracts/v2';
import {FeatureProposalSchema,UNDECLARED,applyFeatures,authorOf,firstFeatures,reportedFeatures,type FeatureAuthor} from '../src/source-features.ts';

/** Every text and name here is synthetic. */
const bare={publisher:null,publishedAt:null},first=(text:string)=>firstFeatures(bare,text,'program');
const CHINESE='合成的图书船每个月靠岸两次，带来新的绘本和旧的地图。';

test('a program fills in only what it can be sure of',()=>{
  const features=SourceFeaturesSchema.parse(firstFeatures({publisher:'合成船务',publishedAt:'2026-11-22T00:30:00+08:00'},CHINESE,'program'));
  assert.deepEqual({...features,fingerprint:null,by:null},{language:'zh',publishedAt:'2026-11-22',publisher:'合成船务',fingerprint:null,kind:'unknown',side:null,mentions:[],by:null});
  assert.ok(Object.values(features.by).every(by=>by==='program'));assert.equal(Object.keys(features.by).length,7);
  const empty=first(CHINESE);assert.equal(empty.publishedAt,null);assert.equal(empty.publisher,null);
  const language=(text:string)=>first(text).language;
  assert.equal(language('これは合成の文章です。船が港に着きました。'),'ja');assert.equal(language('합성 문장입니다.'),'ko');
  for(const text of ['A synthetic boat calls twice a month.','图书船靠岸',`${CHINESE}の`,'12345','。']) assert.equal(language(text),null,text);
});

test('the fingerprint survives another layout, width, case and punctuation, and nothing more',()=>{
  const print=(text:string)=>first(text).fingerprint;
  const once=print('The Synthetic Boat: 3 trips, a month.\n\n合成的船！');
  assert.equal(print('ＴＨＥ synthetic boat 3 trips a month\n| 合成的船 |'),once);
  assert.notEqual(print('The Synthetic Boat: 4 trips, a month.\n\n合成的船！'),once);
  assert.notEqual(print('。。'),print('！！'),'texts without a single word are not all copies of each other');
});

test('publisher and day stand under the name of whoever sent the source, and what they left out under nobody\'s',()=>{
  const sent=(sender:FeatureAuthor,source={publisher:'合成船务' as string|null,publishedAt:'2026-11-22T00:30:00+08:00' as string|null})=>firstFeatures(source,CHINESE,sender);
  assert.deepEqual([authorOf({kind:'human',model:null}),authorOf({kind:'service',model:null}),authorOf({kind:'agent',model:'model-a'}),authorOf({kind:'agent',model:null}),authorOf(undefined)],
    [null,'program',{model:'model-a'},UNDECLARED,UNDECLARED]);
  const agent=sent({model:'model-a'});
  assert.deepEqual([agent.publisher,agent.publishedAt,agent.by.publisher,agent.by.publishedAt,agent.by.language,agent.by.fingerprint],['合成船务','2026-11-22',{model:'model-a'},{model:'model-a'},'program','program']);
  const better=applyFeatures(agent,{publisher:'合成船务局'},{model:'model-b'});
  assert.deepEqual([better.kept,better.features.publisher],[[],'合成船务局'],'what an agent got wrong can be put right');
  const person=sent(null);assert.deepEqual([person.publisher,person.by.publisher],['合成船务',undefined]);
  assert.deepEqual(applyFeatures(person,{publisher:'合成别家',publishedAt:'2026-01-01'},{model:'model-b'}).kept,['publisher','publishedAt'],'what a person said stays');
  const service=sent('program'),other={publisher:'合成别家'};assert.deepEqual([service.by.publisher,applyFeatures(service,other,{model:'model-b'}).kept,applyFeatures(service,other,null).features.publisher],['program',['publisher'],'合成别家'],'what a service sent, only a person changes');
  assert.deepEqual(applyFeatures(sent(UNDECLARED),{publisher:'合成别家'},{model:'model-b'}).kept,[],'nobody vouches for a sender without a name');
  for(const sender of [null,UNDECLARED]){
    const empty=sent(sender,{publisher:null,publishedAt:null});
    assert.deepEqual(empty,first(CHINESE));assert.deepEqual(applyFeatures(empty,{publisher:'合成别家'},{model:'model-b'}).kept,[],'an empty cell was filled by nobody');
  }
  assert.deepEqual([reportedFeatures({publisher:null,publishedAt:null}),reportedFeatures({publisher:'合成船务',publishedAt:null})],[{},{publisher:'合成船务'}]);
});

test('a model fills the gaps, and never what a program knew or a person settled',()=>{
  const start=firstFeatures({publisher:'合成船务',publishedAt:null},CHINESE,'program'),model=(name:string)=>({model:name});
  const guessed=applyFeatures(start,{publisher:'合成别家',publishedAt:'2026-11-20',kind:'report',side:null},model('model-a'));
  assert.deepEqual(guessed.kept,['publisher']);
  assert.equal(guessed.features.publisher,'合成船务');assert.equal(guessed.features.by.publisher,'program');
  assert.equal(guessed.features.publishedAt,'2026-11-20');assert.equal(guessed.features.kind,'report');
  assert.deepEqual([guessed.features.by.kind,guessed.features.by.side],[{model:'model-a'},{model:'model-a'}]);
  assert.equal(start.kind,'unknown','the features handed in stay as they were');
  const better=applyFeatures(guessed.features,{kind:'commentary'},model('model-b'));
  assert.deepEqual(better.kept,[]);assert.equal(better.features.kind,'commentary');assert.deepEqual(better.features.by.kind,{model:'model-b'});
  const settled=applyFeatures(better.features,{kind:'data',publisher:'合成船务局',side:null},null);
  assert.deepEqual(settled.kept,[]);assert.equal(settled.features.publisher,'合成船务局');
  for(const name of ['kind','publisher','side'] as const)assert.equal(settled.features.by[name],undefined);
  const late=applyFeatures(settled.features,{kind:'report',side:'合成的立场'},model('model-a'));
  assert.deepEqual(late.kept,['kind','side']);assert.deepEqual(late.features,settled.features);
  const program=applyFeatures(better.features,{kind:'unknown',side:'合成的立场'},'program');
  assert.deepEqual([program.kept,program.features.kind,program.features.side],[['kind'],'commentary','合成的立场'],'a program that does not know empties nothing');
});

test('a program that knows goes before a model, and one that does not know empties nothing',()=>{
  const guessed=applyFeatures(firstFeatures({publisher:'合成船务',publishedAt:null},CHINESE,'program'),{kind:'report'},{model:'model-a'}).features;
  const known=applyFeatures(guessed,{kind:'data',publisher:'合成船务局',side:null},'program');
  assert.deepEqual(known.kept,[]);assert.deepEqual([known.features.kind,known.features.publisher],['data','合成船务局']);
  for(const name of ['kind','publisher','side'] as const)assert.equal(known.features.by[name],'program');
  const blank=applyFeatures(known.features,{kind:'unknown',publisher:null,mentions:[]},'program');
  assert.deepEqual(blank.kept,['kind','publisher']);assert.deepEqual(blank.features,known.features);
  const settled=applyFeatures(known.features,{kind:'original_document',side:null},null).features;
  assert.deepEqual(applyFeatures(settled,{kind:'data',side:'合成的立场'},'program'),{features:settled,kept:['kind','side']});
});

test('a proposal cannot carry a fingerprint, its own authorship, or one passage twice',()=>{
  const ok=(value:unknown)=>FeatureProposalSchema.safeParse(value).success,base={model:'model-a',features:{},heardFrom:[]};
  assert.equal(ok(base),true);assert.equal(ok({...base,heardFrom:[{passage:'p1',heardFrom:null},{passage:'p2',heardFrom:{name:'合成船务'}}]}),true);
  assert.equal(ok({...base,features:{fingerprint:'a'.repeat(64)}}),false);assert.equal(ok({...base,features:{by:{kind:'program'}}}),false);
  assert.equal(ok({...base,heardFrom:[{passage:'p1',heardFrom:null},{passage:'p1',heardFrom:null}]}),false);
  assert.equal(ok({features:{},heardFrom:[]}),false,'who proposes is never left out');
});
