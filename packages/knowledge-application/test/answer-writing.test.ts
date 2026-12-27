import test from 'node:test';
import assert from 'node:assert/strict';
import {AnswerSchema,ClaimSchema,QuestionDraftSchema,type Claim} from '@commerce/knowledge-contracts/v2';
import {askerOf,countAnswer,figuresIn,flawsOf,pointsOf,readReview,rootedSentences,ruleOn,type KeptSentence,type Point,type Sentence,type SentenceVerdict,type Shown} from '../src/answer-writing.ts';

/** Every name, number and sentence here is made up. */
const uuid=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,HASH='a'.repeat(64),V1=uuid(1),NOW='2026-03-01T00:00:00.000Z',BY={principalId:'writer',kind:'agent' as const,model:'made-up'};
const PASSAGES:Record<string,string>={
  'S1 p1':'2026 年 5 月，东港的渡轮停了 12 天，票价涨了 3.5%。','S1 p2':'市政府计划明年把渡轮增加到 40 艘。',
  'S2 p1':'In May 2026 the harbour spent $1.2 billion on 12,000 berths.','S2 p2':'| 码头 | 收入（亿元） |\n| 东港 | 12.5 |','S3 p1':'西港 3、4月没有停航，5-6月停了 7 天。'};
const SOURCES:Record<string,{title:string|null;publishedAt:string|null}>={S1:{title:'东港渡轮 2026 年公报',publishedAt:'2026-06-03'},S2:{title:null,publishedAt:null},S3:{title:'西港 2024 年公告',publishedAt:null}};
const cite=(at:string)=>({sourceRef:{domain:'source' as const,projectId:'demo',spaceId:'demo',objectId:uuid(10+Number(at[1])),versionId:V1,contentDigest:HASH},passage:at.split(' ')[1]!});
const claim=(id:number,cells:object,state:Claim['state']='standing'):Claim=>ClaimSchema.parse({id:uuid(id),version:V1,text:'东港的渡轮会增加',kind:'fact',times:{happened:null,published:null,learned:NOW,due:null},
  supports:[cite('S1 p2')],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:BY,independent:1,searchedAgainst:null,confidence:null,state,replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...cells});
const CLAIMS:Record<string,Claim>={
  C1:claim(21,{text:'东港有 30 艘渡轮',scope:'东港',confidence:'low'}),
  C2:claim(22,{text:'渡轮到年底会有 40 艘',kind:'forecast',because:[{id:uuid(21),version:V1}],times:{happened:null,published:null,learned:NOW,due:'2026-12-31'},
    forecast:{lookAt:'渡轮数',where:'公报',countsAsTrue:'40 艘以上',countsAsFalse:'不到 40 艘',saidBy:'海鸥研究所',saidOdds:0.7,ourOdds:null}}),
  C3:claim(23,{text:'停航是因为缺人',kind:'view',view:{saidBy:'Harbour Union',saidIn:cite('S1 p1')}}),
  C4:claim(24,{text:'东港停了 12 天'},'contested'),
  C5:claim(25,{text:'票价涨幅',kind:'number',number:{value:3.5,unit:'%',of:'票价',period:{from:'2026-05-01',to:'2026-05-31'},howCounted:null}})};
const shown:Shown={text:at=>PASSAGES[at],source:at=>SOURCES[at.split(' ')[0]!],cite:at=>PASSAGES[at]?cite(at):undefined,claim:label=>CLAIMS[label]};
const split=(asks:string,cells:object={})=>({asks,about:null,when:null,where:null,wants:'fact',words:[],...cells});
const points:Point[]=pointsOf('东港停了几天，票价涨了多少？',{points:[split('东港停了几天？'),split('东港票价涨了多少？')]}).points;
const sentence=(text:string,at:string[]=['S1 p1'],on:string|null=null,point='q1'):Sentence=>({id:'a1',point,text,at,claim:on});
const verdict=(cells:Partial<SentenceVerdict>={}):SentenceVerdict=>({sentence:'a1',reallyAnswers:'东港停了几天？',answers:'this',short:null,thereSaidAs:'fact',hereSaidAs:'fact',notBehindIt:null,conditionLeftOut:null,...cells});

test('a question falls into at most five points, and what is beyond that is named',()=>{
  const many=pointsOf('都说说',{points:Array.from({length:7},(_,index)=>split(`第${index}件？`))});
  assert.deepEqual([many.points.map(point=>point.id),many.left],[['q1','q2','q3','q4','q5'],['第5件？','第6件？']]);
  for(const raw of [null,'x',{},{points:[]},{points:[split('  '),{asks:1}]}])assert.deepEqual(pointsOf('东港停了几天？',raw),{points:[{id:'q1',asks:'东港停了几天？',about:null,when:null,where:null,wants:'fact',words:[]}],left:[]},JSON.stringify(raw));
  const one=pointsOf('东港停了几天',{points:[split('东港的渡轮停航多少天？',{words:[' 停航 ','停航',''],when:' '}),split('东港的渡轮停航多少天')]}).points;
  assert.deepEqual(one.map(({asks,words,when})=>({asks,words,when})),[{asks:'东港停了几天',words:['停航'],when:null}],'a single point keeps the words of whoever asked');
});

test('a sentence with neither a passage nor a claim behind it goes before anybody reviews it',()=>{
  const raw={sentences:[{point:'q1',text:'停了 12 天。',at:['S1 p1',' S1 p1 ','S9 p1'],claim:null},{point:'q2',text:'所以前景很好。',at:[],claim:null},{point:'q2',text:'编的出处。',at:['S9 p9'],claim:'C9'},
    {point:'q2',text:'有 30 艘。',at:[],claim:'C1'},{point:'q7',text:'没人问。',at:['S1 p1'],claim:null},{text:'坏的'}]};
  const {sentences,dropped}=rootedSentences(raw,points,shown);
  assert.deepEqual(sentences,[{id:'a1',point:'q1',text:'停了 12 天。',at:['S1 p1'],claim:null},{id:'a2',point:'q2',text:'有 30 艘。',at:[],claim:'C1'}]);
  assert.deepEqual(dropped.map(item=>item.why),['nothing_behind_it','nothing_behind_it','no_such_point','unreadable']);
  assert.deepEqual(rootedSentences('nonsense',points,shown),{sentences:[],dropped:[]});
  const flood=rootedSentences({sentences:Array.from({length:17},()=>raw.sentences[0])},points,shown);assert.deepEqual([flood.sentences.length,flood.dropped.map(item=>item.why)],[15,['too_many','too_many']]);
});

test('numbers and days have to be in what a sentence rests on',()=>{
  const good:[string,string[]][]=[['2026年5月停了12天，涨了 3.5%',['S1 p1']],['六月 3 日的公报说停了 12 天',['S1 p1']],['2026-06-03 登的',['S1 p1']],['2026 年 5 月花了 12 亿美元，有 1.2 万个泊位',['S2 p1']],
    ['收入 12.5 亿元',['S2 p2']],['5月、6月停了7天，3月没停',['S3 p1']],['东港停了，票价也涨了',['S1 p1']],['HBM3 和 Q3 都不算数字',['S1 p1']],['2024年6月停了7天',['S3 p1']]];
  for(const [text,at] of good)assert.deepEqual(flawsOf(sentence(text,at),shown),[],text);
  const bad:[string,string[],string[]][]=[['2025年5月停了12天',['S1 p1'],['2025年']],['7月停了 12 天',['S1 p1'],['7月']],['12月停了',['S1 p1'],['12月']],['涨了 5%',['S1 p1'],['5%']],['涨了 35%',['S1 p1'],['35%']],
    ['花了 1.2 亿美元',['S2 p1'],['1.2 亿']],['花了 120 亿美元',['S2 p1'],['120 亿']],['停了 12 天',['S1 p2'],['12']],['停了 7 天，有 9 艘',['S3 p1'],['9']],['收入 12.5月',['S2 p2'],['12.5月']]];
  for(const [text,at,loose] of bad)assert.deepEqual(flawsOf(sentence(text,at),shown).map(flaw=>/“(.+?)”/.exec(flaw)![1]),loose,text);
  for(const text of ['票价涨了 3.5%','5 月涨了 3.5%'])assert.deepEqual(flawsOf(sentence(text,[],'C5'),shown),[],text);
  assert.equal(flawsOf(sentence('票价涨了 4.5%',[],'C5'),shown).length,1);
  assert.deepEqual(figuresIn('10² 和 1,200 和 3千万 和 2 百分点').map(({value,scale})=>value*scale),[10,1200,3e7,2]);
});

test('a forecast and an opinion are told as such, with whose they are',()=>{
  assert.deepEqual(flawsOf(sentence('海鸥研究所预计年底有 40 艘，把握 70%',[],'C2'),shown),[]);assert.deepEqual(flawsOf(sentence('ｈａｒｂｏｕｒ union 说是因为缺人',[],'C3'),shown),[]);
  assert.match(flawsOf(sentence('年底会有 40 艘',[],'C2'),shown).join(),/预测.*海鸥研究所/);assert.match(flawsOf(sentence('停航是因为缺人',[],'C3'),shown).join(),/一家之言.*Harbour Union/);
  const rule=(text:string,at:string[],on:string|null,cells:Partial<SentenceVerdict>)=>ruleOn(sentence(text,at,on),points[0]!,verdict(cells),shown);
  assert.deepEqual(rule('渡轮增加到了 40 艘',['S1 p2'],null,{thereSaidAs:'plan',hereSaidAs:'fact'}),{outcome:'mend',problems:['原文是计划，这句说成了已经是这样']});
  assert.equal(rule('市政府计划增加到 40 艘',['S1 p2'],null,{thereSaidAs:'plan',hereSaidAs:'plan'}).outcome,'keep');
  assert.equal(rule('海鸥研究所：有 40 艘',[],'C2',{thereSaidAs:'fact',hereSaidAs:'fact'}).outcome,'mend','what the ledger calls a forecast is one, whatever the reviewer says');
  assert.equal(rule('海鸥研究所预计有 40 艘',[],'C2',{thereSaidAs:'fact',hereSaidAs:'forecast'}).outcome,'keep');
});

test('only a sentence that somebody checked, and that answers what was asked, stays',()=>{
  const rule=(cells:Partial<SentenceVerdict>|null,text='停了 12 天')=>ruleOn(sentence(text),points[0]!,cells?verdict(cells):undefined,shown);
  assert.deepEqual(rule({}),{outcome:'keep',full:true,short:null});assert.deepEqual(rule({answers:'part',short:' 差西港 '}),{outcome:'keep',full:false,short:'差西港'});
  assert.deepEqual(rule({answers:'other',reallyAnswers:'票价涨了多少？'}),{outcome:'mend',problems:['这句答的是“票价涨了多少？”，不是问的“东港停了几天？”']});
  assert.deepEqual(rule({notBehindIt:'说的是西港'}),{outcome:'mend',problems:['原文没有这么说：说的是西港']});assert.equal(rule({notBehindIt:' '}).outcome,'keep');
  assert.deepEqual(rule({conditionLeftOut:'要是再停一天'}),{outcome:'mend',problems:['原文有前提，这句没带上：要是再停一天']});assert.equal(rule({conditionLeftOut:''}).outcome,'keep');
  assert.equal(rule(null).outcome,'mend');assert.equal(rule({},'停了 13 天').outcome,'mend','a reviewer does not overrule the program');
  const {verdicts,missed}=readReview({verdicts:[verdict(),verdict({sentence:' a2 '}),verdict({sentence:'a3'}),verdict({sentence:'a3',answers:'other'}),{sentence:'a4',answers:'this'},verdict({sentence:'a5'}),{sentence:'a5'},{sentence:'a6'},verdict({sentence:'a6'}),null,3],missed:[' 西港呢？ ','',4]});
  assert.deepEqual([[...verdicts.keys()],missed],[['a1','a2'],['西港呢？']]);assert.deepEqual(readReview('nonsense'),{verdicts:new Map(),missed:[]});
});

test('the program counts the points, names each gap and hands it back as a question',()=>{
  const question='东港停了几天，票价涨了多少？',kept=(point:string,cells:Partial<KeptSentence>={},text=`${point} 的话`,on:string|null=null):KeptSentence=>({sentence:sentence(text,['S1 p1'],on,point),full:true,short:null,...cells});
  const count=(sentences:KeptSentence[],more:object={})=>{const got=countAnswer({question,points,left:[],missed:[],found:new Set(['q1']),kept:sentences,shown,from:'person',...more});
    AnswerSchema.parse({id:uuid(9),question,asOf:null,cost:{modelCalls:{state:'known',value:3},tokens:{state:'unknown',reason:'x'},money:{state:'unknown',reason:'x'}},...got});for(const draft of got.questionDrafts)QuestionDraftSchema.parse(draft);
    assert.equal(got.questionDrafts.length,got.missing.length);return got;};
  const full=count([kept('q2'),kept('q1')]);assert.deepEqual([full.state,full.missing,full.statements.map(item=>item.text)],['answered',[],['q1 的话','q2 的话']]);
  assert.deepEqual(full.statements[0]!.cites,[cite('S1 p1')]);
  const none=count([]);assert.deepEqual([none.state,none.missing],['unanswered',['东港停了几天？：翻到的几段都没有答到这件事','东港票价涨了多少？：没找到']]);
  assert.deepEqual(none.questionDrafts[1],{text:'东港票价涨了多少？',parent:null,about:[],from:'person',why:`有人问“${question}”，这一点没找到`,wrongClaim:null});
  const part=count([kept('q1'),kept('q2',{full:false,short:'只有儿童票'})]);assert.deepEqual([part.state,part.missing],['partial',['东港票价涨了多少？：只答到一截，还差：只有儿童票']]);
  assert.equal(count([kept('q1'),kept('q2',{full:false}),kept('q2',{},'整的')]).state,'answered','one sentence that says it all is enough');
  const both=count([kept('q1',{},'停了 12 天','C4'),kept('q1',{},'停了 9 天'),kept('q2')]);assert.deepEqual([both.state,both.statements.length,both.missing],['partial',3,['东港停了几天？：两边说法对不上，哪边对还没定']]);assert.deepEqual(both.statements[0]!.claim,{id:uuid(24),version:V1});
  const rest=count([kept('q1'),kept('q2')],{left:['第六件？'],missed:['西港呢？','西港呢','东港停了几天','1？','2？','3？'],from:'unknown'});
  assert.deepEqual([rest.state,rest.questionDrafts.map(draft=>[draft.text,draft.from])],['partial',[['第六件？','unknown'],['西港呢？','unknown'],['1？','unknown'],['2？','unknown']]]);
  assert.equal(count([kept('q1',{},'一句答了两点'),kept('q2',{},'一句答了两点')]).statements.length,1);
  const long='长'.repeat(2000),only=countAnswer({question:long,points:pointsOf(long,null).points,left:[],missed:[],found:new Set(),kept:[],shown,from:'unknown'});
  assert.equal(only.questionDrafts[0]!.text,long);QuestionDraftSchema.parse(only.questionDrafts[0]);assert.equal(only.questionDrafts[0]!.why,'问的时候没找到');assert.ok(only.missing[0]!.length<=1000);
});

test('only a person spends what is kept for people',()=>{
  assert.deepEqual(askerOf({kind:'human',model:null}),{lane:'person',from:'person'});
  for(const actor of [undefined,{kind:'agent' as const,model:'made-up'},{kind:'service' as const,model:null}])assert.deepEqual(askerOf(actor),{lane:'self',from:'unknown'});
});
