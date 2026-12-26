import test from 'node:test';
import assert from 'node:assert/strict';
import {confidenceOf,countIndependent,type Cite,type Claim,type CountedSource,type HeardFrom,type Source} from '../src/v2/index.js';
import {createDemo} from '../src/v2/demo.js';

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

test('copies are one text, and it belongs to whoever any of them names',()=>{
  const same={fingerprint:'f'.repeat(64)},first=source(1,'合成甲',[own('合成甲')],same);
  const copy=(heard:HeardFrom|null,over:Partial<Source['features']>={})=>source(2,'合成乙',[heard],{...same,kind:'report',publishedAt:'2026-05-02',...over});
  for(const [heard,why] of [[null,'the copy does not say'],[own('合成甲'),'the copy says the same'],[from(1),'the copy points at the original']] as const){
    assert.deepEqual(counted([cite(1),cite(2)],[copy(heard),first]),[1,1,1],why);
    assert.deepEqual(counted([cite(2)],[copy(heard),first]),[1,1,1],`${why}, so it leads to the original`);
  }
  for(const heard of [own('合成某人'),own('合成乙')])for(const publishedAt of ['2026-05-02',null])for(const cites of [[cite(1),cite(2)],[cite(1)],[cite(2)]]){
    assert.deepEqual(counted(cites,[first,copy(heard,{publishedAt})]),[1,0,0],'they name two speakers, whichever of them is the older');
    const report=source(3,'合成丙',[own('合成甲')],{kind:'report'}),other=source(4,'合成甲',[own('合成甲')]);
    assert.deepEqual(counted([...cites,cite(3)],[first,copy(heard,{publishedAt}),report]),[1,0,0],'nor does a name help that only leads there');
    assert.deepEqual(counted([...cites,cite(3)],[first,copy(heard,{publishedAt}),report,other]),[1,1,0],'one of them counts already');
  }
  assert.deepEqual(counted([cite(1),cite(2)],[source(1,'合成甲',[null],same),copy(own('合成甲'))]),[1,1,1],'only the copy names the speaker, who published the text');
  assert.deepEqual(counted([cite(1)],[first,source(3,'合成甲',[null],{...same,kind:'unknown'})]),[1,1,1],'nobody has said yet what the second one is');
  assert.deepEqual(counted([cite(1)],[first,source(3,'合成甲',[null],{...same,kind:'commentary'})]),[1,1,0],'the speaker has it out as an original and as a commentary');
  assert.deepEqual(counted([cite(2)],[copy(own('合成乙'),{kind:'unknown'})]),[1,1,0]);
  assert.deepEqual(counted([cite(1),cite(2)],[first,copy(own('合成乙'),{fingerprint:'e'.repeat(64)})]),[2,2,1],'two different texts are two');
  const recut=(...words:string[])=>{const cut=copy(null);return {...cut,passages:words.map((text,at)=>({id:`p${at+1}`,text,heardFrom:own(at?'合成某人':'合成甲')}))};};
  assert.deepEqual(counted([cite(1)],[first,recut('合成的一段。','合成的另一段。')]),[1,1,1],'the same passage in both');
  assert.deepEqual(counted([cite(1)],[first,recut('合成的','一段。')]),[1,0,0],'a copy that was cut otherwise may mean anyone it names');
  const loud=recut('合成的','一段。'),silent:CountedSource={...loud,passages:loud.passages.map(item=>({...item,heardFrom:null}))},two=source(1,'合成甲',[own('合成甲'),own('合成某人')],same);
  assert.deepEqual([counted([cite(1)],[two,silent]),counted([cite(2)],[two,silent])],[[1,1,1],[1,0,0]],'one that names nobody changes nothing, though its own passages may be from either');
});

test('versions of one source never add to each other',()=>{
  assert.deepEqual(counted([cite(1),cite(101)],[source(1,'合成甲',[own('合成甲')]),source(101,'合成甲',[own('合成甲')])]),[1,1,1]);
  const renamed=[source(1,'合成甲',[own('合成甲')]),source(101,'合成甲新名',[own('合成甲新名')]),source(2,'合成乙',[own('合成甲')],{kind:'report'})];
  assert.deepEqual(counted([cite(1),cite(101)],renamed),[1,0,0],'they lead to two speakers');
  assert.deepEqual(counted([cite(1),cite(101),cite(2)],renamed),[1,1,0],'one of whom counts already');
  const page=source(1,'合成周刊',[own('合成甲'),own('合成乙')],{kind:'report'}),later=source(101,'合成周刊',[own('合成甲'),own('合成丙')],{kind:'report'});
  assert.deepEqual(counted([cite(1),cite(1,2),cite(101)],[page,later]),[1,1,0],'only the speaker in every version counts');
  assert.deepEqual(counted([cite(1),cite(1,2)],[page,later]),[2,2,0],'within one version two speakers are two');
  const relays=[source(2,'合成早报',[from(1)],{kind:'report'}),source(3,'合成晚报',[from(101)],{kind:'report'})];
  assert.deepEqual(counted([cite(2),cite(3)],[...relays,...renamed.slice(0,2)]),[1,0,0],'also when reports point at them');
  assert.deepEqual(counted([cite(4),cite(3)],[...relays,source(4,'合成午报',[from(2)],{kind:'report'}),...renamed.slice(0,2)]),[1,0,0],'and when that takes one more report');
  assert.deepEqual([counted([cite(2),cite(101)],[...relays,renamed[1]!]),counted([cite(1),cite(101)],[renamed[1]!])],[[1,1,1],[1,1,1]],'or when one version is not here');
  assert.deepEqual(counted([cite(1),cite(101,2)],[renamed[0]!,source(101,'合成乙',[own('合成乙'),null])]),[1,1,1],'or when nobody knows who speaks in one of them');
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
  assert.deepEqual(counted([cite(1),cite(4)],[...sources,source(4,'合成甲',[null])]),[1,1,1],'it may well be the one who published it');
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
  const both=source(2,'合成乙',[own('合成丙'),own('合成乙')],{kind:'report'}),two=source(2,'合成乙',[own('合成丙'),own('合成丁')],{kind:'report'}),unknown=source(2,'合成乙',[null],{kind:'report'});
  for(const [second,why] of [[both,'has words of its own'],[unknown,'nobody knows from whom']] as const){
    assert.deepEqual(counted([cite(1)],[first,second]),[1,1,0],why);
    assert.deepEqual(counted([cite(1),cite(3)],[first,second,source(3,'合成丙',[own('合成丙')])]),[2,2,1],`${why}, so it stays the one named`);
  }
  const third=source(3,'合成丙',[own('合成丙')]),fifth=source(5,'合成戊',[own('合成戊')]);
  assert.deepEqual(counted([cite(1),cite(2),cite(2,2)],[first,two]),[2,2,0],'passes on two others, and both count already');
  assert.deepEqual([counted([cite(1)],[first,two]),counted([cite(1),cite(3)],[first,two,third]),counted([cite(1),cite(5)],[first,two,fifth])],[[1,0,0],[1,1,1],[2,1,1]],'one of two others');
  for(const pair of [[2,4],[4,2]] as const)assert.deepEqual(counted([cite(1),cite(3)],[first,source(pair[0],'合成乙',[own('合成乙')]),source(pair[1],'合成乙',[own('合成丙')],{kind:'report'}),source(3,'合成丙',[own('合成丙')])]),[2,2,1],'words of its own in any of its sources');
  assert.deepEqual(counted([cite(1),cite(3)],[first,source(2,'合成乙',[own('合成乙')],{fingerprint:'f'.repeat(64),publishedAt:'2026-05-02'}),source(3,'合成丙',[own('合成丙')],{fingerprint:'f'.repeat(64)}),source(4,'合成丁',[own('合成丙')],{kind:'report'})]),[1,0,0],'two who each claim one text');
  assert.deepEqual(counted([cite(1),cite(4)],[first,source(2,'合成乙',[own('合成乙')],{fingerprint:'f'.repeat(64)}),source(3,'合成丙',[own('合成丙')],{fingerprint:'f'.repeat(64)}),source(4,'合成丁',[own('合成丙')],{kind:'report'})]),[1,0,0],'also when it is reached through either name');
});

test('sources that point at each other come to an end',()=>{
  const ring=[source(1,'合成甲',[from(2)],{kind:'report'}),source(2,'合成乙',[from(3)],{kind:'report'}),source(3,'合成丙',[from(1)],{kind:'report'})];
  assert.deepEqual(counted([cite(1),cite(2),cite(3)],ring),[1,0,0]);
  assert.deepEqual(counted([cite(1)],[source(1,'合成甲',[from(1)])]),[1,0,0]);
  assert.deepEqual(counted([cite(1),cite(2)],[source(1,'合成甲',[own('合成乙')]),source(2,'合成乙',[own('合成甲')])]),[1,0,0],'by name as well');
});

/** Small made-up worlds in which it is known who really said each passage. What is written down about them is true, though much of it is missing. */
function world(seed:number){
  let state=seed;const next=(below:number)=>{state=(state*1103515245+12345)%2147483648;return Math.floor(state/65536)%below;},pick=<T,>(from:readonly T[])=>from[next(from.length)]!;
  const spelled=(name:string)=>pick([name,name.toLowerCase(),` ${name}`]),sources:CountedSource[]=[],truth=new Map<string,string>(),plain=new Set<string>();
  const add=(index:number,publisher:string|null,heard:(HeardFrom|null)[],said:string[],over:Partial<Source['features']>)=>{
    sources.push(source(index,publisher,heard,over));said.forEach((name,at)=>truth.set(`${index}#${at+1}`,name));
    if(heard.every(Boolean))plain.add(String(index));
  };
  const people=['Ann','Ben','Cas','Dee'],said=(index:number)=>sources.find(item=>item.record.ref.versionId===uuid(22,index))!.passages.map((_,at)=>truth.get(`${index}#${at+1}`)!);
  for(let index=1;index<=4;index+=1){
    const name=pick(people),count=1+next(2);
    add(index,next(5)?spelled(name):null,Array.from({length:count},()=>next(4)?own(spelled(name)):null),Array.from({length:count},()=>name),{kind:pick(['original_document','data','report','unknown'])});
  }
  for(let index=5;index<=9;index+=1){
    const told=Array.from({length:1+next(2)},()=>{const from=1+next(index-1);return {from,name:pick(said(from))};}),paper=`Paper ${index}`;
    add(index,next(5)?paper:null,told.map(({from:at,name})=>{
      const single=new Set(said(at)).size===1,known=plain.has(String(at))&&at>4?sources[at-1]!.features.publisher:null;
      return pick<HeardFrom|null>([null,own(spelled(name)),from(at),single&&known?own(known):own(name)]);
    }),told.map(item=>item.name),{kind:pick(['report','unknown','original_document'])});
  }
  for(let index=10;index<=12;index+=1){
    const at=1+next(9),of=sources[at-1]!,again=index===12,publisher=again?of.features.publisher:pick([null,`Copy ${index}`]);
    // A copy may claim the text for itself, as long as the other copy says otherwise.
    add(again?100+at:index,publisher,of.passages.map(({id,heardFrom})=>pick([heardFrom,null,own(truth.get(`${at}#${id.slice(1)}`)!),heardFrom&&publisher!==null&&!again?own(publisher):heardFrom])),said(at),{...of.features,publisher,kind:pick(['report','original_document'])});
    if(!again&&publisher!==null&&new Set(said(at)).size===1&&plain.has(String(at)))add(index+10,`Paper ${index+10}`,[pick([own(publisher),from(index)])],[said(at)[0]!],{kind:'report'});
  }
  const cites=[...truth.keys()].filter(()=>next(3)===0).map(key=>{const [index,passage]=key.split('#').map(Number) as [number,number];return cite(index,passage);});
  const speakers=new Set(cites.map(item=>truth.get(`${Number(item.sourceRef.versionId.slice(-12))}#${item.passage.slice(1)}`)));
  return {sources,cites,speakers:speakers.size,pick};
}
test('it never counts more speakers than there are, and nothing uncertain makes it count more',()=>{
  let found=0,sure=0;
  for(let seed=1;seed<=3000;seed+=1){
    const {sources,cites,speakers,pick}=world(seed),[independent,traced,firstHand]=counted(cites,sources) as [number,number,number];
    assert.ok(traced<=speakers&&firstHand<=traced&&independent-traced<=1&&independent>=traced,`world ${seed}: ${[independent,traced,firstHand,speakers].join(' ')}`);
    assert.deepEqual(counted([...cites].reverse(),[...sources].reverse()),[independent,traced,firstHand],`world ${seed}, the other way round`);
    const vague=[source(40,null,[null]),source(41,pick(['Ann','Paper 5',null]),[null,from(pick([1,5,7,99]))],{kind:'report'}),source(42,'Digest',[own('Ann'),own('Zoe')],{kind:'report'}),source(43,'Weekly',[from(42)],{kind:'report'}),source(44,'Daily',[own('Digest')],{kind:'report'})];
    for(const more of [cite(40),cite(41),cite(43),cite(44),cite(77)]){
      const [all,some,first]=counted([...cites,more],[...sources,...vague]) as [number,number,number],[,before,original]=counted(cites,[...sources,...vague]) as [number,number,number];
      assert.ok(some<=before&&first<=original&&all<=before+1,`world ${seed}: something uncertain counted`);
    }
    found+=traced;sure+=speakers;
  }
  assert.ok(found>sure/3,`it still finds ${found} of ${sure}`);
});
