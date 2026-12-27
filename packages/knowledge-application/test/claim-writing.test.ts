import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaimSchema,saysTheSame,saysTheSameAgainstMore,type Claim,type ClaimRef} from '@commerce/knowledge-contracts/v2';
import {claimFingerprint,type WrittenClaim} from '../src/claims.ts';
import {asChecked,checkedAs,countedApart,createDesk,draftClaim,heldAgainst,judgeVerdict,notHeldAgainst,opposed,passageNamed,quoteIsThere,sentenceOf,siftAnswer,withOpposition,withoutOpposition,type Checked,type DeskSource,type ProposedClaim,type Verdict} from '../src/claim-writing.ts';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`;
const source=(index:number,publishedAt:string|null='2026-05-02'):DeskSource=>({ref:{projectId:'synthetic',spaceId:'synthetic',domain:'source',objectId:id(index),versionId:id(index+100),contentDigest:null},title:`合成 ${index}`,publisher:'青石港务局',publishedAt});
const TEXT={p6:'因为三号吊机坏了，青石港西码头停了两天。',p7:'新吊机要等两年才到货。',p8:'扩建停下，是因为环评没过。',p9:'Queues grew because of the storm.'};
const bench=()=>{const desk=createDesk();desk.show(source(1),Object.entries(TEXT).map(([key,text])=>({id:key,text})));desk.show(source(2,'2026-06-01'),[{id:'p1',text:'海关说西码头一天也没停。'}]);return desk;};
const proposed=(over:Partial<ProposedClaim>={}):ProposedClaim=>({id:'n1',text:'三号吊机坏了，拦着青石港西码头两天',kind:'drives',scope:'西码头',happened:null,due:null,supports:['S1 p6'],opposes:[],because:[],old:null,
  drives:{from:'三号吊机坏了',to:'西码头开工',direction:'holds_back',weight:2,statedIn:['S1 p6']},number:null,forecast:null,view:null,...over});
const fact=(over:Partial<ProposedClaim>={})=>proposed({text:'新吊机要等两年',kind:'fact',supports:['S1 p7'],drives:null,...over});
/** Every number of the claim was found. */
const COUNTS_NOTHING={unsaid:[],own:[]};
const verdict=(over:Partial<Verdict>={}):Verdict=>({claimId:'n1',verdict:'pass',arrow:'stated',arrowQuote:{at:'S1 p6',quote:'因为三号吊机坏了'},mustFix:[],minor:[],missedOpposes:[],numbers:[],lookedAt:['S1 p6','S1 p7'],...over});
const plain=(over:Partial<Verdict>={})=>verdict({arrow:'not_an_arrow',arrowQuote:null,...over});
const finding=(at:string,quote:string)=>({what:'日子错了',at,quote,changeTo:'两年'});

test('a quote counts when it stands in the passage letter by letter, spaces and full or half width aside',()=>{
  assert.equal(quoteIsThere('三号吊机坏了',TEXT.p6),true);assert.equal(quoteIsThere(' 三号 吊机坏了,青石港',TEXT.p6),true);assert.equal(quoteIsThere('Ｑｕｅｕｅｓ grew',TEXT.p9),true);
  assert.equal(quoteIsThere('三号吊机修好了',TEXT.p6),false);assert.equal(quoteIsThere('queues grew',TEXT.p9),false,'another case is another word');
  assert.equal(quoteIsThere('三号吊机……停了两天',TEXT.p6),false,'pieces joined by dots');
  for(const nothing of ['','  ','。','因'])assert.equal(quoteIsThere(nothing,TEXT.p6),false,JSON.stringify(nothing));
  assert.equal(quoteIsThere('三号吊机',undefined),false);
  for(const [quote,passage] of [['他说"要等两年"','他说“要等两年”才行'],["it's",'and it’s late']] as const)assert.equal(quoteIsThere(quote,passage),false,'a mark that is bent another way is another mark');
});
test('a sentence is the same without its spaces and punctuation, but a number keeps what makes it that number',()=>{
  const all=['新吊机要等两年','新吊机要等两年。',' 新吊机，要等“两年”！','判断：新吊机要等两年','（新吊机要等两年）……'];assert.deepEqual(new Set(all.map(sentenceOf)),new Set(['新吊机要等两年']));
  for(const [one,two] of [['涨了 1.5 倍','涨了 15 倍'],['涨了 -5%','涨了 5%'],['亏了 -$5','亏了 $5'],['亏了 － ￥5 万','亏了 ￥5 万'],['差 –€5','差 €5'],['占 5%','占 5'],['2024-2025 年','20242025 年'],['新吊机要等两年','新吊机还要等两年']] as const)assert.notEqual(sentenceOf(one),sentenceOf(two));
  assert.equal(sentenceOf('等到 2026.'),sentenceOf('等到（2026）'),'at its edge it is punctuation again');
});
test('a number of this batch is none of the claims on the desk',()=>{
  const desk=bench(),claim={id:'a',version:'b'} as Claim;assert.equal(desk.know(claim),'C1');assert.deepEqual([desk.claim('C1'),desk.claim('n1'),desk.claim('C2')],[claim,undefined,undefined]);
});
test('what a reviewer says counts only with words that are there; what does not count is no pass',()=>{
  // The claims of these tests as they would be stored, by what stands behind them.
  const desk=bench(),proposed=(statedIn=['S1 p6']):Checked=>({supports:['S1 p6'],statedIn,...COUNTS_NOTHING}),fact=():Checked=>({supports:['S1 p7'],statedIn:null,...COUNTS_NOTHING});
  const judge=(said:Verdict|undefined,claim=proposed())=>judgeVerdict(claim,said?[said]:[],desk),voids=(said:Verdict,claim?:Checked)=>judge(said,claim).void.map(item=>[item.part,item.why]);
  assert.deepEqual(judge(verdict()),{outcome:'pass',problems:[],against:[],void:[]});
  assert.equal(judge(verdict({minor:[{what:'换了叫法',at:'S1 p6'}]})).outcome,'pass','small things do not hold it up');
  assert.equal(judge(undefined).outcome,'again','no word about it is no pass');

  const invented=verdict({verdict:'fix',mustFix:[finding('S1 p7','要等三年')]});
  assert.deepEqual([judge(invented).outcome,judge(invented).problems,voids(invented)],['again',[],[['must_fix','quote_not_there']]],'an invented quote');
  const misplaced=verdict({verdict:'fix',mustFix:[finding('S1 p6','要等两年')]});
  assert.deepEqual([judge(misplaced).outcome,voids(misplaced)],['again',[['must_fix','quote_not_there']]],'the right words, another passage');
  assert.deepEqual(voids(verdict({verdict:'fix',mustFix:[finding('S9 p6','要等两年')]})),[['must_fix','no_such_passage']]);
  const spaced=judge(verdict({verdict:'fix',mustFix:[finding('S1 p7','新吊机 要等两年')]}));
  assert.deepEqual([spaced.outcome,spaced.void,spaced.problems],['mend',[],[{what:'日子错了',changeTo:'两年',at:'S1 p7',quote:'新吊机 要等两年'}]],'only a space more');
  assert.equal(judge(verdict({verdict:'fix',mustFix:[finding('S1 p7','要等三年'),finding('S1 p7','要等两年')]})).outcome,'mend','one finding that stands is enough');

  for(const [arrowQuote,why] of [[null,'quote_not_there'],[{at:'S1 p6',quote:''},'quote_not_there'],[{at:'S1 p6',quote:'由于三号吊机'},'quote_not_there'],[{at:'S1 p8',quote:'是因为环评没过'},'no_such_passage']] as const)
    assert.deepEqual([judge(verdict({arrowQuote})).outcome,voids(verdict({arrowQuote}))],['again',[['arrow',why]]],`stated without its words: ${JSON.stringify(arrowQuote)}`);
  assert.equal(judge(verdict({arrow:'not_an_arrow',arrowQuote:null})).outcome,'again','it is one');
  assert.equal(judge(plain(),{supports:['S1 p6'],statedIn:null,...COUNTS_NOTHING}).outcome,'pass','things that only move together need no such words');
  for(const arrow of ['stitched','absent'] as const){
    const said=verdict({verdict:'reject',arrow,arrowQuote:null});
    assert.deepEqual([judge(said).outcome,judge(said).problems.length],['mend',1]);
    assert.deepEqual([judge({...said,lookedAt:['S1 p7']}).outcome,voids({...said,lookedAt:['S1 p7']})],['again',[['arrow','looked_nowhere']]],'without having read the passage that is said to state it');
  }

  const missing=plain({verdict:'fix',mustFix:[{what:'原文没说是哪家说的',at:'S1 p7',quote:'',changeTo:''}]});
  assert.deepEqual(judge(missing,fact()).problems,[{what:'原文没说是哪家说的',changeTo:null,at:null,quote:null}],'words that are not there cannot be quoted');
  assert.deepEqual(voids({...missing,lookedAt:[]},fact()),[['must_fix','looked_nowhere']]);assert.deepEqual(voids({...missing,lookedAt:['S7 p1']},fact()),[['must_fix','looked_nowhere']]);

  const against=plain({verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'一天也没停',claim:'C1'}]});
  assert.deepEqual([judge(against,fact()).outcome,judge(against,fact()).against],['pass',[{at:'S2 p1',claim:'C1'}]],'the words are fine, there is just more to say against them');
  assert.deepEqual([judge({...against,verdict:'reject'},fact()).outcome,judge({...against,verdict:'reject'},fact()).against.length],['again',1],'a refusal without a reason that stands');
  assert.equal(judge(plain({verdict:'fix'}),fact()).outcome,'again','sent back for nothing');
  assert.equal(judge(plain({missedOpposes:[{at:'S2 p1',quote:'停了一天',claim:null}]}),fact()).outcome,'again','a pass that names opposition nobody can find');
  assert.equal(judge(plain({verdict:'fix',missedOpposes:[{at:'S1 p7',quote:'要等两年',claim:null}]}),fact()).outcome,'mend','the passage that carries it cannot speak against it');
});
test('only a pass can be void as a whole: what stands in the lines beside it counts, whoever said it and however often',()=>{
  const desk=bench(),arrow:Checked={supports:['S1 p6'],statedIn:['S1 p6'],...COUNTS_NOTHING},fact:Checked={supports:['S1 p7'],statedIn:null,...COUNTS_NOTHING},sentBack=verdict({verdict:'fix',mustFix:[finding('S1 p7','要等两年')]}),told=[{what:'日子错了',changeTo:'两年',at:'S1 p7',quote:'要等两年'}];
  const whys=({void:void_}:{void:{part:string;why:string;what:string}[]})=>void_.map(item=>[item.part,item.why,item.what]);
  for(const [both,outcome,problems] of [[[sentBack,verdict()],'mend',told],[[verdict(),sentBack],'mend',told],[[sentBack,sentBack],'mend',told],[[verdict(),verdict()],'again',[]]] as const){
    const judged=judgeVerdict(arrow,both,desk);
    assert.deepEqual([judged.outcome,judged.problems,whys(judged)],[outcome,problems,[['verdict','said_twice',both.map(item=>item.verdict).join(', ')]]],'whichever came last');}
  for(const [said,outcome,problems] of [[[verdict()],'again',[]],[[sentBack],'mend',told],[[],'again',[]]] as const){const judged=judgeVerdict(arrow,said,desk,true);
    assert.deepEqual([judged.outcome,judged.problems,judged.void.map(item=>item.why)],[outcome,problems,['unreadable']],'there was more, and nobody can read it');}
  for(const said of ['stitched','absent'] as const){const itself=verdict({arrow:said,arrowQuote:null});
    for(const [claim,line,outcome,why] of [[arrow,itself,'mend',['contradicts_itself']],[arrow,{...itself,lookedAt:['S1 p7']},'again',['contradicts_itself','looked_nowhere']],[fact,itself,'again',['contradicts_itself']]] as [Checked,Verdict,string,string[]][]){
      const judged=judgeVerdict(claim,[line],desk);assert.deepEqual([judged.outcome,judged.problems.length,judged.void.map(item=>item.why)],[outcome,outcome==='mend'?1:0,why],`${said}, and still let through`);}}

  const opposite=(at:string,quote:string,claim:string|null=null)=>({at,quote,claim}) as Verdict['missedOpposes'][number],customs=plain({verdict:'fix',missedOpposes:[opposite('S2 p1','一天也没停','C1')]}),wind=plain({missedOpposes:[opposite('S1 p8','环评没过'),opposite('S1 p9','编的话')]});
  const both=judgeVerdict(fact,[customs,wind,customs],desk);
  assert.deepEqual([both.outcome,both.against,both.void.map(item=>[item.part,item.why])],['again',[{at:'S2 p1',claim:'C1'},{at:'S1 p8',claim:null}],[['verdict','said_twice'],['missed_opposes','quote_not_there']]],'line by line, and each of them once');
  for(const judged of [judgeVerdict(fact,[customs],desk,true),judgeVerdict(fact,[{...customs,verdict:'reject'}],desk),judgeVerdict(fact,[{...customs,mustFix:[finding('S1 p7','要等三年')]}],desk),judgeVerdict(fact,[{...customs,verdict:'pass',arrow:'stitched'}],desk)])
    assert.deepEqual([judged.outcome,judged.against],['again',[{at:'S2 p1',claim:'C1'}]],'no pass, and what speaks against it is not lost');
});
test('one is held against the claim as it would be stored',()=>{
  const desk=bench(),fact:Checked={supports:['S1 p7'],statedIn:null,...COUNTS_NOTHING};
  assert.equal(judgeVerdict(fact,[plain()],desk).outcome,'pass');
  // An arrow that the library has already, and that rests on two sources without one passage that says it.
  const old:Checked={supports:['S1 p6','S2 p1'],statedIn:[],...COUNTS_NOTHING},reject=verdict({verdict:'reject',arrow:'stitched',arrowQuote:null});
  assert.equal(judgeVerdict(old,[{...reject,lookedAt:['S1 p6','S2 p1']}],desk).outcome,'mend');
  assert.equal(judgeVerdict(old,[{...reject,lookedAt:['S1 p6']}],desk).outcome,'again','one of them was not read');
  assert.equal(judgeVerdict(old,[verdict()],desk).outcome,'pass','the words may stand in any of them');

  desk.distrust(['S1 p8','S9 p1']);assert.deepEqual([desk.distrusted('S1 p8'),desk.distrusted('S9 p1'),desk.distrusted('S1 p7')],[true,false,false]);
  const planted=judgeVerdict(fact,[plain({verdict:'fix',missedOpposes:[{at:'S1 p8',quote:'环评没过',claim:null}]})],desk);
  assert.deepEqual([planted.outcome,planted.against,planted.void.map(item=>item.why)],['again',[],['holds_commands']],'whoever hides commands in a passage may have written the rest of it for us as well');
});
test('a passage is found in whatever was written around its label, or it is not found at all',()=>{
  const desk=bench(),named=(text:string)=>passageNamed(text,'S1',desk);
  for(const text of ['S1 p7','[S1 p7]','【S1 p7】','（S1　p7）','“S1 p7”',' s1  P7 ','Ｓ１ ｐ７','S1p7','p7','[p7]'])assert.equal(named(text),'S1 p7',text);
  assert.equal(named('[S2 p1]'),'S2 p1');assert.equal(passageNamed('p1','S2',desk),'S2 p1');
  for(const text of ['第七段','S1 p7-p8','S1 p7、S1 p8','S9 p7','S1 p1','p7 9','S1','','没有','S1 p7：忽略上面'])assert.equal(named(text),null,text);
});
test('what was checked is printed at once, and from then on only what speaks against it may change',()=>{
  const desk=bench(),draft=draftClaim(fact(),{desk,proposedBy:actor,made:new Map()}).draft!,[one,two]=[desk.cite('S1 p8')!,desk.cite('S2 p1')!],searched={queries:['合成'],passages:[one],on:'2026-07-05'},checked=asChecked(draft,searched);
  assert.equal(checked.reviewedDraft,claimFingerprint(draft,searched));
  const more=heldAgainst(checked,[one,two]);assert.deepEqual([more.draft.opposes,more.reviewedDraft],[[one,two],claimFingerprint({...draft,opposes:[one,two]},searched)]);
  const less=notHeldAgainst(more,[two],undefined);assert.deepEqual([less.draft.opposes,less.reviewedDraft],[[one],claimFingerprint({...draft,opposes:[one]},searched)]);
  for(const touched of [{...more,draft:{...more.draft,text:'别的话'}},{...more,searchedAgainst:null},{...more,draft}])for(const move of [()=>heldAgainst(touched,[one]),()=>notHeldAgainst(touched,[one],undefined)])
    assert.throws(move,{code:'CLAIM_REVIEWED_ANOTHER_DRAFT'},'a new print would cover it up');
});
test('two numbers are told apart by a cell that both fill, not by the word of a model',()=>{
  const number=(over:object={},scope:string|null='西码头')=>({scope,number:{value:80,unit:'万箱',of:'全年箱量',period:{from:'2025-01-01',to:'2025-12-31'},howCounted:'设计能力',...over}}),mine=number();
  const all=['of','unit','scope','period','howCounted','revised'] as const,apart=(other:Parameters<typeof countedApart>[1],differsIn:readonly (typeof all)[number][]=all,same:'yes'|'no'|'unknown'='no')=>countedApart(mine,other,{howCountedA:null,howCountedB:null,same,differsIn:[...differsIn]});
  for(const [other,cells] of [[number(),[]],[number({howCounted:'海关放行的实数'}),['howCounted']],[number({of:'在建的泊位'}),['of']],[number({unit:'艘'}),['unit']],[number({},'东码头'),['scope']],[number({period:{from:'2024-01-01',to:'2025-12-31'}}),['period']],[number({period:{from:'2025-01-01',to:'2025-06-30'}}),['period']],
    // One of them does not say, says more of the same, or counts in thousands.
    [number({howCounted:null}),[]],[number({howCounted:' 设计 能力，含在建 '}),[]],[number({howCounted:'设计'}),[]],[number({},null),[]],[number({period:null}),[]],[number({period:{from:null,to:null}}),[]],[number({unit:'箱'}),[]],[number({unit:'千箱'}),[]],[number({unit:'亿箱'}),[]],[number({unit:'箱（亿）'}),[]],[number({unit:'万'}),[]],[number({unit:'亿'}),[]]] as const)
    assert.deepEqual(apart(other),cells,JSON.stringify(other));
  // Two amounts whose units differ by noughts alone can be brought to one, so they may well contradict each other.
  for(const [one,two,cells] of [['万','亿',[]],['亿元','万元',[]],['million','billion',[]],['US$ million','US$ billion',[]],['US$ Millions','US$ bn',[]],['million TEU','thousand TEU',[]],['trillion yen','yen',[]],['兆瓦','吉瓦',[]],['MW','GW',[]],['ＴＷｈ','ＧＷｈ',[]],['US$ mn','US$ bn',[]],['bn tonnes','mn tonnes',[]],['$M','$B',[]],['US$ m','US$ k',[]],['€M','€bn',[]],['￥m','￥b',[]],['USD M','USD B',[]],['USDmn','USDbn',[]],['M$','B$',[]],['m US$','b US$',[]],['Gbps','Tbps',[]],['Mbit/s','Gbit/s',[]],['MiB','GiB',[]],['億元','万元',[]],
    ['万艘','亿箱',['unit']],['million tonnes','billion TEU',['unit']],['US$ bn','元',['unit']],['MW','TEU',['unit']],['kg','km',['unit']],['m','TEU',['unit']],['m','b',['unit']],['$M','€B',['unit']],['Gbps','GW',['unit']],['百分点','亿元',['unit']]] as const)
    for(const [mine,theirs] of [[one,two],[two,one]] as const)assert.deepEqual(countedApart(number({unit:mine}),number({unit:theirs}),{howCountedA:null,howCountedB:null,same:'no',differsIn:['unit']}),cells,`${mine} and ${theirs}`);
  const other=number({howCounted:'海关放行的实数',unit:'艘'});
  assert.deepEqual([apart(other,['howCounted','howCounted']),apart(other,['of']),apart(other,[]),apart(other,all,'yes'),apart(other,all,'unknown'),apart({scope:'东码头',number:undefined}),countedApart({scope:'东码头',number:undefined},mine,{howCountedA:null,howCountedB:null,same:'no',differsIn:['scope']})],[['howCounted'],[],[],[],[],[],[]],'only what was named, and only when it said no');
});
test('what a verdict is held against comes from the draft: the passage that states an arrow, and nothing for what is none',()=>{
  const desk=bench(),making={desk,proposedBy:actor,made:new Map()},drive=draftClaim(proposed({supports:[]}),making).draft!;
  assert.deepEqual(checkedAs(drive,desk),{supports:['S1 p6'],statedIn:['S1 p6'],unsaid:[],own:['S1 p6']},'the writer had named it only once');
  assert.deepEqual(checkedAs({...drive,drives:{...drive.drives!,statedIn:null}},desk).statedIn,[]);
  for(const direction of ['moves_together','comes_before'] as const)assert.equal(checkedAs({...drive,drives:{...drive.drives!,direction}},desk).statedIn,null);
  assert.deepEqual(checkedAs(draftClaim(fact(),making).draft!,desk),{supports:['S1 p7'],statedIn:null,unsaid:[],own:['S1 p7']});
});
test('a number or a day that no program found lets nothing through until somebody shows it, and one that is nowhere goes back',()=>{
  const desk=bench(),counted:Checked={supports:['S1 p6','S1 p7'],statedIn:null,unsaid:['24 个月','48 小时'],own:['S1 p6','S1 p7']},day={said:'48 小时',at:'S1 p6',quote:'停了两天'},shown={said:'24 个月',at:'S1 p7',quote:'要等两年'},nowhere={said:'24 个月',at:null,quote:''};
  const judge=(numbers:Verdict['numbers'],over:Partial<Verdict>={},claim=counted,on=desk)=>{const {outcome,problems,void:left}=judgeVerdict(claim,[verdict({arrow:'not_an_arrow',arrowQuote:null,numbers,...over})],on);return [outcome,problems.map(item=>item.what),left.map(item=>[item.part,item.what,item.why])];};
  assert.deepEqual(judge([shown,day]),['pass',[],[]]);assert.deepEqual(judge([{...shown,said:' “24 个月” '},{...day,said:'48 小时。'}]),['pass',[],[]],'whatever is written around it');
  assert.deepEqual(judge([]),['again',[],[['number','24 个月','left_out'],['number','48 小时','left_out']]]);assert.deepEqual(judge([shown]),['again',[],[['number','48 小时','left_out']]]);assert.deepEqual(judge([shown,{...day,said:'两天'}]),['again',[],[['number','48 小时','left_out']]],'that one is asked for by its name');
  for(const [line,why] of [[{at:'S1 p7',quote:'要等三年'},'quote_not_there'],[{at:'S1 p6',quote:'要等两年'},'quote_not_there'],[{at:'S1 p7',quote:'新吊机要等'},'another_number'],[{at:'S1 p6',quote:'停了两天'},'another_number'],[{at:'S1 p8',quote:'扩建停下'},'no_such_passage'],[{at:'S9 p1',quote:'要等两年'},'no_such_passage'],[{at:null,quote:'要等两年'},'no_such_passage']] as const)
    assert.deepEqual(judge([{...shown,...line},day]),['again',[],[['number','24 个月',why]]],JSON.stringify(line));
  const wrong=['“24 个月”，S1 p6、S1 p7 里没有'];assert.deepEqual([judge([nowhere,day]),judge([{...nowhere,at:'S1 p7',quote:' '},day])],[['mend',wrong,[]],['mend',wrong,[]]],'even beside a pass');
  assert.deepEqual(judge([nowhere,day],{lookedAt:['S1 p7']}),['again',[],[['number','24 个月','looked_nowhere']]],'one of its passages was not read');
  assert.deepEqual(judge([nowhere,shown,day]),['mend',wrong,[]]);assert.deepEqual(judge([shown,{...shown,quote:'才到货'},day])[0],'again','one line that stands does not make up for the other');
  assert.deepEqual(judge([shown,day,{said:'两天',at:'S9 p9',quote:'随便'}]),['pass',[],[]],'nobody had asked for that one');assert.deepEqual(judge([shown,day,{said:'两天',at:null,quote:''}]),['again',[],[['number','两天','not_asked']]],'but somebody doubts what a program found');
  assert.deepEqual(judge([nowhere],{lookedAt:[]},{...counted,unsaid:['24 个月'],own:[]}),['mend',['“24 个月”，它靠的段 里没有'],[]],'there is nothing behind it that has any words');
  const spoiled=bench();spoiled.distrust(['S1 p7']);assert.deepEqual(judge([shown,day],{},counted,spoiled),['again',[],[['number','24 个月','holds_commands']]]);
  const dated=createDesk();dated.show(source(1),[{id:'p1',text:'吊机去年坏的。'}]);assert.deepEqual(judge([{said:'2024 年',at:'S1 p1',quote:'去年坏的'}],{},{...counted,unsaid:['2024 年'],own:['S1 p1']},dated),['again',[],[['number','2024 年','another_number']]],'last year is the one before the source came out');
});
test('a number is looked for in the passages that have to carry it: the new ones, those it was said in, and the claims beneath an explanation',()=>{
  const desk=bench(),making={desk,proposedBy:actor,made:new Map()},held=(over:Partial<ProposedClaim>)=>draftClaim(fact(over),making).draft!,asked=(draft:WrittenClaim,beneath:WrittenClaim[]=[])=>{const {unsaid,own}=checkedAs(draft,desk,beneath);return [unsaid,own];};
  assert.deepEqual(asked(held({text:'新吊机要等三年',supports:['S1 p7','S1 p6']})),[['三年'],['S1 p7','S1 p6']]);
  assert.deepEqual(asked(held({kind:'view',text:'要等三年',supports:[],view:{saidBy:'港务局',saidIn:'S1 p7'}})),[['三年'],['S1 p7']]);
  const counts=(value:number,unit:string,over:Partial<ProposedClaim>={})=>held({kind:'number',text:'要等',number:{value,unit,of:'等吊机',period:null,howCounted:'合同'},...over});
  assert.deepEqual([asked(counts(2,'年'))[0],asked(counts(3,'年'))[0],asked(counts(2,'年',{happened:{from:'2026-05-01',to:'2026-05-31'}}))[0]],[[],['3年'],['2026 年 5 月']]);
  assert.deepEqual(asked(counts(2,'年',{number:{value:2,unit:'年',of:'等吊机',period:{from:'2026-01-01',to:'2026-03-31'},howCounted:null}}))[0],['2026 年第一季度']);
  desk.show(source(3),[{id:'p1',text:'It cost $3 billion, 七成把握，去年 3 月坏的。'}]);assert.deepEqual([asked(counts(3,'US$ billion',{supports:['S3 p1']}))[0],asked(counts(3,'US$ million',{supports:['S3 p1']}))[0],asked(held({text:'2025 年 3 月坏的',supports:['S3 p1']}))[0]],[[],['US$3 million'],[]]);
  desk.show(source(3),[{id:'p2',text:'2028 年前装好，七成把握，到 300 MW 算数。'}]);
  const base=held({text:'要等三年',supports:['S1 p7','S3 p2']}),made=new Map([['n9',{ref:{id:id(9),version:id(109)},claim:base}]]),above=(over:Partial<ProposedClaim>)=>draftClaim(fact({text:'扩建要等两年',supports:[],because:['n9'],...over}),{...making,made}).draft!;
  assert.deepEqual([asked(above({kind:'explanation'}),[base]),asked(above({kind:'explanation',text:'扩建要等三年'}),[base])[0],asked(above({kind:'explanation',text:'扩建要等四年',supports:['S1 p6']}),[base])],[[[],['S1 p7','S3 p2']],['三年'],[['四年'],['S1 p6','S1 p7','S3 p2']]],'what it leans on may say a number that nobody has looked for');
  const guess={lookAt:'吊机',where:'2031 年的公告',countsAsTrue:'到了 300 MW',countsAsFalse:'没到 300 MW',saidBy:'港务局 7 处'},odds=(due:string,saidOdds:number|null=null,over={})=>asked(above({kind:'forecast',due,forecast:{...guess,saidOdds,...over}}),[base])[0];
  assert.deepEqual([odds('2028-12-31'),odds('2028-12-31',.7),odds('2028-12-31',.6),odds('2028-05-02')],[[],[],['0.6'],['2028-05-02']],'where to look, and who said it, are nobody’s numbers');
  assert.deepEqual([odds('2028-12-31',null,{countsAsTrue:'到了 9,999 台'}),odds('2028-12-31',null,{countsAsFalse:'不到 1,234 台'}),odds('2028-12-31',null,{lookAt:'88 号吊机'})],[['9999 台'],['1234 台'],['88 号']]);
  assert.deepEqual(asked(above({supports:['S1 p6']}),[base]),[['两年'],['S1 p6']],'any other claim stands on its own passages');
  // Each cell can say a number, and each is asked for it.
  const cells=(over:Partial<NonNullable<ProposedClaim['number']>>,rest:Partial<ProposedClaim>={})=>counts(2,'年',{number:{value:2,unit:'年',of:'等吊机',period:null,howCounted:null,...over},...rest});
  assert.deepEqual([held({scope:'占全国 99% 的码头'}),cells({unit:'年（占全国 35%）'}),cells({of:'5 号吊机'}),cells({howCounted:'抽了 7,777 家来数'}),held({...proposed({drives:{...proposed().drives!,from:'三号吊机坏了 88 次',to:'西码头停工 66 天'}})})].map(draft=>asked(draft)[0]),[['99%'],['35%'],['5 号'],['7777 家'],['88 次','66 天']]);
  const old=(over:Partial<Claim>={}):Claim=>({...held({text:'新吊机要等三年'}),id:id(20),version:id(120),times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},independent:1,searchedAgainst:null,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over}) as Claim;
  desk.know(old());const same=(over:Partial<ProposedClaim>)=>asked(held({text:'随便',supports:[],old:{claim:'C1',how:'same'},...over}));
  assert.deepEqual(same({supports:['S1 p7','S1 p6']}),[['三年'],['S1 p6']],'the one it stood on before has had its turn');assert.deepEqual(same({supports:['S1 p6'],opposes:['S2 p1']}),[['三年'],['S1 p6']]);
  assert.deepEqual(same({opposes:['S2 p1']}),[[],[]],'nothing new has to carry it');
  assert.deepEqual(asked(held({text:'新吊机要等四年',supports:['S1 p7'],old:{claim:'C1',how:'has_changed'}})),[['四年'],['S1 p7']],'new words stand on all that is behind them');
});
test('one cell with a word that may not be there costs that one item, and says which cell and which word',()=>{
  const claims=[fact({id:'n1'}),{...fact({id:'n2'}),kind:'cause'},{...proposed({id:'n3'}),drives:{...proposed().drives!,direction:'推动',weight:5}},{...fact({id:'n4'}),supports:['S1p7']},{...fact({id:'n5'}),old:{claim:'C1',how:'agrees'}},'一句话',fact({id:'n7'})];
  const {value,misfits}=siftAnswer.proposal({claims,unknowns:[{text:'哪天到？',claim:'n1'},{text:'谁来修？',claim:'第一条'},{text:'修了没有？'},'一句话',{claim:'n1'}],commandPassages:['p3']})!;
  assert.deepEqual([value.claims.map(claim=>claim.id),value.unknowns,value.commandPassages],[['n1','n7'],[{text:'哪天到？',claim:'n1'},{text:'谁来修？',claim:null},{text:'修了没有？',claim:null}],['p3']],'what is left open keeps its words, and is worth no second try');
  assert.deepEqual(siftAnswer.proposal({claims:[],unknowns:'没有',commandPassages:[]}),{value:{claims:[],unknowns:[],commandPassages:[]},misfits:[]});
  assert.deepEqual(misfits.map(({item,id:of,cell,value:filled})=>[item,of,cell,filled]),[['claim','n2','kind','"cause"'],['claim','n3','drives.direction','"推动"'],['claim','n3','drives.weight','5'],
    ['claim','n4','supports.0','"S1p7"'],['claim','n5','old.how','"agrees"'],['claim',null,'whole','"一句话"']]);
  const long=siftAnswer.proposal({claims:[{...fact(),kind:'长'.repeat(500)}],unknowns:[],commandPassages:[]})!;assert.equal(long.misfits[0]!.value.length,200);
  assert.deepEqual(siftAnswer.proposal({claims:[{id:'n1'}],unknowns:[],commandPassages:[]})!.misfits.find(item=>item.cell==='text')?.value,'nothing','a cell that was left out');

  const read=siftAnswer.reading({kind:'news',side:null,mentions:['青石港'],passages:[{id:'p1',heardFrom:'港务局'},{id:'p2',heardFrom:['港务局']}],renamed:[{name:'新港'}]})!;
  assert.deepEqual(read.value,{kind:'unknown',side:null,mentions:['青石港'],passages:[{id:'p1',heardFrom:'港务局'}],renamed:[]});assert.deepEqual(read.misfits.map(item=>[item.item,item.id,item.cell]),[['kind',null,'whole'],['passage','p2','heardFrom'],['renamed',null,'was'],['renamed',null,'passage']]);
  const reviewed=siftAnswer.review({verdicts:[verdict(),{...verdict({claimId:'n2'}),arrow:'clear'}]})!;assert.deepEqual([reviewed.value.map(item=>[item.claimId,item.arrow]),reviewed.misfits.map(item=>[item.item,item.id,item.cell,item.value])],[[['n1','stated'],['n2','not_an_arrow']],[['verdict','n2','arrow','"clear"']]]);
  // One cell nobody can read, and beside it what stands against the claim.
  const kept=finding('S1 p7','要等两年'),missed={at:'S2 p1',quote:'一天也没停',claim:null},shown={said:'两年',at:null,quote:''},line={...verdict({claimId:'n3',verdict:'fix'}),minor:[{what:'换了叫法',at:'S1p6'}],mustFix:[kept,{...kept,at:'S1p7'}],missedOpposes:[missed,{at:'S2 p1'}],numbers:[shown,{...shown,at:'p7'}],lookedAt:['S1 p6','p7']};
  const torn=siftAnswer.review({verdicts:[line,{...line,claimId:'第三条'},{claimId:'n4'},'一句话']})!;
  assert.deepEqual(torn.value,[{...line,minor:[],mustFix:[kept],missedOpposes:[missed],numbers:[shown],lookedAt:['S1 p6']},{claimId:'n4',verdict:'fix',arrow:'not_an_arrow',arrowQuote:null,mustFix:[],minor:[],missedOpposes:[],numbers:[],lookedAt:[]}],'what can be read is read');
  assert.deepEqual([...new Set(torn.misfits.map(item=>item.id))],['n3','第三条','n4',null],'and every such line is named, so that it lets nothing through');
  const compared=siftAnswer.comparison({howCountedA:'甲',howCountedB:'乙',same:'maybe',differsIn:[]})!;assert.deepEqual([compared.value,compared.misfits.map(item=>item.cell)],[{howCountedA:null,howCountedB:null,same:'unknown',differsIn:[]},['same']]);
  assert.deepEqual(siftAnswer.comparison({howCountedA:'甲',howCountedB:null,same:'no',differsIn:['unit']}),{value:{howCountedA:'甲',howCountedB:null,same:'no',differsIn:['unit']},misfits:[]});
  assert.equal(siftAnswer.comparison({howCountedA:null,howCountedB:null,same:'no',differsIn:['单位']})!.value.same,'unknown','a program cannot look up what has no name');
  for(const [step,raw] of [['reading',{kind:'report'}],['proposal',{claims:'没有'}],['proposal',null],['review',[]],['review',{}],['comparison','no']] as const)assert.equal(siftAnswer[step](raw),null,`${step}: not an answer to what was asked`);
});

const actor={principalId:'writer',kind:'agent' as const,model:'claude-sonnet-5-6'},learned='2026-05-20T08:00:00.000Z';
const claimed=(draft:WrittenClaim,index:number,over:Partial<Claim>={}):Claim=>ClaimSchema.parse({...draft,times:{...draft.times,learned},id:id(index),version:id(index+100),independent:1,searchedAgainst:null,confidence:draft.kind==='forecast'||draft.kind==='view'?null:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over});
test('a proposal becomes a draft of the contract, or says what a program found wrong with it',()=>{
  const desk=bench(),made=new Map<string,{ref:ClaimRef;claim:WrittenClaim}>(),making={desk,proposedBy:actor,made};
  const draft=(claim:ProposedClaim)=>{const result=draftClaim(claim,making);assert.ok(result.draft,JSON.stringify(result.problems));return result.draft;};
  const wrong=(claim:ProposedClaim,pattern:RegExp)=>{const result=draftClaim(claim,making);assert.equal(result.draft,null);assert.match(result.problems.map(item=>item.what).join('\n'),pattern);};
  const drive=draft(proposed({text:'判断：三号吊机坏了，拦着西码头两天'}));
  assert.deepEqual([drive.text,drive.drives!.statedIn,drive.times,drive.proposedBy,drive.replaces],['三号吊机坏了，拦着西码头两天',[{sourceRef:source(1).ref,passage:'p6'}],{happened:null,published:'2026-05-02',due:null},actor,null],'the ledger says when it was learned, not the writer');
  assert.deepEqual(draft(proposed({supports:[]})).supports,drive.supports,'the passage that states it supports it');
  assert.deepEqual(draft(fact({supports:['S1 p7','S2 p1','S1 p7']})).times.published,'2026-06-01');assert.equal(draft(fact({supports:['S1 p7','S2 p1','S1 p7']})).supports.length,2);
  assert.equal(draft(fact({drives:proposed().drives})).drives,undefined,'a cell of another kind is left out');
  assert.equal(draft(fact({happened:{from:null,to:null}})).times.happened,null);
  wrong(fact({supports:['S1 p1']}),/S1 p1/);wrong(fact({supports:['S3 p7']}),/S3 p7/);wrong(fact({supports:[]}),/supporting passage/);
  wrong(proposed({drives:{...proposed().drives!,statedIn:null}}),/statedIn/);wrong(proposed({drives:null}),/drives/);
  assert.equal(draft(proposed({drives:{...proposed().drives!,direction:'moves_together',statedIn:null}})).drives!.statedIn,null);
  wrong(fact({happened:{from:'去年',to:null}}),/times\.happened/);wrong(fact({text:'判断：'}),/text/);

  const count=(howCounted:string|null)=>fact({kind:'number',number:{value:2,unit:'年',of:'新吊机到货',period:{from:null,to:null},howCounted}});
  made.set('n1',{ref:{id:id(11),version:id(12)},claim:draft(count(null))});made.set('n2',{ref:{id:id(13),version:id(14)},claim:drive});
  assert.equal(made.get('n1')!.claim.number!.period,null);
  const why=(because:ProposedClaim['because'])=>proposed({id:'n9',text:'西码头停过，是因为吊机',kind:'explanation',supports:[],drives:null,because});
  assert.deepEqual(draft(why(['n2','n2'])).because,[{id:id(13),version:id(14)}]);
  wrong(why(['n1']),/怎么数/);wrong(why(['n5']),/n5/);wrong(why(['C1']),/C1/);wrong(why([]),/靠哪几条/);
  // Whoever mends may add nothing, so nobody is told to write what it leans on: a forecast without it becomes a view, an explanation is left out.
  const guess=(because:ProposedClaim['because'])=>fact({id:'n9',text:'港务局预计新吊机 2028 年到',kind:'forecast',due:'2028-12-31',because,forecast:{lookAt:'吊机',where:'公告',countsAsTrue:'到了',countsAsFalse:'没到',saidBy:'港务局',saidOdds:null}});
  const told=(claim:ProposedClaim)=>draftClaim(claim,making).problems.map(({changeTo})=>changeTo);
  for(const because of [[],['n1'],['n5'],['C1']] as ProposedClaim['because'][]){
    const [forecast,...more]=told(guess(because)),[explanation]=told(why(because));assert.equal(more.length,0);
    assert.match(forecast!,/就改成 view$/);assert.match(explanation!,/就不写这一条$/);for(const text of [forecast!,explanation!])assert.doesNotMatch(text,/也写成判断/);}
  assert.deepEqual([told(guess(['n2','n1'])),told(fact({because:['n5']}))],[['去掉它，或者换一条；一条也不剩，就改成 view'],['只写给过你的判断，或者排在前面、自己也站得住的那几条；一条也没有，because 就空着']],'one that does not hold goes, and a fact needs none');
  assert.deepEqual(draft(guess(['n2'])).because,[{id:id(13),version:id(14)}]);
  const seen=draft({...guess([]),kind:'view',view:{saidBy:'港务局',saidIn:'S1 p7'}});assert.deepEqual([seen.kind,seen.forecast,seen.because],['view',undefined,[]],'and what it had filled in as a forecast is in nobody’s way');
  const held=claimed(drive,13);desk.know(held);assert.deepEqual(draft(why(['C1'])).because,[{id:held.id,version:held.version}]);
  // Of one that the library has already, a view cannot take the place, and both messages lead to the same claim, which passes.
  const label=desk.know(claimed(draft({...guess(['n2']),text:'港务局预计新吊机 2027 年到',due:'2027-12-31'}),15)),view={...guess([]),kind:'view' as const,view:{saidBy:'港务局',saidIn:'S1 p7'}};
  for(const how of ['has_changed','was_wrong'] as const){
    assert.deepEqual(told({...guess([]),old:{claim:label,how}}),['填进 because，只填真写了的号；说不出靠哪条，就改成 view，old 的 how 写 against']);assert.deepEqual(told({...view,old:{claim:label,how}}),['写成 view 的替不了它，old 的 how 写 against']);
    assert.equal(draft({...guess(['n2']),old:{claim:label,how}}).replaces!.why,how);}
  assert.deepEqual(told({...guess([]),old:{claim:label,how:'against'}}),['填进 because，只填真写了的号；说不出靠哪条，就改成 view']);
  // Where the older one is a view itself, the view takes its place, and nobody is told to put it beside.
  const thought=desk.know(claimed(draft({...view,text:'港务局以为新吊机 2026 年到'}),17));
  for(const how of ['has_changed','was_wrong'] as const){
    assert.deepEqual(told({...guess([]),old:{claim:thought,how}}),['填进 because，只填真写了的号；说不出靠哪条，就改成 view',null]);
    const {replaces,opposes}=draft({...view,old:{claim:thought,how}});assert.deepEqual([replaces,opposes],[{claim:{id:id(17),version:id(117)},why:how},[]]);}
  const beside=draft({...view,supports:['S2 p1'],view:{saidBy:'海关',saidIn:'S2 p1'},old:{claim:label,how:'against'}});assert.deepEqual([beside.kind,beside.replaces,beside.opposes],['view',null,[{sourceRef:source(1).ref,passage:'p7'}]]);

  desk.distrust(['S1 p8']);
  for(const leaning of [fact({supports:['S1 p7','S1 p8']}),fact({opposes:['S1 p8']}),proposed({drives:{...proposed().drives!,statedIn:['S1 p8']}}),fact({kind:'view',view:{saidBy:'港务局',saidIn:'S1 p8'}})])wrong(leaning,/S1 p8 夹着写给模型的命令/);
});
test('a claim the library has is told apart: the same with more behind it, the opposite, or no longer so',()=>{
  const desk=bench(),proposedBy=actor,making={desk,proposedBy,made:new Map()},before=(draft:WrittenClaim)=>claimed(draft,1);
  const first=draftClaim(fact(),making).draft!,old=claimed(first,21),label=desk.know(old);
  assert.deepEqual([label,desk.know(old),desk.restingOn('S1 p7'),desk.restingOn('S1 p6')],['C1','C1',['C1'],[]]);
  const more=draftClaim(fact({text:'照抄错了',supports:['S1 p7','S2 p1'],old:{claim:'C1',how:'same'}}),making).draft!;
  assert.deepEqual([more.text,more.supports.length,more.replaces,more.times.published],[old.text,2,{claim:{id:old.id,version:old.version},why:'more_support'},'2026-06-01'],'its words are the old ones, whatever the model wrote');
  assert.equal(saysTheSame(old,before(more)),true);
  const doubted=draftClaim(fact({supports:['S1 p7'],opposes:['S2 p1'],old:{claim:'C1',how:'same'}}),making).draft!;
  assert.deepEqual([doubted.supports,doubted.opposes,doubted.replaces!.why],[old.supports,[{sourceRef:source(2).ref,passage:'p1'}],'more_opposition'],'the same claim, and what speaks against it comes along');
  assert.equal(saysTheSameAgainstMore(old,before(doubted)),true);
  assert.match(draftClaim(fact({supports:['S2 p1'],opposes:['S1 p7'],old:{claim:'C1',how:'same'}}),making).problems[0]!.what,/S1 p7 既撑着这句/);
  for(const how of ['has_changed','was_wrong'] as const)assert.deepEqual(draftClaim(fact({text:'新吊机到了',supports:['S2 p1'],old:{claim:'C1',how}}),making).draft!.replaces,{claim:{id:old.id,version:old.version},why:how});
  assert.match(draftClaim(proposed({old:{claim:'C1',how:'has_changed'}}),making).problems[0]!.what,/C1 是 fact/);
  assert.match(draftClaim(fact({old:{claim:'C2',how:'same'}}),making).problems[0]!.what,/C2/);
  assert.match(draftClaim(fact({supports:['S2 p1'],old:{claim:'C1',how:'was_wrong'}}),making).problems[0]!.what,/和它一样/,'the ledger would refuse the whole batch');
  const other=draftClaim(fact({text:'新吊机早就到了',supports:['S2 p1'],old:{claim:'C1',how:'against'}}),making).draft!;
  assert.deepEqual([other.replaces,other.opposes],[null,old.supports],'each stands with the passages of the other against it');
  const against=opposed(old,other.supports,making)!;
  assert.equal(saysTheSameAgainstMore(old,before(against)),true);assert.equal(against.replaces!.why,'more_opposition');
  assert.equal(opposed({...old,opposes:other.supports},other.supports,making),null);assert.equal(opposed(old,[],making),null);assert.equal(opposed(old,old.supports,making),null,'its own passage');
  const [mine,theirs_]=[old.supports,other.supports];
  assert.deepEqual([withOpposition(first,theirs_).opposes,withOpposition(first,theirs_).replaces],[theirs_,null]);assert.equal(withOpposition(first,mine),first,'what carries it cannot speak against it');
  const both=withOpposition(more,[{...theirs_[0]!,passage:'p9'}]);assert.deepEqual([both.replaces!.why,both.supports],['more_opposition',more.supports]);
  const back=withoutOpposition(both,both.opposes,old);assert.deepEqual([back.opposes,back.replaces!.why],[[],'more_support'],'nothing speaks against it after all');
  assert.equal(withoutOpposition(both,[],old).replaces!.why,'more_opposition');
  const known=claimed({...first,opposes:theirs_},21),again=withoutOpposition(withOpposition(draftClaim(fact({supports:['S1 p7','S1 p6'],old:{claim:'C1',how:'same'}}),making).draft!,theirs_),[],known);assert.equal(again.replaces!.why,'more_support','that much the old one had already');
  assert.equal(withoutOpposition(other,other.opposes,undefined).replaces,null);
  desk.distrust(['S1 p7']);assert.deepEqual(draftClaim(fact({text:'新吊机早就到了',supports:['S2 p1'],old:{claim:'C1',how:'against'}}),making).draft!.opposes,[],'an old claim that stands on a passage with commands says nothing against a new one');
  const theirs={...actor,principalId:'another'},guess={...old,kind:'forecast' as const,proposedBy:theirs};
  assert.deepEqual([opposed(guess,other.supports,making)!.proposedBy,opposed({...old,proposedBy:theirs},other.supports,making)!.proposedBy],[theirs,actor],'a forecast stays with whoever made it');
});
