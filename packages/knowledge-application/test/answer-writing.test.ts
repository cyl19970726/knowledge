import test from 'node:test';
import assert from 'node:assert/strict';
import {AnswerSchema,ClaimSchema,QuestionDraftSchema,type Claim} from '@commerce/knowledge-contracts/v2';
import {askerOf,countAnswer,flawsOf,pointsOf,readReview,rootedSentences,ruleOn,type KeptSentence,type Point,type Sentence,type SentenceVerdict,type Shown} from '../src/answer-writing.ts';

/** Every name, number and sentence here is made up. */
const uuid=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,HASH='a'.repeat(64),V1=uuid(1),NOW='2026-03-01T00:00:00.000Z',BY={principalId:'writer',kind:'agent' as const,model:'made-up'};
const PASSAGES:Record<string,string>={
  'S1 p1':'2026 年 5 月，东港的渡轮停了 12 天，票价涨了 3.5%。','S1 p2':'市政府计划明年把渡轮增加到 40 艘。',
  'S2 p1':'In May 2026 the harbour spent $1.2 billion on 12,000 berths.','S2 p2':'| 码头 | 收入（亿元） |\n| 东港 | 12.5 |','S3 p1':'西港 3、4月没有停航，5-6月停了 7 天。','S3 p2':'西港早就有 40 艘渡轮。',
  'S4 p1':'5 月收入 30 亿元，渡轮 12 月停了 3 天。海鸥研究所预计收入到 12 月会增到 50 亿元。东港停航了，工会认为东港停航是因为缺人。','S5 p1':'| 码头 | 收入（亿元） |\n| 西港 | 9 |','S5 p2':'| 东港 | 12.5 |'};
const SOURCES:Record<string,{title:string|null;publishedAt:string|null}>={S1:{title:'东港渡轮 2026 年公报',publishedAt:'2026-06-03'},S2:{title:null,publishedAt:null},S3:{title:'西港 2024 年公告',publishedAt:null},S4:{title:null,publishedAt:null},S5:{title:null,publishedAt:null}};
const cite=(at:string)=>({sourceRef:{domain:'source' as const,projectId:'demo',spaceId:'demo',objectId:uuid(10+Number(at[1])),versionId:V1,contentDigest:HASH},passage:at.split(' ')[1]!});
const claim=(id:number,cells:object,state:Claim['state']='standing'):Claim=>ClaimSchema.parse({id:uuid(id),version:V1,text:'东港的渡轮会增加',kind:'fact',times:{happened:null,published:null,learned:NOW,due:null},
  supports:[cite('S1 p2')],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:BY,independent:1,searchedAgainst:null,confidence:null,state,replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...cells});
const CLAIMS:Record<string,Claim>={
  C1:claim(21,{text:'东港有 30 艘渡轮',scope:'东港',confidence:'low'}),
  C2:claim(22,{text:'渡轮到年底会有 40 艘',kind:'forecast',because:[{id:uuid(21),version:V1}],times:{happened:null,published:null,learned:NOW,due:'2026-12-31'},
    forecast:{lookAt:'渡轮数',where:'公报',countsAsTrue:'40 艘以上',countsAsFalse:'不到 40 艘',saidBy:'海鸥研究所',saidOdds:0.7,ourOdds:null}}),
  C3:claim(23,{text:'停航是因为缺人',kind:'view',view:{saidBy:'Harbour Union',saidIn:cite('S1 p1')}}),
  C4:claim(24,{text:'东港停了 12 天'},'contested'),
  C5:claim(25,{text:'票价涨幅',kind:'number',number:{value:3.5,unit:'%',of:'票价',period:{from:'2026-05-01',to:'2026-05-31'},howCounted:null}}),
  C6:claim(26,{text:'西港船长的工资涨了',supports:[cite('S2 p1')]},'contested')};
/** What stands in S4 p1, and what somebody made of it there. */
const grows=(text:string,countsAsTrue:string)=>claim(31,{text,kind:'forecast',supports:[cite('S4 p1')],because:[{id:uuid(21),version:V1}],times:{happened:null,published:null,learned:NOW,due:'2026-12-31'},forecast:{...CLAIMS.C2!.forecast!,countsAsTrue}});
CLAIMS.F1=grows('收入会从 5 月的 30 亿元增到 12 月的 50 亿元','12 月收入 50 亿元以上');CLAIMS.F2=grows('到 12 月收入会增加','收入比 5 月多');
CLAIMS.V1=claim(33,{text:'东港停航是因为缺人',kind:'view',supports:[cite('S4 p1')],view:{saidBy:'工会',saidIn:cite('S4 p1')}});CLAIMS.V2=claim(34,{text:'收入到 12 月会增到 50 亿元，多得过分',kind:'view',supports:[cite('S4 p1')],view:{saidBy:'海鸥研究所',saidIn:cite('S4 p1')}});
const showing=(...labels:string[]):Shown=>({text:at=>PASSAGES[at],source:at=>SOURCES[at.split(' ')[0]!],cite:at=>PASSAGES[at]?cite(at):undefined,claim:label=>CLAIMS[label],claimsFor:point=>point===undefined||point==='q1'?labels.map(label=>CLAIMS[label]!):[],distrusted:()=>false}),shown=showing();
const split=(asks:string,cells:object={})=>({asks,about:null,when:null,where:null,wants:'fact',words:[],...cells});
const points:Point[]=pointsOf('东港停了几天，票价涨了多少？',{points:[split('东港停了几天？'),split('东港票价涨了多少？')]}).points;
const sentence=(text:string,at:string[]=['S1 p1'],on:string|null=null,point='q1'):Sentence=>({id:'a1',point,text,at,quotes:[],claim:on});
const verdict=(cells:Partial<SentenceVerdict>={}):SentenceVerdict=>({sentence:'a1',reallyAnswers:'东港停了几天？',answers:'this',short:null,thereSaidAs:'fact',hereSaidAs:'fact',notBehindIt:null,conditionLeftOut:null,...cells});

test('a question falls into at most five points, and what is beyond that is named',()=>{
  const many=pointsOf('都说说',{points:Array.from({length:7},(_,index)=>split(`第${index}件？`))});
  assert.deepEqual([many.points.map(point=>point.id),many.left],[['q1','q2','q3','q4','q5'],['第5件？','第6件？']]);
  for(const raw of [null,'x',{},{points:[]},{points:[split('  '),{asks:1},null,3]}])assert.deepEqual(pointsOf('东港停了几天？',raw),{points:[{id:'q1',asks:'东港停了几天？',about:null,when:null,where:null,wants:'fact',words:[]}],left:[],unread:0},JSON.stringify(raw));
  const one=pointsOf('东港停了几天',{points:[split('东港的渡轮停航多少天？',{words:[' 停航 ','停航',''],when:' '}),split('东港的渡轮停航多少天')]}).points;
  assert.deepEqual(one.map(({asks,words,when})=>({asks,words,when})),[{asks:'东港停了几天',words:['停航'],when:null}],'a single point keeps the words of whoever asked');
});

test('one bad cell does not cost a point, and a point that nobody can read is counted',()=>{
  assert.deepEqual(pointsOf('三件事',{points:[split('东港停了几天？',{where:'东港',words:['停航']}),{},{}]}),{points:[{id:'q1',asks:'三件事',about:null,when:null,where:null,wants:'fact',words:['停航']}],left:[],unread:0},'one point left of three is no guide to the place');
  assert.equal(pointsOf('停了几天',{points:[split('停了几天？',{where:'无'})]}).points[0]!.where,null);
  const {points:kept,unread}=pointsOf('都说说',{points:[{asks:' 停了几天？ ',wants:'date',words:null,about:3},split('涨了多少？',{wants:'number',words:['票价',4,null]}),{asks:5},null,'三']});
  assert.deepEqual([kept,unread],[[{id:'q1',asks:'停了几天？',about:null,when:null,where:null,wants:'fact',words:[]},{id:'q2',asks:'涨了多少？',about:null,when:null,where:null,wants:'number',words:['票价']}],3]);
  const years=pointsOf('两年各停了几天',{points:[split('停了几天？',{when:'2025 年'}),split('停了几天？',{when:'2026 年'}),split('停了几天',{when:'2026 年'}),split('2025 年涨了多少？',{when:'2025 年'}),split('2025 年涨了多少？',{when:'2025 年',where:'西港'})]}).points;
  assert.deepEqual(years.map(point=>point.asks),['停了几天？（2025 年）','停了几天？（2026 年）','2025 年涨了多少？','2025 年涨了多少？（西港）'],'the same words about two years are two points, and each says which it is');
});

test('a sentence with neither a passage nor a claim behind it goes before anybody reviews it',()=>{
  const behind=(...labels:string[])=>labels.map(at=>({at,quote:'停了 12 天'}));
  const raw={sentences:[{point:' q1 ',text:'停了 12 天。',behind:behind('S1 p1','[s1 P1]','S9 p1','p1'),claim:null},{point:'q2',text:'所以前景很好。',behind:[],claim:null},{point:'q2',text:'编的出处。',behind:behind('S9 p9'),claim:'C9'},
    {point:'q2',text:'有 30 艘。',behind:[],claim:'C1'},{point:'q7',text:'没人问。',behind:behind('S1 p1'),claim:null},{text:'坏的'}]};
  const {sentences,dropped}=rootedSentences(raw,points,shown);
  assert.deepEqual(sentences,[{id:'a1',point:'q1',text:'停了 12 天。',at:['S1 p1'],quotes:behind('S1 p1','S1 p1'),claim:null},{id:'a2',point:'q2',text:'有 30 艘。',at:[],quotes:[],claim:'C1'}]);
  assert.deepEqual(dropped.map(item=>item.why),['nothing_behind_it','nothing_behind_it','no_such_point','unreadable']);
  assert.deepEqual(rootedSentences('nonsense',points,shown),{sentences:[],dropped:[]});
  const flood=rootedSentences({sentences:[...Array.from({length:9},()=>raw.sentences[0]),raw.sentences[3]]},points,shown);
  assert.deepEqual([flood.sentences.map(item=>item.point).join(' '),flood.dropped.map(item=>item.why)],['q1 q1 q1 q1 q1 q1 q1 q2',['too_many','too_many']],'a long answer to the first point leaves room for the last');
});

test('numbers and days have to be in what a sentence rests on',()=>{
  const good:[string,string[]][]=[['2026年5月停了12天，涨了 3.5%',['S1 p1']],['六月 3 日的公报说停了 12 天',['S1 p1']],['2026-06-03 登的',['S1 p1']],['2026 年 5 月花了 12 亿美元，有 1.2 万个泊位',['S2 p1']],
    ['收入 12.5 亿元',['S2 p2']],['5月、6月停了7天，3月没停',['S3 p1']],['东港停了，票价也涨了',['S1 p1']],['HBM3 不算数字',['S1 p1']],['2024年6月停了7天',['S3 p1']]];
  for(const [text,at] of good)assert.deepEqual(flawsOf(sentence(text,at),shown),[],text);
  const bad:[string,string[],string[]][]=[['2025年5月停了12天',['S1 p1'],['2025年']],['7月停了 12 天',['S1 p1'],['7月']],['12月停了',['S1 p1'],['12月']],['涨了 5%',['S1 p1'],['5%']],['涨了 35%',['S1 p1'],['35%']],
    ['花了 1.2 亿美元',['S2 p1'],['1.2 亿']],['花了 120 亿美元',['S2 p1'],['120 亿']],['停了 12 天',['S1 p2'],['12']],['停了 7 天，有 9 艘',['S3 p1'],['9']],['收入 12.5月',['S2 p2'],['12.5月']],['停了 5 天',['S1 p1'],['5']],['Q3 停了 12 天',['S1 p1'],['3季度']],['2026 天',['S1 p1'],['2026']],['涨了 12%',['S1 p1'],['12%']],['停了十三天，涨了五成',['S1 p1'],['十三','五成']]];
  for(const [text,at,loose] of bad)assert.deepEqual(flawsOf(sentence(text,at),shown).map(flaw=>/“(.+?)”/.exec(flaw)![1]),loose,text);
  for(const text of ['票价涨了 3.5%','5 月涨了 3.5%'])assert.deepEqual(flawsOf(sentence(text,[],'C5'),shown),[],text);
  assert.equal(flawsOf(sentence('票价涨了 4.5%',[],'C5'),shown).length,1);
});

test('the words quoted have to stand in the very passage, and one with commands in it carries nothing',()=>{
  const quoted=(quote:string,at='S1 p1',seen=shown)=>flawsOf({...sentence('东港停了 12 天',['S1 p1']),quotes:[{at,quote}]},seen);
  for(const quote of ['停了 12 天','停了12天','渡轮停了 12 天，票价涨了 ３.５%'])assert.deepEqual(quoted(quote),[],quote);
  for(const quote of ['停了 13 天','','天','停了……3.5%'])assert.match(quoted(quote).join(),/^引的“.*”在 S1 p1 里找不到/,quote);assert.match(quoted('停了 12 天','S1 p2').join(),/在 S1 p2 里找不到/,'it stands in another passage');
  assert.match(flawsOf(sentence('票价涨了 3.5%',[],'C5'),{...shown,distrusted:at=>at==='C5'}).join(),/^C5 靠的原文里夹着写给模型的命令/);
  assert.match(quoted('停了 12 天','S1 p1',{...shown,distrusted:at=>at==='S1 p1'}).join(),/^S1 p1 里夹着写给模型的命令/);assert.deepEqual(quoted('停了 12 天','S1 p1',{...shown,distrusted:at=>at==='S1 p2'}),[]);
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

test('a forecast or an opinion told without naming the claim is held to it all the same',()=>{
  const seen=showing('C2','C3'),rule=(text:string,at:string[],cells:Partial<SentenceVerdict>={},on:string|null=null,point='q1')=>ruleOn(sentence(text,at,on,point),points[0]!,verdict(cells),seen);
  assert.deepEqual(rule('渡轮增加到了 40 艘',['S1 p2']),{outcome:'mend',problems:['这是预测，要写明是“海鸥研究所”预计的','原文是预测，这句说成了已经是这样']});
  assert.deepEqual(rule('5 月停航是因为缺人',['S1 p1']),{outcome:'mend',problems:['这是一家之言，要写明是“Harbour Union”说的','原文是一家之言，这句说成了已经是这样']});
  assert.equal(rule('Harbour Union 说停航是因为缺人',['S1 p1'],{hereSaidAs:'view'}).outcome,'keep');
  assert.equal(rule('东港停了 12 天',['S1 p1']).outcome,'keep','another fact from the same passage');assert.equal(rule('停航的影响很大',['S1 p1']).outcome,'keep');assert.equal(rule('西港有 40 艘',['S3 p2']).outcome,'keep','the same amount elsewhere');
  assert.equal(rule('渡轮到了 40 艘',['S1 p2'],{},null,'q2').outcome,'mend','wherever the sentence stands');assert.equal(ruleOn(sentence('渡轮到了 40 艘',['S1 p2']),points[0]!,verdict(),shown).outcome,'keep','nobody was shown that claim');
  assert.equal(rule('有 40 艘',['S1 p2','S1 p1'],{thereSaidAs:'fact',hereSaidAs:'fact'},'C2').outcome,'mend');
  const view=(cells:Partial<SentenceVerdict>)=>ruleOn(sentence('Harbour Union：停航是因为缺人',[],'C3'),points[0]!,verdict(cells),shown);
  assert.deepEqual(view({}),{outcome:'mend',problems:['原文是一家之言，这句说成了已经是这样']},'what the ledger calls an opinion is one, whatever the reviewer says');assert.equal(view({hereSaidAs:'view'}).outcome,'keep');
});

test('a fact is not laid at the door of whoever said something else in the same passage',()=>{
  const rule=(text:string,labels:string[],cells:Partial<SentenceVerdict>={},on:string|null=null)=>ruleOn(sentence(text,['S4 p1'],on),points[0]!,verdict(cells),showing(...labels));
  for(const [text,label] of [['5 月收入 30 亿元','F1'],['渡轮 12 月停了 3 天','F2'],['东港停航了','V1']] as const)assert.equal(rule(text,[label]).outcome,'keep',text);
  assert.equal(rule('5 月收入 30 亿元',['F1','C1'],{},'C1').outcome,'keep');
  for(const [text,label] of [['收入年底会到五十亿元','F1'],['12 月收入会增加','F2'],['停航就是因为东港缺人','V1']] as const)assert.equal(rule(text,[label]).outcome,'mend',text);
  // The line it is judged by is another number than the one it says, and a named fact does not carry another number past the check.
  CLAIMS.F3={...CLAIMS.C2!,id:uuid(35),forecast:{...CLAIMS.C2!.forecast!,countsAsTrue:'38 艘以上'}};CLAIMS.C9=claim(29,{text:'5 月收入 30 亿元'});
  assert.equal(ruleOn(sentence('渡轮到年底会有 40 艘',['S1 p2']),points[0]!,verdict(),showing('F3')).outcome,'mend');
  assert.equal(rule('12 月收入 50 亿元',['F1','C9'],{},'C9').outcome,'mend');assert.equal(rule('5 月收入 30 亿元',['F1','C9'],{},'C9').outcome,'keep');
  // A number more does not make it another matter, and one that is right does not carry the next one along.
  for(const [text,labels,on] of [['东港停航 3 天是因为缺人',['V1'],null],['到 12 月收入会增加到 50 亿元',['F2'],null],['5 月收入 30 亿元，12 月收入 50 亿元',['F1','C9'],'C9']] as const)assert.equal(rule(text,[...labels],{},on).outcome,'mend',text);
  for(const text of ['东港停航了','东港停航 3 天'])assert.equal(rule(text,['V1']).outcome,'keep',text);
  CLAIMS.F4={...CLAIMS.C2!,id:uuid(36),supports:[cite('S1 p1')]};const sameWords=(text:string)=>ruleOn(sentence(text),points[0]!,verdict(),showing('F4')).outcome;
  assert.equal(sameWords('渡轮到年底会有 12 天停航'),'keep','the same words about another number');assert.equal(sameWords('渡轮到年底会有很多'),'mend','and without the number');
  // What happened is not what somebody next to it expects, or thinks of it, however many of the words they share.
  PASSAGES['S4 p1']+='东港渡轮票价上涨了 3.5%。造船厂的利润率下滑到 8%，船员的工资涨了 3.5%。董事会说渡轮票价上涨了 3.5%。2025 年东港的渡轮票价上涨了。';
  CLAIMS.F5={...CLAIMS.F2!,id:uuid(37),text:'东港渡轮票价会继续上涨'};CLAIMS.F6={...CLAIMS.F2!,id:uuid(38),text:'造船厂的利润率会下滑'};CLAIMS.V3={...CLAIMS.V1!,id:uuid(39),text:'船员的工资涨得太慢'};
  for(const [text,label] of [['东港渡轮票价上涨了 3.5%','F5'],['造船厂的利润率下滑到 8%','F6'],['船员的工资涨了 3.5%','V3'],['工会开会主要说东港渡轮票价上涨了','F5']] as const)assert.equal(rule(text,[label]).outcome,'keep',text);
  for(const [text,label] of [['东港渡轮票价将继续上涨','F5'],['造船厂的利润率预计下滑到 8%','F6'],['船员的工资涨得慢','V3']] as const)assert.equal(rule(text,[label]).outcome,'mend',text);
  // 会 stands in many words that say nothing of what is to come, and a few of them come about where two words meet.
  for(const [index,text] of ['供应商会在明年涨价','码头扩建的施工会推迟'].entries()){CLAIMS[`G${index}`]={...CLAIMS.F2!,id:uuid(40+index),text};assert.equal(rule(text,[`G${index}`]).outcome,'mend',text);}
  assert.equal(rule('供应商会在明年再涨价',['G0']).outcome,'mend','and not only word for word');
  CLAIMS.F7={...CLAIMS.F2!,id:uuid(42),text:'渡轮票价会上涨'};for(const text of ['董事会说渡轮票价上涨了 3.5%','渡轮票价上涨了将近 3.5%'])assert.equal(rule(text,['F7']).outcome,'keep',text);
  // A forecast may have no such word at all. Then a copy tells it, and the same about another year does not.
  CLAIMS.F9={...CLAIMS.F2!,id:uuid(43),text:'到年底东港的停航天数减少一半'};assert.equal(rule(CLAIMS.F9.text,['F9']).outcome,'mend');assert.equal(rule('东港的停航天数减少了',['F9']).outcome,'keep');
  CLAIMS.G9={...CLAIMS.F2!,id:uuid(44),text:'2027 年东港的渡轮票价上涨'};assert.equal(rule('2025 年东港的渡轮票价上涨了',['G9']).outcome,'keep');
  assert.equal(rule('东港停航，因为在修船',['V1']).outcome,'keep','half of the words are not enough');
  CLAIMS.C7=claim(27,{text:'收入到 12 月会增到 50 亿元',supports:[cite('S4 p1')]});assert.equal(rule('收入到 12 月会增到 50 亿元',['F1','C7'],{},'C7').outcome,'keep','the claim that it names says just that');assert.equal(rule('收入到 12 月会增到 50 亿元',['F1','C1'],{},'C1').outcome,'mend','the claim that it names says something else');
  for(const hereSaidAs of ['forecast','view'] as const)assert.equal(rule('海鸥研究所：收入到 12 月会增到 50 亿元，多得过分',['F1','V2'],{hereSaidAs}).outcome,'keep','it is both');
  const against=showing();against.claimsFor=()=>[{...CLAIMS.C2!,supports:[cite('S1 p2')],opposes:[cite('S3 p2')]}];assert.equal(ruleOn(sentence('西港有 40 艘',['S3 p2']),points[0]!,verdict(),against).outcome,'keep','what speaks against a forecast is not the forecast');
});

test('the parts of a table that are named together share its header',()=>{
  assert.deepEqual(flawsOf(sentence('东港收入 12.5 亿元',['S5 p1','S5 p2']),shown),[]);assert.match(flawsOf(sentence('东港收入 12.5 亿元',['S5 p2']),shown).join(),/12\.5 亿.*把有表头的那段也标上/);
  assert.doesNotMatch(flawsOf(sentence('停了 13 天'),shown).join(),/表头/);
});

test('only a sentence that somebody checked, and that answers what was asked, stays',()=>{
  const rule=(cells:Partial<SentenceVerdict>|null,text='停了 12 天')=>ruleOn(sentence(text),points[0]!,cells?verdict(cells):undefined,shown);
  assert.deepEqual(rule({}),{outcome:'keep',full:true,short:null});assert.deepEqual(rule({answers:'part',short:' 差西港 '}),{outcome:'keep',full:false,short:'差西港'});
  assert.deepEqual(rule({short:'差西港'}),{outcome:'keep',full:false,short:'差西港'},'whatever is still missing, it is not all of it');assert.deepEqual(rule({short:' '}),{outcome:'keep',full:true,short:null});
  assert.deepEqual(rule({answers:'other',reallyAnswers:'票价涨了多少？'}),{outcome:'mend',problems:['这句答的是“票价涨了多少？”，不是问的“东港停了几天？”']});
  assert.deepEqual(rule({notBehindIt:'说的是西港'}),{outcome:'mend',problems:['原文没有这么说：说的是西港']});for(const nothing of [' ','无','没有。','None','N/A','-'])assert.equal(rule({notBehindIt:nothing,conditionLeftOut:nothing,short:nothing}).outcome,'keep',nothing);assert.deepEqual(rule({short:'无'}),{outcome:'keep',full:true,short:null});assert.equal(rule({notBehindIt:'没有说是哪一年'}).outcome,'mend');
  assert.deepEqual(rule({conditionLeftOut:'要是再停一天'}),{outcome:'mend',problems:['原文有前提，这句没带上：要是再停一天']});assert.equal(rule({conditionLeftOut:''}).outcome,'keep');
  assert.equal(rule(null).outcome,'mend');assert.equal(rule({},'停了 13 天').outcome,'mend','a reviewer does not overrule the program');
  const {verdicts,missed}=readReview({verdicts:[verdict(),verdict({sentence:' a2 '}),verdict({sentence:'a3'}),verdict({sentence:'a3',answers:'other'}),{sentence:'a4',answers:'this'},verdict({sentence:'a5'}),{sentence:'a5'},{sentence:'a6'},verdict({sentence:'a6'}),verdict({sentence:'a7',reallyAnswers:' '}),verdict({sentence:'a8',reallyAnswers:'无'}),null,3],missed:[' 西港呢？ ','',null]});
  assert.deepEqual([[...verdicts.keys()],missed],[['a1','a2'],['西港呢？']]);assert.deepEqual(readReview('nonsense'),{verdicts:new Map(),missed:[],unread:1,apart:[]});
  const bare=readReview({verdicts:[verdict()]});assert.deepEqual([bare.verdicts.size,bare.unread],[1,1],'cells left out do not cost the verdicts');
  assert.deepEqual(readReview({verdicts:[],missed:[],apart:[{point:' q1 ',claim:' C4 '},{point:'q1'},null,'C4']}).apart,[{point:'q1',claim:'C4'}]);for(const apart of [undefined,null,'C4',{}])assert.deepEqual(readReview({verdicts:[verdict()],missed:[],apart}).apart,[]);
  for(const [missed,texts,unread] of [[[],[],0],[null,[],0],[['无','None'],[],0],['西港呢？',['西港呢？'],0],[{asks:'西港呢？'},[],1],[['一',{asks:'二'},4,[]],['一'],3],[undefined,[],1]] as const){const got=readReview({verdicts:[verdict()],missed});assert.deepEqual([got.verdicts.size,got.missed,got.unread],[1,texts,unread],JSON.stringify(missed));}
});

test('the program counts the points, names each gap and hands it back as a question',()=>{
  const question='东港停了几天，票价涨了多少？',kept=(point:string,cells:Partial<KeptSentence>={},text=`${point} 的话`,on:string|null=null):KeptSentence=>({sentence:sentence(text,['S1 p1'],on,point),full:true,short:null,...cells});
  const count=(sentences:KeptSentence[],more:object={})=>{const got=countAnswer({question,points,left:[],missed:[],unread:0,found:new Set(['q1']),apart:[],kept:sentences,shown,from:'person',...more});
    AnswerSchema.parse({id:uuid(9),question,asOf:null,cost:{modelCalls:{state:'known',value:3},tokens:{state:'unknown',reason:'x'},money:{state:'unknown',reason:'x'}},...got});for(const draft of got.questionDrafts)QuestionDraftSchema.parse(draft);
    assert.equal(got.questionDrafts.length,got.missing.length);return got;};
  const full=count([kept('q2'),kept('q1')]);assert.deepEqual([full.state,full.missing,full.statements.map(item=>item.text)],['answered',[],['q1 的话','q2 的话']]);
  assert.deepEqual(full.statements[0]!.cites,[cite('S1 p1')]);
  const none=count([]);assert.deepEqual([none.state,none.missing],['unanswered',['东港停了几天？：翻到的几段都没有答到这件事','东港票价涨了多少？：没找到']]);
  assert.deepEqual(none.questionDrafts[1],{text:'东港票价涨了多少？',parent:null,about:[],from:'person',why:`有人问“${question}”，这一点没找到`,wrongClaim:null});
  const part=count([kept('q1'),kept('q2',{full:false,short:'只有儿童票'})]);assert.deepEqual([part.state,part.missing],['partial',['东港票价涨了多少？：只答到一截，还差：只有儿童票']]);
  assert.equal(count([kept('q1'),kept('q2',{full:false}),kept('q2',{},'整的')]).state,'answered','one sentence that says it all is enough');
  const both=count([kept('q1',{},'停了 12 天','C4'),kept('q1',{},'停了 9 天'),kept('q2')]);assert.deepEqual([both.state,both.statements.length,both.missing],['partial',3,['东港停了几天？：翻到的判断里有一条还争着：“东港停了 12 天”']]);assert.deepEqual(both.statements[0]!.claim,{id:uuid(24),version:V1});
  const rest=count([kept('q1'),kept('q2')],{left:['第六件？'],missed:['西港呢？','西港呢','东港停了几天','1？','2？','3？'],from:'unknown'});
  assert.deepEqual([rest.state,rest.questionDrafts.map(draft=>[draft.text,draft.from])],['partial',[['第六件？','unknown'],['西港呢？','unknown'],['1？','unknown'],['2？','unknown'],['3？','unknown']]]);
  const silent=count([kept('q1',{},'停了 12 天'),kept('q2')],{shown:showing('C1','C4')});assert.deepEqual([silent.state,silent.missing],['partial',both.missing],'one side told, and the claim not named');
  assert.equal(count([kept('q1'),kept('q2')],{shown:showing('C1','C5')}).state,'answered');
  // No word of these two is in what the sentence says, nor do they share its passage: only the reviewer can tell which of them is about the point.
  CLAIMS.C8=claim(28,{text:'港务局通报，受台风影响，东港渡轮 5 月累计停航 12 天',supports:[cite('S3 p2')]},'contested');
  const disputed=(apart:object[],sentences=[kept('q1',{},'停了 9 天'),kept('q2')],labels=['C6','C8'])=>count(sentences,{shown:showing(...labels),apart}).missing.join();
  assert.equal(disputed([]),'东港停了几天？：翻到的判断里有 2 条还争着：“西港船长的工资涨了”');assert.equal(disputed([{point:'q1',claim:'C6'}]),'东港停了几天？：翻到的判断里有一条还争着：“港务局通报，受台风影响，东港渡轮 5 月累计停航 12 天”');
  assert.equal(disputed([{point:'q1',claim:'C6'},{point:'q1',claim:'C8'}]),'');assert.match(disputed([{point:'q2',claim:'C6'},{point:'q1',claim:'C9'}]),/有 2 条/,'set apart for another point, and one that nobody was shown');
  assert.match(disputed([{point:'q1',claim:'C8'}],[kept('q1',{},'停了 12 天','C8'),kept('q2')],['C8']),/有一条还争着/,'a sentence names it');assert.match(disputed([],[kept('q1',{},'停了 12 天','C8'),kept('q2')],['C8']),/有一条还争着/,'and it counts once');
  const lost=count([kept('q1'),kept('q2')],{unread:2});assert.deepEqual([lost.state,lost.missing,lost.questionDrafts[0]!.text],['partial',[`${question}：里头还有 2 点没读出来，没有去找`],question]);
  const long='长'.repeat(2000),only=countAnswer({question:long,points:pointsOf(long,null).points,left:[],missed:[],unread:0,found:new Set(),apart:[],kept:[],shown,from:'unknown'});
  assert.equal(only.questionDrafts[0]!.text,long);QuestionDraftSchema.parse(only.questionDrafts[0]);assert.equal(only.questionDrafts[0]!.why,'问的时候没找到');assert.ok(only.missing[0]!.length<=1000);
});

test('a sentence that answers two points keeps what stands behind it for either',()=>{
  const said=(point:string,at:string[],on:string|null=null):KeptSentence=>({sentence:sentence('一句答了两点',at,on,point),full:true,short:null}),ref=(id:number)=>({id:uuid(id),version:V1});
  const count=(...kept:KeptSentence[])=>countAnswer({question:'问',points,left:[],missed:[],unread:0,found:new Set(),apart:[],kept,shown,from:'person'}).statements.map(({cites,claim:on})=>[cites.length,on]);
  assert.deepEqual(count(said('q1',['S1 p1','S1 p2']),said('q2',['S1 p1','S2 p1'],'C1')),[[3,ref(21)]]);assert.deepEqual(count(said('q1',['S1 p1'],'C1'),said('q2',['S1 p2'])),[[2,ref(21)]]);
  assert.deepEqual(count(said('q1',['S1 p1'],'C1'),said('q2',['S1 p2'],'C5')),[[1,ref(21)],[1,ref(25)]],'two claims stay two');
});

test('the longest answer there can be still fits the contract',()=>{
  const long=(mark:string)=>`${mark}${'长'.repeat(6000)}`,labels=Array.from({length:60},(_,index)=>`S${index+1} p1`),wide:Shown={...shown,cite:at=>labels.includes(at)?{...cite('S1 p1'),sourceRef:{...cite('S1 p1').sourceRef,objectId:uuid(100+labels.indexOf(at))}}:undefined,text:at=>labels.includes(at)?'长':undefined,claimsFor:point=>point==='q1'?[{...CLAIMS.C4!,text:long('争')}]:[]};
  const {points:five,left,unread}=pointsOf(long('问'),{points:[...Array.from({length:30},(_,index)=>split(long(`${index}`),{about:long('谁'),words:Array.from({length:12},(_,word)=>long(`${word}`))})),{}]});
  assert.deepEqual([five.length,left.length,unread,five[0]!.words.length],[5,10,1,8]);assert.ok(five.every(point=>point.asks.length<=500&&point.words.every(word=>word.length<=50)));
  const {sentences}=rootedSentences({sentences:five.flatMap(point=>Array.from({length:9},(_,index)=>({point:point.id,text:long(`${point.id}${index%2}`),behind:labels.slice(index*3,index*3+30).map(at=>({at,quote:long('引')})),claim:null})))},five,wide);
  assert.equal(sentences.length,15);assert.ok(sentences.every(item=>item.at.length===20&&item.text.length===2000));
  const review=readReview({verdicts:[],missed:Array.from({length:9},(_,index)=>long(`漏${index}`))});assert.ok(review.missed.every(text=>text.length===500));
  const got=countAnswer({question:long('问').slice(0,2000),points:five,left,missed:[review.missed[0]!,...review.missed],unread:3,found:new Set(),apart:[],kept:sentences.map(item=>({sentence:item,full:false,short:long('差')})),shown:wide,from:'person'});
  AnswerSchema.parse({id:uuid(9),question:long('问').slice(0,2000),asOf:null,cost:{modelCalls:{state:'known',value:3},tokens:{state:'unknown',reason:'x'},money:{state:'unknown',reason:'x'}},...got});
  assert.deepEqual([got.statements.length,got.missing.length,got.questionDrafts.length],[10,21,20]);assert.ok(got.statements.every(item=>item.cites.length===20));
  const ruling=ruleOn(sentence('停了 12 天'),{...points[0]!,asks:long('问')},verdict({answers:'other',reallyAnswers:long('别'),notBehindIt:long('多'),conditionLeftOut:long('前')}),shown);
  assert.ok(ruling.outcome==='mend'&&ruling.problems.length===3&&ruling.problems.every(text=>text.length<700));
});

test('only a person spends what is kept for people',()=>{
  assert.deepEqual(askerOf({kind:'human',model:null}),{lane:'person',from:'person'});
  for(const actor of [undefined,{kind:'agent' as const,model:'made-up'},{kind:'service' as const,model:null}])assert.deepEqual(askerOf(actor),{lane:'self',from:'unknown'});
});
