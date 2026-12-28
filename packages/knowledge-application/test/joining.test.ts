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
    [{sentences:Array.from({length:7},(_,index)=>sentence(index+1,'加了班次，泊位没加',[2,3]))},/^第 7 句：最多 6 句，多了$/],
  ] as [Partial<JoinWritten>,RegExp][])assert.match(whyNot(over,earlier)??'',says,JSON.stringify(over));
  assert.equal(whyNot(sentences({old:'甲'}),earlier),null);assert.match(whyNot({sentences:[sentence(1,'甲的新说法',[2,3],{old:'甲'}),sentence(2,'甲的又一个说法',[2,3],{old:'甲'})]},earlier)??'',/^第 2 句：甲前头已经有一句顶了$/);
  const parts=[{part:1,ok:false,wrong:'说重了'}];assert.deepEqual([siftJoin.join(good),siftJoin.checkJoin({parts})],[{value:good,misfits:[]},{value:{parts},misfits:[]}]);assert.ok(!siftJoin.join({...good,lines:[{from:'甲'}]}));
});
test('a piece that goes takes with it only what stood on it alone, and what comes back replaces nothing else',()=>{
  const pieces=joinPieces(good);assert.deepEqual(pieces.map(({called})=>called),['“泊位不够”下面那句','“班次多了”下面那句','“开船晚了”下面那句','“泊位不够”到“开船晚了”这条线','“班次多了”到“开船晚了”这条线','“船坞排满”到“开船晚了”这条线','第 1 句','第 2 句'],'a thing without a note is no piece');
  const at=(called:string)=>pieces.find(piece=>piece.called===called)!,fault=(called:string)=>({key:at(called).key,called,why:'合成的不行'});
  assert.deepEqual(joinWithout(good,[fault('“班次多了”到“开船晚了”这条线'),fault('“开船晚了”下面那句'),fault('第 1 句')]),{things:[good.things[0],{name:'开船晚了',note:null,from:[]},good.things[3]],lines:[good.lines[0],good.lines[2]],sentences:[good.sentences[1]]});
  // The second answer brings one line put right, one that nobody had asked for, and other words for a sentence that was fine.
  const second:JoinWritten={things:[{name:'班次多了',note:'换了说法',from:[3]},{name:'排队',note:null,from:[]}],lines:[line('班次多了','排队',[2,3],false),line('排队','开船晚了',[2])],sentences:[sentence(1,'改好的一句',[2,3]),sentence(2,'没人让它改',[4,5])]};
  assert.deepEqual(joinMended(good,[fault('“班次多了”到“开船晚了”这条线'),fault('第 1 句')],second),{things:[good.things[0],good.things[2],good.things[3],good.things[1],second.things[1]],lines:[good.lines[0],good.lines[2],second.lines[0]],sentences:[second.sentences[0],good.sentences[1]]});
});

const topic={id:id(1),text:'青石港的渡轮是不是越来越不准点？',about:[{name:'青石港的渡轮',pageRef:null}],from:'person'} as unknown as Question;
const ready=(claims:readonly Claim[]=six,over:Partial<JoinToDo>={}):JoinToDo=>({question:topic,claims:claims.map(claim=>({claim,place:null})),shown:claims.map(({id,version,state})=>({id,version,state})),earlier:[],before:null,...over});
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
  const old=(label:string,index:number,text:string,fell=false)=>({label,fell,claim:claim(index,text,1,{kind:'explanation',supports:[],because:[refOf(berth)],state:fell?'needs_review':'standing'})}),before={...good,questionId:topic.id} as never;
  const known=[old('甲',30,good.sentences[0]!.text),old('乙',31,'新船来不了'),old('丙',32,'风大才停航',true)],chain={things:[{id:'t1',name:'船多',note:null,from:[]},{id:'t2',name:'晚了',note:null,from:[]}],lines:[{from:'t1',to:'t2',direction:'pushes',because:[refOf(berth)],said:true}]};
  const said={...good,sentences:[{...good.sentences[0]!,old:'甲'},{...good.sentences[1]!,old:'乙'},sentence(3,'风大才停航',[2,6],{old:'丙'})]},{asked,run}=joiner([said]),{row,submissions}=await run(ready(six,{earlier:known,before:{...before as object,...chain} as unknown as ChainRow}));
  assert.deepEqual([asked[0]!.earlier,asked[0]!.before],[['甲','乙','丙'],{things:[{name:'船多',note:null},{name:'晚了',note:null}],lines:[{from:'船多',to:'晚了',direction:'pushes'}]}]);
  assert.deepEqual(submissions.map(({made,draft})=>[made.id,draft.replaces]),[known[1]!,known[2]!].map(({claim:was})=>[was.id,{claim:refOf(was),why:'has_changed'}]));assert.deepEqual(row!.sentences,[refOf(known[0]!.claim),...submissions.map(({made})=>made)]);
  // A source that no model may see takes its claims out, and with them what was written from all of them before.
  const partly=joiner([{...good,lines:good.lines.slice(0,2),things:good.things.slice(0,3),sentences:[]}],[],objectId=>objectId===id(4)?null:{}),seven=[...six,claim(7,'南岸要再修一个泊位',2)];await partly.run(ready(seven,{earlier:known,before:{...before as object,...chain} as unknown as ChainRow}));
  assert.deepEqual([partly.asked[0]!.claims,partly.asked[0]!.earlier,partly.asked[0]!.before],[6,[],null]);
  const shut=joiner([good]);shut.shut.add('原件 1');assert.deepEqual([(await shut.run(ready())).notes[0]!.text,shut.asked],['能给模型看的判断太少，串不起来',[]]);
});

const look=(claims:readonly Claim[],over:Partial<Parameters<typeof joinToDo>[0]>={})=>joinToDo({question:topic,claims,cameInFor:new Map(claims.map(item=>[keyOf(item),topic.id])),under:new Set([topic.id]),placements:[],tries:[],readersOf:()=>['writer','anna'],tookDown:new Set(),...over});
const chainRow=(over:Partial<ChainRow>={}):ChainRow=>ChainRowSchema.parse({questionId:topic.id,things:[{id:'t1',name:'泊位不够',note:'只开一个',from:[refOf(berth)]},{id:'t2',name:'开船晚了',note:null,from:[]},{id:'t3',name:'船坞排满',note:null,from:[]}],
  lines:[{from:'t1',to:'t2',direction:'pushes',because:[refOf(berth),refOf(more)],said:true},{from:'t3',to:'t2',direction:'pushes',because:[refOf(dock)],said:false}],sentences:[],round:1,by:reviewer,reviewedBy:reviewer,...over});
test('it is due when there are enough claims out of two sources, and again only when they changed',()=>{
  assert.deepEqual([look(six)!.claims.length,look(six.slice(1)),look(six.map((_,index)=>claim(index+1,`第 ${index} 件事`,1)))],[6,null,null]);
  const said=claim(40,'加了班次，泊位没加，船就排起了队',1,{kind:'explanation',supports:[],because:[refOf(berth)],independent:2}),tried=(over:Partial<JoinTry>={},claims:readonly Claim[]=six):JoinTry=>({shown:ready(claims).shown,row:chainRow({sentences:[refOf(said)]}),failed:false,...over});
  assert.equal(look([...six,said],{tries:[tried()]}),null,'what came out of it before is no news');assert.equal(look(six.slice(0,5).concat(said)),null,'and is not counted');
  const more7=claim(7,'南岸要再修一个泊位',2),again=look([...six,said,more7],{tries:[tried()]})!;assert.deepEqual([again.claims.length,again.earlier.map(({label,claim,fell})=>[label,claim.id,fell]),again.before?.round],[7,[['甲',said.id,false]],1]);
  // One that fell is shown as such, one that is gone is not shown.
  assert.deepEqual([look([...six,{...said,state:'needs_review'},more7],{tries:[tried()]})!.earlier[0]!.fell,look([...six,{...said,state:'withdrawn'},more7],{tries:[tried()]})!.earlier],[true,[]]);
  // One that broke off is tried once more over the same claims, and no third time until they change. One that came to nothing is not tried again.
  const broke=tried({row:null,failed:true});assert.ok(look(six,{tries:[broke]}));assert.equal(look(six,{tries:[broke,broke]}),null);assert.ok(look([...six,more7],{tries:[broke,broke]}));assert.equal(look(six,{tries:[tried({row:null})]}),null);assert.equal(look(six,{tries:[tried(),broke]}),null);
  const many=Array.from({length:CLAIMS_JOINED+5},(_,index)=>claim(index+1,`第 ${index} 件事`,1+index%2));assert.deepEqual([look(many)!.claims.length,look(many)!.claims[0]!.claim.text],[CLAIMS_JOINED,'第 5 件事']);
  // What was put together before from something that fewer people hear of is not shown to whoever writes for all of them.
  const secret=claim(8,'只有自己人知道的事',5),narrow=(ref:ClaimRef)=>ref.id===secret.id?['writer']:['writer','anna'],from=look([...six,said,secret,more7],{tries:[tried({},[...six,secret])],readersOf:narrow})!;
  assert.deepEqual([from.claims.some(({claim})=>claim.id===secret.id),from.before,from.earlier],[false,null,[]]);assert.ok(look([...six,said,secret,more7],{tries:[tried({},[...six,secret]),tried()],readersOf:narrow})!.before,'one that was put together from what all of them hear of is');
});
test('a reader gets the chain as its claims stand by then, how many sources carry each step, and nothing that fell',async()=>{
  const said=claim(40,'加了班次，泊位没加，船就排起了队',1,{kind:'explanation',supports:[],because:[refOf(berth)],independent:2}),at='2026-05-21T00:00:00.000Z',row=chainRow({sentences:[refOf(said)]}),read=(claims:readonly Claim[])=>ChainSchema.parse(chainFrom([{at,value:chainRow({things:[],lines:[],sentences:[refOf(said)]})},{at,value:row}],claims,new Set()));
  const whole=read([...six,said]);assert.deepEqual([whole.lines.map(({weight,because})=>[weight,because.length]),whole.things.length,whole.sentences,whole.needsReview,whole.at],[[[2,2],[1,1]],3,[refOf(said)],false,at]);
  const fallen=read([stopped,{...berth,state:'withdrawn'},more,{...dock,state:'withdrawn'},waits,wind,{...said,state:'withdrawn'}]);
  assert.deepEqual([fallen.lines.map(({weight,because})=>[weight,because]),fallen.things,fallen.sentences,fallen.needsReview],[[[1,[refOf(more)]]],[{id:'t1',name:'泊位不够',note:null,from:[]},{id:'t2',name:'开船晚了',note:null,from:[]}],[],true]);
  assert.equal(chainFrom([],six,new Set()),null);
  const asked:unknown[]=[],reader=createChainReader({port:{history:async(_context,request)=>{asked.push(request);return {rows:new Map([[topic.id,[{at,value:row}]]]),claims:[...six,said],tookDown:new Set()};}}}),may=(...actions:string[])=>({...writer,principal:{id:'writer',clientInstallationId:'writer',projectId:'synthetic',spaceIds:['synthetic'],purposes:[writer.purpose],actor:{kind:'agent',model:'small'}},authorization:{actions,adapterIds:[],rightsPolicyIds:[]}}) as unknown as CapabilityContext;
  for(const actions of [['claims:read'],['questions:read']])await assert.rejects(reader(may(...actions),{questionIds:[topic.id]}),(error:unknown)=>error instanceof KnowledgeError&&error.status===403);assert.deepEqual(asked,[]);
  assert.deepEqual((await reader(may('claims:read','questions:read'),{questionIds:[id(2),topic.id,topic.id]})).chains,[whole],'once each, and nobody is told what is missing');
});
