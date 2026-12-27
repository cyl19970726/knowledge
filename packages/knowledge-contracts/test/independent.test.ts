import test from 'node:test';
import assert from 'node:assert/strict';
import {confidenceOf,countIndependent,nameKey,type Cite,type Claim,type CountedSource,type HeardFrom,type Source} from '../src/v2/index.js';
import {createDemo} from '../src/v2/demo.js';
import {seededRandom} from '../../../scripts/runtime/test-random.ts';

/** Every source here is synthetic. */
const demo=createDemo(),base=demo.sources[0]!;
const uuid=(group:number,index:number)=>`${String(group).padStart(8,'0')}-0000-4000-8000-${String(index).padStart(12,'0')}`;
/** Source 101 is another version of source 1. */
const refOf=(index:number):Cite['sourceRef']=>({...base.record.ref,objectId:uuid(21,index%100),versionId:uuid(22,index)});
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

test('copies are one text, and it belongs to whoever all of them name',()=>{
  const same={fingerprint:'f'.repeat(64)},first=source(1,'合成甲',[own('合成甲')],same);
  const copy=(heard:HeardFrom|null,over:Partial<Source['features']>={})=>source(2,'合成乙',[heard],{...same,kind:'report',publishedAt:'2026-05-02',...over});
  for(const [heard,all,why] of [[own('合成甲'),[1,1,1],'the copy says the same'],[from(1),[1,1,1],'the copy points at the original'],[null,[1,0,0],'the copy does not say']] as const)
    for(const cites of [[cite(1),cite(2)],[cite(1)],[cite(2)]])assert.deepEqual(counted(cites,[copy(heard),first]),all,why);
  for(const heard of [own('合成某人'),own('合成乙')])for(const publishedAt of ['2026-05-02',null])for(const cites of [[cite(1),cite(2)],[cite(1)],[cite(2)]]){
    assert.deepEqual(counted(cites,[first,copy(heard,{publishedAt})]),[1,0,0],'they name two speakers, whichever of them is the older');
    const report=source(3,'合成丙',[own('合成甲')],{kind:'report'}),other=source(4,'合成甲',[own('合成甲')]);
    assert.deepEqual(counted([...cites,cite(3)],[first,copy(heard,{publishedAt}),report]),[1,0,0],'nor does a name help that only leads there');
    assert.deepEqual(counted([...cites,cite(3)],[first,copy(heard,{publishedAt}),report,other]),[1,1,0],'one of them counts already');
  }
  for(const heard of [own('合成甲'),own('合成乙')])for(const cites of [[cite(1)],[cite(2)],[cite(1),cite(2)]])
    assert.deepEqual(counted(cites,[source(1,'合成甲',[null],same),copy(heard)]),[1,0,0],'the original does not say; a copy that came later cannot say it for them, least of all for itself');
  assert.deepEqual(counted([cite(1)],[first,source(3,'合成甲',[own('合成甲')],{...same,kind:'unknown'})]),[1,1,1],'nobody has said yet what the second one is');
  assert.deepEqual(counted([cite(1)],[first,source(3,'合成甲',[own('合成甲')],{...same,kind:'commentary'})]),[1,1,0],'the speaker has it out as an original and as a commentary');
  assert.deepEqual(counted([cite(2)],[copy(own('合成乙'),{kind:'unknown'})]),[1,1,0]);
  assert.deepEqual(counted([cite(1),cite(2)],[first,copy(own('合成乙'),{fingerprint:'e'.repeat(64)})]),[2,2,1],'two different texts are two');
  const recut=(...words:string[])=>{const cut=copy(null);return {...cut,passages:words.map((text,at)=>({id:`p${at+1}`,text,heardFrom:own(at?'合成某人':'合成甲')}))};};
  assert.deepEqual(counted([cite(1)],[first,recut('合成的一段。','合成的另一段。')]),[1,1,1],'the same passage in both');
  assert.deepEqual(counted([cite(1)],[first,recut('合成的','一段。')]),[1,0,0],'a copy that was cut otherwise may mean anyone it names');
  const spaced=copy(own('合成甲'));assert.deepEqual(counted([cite(1)],[first,{...spaced,passages:[{...spaced.passages[0]!,text:' 合成的 一段'},{id:'p2',text:'合成的后一段。',heardFrom:own('合成某人')}]}]),[1,1,1],'signs and spaces are no other cut');
  assert.deepEqual(counted([cite(1)],[first,{...spaced,passages:[]}]),[1,0,0],'nobody has looked at the copy at all');
  const pair=source(1,'合成甲',[own('合成甲'),own('合成丙')],same),points={...copy(from(1)),passages:pair.passages.map(item=>({...item,heardFrom:from(1)}))};
  assert.deepEqual([counted([cite(1)],[pair,points]),counted([cite(2,2)],[pair,points])],[[1,1,1],[1,1,0]],'a copy that points at the original means the same passage there');
  const longer={...copy(own('合成甲')),passages:[...first.passages,{id:'p2',text:'合成的后一段。',heardFrom:own('合成丙')}]};
  assert.deepEqual([counted([cite(1)],[first,longer]),counted([cite(3)],[first,longer,source(3,'合成丁',[from(1)],{kind:'report'})])],[[1,1,1],[1,0,0]],'whoever points at one copy may mean what only the other one has');
  const loud=recut('合成的','一段。'),silent:CountedSource={...loud,passages:loud.passages.map(item=>({...item,heardFrom:null}))},two=source(1,'合成甲',[own('合成甲'),own('合成某人')],same);
  assert.deepEqual([counted([cite(1)],[two,silent]),counted([cite(2)],[two,silent])],[[1,0,0],[1,0,0]],'one that names nobody leaves all of it open');
  assert.deepEqual(counted([cite(1)],[two,{...loud,passages:loud.passages.map((item,at)=>({...item,heardFrom:at?null:own('合成甲')}))}]),[1,0,0],'and so does one that leaves out half, cut otherwise');
});

test('versions of one source never add to each other',()=>{
  assert.deepEqual(counted([cite(1),cite(101)],[source(1,'合成甲',[own('合成甲')]),source(101,'合成甲',[own('合成甲')])]),[1,1,1]);
  const report={kind:'report'} as const,moved=[source(1,'合成周刊',[own('合成甲')],report),source(101,'合成周刊',[own('合成丙')],report),source(2,'合成乙',[own('合成甲')],report)];
  assert.deepEqual(counted([cite(1),cite(101)],moved),[1,0,0],'they lead to two speakers');
  assert.deepEqual(counted([cite(1),cite(101),cite(2)],moved),[1,1,0],'one of whom counts already');
  const page=source(1,'合成周刊',[own('合成甲'),own('合成乙')],{kind:'report'}),later=source(101,'合成周刊',[own('合成甲'),own('合成丙')],{kind:'report'});
  assert.deepEqual(counted([cite(1),cite(1,2),cite(101)],[page,later]),[1,1,0],'only the speaker in every version counts');
  assert.deepEqual(counted([cite(1),cite(1,2)],[page,later]),[2,2,0],'within one version two speakers are two');
  const relays=[source(2,'合成早报',[from(1)],{kind:'report'}),source(3,'合成晚报',[from(101)],{kind:'report'})];
  assert.deepEqual(counted([cite(2),cite(3)],[...relays,...moved.slice(0,2)]),[1,0,0],'also when reports point at them');
  assert.deepEqual(counted([cite(4),cite(3)],[...relays,source(4,'合成午报',[from(2)],{kind:'report'}),...moved.slice(0,2)]),[1,0,0],'and when that takes one more report');
  assert.deepEqual([counted([cite(2),cite(101)],[...relays,moved[1]!]),counted([cite(1),cite(101)],[moved[1]!])],[[1,1,0],[1,1,0]],'or when one version is not here');
  assert.deepEqual(counted([cite(1),cite(101,2)],[source(1,'合成甲',[own('合成甲')]),source(101,'合成甲',[own('合成甲'),null])]),[1,1,1],'or when nobody knows who speaks in one of them');
  assert.deepEqual(counted([cite(1),cite(101,2)],[page,{...later,features:{...later.features,fingerprint:page.features.fingerprint},passages:page.passages}]),[2,2,0],'a new version with the same text is the same text');
});

test('nobody speaks in an unsigned source, whichever way it is reached',()=>{
  const plain=[source(1,null,[null]),source(101,null,[null])],relays=[source(2,'合成早报',[from(1)],{kind:'report'}),source(3,'合成晚报',[from(101)],{kind:'report'})];
  for(const cites of [[cite(1)],[cite(1),cite(101)],[cite(2)],[cite(2),cite(3)],[cite(1),cite(2),cite(3),cite(101)]])assert.deepEqual(counted(cites,[...plain,...relays]),[1,0,0]);
  assert.deepEqual(counted([cite(2)],[source(1,'合成甲',[null]),relays[0]!]),[1,0,0],'a signature alone does not say who speaks in the passage');
  assert.deepEqual(counted([cite(1)],[source(1,null,[own('合成甲')])]),[1,1,0],'someone named in it does');
});

test('one speaker counts once, whatever it is called',()=>{
  const spelled=['OpenCo','openco','ＯｐｅｎＣｏ',' OPENCO '].map((name,at)=>source(at+1,name,[own(name)]));
  assert.deepEqual(counted(spelled.map((_,at)=>cite(at+1)),spelled),[1,1,1],'case, width and spaces');
  assert.deepEqual(counted([cite(1),cite(5)],[...spelled,source(5,'合成戊',[pageOf(1)])],new Map([['Openco',uuid(23,1)]])),[1,1,1],'also against the names it is known by');
  const sources=[source(1,'合成甲',[own('合成甲')]),source(2,'合成甲',[own('合成甲')]),source(3,'合成甲有限公司',[own('合成甲有限公司')]),source(4,'合成丁',[pageOf(1)])];
  assert.deepEqual(counted([cite(1),cite(2)],sources),[1,1,1]);
  assert.deepEqual(counted([cite(1),cite(3)],sources),[2,2,2],'without an alias they are two names');
  const page=uuid(23,1),aliases=new Map([['合成甲',page],['合成甲有限公司',page]]);
  assert.deepEqual(counted([cite(1),cite(2),cite(3),cite(4)],sources,aliases),[1,1,1]);
  assert.deepEqual(counted([cite(4)],sources),[1,1,0],'someone named by a page is a speaker, not an original');
  assert.deepEqual(counted([cite(1)],[source(1,'合成甲',[pageOf(1)])],aliases),[1,1,1],'its own words, named by its page');
  const inc=[source(1,'OpenCo Inc',[own('OpenCo Inc')]),source(2,'OpenCo',[own('openco')]),source(3,'合成丁',[pageOf(1)],{kind:'report'})];
  assert.deepEqual(counted([cite(1),cite(2)],inc,new Map([['OpenCo Inc','OpenCo']])),[1,1,1],'an alias may lead to another name');
  for(const pairs of [[['OpenCo Inc','OpenCo'],['openco',page]],[['OpenCo',page],['OpenCo Inc','OPENCO']]] as const)assert.deepEqual(counted([cite(1),cite(2),cite(3)],inc,new Map(pairs)),[1,1,1],'and that one to a page');
});

test('a source that was signed anew has one speaker under both names',()=>{
  const old=source(1,'合成甲',[own('合成甲')]),anew=source(101,'合成甲新名',[own('合成甲新名')]),report=source(2,'合成乙',[own('合成甲')],{kind:'report'});
  assert.deepEqual(counted([cite(1),cite(101)],[old,anew]),[1,1,1]);
  assert.deepEqual(counted([cite(101),cite(2)],[old,anew,report]),[1,1,1],'also when only the new version is cited');
  assert.deepEqual(counted([cite(101),cite(2)],[anew,report]),[2,2,1],'but the old version has to be among the sources, or nobody can tell');
  const twice=source(201,'合成甲再改',[own('合成甲再改')]);twice.record.ref.objectId=old.record.ref.objectId;
  assert.deepEqual(counted([cite(201),cite(2)].map(item=>item.sourceRef.versionId===uuid(22,201)?{...item,sourceRef:twice.record.ref}:item),[twice,anew,old,report]),[1,1,1],'however often');
});

test('whoever is named counts, and all that leads nowhere adds one at most',()=>{
  const sources=[source(1,'合成甲',[own('合成甲')]),source(2,'合成乙',[null,own('合成某人')],{kind:'report'}),source(3,'合成丙',[null,own('合成另一人'),own('合成甲')])];
  assert.deepEqual(counted([cite(3)],sources),[1,0,0],'null is not taken for its own words');
  assert.deepEqual(counted([cite(2),cite(3)],sources),[1,0,0],'two of them are still one');
  assert.deepEqual(counted([cite(2,2)],sources),[1,1,0],'a name is a speaker, though not first-hand');
  assert.deepEqual(counted([cite(2),cite(2,2),cite(3),cite(3,2)],sources),[2,2,0],'another passage of a source that counts already adds nothing');
  assert.deepEqual(counted([cite(1),cite(2),cite(3,2)],sources),[3,2,1]);
  assert.deepEqual(counted([cite(1),cite(3,3)],sources),[1,1,1],'a name that is already counted adds nothing');
  assert.deepEqual(counted([cite(9),cite(1,7)],sources),[1,0,0],'a missing source or passage leads nowhere');
  assert.deepEqual(counted([],sources),[0,0,0]);
  const silent=source(4,'合成甲',[null]);
  assert.deepEqual(counted([cite(1),cite(4)],[...sources,silent]),[1,1,1],'it may well be the one who published it');
  assert.deepEqual(counted([cite(1),cite(5)],[...sources,silent,source(5,'合成戊',[from(4)],{kind:'report'})]),[1,1,1],'also when a report points at it');
  assert.deepEqual(counted([cite(1),cite(3)],sources),[1,1,1],'or someone who is named elsewhere in it');
});

test('a report counts through what it passes on, step by step',()=>{
  const first=source(1,'合成甲',[own('合成甲')]),second=source(2,'合成乙',[own('合成乙')]);
  const report=source(3,'合成周刊',[from(1),from(2)],{kind:'report'}),digest=source(4,'合成文摘',[from(1),own('合成甲')],{kind:'report'}),chain=source(5,'合成晚报',[from(4)],{kind:'report'});
  const all=[first,second,report,digest,chain];
  assert.deepEqual(counted([cite(1),cite(3)],all),[1,1,1],'the report adds nothing to the original it repeats');
  assert.deepEqual(counted([cite(3),cite(3,2)],all),[2,2,2],'two originals in one report are two');
  assert.deepEqual(counted([cite(5)],all),[1,1,0],'followed through another report, where one speaker goes by name and by pointer');
  assert.deepEqual(counted([cite(1),cite(5)],all),[1,1,1]);
  assert.deepEqual(counted([cite(6),cite(6,2)],[...all,source(6,'合成晨报',[from(3),own('合成戊')],{kind:'report'})]),[2,1,0],'someone else in the same report is no reason to drop it');
  const quoted=source(10,'合成早报',[own('合成某人')],{kind:'report'});
  assert.deepEqual(counted([cite(10),cite(11)],[quoted,source(11,'合成夜报',[from(10)],{kind:'report'})]),[1,1,0],'followed to the one person both had it from');
  const morning=source(6,'合成晨报',[from(3)],{kind:'report'});
  assert.deepEqual(counted([cite(6)],[...all,morning]),[1,0,0],'no telling which of two originals it was');
  assert.deepEqual(counted([cite(6),cite(2)],[...all,morning]),[1,1,1],'one of them counts already');
  assert.deepEqual(counted([cite(6),cite(9)],[...all,morning,source(9,'合成丙',[own('合成丙')])]),[2,1,1],'neither of them does');
  for(const kinds of [['commentary','data'],['data','commentary']] as const)assert.deepEqual(counted([cite(9)],[source(7,'合成戊',[own('合成戊'),from(8)],{kind:kinds[0]}),source(8,'合成戊',[own('合成戊')],{kind:kinds[1]}),source(9,'合成己',[from(7)],{kind:'report'})]),[1,1,0],'one speaker, but no telling whether it was the original');
  const talk=source(7,'合成评论',[own('合成评论'),from(1)],{kind:'commentary'});
  for(const kind of ['commentary','original_document'] as const){
    const both=[first,{...talk,features:{...talk.features,kind}},source(8,'合成转载',[from(7)],{kind:'report'})];
    assert.deepEqual([counted([cite(8)],both),counted([cite(1),cite(8)],both)],[[1,0,0],[1,1,1]],'the pointer does not say which of the two spoke');
  }
  for(const heard of [[null],[],[own('合成新件'),null]])assert.deepEqual(counted([cite(8)],[source(9,'合成新件',heard),source(8,'合成转载',[from(9)],{kind:'report'})]),[1,0,0],'nobody has looked at all of it yet');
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
  const third=source(3,'合成丙',[own('合成丙')]),fifth=source(5,'合成戊',[own('合成戊')]),report={kind:'report'} as const;
  const both=source(2,'合成乙',[own('合成丙'),own('合成乙')],report),two=source(2,'合成乙',[own('合成丙'),own('合成丁')],report);
  assert.deepEqual([counted([cite(1)],[first,both]),counted([cite(1),cite(5)],[first,both,fifth])],[[1,1,0],[2,2,1]],'with words of its own it stays the one named');
  assert.deepEqual([counted([cite(1),cite(3)],[first,both,third]),counted([cite(1),cite(2)],[first,both])],[[1,1,1],[1,1,0]],'but it may have been the third speaking, who counts already');
  assert.deepEqual(counted([cite(1),cite(4)],[first,both,source(4,'合成丁',[own('合成己')],report),source(6,'合成己',[own('合成己'),own('合成丙')])]),[1,1,0],'two who pass on the same third may both mean that one');
  for(const [heard,together] of [[[null],2],[[own('合成丙'),null],1],[[own('合成乙'),null],2]] as const){const second=source(2,'合成乙',[...heard],report);
    assert.deepEqual([counted([cite(1)],[first,second]),counted([cite(1),cite(3)],[first,second,third])],[[1,0,0],[together,1,1]],'as long as one passage of theirs does not say, nobody knows');}
  for(const [heard,more] of [[[own('合成乙')],[source(4,'合成乙',[],report)]],[[own('合成乙'),from(99)],[]],[[own('合成乙'),from(2)],[]]] as const)
    assert.deepEqual(counted([cite(1)],[first,source(2,'合成乙',[...heard],report),...more]),[1,0,0],'nor when nobody has looked at one of their sources, or it points at one that is not here, or at itself');
  assert.deepEqual(counted([cite(1),cite(2),cite(2,2)],[first,two]),[2,2,0],'passes on two others, and both count already');
  assert.deepEqual([counted([cite(1)],[first,two]),counted([cite(1),cite(3)],[first,two,third]),counted([cite(1),cite(5)],[first,two,fifth])],[[1,0,0],[1,1,1],[2,1,1]],'one of two others');
  for(const pair of [[2,4],[4,2]] as const)assert.deepEqual(counted([cite(1),cite(5)],[first,source(pair[0],'合成乙',[own('合成乙')]),source(pair[1],'合成乙',[own('合成丙')],report),fifth]),[2,2,1],'words of its own in any of its sources');
  assert.deepEqual(counted([cite(1),cite(3)],[first,source(2,'合成乙',[own('合成乙')],{fingerprint:'f'.repeat(64),publishedAt:'2026-05-02'}),source(3,'合成丙',[own('合成丙')],{fingerprint:'f'.repeat(64)}),source(4,'合成丁',[own('合成丙')],{kind:'report'})]),[1,0,0],'two who each claim one text');
  assert.deepEqual(counted([cite(1),cite(4)],[first,source(2,'合成乙',[own('合成乙')],{fingerprint:'f'.repeat(64)}),source(3,'合成丙',[own('合成丙')],{fingerprint:'f'.repeat(64)}),source(4,'合成丁',[own('合成丙')],{kind:'report'})]),[1,0,0],'also when it is reached through either name');
});

test('the surest are counted first, and the order in which anything arrives does not matter',()=>{
  // Each of these three has words of its own and passes on two others. The one in the middle shares one with each of the other two.
  const relay=(index:number,name:string,...others:string[])=>[source(index,name,[own(name)]),source(index+10,name,others.map(own),{kind:'report'}),source(index+20,`合成 ${index}`,[own(name)],{kind:'report'})];
  const wide=[...relay(1,'k','q1','q2'),...relay(2,'a','q2','q3'),...relay(3,'m','q3','q4')],cites=[cite(21),cite(22),cite(23)],known=[...cites,cite(11),cite(13,2)];
  for(const aliases of [[['a','zz']],[['zz','a']]] as const)for(const order of [cites,[...cites].reverse()])assert.deepEqual(counted(order,wide,new Map(aliases)),[1,1,0],'whichever name comes first');
  for(const order of [known,[...known].reverse()])assert.deepEqual(counted(order,wide),[3,3,0],'the two who are certain, and the only one who is neither of them');
  const broad=[...relay(4,'b','q5','q6'),...relay(5,'n','q5'),...relay(6,'o','q6')];
  assert.deepEqual(counted([cite(24),cite(25),cite(26)],broad),[2,2,0],'whoever may be the most people comes last');
});

test('a source that points at itself has not said who speaks, so a copy that came later does not get its words',()=>{
  const same={fingerprint:'7'.repeat(64)},copy=(heard:(HeardFrom|null)[])=>source(2,'合成乙',heard,{...same,kind:'report',publishedAt:'2026-05-02'}),late=copy([own('合成乙'),own('合成甲')]);
  const first=(heard:HeardFrom)=>source(1,'合成甲',[heard,own('合成甲')],same);
  assert.deepEqual([counted([cite(1)],[first(from(1)),late]),counted([cite(1),cite(1,2)],[first(from(1)),late])],[[1,0,0],[1,1,1]],'one speaker, not two');
  assert.deepEqual(counted([cite(1),cite(1,2)],[first(from(101)),late,source(101,'合成甲',[from(1),own('合成甲')],same)]),[1,1,1],'nor when it points at its own other version');
  assert.deepEqual(counted([cite(1),cite(1,2)],[first(own('合成甲')),copy([from(1),from(1)])]),[1,1,1],'one copy that points at another leaves it to that one');
  assert.deepEqual([[cite(1)],[cite(1),cite(1,2)]].map(cites=>counted(cites,[first(from(2)),copy([from(1),own('合成甲')])])),[[1,0,0],[1,1,1]],'and when both do that, nobody has said');
});
test('sources that point at each other come to an end',()=>{
  const ring=[source(1,'合成甲',[from(2)],{kind:'report'}),source(2,'合成乙',[from(3)],{kind:'report'}),source(3,'合成丙',[from(1)],{kind:'report'})];
  assert.deepEqual(counted([cite(1),cite(2),cite(3)],ring),[1,0,0]);
  assert.deepEqual(counted([cite(1)],[source(1,'合成甲',[from(1)])]),[1,0,0]);
  assert.deepEqual(counted([cite(1),cite(2)],[source(1,'合成甲',[own('合成乙')]),source(2,'合成乙',[own('合成甲')])]),[1,0,0],'by name as well');
  assert.deepEqual(counted([cite(1),cite(2)],[source(1,'合成甲',[from(2)]),source(2,'合成乙',[from(1),own('合成乙')])]),[1,1,1],'whoever speaks somewhere in the ring is the only one it can be');
});
test('very many copies of one long text, each cut otherwise, are each looked at once',()=>{
  const passages=Array.from({length:400},(_,at)=>own(`合成 ${at%5}`)),started=performance.now();
  const copies=Array.from({length:60},(_,copy)=>{const made=source(copy+1,`合成报 ${copy}`,passages,{fingerprint:'7'.repeat(64)});return {...made,passages:made.passages.map(item=>({...item,text:`合成的第 ${copy} 种切法 ${item.id}`}))};});
  assert.deepEqual(counted(copies.map((_,at)=>cite(at+1)),copies),[1,0,0]);assert.ok(performance.now()-started<10_000);
});
test('a source that is reached in very many ways is looked at once',()=>{
  const all=Array.from({length:60},(_,at)=>source(at+1,'合成甲',at?Array.from({length:at},(_,before)=>from(before+1)):[own('合成甲')]));
  assert.deepEqual(counted(all.map((_,at)=>cite(at+1)),all),[1,1,1]);
});

/** What is in a world, by name. */
function kindsOf(sources:readonly CountedSource[]):string[]{
  const versionOf=(source:CountedSource)=>source.record.ref.versionId,signedBy=({features:{publisher}}:CountedSource)=>publisher&&nameKey(publisher),said=(source:CountedSource)=>source.passages.flatMap(({heardFrom})=>heardFrom??[]);
  const leads=(source:CountedSource)=>sources.filter(other=>other!==source&&said(source).some(from=>'sourceRef' in from?from.sourceRef.versionId===versionOf(other):'name' in from&&nameKey(from.name)===signedBy(other)&&signedBy(other)!==signedBy(source)));
  const reach=(from:CountedSource)=>{const found=new Set(leads(from));for(const one of found)for(const other of leads(one))found.add(other);return found;};
  const some=(test:(one:CountedSource,other:CountedSource)=>boolean)=>sources.some(one=>sources.some(other=>one!==other&&test(one,other))),copies=(one:CountedSource,other:CountedSource)=>one.features.fingerprint===other.features.fingerprint;
  return Object.entries({
    'passages nobody labelled':sources.some(one=>one.passages.some(item=>!item.heardFrom)),
    'passages that point at their own source':sources.some(one=>said(one).some(from=>'sourceRef' in from&&from.sourceRef.versionId===versionOf(one))),
    copies:some(copies),
    'copies cut otherwise':some((one,other)=>copies(one,other)&&one.passages.some((item,at)=>other.passages[at]?.text!==item.text)),
    'signed anew':some((one,other)=>one.record.ref.objectId===other.record.ref.objectId&&signedBy(one)!==signedBy(other)),
    'one that points at all the others':sources.some(one=>one.passages.length>6&&leads(one).length>3),
    rings:sources.some(one=>reach(one).has(one)),
    'own words and those of others':sources.some(one=>said(one).some(from=>'name' in from&&nameKey(from.name)===signedBy(one))&&said(one).some(from=>'name' in from&&nameKey(from.name)!==signedBy(one))),
  }).flatMap(([kind,there])=>there?[kind]:[]);
}
/**
 * Small made-up worlds in which it is known who really said each passage. What is written down is true, though much of it is missing, or claimed by
 * a copy that came later: passages nobody labelled, copies that were cut otherwise, sources signed with a new name, names known by an alias only,
 * one source that points at all the others, passages that point at the very source they are in, rings, and people who say something of their own and
 * pass on others as well. In half of them only what one or two people said is cited. `kinds` tells which of all that is in this one.
 */
function world(seed:number){
  const {next,pick}=seededRandom(seed);
  interface Made {index:number;by:string|null;said:string[];heard:(HeardFrom|null)[];texts:string[];over:Partial<Source['features']>}
  const people=['Ann','Ben','Cas','Dee'],made:Made[]=[],aliases=new Map<string,string>(),called=new Map<string,HeardFrom[]>();
  const names=(who:string)=>called.get(who)??called.set(who,[own(who),own(` ${who.toLowerCase()} `)]).get(who)!,name=(who:string)=>pick(names(who));
  people.forEach((who,at)=>{
    if(!next(3)){aliases.set(`${who} Inc`,who);names(who).push(own(`${who} Inc`));}
    if(!next(4)){aliases.set(who,uuid(23,at));names(who).push(pageOf(at));}
  });
  const signed=(who:string)=>(pick(names(who).filter(item=>'name' in item)) as {name:string}).name;
  /** Everything here is true: who said it, where it was read, or who else had it out. */
  const heardOf=(into:Made,from:Made,at:number)=>pick<HeardFrom|null>([null,name(from.said[at]!),name(from.said[at]!),{sourceRef:refOf(from.index)},{sourceRef:refOf(next(3)?from.index:into.index)},from.by===null||from.by===into.by?null:name(from.by)]);
  const relay=(into:Made,from:Made)=>{const at=next(from.said.length);into.said.push(from.said[at]!);into.heard.push(heardOf(into,from,at));into.texts.push(`Words ${into.index} ${into.texts.length}. More of them.`);};
  function make(index:number,by:string|null,own_:number,from:readonly Made[],over:Partial<Source['features']>={}):Made{
    const item:Made={index,by,said:[],heard:[],texts:[],over:{publisher:by===null?null:signed(by),kind:pick(['original_document','data','report','unknown']),...over}};
    for(let at=0;at<own_;at+=1){item.said.push(by??pick(people));item.heard.push(pick<HeardFrom|null>([null,{sourceRef:refOf(index)},...Array.from({length:6},()=>name(item.said[at]!))]));item.texts.push(`Words ${index} ${at}. More of them.`);}
    for(const one of from)relay(item,one);
    made.push(item);return item;
  }
  for(let index=1;index<=4;index+=1)make(index,next(6)?pick(people):null,1+next(2),made.length&&!next(3)?[pick(made)]:[]);
  for(let index=5;index<=8;index+=1)make(index,next(5)?`Paper ${index}`:null,next(4)?0:1,index===8&&!next(3)?[...made]:Array.from({length:1+next(2)},()=>pick(made)));
  // Whoever is written about later on may have been passed on earlier: that makes the rings.
  for(let round=next(4);round>0;round-=1)relay(pick(made),pick(made));
  const versions=made.filter(item=>item.by!==null&&!next(4)).map((of):Made=>{
    const by=of.by!,renamed=next(2)?`${by} New`:null,same=!next(3),over={...of.over,publisher:renamed??signed(by),fingerprint:same?of.over.fingerprint??String(of.index).padStart(64,'0'):String(900+of.index).padStart(64,'0')};
    if(renamed)names(by).push(own(renamed));
    return {...of,index:100+of.index,over,heard:of.said.map((who,at)=>pick([of.heard[at]!,of.heard[at]!,null,name(who),name(who),{sourceRef:refOf(100+of.index)}])),texts:same?of.texts:of.texts.map(text=>`Anew ${text}`)};
  });
  made.push(...versions);
  for(let index=10;index<=12;index+=1){
    const of=pick(made),by=pick([null,`Copy ${index}`,`Copy ${index}`]),halves=!next(3),item:Made={index,by,said:[],heard:[],texts:[],over:{...of.over,fingerprint:of.over.fingerprint??String(of.index).padStart(64,'0'),publisher:by,kind:pick(['report','original_document','unknown'])}};
    of.said.forEach((who,at)=>{for(const text of halves?of.texts[at]!.split(/(?<=\.) /):[of.texts[at]!]){item.said.push(who);item.texts.push(text);
      item.heard.push(pick<HeardFrom|null>([of.heard[at]!,of.heard[at]!,null,name(who),{sourceRef:refOf(of.index)},{sourceRef:refOf(index)},by===null?null:name(by)]));}});
    made.push(item);
  }
  for(let index=13;index<=16;index+=1)make(index,next(5)?`Paper ${index}`:null,0,Array.from({length:1+next(2)},()=>pick(made)));
  const sources=made.map(({index,heard,texts,over}):CountedSource=>{const {publisher,...rest}=over,whole=source(index,publisher??null,heard,rest);return {...whole,passages:whole.passages.map((item,at)=>({...item,text:texts[at]!}))};});
  const cites:Cite[]=[],speakers=new Set<string>(),only=next(2)?[pick(made.flatMap(item=>item.said)),pick(made.flatMap(item=>item.said))]:null;
  for(const {index,said} of made)said.forEach((who,at)=>{if(only?.includes(who)??true)if(!next(4)){cites.push(cite(index,at+1));speakers.add(who);}});
  return {sources,cites,speakers:speakers.size,aliases,pick,kinds:[...kindsOf(sources),...aliases.size?['aliases']:[],...only?['one or two speakers']:[]]};
}
test('it never counts more speakers than there are, and nothing uncertain makes it count more',t=>{
  let found=0,sure=0;const worlds=new Set<string>(),seen=new Map<string,number>();
  for(let seed=1;seed<=3000;seed+=1){
    const {sources,cites,speakers,aliases,pick,kinds}=world(seed),count=(cited:Cite[],held:CountedSource[])=>counted(cited,held,aliases) as [number,number,number],[independent,traced,firstHand]=count(cites,sources);
    assert.ok(traced<=speakers&&firstHand<=traced&&independent-traced<=1&&independent>=traced,`world ${seed}: ${[independent,traced,firstHand,speakers].join(' ')}`);
    assert.deepEqual(count([...cites].reverse(),[...sources].reverse()),[independent,traced,firstHand],`world ${seed}, the other way round`);
    worlds.add(JSON.stringify([cites.map(item=>item.sourceRef.versionId+item.passage),sources.map(({features,passages})=>[features.publisher,features.fingerprint,features.kind,passages])]));for(const kind of kinds)seen.set(kind,(seen.get(kind)??0)+1);
    const vague=[source(40,null,[null]),source(41,pick(['Ann','Paper 5',null]),[null,from(pick([1,5,7,99]))],{kind:'report'}),source(42,'Digest',[own('Ann'),own('Zoe')],{kind:'report'}),source(43,'Weekly',[from(42)],{kind:'report'}),source(44,'Daily',[own('Digest')],{kind:'report'})];
    const [,before,original]=count(cites,[...sources,...vague]);
    for(const more of [cite(40),cite(41),cite(43),cite(44),cite(77)]){
      const [all,some,first]=count([...cites,more],[...sources,...vague]);
      assert.ok(some<=before&&first<=original&&all<=before+1,`world ${seed}: something uncertain counted`);
    }
    found+=traced;sure+=speakers;
  }
  t.diagnostic(`${worlds.size} different worlds; ${found} of ${sure} speakers found; ${[...seen].map(([kind,times])=>`${kind}: ${times}`).join(', ')}`);
  assert.ok(found>sure/3,`it still finds ${found} of ${sure}`);
  assert.ok(worlds.size>2990&&seen.size===10&&[...seen.values()].every(times=>times>300),'each world is another one, and each kind is in many of them');
});
