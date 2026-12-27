import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaimSchema,ConclusionRowSchema,ConclusionSchema,PlacementSchema,type Claim,type ClaimRef,type ConclusionRow,type Placement,type Question,type Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {CALLS_PER_CONCLUSION,CLAIMS_SHOWN,CONCLUSION_CHARS,conclusionFrom,conclusionToWrite,createConcluder,createConclusionReader,fitConclusion,onlyMended,piecesOf,saysOnly,siftConclusion,withoutFaults,type ClaimToWeigh,type Concluded,type ConclusionAsked,type ConclusionDraft,type ConclusionToWrite,type ConclusionWritten,type ShownClaim} from '../src/concluding.ts';
import type {CapabilityContext} from '../src/sources.ts';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,scope={projectId:'synthetic',spaceId:'synthetic'},writer={principal:{id:'writer'},scope,purpose:'exploration_reading'} as unknown as CapabilityContext;
const reviewer={principalId:'reviewer',kind:'agent' as const,model:'declared'},ref=(index:number)=>({...scope,domain:'source' as const,objectId:id(index),versionId:id(index+100),contentDigest:null});
const refOf=({id,version}:ClaimRef):ClaimRef=>({id,version}),keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
const claim=(index:number,text:string,over:Partial<Claim>={},version=index):Claim=>ClaimSchema.parse({id:id(index+200),version:id(version+300),text,kind:'fact',times:{happened:null,published:'2026-05-02',due:null,learned:'2026-05-20T08:00:00.000Z'},supports:[{sourceRef:ref(index),passage:'p1'}],
  opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:{principalId:'writer',kind:'agent',model:'small'},independent:1,searchedAgainst:null,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over});
const drives=(from:string,to:string)=>({kind:'drives' as const,drives:{from:{name:from,pageRef:null},to:{name:to,pageRef:null},direction:'holds_back' as const,weight:2 as const,statedIn:null}});
const late=claim(1,'临海省的新泊位因为缺焊工，预计要晚 3 到 5 个月完工',{...drives('缺焊工','临海省新泊位'),scope:'临海省'}),cranes=claim(2,'东湾市的两座码头请不到焊工，吊机晚装两个月'),
  dropped=claim(3,'2025 年青石国取消的码头比上一年多，多出来的里头 60% 是贷款没批下来'),built=claim(4,'青石国有 40 座码头在建，其中 95% 已经租出去',{confidence:'medium'}),
  onTime=claim(5,'海风公司认为，开了工的码头都能照期完工',{kind:'view',view:{saidBy:'海风公司',saidIn:{sourceRef:ref(5),passage:'p1'}},confidence:null,state:'contested'}),old=claim(6,'白沙市停收新码头的用电申请',{times:{happened:null,published:'2024-03-01',due:null,learned:'2026-05-20T08:00:00.000Z'}});
const six=[late,cranes,dropped,built,onTime,old],numbered=(claims:readonly Claim[]):ClaimToWeigh[]=>claims.map((claim,index)=>({n:index+1,claim,place:null,from:['合成周刊']}));
const good:ConclusionWritten={answer:'有些地方是，预计晚 3 到 5 个月完工；2025 年多取消的码头，六成是贷款没批。',because:[1,3],nearest:[],columns:[{title:'拖晚了',note:'缺焊工，活干得慢',claims:[{n:1,short:'临海省预计晚 3 到 5 个月'},{n:2,short:'东湾市两座，吊机晚装两个月'}]},
  {title:'照样在建',note:'手上还有不少',claims:[{n:4,short:'40 座在建，95% 已租出'},{n:5,short:'海风公司说都能照期完工'}]}]};
const whyNot=(over:Partial<ConclusionWritten>,claims:readonly Claim[]=six,withColumns=true)=>fitConclusion({...good,...over},{claims:numbered(claims),withColumns}).faults.map(({called,why})=>`${called}：${why}`).join('；')||null;
/** The first column with one thing in it changed. */
const column=(over:Partial<ConclusionWritten['columns'][number]>):Partial<ConclusionWritten>=>({columns:[{...good.columns[0]!,...over},good.columns[1]!]}),short=(n:number,text:string)=>column({claims:[{n,short:text}]});

test('a program takes what fits, and names each piece that is too long, one column too many, or a claim that stands in two',()=>{
  assert.equal(whyNot({}),null);const [answer36,answer37]=[36,37].map(length=>'长'.repeat(length));assert.equal(CONCLUSION_CHARS.answer,36);
  for(const over of [{answer:answer36},{answer:`${'长'.repeat(30)}，， harbourharbo`},{answer:'有的晚了；有的没晚。'},column({title:'长'.repeat(6)}),column({note:'长'.repeat(14)}),short(1,'长'.repeat(16))] as Partial<ConclusionWritten>[])assert.equal(whyNot(over),null,JSON.stringify(over));
  const three=[...good.columns,{title:'别的',note:'别的事',claims:[{n:6,short:'白沙市停收申请'}]}],more=(title:string,n:number)=>({title,note:'别的事',claims:[{n,short:'别的事'}]});
  for(const [over,says] of [[{answer:answer37},/^头一句：超过 36 个字$/],[{answer:`${'长'.repeat(30)}harbourharbou`},/^头一句：超过 36 个字$/],[{answer:'有的晚。有的没晚。有的停。'},/^头一句：超过两小句$/],[column({title:'长'.repeat(7)}),/^第 1 栏的标题：超过 6 个字$/],[column({note:'长'.repeat(15)}),/^第 1 栏标题下那句：超过 14 个字$/],[short(1,'长'.repeat(17)),/^第 1 栏里 1 号的短说法：超过 16 个字$/],
    [{columns:[]},/^分栏：要分二到四栏，写了 0 栏$/],[{columns:good.columns.slice(1)},/^分栏：要分二到四栏，写了 1 栏$/],[{columns:[...three,more('甲',3),more('乙',7)]},/^第 5 栏的标题：最多 4 栏，这一栏多了$/],[{columns:[good.columns[0]!,{...good.columns[1]!,title:'拖晚了'}]},/^第 2 栏的标题：前头有一栏也叫这个$/],[{columns:[...good.columns,{...more('别的',1),claims:[...more('别的',1).claims,...more('别的',3).claims]}]},/^第 3 栏里 1 号的短说法：前头已经放过这一号，一句只放一回$/],
    [column({claims:[]}),/^第 1 栏的标题：这一栏没有判断$/],[column({title:' '}),/^第 1 栏的标题：没写$/],[column({note:' '}),/^第 1 栏标题下那句：没写$/],[short(1,' '),/^第 1 栏里 1 号的短说法：没写$/],[{because:[]},/^头一句：没写靠哪几句$/],[{because:[1,3,9]},/^头一句：给你的判断里没有这几号：9$/],[column({claims:[...good.columns[0]!.claims,{n:8,short:'别的'}]}),/^第 1 栏里 8 号的短说法：给你的判断里没有这一号$/],
    [{answer:'见 www.example.invalid',because:[1]},/^头一句：里头有网址$/],[short(1,'看 example.com'),/^第 1 栏里 1 号的短说法：里头有网址$/]] as [Partial<ConclusionWritten>,RegExp][])assert.match(whyNot(over,over.columns?.length===5?[...six,old]:six)??'',says,JSON.stringify(over));
  assert.equal(whyNot({columns:three}),null);
  // A question that has no columns loses those that came along; it is the same with whoever wrote no sentence.
  const fit=(over:Partial<ConclusionWritten>,withColumns:boolean)=>fitConclusion({...good,...over},{claims:numbered(six),withColumns});
  assert.deepEqual(fit({because:[3,1,3],nearest:[2]},false),{written:{...good,because:[3,1],columns:[]},faults:[]});assert.deepEqual(fit({answer:' ',nearest:[4,5,4,1,2]},true),{written:{answer:null,because:[],columns:[],nearest:[4,5,1]},faults:[]});
  assert.match(whyNot({answer:null,nearest:[]})??'',/没说哪几句最靠近/);assert.match(whyNot({answer:null,nearest:[7]})??'',/没有这几号：7/);
});
test('a number has to stand in the very claims that a piece leans on',()=>{
  for(const [over,says] of [[{answer:'预计晚 6 个月。'},/^头一句：这几个数，它靠的判断里没有：6 个月$/],[{answer:'有 40 座在建。'},/^头一句：.*40 座$/],[short(2,'晚 3 到 5 个月'),/^第 1 栏里 2 号的短说法：这几个数/],[column({note:'一共 40 座'}),/^第 1 栏标题下那句：.*40 座$/],[column({title:'晚 9 个月'}),/^第 1 栏的标题：.*9 个月$/]] as [Partial<ConclusionWritten>,RegExp][])assert.match(whyNot(over)??'',says,JSON.stringify(over));
  assert.equal(whyNot({columns:[good.columns[0]!,{...good.columns[1]!,note:'要晚 3 到 5 个月',claims:[{n:4,short:'40 座在建'},{n:1,short:'临海省晚了'}]}]}),'第 2 栏里 1 号的短说法：前头已经放过这一号，一句只放一回；第 2 栏标题下那句：这几个数，它靠的判断里没有：3 个月、5 个月','nor in one that has no place there');
  assert.equal(whyNot({answer:'有 40 座在建。',because:[4]}),null);assert.equal(whyNot(short(2,'两座晚装 2 个月')),null);
  // The day on which the source came out was shown as well, and no other year was.
  assert.deepEqual([whyNot(short(6,'2024 年白沙市停收申请')),whyNot(short(6,'2025 年白沙市停收申请'))],[null,'第 1 栏里 6 号的短说法：这几个数，它靠的判断里没有：2025 年']);
});
test('a share of what came on top, or of some part, is not told as a share of all',()=>{
  const says=(answer:string,because:number[],claims=six)=>whyNot({answer,because},claims,false),top=(as:string)=>`头一句：判断里的 ${as} 说的是新增的、多出来的那一份，这层意思没写出来`;
  for(const answer of ['码头取消，60% 是贷款没批。','取消的码头大多因为贷款，占 60%。','60%：贷款没批，取消的不少。'])assert.equal(says(answer,[3]),top('60%'),answer);
  for(const answer of ['多取消的码头，60% 是贷款没批。','2025 年新取消的，60% 是贷款没批。','取消的比上一年多，增量里 60% 是贷款。'])assert.equal(says(answer,[3]),null,answer);
  const grown=claim(7,'青石国今年新增的用电里，三成来自码头，全国的用电涨了 5%'),before=claim(8,'码头要了 30% 的新增用电，总共 12 万度');
  assert.deepEqual([says('用电三成来自码头。',[1],[grown]),says('新用电里三成来自码头。',[1],[grown]),says('全国用电到了 5%。',[1],[grown]),says('码头要了 30% 的电。',[1],[before]),says('一共 12 万度。',[1],[before])],[top('三成'),null,null,top('30%'),null]);
  // Of a part it is enough that the whole stands beside it, by its name or by its own number.
  const part='第 2 栏里 4 号的短说法：判断里的 95% 说的是其中的那一份，这层意思没写出来';
  for(const [text,why] of [['95% 已租出',part],['40 座在建，95% 已租出',null],['在建的 95% 已租出',null],['其中 95% 已租出',null]] as const)assert.equal(whyNot({columns:[good.columns[0]!,{...good.columns[1]!,claims:[{n:4,short:text}]}]}),why,text);
  // A number that counts is itself, whatever it is part of. Only a share needs what it is a share of.
  const some=claim(8,'东湾有 40 座码头，其中 6 座停工、三成缺吊机、四分之一缺焊工、一半没通电，缺的人是去年的 3 倍'),of=(as:string)=>`头一句：判断里的 ${as} 说的是其中的那一份，这层意思没写出来`;
  assert.deepEqual(['东湾停工 6 座。','东湾有 6 座停工。','三成缺吊机。','四分之一缺焊工。','一半没通电。','东湾三成缺吊机，停工 6 座。'].map(answer=>says(answer,[1],[some])),[null,null,of('三成'),of('四分之一'),of('一半'),null]);
  const times=claim(9,'东湾有 40 座码头，其中缺焊工的是去年的 3 倍、占 15%');assert.deepEqual(['缺焊工到了去年 3 倍。','缺焊工到了 15%。'].map(answer=>says(answer,[1],[times])),[of('3 倍'),of('15%')]);
  assert.equal(says('又添了码头，60% 是贷款没批。',[3]),null);
  // What stands in the title is read together with the line under it, and not the other way round: that line may go.
  const under=(title:string,note:string)=>whyNot(column({title,note,claims:[{n:3,short:'2025 年比上一年多'}]}));assert.deepEqual([under('多取消的','60% 因为贷款'),under('取消了','60% 因为贷款'),under('60% 因贷款','多取消的那些')].map(why=>why?.split('：判断里的 60% ')[0]??null),[null,'第 1 栏标题下那句','第 1 栏的标题']);
  assert.equal(whyNot({answer:'取消的 60% 是贷款没批。',because:[3,7]},[...six,claim(7,'取消的码头 60% 是贷款没批')]),null,'another claim says it of all');
});
test('what is contested carries no sentence alone',()=>{
  assert.match(whyNot({answer:'海风公司说能照期完工。',because:[5]})??'',/全是有争的/);assert.equal(whyNot({answer:'有些晚了；海风公司说能照期完工。',because:[1,5]}),null);
});
test('an answer of another shape is of no use',()=>{
  assert.deepEqual(siftConclusion.conclude(good),{value:good,misfits:[]});assert.deepEqual([siftConclusion.conclude({...good,because:['1']}),siftConclusion.conclude({answer:'甲'}),siftConclusion.checkConclusion({parts:[{part:1,ok:'是',wrong:null}]}),siftConclusion.checkConclusion({ok:true,wrong:null})],[null,null,null,null]);
  const parts=[{part:1,ok:false,wrong:'说重了'}];assert.deepEqual(siftConclusion.checkConclusion({parts}),{value:{parts},misfits:[]});
});

const topic={id:id(1),text:'缺焊工是不是在拖慢青石国的新码头？',about:[{name:'青石国的新码头',pageRef:null}],from:'person'} as unknown as Question,shownOf=(claims:readonly Claim[]):ShownClaim[]=>claims.map(({id,version,state})=>({id,version,state}));
const ready=(claims:readonly Claim[]=six,over:Partial<ConclusionToWrite>={}):ConclusionToWrite=>({question:topic,withColumns:true,claims:claims.map(claim=>({claim,place:null})),before:null,shown:shownOf(claims),...over});
/** What is held against each piece, by its name. Undefined where whoever checked it said nothing about that one. */
type Against=Record<string,string|null|undefined>;
/** Gives the listed answers one after the other. Whatever is not named in a verdict is fine. */
function concluder(written:ConclusionWritten[],verdicts:Against[]=[],sources:(objectId:string)=>Partial<Source>|null|Error=()=>({})){
  const calls:string[]=[],asked:(ConclusionAsked&{sentBack?:unknown;written?:ConclusionDraft})[]=[],shut=new Set<string>();
  const conclude=createConcluder({mayShare:source=>!shut.has(source.title!),features:{readSource:async(_context,{objectId})=>{const found=sources(objectId);if(found instanceof Error)throw found;return found&&{title:`原件 ${Number(objectId.slice(-3))}`,features:{publisher:'合成周刊'},...found} as Source;}}});
  return {calls,asked,shut,run:(toWrite:ConclusionToWrite)=>conclude({writer,reviewer,toWrite,models:{conclude:async input=>{calls.push('write');asked.push(input);return {value:written.length>1?written.shift()!:written[0]!,misfits:[],model:'large-back'};},checkConclusion:async input=>{calls.push('check');asked.push(input);const no=verdicts.shift()??{};return {value:{parts:piecesOf(input.written,input.claims).flatMap(({called},index)=>called in no&&no[called]===undefined?[]:[{part:index+1,ok:!(called in no),wrong:no[called]??null}])},misfits:[],model:'small-back'};}}})};
}
test('one model writes the sentence, another checks it, and it goes in with who did what',async()=>{
  const place=PlacementSchema.parse({claim:refOf(late),questionId:topic.id,lands:true,where:'临海省',what:'预计晚 3 到 5 个月',cause:'缺焊工',sure:true,by:reviewer,reviewedBy:reviewer,wrong:null,at:'2026-05-21T00:00:00.000Z'}),before={text:'有些晚了。',because:[refOf(cranes)],nearest:[],columns:[{title:'拖晚了',note:null,claims:[{claim:refOf(cranes),short:'晚装'}]}],fell:true,from:[cranes]};
  const {calls,asked,run}=concluder([{...good,answer:` ${good.answer}\n`}]),{row,notes}=await run({...ready(),claims:six.map((claim,index)=>({claim,place:index?null:place})),before});
  assert.deepEqual([calls,notes],[['write','check'],[]]);assert.deepEqual(row,{questionId:topic.id,text:good.answer,because:[late,dropped].map(refOf),nearest:[],columns:[{title:'拖晚了',note:'缺焊工，活干得慢',claims:[{claim:refOf(late),short:'临海省预计晚 3 到 5 个月'},{claim:refOf(cranes),short:'东湾市两座，吊机晚装两个月'}]},
    {title:'照样在建',note:'手上还有不少',claims:[{claim:refOf(built),short:'40 座在建，95% 已租出'},{claim:refOf(onTime),short:'海风公司说都能照期完工'}]}],by:{principalId:'writer',kind:'agent',model:'large-back'},reviewedBy:{...reviewer,model:'small-back'}});ConclusionRowSchema.parse({...row,round:1});
  assert.deepEqual([asked[0]!.question,asked[0]!.withColumns,asked[0]!.sentBack,asked[0]!.before],[{text:topic.text,about:['青石国的新码头'],wondered:false},true,null,{text:'有些晚了。',columns:[{title:'拖晚了',note:null}],fell:true}]);
  assert.deepEqual(asked[0]!.claims.map(({n,claim,place,from})=>[n,claim.id,place?.where??null,from]),six.map((claim,index)=>[index+1,claim.id,index?null:'临海省',['合成周刊']]));assert.deepEqual([asked[1]!.written,'sentBack' in asked[1]!],[good,false],'whoever checks is not told that there was one before it');
});
/** The same with other words in some places: 1.note, or 1.2 for what is said of claim 2 there. */
const reworded=(words:Record<string,string>,of:ConclusionWritten=good):ConclusionWritten=>({...of,answer:words.answer??of.answer,columns:of.columns.map((column,at)=>({title:words[`${at+1}.title`]??column.title,note:words[`${at+1}.note`]??column.note,claims:column.claims.map(({n,short})=>({n,short:words[`${at+1}.${n}`]??short}))}))});
test('whatever a program or the reviewer has against a piece goes back once and together, and nothing else may change',async()=>{
  const bad=reworded({'1.note':'焊工返乡，拖了 9 个月'}),better=reworded({answer:'全都晚了。','1.note':'请不到焊工','1.1':'临海省晚了','2.title':'还在建','2.5':'海风公司说能照期'}),{calls,asked,run}=concluder([bad,better],[{'第 2 栏里 5 号的短说法':'  说重了\n一处','第 1 栏的标题':null}]),{row,notes}=await run(ready());
  assert.deepEqual([calls,notes,row!.text,row!.columns.map(({title,note,claims})=>[title,note,...claims.map(({short})=>short)])],[['write','check','write','check'],[],good.answer,[['拖晚了','请不到焊工','临海省预计晚 3 到 5 个月','东湾市两座，吊机晚装两个月'],['照样在建','手上还有不少','40 座在建，95% 已租出','海风公司说能照期']]],'what was fine is put back as it was');
  assert.deepEqual(asked[2]!.sentBack,{said:bad,faults:[{called:'第 1 栏标题下那句',why:'这几个数，它靠的判断里没有：9 个月'},{called:'第 1 栏的标题',why:'审的人说不行，没说哪里不行'},{called:'第 2 栏里 5 号的短说法',why:'说重了 一处'}]},'whoever checks sees it even where a program has faulted some of it');
  const answer=concluder([good,{...reworded({'1.title':'别的'}),answer:'有些晚了。',because:[1]}],[{头一句:'说重了'}]),mended=(await answer.run(ready())).row!;assert.deepEqual([mended.text,mended.because,mended.columns[0]!.title],['有些晚了。',[refOf(late)],'拖晚了']);assert.equal(answer.calls.length,CALLS_PER_CONCLUSION);
  // Nobody has to say more than once that a piece is wrong, and one without a word about it is not taken for good.
  const silent=concluder([good],[{'第 1 栏标题下那句':undefined},{'第 1 栏标题下那句':undefined}]),left=await silent.run(ready());assert.deepEqual([left.row!.columns[0]!.note,left.notes.map(({text})=>text)],[null,['第 1 栏标题下那句不要了：审的人没说这一样行不行']]);
});
test('the sentence is asked about once more for each claim under it that is only expected, or only one party’s word',async()=>{
  const says=(text:string,kind:'fact'|'view'|'forecast'='fact')=>saysOnly({kind,text}).join('、'),expected='只是预计或可能',one='一家说的';
  for(const text of ['新泊位预计晚 3 个月','新泊位可能停工','预期明年开港','有望明年开港'])assert.equal(says(text),expected,text);
  for(const text of ['海风公司说，码头都能照期完工','海风公司表示没有焊工','海风公司称在建 40 座','海风公司在信里称，码头晚了','海风公司判断，明年开港','海风公司估算，还差 40 座'])assert.equal(says(text),one,text);
  for(const text of ['新泊位晚了 3 个月','青石港名称改了','这一处被称为老港','据说吊机要装两个月','说明书写着，吊机装两个月','停工的可能性写在附表里','青石港尽可能多开泊位','海关判断标准改了','这条线对称铺设'])assert.equal(says(text),'',text);
  assert.deepEqual([says('海风公司说，预计晚 3 个月'),says('码头都能照期完工','view'),says('明年开港','forecast')],[`${expected}、${one}`,one,`${expected}、${one}`]);
  const told=claim(8,'海风公司说，东湾的码头可能停工'),claims=numbered([...six,told]),draft={...good,because:[1,3,7]},pieces=piecesOf(draft,claims);assert.deepEqual([pieces.slice(0,4).map(({called,text,on})=>[called,text,on]),pieces.length-piecesOf(draft).length],[[['头一句',good.answer,[1,3,7]],['头一句（靠的 1 号）',expected,[1]],['头一句（靠的 7 号）',`${expected}、${one}`,[7]],['第 1 栏的标题','拖晚了',[1,2]]],2],'and not for one in a column');
  // It is the sentence that is wrong then, so it goes back, and falls the second time.
  const no={'头一句（靠的 1 号）':'写成了已经晚了'},better={...reworded({'1.title':'别的'}),answer:'有些地方是，预计要晚。'},mended=concluder([good,better],[no]),{row,notes}=await mended.run(ready());
  assert.deepEqual([row!.text,row!.columns[0]!.title,notes,(mended.asked[2]!.sentBack as {faults:unknown}).faults],['有些地方是，预计要晚。','拖晚了',[],[{called:'头一句（靠的 1 号）',why:'写成了已经晚了'}]]);
  for(const [again,why] of [[no,'写成了已经晚了'],[{'头一句（靠的 1 号）':undefined},'审的人没说这一样行不行']] as [Against,string][]){const fell=await concluder([good],[no,again]).run(ready());assert.deepEqual([fell.row,fell.notes.map(({text})=>text)],[null,[`退回改过一次，头一句还是不行，不换：头一句（靠的 1 号）${why}`]]);}
});
test('what is still wrong the second time is left out by itself, and a note says what and why',async()=>{
  const three=[...good.columns,{title:'别的',note:'别的事',claims:[{n:6,short:'白沙市停收申请'}]}],all={...good,columns:three},shape=(row:Concluded['row'])=>row&&row.columns.map(({title,note,claims})=>[title,note,...claims.map(({claim,short})=>`${Number(claim.id.slice(-3))-200} ${short}`)]);
  const [first,second,third]=three.map(({title,note,claims})=>[title,note,...claims.map(({n,short})=>`${n} ${short}`)]);
  for(const [no,columns,texts] of [[{'第 1 栏里 2 号的短说法':'说重了'},[['拖晚了','缺焊工，活干得慢','1 临海省预计晚 3 到 5 个月','2 null'],second,third],['第 1 栏里 2 号的短说法不要了：说重了']],[{'第 2 栏标题下那句':'没说过'},[first,['照样在建',null,...second!.slice(2)],third],['第 2 栏标题下那句不要了：没说过']],
    [{'第 2 栏的标题':'5 号不是'},[first,third],['第 2 栏的标题不要了：5 号不是']],[{'第 1 栏的标题':'甲','第 3 栏的标题':'乙'},[],['第 1 栏的标题不要了：甲','第 3 栏的标题不要了：乙','剩下不到两栏，就不分栏了']]] as [Against,unknown[],string[]][]){
    const {row,notes}=await concluder([all],[no,no]).run(ready());assert.deepEqual([row!.text,shape(row),notes.map(({kind,text})=>[kind,text])],[good.answer,columns,texts.map(text=>['conclusion_cut',text])]);ConclusionRowSchema.parse({...row,round:1});}
  assert.deepEqual((await concluder([all],[{'第 1 栏里 2 号的短说法':'甲'},{'第 1 栏里 2 号的短说法':'甲'}]).run(ready())).notes[0]!.detail,{question:topic.id,said:'东湾市两座，吊机晚装两个月'},'with the words themselves');
  // What a program faults goes by the same rule, before anybody looks again.
  const long=reworded({'1.2':'长'.repeat(17),'2.note':'一共 9 座'},all),cut=concluder([long]),{row,notes}=await cut.run(ready());assert.deepEqual([cut.calls,shape(row)![0]!.at(-1),shape(row)![1]![1],notes.map(({text})=>text)],[['write','check','write','check'],'2 null',null,['第 1 栏里 2 号的短说法不要了：超过 16 个字','第 2 栏标题下那句不要了：这几个数，它靠的判断里没有：9 座']]);
  assert.deepEqual([cut.asked[3]!.written!.columns[0]!.claims[1],piecesOf(cut.asked[3]!.written!).length,piecesOf(all).length],[{n:2,short:null},10,12],'and nobody is asked about what is gone');
  // A claim that has no place in a column goes, also where its words are fine.
  const twice={...good,columns:[good.columns[0]!,{...good.columns[1]!,claims:[...good.columns[1]!.claims,{n:1,short:'临海省晚'},{n:9,short:'别的'}]}]};assert.deepEqual(shape((await concluder([twice]).run(ready())).row),[first,second]);
  // One column says nothing beside itself.
  const alone=await concluder([{...good,columns:good.columns.slice(1)}]).run(ready());assert.deepEqual([alone.row!.columns,alone.notes.map(({text})=>text)],[[],['分栏不要了：要分二到四栏，写了 1 栏']]);
});
test('without its sentence nothing is written, and the one that was there stays',async()=>{
  const bad={...good,answer:'晚 9 个月。'},lost='这几个数，它靠的判断里没有：9 个月',no=(wrong:string|null):Against=>({头一句:wrong});
  for(const [written,verdicts,calls,why] of [[[good],[no('甲'),no(null)],['write','check','write','check'],'审的人说不行，没说哪里不行'],[[bad],[],['write','check','write'],lost],[[good,bad],[no('甲')],['write','check','write'],lost],[[bad,good],[{},no('乙')],['write','check','write','check'],'乙']] as [ConclusionWritten[],Against[],string[],string][]){
    const {calls:made,run}=concluder(written,verdicts),{row,notes}=await run(ready());assert.deepEqual([row,made,notes.map(({kind,text})=>[kind,text])],[null,calls,[['not_concluded',`退回改过一次，头一句还是不行，不换：${why}`]]]);assert.ok(made.length<=CALLS_PER_CONCLUSION);
    const {question,shown,said}=notes[0]!.detail as {question:string;shown:unknown;said:Record<'first'|'second',{faults:unknown[]}>};assert.deepEqual([question,shown,said.first.faults.length,said.second.faults.length],[topic.id,shownOf(six),1,1]);}
});
test('a column is found again by its title or its claims, and which claims stand in it changes only where that was the fault',()=>{
  const draft=(...columns:[string,...number[]][]):ConclusionDraft=>({answer:'甲。',because:[1],nearest:[],columns:columns.map(([title,...claims])=>({title,note:`${title}的`,claims:claims.map(n=>({n,short:`${title}${n}`}))}))}),names=({columns}:ConclusionDraft)=>columns.map(({title,note,claims})=>[title,note,...claims.map(({short})=>short)].join(' '));
  const first=draft(['甲',1,2],['乙',3,4]),fault=(key:string,out?:true)=>({key,called:key,why:'不行',...out&&{out}}),mend=(second:ConclusionDraft,...faults:ReturnType<typeof fault>[])=>names(onlyMended(first,faults,second));
  assert.deepEqual(mend(draft(['丙',3,5],['丁',1]),fault('0.0')),['甲 甲的 丁1 甲2','乙 乙的 乙3 乙4'],'neither a name nor a place moves that nobody faulted');
  assert.deepEqual(mend(draft(['乙',3,4,2],['丙',1]),fault('0.title')),['丙 甲的 甲1','乙 乙的 乙3 乙4'],'a new title, and what does not fit it is gone');
  assert.deepEqual(mend(draft(['丙',1,5],['乙',3]),fault('0.title'),fault('0.0'),fault('0.note')),['丙 丙的 丙1 丙5','乙 乙的 乙3 乙4']);
  assert.deepEqual(mend(draft(['乙',3,4]),fault('0.title')),['乙 乙的 乙3 乙4'],'the writer gave it up');assert.deepEqual(mend(draft(['甲',1],['乙',3,4]),fault('0.1',true)),['甲 甲的 甲1','乙 乙的 乙3 乙4']);
  assert.deepEqual(mend(draft(['甲',1,2],['乙',3],['丙',5]),fault('1.note')),['甲 甲的 甲1 甲2','乙 乙的 乙3 乙4'],'nobody asked for another column');
  const one=draft(['甲',1,2]);assert.deepEqual(names(onlyMended(one,[fault('columns')],draft(['甲',1],['丙',5]))),['甲 甲的 甲1 甲2','丙 丙的 丙5'],'here somebody did');
  // Without a sentence there is one piece only, and whoever then finds one starts anew.
  const none:ConclusionDraft={answer:null,because:[],nearest:[1],columns:[]};assert.deepEqual([onlyMended(none,[fault('answer')],first),onlyMended(first,[fault('answer')],none),onlyMended(first,[fault('0.0')],none).answer],[first,none,'甲。']);assert.deepEqual([withoutFaults(none,[]),withoutFaults(none,[fault('answer')])],[none,null]);
});
test('where nothing carries a sentence the nearest claims are named, and that is checked as well',async()=>{
  const {calls,run}=concluder([{...good,answer:null,nearest:[4,5,1]}]),{row}=await run(ready());assert.deepEqual([calls,row!.text,row!.because,row!.columns,row!.nearest],[['write','check'],null,[],[],[built,onTime,late].map(refOf)]);ConclusionRowSchema.parse({...row,round:1});
});
test('no model hears of a claim whose source it may not see, and one claim alone makes no columns',async()=>{
  const {calls,asked,shut,run}=concluder([{...good,because:[1],answer:'有些晚了。',columns:[]}],[],objectId=>objectId===id(2)?new KnowledgeError('SOURCE_UNREADABLE','synthetic',403):objectId===id(4)?null:{});for(const index of [3,5,6])shut.add(`原件 ${index}`);
  const {row}=await run(ready());assert.deepEqual([asked[0]!.claims.map(({n,claim})=>[n,claim.id]),asked[0]!.withColumns,row!.because],[[[1,late.id]],false,[refOf(late)]]);
  shut.add('原件 1');const none=await run(ready());assert.deepEqual([calls.length,none.row,none.notes.map(({text})=>text),(none.notes[0]!.detail as any).shown.length],[2,null,['没有一句能给模型看'],6]);
  await assert.rejects(concluder([good],[],()=>new KnowledgeError('STORE_DOWN','synthetic',503)).run(ready()),/synthetic/,'a ledger that is down says nothing about the claims');
});

test('what it said before is kept from the models once one of the claims it was written from may not be shown to them',async()=>{
  const before={text:'有些晚了。',because:[refOf(late)],nearest:[],columns:[{title:'拖晚了',note:null,claims:[{claim:refOf(late),short:'晚了'}]}],fell:true,from:[late,old]},toWrite={...ready(six.slice(0,5)),before};let gone:string|null=null;
  const {asked,shut,run}=concluder([good],[],objectId=>objectId===gone?null:{}),told=async()=>{const from=asked.length;assert.equal((await run(toWrite)).row!.text,good.answer);return asked.slice(from).map(({before})=>before);},all={text:'有些晚了。',columns:[{title:'拖晚了',note:null}],fell:true};
  assert.deepEqual(await told(),[all,all]);gone=id(6);assert.deepEqual(await told(),[null,null],'it was taken back');gone=null;assert.deepEqual(await told(),[all,all]);shut.add('原件 6');assert.deepEqual(await told(),[null,null],'fewer may be shown than before');
});

const under=new Set([topic.id,id(2)]),small={...topic,id:id(2),from:'unknown',parent:topic.id} as Question,cameInFor=(claims:readonly Claim[],of:(claim:Claim)=>string|null=()=>topic.id)=>new Map(claims.map(item=>[keyOf(item),of(item)]));
const look=(claims:readonly Claim[],over:Partial<Parameters<typeof conclusionToWrite>[0]>={})=>conclusionToWrite({question:topic,topicId:topic.id,claims,cameInFor:cameInFor(claims),under,placements:[],rows:[],lastShown:null,readersOf:()=>['writer','anna'],tookDown:new Set(),...over});
const texts=(found:ConclusionToWrite|null)=>found&&found.claims.map(({claim})=>claim.text);
const more=(of:Claim,version:number,why:'more_support'|'more_opposition'|'less_support'|'has_changed',over:Partial<Claim>={}):[Claim,Claim]=>{const next=claim(Number(of.id.slice(-3))-200,over.text??of.text,{...of,version:id(version+300),replaces:{claim:refOf(of),why},...over});return [{...of,state:'replaced',replacedBy:refOf(next),replacedWhy:why},next];};
test('a topic is written from what stands or is contested in it, and a small question only from what came in for itself',()=>{
  const gone=claim(7,'撤下的一句',{state:'withdrawn'}),stale=claim(8,'太久没看的一句',{state:'needs_review'}),all=[...six,gone,stale];assert.deepEqual(texts(look(all)),six.map(({text})=>text));
  const from=(item:Claim)=>item===late?id(2):item===cranes?null:item===dropped?id(9):topic.id,came={cameInFor:cameInFor(six,from)};
  assert.deepEqual(texts(look(six,came)),[late,cranes,built,onTime,old].map(({text})=>text),'what came in for another topic stays out');
  const its=look(six,{...came,question:small,under:new Set([small.id])})!;assert.deepEqual([texts(its),its.withColumns,look(six)!.withColumns],[[late.text],false,true]);assert.equal(look(six,{question:small,under:new Set([small.id])}),null);
  const alone=look(six,{...came,question:small,topicId:null,under:new Set([small.id])})!;assert.deepEqual([texts(alone),alone.withColumns],[[late.text],false],'nor has one of the library with nothing above it');
  // A new version belongs where the one with the same words belonged, whatever it was found for.
  const [before,after]=more(late,71,'more_support'),moved=[before,...six.slice(1),after];assert.deepEqual(texts(look(moved,{question:small,under:new Set([small.id]),cameInFor:cameInFor(moved,item=>item===before?small.id:id(9))})),[late.text]);
});
test('nobody is asked again about the same claims, until one of them changes or another comes',()=>{
  const last={lastShown:shownOf(six)};assert.equal(look(six,last),null);assert.equal(look([...six].reverse(),last),null);
  const [before,after]=more(late,71,'more_support');assert.equal(look([before,...six.slice(1),after],last),null,'more support is no news');const [once,then]=more(after,72,'more_support');assert.equal(look([before,...six.slice(1),once,then],last),null,'however often it comes');
  for(const claims of [six.slice(1),[...six,claim(7,'新的一句')],[{...late,state:'contested' as const},...six.slice(1)],[...more(late,71,'more_opposition',{state:'standing'}),...six.slice(1)],[...more(late,71,'has_changed',{text:'临海省的新泊位完工了'}),...six.slice(1)]])assert.ok(look(claims,last));
});
test('all that goes into one sentence is heard by the same people: the largest circle, or the one that hears most',()=>{
  const readers=(lists:Record<number,string[]>)=>({readersOf:({id:of}:ClaimRef)=>lists[Number(of.slice(-3))-200]??['writer','anna','ben']});
  assert.deepEqual(texts(look(six,readers({1:['writer','anna'],2:['writer','anna']}))),[dropped,built,onTime,old].map(({text})=>text),'what only some of them hear of stays out');
  assert.deepEqual(texts(look(six,readers({1:['writer'],2:['ben','anna','writer','carl']}))),[cranes,dropped,built,onTime,old].map(({text})=>text),'who hears more is no hindrance');
  assert.deepEqual(texts(look([late,cranes],readers({1:['writer'],2:['writer','anna']}))),[cranes.text],'of two as large the wider one');
  // The sentence before is only shown where all of them could have read it.
  const row=(over:Partial<ConclusionRow>):ConclusionRow=>ConclusionRowSchema.parse({questionId:topic.id,text:'有些晚了。',because:[refOf(late)],nearest:[],columns:[],round:1,by:reviewer,reviewedBy:reviewer,...over}),rows=[{row:row({text:'早先的一句。'}),shown:shownOf([built])},{row:row({}),shown:shownOf([late,built])}];
  assert.deepEqual(look(six,{rows})!.before!.from.map(refOf),rows.at(-1)!.shown.map(refOf),'with all it was written from, and not only what it leans on');
  assert.deepEqual([look(six,{rows})!.before!.text,look(six,{rows,...readers({1:['writer']})})!.before!.text],['有些晚了。','早先的一句。']);assert.deepEqual([look(six,{rows})!.before!.fell,look([{...late,state:'withdrawn'},...six.slice(1)],{rows})!.before!.fell],[false,true]);
});
test('of very many claims those stay that the last sentence names, then those that came in for this question, then the newest',()=>{
  const many=Array.from({length:CLAIMS_SHOWN+20},(_,index)=>claim(index+1,`第 ${index+1} 句`)),named=many[0]!,came={cameInFor:cameInFor(many,item=>item!==named&&Number(item.id.slice(-3))-200<=30?topic.id:null)};
  const rows=[{row:ConclusionRowSchema.parse({questionId:topic.id,text:null,because:[],nearest:[refOf(named)],columns:[],round:1,by:reviewer,reviewedBy:reviewer}),shown:shownOf([named])}],found=texts(look(many,{...came,rows}))!;
  assert.deepEqual([found.length,found.slice(0,2),found.slice(29),texts(look(many))!.slice(0,1)],[40,['第 1 句','第 2 句'],['第 30 句',...Array.from({length:10},(_,index)=>`第 ${index+51} 句`)],['第 21 句']]);
  // The sentence that came of it names others, so others would stay now. That is no news, or it would be written anew for ever.
  const first=look(many,{...came,rows})!,row=(named:Claim)=>({row:ConclusionRowSchema.parse({questionId:topic.id,text:null,because:[],nearest:[refOf(named)],columns:[],round:2,by:reviewer,reviewedBy:reviewer}),shown:first.shown}),after=[...rows,row(many[59]!)];
  assert.equal(look(many,{...came,rows:after,lastShown:first.shown}),null);assert.deepEqual(texts(look([...many,claim(99,'新的一句')],{...came,cameInFor:cameInFor([...many,claim(99,'新的一句')],()=>null),rows:after,lastShown:first.shown}))!.at(-1),'新的一句');
});
test('an arrow comes with its place in the topic where that holds, also for a small question under it',()=>{
  const place=(over:Partial<Placement>)=>PlacementSchema.parse({claim:refOf(late),questionId:topic.id,lands:true,where:'临海省',what:'晚完工',cause:'缺焊工',sure:true,by:reviewer,reviewedBy:reviewer,wrong:null,at:'2026-05-21T00:00:00.000Z',...over}),where=(placements:Placement[],over={})=>look(six,{placements,...over})!.claims.map(({place})=>place?.where??null);
  assert.deepEqual([where([place({})]),where([place({wrong:'不对'})]),where([place({questionId:id(9)})])],[['临海省',null,null,null,null,null],[null,null,null,null,null,null],[null,null,null,null,null,null]]);
  assert.deepEqual(where([place({})],{question:small,under:new Set([topic.id])})[0],'临海省');
});

const written=(over:Partial<ConclusionRow>={}):ConclusionRow=>ConclusionRowSchema.parse({questionId:topic.id,text:'有些晚了。',because:[refOf(late),refOf(built)],nearest:[],columns:[{title:'拖晚了',note:null,claims:[{claim:refOf(cranes),short:'晚装'}]},{title:'在建',note:null,claims:[{claim:refOf(onTime),short:'能照期'}]}],round:1,by:reviewer,reviewedBy:reviewer,...over});
const stood=(...rows:ConclusionRow[])=>rows.map((value,index)=>({at:`2026-05-2${index+1}T00:00:00.000Z`,value})),read=(rows:ConclusionRow[],claims:readonly Claim[]=six,tookDown:string[]=[])=>{const found=conclusionFrom(stood(...rows),claims,new Set(tookDown));return found&&ConclusionSchema.parse(found);};
test('whoever reads it learns how sure it is, what is contested in it, and whether it still holds',()=>{
  assert.equal(read([]),null);const now=read([written()])!;assert.deepEqual([now.confidence,now.needsReview,now.previous,now.newBecause,now.at,now.columns.map(({claims})=>claims.map(({contested})=>contested))],['low',false,null,[],'2026-05-21T00:00:00.000Z',[[false],[true]]]);
  assert.deepEqual([read([written({because:[refOf(built)]})])!.confidence,read([written({because:[refOf(built),refOf(onTime)]})])!.confidence,read([written({text:null,because:[],columns:[],nearest:[refOf(built)]})])!.confidence],['medium','low',null],'a view carries none, and that is little');
  // By its latest version with the same words and more behind it.
  const surer=more(late,71,'more_support',{confidence:'high'}),swap=(from:Claim,to:Claim[])=>[...six.filter(item=>item!==from),...to];assert.deepEqual([read([written()],swap(late,surer))!.confidence,read([written()],swap(late,surer))!.needsReview],['medium',false]);
  const fell=(from:Claim,to:Claim[],tookDown:string[]=[],row=written())=>read([row],swap(from,to),tookDown)!.needsReview,doubt={...late,state:'needs_review' as const};
  for(const claims of [more(late,71,'more_opposition'),more(late,71,'has_changed',{text:'完工了'}),[{...late,state:'withdrawn' as const}],[]])assert.equal(fell(late,claims),true);
  assert.deepEqual([fell(late,[doubt]),fell(late,[doubt],[keyOf(late)])],[false,true],'what nobody has looked at for long takes nothing down');
  assert.deepEqual([fell(cranes,[{...cranes,state:'withdrawn'}]),fell(built,[{...built,state:'withdrawn'}],[],written({text:null,because:[],columns:[],nearest:[refOf(built)]})),fell(old,[{...old,state:'withdrawn'}])],[true,true,false],'in a column or nearest is named as well');
});
test('how sure it is and what is contested go by the last version, whatever came in for or against it since',()=>{
  const swap=(from:Claim,...to:Claim[])=>[...six.filter(item=>item!==from),...to],marks=(claims:readonly Claim[])=>{const {confidence,needsReview,columns}=read([written({because:[refOf(built)]})],claims)!;return [confidence,needsReview,...columns.map(({claims})=>claims[0]!.contested)];};
  assert.deepEqual(marks(six),['medium',false,false,true]);
  for(const [why,review] of [['more_support',false],['more_opposition',true],['less_support',true]] as const){assert.deepEqual(marks(swap(built,...more(built,71,why,{confidence:'low'}))),['low',review,false,true],why);
    assert.deepEqual([marks(swap(cranes,...more(cranes,71,why,{state:'contested'}))),marks(swap(onTime,...more(onTime,71,why,{state:'standing'})))],[['medium',review,true,true],['medium',review,false,false]],why);}
  const [first,then]=more(cranes,71,'more_opposition',{state:'contested'}),[second,last]=more(then,72,'more_support',{state:'contested'});assert.deepEqual(marks(swap(cranes,first,second,last)),['medium',true,true,true],'one after the other');
  assert.deepEqual(marks(swap(built,...more(built,71,'has_changed',{text:'青石国有 30 座码头在建',confidence:'low'}))),['medium',true,false,true],'other words are another claim');
});
test('a version that is kept from a reader tells them nothing, and is not taken for a claim that fell',()=>{
  const against=[{sourceRef:ref(9),passage:'p1'}],row=written({because:[refOf(built)]}),marks=([was,next]:[Claim,Claim],from:Claim,kept=[next])=>{const {confidence,needsReview,columns}=conclusionFrom(stood(row),[...six.filter(item=>item!==from),was,next],new Set(),new Set(kept.map(keyOf)))!;return [confidence,needsReview,columns[0]!.claims[0]!.contested];};
  assert.deepEqual([marks(more(built,71,'more_support',{confidence:'high'}),built),marks(more(built,71,'more_support',{confidence:'high'}),built,[])],[['medium',false,false],['high',false,false]]);
  assert.deepEqual([marks(more(cranes,71,'more_opposition',{state:'contested',opposes:against}),cranes),marks(more({...cranes,opposes:against,state:'contested'},71,'more_support',{state:'contested'}),cranes)],[['medium',true,false],['medium',false,true]],'what they can read was contested already');
  const [was,then]=more(built,71,'more_support',{confidence:'low'}),[mid,last]=more(then,72,'more_support',{confidence:'high'});assert.equal(conclusionFrom(stood(row),[...six.filter(item=>item!==built),was,mid,last],new Set(),new Set([keyOf(last)]))!.confidence,'low','the last that they can read');
});
test('it comes with what it said before, and with the claims that are new under it',()=>{
  const first=written({text:'有些晚了。',because:[refOf(late)]}),again=written({because:[refOf(late),refOf(cranes)],round:2}),second=written({text:'多数没晚。',because:[refOf(late),refOf(built)],round:3});
  assert.deepEqual([read([first,again])!.previous,read([first,again])!.newBecause],[null,[]],'with the same words there is nothing before it');
  const now=read([first,again,second])!;assert.deepEqual([now.previous,now.newBecause],[{text:'有些晚了。',because:[refOf(late),refOf(cranes)],round:2,at:'2026-05-22T00:00:00.000Z'},[refOf(built)]]);
  for(const [why,over,fresh] of [['more_support',{},0],['more_opposition',{state:'contested'},0],['less_support',{},0],['has_changed',{text:'临海省的新泊位完工了'},1]] as const){const [before,after]=more(late,71,why,over);assert.equal(read([first,written({text:'多数没晚。',because:[refOf(after)]})],[before,after,...six.slice(1)])!.newBecause.length,fresh,why);}
});
test('only who may read both lists gets it, in the order asked for, and nobody is told what is missing',async()=>{
  const reader=createConclusionReader({port:{history:async(_context,{questionIds})=>({rows:new Map(questionIds.filter(of=>of!==id(4)).map(of=>[of,of===id(3)?[]:stood(written({questionId:of}))])),claims:six,hidden:new Set(),tookDown:new Set()})}});
  const as=(...actions:string[])=>({...writer,principal:{id:'writer',clientInstallationId:'writer',projectId:'synthetic',spaceIds:['synthetic'],purposes:[writer.purpose],actor:{kind:'agent',model:'small'}},authorization:{actions,adapterIds:[],rightsPolicyIds:[]}}) as unknown as CapabilityContext;
  assert.deepEqual((await reader(as('claims:read','questions:read'),{questionIds:[id(2),id(3),topic.id,id(2),id(4)]})).conclusions.map(({questionId})=>questionId),[id(2),topic.id]);
  for(const actions of [['claims:read'],['questions:read'],[]])await assert.rejects(reader(as(...actions),{questionIds:[topic.id]}),(error:unknown)=>error instanceof KnowledgeError&&error.status===403);
});
