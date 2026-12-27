import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_RULES,type Claim,type DriverMap,type Placement,type Question} from '@commerce/knowledge-contracts/v2';
import {createDemo} from '@commerce/knowledge-contracts/v2/demo';
import type {KnowledgeError} from '@commerce/knowledge-core/types';
import {createMapReader,mapFrom,type MapHistory,type Stood} from '../src/driver-map.ts';
import type {CapabilityContext} from '../src/sources.ts';
import {seededRandom} from '../../../scripts/runtime/test-random.ts';

/** Every name and claim here is synthetic. */
const demo=createDemo(),topicId=demo.question.id,HOUR=3_600_000,T0=Date.parse('2026-03-02T08:00:00.000Z');
const at=(hours:number)=>new Date(T0+hours*HOUR).toISOString();
const ended=(round:number,from:number,to:number|null)=>({round,startedAt:at(from),endedAt:to===null?null:at(to)});
const template=demo.claims.find(claim=>claim.kind==='drives'&&claim.state==='standing')!,uuid=(group:number,index:number)=>`${String(group).padStart(8,'0')}-0000-4000-9000-${String(index).padStart(12,'0')}`;
const topic:Question={...demo.question,pageRef:null,about:[{name:'合成的题',pageRef:null}]};
/** `from` pushes the topic, or whatever `to` names. */
const arrow=(index:number,from:string,change:Partial<Claim>={},to='合成的题'):Claim=>({...template,id:uuid(3,index),version:uuid(4,index),replaces:null,state:'standing',drives:{from:{name:from,pageRef:null},to:{name:to,pageRef:null},direction:'pushes',weight:2,statedIn:null},...change});
const stood=<T>(hours:number,value:T):Stood<T>=>({at:at(hours),value});
const read=(history:Partial<MapHistory>,asOf:number|null=null,now=100)=>mapFrom({rounds:[],claims:[],places:[],elsewhere:new Set(),questions:[stood(0,topic)],...history},{questionId:topicId,asOf:asOf===null?null:at(asOf),now:at(now),staleBasis:'hide'});
/** Says that the arrow lands on `where`. */
const placed=(hours:number,{id,version}:Claim,where:string,change:Partial<Placement>={}):Stood<Placement>=>stood(hours,{claim:{id,version},questionId:topicId,lands:true,where,spot:false,called:null,what:'合成的事',cause:'合成的缘故',sure:true,by:{principalId:'writer',kind:'agent',model:'small'},reviewedBy:{principalId:'reviewer',kind:'agent',model:'large'},wrong:null,at:at(hours),...change});
const things=(map:ReturnType<typeof read>)=>map!.nodes.slice(1).map(node=>node.name).sort(),stops=(map:ReturnType<typeof read>)=>map!.goBackTo.map(stop=>[(Date.parse(stop.asOf)-T0)/HOUR,stop.round]);

test('read row by row, the ledgers of the demo give the very maps the demo shows after each of its rounds',()=>{
  const claims:Stood<Claim>[]=[],questions:Stood<Question>[]=[],places=demo.moments.at(-1)!.placements.map(value=>({at:value.at,value}));
  demo.moments.forEach((moment,index)=>{
    const before=demo.moments[index-1],moved=<T extends {id:string}>(now:readonly T[],then:readonly T[]|undefined)=>now.filter(item=>!then?.some(old=>JSON.stringify(old)===JSON.stringify(item))).map(value=>({at:moment.asOf,value}));
    // A moment lists what is in force. Whatever has left it was replaced.
    for(const claim of before?.claims??[])if(!moment.claims.some(item=>item.version===claim.version))claims.push({at:moment.asOf,value:{...claim,state:'replaced'}});
    claims.push(...moved(moment.claims,before?.claims));questions.push(...moved(moment.questions,before?.questions));
  });
  const history={rounds:demo.rounds,claims,places,elsewhere:new Set<string>(),questions},options={questionId:topicId,now:demo.now,staleBasis:demo.rules.staleBasis};
  const utc=(map:DriverMap)=>({...map,goBackTo:map.goBackTo.map(stop=>({...stop,asOf:new Date(stop.asOf).toISOString()}))});
  for(const {asOf,map} of [{asOf:null,map:demo.map},...demo.moments])assert.deepEqual(utc(mapFrom(history,{...options,asOf})!),utc(map),`as of ${asOf}`);
});

test('each round that ended gives one look, one that changed nothing is not offered, and going back shows what stood then',()=>{
  const first=arrow(1,'合成甲'),second=arrow(2,'合成乙'),history={rounds:[ended(1,1,2),ended(2,3,4),ended(3,5,6)],
    claims:[stood(1.5,first),stood(3.5,{...first,independent:first.independent+1}),stood(5.5,second),stood(5.6,{...first,state:'withdrawn' as const})]};
  const now=read(history);
  assert.deepEqual([now!.round,now!.asOf,things(now),stops(now)],[3,at(100),['合成乙'],[[2,1],[6,3]]]);
  assert.deepEqual(now!.nodes.filter(node=>node.changed).map(node=>node.name),['合成乙'],'against what the round before saw');
  const then=read(history,4);assert.deepEqual([then!.round,things(then),stops(then),then!.nodes.some(node=>node.changed)],[2,['合成甲'],[[2,1]],false]);
  assert.deepEqual([things(read(history,2)),things(read(history,1.4)),read(history,0.5)!.round],[['合成甲'],[],0]);
});

test('what came after the last round is a moment too, dated by its own last change, so asking twice gives the same ones',()=>{
  const claims=[stood(1.5,arrow(1,'合成甲')),stood(3,arrow(1,'合成甲',{state:'needs_review'}))],done={rounds:[ended(1,1,2)],claims};
  assert.deepEqual(stops(read(done)),[[2,1],[3,1]]);assert.deepEqual(read(done,null,200)!.goBackTo,read(done)!.goBackTo);
  assert.deepEqual([things(read(done)),read(done)!.underReview,things(read(done,2.9))],[[],1,['合成甲']]);
  // A round that is still going on has no look of its own yet.
  const going={rounds:[ended(1,1,2),ended(2,4,null)],claims:[...claims,stood(5,arrow(2,'合成乙'))]};
  assert.deepEqual([read(going)!.round,stops(read(going)),read(going)!.nodes.filter(node=>node.changed).length],[2,[[2,1],[5,2]],1]);
  assert.deepEqual(stops(read({...going,claims})),[[2,1],[3,1]],'nothing in it so far, but what came between the two shows, and the second had not opened by then');
  assert.deepEqual(stops(read({rounds:[ended(1,1,2)],claims:claims.slice(0,1)})),[[2,1]],'nothing came after');
  const gap:Question={...topic,id:uuid(6,8),text:'合成的缺口',from:'unknown',state:'waiting',about:[{name:'合成的题',pageRef:null}]},both={...done,questions:[stood(0,topic),stood(3.5,gap)]};
  assert.deepEqual([stops(read(both)),things(read(both,3.5))],[[[2,1],[3.5,1]],['合成的缺口']],'the last of all changes, so that going back shows this very map');
});

test('one moment belongs to the round that ended in it, also when the next one opens in the same breath',()=>{
  const history={rounds:[ended(1,1,2),ended(2,2,4),ended(3,4,null)],claims:[stood(1.5,arrow(1,'合成甲')),stood(3,arrow(2,'合成乙')),stood(5,arrow(3,'合成丙'))]};
  assert.deepEqual([1,2,2.5,4,4.5].map(moment=>read(history,moment)!.round),[1,1,2,2,3]);assert.equal(read({rounds:[ended(1,1,2),ended(2,3,null)]},3)!.round,2,'only when the two fall together');assert.equal(read(history)!.round,3);
  assert.deepEqual(stops(read(history)),[[2,1],[4,2],[5,3]]);
  for(const [moment,round] of stops(read(history)))assert.equal(read(history,moment!)!.round,round,'going back lands in the round that was named');
  assert.deepEqual(read(history,4)!.nodes.filter(node=>node.changed).map(node=>node.name),['合成乙']);
  assert.equal(read({rounds:[ended(1,1,1),ended(2,1,1)]},null,1)!.round,2,'without a moment it is the latest round, whatever the clock says');
});

test('whatever happens when, every moment that is offered leads back to the map and the round it was offered with',t=>{
  const seen={offered:0,between:0,first:0,shared:0,placed:0};
  for(let seed=1;seed<=1_500;seed++){
    const {next}=seededRandom(seed),rounds:MapHistory['rounds'][number][]=[],claims:Stood<Claim>[]=[],places:Stood<Placement>[]=[];let hour=next(3);
    for(let round=1;round<=1+next(4);round++){const from=hour+next(3),to=from+1+next(2);rounds.push(ended(round,from,to));hour=to;}
    if(!next(3))rounds.push(ended(rounds.length+1,hour+next(3),null));
    for(let index=0;index<1+next(6);index++)claims.push(stood(next(hour+4),arrow(next(3),`合成${'甲乙丙'[next(3)]}`,next(3)?{}:{state:'needs_review'},next(4)?'合成的题':'合成的别处')));
    for(let index=0,moment=0;index<next(5);index++)places.push(placed(moment+=next(4),arrow(next(3),''),['合成东','合成西','全部'][next(3)]!,next(3)?{}:{wrong:'不对'}));
    const until=next(2)?null:next(hour+5),shown=read({rounds,claims,places},until),offered=stops(shown);
    for(const [index,[moment,round]] of offered.entries()){
      const back=read({rounds,claims,places},moment!)!,why=`seed ${seed}: back to hour ${moment}`;seen.offered++;if(back.nodes.some(node=>node.kind==='place'))seen.placed++;
      assert.equal(back.round,round,why);if(index===offered.length-1)assert.deepEqual([things(back),back.underReview],[things(shown),shown!.underReview],why);
      if(!round)seen.first++;else if(Date.parse(rounds[round!-1]!.endedAt??at(999))<Date.parse(at(moment!)))seen.between++;
      if(rounds.some(item=>item.round===round!+1&&item.startedAt===at(moment!)))seen.shared++;}
  }
  t.diagnostic(JSON.stringify(seen));assert.ok(Object.values(seen).every(count=>count>50),'every kind of moment was among them');
});

test('two arrows of other names meet at the place they were said to land on, from the moment somebody said so',()=>{
  const cranes=arrow(1,'合成的吊机坏了',{},'合成的东湾码头装船能力'),welders=arrow(2,'合成的焊工返乡',{},'合成的东湾新泊位开工时间'),steel=arrow(3,'合成的新码头用钢',{},'合成的钢价'),claims=[stood(1.5,cranes),stood(3.5,welders),stood(3.5,steel)];
  const rounds=[ended(1,1,2),ended(2,3,5)],places=[placed(1.6,cranes,'东湾'),placed(4,welders,'东湾'),placed(4,steel,'东湾',{lands:false,where:null,what:null})],history={rounds,claims,places},now=read(history)!;
  const shape=(map:ReturnType<typeof read>)=>map!.nodes.slice(1).map(({id,layer,kind,partOf})=>[id,layer,kind,partOf]);
  assert.deepEqual(shape(now),[['place:东湾',1,'place',`question:${topicId}`],['name:合成的吊机坏了',2,'thing',null],['name:合成的焊工返乡',2,'thing',null]]);assert.deepEqual(now.unplaced,[]);
  assert.deepEqual([now.edges.map(edge=>[edge.to,edge.what,edge.changed]),now.nodes.filter(node=>node.changed).map(node=>node.name)],[[['place:东湾','合成的事',false],['place:东湾','合成的事',true]],['合成的焊工返乡']]);
  // What came in for another topic is none of its loose ends, at any moment.
  const loose=[cranes,welders,steel].map(({id,version})=>`${id}/${version}`),left=(asOf:number|null,...elsewhere:string[])=>read({...history,places:[],elsewhere:new Set(elsewhere)},asOf)!.unplaced.length;assert.deepEqual([left(null),left(null,loose[2]!),left(3.9,loose[0]!),left(null,...loose)],[3,2,2,0]);
  // Going back leaves out what was said later, and says which arrows hung nowhere then.
  assert.deepEqual([shape(read(history,3.9)),read(history,3.9)!.unplaced.length,shape(read(history,1.55)),stops(now)],[shape(read({rounds,claims:claims.slice(0,1),places:places.slice(0,1)})),2,[],[[2,1],[5,2]]]);
  // A person comes before a model, whichever wrote first. A row about another topic is none here.
  const person={by:{principalId:'person',kind:'human' as const,model:null},reviewedBy:null},where=(...more:Stood<Placement>[])=>read({...history,places:[...places,...more]})!.nodes.filter(node=>node.kind==='place').map(node=>node.name).sort();
  assert.deepEqual([where(placed(6,cranes,'西湾',person),placed(7,cranes,'北湾')),where(placed(6,cranes,'西湾')),where(placed(6,cranes,'西湾',{wrong:'不对'})),where(placed(6,cranes,'西湾',{questionId:uuid(6,7)}))],[['东湾','西湾'],['东湾','西湾'],['东湾'],['东湾']]);
  assert.deepEqual(stops(read({...history,places:[...places,placed(6,cranes,'西湾')]})),[[2,1],[5,2],[6,2]],'and it is a moment of its own when it comes after the last round');
});

test('of several rows about one thing the last one written counts, also when a clock was set back',()=>{
  const claim=arrow(1,'合成甲'),open:Question={...topic,id:uuid(6,9),text:'合成的缺口',from:'unknown',state:'waiting',about:[{name:'合成甲',pageRef:null}]};
  const history={claims:[stood(1,claim)],questions:[stood(0,topic),stood(6,open),stood(5,{...open,state:'answered' as const})]};
  assert.deepEqual([things(read(history)),things(read(history,5.5)),things(read({...history,questions:history.questions.slice(0,2)}))],[['合成甲'],['合成甲'],['合成甲','合成的缺口'].sort()]);
  assert.deepEqual(things(read({claims:[stood(6,arrow(2,'合成乙')),stood(5,claim)]},5.5)),['合成甲'],'one that was written later may be dated earlier');
});

test('a topic has no map before it was asked, and rounds that ended before that are no moments of it',()=>{
  const history={rounds:[ended(1,1,2),ended(2,5,6)],claims:[stood(1.5,arrow(1,'合成甲'))],questions:[stood(3,topic)]};
  assert.equal(read(history,2.5),null);assert.deepEqual([things(read(history)),stops(read(history))],[['合成甲'],[[6,2]]]);
  assert.deepEqual(stops(read(history,4)),[[3,1]]);
});

test('the map is for whoever may read both lists, and a question that is not there says so',async()=>{
  const purpose='exploration_reading',scope={projectId:'synthetic',spaceId:'synthetic'},asked:unknown[]=[];
  const context=(...actions:string[])=>({scope,purpose,principal:{id:'a',projectId:'synthetic',spaceIds:['synthetic'],purposes:[purpose]},authorization:{actions,adapterIds:[],rightsPolicyIds:[]}}) as unknown as CapabilityContext;
  const history:MapHistory={rounds:[],places:[],elsewhere:new Set(),claims:[stood(1,arrow(1,'合成甲',{state:'needs_review'}))],questions:[stood(0,topic)]};
  const port={history:async(_:unknown,request:unknown)=>{asked.push(request);return history;}},reader=createMapReader({port,now:()=>new Date(at(9))}),both=context('claims:read','questions:read');
  for(const some of [context('claims:read'),context('questions:read'),context('rounds:read')])await assert.rejects(reader(some,{questionId:topicId}),(error:KnowledgeError)=>error.status===403);
  assert.deepEqual(asked,[]);
  const map=await reader(both,{questionId:topicId});assert.deepEqual([map.asOf,map.round,map.underReview,map.nodes.map(node=>node.pageRef)],[at(9),0,1,[null]]);
  assert.equal((await reader(both,{questionId:topicId,asOf:at(2)})).asOf,at(2));assert.deepEqual(asked,[{questionId:topicId},{questionId:topicId,asOf:at(2)}]);
  await assert.rejects(reader(both,{questionId:uuid(6,99)}),(error:KnowledgeError)=>error.status===404&&error.code==='QUESTION_UNKNOWN');
  const marked=await createMapReader({port,rules:{...DEFAULT_RULES,staleBasis:'mark'}})(both,{questionId:topicId});assert.deepEqual([things(marked),marked.nodes[1]!.pageRef],[['合成甲'],null],'no page is made up');
});
