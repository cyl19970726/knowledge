import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaimSchema,PlacementSchema,type Claim,type Placement,type Question,type Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {ARROWS_AT_ONCE,createPlacer,fitPlace,placesToFill,siftPlaces,spelledAs,type Faulted,type PlaceLine,type PlaceVerdict,type PlacesAsked,type PlacesToFill} from '../src/placing.ts';
import type {CapabilityContext} from '../src/sources.ts';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,scope={projectId:'synthetic',spaceId:'synthetic'},writer={principal:{id:'writer'},scope,purpose:'exploration_reading'} as unknown as CapabilityContext;
const ref=(index:number)=>({...scope,domain:'source' as const,objectId:id(index),versionId:id(index+100),contentDigest:null}),reviewer={principalId:'reviewer',kind:'agent' as const,model:'declared'};
const arrow=(index:number,text:string,[from,to]:[string,string],over:Partial<Claim>={},source=1):Claim=>ClaimSchema.parse({id:id(index+200),version:id(index+300),text,kind:'drives',drives:{from:{name:from,pageRef:null},to:{name:to,pageRef:null},direction:'holds_back',weight:2,statedIn:null},
  times:{happened:null,published:'2026-05-02',due:null,learned:'2026-05-20T08:00:00.000Z'},supports:[{sourceRef:ref(source),passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:{principalId:'writer',kind:'agent',model:'small'},independent:1,searchedAgainst:null,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over});
const topic={id:id(1),text:'什么在拖慢青石国的新码头？',about:[{name:'青石国的新码头',pageRef:null}]} as unknown as Question;
const row=(claim:Claim,where:string|null,over:Partial<Placement>={}):Placement=>PlacementSchema.parse({claim:{id:claim.id,version:claim.version},questionId:topic.id,lands:where!==null,where,what:where&&'停工',cause:'缺人手',sure:true,by:{principalId:'writer',kind:'agent',model:'small'},reviewedBy:reviewer,wrong:null,at:'2026-05-21T00:00:00.000Z',...over});
const cranes=arrow(1,'三号吊机坏了，拦着东湾码头两年',['三号吊机故障','东湾码头二期装船能力']),welders=arrow(2,'东湾一带焊工返乡，新泊位晚开工 3 个月',['焊工返乡潮','东湾新泊位开工时间'],{},2),steel=arrow(3,'新码头多了，全国的钢材涨价',['新码头用钢量','全国钢材价格'],{},3);
const line=(n:number,where:string|null,over:Partial<PlaceLine>={}):PlaceLine=>({n,lands:where!==null,where,what:where&&'停工',cause:'缺人手',sure:true,...over});
function placer(lines:PlaceLine[]|((asked:PlacesAsked)=>PlaceLine[]),verdicts:(lines:readonly PlaceLine[])=>PlaceVerdict[]=lines=>lines.map(({n})=>({n,ok:true,wrong:null})),sources:(index:string)=>Partial<Source>|null|Error=index=>({title:`原件 ${Number(index.slice(-3))}`})){
  const asked:{place?:PlacesAsked;check?:PlacesAsked&{lines:readonly PlaceLine[]}}={},shut=new Set<string>();
  const place=createPlacer({mayShare:source=>!shut.has(source.title!),features:{readSource:async(_context,{objectId})=>{const found=sources(objectId);if(found instanceof Error)throw found;return found&&{features:{publisher:'合成周刊'},...found} as Source;}}});
  return {asked,shut,run:(toFill:PlacesToFill)=>place({writer,reviewer,toFill,models:{place:async input=>{asked.place=input;return {value:typeof lines==='function'?lines(input):lines,misfits:[],model:'small-back'};},checkPlaces:async input=>{asked.check=input;return {value:verdicts(input.lines),misfits:[],model:'large-back'};}}})};
}
const fill=(...arrows:Claim[]):PlacesToFill=>({topic,arrows:arrows.map(claim=>({claim,tried:null})),known:[]});

test('one model places the arrows of a source, another checks each line, and what it turns down is kept with the reason',async()=>{
  const {asked,run}=placer([line(1,'东湾码头',{what:'两年装不了船',cause:'吊机坏了'}),line(2,'东湾码头',{what:'晚开工 3 个月',sure:false}),line(3,null,{cause:'用钢多'})],lines=>lines.map(({n})=>({n,ok:n!==2,wrong:n===2?'原文说的是  新泊位\n不是码头':null})));
  const {rows,notes}=await run(fill(cranes,welders,steel)),by={principalId:'writer',kind:'agent',model:'small-back'},reviewedBy={...reviewer,model:'large-back'},common={questionId:topic.id,by,reviewedBy};
  assert.deepEqual(rows,[{claim:{id:cranes.id,version:cranes.version},...common,lands:true,where:'东湾码头',what:'两年装不了船',cause:'吊机坏了',sure:true,wrong:null},{claim:{id:welders.id,version:welders.version},...common,lands:true,where:'东湾码头',what:'晚开工 3 个月',cause:'缺人手',sure:false,wrong:'原文说的是 新泊位 不是码头'},
    {claim:{id:steel.id,version:steel.version},...common,lands:false,where:null,what:null,cause:'用钢多',sure:true,wrong:null}]);
  for(const item of rows)PlacementSchema.parse({...item,at:'2026-05-21T00:00:00.000Z'});assert.deepEqual(notes,[]);
  assert.deepEqual([asked.place!.topic,asked.place!.known,asked.place!.arrows.map(({n,claim,from})=>[n,claim.id,from])],[{text:topic.text,about:['青石国的新码头']},[],[cranes,welders,steel].map((claim,index)=>[index+1,claim.id,[{title:`原件 ${index+1}`,publisher:'合成周刊'}]])]);
  assert.deepEqual(asked.check!.lines.map(({n})=>n),[1,2,3]);
});
test('a line for an arrow nobody asked about, two for one arrow, and one that a program can fault are not kept, and nobody checks them',async()=>{
  const {asked,run}=placer([line(1,'东湾码头',{what:'停了五年'}),line(2,'东湾'),line(2,'西湾'),line(3,null),line(9,'东湾')]),{rows,notes}=await run(fill(cranes,welders,steel));
  assert.deepEqual([rows.map(({claim})=>claim.id),asked.check!.arrows.map(({n})=>n)],[[steel.id],[3]]);
  assert.deepEqual(notes.map(({kind,text,detail})=>[kind,text,(detail as {claim:{id:string}|null}).claim?.id??null]),[['not_placed','这几个数，判断里没有：五年',cranes.id],['not_placed','同一根说了几次，不知道听哪一行',welders.id],['not_placed','没有这一号箭头',null]]);
  assert.deepEqual((await placer([]).run(fill(cranes))).notes.map(({text,detail})=>[text,detail]),[['写的人没说这一根',{topic:topic.id,claim:{id:cranes.id,version:cranes.version},said:null}]],'one that is passed over was asked about all the same');
  const none=placer([line(1,'东湾',{what:'停了五年'})]);assert.deepEqual([(await none.run(fill(cranes))).rows,none.asked.check],[[],undefined],'with nothing left nobody is asked to check');
  // What the reviewer leaves out, or says twice, is no yes.
  for(const said of [[],[{n:1,ok:true,wrong:null},{n:1,ok:false,wrong:'不对'}]]){const {rows,notes}=await placer([line(1,'东湾码头')],()=>said).run(fill(cranes));assert.deepEqual([rows,notes.map(({text})=>text)],[[],['审的人没说清这一行行不行']]);}
  assert.equal((await placer([line(1,'东湾码头')],()=>[{n:1,ok:false,wrong:' '}]).run(fill(cranes))).rows[0]!.wrong,'审的人说不行，没说哪里不行');
});
test('a program faults what is too long, has an address in it, says a number the claim does not, or does not know its own mind',()=>{
  const why=(over:Partial<PlaceLine>,claim=welders)=>{const fits=fitPlace(line(1,'东湾码头',over),claim,[]);return 'why' in fits?fits.why:null;};
  for(const over of [{},{what:'晚 3 个月'},{what:'晚三个月'},{cause:'  焊工\n返乡 '},{where:'全部'}] as Partial<PlaceLine>[])assert.equal(why(over),null,JSON.stringify(over));
  for(const [over,says] of [[{what:'晚 4 个月'},/判断里没有：4 个月/],[{cause:'走了 50 个焊工'},/判断里没有/],[{where:null},/没说哪一处/],[{what:' '},/没说哪一处/],[{lands:false},/又写了哪一处/],[{cause:''},/没有短名/],[{where:'湾'.repeat(41)},/太长/],[{what:'停'.repeat(61)},/太长/],[{cause:'缺'.repeat(41)},/太长/],
    [{where:'见 https://example.invalid/a'},/网址/],[{what:'看 www.example.invalid'},/网址/],[{cause:'example.com 说的'},/网址/]] as [Partial<PlaceLine>,RegExp][])assert.match(why(over)??'',says,JSON.stringify(over));
  assert.deepEqual(fitPlace(line(1,' 东湾\u0000码头 ',{cause:'焊工\ud800返乡'}),welders,[]),{line:line(1,'东湾 码头',{cause:'焊工 返乡'})},'a ledger could not hold these signs');
});
test('a place keeps the spelling it was first written with, and a province is not the city of its name',async()=>{
  for(const [where,known,is] of [['青石',['青石省'],'青石省'],['青石省',['青石'],'青石'],['青石市',['青石省'],'青石市'],['白沙',['青石省'],'白沙'],[' ＡＢ ',['ab'],'ab'],['贵州',['贵'],'贵州'],['青石',['青石市','青石省'],'青石市'],['青石省',['青石','青石省'],'青石省'],['青石省东湾',['青石省'],'青石省东湾'],
    // Several named together are one place too, however they are joined, and one spot in a province is not the province.
    ['青石、白沙、东湾',['青石省、白沙省、东湾省'],'青石省、白沙省、东湾省'],['白沙省和青石省',['青石、白沙'],'青石、白沙'],['青石、白沙、东湾三省',['青石，白沙，东湾'],'青石，白沙，东湾'],['青石、白沙等两省',['青石、白沙'],'青石、白沙'],['青石、白沙等三省',['青石、白沙'],'青石、白沙等三省'],['青石、白沙',['青石、白沙、东湾'],'青石、白沙'],['青石市、白沙',['青石省、白沙'],'青石市、白沙'],
    ['青石省一处',['青石一处'],'青石一处'],['青石的一处',['青石省一处'],'青石省一处'],['青石一处',['青石','青石省'],'青石一处'],['青石省',['青石省一处'],'青石省'],['平省',['和平省'],'平省']] as const)assert.equal(spelledAs(where,known),is,`${where} among ${known}`);
  const both=await placer([line(1,'东湾市'),line(2,'东湾')]).run(fill(cranes,welders));assert.deepEqual(both.rows.map(({where})=>where),['东湾市','东湾市'],'within one answer too');
  const held=arrow(9,'缺图纸，拦着东湾市的新码头',['缺图纸','东湾新码头图纸会审'],{},4),{asked,run}=placer([line(1,'东湾')]);
  assert.equal((await run({...fill(cranes),known:[{where:'东湾市',claim:held},{where:'东湾市',claim:held}]})).rows[0]!.where,'东湾市');assert.deepEqual(asked.place!.known,['东湾市']);
});
test('what may not go to a model does not, neither the arrow nor a place that is only known from it',async()=>{
  const {asked,shut,run}=placer([line(1,'东湾码头')]);shut.add('原件 2');
  const {rows}=await run({...fill(welders,cranes),known:[{where:'密湾',claim:welders},{where:'白沙',claim:steel}]});
  assert.deepEqual([rows.map(({claim})=>claim.id),asked.place!.arrows.map(({claim})=>claim.id),asked.place!.known],[[cranes.id],[cranes.id],['白沙']]);
  const all=placer(()=>assert.fail('nothing to ask'),undefined,()=>null);assert.deepEqual(await all.run(fill(cranes)),{rows:[],notes:[]});
  const gone=placer(()=>assert.fail('nothing to ask'),undefined,()=>new KnowledgeError('SOURCE_FORBIDDEN','synthetic',403));assert.deepEqual((await gone.run(fill(cranes))).rows,[]);
  await assert.rejects(placer([],undefined,()=>new KnowledgeError('STORE_DOWN','synthetic',503)).run(fill(cranes)),{code:'STORE_DOWN'});
  const many=placer(({arrows})=>arrows.map(({n})=>line(n,'东湾')));assert.equal((await many.run(fill(...Array.from({length:ARROWS_AT_ONCE+5},(_,index)=>arrow(index+20,'三号吊机坏了，拦着东湾码头',[`吊机 ${index}`,`码头 ${index}`]))))).rows.length,ARROWS_AT_ONCE);
});
test('what is to be placed is what came in under the topic or under none and has no row yet, in whichever version, and nothing that fell',()=>{
  const under=(questionId:string)=>questionId===id(2),at=(claim:Claim,questionId:string|null=id(2))=>({claim,questionId}),of=(claims:{claim:Claim;questionId:string|null}[],placements:Placement[]=[])=>placesToFill({topic,claims,placements,faulted:[],isUnder:under});
  const found=of([at(cranes),at(welders,null),at(steel,id(3))]);assert.deepEqual([found!.topic.id,found!.arrows.map(({claim})=>claim.id),found!.known],[topic.id,[welders.id,cranes.id],[]],'the newest first');
  const again:Claim={...cranes,version:id(400),replaces:{claim:{id:cranes.id,version:cranes.version},why:'more_support'}},changed:Claim={...again,replaces:{...again.replaces!,why:'has_changed'}},old:Claim={...cranes,state:'replaced'};
  for(const [claims,placements,left] of [[[at(cranes)],[row(cranes,'东湾')],0],[[at(cranes)],[row(cranes,null)],0],[[at(cranes)],[row(cranes,'东湾',{wrong:'不对'})],1],[[at(cranes)],[row(cranes,'东湾',{sure:false})],1],[[at(cranes)],[row(cranes,'东湾',{questionId:id(9)})],1],[[at(old),at(again)],[row(cranes,'东湾')],0],[[at(old),at(changed)],[row(cranes,'东湾')],1],
    [[at({...cranes,state:'withdrawn'}),at({...welders,state:'needs_review'})],[],0]] as [{claim:Claim;questionId:string}[],Placement[],number][])assert.equal(of(claims,placements)?.arrows.length??0,left);
  const known=of([at(cranes),at(welders),at(steel),at(arrow(4,'缺图纸，拦着东湾码头',['缺图纸','东湾会审']))],[row(cranes,'东湾',{at:'2026-05-22T00:00:00.000Z'}),row(welders,'白沙'),row(steel,'全部')])!.known;assert.deepEqual(known.map(({where})=>where),['白沙','东湾']);
});
test('what was turned down, or put down unsure, is asked about once more, after what is new, and with what was said the first time',async()=>{
  const at=(claim:Claim)=>({claim,questionId:id(2)}),of=(claims:Claim[],placements:Placement[],faulted:Faulted[]=[])=>placesToFill({topic,claims:claims.map(at),placements,faulted,isUnder:()=>true})?.arrows.map(({claim,tried})=>[claim.id,tried])??[];
  const {n:_n,...said}=line(1,'青石省'),no=row(cranes,'青石省',{wrong:'说的是一处'}),ref=({id,version}:Claim)=>({id,version}),fault=(claim:Claim,why='太长'):Faulted=>({claim:ref(claim),said:null,why});
  assert.deepEqual(of([cranes,welders,steel],[no,row(welders,'白沙',{sure:false,at:'2026-05-22T00:00:00.000Z'})]),[[steel.id,null],[welders.id,{said:{...said,where:'白沙',sure:false},why:null}],[cranes.id,{said,why:'说的是一处'}]]);
  assert.deepEqual(of([cranes],[],[fault(cranes)]),[[cranes.id,{said:null,why:'太长'}]]);
  // Said to land nowhere, and wrong in that: that is asked about as well. Rightly so, and it is settled.
  assert.deepEqual([of([steel],[row(steel,null,{wrong:'落'})]).length,of([steel],[row(steel,null)]).length],[1,0]);
  // Two times, whatever became of either, and that is all. A person's word ends it at once, before a model's or after.
  const twice=row(cranes,'青石一处',{wrong:'还是不对',at:'2026-05-23T00:00:00.000Z'}),person={principalId:'someone',kind:'human' as const,model:null};
  for(const [rows,faults] of [[[no,twice],[]],[[no],[fault(cranes)]],[[],[fault(cranes),fault(cranes)]],[[no,{...twice,wrong:null}],[]],[[no,{...twice,by:person}],[]],[[{...no,by:person},twice],[]]] as [Placement[],Faulted[]][])assert.deepEqual(of([cranes],rows,faults),[]);
  // A version with the same words has been asked about as often as the one before it, and one with new words never.
  const again=(why:'more_support'|'has_changed'):Claim=>({...cranes,version:id(400),replaces:{claim:ref(cranes),why}}),old:Claim={...cranes,state:'replaced'};
  assert.deepEqual([of([old,again('more_support')],[no]),of([old,again('more_support')],[no],[fault(cranes)]),of([old,again('has_changed')],[no,twice])],[[[cranes.id,{said,why:'说的是一处'}]],[],[[cranes.id,null]]]);
  // The writer is told, and the reviewer looks at the new line with nothing said before.
  const {asked,run}=placer([line(1,'青石一处')]),tried={said,why:'说的是一处'},{rows}=await run({topic,arrows:[{claim:cranes,tried}],known:[]});
  assert.deepEqual([asked.place!.arrows[0]!.tried,asked.check!.arrows[0]!.tried,rows[0]!.wrong],[tried,null,null]);
});
test('of an answer the lines that fit are used, and one of another shape is none',()=>{
  assert.deepEqual(siftPlaces.place({arrows:[line(1,'东湾'),{...line(2,null),lands:'不'}]}),{value:[line(1,'东湾')],misfits:[{item:'arrow',id:'2',cell:'lands',value:'"不"'}]});
  assert.deepEqual(siftPlaces.checkPlaces({arrows:[{n:1,ok:true,wrong:null},{n:'二',ok:true,wrong:null}]}),{value:[{n:1,ok:true,wrong:null}],misfits:[{item:'arrow',id:'二',cell:'n',value:'"二"'}]});
  for(const raw of [null,[],{lines:[]}])assert.equal(siftPlaces.place(raw),null);
});
