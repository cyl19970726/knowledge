import test from 'node:test';
import assert from 'node:assert/strict';
import {ChainRowSchema,ChainSchema,ClaimDraftSchema,ClaimSchema,type ChainRow,type Claim,type ClaimRef,type Question,type Source} from '@commerce/knowledge-contracts/v2';
import {CALLS_PER_JOIN,CHAIN_CHARS,CLAIMS_JOINED,chainFrom,createChainReader,createJoiner,fitJoin,joinMended,joinPieces,joinToDo,joinWithout,siftJoin,type JoinSentBack,type JoinAsked,type JoinPiece,type JoinToDo,type JoinTry,type JoinWritten} from '../src/joining.ts';
import type {CapabilityContext} from '../src/sources.ts';
import {KnowledgeError} from '@commerce/knowledge-core/types';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,scope={projectId:'synthetic',spaceId:'synthetic'},writer={principal:{id:'writer'},scope,purpose:'exploration_reading'} as unknown as CapabilityContext;
const reviewer={principalId:'reviewer',kind:'agent' as const,model:'declared'},ref=(index:number)=>({...scope,domain:'source' as const,objectId:id(index),versionId:id(index+100),contentDigest:null});
const refOf=({id,version}:ClaimRef):ClaimRef=>({id,version}),keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
/** The claim `index` out of the source `from`. */
const claim=(index:number,text:string,from:number,over:Partial<Claim>={},version=index):Claim=>ClaimSchema.parse({id:id(index+200),version:id(version+300),text,kind:'fact',times:{happened:null,published:'2026-05-02',due:null,learned:'2026-05-20T08:00:00.000Z'},supports:[{sourceRef:ref(from),passage:`p${index}`}],
  opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:{principalId:'writer',kind:'agent',model:'small'},independent:1,searchedAgainst:null,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over});
const stopped=claim(1,'青石港的渡轮 2025 年停航 31 天',1),berth=claim(2,'南岸码头只开一个泊位，船要排队，每班平均晚 40 分钟',2,{scope:'南岸'}),more=claim(3,'渡轮公司 2025 年把班次加了三成',1),dock=claim(4,'青石港的船坞 2025 年一直排着货船',3),
  waits=claim(5,'新船要等船坞空出来才能修',4,{state:'contested'}),wind=claim(6,'2025 年停航的日子里有 20 天是因为大风',1);
const six=[stopped,berth,more,dock,waits,wind],numbered=(claims:readonly Claim[]):JoinAsked['claims']=>claims.map((claim,index)=>({n:index+1,claim,place:null,from:['合成周刊']}));
const sentence=(place:number,text:string,because:number[],over:Partial<JoinWritten['sentences'][number]>={}):JoinWritten['sentences'][number]=>({place,text,because,inferred:'没有哪份说这一环',careful:null,fallsIf:'查到加班次以前也一样晚',old:null,...over});
const line=(from:string,to:string,because:number[],said=true,direction:'pushes'|'holds_back'='pushes')=>({from,to,direction,because,said});
const good:JoinWritten={things:[{name:'泊位不够',note:'南岸码头只开一个',from:[2]},{name:'班次多了',note:'2025 年加了三成',from:[3]},{name:'开船晚了',note:'南岸每班晚 40 分钟',from:[2]},{name:'船坞排满',note:null,from:[]}],
  lines:[line('泊位不够','开船晚了',[2]),line('班次多了','开船晚了',[2,3],false),line('船坞排满','开船晚了',[4,5],false)],sentences:[sentence(1,'加了班次，泊位没加，船就排起了队',[2,3]),sentence(2,'添新船这条路，眼下被货船堵着',[4,5],{inferred:null,careful:'等船坞是一家说的'})]};
const earlier=[{label:'甲',claim:claim(30,'船多了，码头没多',1,{kind:'explanation',supports:[],because:[refOf(berth)],independent:2}),fell:false}];
const whyNot=(over:Partial<JoinWritten>,known:JoinAsked['earlier']=[])=>fitJoin({...good,...over},{claims:numbered(six),earlier:known}).faults.map(({called,why})=>`${called}：${why}`).join('；')||null;
const sentences=(over:Partial<JoinWritten['sentences'][number]>):Partial<JoinWritten>=>({sentences:[{...good.sentences[0]!,...over}]}),thing=(over:Partial<JoinWritten['things'][number]>):Partial<JoinWritten>=>({things:[{...good.things[0]!,...over},...good.things.slice(1)]}),lines=(...added:JoinWritten['lines']):Partial<JoinWritten>=>({lines:[...good.lines,...added]});

test('a program says what is wrong with each piece, by its name, before anybody looks at it',()=>{
  assert.equal(whyNot({}),null);assert.deepEqual(fitJoin({...good,things:[...good.things,{...good.things[0]!,note:'又一回'}],lines:[...good.lines,good.lines[0]!],sentences:[good.sentences[1]!,good.sentences[0]!,sentence(1,'又一个第 1 句',[2,3])]},{claims:numbered(six),earlier:[]}),{written:good,faults:[]},'the first of each name, and the sentences by their place');
  const long=(most:number)=>'长'.repeat(most+1);
  for(const [over,says] of [
    [thing({note:long(CHAIN_CHARS.note)}),/^“泊位不够”下面那句：超过 16 个字$/],[thing({note:'只开 3 个'}),/^“泊位不够”下面那句：这几个数，它靠的判断里没有：3 个$/],[thing({from:[]}),/^“泊位不够”下面那句：没写出自哪几句$/],[thing({from:[2,9]}),/^“泊位不够”下面那句：给你的判断里没有这几号：9$/],
    [lines(line('泊位不够','船坞排满',[])),/^“泊位不够”到“船坞排满”这条线：没写靠哪几句$/],[lines(line('泊位不够','整天停航',[1])),/^“泊位不够”到“整天停航”这条线：things 里没有“整天停航”$/],[lines(line('泊位不够','泊位不够',[1])),/^“泊位不够”到“泊位不够”这条线：两头是同一样东西$/],
    [lines(line('开船晚了','班次多了',[2])),/^“开船晚了”到“班次多了”这条线：从这儿又绕回去了，链只往一头走$/],[{things:[...good.things,{name:long(CHAIN_CHARS.name),note:null,from:[]}],...lines(line('泊位不够',long(CHAIN_CHARS.name),[2]))},/这条线：“长+”超过 8 个字$/],
    [sentences({because:[1,3,6]}),/^第 1 句：靠的是同一份原件，单看它就看得出来，不算串起来$/],[sentences({text:long(CHAIN_CHARS.sentence)}),/^第 1 句：超过 30 个字$/],[sentences({text:' '}),/^第 1 句：没写$/],[sentences({text:'每班晚 50 分钟'}),/^第 1 句：这几个数，它靠的判断里没有：50$/],[sentences({because:[2,3,8]}),/^第 1 句：给你的判断里没有这几号：8$/],
    [sentences({fallsIf:' '}),/^第 1 句：没写再找到什么它就倒$/],[sentences({careful:long(CHAIN_CHARS.reasoning)}),/^第 1 句：“推的”“当心”“怎么算倒”每样最多 80 个字$/],[sentences({text:'见 www.example.invalid'}),/^第 1 句：里头有网址$/],[sentences({fallsIf:'去看 www.example.invalid'}),/^第 1 句：里头有网址$/],[sentences({old:'乙'}),/^第 1 句：以前的句子里没有乙$/],
    [lines(line('船坞排满','泊位不够',[5])),/^“船坞排满”到“泊位不够”这条线：靠的全是有争的，有争的不能单独撑$/],[sentences({careful:'一家说晚 50 分钟'}),/^第 1 句：“推的”“当心”里这几个数，它靠的判断里没有：50$/],
    [{sentences:Array.from({length:7},(_,index)=>sentence(index+1,'加了班次，泊位没加',[2,3]))},/^第 7 句：最多 6 句，多了$/],
  ] as [Partial<JoinWritten>,RegExp][])assert.match(whyNot(over,earlier)??'',says,JSON.stringify(over));
  assert.equal(whyNot(sentences({fallsIf:'查到每班晚 50 分钟以上'}),earlier),null,'what would make it fall need not have been said by anybody');assert.equal(whyNot(sentences({inferred:'两个数不是一回事，三处各说各的'}),earlier),null,'nor how many claims it speaks of');assert.equal(whyNot(sentences({careful:'两座码头，数法不同'}),earlier),null);
  for(const [words,lost] of [['班次加了五成','五成'],['隔了两年才数','两年'],['一年只数三次','三次'],['晚了三倍','三倍']] as const)assert.match(whyNot(sentences({careful:words}),earlier)??'',new RegExp(`没有：${lost}$`));
  // More things than a chain holds: the line that brings the first one too many goes, and not the whole of it.
  const names=Array.from({length:15},(_,index)=>`东西${'一二三四五六七八九十'[index%10]}${index<10?'前':'后'}`),row=(count:number):Partial<JoinWritten>=>({things:names.slice(0,count).map(name=>({name,note:null,from:[]})),lines:names.slice(1,count).map((name,index)=>line(names[index]!,name,[2]))});
  assert.deepEqual([whyNot(row(14)),whyNot(row(15))],[null,`“${names[13]}”到“${names[14]}”这条线：链上最多 14 样东西，加上这条就多了`]);
  // The gate takes no sentence on a number that nobody knows how it was counted, nor on contested claims alone.
  const bare=[...six.slice(0,4),claim(10,'等船坞的新船有 12 条',4,{kind:'number',number:{value:12,unit:'条',of:'等船坞的新船',period:null,howCounted:null} as never}),claim(11,'船坞有争的说法',2,{state:'contested'}),waits],on=(because:number[])=>fitJoin({...good,things:[],lines:[],sentences:[sentence(1,'新船也卡在船坞',because)]},{claims:numbered(bare),earlier:[]}).faults.map(({why})=>why);
  assert.deepEqual([on([4,5]),on([6,7]),on([4,6])],[['5 号没说是怎么数的，不能拿来撑一句'],['靠的全是有争的，有争的不能单独撑'],[]]);
  assert.deepEqual(fitJoin(good,{claims:numbered(six),earlier:[]},because=>because.includes(4)).faults.map(({called,why})=>`${called}：${why}`),['第 2 句：有人读得到它靠的这几号，却读不到给你看的别的判断，会漏出去。换几号靠，不然就不交']);
  assert.equal(whyNot(sentences({old:'甲'}),earlier),null);const olds=(...given:[string,string|null][])=>fitJoin({...good,sentences:given.map(([text,old],index)=>sentence(index+1,text,[2,3],{old}))},{claims:numbered(six),earlier}).written.sentences.map(({old})=>old);
  assert.deepEqual([olds(['船多了，码头没多',null]),olds(['甲的新说法','甲'],['甲的又一个说法','甲']),olds(['新的一句','乙']),olds(['船多了，码头没多',null],['甲的新说法','甲'])],[['甲'],['甲',null],[null],[null,'甲']],'the very same words are the same sentence, and nothing else is held to be one that is not there');assert.match(whyNot({sentences:[sentence(1,'甲的新说法',[2,3],{old:'甲'}),sentence(2,'甲的又一个说法',[2,3],{old:'甲'})]},earlier)??'',/^第 2 句：甲前头已经有一句顶了$/);
  // What an earlier one stood on fell. The ledger does not take the same words again for another reason, so something about them has to be said anew.
  const why={inferred:'没有哪份说这一环',careful:null,fallsIf:'查到加班次以前也一样晚'},fell=[{...earlier[0]!,claim:{...earlier[0]!.claim,state:'needs_review' as const,reasoning:why},fell:true}],again=(over:Partial<JoinWritten['sentences'][number]>,known:JoinAsked['earlier']=fell)=>whyNot(sentences({text:'船多了，码头没多',...why,...over}),known);
  assert.match(again({})??'',/^第 1 句：它原来靠的倒了，话却一个字没变/);assert.match(again({old:'甲'})??'',/话却一个字没变/);assert.equal(again({fallsIf:'查到南岸一直这么晚'}),null);assert.equal(again({},[{...fell[0]!,fell:false}]),null,'one that stands is simply said again');
  const parts=[{part:1,ok:false,wrong:'说重了'}];assert.deepEqual([siftJoin.join(good),siftJoin.checkJoin({parts})],[{value:good,misfits:[]},{value:{parts},misfits:[]}]);assert.ok(!siftJoin.join({...good,lines:[{from:'甲'}]}));
});
test('a piece that goes takes with it only what stood on it alone, and what comes back replaces nothing else',()=>{
  const pieces=joinPieces(good);assert.deepEqual(pieces.map(({called})=>called),['“泊位不够”下面那句','“班次多了”下面那句','“开船晚了”下面那句','“泊位不够”到“开船晚了”这条线','“班次多了”到“开船晚了”这条线','“船坞排满”到“开船晚了”这条线','第 1 句','第 2 句'],'a thing without a note is no piece');
  const at=(called:string)=>pieces.find(piece=>piece.called===called)!,fault=(called:string)=>({key:at(called).key,called,why:'合成的不行'});
  assert.deepEqual(joinWithout(good,[fault('“班次多了”到“开船晚了”这条线'),fault('“开船晚了”下面那句'),fault('第 1 句')]),{things:[good.things[0],{name:'开船晚了',note:null,from:[]},good.things[3]],lines:[good.lines[0],good.lines[2]],sentences:[good.sentences[1]]});
  // The second answer brings two steps where there was one line, and other words for a sentence that was fine.
  const second:JoinWritten={things:[{name:'班次多了',note:'换了说法',from:[3]},{name:'排队',note:null,from:[]}],lines:[line('班次多了','排队',[2,3],false),line('排队','开船晚了',[2])],sentences:[sentence(1,'改好的一句',[2,3]),sentence(2,'没人让它改',[4,5])]};
  assert.deepEqual(joinMended(good,[fault('“班次多了”到“开船晚了”这条线'),fault('第 1 句')],second),{things:[good.things[0],good.things[2],good.things[3],good.things[1],second.things[1]],lines:[good.lines[0],good.lines[2],...second.lines],sentences:[second.sentences[0],good.sentences[1]]});
  // A note that nobody put right goes by itself: the thing stays, and so do the lines at it. One that was put right is taken, and a sentence that does not say whose place it takes takes the same one as before.
  const none:JoinWritten={things:[],lines:[],sentences:[]},noted=fault('“开船晚了”下面那句');assert.deepEqual([joinMended(good,[noted],none),joinMended(good,[noted],{...none,things:[{...good.things[2]!,note:'南岸晚 40 分钟'},{...good.things[0]!,note:'没人让它改'}]}).things.map(({note})=>note)],
    [{...good,things:[good.things[0],{name:'开船晚了',note:null,from:[]},good.things[1],good.things[3]]},['南岸码头只开一个','南岸晚 40 分钟','2025 年加了三成',null]]);
  assert.equal(joinMended({...good,sentences:[{...good.sentences[0]!,old:'甲'}]},[fault('第 1 句')],{...none,sentences:[sentence(1,'改好的一句',[2,3])]}).sentences[0]!.old,'甲');
  // A good one keeps the place it has: the one put right, though it comes first, is a sentence of its own.
  assert.deepEqual(joinMended({...good,sentences:[good.sentences[0]!,{...good.sentences[1]!,old:'甲'}]},[fault('第 1 句')],{...none,sentences:[sentence(1,'改好的一句',[2,3],{old:'甲'})]}).sentences.map(({old})=>old),[null,'甲']);
});

const topic={id:id(1),text:'青石港的渡轮是不是越来越不准点？',about:[{name:'青石港的渡轮',pageRef:null}],from:'person'} as unknown as Question;
const ready=(claims:readonly Claim[]=six,over:Partial<JoinToDo>={}):JoinToDo=>({question:topic,claims:claims.map(claim=>({claim,place:null})),shown:claims.map(({id,version,state})=>({id,version,state})),earlier:[],before:null,beyond:new Map(),...over});
/** What is held against a piece, by its name, each time somebody checks; undefined where they say nothing of it. */
type Against=Record<string,string|undefined>;
function joiner(written:JoinWritten[],verdicts:Against[]=[],source:(objectId:string)=>object|null=()=>({})){
  const asked:{step:'join'|'check';sentBack?:JoinSentBack|null;pieces?:string[];claims:number;earlier:string[];before:unknown}[]=[],shut=new Set<string>();
  const note=({claims,earlier,before}:JoinAsked)=>({claims:claims.length,earlier:earlier.map(({label})=>label),before});
  const join=createJoiner({mayShare:item=>!shut.has(item.title!),features:{readSource:async(_context,{objectId})=>{const found=source(objectId);return found&&{title:`原件 ${Number(objectId.slice(-3))}`,features:{publisher:'合成周刊'},...found} as Source;}}});
  return {asked,shut,run:(toDo:JoinToDo)=>join({writer,reviewer,toDo,models:{join:async({sentBack,...input})=>{asked.push({step:'join',sentBack,...note(input)});return {value:written.shift()!,misfits:[],model:'large-back'};},
    checkJoin:async({pieces,...input}:JoinAsked&{pieces:readonly JoinPiece[]})=>{asked.push({step:'check',pieces:pieces.map(({called})=>called),...note(input)});const no=verdicts.shift()??{};return {value:{parts:pieces.flatMap(({called},index)=>called in no&&no[called]===undefined?[]:[{part:index+1,ok:!(called in no),wrong:no[called]??null}])},misfits:[],model:'small-back'};}}})};
}
test('one model puts it together, another checks it, and each sentence becomes a claim that leans on others',async()=>{
  const {asked,run}=joiner([good]),{row,submissions,notes}=await run(ready());
  assert.deepEqual([asked.map(({step})=>step),notes,asked[0]!.sentBack,asked[1]!.pieces!.length],[['join','check'],[],null,8]);
  ChainRowSchema.parse({...row,round:1});assert.deepEqual([row!.things.map(({id,name,from})=>[id,name,from.length]),row!.lines.map(({from,to,said,because})=>[from,to,said,because]),row!.by.model,row!.reviewedBy],
    [[['t1','泊位不够',1],['t2','班次多了',1],['t3','开船晚了',1],['t4','船坞排满',0]],[['t1','t3',true,[refOf(berth)]],['t2','t3',false,[refOf(berth),refOf(more)]],['t4','t3',false,[refOf(dock),refOf(waits)]]],'large-back',{...reviewer,model:'small-back'}]);
  assert.deepEqual(row!.sentences,submissions.map(({made})=>made));
  assert.deepEqual(submissions.map(({id,draft})=>[id,ClaimDraftSchema.parse({...draft,times:{...draft.times,learned:'2026-05-21T00:00:00.000Z'}}).kind,draft.text,draft.reasoning,draft.because,draft.supports,draft.times.published,draft.replaces]),[
    ['第 1 句','explanation','加了班次，泊位没加，船就排起了队',{inferred:'没有哪份说这一环',careful:null,fallsIf:'查到加班次以前也一样晚'},[refOf(berth),refOf(more)],[],'2026-05-02',null],
    ['第 2 句','explanation','添新船这条路，眼下被货船堵着',{inferred:null,careful:'等船坞是一家说的',fallsIf:'查到加班次以前也一样晚'},[refOf(dock),refOf(waits)],[],'2026-05-02',null]]);
});
test('what the ledger would not take is left out before it comes to that',async()=>{
  // Nobody had anything against it, and still a thing stands there that no line touches.
  const {asked,run}=joiner([{...good,things:[...good.things,{name:'风大',note:'停航有 20 天是因为它',from:[6]}]}]),{row,submissions,notes}=await run(ready());assert.deepEqual([asked.length,row!.things.map(({name})=>name),submissions.length,notes],[2,['泊位不够','班次多了','开船晚了','船坞排满'],2,[]]);ChainRowSchema.parse({...row,round:1});
  const odd='…'.repeat(41),broken=await joiner([{...good,things:[...good.things,{name:odd,note:null,from:[]}],lines:[...good.lines,line(odd,'开船晚了',[2])]}]).run(ready());assert.deepEqual([broken.row,broken.submissions,broken.notes.length],[null,[],1]);assert.match(broken.notes[0]!.text,/^写成的不合账上的格式：/);
  // Some hear of the claims under the second sentence who do not hear of the others: it goes back, and is left out when it comes again.
  const beyond=new Map([[keyOf(dock),['guest','other']],[keyOf(waits),['guest']],[keyOf(berth),['other']]]),wide=joiner([good,{things:[],lines:[],sentences:[good.sentences[1]!]}]),said=await wide.run(ready(six,{beyond}));
  assert.deepEqual([wide.asked[2]!.sentBack!.faults.map(({called})=>called),said.submissions.map(({id})=>id),said.notes.map(({kind})=>kind)],[['第 2 句'],['第 1 句'],['join_cut']]);
});
test('what either of them turns down goes back once, only what is new is looked at again, and what still does not hold is left out',async()=>{
  const first:JoinWritten={...good,sentences:[good.sentences[0]!,{...good.sentences[1]!,because:[1,3]}]},back:JoinWritten={things:[],lines:[line('船坞排满','泊位不够',[4,5],false)],sentences:[good.sentences[1]!]};
  const {asked,run}=joiner([first,back],[{'“船坞排满”到“开船晚了”这条线':'两件事没接上'},{'第 2 句':'还是说重了'}]),{row,submissions,notes}=await run(ready());
  assert.equal(asked.length,CALLS_PER_JOIN);assert.deepEqual(asked[2]!.sentBack!.faults.map(({called,why})=>`${called}：${why}`),['第 2 句：靠的是同一份原件，单看它就看得出来，不算串起来','“船坞排满”到“开船晚了”这条线：两件事没接上']);
  assert.deepEqual(asked[3]!.pieces,['“船坞排满”到“泊位不够”这条线','第 2 句']);assert.deepEqual([row!.lines.length,submissions.map(({id})=>id),notes.map(({kind,text})=>`${kind} ${text}`)],[3,['第 1 句'],['join_cut 第 2 句不要了：还是说重了']]);
  // One that nobody said a word about is not taken for a good one; and where nothing is left there is no chain.
  const silent=joiner([good,{things:[],lines:[],sentences:[]}],[Object.fromEntries(joinPieces(good).map(({called})=>[called,undefined]))]),none=await silent.run(ready());
  assert.deepEqual([silent.asked.map(({step})=>step),silent.asked[2]!.sentBack!.faults[0]!.why,none.row,none.notes.map(({kind,text})=>`${kind} ${text}`)],[['join','check','join'],'审的人没说这一样行不行',null,['not_joined 退回改过一次，还是一样都没留下']]);
  const empty=joiner([{things:[{name:'泊位不够',note:null,from:[]}],lines:[],sentences:[]}]),nothing=await empty.run(ready());assert.deepEqual([empty.asked.length,nothing.row,nothing.notes[0]!.text],[1,null,'写的人说串不起来']);
});
test('a sentence that still says the same stays the claim it is, one that says something else takes its place, and one that fell is written anew',async()=>{
  const old=(label:string,index:number,text:string,fell=false)=>({label,fell,from:six,claim:claim(index,text,1,{kind:'explanation',supports:[],because:[refOf(berth)],state:fell?'needs_review':'standing'})});
  const known=[old('甲',30,good.sentences[0]!.text),old('乙',31,'新船来不了'),old('丙',32,'风大才停航',true)],chain:JoinToDo['before']={from:six,things:[{id:'t1',name:'船多',note:null,from:[]},{id:'t2',name:'晚了',note:null,from:[]}],lines:[{from:'t1',to:'t2',direction:'pushes',because:[refOf(berth)],said:true}]};
  const said={...good,sentences:[{...good.sentences[0]!,old:'甲'},{...good.sentences[1]!,old:'乙'},sentence(3,'风大才停航',[2,6],{old:'丙'})]},{asked,run}=joiner([said]),{row,submissions}=await run(ready(six,{earlier:known,before:chain}));
  assert.deepEqual([asked[0]!.earlier,asked[0]!.before],[['甲','乙','丙'],{things:[{name:'船多',note:null},{name:'晚了',note:null}],lines:[{from:'船多',to:'晚了',direction:'pushes'}]}]);
  assert.deepEqual(submissions.map(({made,draft})=>[made.id,draft.replaces]),[known[1]!,known[2]!].map(({claim:was})=>[was.id,{claim:refOf(was),why:'has_changed'}]));assert.deepEqual(row!.sentences,[refOf(known[0]!.claim),...submissions.map(({made})=>made)]);
  // A source that no model may see takes its claims out, and with them whatever was written before from all of them, also once these claims are no longer there. What was written from others is shown.
  const partly=joiner([{...good,lines:good.lines.slice(0,2),things:good.things.slice(0,3),sentences:[]}],[],objectId=>objectId===id(4)?null:{}),seven=[...six,claim(7,'南岸要再修一个泊位',2)];await partly.run(ready(seven,{earlier:[{...known[0]!,from:[berth,more]},...known.slice(1)],before:chain}));
  assert.deepEqual([partly.asked[0]!.claims,partly.asked[0]!.earlier,partly.asked[0]!.before],[6,['甲'],null]);const gone=joiner([good]);gone.shut.add('原件 9');await gone.run(ready(six,{earlier:known,before:{...chain,from:[...six,claim(9,'后来撤回的事',9)]}}));assert.deepEqual([gone.asked[0]!.claims,gone.asked[0]!.earlier,gone.asked[0]!.before],[6,['甲','乙','丙'],null]);
  const shut=joiner([good]);shut.shut.add('原件 1');assert.deepEqual([(await shut.run(ready())).notes[0]!.text,shut.asked],['能给模型看的判断太少，串不起来',[]]);
});

const look=(claims:readonly Claim[],over:Partial<Parameters<typeof joinToDo>[0]>={})=>joinToDo({question:topic,claims,cameInFor:new Map(claims.map(item=>[keyOf(item),topic.id])),under:new Set([topic.id]),placements:[],tries:[],readersOf:()=>['writer','anna'],tookDown:new Set(),...over});
const chainRow=(over:Partial<ChainRow>={}):ChainRow=>ChainRowSchema.parse({questionId:topic.id,things:[{id:'t1',name:'泊位不够',note:'只开一个',from:[refOf(berth)]},{id:'t2',name:'开船晚了',note:null,from:[]},{id:'t3',name:'船坞排满',note:null,from:[]}],
  lines:[{from:'t1',to:'t2',direction:'pushes',because:[refOf(berth),refOf(more)],said:true},{from:'t3',to:'t2',direction:'pushes',because:[refOf(dock)],said:false}],sentences:[],round:1,by:reviewer,reviewedBy:reviewer,...over});
test('it is due when there are enough claims out of two sources, and again only when they changed',()=>{
  assert.deepEqual([look(six)!.claims.length,look(six.slice(1)),look(six.map((_,index)=>claim(index+1,`第 ${index} 件事`,1)))],[6,null,null]);
  const said=claim(40,'加了班次，泊位没加，船就排起了队',1,{kind:'explanation',supports:[],because:[refOf(berth)],independent:2}),tried=(over:Partial<JoinTry>={},claims:readonly Claim[]=six):JoinTry=>({shown:ready(claims).shown,row:chainRow({sentences:[refOf(said)]}),failed:false,...over});
  assert.equal(look([...six,said],{tries:[tried()]}),null,'what came out of it before is no news');assert.equal(look(six.slice(0,5).concat(said)),null,'and is not counted');
  const more7=claim(7,'南岸要再修一个泊位',2),again=look([...six,said,more7],{tries:[tried()]})!;assert.deepEqual([again.claims.length,again.earlier.map(({label,claim,fell})=>[label,claim.id,fell]),again.before?.lines.length],[7,[['甲',said.id,false]],2]);
  // One that fell is shown as such, one that is gone is not shown.
  assert.deepEqual([look([...six,{...said,state:'needs_review'},more7],{tries:[tried()]})!.earlier[0]!.fell,look([...six,{...said,state:'withdrawn'},more7],{tries:[tried()]})!.earlier],[true,[]]);
  // Those that a later chain does not name stand all the same, so they are shown as well: the newest ten, each with what it was written from.
  const other=claim(41,'添新船这条路眼下被堵着',3,{kind:'explanation',supports:[],because:[refOf(dock)],independent:2}),two=look([...six,said,other,more7],{tries:[tried(),tried({row:chainRow({sentences:[refOf(other)]})},six.slice(0,5))]})!;
  assert.deepEqual([two.earlier.map(({label,claim,from})=>[label,claim.id,from.length]),two.before!.from.length,[...two.beyond.values()].flat()],[[['甲',said.id,6],['乙',other.id,5]],5,[]]);
  const eleven=Array.from({length:11},(_,index)=>claim(50+index,`第 ${index} 句老话`,1,{kind:'explanation',supports:[],because:[refOf(berth)],independent:2}));assert.deepEqual(look([...six,...eleven,more7],{tries:eleven.map(one=>tried({row:chainRow({sentences:[refOf(one)]})}))})!.earlier.map(({label,claim})=>label+claim.text).filter((_,index)=>index%9===0),['甲第 1 句老话','癸第 10 句老话']);
  // One that broke off is tried once more over the same claims, and no third time until they change. One that came to nothing is not tried again.
  const broke=tried({row:null,failed:true});assert.ok(look(six,{tries:[broke]}));assert.equal(look(six,{tries:[broke,broke]}),null);assert.ok(look([...six,more7],{tries:[broke,broke]}));assert.equal(look(six,{tries:[tried({row:null})]}),null);assert.equal(look(six,{tries:[tried(),broke]}),null);
  const many=Array.from({length:CLAIMS_JOINED+5},(_,index)=>claim(index+1,`第 ${index} 件事`,1+index%2));assert.deepEqual([look(many)!.claims.length,look(many)!.claims[0]!.claim.text],[CLAIMS_JOINED,'第 5 件事']);
  // What was put together before from something that fewer people hear of is not shown to whoever writes for all of them.
  const secret=claim(8,'只有自己人知道的事',5),narrow=(ref:ClaimRef)=>ref.id===secret.id?['writer']:['writer','anna'],from=look([...six,said,secret,more7],{tries:[tried({},[...six,secret])],readersOf:narrow})!;
  assert.deepEqual([from.claims.some(({claim})=>claim.id===secret.id),from.before,from.earlier,from.beyond.get(keyOf(berth))],[false,null,[],[]]);assert.deepEqual(look([...six,secret],{readersOf:ref=>ref.id===berth.id?['writer','anna','guest']:['writer','anna']})!.beyond.get(keyOf(berth)),['guest']);assert.ok(look([...six,said,secret,more7],{tries:[tried({},[...six,secret]),tried()],readersOf:narrow})!.before,'one that was put together from what all of them hear of is');
});
test('a reader gets the chain as its claims stand by then, how many sources carry each step, and nothing that fell',async()=>{
  const said=claim(40,'加了班次，泊位没加，船就排起了队',1,{kind:'explanation',supports:[],because:[refOf(berth)],independent:2}),at='2026-05-21T00:00:00.000Z',row=chainRow({sentences:[refOf(said)]}),read=(claims:readonly Claim[])=>ChainSchema.parse(chainFrom([{at,value:chainRow({things:[],lines:[],sentences:[refOf(said)]})},{at,value:row}],claims,new Set()));
  const whole=read([...six,said]);assert.deepEqual([whole.lines.map(({weight,because})=>[weight,because.length]),whole.things.length,whole.sentences,whole.needsReview,whole.at],[[[2,2],[1,1]],3,[refOf(said)],false,at]);
  const fallen=read([stopped,{...berth,state:'withdrawn'},more,{...dock,state:'withdrawn'},waits,wind,{...said,state:'withdrawn'}]);
  assert.deepEqual([fallen.lines.map(({weight,because})=>[weight,because]),fallen.things,fallen.sentences,fallen.needsReview],[[[1,[refOf(more)]]],[{id:'t1',name:'泊位不够',note:null,from:[]},{id:'t2',name:'开船晚了',note:null,from:[]}],[],true]);
  assert.equal(chainFrom([],six,new Set()),null);
  // Another source for a claim makes its step heavier, but not for whoever is not told of that source.
  const firmer={...dock,version:id(900),supports:[...dock.supports,{sourceRef:ref(9),passage:'p9'}],replaces:{claim:refOf(dock),why:'more_support' as const}},grown=[...six.map(item=>item===dock?{...dock,state:'replaced' as const,replacedBy:refOf(firmer),replacedWhy:'more_support' as const}:item),firmer,said],weights=(hidden:string[])=>chainFrom([{at,value:row}],grown,new Set(),new Set(hidden))!.lines.map(({weight})=>weight);
  assert.deepEqual([weights([]),weights([keyOf(firmer)])],[[2,2],[2,1]]);
  const asked:unknown[]=[],reader=createChainReader({port:{history:async(_context,request)=>{asked.push(request);return {rows:new Map([[topic.id,[{at,value:row}]]]),claims:[...six,said],hidden:new Set(),tookDown:new Set()};}}}),may=(...actions:string[])=>({...writer,principal:{id:'writer',clientInstallationId:'writer',projectId:'synthetic',spaceIds:['synthetic'],purposes:[writer.purpose],actor:{kind:'agent',model:'small'}},authorization:{actions,adapterIds:[],rightsPolicyIds:[]}}) as unknown as CapabilityContext;
  for(const actions of [['claims:read'],['questions:read']])await assert.rejects(reader(may(...actions),{questionIds:[topic.id]}),(error:unknown)=>error instanceof KnowledgeError&&error.status===403);assert.deepEqual(asked,[]);
  assert.deepEqual((await reader(may('claims:read','questions:read'),{questionIds:[id(2),topic.id,topic.id]})).chains,[whole],'once each, and nobody is told what is missing');
});
