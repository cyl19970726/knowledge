import test from 'node:test';
import assert from 'node:assert/strict';
import {confidenceOf,countIndependent,type Cite,type Claim,type CountedSource,type HeardFrom,type Source} from '../src/v2/index.js';
import {createDemo} from '../src/v2/demo.js';

/** Every source here is synthetic. */
const demo=createDemo(),base=demo.sources[0]!;
const uuid=(group:number,index:number)=>`${String(group).padStart(8,'0')}-0000-4000-8000-${String(index).padStart(12,'0')}`;
const refOf=(index:number):Cite['sourceRef']=>({...base.record.ref,objectId:uuid(21,index),versionId:uuid(22,index)});
const pageOf=(index:number):HeardFrom=>({pageRef:{...base.record.ref,domain:'knowledge',objectId:uuid(23,index),versionId:uuid(24,index)}});
const cite=(index:number,passage=1):Cite=>({sourceRef:refOf(index),passage:`p${passage}`});
const from=(index:number):HeardFrom=>({sourceRef:refOf(index)});
function source(index:number,publisher:string|null,heard:(HeardFrom|null)[],over:Partial<Source['features']>={}):CountedSource{
  return {...base,record:{...base.record,ref:refOf(index),head:refOf(index)},
    features:{...base.features,publisher,kind:'original_document',publishedAt:'2026-05-01',fingerprint:String(index).padStart(64,'0'),...over},
    passages:heard.map((heardFrom,at)=>({id:`p${at+1}`,text:'合成的一段。',heardFrom}))};
}
const own=(name:string):HeardFrom=>({name});
const counted=(cites:Cite[],sources:CountedSource[],aliases?:Map<string,string>)=>{const {independent,traced,firstHand}=countIndependent(cites,sources,aliases);return [independent,traced,firstHand];};

test('the demo data counts to the numbers written in it',()=>{
  const claims=new Map(demo.claims.map(item=>[item.version,item]));
  const behind=(item:Claim):Cite[]=>item.supports.concat(item.because.flatMap(ref=>behind(claims.get(ref.version)!)));
  for(const item of claims.values()){
    if(item.kind==='view')continue;
    const {independent,traced,firstHand}=countIndependent(behind(item),demo.sources);
    assert.equal(independent,item.independent,item.text);
    if(item.confidence!==null)assert.equal(item.confidence,confidenceOf({traced,firstHand,opposition:item.opposes.length?'noted':'none',rivalsAgree:false,expired:false,searchedAgainst:item.searchedAgainst!==null,
      leansOn:item.kind==='explanation'?item.because.map(ref=>claims.get(ref.version)!.confidence):[]},demo.rules.confidence),item.text);
  }
});

test('copies count once, as the earliest of them',()=>{
  const first=source(1,'合成甲',[own('合成甲')],{fingerprint:'f'.repeat(64)});
  const copy=source(2,'合成乙',[own('合成乙')],{fingerprint:'f'.repeat(64),kind:'unknown',publishedAt:'2026-05-02'});
  assert.deepEqual(counted([cite(1),cite(2)],[copy,first]),[1,1,1]);
  assert.deepEqual(counted([cite(2)],[copy,first]),[1,1,1],'the copy leads to the original');
  assert.deepEqual(counted([cite(2)],[copy]),[1,1,0]);
  assert.deepEqual(counted([cite(1),cite(2)],[first,{...copy,features:{...copy.features,fingerprint:'e'.repeat(64)}}]),[2,2,1],'two different texts are two');
});

test('one speaker counts once, whatever it is called',()=>{
  const sources=[source(1,'合成甲',[own('合成甲')]),source(2,'合成甲',[own('合成甲')]),source(3,'合成甲有限公司',[own('合成甲有限公司')]),source(4,'合成丁',[pageOf(1)])];
  assert.deepEqual(counted([cite(1),cite(2)],sources),[1,1,1]);
  assert.deepEqual(counted([cite(1),cite(3)],sources),[2,2,2],'without an alias they are two names');
  const page=uuid(23,1),aliases=new Map([['合成甲',page],['合成甲有限公司',page]]);
  assert.deepEqual(counted([cite(1),cite(2),cite(3),cite(4)],sources,aliases),[1,1,1]);
  assert.deepEqual(counted([cite(4)],sources),[1,1,0],'someone named by a page is a speaker, not an original');
  assert.deepEqual(counted([cite(1)],[source(1,'合成甲',[pageOf(1)])],aliases),[1,1,1],'its own words, named by its page');
});

test('whoever is named counts, and all that leads nowhere adds one at most',()=>{
  const sources=[source(1,'合成甲',[own('合成甲')]),source(2,'合成乙',[null,own('合成某人')],{kind:'report'}),source(3,'合成丙',[null,own('合成另一人'),own('合成甲')])];
  assert.deepEqual(counted([cite(3)],sources),[1,0,0],'null is not taken for its own words');
  assert.deepEqual(counted([cite(2),cite(3)],sources),[1,0,0],'two of them are still one');
  assert.deepEqual(counted([cite(2,2)],sources),[1,1,0],'a name is a speaker, though not first-hand');
  assert.deepEqual(counted([cite(2),cite(2,2),cite(3),cite(3,2)],sources),[3,2,0]);
  assert.deepEqual(counted([cite(1),cite(2),cite(3,2)],sources),[3,2,1]);
  assert.deepEqual(counted([cite(1),cite(3,3)],sources),[1,1,1],'a name that is already counted adds nothing');
  assert.deepEqual(counted([cite(9),cite(1,7)],sources),[1,0,0],'a missing source or passage leads nowhere');
  assert.deepEqual(counted([],sources),[0,0,0]);
});

test('a report counts through what it passes on, step by step',()=>{
  const first=source(1,'合成甲',[own('合成甲')]),second=source(2,'合成乙',[own('合成乙')]);
  const report=source(3,'合成周刊',[from(1),from(2)],{kind:'report'}),digest=source(4,'合成文摘',[from(1),own('合成文摘')],{kind:'report'}),chain=source(5,'合成晚报',[from(4)],{kind:'report'});
  const all=[first,second,report,digest,chain];
  assert.deepEqual(counted([cite(1),cite(3)],all),[1,1,1],'the report adds nothing to the original it repeats');
  assert.deepEqual(counted([cite(3),cite(3,2)],all),[2,2,2],'two originals in one report are two');
  assert.deepEqual(counted([cite(5)],all),[1,1,1],'followed through another report to the original');
  const quoted=source(10,'合成早报',[own('合成某人')],{kind:'report'});
  assert.deepEqual(counted([cite(10),cite(11)],[quoted,source(11,'合成夜报',[from(10)],{kind:'report'})]),[1,1,0],'followed to the one person both had it from');
  assert.deepEqual(counted([cite(6)],[...all,source(6,'合成晨报',[from(3)],{kind:'report'})]),[1,0,0],'no telling which of two originals it was');
  const talk=source(7,'合成评论',[own('合成评论'),from(1)],{kind:'commentary'});
  assert.deepEqual(counted([cite(8)],[first,talk,source(8,'合成转载',[from(7)],{kind:'report'})]),[1,1,0],'someone with words of their own is heard as themselves');
  const unread=source(9,'合成新件',[null],{kind:'unknown'});
  assert.deepEqual(counted([cite(8)],[unread,source(8,'合成转载',[from(9)],{kind:'report'})]),[1,0,0],'nobody has looked at it yet');
});

test('hearsay is followed from hand to hand to whoever said it first',()=>{
  const third=source(3,'合成丙',[own('合成丙')]),second=source(2,'合成乙',[from(3)],{kind:'report'}),first=source(1,'合成甲',[from(2)],{kind:'report'});
  assert.deepEqual(counted([cite(1),cite(2),cite(3)],[first,second,third]),[1,1,1],'by pointer: all three are the third');
  const named=[source(1,'合成甲',[own('合成乙')],{kind:'report'}),source(2,'合成乙',[own('合成丙')],{kind:'report'})];
  assert.deepEqual(counted([cite(1),cite(2)],named),[1,1,0],'by name: the first has it from the second, who has it from the third');
  assert.deepEqual(counted([cite(1),cite(3)],[...named,third]),[1,1,1],'so the third in person adds nothing');
  assert.deepEqual(counted([cite(1)],[...named,third]),[1,1,0],'and a name alone never makes it first-hand');
  assert.deepEqual(counted([cite(1)],[named[0]!,second,third]),[1,1,0],'not even when the last hand points at an original');
  assert.deepEqual(counted([cite(1),cite(4)],[...named,source(4,'合成丁',[own('合成丙')],{kind:'report'})]),[1,1,0],'two roads to one speaker');
  const hands=Array.from({length:6},(_,at)=>source(at+1,`合成第${at+1}手`,[own(`合成第${at+2}手`)],{kind:'report'}));
  assert.deepEqual(counted(hands.map((_,at)=>cite(at+1)),hands),[1,1,0],'however many hands');
  const page=uuid(23,1),aliases=new Map([['合成乙',page],['合成乙有限公司',page]]);
  assert.deepEqual(counted([cite(1),cite(2)],[source(1,'合成甲',[pageOf(1)],{kind:'report'}),source(2,'合成乙有限公司',[own('合成丙')],{kind:'report'})],aliases),[1,1,0],'under another name too');
});

test('a name is followed only as far as there is one way to go',()=>{
  const first=source(1,'合成甲',[own('合成乙')],{kind:'report'});
  const both=source(2,'合成乙',[own('合成丙'),own('合成乙')],{kind:'report'}),two=source(2,'合成乙',[own('合成丙'),own('合成丁')],{kind:'report'}),unknown=source(2,'合成乙',[null],{kind:'report'});
  for(const [second,why] of [[both,'has words of its own'],[two,'passes on two others'],[unknown,'nobody knows from whom']] as const){
    assert.deepEqual(counted([cite(1)],[first,second]),[1,1,0],why);
    assert.deepEqual(counted([cite(1),cite(3)],[first,second,source(3,'合成丙',[own('合成丙')])]),[2,2,1],`${why}, so it stays the one named`);
  }
  for(const pair of [[2,4],[4,2]] as const)assert.deepEqual(counted([cite(1),cite(3)],[first,source(pair[0],'合成乙',[own('合成乙')]),source(pair[1],'合成乙',[own('合成丙')],{kind:'report'}),source(3,'合成丙',[own('合成丙')])]),[2,2,1],'words of its own in any of its sources');
  assert.deepEqual(counted([cite(1),cite(3)],[first,source(2,'合成乙',[own('合成乙')],{fingerprint:'f'.repeat(64),publishedAt:'2026-05-02'}),source(3,'合成丙',[own('合成丙')],{fingerprint:'f'.repeat(64)})]),[1,1,1],'whoever only copied a text is the one who wrote it');
});

test('sources that point at each other come to an end',()=>{
  const ring=[source(1,'合成甲',[from(2)],{kind:'report'}),source(2,'合成乙',[from(3)],{kind:'report'}),source(3,'合成丙',[from(1)],{kind:'report'})];
  assert.deepEqual(counted([cite(1),cite(2),cite(3)],ring),[1,0,0]);
  assert.deepEqual(counted([cite(1)],[source(1,'合成甲',[from(1)])]),[1,0,0]);
  assert.deepEqual(counted([cite(1),cite(2)],[source(1,'合成甲',[own('合成乙')]),source(2,'合成乙',[own('合成甲')])]),[1,0,0],'by name as well');
});
