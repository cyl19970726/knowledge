import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaimSchema,PlacementSchema,type Claim,type Placement,type Question,type Source} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {ARROWS_AT_ONCE,createPlacer,faultedIn,fitPlace,placesToFill,siftPlaces,type Faulted,type PlaceLine,type PlaceVerdict,type PlacesAsked,type PlacesToFill} from '../src/placing.ts';
import type {DigestNote} from '../src/source-digest.ts';
import type {CapabilityContext} from '../src/sources.ts';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,scope={projectId:'synthetic',spaceId:'synthetic'},writer={principal:{id:'writer'},scope,purpose:'exploration_reading'} as unknown as CapabilityContext;
const ref=(index:number)=>({...scope,domain:'source' as const,objectId:id(index),versionId:id(index+100),contentDigest:null}),reviewer={principalId:'reviewer',kind:'agent' as const,model:'declared'};
const arrow=(index:number,text:string,[from,to]:[string,string],over:Partial<Claim>={},source=1):Claim=>ClaimSchema.parse({id:id(index+200),version:id(index+300),text,kind:'drives',drives:{from:{name:from,pageRef:null},to:{name:to,pageRef:null},direction:'holds_back',weight:2,statedIn:null},
  times:{happened:null,published:'2026-05-02',due:null,learned:'2026-05-20T08:00:00.000Z'},supports:[{sourceRef:ref(source),passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:{principalId:'writer',kind:'agent',model:'small'},independent:1,searchedAgainst:null,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over});
const topic={id:id(1),text:'什么在拖慢青石国的新码头？',about:[{name:'青石国的新码头',pageRef:null}]} as unknown as Question;
const row=(claim:Claim,where:string|null,over:Partial<Placement>={}):Placement=>PlacementSchema.parse({claim:{id:claim.id,version:claim.version},questionId:topic.id,lands:where!==null,where,what:where&&'停工',cause:'缺人手',sure:true,by:{principalId:'writer',kind:'agent',model:'small'},reviewedBy:reviewer,wrong:null,at:'2026-05-21T00:00:00.000Z',...over});
const cranes=arrow(1,'三号吊机坏了，拦着东湾码头两年',['三号吊机故障','东湾码头二期装船能力']),welders=arrow(2,'东湾一带焊工返乡，新泊位晚开工 3 个月',['焊工返乡潮','东湾新泊位开工时间'],{},2),steel=arrow(3,'新码头多了，全国的钢材涨价',['新码头用钢量','全国钢材价格'],{},3);
const line=(n:number,where:string|null,over:Partial<PlaceLine>={}):PlaceLine=>({n,lands:where!==null,where,spot:false,called:null,what:where&&'停工',cause:'缺人手',sure:true,...over});
function placer(lines:PlaceLine[]|((asked:PlacesAsked)=>PlaceLine[]),verdicts:(lines:readonly PlaceLine[])=>PlaceVerdict[]=lines=>lines.map(({n})=>({n,ok:true,called:true,wrong:null})),sources:(index:string)=>Partial<Source>|null|Error=index=>({title:`原件 ${Number(index.slice(-3))}`})){
  const asked:{place?:PlacesAsked;check?:PlacesAsked&{lines:readonly PlaceLine[]}}={},shut=new Set<string>();
  const place=createPlacer({mayShare:source=>!shut.has(source.title!),features:{readSource:async(_context,{objectId})=>{const found=sources(objectId);if(found instanceof Error)throw found;return found&&{features:{publisher:'合成周刊'},...found} as Source;}}});
  return {asked,shut,run:(toFill:PlacesToFill,unusable?:(error:unknown)=>boolean,silent?:(error:unknown)=>boolean)=>place({writer,reviewer,toFill,unusable,silent,models:{place:async input=>{asked.place=input;return {value:typeof lines==='function'?lines(input):lines,misfits:[],model:'small-back'};},checkPlaces:async input=>{asked.check=input;return {value:verdicts(input.lines),misfits:[],model:'large-back'};}}})};
}
const at=(claim:Claim,over:Partial<PlacesToFill['arrows'][number]>={})=>({claim,tried:null,doubted:false,readers:['writer'],...over}),there=(where:string,claim:Claim,readers=['writer'])=>({where,claim,readers});
const fill=(...arrows:Claim[]):PlacesToFill=>({topic,arrows:arrows.map(claim=>at(claim)),known:[],again:false});

test('one model places the arrows of a source, another checks each line, and what it turns down is kept with the reason',async()=>{
  const {asked,run}=placer([line(1,'东湾码头',{what:'两年装不了船',cause:'吊机坏了'}),line(2,'东湾码头',{what:'晚开工 3 个月',sure:false}),line(3,null,{cause:'用钢多'})],lines=>lines.map(({n})=>({n,ok:n!==2,called:true,wrong:n===2?'原文说的是  新泊位\n不是码头':null})));
  const {rows,notes}=await run(fill(cranes,welders,steel)),by={principalId:'writer',kind:'agent',model:'small-back'},reviewedBy={...reviewer,model:'large-back'},common={questionId:topic.id,by,reviewedBy};
  assert.deepEqual(rows,[{claim:{id:cranes.id,version:cranes.version},...common,lands:true,where:'东湾码头',spot:false,called:null,what:'两年装不了船',cause:'吊机坏了',sure:true,wrong:null},{claim:{id:welders.id,version:welders.version},...common,lands:true,where:'东湾码头',spot:false,called:null,what:'晚开工 3 个月',cause:'缺人手',sure:false,wrong:'原文说的是 新泊位 不是码头'},
    {claim:{id:steel.id,version:steel.version},...common,lands:false,where:null,spot:false,called:null,what:null,cause:'用钢多',sure:true,wrong:null}]);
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
  for(const said of [[],[{n:1,ok:true,called:true,wrong:null},{n:1,ok:false,called:true,wrong:'不对'}]]){const {rows,notes}=await placer([line(1,'东湾码头')],()=>said).run(fill(cranes));assert.deepEqual([rows,notes.map(({text})=>text)],[[],['审的人没说清这一行行不行']]);}
  const said=async(wrong:string)=>(await placer([line(1,'东湾码头')],()=>[{n:1,ok:false,called:true,wrong}]).run(fill(cranes))).rows[0]!.wrong!;assert.equal(await said(' '),'审的人说不行，没说哪里不行');
  // What is too long is cut, and never through the middle of a sign.
  for(const [wrong,kept] of [['长'.repeat(600),500],[`${'长'.repeat(499)}🚢船`,499],[`${'长'.repeat(498)}🚢船`,500]] as const){const cut=await said(wrong);assert.equal(cut.length,kept);assert.doesNotMatch(cut,/\p{Cs}/u);assert.ok(wrong.startsWith(cut));}
});
test('a program faults what is too long, has an address in it, says a number the claim does not, or does not know its own mind',()=>{
  const why=(over:Partial<PlaceLine>,claim=welders)=>{const fits=fitPlace(line(1,'东湾码头',over),claim);return 'why' in fits?fits.why:null;};
  for(const over of [{},{what:'晚 3 个月'},{what:'晚三个月'},{cause:'  焊工\n返乡 '},{where:'全部'}] as Partial<PlaceLine>[])assert.equal(why(over),null,JSON.stringify(over));
  for(const [over,says] of [[{what:'晚 4 个月'},/判断里没有：4 个月/],[{cause:'走了 50 个焊工'},/判断里没有/],[{where:null},/没说哪一处/],[{what:' '},/没说哪一处/],[{lands:false},/又写了哪一处/],[{cause:''},/没有短名/],[{where:'湾'.repeat(41)},/太长/],[{what:'停'.repeat(61)},/太长/],[{cause:'缺'.repeat(41)},/太长/],
    [{where:'见 https://example.invalid/a'},/网址/],[{what:'看 www.example.invalid'},/网址/],[{cause:'example.com 说的'},/网址/]] as [Partial<PlaceLine>,RegExp][])assert.match(why(over)??'',says,JSON.stringify(over));
  assert.deepEqual(fitPlace(line(1,' 东湾\u0000码头 ',{cause:'焊工\ud800返乡'}),welders),{line:line(1,'东湾 码头',{cause:'焊工 返乡'})},'a ledger could not hold these signs');
});
test('a place is kept as it was written, however near another it is, and each that is known is shown once',async()=>{
  for(const where of ['东湾','东湾市','东湾省','东湾市、白沙市']){const {asked,run}=placer([line(1,where)]),{rows}=await run({...fill(cranes),known:[there('东湾县、白沙市',steel),there('东湾县',steel)]});assert.deepEqual([rows[0]!.where,asked.place!.known],[where,['东湾县、白沙市','东湾县']]);}
  assert.deepEqual((await placer([line(1,'东湾市'),line(2,'东湾')]).run(fill(cranes,welders))).rows.map(({where})=>where),['东湾市','东湾']);
  const {asked,run}=placer([line(1,'东湾')]);await run({...fill(cranes),known:[there('东湾市、白沙市',welders),there('白沙市和东湾市',steel),there(' 东湾市',steel),there('东湾市',welders),there('东湾',steel)]});assert.deepEqual(asked.place!.known,['东湾市、白沙市',' 东湾市','东湾']);
});
test('one spot is told from the whole, by the writer or by its own words, and has a name only where the claim has one for it',async()=>{
  const yard=arrow(6,'临海省的月牙码头没拿到环评，晚开工',['没拿到环评','月牙码头'],{scope:'一座码头，在 ＡＢ 湾'}),fit=(where:string|null,over:Partial<PlaceLine>={})=>{const fits=fitPlace(line(1,where,over),yard);return 'why' in fits?fits.why:[fits.line.where,fits.line.spot,fits.line.called];};
  assert.deepEqual([fit('临海省'),fit('临海省一处',{spot:true}),fit('临海省一处',{spot:true,called:'月牙码头'}),fit('临海省',{spot:true,called:'ab 湾'})],[['临海省',false,null],['临海省一处',true,null],['临海省一处',true,'月牙码头'],['临海省',true,'ab 湾']]);
  // The words of the place say so as well.
  for(const where of ['临海省一处','临海省的一座码头','临海省一个园区','临海省一家厂'])assert.deepEqual(fit(where,{called:'月牙码头'}),[where,true,'月牙码头']);
  assert.deepEqual([fit('临海省一片'),fit('临海省的一片')],[['临海省一片',false,null],['临海省的一片',false,null]],'a stretch of land is a part of it, and whole');
  // What any other spot could be called too is no name: a kind of thing, and the place it lies in.
  assert.deepEqual([fit('临海省一处',{spot:true,called:'一座码头'}),fit('临海省一处',{spot:true,called:'临海省'}),fit('临海省',{called:'临海省'}),fit('临海省一处',{spot:true,called:' '})],[['临海省一处',true,null],['临海省一处',true,null],['临海省',false,null],['临海省一处',true,null]]);
  assert.deepEqual([fit('临海省一处',{spot:true,called:'白沙码头'}),fit('临海省',{called:'月牙码头'}),fit('全部',{spot:true}),fit('临海省一处',{spot:true,called:'码'.repeat(41)})],['它自己的名字，判断里没有：白沙码头','没说只是其中一处，又写了它自己的名字','说的是全部，又说只是其中一处','写得太长']);
  assert.deepEqual(fit(null,{spot:true,called:'月牙码头'}),[null,false,null],'what lands nowhere is no spot');
  assert.deepEqual(PlacementSchema.parse(row(yard,'临海省一处',{spot:true,called:'月牙码头'})).called,'月牙码头');
  // Whoever checks may find that it is no name. That costs the name and not the arrow.
  for(const [called,kept] of [[true,'月牙码头'],[false,null]] as const){const {rows,notes}=await placer([line(1,'临海省一处',{spot:true,called:'月牙码头'})],()=>[{n:1,ok:true,called,wrong:null}]).run(fill(yard));assert.deepEqual([rows.map(({spot,called,wrong})=>[spot,called,wrong]),notes.map(({kind,detail})=>[kind,(detail as {called:string}).called])],[[[true,kept,null]],called?[]:[['dropped','月牙码头']]]);}
});
test('what may not go to a model does not, neither the arrow nor a place that is only known from it',async()=>{
  const {asked,shut,run}=placer([line(1,'东湾码头')]);shut.add('原件 2');
  const {rows}=await run({...fill(welders,cranes),known:[there('密湾',welders),there('白沙',steel)]});
  assert.deepEqual([rows.map(({claim})=>claim.id),asked.place!.arrows.map(({claim})=>claim.id),asked.place!.known],[[cranes.id],[cranes.id],['白沙']]);
  const all=placer(()=>assert.fail('nothing to ask'),undefined,()=>null);assert.deepEqual(await all.run(fill(cranes)),{rows:[],notes:[]});
  const gone=placer(()=>assert.fail('nothing to ask'),undefined,()=>new KnowledgeError('SOURCE_FORBIDDEN','synthetic',403));assert.deepEqual((await gone.run(fill(cranes))).rows,[]);
  await assert.rejects(placer([],undefined,()=>new KnowledgeError('STORE_DOWN','synthetic',503)).run(fill(cranes)),{code:'STORE_DOWN'});
  const many=placer(({arrows})=>arrows.map(({n})=>line(n,'东湾')));assert.equal((await many.run(fill(...Array.from({length:ARROWS_AT_ONCE+5},(_,index)=>arrow(index+20,'三号吊机坏了，拦着东湾码头',[`吊机 ${index}`,`码头 ${index}`]))))).rows.length,ARROWS_AT_ONCE);
});
test('one call is about arrows that the same people hear of, and names no place that one of them would not hear of',async()=>{
  const {asked,run}=placer(({arrows})=>arrows.map(({n})=>line(n,'东湾'))),{rows}=await run({topic,again:false,arrows:[at(cranes,{readers:['writer','甲']}),at(welders),at(steel,{readers:['甲','writer']}),at(arrow(4,'缺图纸，拦着东湾码头',['缺图纸','东湾会审'],{},4),{readers:['writer','甲','乙']})],
    known:[there('密湾',steel),there('白沙',steel,['乙','甲','writer']),there('密湾',welders,['writer','乙']),there('西湾',welders,['甲','writer'])]});
  assert.deepEqual([rows.map(({claim})=>claim.id),asked.place!.arrows.map(({n,claim})=>[n,claim.id]),asked.place!.known],[[cranes.id,steel.id],[[1,cranes.id],[2,steel.id]],['白沙','西湾']]);
  // Whoever may not be shown to a model does not decide who the call is about.
  const shut=placer(({arrows})=>arrows.map(({n})=>line(n,'东湾')));shut.shut.add('原件 1');assert.deepEqual((await shut.run({topic,again:false,arrows:[at(cranes,{readers:['writer','甲']}),at(welders)],known:[]})).rows.map(({claim})=>claim.id),[welders.id]);
});
test('an answer of no use goes back once, the second time half of the arrows are asked about, and what is noted is the half that may have spoiled it',async()=>{
  const bad=new KnowledgeError('PROVIDER_OUTPUT_INVALID','synthetic',502),fail=()=>{throw bad;},dust=arrow(4,'缺沙子，拦着东湾码头',['缺沙子','东湾沙场'],{},4),mixed=(again:boolean,over:Partial<PlacesToFill['arrows'][number]>={}):PlacesToFill=>({topic,again,arrows:[at(cranes),at(welders),at(steel,over),at(dust)],known:[]}),noted=(notes:readonly {text:string;detail?:unknown}[])=>notes.map(({text,detail})=>[text,(detail as {claim:{id:string}}).claim.id,(detail as {said:unknown}).said]);
  await assert.rejects(placer(fail).run(mixed(false),()=>true),bad);await assert.rejects(placer(fail).run(mixed(true),()=>false),bad,'the models were out of reach, which says nothing about the arrows');
  const all=({arrows}:PlacesAsked)=>arrows.map(({n})=>line(n,'东湾')),spoiled=(...claims:Claim[])=>claims.map(({id})=>['整份答话不能用',id,null]),first=placer(all),fine=await first.run(mixed(true),()=>true);
  assert.deepEqual([first.asked.place!.arrows.map(({n,claim})=>[n,claim.id]),fine.rows.map(({claim})=>claim.id),noted(fine.notes)],[[[1,cranes.id],[2,welders.id]],[cranes.id,welders.id],spoiled(steel,dust)],'the first half is fine, so it was the other one');
  const second=await placer(fail).run(mixed(true),()=>true);assert.deepEqual([second.rows,noted(second.notes)],[[],spoiled(cranes,welders)],'and of the other one nobody knows');
  // One that was noted before is asked about alone, and that settles it. The others are as they were.
  const alone=placer(all),{rows,notes}=await alone.run(mixed(true,{doubted:true}),()=>true);assert.deepEqual([alone.asked.place!.arrows.map(({claim})=>claim.id),rows.map(({claim})=>claim.id),notes],[[steel.id],[steel.id],[]]);
  assert.deepEqual(noted((await placer(fail).run(mixed(true,{doubted:true}),()=>true)).notes),spoiled(steel));
  // Before anything went wrong it goes along with the new ones, but never two such at once.
  const beside=placer(all),two=mixed(false,{doubted:true});await beside.run({...two,arrows:[...two.arrows,at(arrow(5,'缺水泥，拦着东湾码头',['缺水泥','东湾料场']),{doubted:true})]},()=>true);assert.deepEqual(beside.asked.place!.arrows.map(({claim})=>claim.id),[cranes,welders,steel,dust].map(({id})=>id));
  // The reviewer's answer may be the one that is of no use. What a program had faulted by then keeps its own note.
  const half=await placer([line(1,'东湾'),line(2,'东湾',{what:'停了五年'})],fail).run(mixed(true),()=>true);assert.deepEqual([half.rows,noted(half.notes).map(([text,claim])=>[text,claim])],[[],[['这几个数，判断里没有：五年',welders.id],['整份答话不能用',cranes.id]]]);
  assert.deepEqual((half.notes[1]!.detail as {said:PlaceLine}).said.where,'东湾');
});
test('an arrow that spoils every answer it is in costs no other one its chance, and is given up after it was asked about alone',async()=>{
  const names='甲乙丙丁戊己庚辛壬癸',claims=[...names].map((name,index)=>arrow(index+20,`${name}坏了，拦着东湾码头`,[`${name}坏了`,`${name}码头`])),bad=new KnowledgeError('PROVIDER_OUTPUT_INVALID','synthetic',502);
  for(const [count,spoils] of [[4,[1]],[4,[3]],[1,[0]],[2,[0]],[7,[2,5]],[10,[0,1,9]],[10,[4]]] as [number,number[]][]){
    const rows:Placement[]=[],faulted:Faulted[]=[],worst=new Set(spoils.map(index=>claims[index]!.id)),alone=new Map<string,number>();let runs=0,again=false,calls=0;
    // Each run is one source of its own that brings nothing new, and may ask a second time.
    for(;;runs+=again?0:1){
      const toFill=placesToFill({topic,claims:claims.slice(0,count),placements:rows,faulted,elsewhere:new Set(),readersOf:()=>['writer'],again});if(!toFill)break;assert.ok(runs<20,'it comes to an end');
      const asked=placer(({arrows})=>{if(arrows.length===1)alone.set(arrows[0]!.claim.id,(alone.get(arrows[0]!.claim.id)??0)+1);if(arrows.some(({claim})=>worst.has(claim.id)))throw bad;return arrows.map(({n})=>line(n,'东湾'));});
      try{const done=await asked.run(toFill,()=>true);again=false;rows.push(...done.rows.map(item=>PlacementSchema.parse({...item,at:'2026-05-21T00:00:00.000Z'})));faulted.push(...done.notes.flatMap(note=>faultedIn(note as DigestNote)??[]));}catch(error){assert.equal(error,bad);assert.ok(!again);again=true;}
      calls+=Number(asked.asked.place!==undefined)+Number(asked.asked.check!==undefined);assert.ok(calls<=2*2*(runs+1));}
    assert.deepEqual([rows.map(({claim})=>claim.id).sort(),[...worst].every(claim=>alone.get(claim)!>0)],[claims.slice(0,count).map(({id})=>id).filter(claim=>!worst.has(claim)).sort(),true],`${count} arrows, bad: ${spoils}`);
  }
});
test('after no answer at all half of the arrows are asked about, now this half and now the other, and only an answer has anybody noted',async()=>{
  const late=new KnowledgeError('MODEL_CALL_STOPPED','synthetic',504),fail=()=>{throw late;},dust=arrow(4,'缺沙子，拦着东湾码头',['缺沙子','东湾沙场'],{},4),five=arrow(5,'缺水泥，拦着东湾码头',['缺水泥','东湾料场'],{},5),no=()=>false,yes=()=>true,all=({arrows}:PlacesAsked)=>arrows.map(({n})=>line(n,'东湾'));
  const of=(unanswered:'front'|'back',arrows:PlacesToFill['arrows']):PlacesToFill=>({topic,again:false,unanswered,arrows,known:[]}),whole=[cranes,welders,steel,dust,five].map(claim=>at(claim)),noted=(notes:readonly DigestNote[])=>notes.map(({text,detail})=>[text,(detail as {claim:{id:string}}).claim.id]),silent=(...claims:Claim[])=>claims.map(({id})=>['问了，没等到答话',id]);
  for(const [half,asked,others] of [['front',[cranes,welders,steel],[dust,five]],['back',[dust,five],[cranes,welders,steel]]] as const){const fine=placer(all),{rows,notes}=await fine.run(of(half,whole),no,yes);
    assert.deepEqual([fine.asked.place!.arrows.map(({claim})=>claim.id),rows.map(({claim})=>claim.id),noted(notes)],[asked.map(({id})=>id),asked.map(({id})=>id),silent(...others)],half);
    await assert.rejects(placer(fail).run(of(half,whole),no,yes),late,'nobody is noted, for the model may be what is out of order');}
  // Of one arrow there is no other half.
  const only=placer(all);assert.deepEqual([(await only.run(of('back',[at(cranes)]),no,yes)).rows.length,only.asked.place!.arrows.length],[1,1]);await assert.rejects(placer(fail).run(of('back',[at(cranes)]),no,yes),late);
  // One that was noted before is asked about alone, whichever half it is in. That it gets no answer then is held against it, and a model that is out of reach is not.
  const doubted=whole.map((item,index)=>index===3?at(item.claim,{doubted:true}):item);for(const half of ['front','back'] as const){const alone=placer(all),{rows,notes}=await alone.run(of(half,doubted),no,yes);assert.deepEqual([alone.asked.place!.arrows.map(({claim})=>claim.id),rows.length,notes],[[dust.id],1,[]]);
    assert.deepEqual(noted((await placer(fail).run(of(half,doubted),no,yes)).notes),silent(dust));await assert.rejects(placer(fail).run(of(half,doubted),no,no),late);}
  assert.deepEqual(noted((await placer(fail).run({...of('front',doubted),unanswered:null,again:true},no,yes)).notes),silent(dust),'after an answer of no use as well');await assert.rejects(placer(fail).run({...of('front',doubted),unanswered:null},no,yes),late,'but not the first time');
  // An answer that comes and is of no use says something of the half that was asked about.
  assert.deepEqual(noted((await placer(fail).run(of('back',whole),yes,no)).notes),[['整份答话不能用',dust.id],['整份答话不能用',five.id]]);
  // It is the reviewer who does not answer: nobody is noted either.
  await assert.rejects(placer(all,fail).run(of('front',whole),no,yes),late);
});
test('an arrow that no model answers about keeps no other one waiting for good, and a model that is out of order costs none of them their chance',async()=>{
  const names='甲乙丙丁戊己庚',claims=[...names].map((name,index)=>arrow(index+20,`${name}坏了，拦着东湾码头`,[`${name}坏了`,`${name}码头`])),late=new KnowledgeError('MODEL_CALL_STOPPED','synthetic',504);
  /** Each source brings nothing new, asks two times at most and takes its turn at the halves. Until `broken` is over no model answers at all. */
  const work=async(count:number,worst:string|null,broken:number)=>{const rows:Placement[]=[],faulted:Faulted[]=[];let source=1;
    for(;;source++){assert.ok(source<20,'it comes to an end');let unanswered:PlacesToFill['unanswered']=null;
      for(let time=0;time<2;time++){const toFill=placesToFill({topic,claims:claims.slice(0,count),placements:rows,faulted,elsewhere:new Set(),readersOf:()=>['writer'],again:false,unanswered});if(!toFill)return {rows,faulted,sources:source-1};
        assert.equal(toFill.unanswered??null,unanswered);
        try{const done=await placer(({arrows})=>{if(source<=broken||arrows.some(({claim})=>claim.id===worst))throw late;return arrows.map(({n})=>line(n,'东湾'));}).run(toFill,()=>false,()=>true);
          rows.push(...done.rows.map(item=>PlacementSchema.parse({...item,at:'2026-05-21T00:00:00.000Z'})));faulted.push(...done.notes.flatMap(note=>faultedIn(note)??[]));break;}catch(error){assert.equal(error,late);unanswered=source%2?'front':'back';}}}};
  for(const count of [1,2,3,4,7])for(let worst=0;worst<count;worst++){if(count===1)continue;const {rows,faulted}=await work(count,claims[worst]!.id,0);
    assert.deepEqual([rows.map(({claim})=>claim.id).sort(),faulted.filter(({claim})=>claim.id===claims[worst]!.id).length],[claims.slice(0,count).map(({id})=>id).filter(id=>id!==claims[worst]!.id).sort(),2],`${count} arrows, the ${worst+1}. of them bad`);}
  const {rows,faulted,sources}=await work(5,null,6);assert.deepEqual([rows.length,faulted,sources],[5,[],7],'as soon as there are answers again');
});
test('what is to be placed is what came in under the topic or under none and has no row yet, in whichever version, and nothing that fell',()=>{
  const key=({id,version}:Claim)=>`${id}/${version}`,of=(claims:Claim[],placements:Placement[]=[],elsewhere:Claim[]=[],faulted:Faulted[]=[])=>placesToFill({topic,claims,placements,faulted,elsewhere:new Set(elsewhere.map(key)),readersOf:claim=>[claim.id],again:false});
  const found=of([cranes,welders,steel],[],[steel])!;assert.deepEqual([found.topic.id,found.arrows.map(({claim,readers,doubted})=>[claim.id,readers,doubted]),found.known,found.again],[topic.id,[[welders.id,[welders.id],false],[cranes.id,[cranes.id],false]],[],false],'the newest first');
  const again:Claim={...cranes,version:id(400),replaces:{claim:{id:cranes.id,version:cranes.version},why:'more_support'}},changed:Claim={...again,replaces:{...again.replaces!,why:'has_changed'}},old:Claim={...cranes,state:'replaced'};
  for(const [claims,placements,left] of [[[cranes],[row(cranes,'东湾')],0],[[cranes],[row(cranes,null)],0],[[cranes],[row(cranes,'东湾',{wrong:'不对'})],1],[[cranes],[row(cranes,'东湾',{sure:false})],1],[[cranes],[row(cranes,'东湾',{questionId:id(9)})],1],[[old,again],[row(cranes,'东湾')],0],[[old,changed],[row(cranes,'东湾')],1],
    [[{...cranes,state:'withdrawn'},{...welders,state:'needs_review'}],[],0]] as [Claim[],Placement[],number][])assert.equal(of(claims,placements)?.arrows.length??0,left);
  // More support that was found for another topic does not take an arrow away from this one.
  assert.deepEqual([of([old,again],[],[again])?.arrows.length,of([old,again],[],[old,again]),of([old,changed],[],[changed])],[1,null,null]);
  const held=arrow(4,'缺图纸，拦着东湾码头',['缺图纸','东湾会审']),yard=arrow(5,'缺沙子，拦着东湾的一座码头',['缺沙子','东湾一座码头']),waits=arrow(6,'缺水泥，拦着东湾码头',['缺水泥','东湾料场']),known=of([cranes,welders,steel,yard,held,waits],[row(cranes,'东湾',{at:'2026-05-22T00:00:00.000Z'}),row(welders,'白沙'),row(steel,'全部'),row(yard,'东湾一处',{spot:true}),row(held,'西湾一处')])!.known;
  assert.deepEqual(known.map(({where,readers})=>[where,readers]),[['白沙',[welders.id]],['东湾',[cranes.id]]],'one spot is nowhere for the next arrow to land, whether its row has a cell for that or only the words');
});
test('what was turned down, or put down unsure, is asked about once more, after what is new, and with what was said the first time',async()=>{
  const of=(claims:Claim[],placements:Placement[],faulted:Faulted[]=[])=>placesToFill({topic,claims,placements,faulted,elsewhere:new Set(),readersOf:()=>[],again:false})?.arrows.map(({claim,tried})=>[claim.id,tried])??[];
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
  // An answer that was of no use as a whole is counted apart: whatever else was said of the arrow, it is asked about once more, and what it is told is that other thing.
  const spoil=fault(cranes,'整份答话不能用'),left=(rows:Placement[],faults:Faulted[])=>placesToFill({topic,claims:[cranes],placements:rows,faulted:faults,elsewhere:new Set(),readersOf:()=>[],again:false})?.arrows.map(({tried,doubted})=>[tried?.why??null,doubted])??[];
  for(const [rows,faults,told] of [[[],[spoil],'整份答话不能用'],[[no],[spoil],'说的是一处'],[[],[spoil,fault(cranes)],'太长']] as [Placement[],Faulted[],string][])assert.deepEqual(left(rows,faults),[[told,true]]);
  const silent=fault(cranes,'问了，没等到答话');for(const [rows,faults,told] of [[[],[silent],'问了，没等到答话'],[[no],[silent],'说的是一处'],[[],[silent,fault(cranes)],'太长']] as [Placement[],Faulted[],string][])assert.deepEqual(left(rows,faults),[[told,true]]);
  for(const [rows,faults] of [[[],[spoil,spoil]],[[],[silent,silent]],[[],[spoil,silent]],[[no,twice],[spoil]],[[no],[spoil,fault(cranes)]],[[row(cranes,'东湾')],[spoil]]] as [Placement[],Faulted[]][])assert.deepEqual(left(rows,faults),[]);
  // The writer is told, and the reviewer looks at the new line with nothing said before.
  const {asked,run}=placer([line(1,'青石一处')]),tried={said,why:'说的是一处'},{rows}=await run({topic,again:false,arrows:[at(cranes,{tried})],known:[]});
  assert.deepEqual([asked.place!.arrows[0]!.tried,asked.check!.arrows[0]!.tried,rows[0]!.wrong],[tried,null,null]);
});
test('of an answer the lines that fit are used, and one of another shape is none',()=>{
  assert.deepEqual(siftPlaces.place({arrows:[line(1,'东湾'),{...line(2,null),lands:'不'}]}),{value:[line(1,'东湾')],misfits:[{item:'arrow',id:'2',cell:'lands',value:'"不"'}]});
  assert.deepEqual(siftPlaces.checkPlaces({arrows:[{n:1,ok:true,called:true,wrong:null},{n:'二',ok:true,called:true,wrong:null}]}),{value:[{n:1,ok:true,called:true,wrong:null}],misfits:[{item:'arrow',id:'二',cell:'n',value:'"二"'}]});
  for(const raw of [null,[],{lines:[]}])assert.equal(siftPlaces.place(raw),null);
});
