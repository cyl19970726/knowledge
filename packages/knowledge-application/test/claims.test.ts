import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {ClaimSchema,DEFAULT_RULES,StateChangeSchema,countIndependent,type Actor,type Cite,type Claim,type ClaimDraft,type ClaimRef,type CountedSource,type HeardFrom,type Rules,type SourceFeatures} from '@commerce/knowledge-contracts/v2';
import {SYNTHETIC_NOTICE,createDemo} from '@commerce/knowledge-contracts/v2/demo';
import {aliasesOf,createClaimApplication,hiddenClaims,publishClaim,restateClaims,settleClaim,type ClaimLedger,type ClaimMove,type ClaimPort,type ClaimSubmission,type CountableSource,type SourceWant} from '../src/claims.ts';
import type {CapabilityContext} from '../src/sources.ts';

/** Every source, name and number here is synthetic. */
const scope={projectId:'synthetic',spaceId:'synthetic-space'},T0=Date.parse('2026-03-01T00:00:00.000Z'),DAY=86_400_000;
const writer:Actor={principalId:'synthetic-writer',kind:'agent',model:'model-a'},reviewer:Actor={principalId:'synthetic-reviewer',kind:'agent',model:'model-b'};
const uuid=(group:number,index:number)=>`${String(group).padStart(8,'0')}-0000-4000-8000-${String(index).padStart(12,'0')}`;
const code=(value:string,status?:number)=>(error:unknown)=>{const {code:found,status:held}=error as {code?:string;status?:number};assert.equal(found,value,String(error));if(status)assert.equal(held,status);return true;};
const refOf=({id,version}:ClaimRef)=>({id,version}),keyOf=({id,version}:ClaimRef)=>`${id}/${version}`;
const sourceRef=(index:number)=>({...scope,domain:'source' as const,objectId:uuid(1,index),versionId:uuid(2,index),contentDigest:String(index).padStart(64,'0')});
const pageRef=(index:number)=>({...scope,domain:'knowledge' as const,objectId:uuid(3,index),versionId:uuid(4,index),contentDigest:null});
const cite=(index:number,passage=1):Cite=>({sourceRef:sourceRef(index),passage:`p${passage}`});
const own=(name:string):HeardFrom=>({name}),from=(index:number):HeardFrom=>({sourceRef:sourceRef(index)});
function source(index:number,publisher:string|null,heard:(HeardFrom|null)[],kind:SourceFeatures['kind']='original_document'):CountableSource{
  return {ref:sourceRef(index),revoked:false,features:{language:null,publishedAt:'2026-02-01',publisher,fingerprint:String(index).padStart(64,'0'),kind,side:null,mentions:[],by:{}},
    passages:heard.map((heardFrom,at)=>({id:`p${at+1}`,text:`合成的第 ${at+1} 段。`,heardFrom}))};
}
type DraftOver=Partial<ClaimDraft>&{kind?:Claim['kind']};
/** A fact by default; any other kind brings the cells it needs. */
function draftOf(text:string,over:DraftOver={}):ClaimDraft{
  const cells:Partial<Record<Claim['kind'],Partial<ClaimDraft>>>={
    drives:{drives:{from:{name:'合成甲物',pageRef:null},to:{name:'合成乙物',pageRef:null},direction:'pushes',weight:2,statedIn:null}},
    number:{number:{value:50,unit:'%',of:'合成的一半',period:null,howCounted:'逐个数的'}},
    forecast:{forecast:{lookAt:'合成的结果',where:'合成公告',countsAsTrue:'写明已经发生',countsAsFalse:'到期没有写',saidBy:'合成某人',saidOdds:null,ourOdds:null}},
    view:{view:{saidBy:'合成某人',saidIn:cite(1)},supports:[]},explanation:{supports:[]}};
  const kind=over.kind??'fact';
  return {text,kind,times:{happened:null,published:null,learned:'2026-03-01T00:00:00.000Z',due:kind==='forecast'?'2026-12-01':null},supports:[cite(1)],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:writer,
    ...cells[kind],...over};
}
/** The ledger in memory: what the database does, without one. */
function library(sources:CountableSource[],options:{rules?:Rules;aliases?:ReadonlyMap<string,string>;scope?:typeof scope}={}){
  const state={at:T0,claims:[] as {claim:Claim;publishedAt:string}[],changes:[] as (ClaimMove&{at:string})[],asked:[] as SourceWant[],sources,rules:options.rules??DEFAULT_RULES,made:0};
  const ledger=():ClaimLedger=>({claims:state.claims,aliases:options.aliases??new Map(),rules:state.rules,now:new Date(state.at),sources:async want=>{state.asked.push(want);
    const named=new Set(state.sources.filter(item=>want.versions.some(ref=>ref.versionId===item.ref.versionId)||want.publishers.includes(item.features.publisher??'')).map(item=>item.features.fingerprint));
    return state.sources.filter(item=>named.has(item.features.fingerprint));},publishers:[...new Set(state.sources.flatMap(item=>item.features.publisher??[]))]});
  function keep(moves:ClaimMove[]){
    const at=new Date(state.at).toISOString();
    assert.equal(new Set(moves.map(move=>keyOf(move.claim))).size,moves.length,'one row for each claim at one time');
    for(const move of moves){
      ClaimSchema.parse(move.claim);StateChangeSchema.parse({claim:refOf(move.claim),from:move.from,to:move.claim.state,at,because:move.because});state.changes.push({...move,at});
      const held=state.claims.find(item=>keyOf(item.claim)===keyOf(move.claim));assert.equal(held?.claim.state??null,move.from);
      state.claims=held?state.claims.map(item=>item===held?{...item,claim:move.claim}:item):[...state.claims,{claim:move.claim,publishedAt:at}];
    }
    return moves;
  }
  const publish=async(draft:ClaimDraft,extra:Partial<Omit<ClaimSubmission,'draft'>>={})=>{
    const made={id:uuid(5,++state.made),version:uuid(6,state.made)};
    return keep(await publishClaim({draft,searchedAgainst:null,reviewedBy:reviewer,...extra},options.scope??scope,ledger(),made))[0]!.claim;};
  return {state,publish,
    replace:(old:ClaimRef,why:NonNullable<Claim['replacedWhy']>,draft:ClaimDraft,extra?:Partial<Omit<ClaimSubmission,'draft'>>)=>publish({...draft,replaces:{claim:refOf(old),why}},extra),
    settle:(ref:ClaimRef,to:'withdrawn'|'came_true'|'came_false',by=reviewer)=>keep(settleClaim(refOf(ref),to,by,state.claims.map(item=>item.claim)))[0]!.claim,
    restate:async()=>keep(await restateClaims(ledger())),
    now:(ref:ClaimRef)=>state.claims.find(item=>item.claim.version===ref.version)!.claim,
    withdraw(index:number){state.sources=state.sources.map(item=>item.ref.versionId===uuid(2,index)?{...item,revoked:true}:item);}};
}
const two=()=>[source(1,'合成甲',[own('合成甲'),own('合成甲')]),source(2,'合成乙',[own('合成乙'),own('合成乙')]),source(3,'合成丙',[own('合成丙')],'commentary')];
const searched=(...passages:Cite[]):ClaimSubmission['searchedAgainst']=>({queries:['合成的反话'],passages,on:'2026-03-01'});

test('the demo goes through the gate claim by claim and comes out as it is written',async()=>{
  const demo=createDemo(),sources=demo.sources.map((item):CountableSource=>({ref:item.record.ref,revoked:false,features:item.features,passages:item.passages}));
  const book=library(sources,{rules:demo.rules,scope:{projectId:sources[0]!.ref.projectId,spaceId:sources[0]!.ref.spaceId}}),ours=new Map<string,Claim>(),theirs=new Map<string,Claim>();
  const mine=(ref:ClaimRef)=>refOf(ours.get(ref.version)!);
  for(const item of [...demo.claims].sort((a,b)=>Date.parse(a.times.learned)-Date.parse(b.times.learned))){
    const {id:_id,version,independent:_independent,searchedAgainst,confidence:_confidence,state:_state,replacedBy:_by,replacedWhy:_why,reviewedBy,judgedBy:_judged,...draft}=item;
    book.state.at=Date.parse(item.times.learned);
    const claim=await book.publish({...draft,because:draft.because.map(mine),replaces:draft.replaces&&{...draft.replaces,claim:mine(draft.replaces.claim)}},{searchedAgainst,reviewedBy:reviewedBy!});
    ours.set(version,claim);theirs.set(claim.version,item);
  }
  // The one the demo marks by hand, half a year on; nothing but the day brings that about, and no other claim of that age is marked in it.
  const byHand=(claim:Claim)=>claim.text==='鸟来得勤，收成就少一点。';
  const outcome=({independent,confidence,state,replacedWhy}:Claim,next?:string)=>({independent,confidence,state,replacedWhy,next});
  const compare=()=>{for(const {claim} of book.state.claims){const item=theirs.get(claim.version)!;if(!byHand(item))
    assert.deepEqual(outcome(claim,claim.replacedBy?.version),outcome(item,item.replacedBy?mine(item.replacedBy).version:undefined),item.text);}};
  assert.equal(book.state.claims.length,demo.claims.length);compare();
  assert.equal(book.now(mine(demo.claims.find(byHand)!)).state,'standing');
  // Here a new version keeps its id. The demo gives two corrections an id of their own.
  assert.deepEqual(demo.claims.filter(item=>item.replaces&&item.replaces.claim.id!==item.id).map(item=>[item.text,ours.get(item.version)!.id===mine(item.replaces!.claim).id]),
    [['箱子能借，先带来的是新种菜的人。',true],['凑来的钱先花在整修上，能用的屋顶就多了。',true]]);
  const line=(change:{claim:ClaimRef;from:unknown;to:unknown;at:string;because:unknown})=>JSON.stringify([change.claim.version,change.from,change.to,Date.parse(change.at),change.because]);
  const because=(cause:Claim['replaces']|null|{claim:ClaimRef}|{sourceRef:unknown})=>cause&&('claim' in cause?{claim:{version:mine(cause.claim).version}}:cause);
  const expected=demo.changes.filter(change=>change.to!=='needs_review').map(change=>line({...change,claim:mine(change.claim),because:because(change.because)}));
  const actual=book.state.changes.map(change=>line({claim:change.claim,from:change.from,to:change.claim.state,at:change.at,because:change.because&&('claim' in change.because?{claim:{version:change.because.claim.version}}:change.because)}));
  assert.deepEqual(actual.sort(),expected.sort());

  // With an age nobody reaches the demo stands still; by its own rule of 90 days all that was learned before the last round is due.
  book.state.at=Date.parse(demo.now);book.state.rules={...demo.rules,reviewAfterDays:3650};
  assert.deepEqual(await book.restate(),[]);
  book.state.rules=demo.rules;const due=await book.restate();compareDue();
  function compareDue(){
    const old=demo.claims.filter(item=>['standing','contested','needs_review'].includes(item.state)&&Date.parse(demo.now)-Date.parse(item.times.learned)>90*DAY).map(item=>mine(item).version);
    assert.ok(old.length>5);assert.deepEqual(due.map(move=>move.claim.version).sort(),old.sort());
    for(const {claim,because} of due){assert.deepEqual([claim.state,because],['needs_review',null]);assert.equal(claim.confidence,theirs.get(claim.version)!.confidence);}
  }
  assert.deepEqual(await book.restate(),[]);assert.match(SYNTHETIC_NOTICE,/synthetic/);
});

test('the gate names what is wrong, each time with a code of its own',async()=>{
  const book=library([...two(),{...source(4,'合成丁',[own('合成丁')]),revoked:true}]);
  const fact=await book.publish(draftOf('合成事实')),contested=await book.publish(draftOf('合成争议',{opposes:[cite(2)]}));
  const uncounted=await book.publish(draftOf('合成的数',{kind:'number',number:{value:1,unit:'个',of:'合成',period:null,howCounted:null}})),counted=await book.publish(draftOf('合成数过的数',{kind:'number'}));
  const gone=book.settle(await book.publish(draftOf('合成撤下的')),'withdrawn'),before=book.state.claims.length;
  const refused=async(expected:string,status:number,over:DraftOver,extra:Partial<Omit<ClaimSubmission,'draft'>>={})=>{await assert.rejects(book.publish(draftOf('合成的新话',over),extra),code(expected,status),expected);
    assert.equal(book.state.claims.length,before,expected);};
  await refused('CLAIM_SELF_REVIEWED',403,{},{reviewedBy:{...reviewer,principalId:writer.principalId}});
  await refused('CLAIM_PASSAGE_UNKNOWN',422,{supports:[cite(1,9)]});
  await refused('CLAIM_PASSAGE_UNKNOWN',422,{supports:[cite(9)]});
  await refused('CLAIM_PASSAGE_UNKNOWN',422,{supports:[cite(1),{...cite(2),sourceRef:{...sourceRef(2),versionId:uuid(2,1)}}]});
  await refused('CLAIM_PASSAGE_UNKNOWN',422,{opposes:[cite(2,9)]});
  await refused('CLAIM_PASSAGE_UNKNOWN',422,{kind:'view',view:{saidBy:'合成某人',saidIn:cite(1,9)}});
  await refused('CLAIM_PASSAGE_UNKNOWN',422,{supports:[{...cite(1),sourceRef:{...sourceRef(1),domain:'evidence'}}]});
  await refused('CLAIM_PASSAGE_UNKNOWN',422,{},{searchedAgainst:searched(cite(2,9))});
  await refused('SOURCE_DIGEST_MISMATCH',409,{supports:[{...cite(1),sourceRef:{...sourceRef(1),contentDigest:'f'.repeat(64)}}]});
  for(const over of [{supports:[cite(4)]},{opposes:[cite(4)]},{kind:'view' as const,view:{saidBy:'合成某人',saidIn:cite(4)}}])await refused('CLAIM_SOURCE_WITHDRAWN',409,over);
  const elsewhere=[{projectId:'synthetic-other'},{spaceId:'synthetic-other'}];
  for(const other of elsewhere){
    await refused('REF_SCOPE_MISMATCH',403,{supports:[{...cite(1),sourceRef:{...sourceRef(1),...other}}]});
    await refused('REF_SCOPE_MISMATCH',403,{opposes:[{...cite(1),sourceRef:{...sourceRef(1),...other}}]});
    await refused('REF_SCOPE_MISMATCH',403,{kind:'view',view:{saidBy:'合成某人',saidIn:{...cite(1),sourceRef:{...sourceRef(1),...other}}}});
    await refused('REF_SCOPE_MISMATCH',403,{},{searchedAgainst:searched({...cite(1),sourceRef:{...sourceRef(1),...other}})});
    await refused('REF_SCOPE_MISMATCH',403,{angles:[{...pageRef(1),...other}]});
    const drives=draftOf('',{kind:'drives'}).drives!;
    for(const end of ['from','to'] as const)await refused('REF_SCOPE_MISMATCH',403,{kind:'drives',supports:[cite(1),cite(2)],drives:{...drives,[end]:{...drives[end],pageRef:{...pageRef(1),...other}}}});
  }
  await refused('CLAIM_BASIS_UNKNOWN',422,{because:[{id:fact.id,version:uuid(6,99)}]});
  await refused('CLAIM_BASIS_UNKNOWN',422,{because:[{id:contested.id,version:fact.version}]});
  await refused('CLAIM_BASIS_NOT_IN_FORCE',409,{because:[refOf(fact),refOf(gone)]});
  await refused('CLAIM_BASIS_NOT_COUNTED',422,{because:[refOf(uncounted)]});
  await refused('CLAIM_DRIVE_UNBACKED',422,{kind:'drives'});
  await refused('CLAIM_DRIVE_UNBACKED',422,{kind:'drives',supports:[cite(1),cite(1,2)]});
  // The same drafts, mended.
  for(const [over,extra] of [[{supports:[cite(1),cite(2,2)],angles:[pageRef(1)]},{searchedAgainst:searched(cite(3))}],[{kind:'explanation',because:[fact,contested,counted].map(refOf)}],[{supports:[{...cite(1),sourceRef:{...sourceRef(1),contentDigest:null}}]}],
    [{kind:'drives',supports:[cite(1),cite(2)]}],[{kind:'drives',drives:{...draftOf('',{kind:'drives'}).drives!,statedIn:[cite(1)]}}],[{kind:'drives',drives:{...draftOf('',{kind:'drives'}).drives!,direction:'moves_together'}}],
    [{},{searchedAgainst:searched(cite(4))}]] as [DraftOver,Partial<Omit<ClaimSubmission,'draft'>>?][])await book.publish(draftOf('合成的新话',over),extra);
  assert.equal(book.state.claims.length,before+7,'and what was only searched may have been taken back since');
});

test('nothing new leans on a claim that is being looked at again, was replaced, or has come true',async()=>{
  const book=library(two()),lean=(on:ClaimRef)=>book.publish(draftOf('合成推论',{kind:'explanation',because:[refOf(on)]}));
  const first=await book.publish(draftOf('合成事实')),above=await lean(first),forecast=await book.publish(draftOf('合成预测',{kind:'forecast',because:[refOf(above)]}));
  book.settle(forecast,'came_true');await assert.rejects(lean(forecast),code('CLAIM_BASIS_NOT_IN_FORCE',409));
  const second=await book.replace(first,'more_support',draftOf('合成事实',{supports:[cite(1),cite(2)]}));
  await assert.rejects(lean(first),code('CLAIM_BASIS_NOT_IN_FORCE',409),'its newer version is the one to name');
  book.settle(second,'withdrawn');assert.equal(book.now(above).state,'needs_review');
  await assert.rejects(lean(above),code('CLAIM_BASIS_NOT_IN_FORCE',409));
});

test('a new version keeps the id and the kind, follows only a version that nobody replaced, and says why truthfully',async()=>{
  const book=library(two()),words=(over:DraftOver={})=>draftOf('合成事实',{supports:[cite(1),cite(2)],opposes:[cite(3)],...over});
  const first=await book.publish(words());
  const refused=async(why:NonNullable<Claim['replacedWhy']>,draft:ClaimDraft,expected:string,status=422)=>assert.rejects(book.replace(first,why,draft),code(expected,status),`${why}: ${expected}`);
  await assert.rejects(book.replace({id:first.id,version:uuid(6,99)},'was_wrong',words({text:'改了'})),code('CLAIM_REPLACED_UNKNOWN',422));
  await refused('has_changed',words({kind:'view',view:{saidBy:'合成某人',saidIn:cite(1)},text:'改了'}),'CLAIM_REPLACED_KIND');
  for(const over of [{text:'改了'},{scope:'另一处'},{supports:[cite(1)]},{opposes:[]},{opposes:[cite(3),cite(1,2)]}])await refused('more_support',words(over),'CLAIM_NOT_MORE_SUPPORT');
  for(const over of [{},{text:'改了',opposes:[cite(3),cite(1,2)]},{supports:[cite(1)],opposes:[cite(3),cite(1,2)]},{opposes:[cite(1,2)]}])await refused('more_opposition',words(over),'CLAIM_NOT_MORE_OPPOSITION');
  for(const why of ['was_wrong','has_changed'] as const)for(const over of [{},{supports:[cite(1),cite(2),cite(2,2)]},{opposes:[cite(3),cite(1,2)]},{supports:[cite(1)]},{opposes:[]}])
    await refused(why,words(over),'CLAIM_WORDS_UNCHANGED');
  assert.equal(book.state.claims.length,1);

  const second=await book.replace(first,'more_support',words({supports:[cite(1),cite(2),cite(2,2)]}));
  assert.deepEqual([second.id===first.id,second.version===first.version,second.state],[true,false,'contested']);
  const old=book.now(first);assert.deepEqual([old.state,old.replacedBy,old.replacedWhy],['replaced',refOf(second),'more_support']);
  assert.deepEqual({...old,state:first.state,replacedBy:null,replacedWhy:null},first,'nothing else about the old one moves');
  assert.deepEqual(book.state.changes.slice(-2).map(change=>[change.claim.version,change.from,change.claim.state,change.because]),
    [[second.version,null,'contested',{sourceRef:sourceRef(3)}],[first.version,'contested','replaced',{claim:refOf(second)}]]);
  await refused('was_wrong',words({text:'改了'}),'CLAIM_ALREADY_REPLACED',409);
  const third=await book.replace(second,'more_opposition',words({supports:[cite(1),cite(2),cite(2,2)],opposes:[cite(3),cite(1,2)]}));
  const fourth=await book.replace(third,'has_changed',words({text:'合成事实变了',opposes:[]}));
  assert.deepEqual([fourth.id,fourth.state,book.now(third).replacedWhy],[first.id,'standing','has_changed']);
  // One that is over keeps its state when another follows, so there is a row but no change of state.
  book.settle(fourth,'withdrawn');const fifth=await book.replace(fourth,'was_wrong',words({text:'合成事实重来'})),row=book.state.changes.at(-1)!;
  assert.deepEqual([book.now(fourth).state,book.now(fourth).replacedBy,row.from,row.claim.state],['withdrawn',refOf(fifth),'withdrawn','withdrawn']);
  await assert.rejects(book.replace(fourth,'was_wrong',words({text:'再来'})),code('CLAIM_ALREADY_REPLACED',409));
});

test('when something falls, everything that leans on it is marked, each with the nearest cause',async()=>{
  for(const fall of ['was_wrong','has_changed','more_opposition','withdrawn','came_false'] as const){
    const book=library(two()),base=await book.publish(draftOf('合成底'));
    const forecast=await book.publish(draftOf('合成预测',{kind:'forecast',because:[refOf(base)]})),bottom=fall==='came_false'?forecast:base;
    const middle=await book.publish(draftOf('合成中',{kind:'explanation',because:[refOf(bottom)]})),aside=await book.publish(draftOf('合成旁',{supports:[cite(2)]}));
    const top=await book.publish(draftOf('合成顶',{kind:'explanation',because:[aside,middle].map(refOf)})),contested=await book.publish(draftOf('合成争议',{supports:[cite(2)],opposes:[cite(3)],because:[refOf(top)]}));
    const count=book.state.changes.length;book.state.at+=DAY;
    if(fall==='withdrawn'||fall==='came_false')book.settle(bottom,fall);
    else await book.replace(bottom,fall,draftOf(fall==='more_opposition'?'合成底':'合成底改',fall==='more_opposition'?{opposes:[cite(3)]}:{}));
    assert.deepEqual([middle,top,contested,aside].map(item=>book.now(item).state),['needs_review','needs_review','needs_review','standing'],fall);
    const marked=book.state.changes.slice(count).filter(change=>change.claim.state==='needs_review');
    assert.deepEqual(marked.filter(change=>change.claim.version!==forecast.version).map(change=>[change.claim.version,change.from,change.because]),
      [[middle.version,'standing',{claim:refOf(bottom)}],[top.version,'standing',{claim:refOf(middle)}],[contested.version,'contested',{claim:refOf(top)}]],fall);
    assert.equal(new Set(book.state.changes.slice(count).map(change=>change.at)).size,1);
    assert.deepEqual(await book.restate(),[],`${fall}: working it out again finds the same`);
  }
});

test('what is already marked is not marked twice, and what came true still holds up what leans on it',async()=>{
  const book=library(two()),bases=[await book.publish(draftOf('合成底一')),await book.publish(draftOf('合成底二'))],right=await book.publish(draftOf('合成预测',{kind:'forecast',because:[refOf(bases[0]!)]}));
  const top=await book.publish(draftOf('合成顶',{kind:'explanation',because:[right,...bases].map(refOf)}));book.settle(right,'came_true');
  book.settle(bases[1]!,'withdrawn');assert.deepEqual([book.now(top).state,book.state.changes.at(-1)!.because],['needs_review',{claim:refOf(bases[1]!)}]);
  const count=book.state.changes.length;book.settle(bases[0]!,'withdrawn');assert.equal(book.state.changes.length,count+1);
  assert.deepEqual(await book.restate(),[]);
});

test('more support leaves the claims above alone, and what they lean on is judged by the newest version that says the same',async()=>{
  const book=library(two()),first=await book.publish(draftOf('合成底')),top=await book.publish(draftOf('合成顶',{kind:'explanation',because:[refOf(first)]}));
  assert.deepEqual([top.independent,top.confidence],[1,'medium']);
  const second=await book.replace(first,'more_support',draftOf('合成底',{supports:[cite(1),cite(2)]}),{searchedAgainst:searched()});
  assert.deepEqual([book.now(top).state,second.confidence],['standing','high']);
  assert.deepEqual((await book.restate()).map(({claim,from,because})=>[claim.version,claim.independent,claim.confidence,from,claim.state,because]),[[top.version,2,'medium','standing','standing',null]],'its count grows, its state does not move');
  const third=await book.replace(second,'was_wrong',draftOf('合成底改'));
  assert.deepEqual([book.now(top).state,book.state.changes.at(-1)!.because],['needs_review',{claim:refOf(second)}],'found through version 1, though it was version 2 that fell');
  assert.equal(book.now(third).state,'standing');
});

test('a claim cannot rest on the very one it replaces',async()=>{
  const book=library(two()),base=await book.publish(draftOf('合成底')),first=await book.publish(draftOf('合成解释',{kind:'explanation',because:[refOf(base)]})),above=await book.publish(draftOf('合成推论',{kind:'explanation',because:[refOf(first)]}));
  for(const because of [[first],[base,above]])await assert.rejects(book.replace(first,'was_wrong',draftOf('合成解释改',{kind:'explanation',because:because.map(refOf)})),code('CLAIM_LEANS_ON_REPLACED',422));
  assert.equal(book.now(above).state,'standing','a refusal leaves no trace');
  assert.equal((await book.replace(first,'was_wrong',draftOf('合成解释改',{kind:'explanation',because:[refOf(base)]}))).state,'standing');
});

test('explanations and forecasts count all the way down, everything else only its own passages',async()=>{
  const book=library([...two(),source(5,'合成戊',[own('合成戊')])]);
  const bottom=await book.publish(draftOf('合成底',{supports:[cite(1)],opposes:[cite(5)]})),middle=await book.publish(draftOf('合成中',{supports:[cite(2)],because:[refOf(bottom)]}));
  const top=await book.publish(draftOf('合成顶',{kind:'explanation',supports:[cite(3)],because:[refOf(middle)]})),forecast=await book.publish(draftOf('合成预测',{kind:'forecast',supports:[],because:[refOf(top)]}));
  const view=await book.publish(draftOf('合成看法',{kind:'view',because:[refOf(top)]}));
  assert.deepEqual([bottom,middle,top,forecast,view].map(item=>[item.independent,item.confidence]),[[1,'medium'],[1,'medium'],[3,'medium'],[3,null],[0,null]]);
});

test('an explanation is never surer than the weakest claim under it, and age and the search for the opposite count',async()=>{
  const book=library(two()),sure=(text:string,over:DraftOver={},found=searched())=>book.publish(draftOf(text,{supports:[cite(1),cite(2)],...over}),{searchedAgainst:found});
  const strong=await sure('合成强'),unsearched=await sure('合成没查',{},null),weak=await book.publish(draftOf('合成弱',{supports:[cite(3)]})),view=await book.publish(draftOf('合成看法',{kind:'view'}));
  assert.deepEqual([strong,unsearched,weak,view].map(item=>item.confidence),['high','medium','low',null]);
  const over=(...on:Claim[]):DraftOver=>({kind:'explanation',because:on.map(refOf)});
  const top=await sure('合成顶',over(strong));
  assert.deepEqual([top.confidence,(await sure('合成顶二',over(strong,unsearched))).confidence,(await sure('合成顶三',over(strong,weak))).confidence,(await sure('合成顶四',over(strong,view))).confidence],['high','medium','low','low']);
  assert.equal((await sure('合成争议',{opposes:[cite(3)]})).confidence,'high','noted opposition moves nothing');
  book.state.at+=DEFAULT_RULES.reviewAfterDays*DAY+1;const late=await sure('合成后来的',over(strong));
  assert.equal(late.confidence,'medium','what it leans on is weighed as of today, not as it was written down');
  await book.restate();assert.deepEqual([strong,top,late].map(item=>book.now(item).confidence),['medium','medium','medium']);
});

test('hearsay is fetched hop by hop, by pointer, by name and by page, and each thing is asked for once',async()=>{
  const page=pageRef(1),aliases=aliasesOf([{objectId:page.objectId,names:['合成丙','合成丙社']}]);
  const chain=[source(1,'合成甲',[from(2)],'report'),source(2,'合成乙',[own('合成丙')],'report'),source(3,'合成丙社',[{sourceRef:sourceRef(4)}],'report'),source(4,'合成丁',[own('合成丁')]),source(5,'合成戊',[{pageRef:page}],'report'),source(6,'合成己',[own('合成己')])];
  const book=library(chain,{aliases});
  const claim=await book.publish(draftOf('合成事实',{supports:[cite(1),cite(4),cite(5)]}));
  assert.deepEqual([claim.independent,claim.confidence],[1,'medium'],'three passages, and all of them are the fourth speaker');
  const versions=book.state.asked.flatMap(want=>want.versions.map(ref=>ref.versionId)),publishers=book.state.asked.flatMap(want=>[...want.publishers]);
  assert.deepEqual([versions.sort(),publishers.sort()],[[1,2,4,5].map(index=>uuid(2,index)),['合成丁','合成丙社']],'only names that somebody here published under');
  assert.equal((await library(chain).publish(draftOf('合成事实',{supports:[cite(1),cite(4),cite(5)]}))).independent,3,'without the page a name and a page are two, and neither leads on');
  assert.deepEqual([...aliasesOf([{objectId:'a',names:['一','同名','一']},{objectId:'b',names:['二','同名']}])],[['一','a'],['二','b']],'a name of two pages leads to neither');
  assert.deepEqual([...aliasesOf([{objectId:'a',names:['Synthetic  Ship','ＳＹＮＴＨＥＴＩＣ ship']}])],[['synthetic ship','a']],'one name, however it is written');
  // A source that passes on several others leads to none of them, but each of them may be who it was.
  const several=library([source(1,'合成甲',[from(2)],'report'),source(2,'合成乙',[own('合成丙'),own('合成丁'),own('合成戊')],'report'),...['合成丙','合成丁','合成戊'].map((name,at)=>source(at+3,name,[own(name)]))]);
  assert.equal((await several.publish(draftOf('合成事实',{supports:[cite(1),cite(3)]}))).independent,1,'it may well have been the third, who is counted');
  assert.deepEqual(several.state.asked.flatMap(want=>[...want.publishers]).sort(),['合成丁','合成丙','合成戊']);
  // But one of two may be whoever it was copied from, and that shows only once the original is here.
  const {features}=source(2,'合成乙',[],'report'),copied=library([source(1,'合成甲',[from(2)],'report'),{...source(2,'合成乙',[own('合成乙'),own('合成丙'),own('合成丁')]),features:{...features,fingerprint:source(3,'',[]).features.fingerprint}},
    {...source(3,'合成丙',[own('合成丙')]),features:{...source(3,'合成丙',[]).features,publishedAt:'2026-01-01'}},source(4,'合成丁',[own('合成丁')])]);
  assert.equal((await copied.publish(draftOf('合成事实',{supports:[cite(1),cite(4)]}))).independent,1);
  // Words that a copy also claims are not certainly anybody's, so the second is followed on, and so is the third, who may be the fourth.
  const same={...source(2,'',[]).features,publisher:'合成丙'},claimed=library([source(1,'合成甲',[own('合成乙')],'report'),source(2,'合成乙',[own('合成乙')]),{...source(3,'合成丙',[own('合成丙')]),features:same},
    source(4,'合成丙',[own('合成丁')],'report'),source(5,'合成丁',[own('合成丁')])]);
  assert.equal((await claimed.publish(draftOf('合成事实',{supports:[cite(1),cite(5)]}))).independent,1);
  const ring=library([source(1,'合成甲',[from(2)],'report'),source(2,'合成乙',[own('合成甲')],'report')]);
  assert.equal((await ring.publish(draftOf('合成事实',{supports:[cite(1),cite(2)]}))).independent,1,'a ring comes to an end');
});

test('a claim counts the same whatever else is on the ledger',async()=>{
  // Source 2 has the text of source 1, is older and still unsorted. Only the other claim cites it, but it counts for both from the start.
  const {features}=source(2,'合成乙',[],'unknown'),copy={...source(2,'合成乙',[own('合成乙')]),features:{...features,fingerprint:source(1,'',[]).features.fingerprint,publishedAt:'2026-01-01'}};
  const book=library([source(1,'合成甲',[own('合成甲')]),copy]);
  const claim=await book.publish(draftOf('合成事实'));assert.deepEqual([claim.independent,claim.confidence],[1,'low'],'two who both call one text their own');
  await book.publish(draftOf('合成别的',{supports:[cite(2)]}));assert.deepEqual(await book.restate(),[]);
});

test('what is gathered for a claim is all that the count needs, whatever the library looks like',async()=>{
  let seed=7;const pick=(below:number)=>Math.floor((seed=(seed*48271)%2147483647)/2147483647*below);
  const page=pageRef(1),names=['合成甲','Synthetic Ship','SYNTHETIC  ship','合成丙','合成丁','合成页名'],aliases=aliasesOf([{objectId:page.objectId,names:['合成页名','合成丙']}]),seen=new Set<number>();
  for(let round=0;round<4000;round+=1){
    const size=2+pick(5),heard=():HeardFrom|null=>[()=>null,()=>own(names[pick(names.length)]!),()=>own(names[pick(names.length)]!),()=>from(1+pick(size+1)),()=>({pageRef:page})][pick(5)]!();
    const sources=Array.from({length:size},(_,at)=>{const made=source(at+1,pick(6)?names[pick(names.length)]!:null,Array.from({length:1+pick(3)},heard),pick(2)?'original_document':'report'),text=pick(3);
      return {...made,revoked:!pick(9),features:{...made.features,fingerprint:String(pick(3)?at+10:text).padStart(64,'0')},passages:made.passages.map(item=>pick(6)?item:{...item,text:'合成的另一种切法。'})};});
    const open=sources.flatMap((item,at)=>item.revoked?[]:[at+1]);if(!open.length)continue;
    const cites=[...new Map(Array.from({length:1+pick(4)},()=>{const at=open[pick(open.length)]!;return cite(at,1+pick(sources[at-1]!.passages.length));}).map(item=>[JSON.stringify(item),item])).values()];
    const all=sources.filter(item=>!item.revoked).map(({ref,features,passages})=>({record:{ref},features,passages}) as unknown as CountedSource);
    const {independent}=await library(sources,{aliases}).publish(draftOf('合成事实',{supports:cites})),expected=countIndependent(cites,all,aliases);
    assert.equal(independent,expected.independent,JSON.stringify({cites,sources}));seen.add(independent);
  }
  assert.ok([1,2,3].every(count=>seen.has(count)));
});

test('a claim keeps its words when a source behind it was taken back, and says it has less behind it',async()=>{
  const book=library([...two(),source(5,'合成戊',[own('合成戊')])]),words=(...supports:Cite[])=>draftOf('合成事实',{supports});
  const first=await book.publish(words(cite(1),cite(2),cite(5))),above=await book.publish(draftOf('合成顶',{kind:'explanation',because:[refOf(first)]}));
  const refused=(draft:ClaimDraft)=>assert.rejects(book.replace(first,'less_support',draft),code('CLAIM_NOT_LESS_SUPPORT',422));
  await refused(words(cite(1),cite(5)));book.withdraw(2);await book.restate();assert.equal(book.now(first).state,'needs_review');
  for(const draft of [words(cite(1)),words(cite(1),cite(5),cite(1,2)),{...words(cite(1),cite(5)),text:'改了'},draftOf('合成事实',{supports:[cite(1),cite(5)],opposes:[cite(3)]})])await refused(draft);
  const second=await book.replace(first,'less_support',words(cite(1),cite(5)));
  assert.deepEqual([second.id,second.state,second.independent,book.now(first).state,book.now(first).replacedWhy],[first.id,'standing',2,'replaced','less_support']);
  assert.deepEqual([book.now(above).state,book.state.changes.at(-1)!.because],['needs_review',{claim:refOf(first)}],'whoever leaned on it looks again');
});

test('a source that was taken back stops counting, and its claims are looked at again but never removed',async()=>{
  const book=library([...two(),source(5,'合成戊',[from(3)],'report')]);
  const both=await book.publish(draftOf('合成两份',{supports:[cite(1),cite(2)]})),one=await book.publish(draftOf('合成一份',{supports:[cite(2)]})),against=await book.publish(draftOf('合成反对',{opposes:[cite(2)]}));
  const view=await book.publish(draftOf('合成看法',{kind:'view',view:{saidBy:'合成某人',saidIn:cite(2)}})),above=await book.publish(draftOf('合成顶',{kind:'explanation',because:[refOf(one)]})),told=await book.publish(draftOf('合成转述',{supports:[cite(5)]}));
  assert.equal(told.confidence,'low');
  book.withdraw(2);const moves=await book.restate();
  assert.deepEqual([both,one,against,view,above].map(item=>{const now=book.now(item);return [now.state,now.independent,now.confidence];}),
    [['needs_review',1,'medium'],['needs_review',0,'low'],['contested',1,'medium'],['needs_review',0,null],['standing',0,'low']]);
  assert.deepEqual(moves.map(({claim,because})=>[claim.version,because]),[[both.version,{sourceRef:sourceRef(2)}],[one.version,{sourceRef:sourceRef(2)}],[view.version,{sourceRef:sourceRef(2)}],[above.version,null]]);
  assert.deepEqual([book.state.claims.length,await book.restate()],[6,[]]);
  book.withdraw(3);assert.deepEqual((await book.restate()).map(move=>move.claim.version),[],'a pointer to it now leads nowhere, which still counts one');
  assert.deepEqual([book.now(told).independent,book.now(told).state],[1,'standing']);
});

test('hearsay does not pass through a source that was taken back',async()=>{
  // Two ways to the fourth speaker: a pointer to the report in between, and the name of whoever wrote it.
  const book=library([source(1,'合成甲',[from(3)],'report'),source(2,'合成乙',[own('合成丙')],'report'),source(3,'合成丙',[own('合成丁')],'report'),source(4,'合成丁',[own('合成丁')])]);
  const claims=[await book.publish(draftOf('合成指着',{supports:[cite(1),cite(4)]})),await book.publish(draftOf('合成点名',{supports:[cite(2),cite(4)]}))];
  assert.deepEqual(claims.map(item=>item.independent),[1,1]);
  book.withdraw(3);await book.restate();assert.deepEqual(claims.map(item=>{const {independent,state}=book.now(item);return [independent,state];}),[[2,'standing'],[2,'standing']]);
});

test('a count stops at the ceiling of the contract',async()=>{
  const book=library(Array.from({length:1100},(_,index)=>source(index+1,`合成 ${index+1}`,[own(`合成 ${index+1}`)]))),parts:Claim[]=[];
  for(let at=1;at<=1100;at+=50)parts.push(await book.publish(draftOf(`合成底 ${at}`,{supports:Array.from({length:50},(_,index)=>cite(at+index))})));
  assert.deepEqual([parts[0]!.independent,(await book.publish(draftOf('合成顶',{kind:'explanation',because:parts.map(refOf)}))).independent],[50,1000]);
});

test('after enough days without anybody looking a claim is due, and publishing it again is looking',async()=>{
  const book=library(two()),rules={...DEFAULT_RULES,reviewAfterDays:30};book.state.rules=rules;
  const plain=await book.publish(draftOf('合成事实')),contested=await book.publish(draftOf('合成争议',{opposes:[cite(2)]})),above=await book.publish(draftOf('合成顶',{kind:'explanation',because:[refOf(plain)]}));
  const over=book.settle(await book.publish(draftOf('合成撤下')),'withdrawn'),forecast=await book.publish(draftOf('合成预测',{kind:'forecast',because:[refOf(plain)],times:{...draftOf('').times,due:'2026-03-02'}}));
  book.state.at=T0+20*DAY;assert.deepEqual(await book.restate(),[],'a forecast past its day waits for a judge');
  const late=await book.publish(draftOf('合成晚来的'));
  book.state.at=T0+30*DAY;assert.deepEqual(await book.restate(),[],'on the day itself it still stands');
  book.state.at+=1;const due=await book.restate();
  assert.deepEqual(due.map(({claim,from,because})=>[claim.version,from,claim.state,because]),[plain,contested,above,forecast].map(item=>[item.version,item.state,'needs_review',null]));
  assert.deepEqual([await book.restate(),book.now(late).state,book.now(over).state],[[],'standing','withdrawn']);
  const again=await book.replace(plain,'more_support',draftOf('合成事实'));assert.deepEqual([again.state,await book.restate()],['standing',[]]);
  book.state.rules={...rules,reviewAfterDays:90};
  assert.deepEqual((await book.restate()).map(({claim,from})=>[claim.version,from,claim.state]),[[contested.version,'needs_review','contested'],[above.version,'needs_review','standing'],[forecast.version,'needs_review','standing']],'the state follows from the rules, whichever they are now');
});

test('better features change the numbers and nothing else, and what is over keeps the numbers it had',async()=>{
  const plain=source(1,'合成甲',[null],'unknown'),book=library([plain]);
  const claim=await book.publish(draftOf('合成事实')),old=await book.publish(draftOf('合成旧话')),next=await book.replace(old,'was_wrong',draftOf('合成新话')),over=await book.publish(draftOf('合成撤下')),above=await book.publish(draftOf('合成顶',{kind:'explanation',because:[refOf(over)]}));book.settle(over,'withdrawn');
  assert.deepEqual([claim.independent,claim.confidence],[1,'low']);
  book.state.sources=[source(1,'合成甲',[own('合成甲')])];
  assert.deepEqual((await book.restate()).map(({claim:item,from,because})=>[item.version,item.confidence,from,item.state,because]),[claim,next].map(item=>[item.version,'medium','standing','standing',null]));
  assert.deepEqual([old,over].map(item=>[book.now(item).confidence,book.now(item).state]),[['low','replaced'],['low','withdrawn']]);
  assert.deepEqual([book.now(above).confidence,await book.restate()],['low',[]],'and so do those that lean on it');
});

test('only a forecast comes true or false, never by the word of whoever proposed it, and only once',async()=>{
  const book=library(two()),base=await book.publish(draftOf('合成底')),make=(text:string)=>book.publish(draftOf(text,{kind:'forecast',because:[refOf(base)]}));
  const first=await make('合成预测一'),second=await make('合成预测二'),third=await make('合成预测三'),above=await book.publish(draftOf('合成顶',{kind:'explanation',because:[refOf(first)]}));
  assert.throws(()=>book.settle({id:first.id,version:uuid(6,99)},'withdrawn'),code('CLAIM_UNKNOWN',404));
  for(const to of ['came_true','came_false'] as const){
    assert.throws(()=>book.settle(base,to),code('CLAIM_NOT_A_FORECAST',422));
    assert.throws(()=>book.settle(first,to,{...reviewer,principalId:writer.principalId}),code('CLAIM_SELF_JUDGED',403));
  }
  const right=book.settle(first,'came_true');assert.deepEqual([right.state,right.judgedBy,book.now(above).state],['came_true',reviewer,'standing']);
  assert.deepEqual([book.settle(second,'came_false').judgedBy,book.settle(third,'withdrawn',writer).judgedBy],[reviewer,null],'anyone may withdraw, and that is no judgement');
  for(const ref of [first,second,third])for(const to of ['withdrawn','came_false'] as const)assert.throws(()=>book.settle(ref,to),code('CLAIM_SETTLED',409));
  const old=await book.publish(draftOf('合成旧话'));await book.replace(old,'was_wrong',draftOf('合成新话'));assert.throws(()=>book.settle(old,'withdrawn'),code('CLAIM_SETTLED',409));
  assert.deepEqual(book.state.changes.filter(change=>['came_true','came_false','withdrawn'].includes(change.claim.state)).map(change=>change.because),[null,null,null]);
  assert.deepEqual(await book.restate(),[]);
});

test('a reader gets nothing of a claim with a passage they may not read, nor of what is built on it',()=>{
  const claim=(id:string,sources:string[],...because:string[])=>({id,version:'1',sources,because:because.map(on=>({id:on,version:'1'}))});
  const claims=[claim('open',['a']),claim('closed',['a','b']),claim('above',[],'open','closed'),claim('top',['a'],'above'),claim('aside',[],'open')];
  assert.deepEqual([...hiddenClaims(claims,new Set(['a']))],['closed/1','above/1','top/1']);
  assert.deepEqual([[...hiddenClaims(claims,new Set(['a','b']))],hiddenClaims(claims,new Set()).size],[[],5]);
});

test('reading needs its own action and the purpose one came in with; a malformed draft never reaches the ledger',async()=>{
  const seen:unknown[]=[],port=new Proxy({},{get:(_target,name)=>async(...args:unknown[])=>{seen.push([name,args.length]);return [name,...args];}}) as ClaimPort;
  const rules={...DEFAULT_RULES,reviewAfterDays:7},{claims,changes,internal}=createClaimApplication({port,rules});
  const context=(...actions:string[]):CapabilityContext=>({scope,principal:{id:'synthetic',clientInstallationId:'synthetic',projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:['exploration_reading','exam']},purpose:'exam',authorization:{actions,adapterIds:[],rightsPolicyIds:[]}});
  for(const read of [claims,changes]){
    await assert.rejects(read(context('questions:read'),{purpose:'exam',limit:5}),code('CAPABILITY_FORBIDDEN',403));
    await assert.rejects(read(context('claims:read'),{purpose:'exploration_reading',limit:5}),code('PURPOSE_MISMATCH',403));
    await read(context('claims:read'),{purpose:'exam',limit:5});
  }
  const submission:ClaimSubmission={draft:draftOf('合成事实'),searchedAgainst:null,reviewedBy:reviewer};
  for(const bad of [{...submission,draft:{...submission.draft,supports:[]}},{...submission,draft:{...submission.draft,state:'standing'}},{...submission,searchedAgainst:{}},{...submission,reviewedBy:null}])
    await assert.rejects(internal.publish(context(),bad as ClaimSubmission),code('CLAIM_DRAFT_INVALID',422));
  assert.deepEqual(seen,[['claims',2],['changes',2]]);
  assert.deepEqual((await internal.publish(context(),submission) as unknown as unknown[]).slice(2),[submission,rules]);
  assert.deepEqual((await internal.restate(context()) as unknown as unknown[]).at(-1),rules);
  await assert.rejects(internal.settle(context(),{id:randomUUID(),version:randomUUID()},'withdrawn',{} as Actor));
});
