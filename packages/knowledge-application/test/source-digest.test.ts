import test from 'node:test';
import assert from 'node:assert/strict';
import type {Claim,ClaimDraft,Source} from '@commerce/knowledge-contracts/v2';
import {CALLS_PER_PART,createSourceDigest,partsOf,type ClaimModels} from '../src/source-digest.ts';
import type {ProposedClaim,Proposal,Reading,Verdict} from '../src/claim-writing.ts';
import type {FeatureProposal} from '../src/source-features.ts';
import type {CapabilityContext} from '../src/sources.ts';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,now=new Date('2026-07-05T08:00:00.000Z');
const source=(index:number,texts:string[],publisher='合成周刊'):Source=>({title:`合成 ${index}`,passages:texts.map((text,at)=>({id:`p${at+1}`,text,heardFrom:null,leanedOnBy:[]})),
  record:{ref:{projectId:'synthetic',spaceId:'synthetic',domain:'source',objectId:id(index),versionId:id(index+100),contentDigest:null}} as unknown as Source['record'],
  features:{publisher,publishedAt:'2026-05-02',language:'zh',fingerprint:'0'.repeat(64),kind:'unknown',side:null,mentions:[],by:{}}});
const writer:CapabilityContext={scope:{projectId:'synthetic',spaceId:'synthetic'},purpose:'exploration_reading',authorization:{actions:[],adapterIds:[],rightsPolicyIds:[]},
  principal:{id:'writer',clientInstallationId:'writer',projectId:'synthetic',spaceIds:['synthetic'],purposes:['exploration_reading'],actor:{kind:'agent',model:'claude-haiku-5-5'}}};
const reviewer={principalId:'reviewer',kind:'agent' as const,model:'claude-sonnet-5-6'};
const PORT=source(1,['因为三号吊机坏了，青石港西码头停了两天。','新吊机要等两年才到货。','港务局说，青石港去年改名叫新港。']);
const reading:Reading={kind:'report',side:'卖广告',mentions:['青石港','不在里面'],passages:[{id:'p1',heardFrom:'合成周刊'},{id:'p2',heardFrom:'编出来的人'},{id:'p3',heardFrom:'港务局'},{id:'p9',heardFrom:'港务局'}],
  renamed:[{name:'新港',was:'青石港',passage:'p3'},{name:'新港',was:'旧港',passage:'p3'}]};
const fact=(over:Partial<ProposedClaim>={}):ProposedClaim=>({id:'n1',text:'新吊机要等两年',kind:'fact',scope:null,happened:null,due:null,supports:['S1 p2'],opposes:[],because:[],old:null,drives:null,number:null,forecast:null,view:null,...over});
const explained=(over:Partial<ProposedClaim>={})=>fact({id:'n2',text:'扩建要等吊机',kind:'explanation',supports:[],because:['n1'],...over});
const says=(claimId:string,over:Partial<Verdict>={}):Verdict=>({claimId:claimId as Verdict['claimId'],verdict:'pass',arrow:'not_an_arrow',arrowQuote:null,mustFix:[],minor:[],missedOpposes:[],lookedAt:['S1 p2'],...over});
const flawed=(claimId:string,quote='要等两年')=>says(claimId,{verdict:'fix',mustFix:[{what:'日子',at:'S1 p2',quote,changeTo:'改'}]});

/** The library as a few arrays, and models that say what they are told to, in turn. */
function library(script:{proposal:Partial<Proposal>;mended?:Partial<Proposal>;reviews?:((ids:string[])=>Verdict[])[];same?:'yes'|'no'|'unknown'},held:{sources?:Source[];claims?:Claim[];uncut?:number;closed?:Source[]}={}){
  const calls:string[]=[],asked:Record<string,any>={},features:FeatureProposal[]=[],renamed:unknown[]=[],all=[PORT,...held.sources??[]],empty={claims:[],unknowns:[],commandPassages:[]};
  const models:ClaimModels={
    async read(input){calls.push('read');asked.read=input;return reading;},async propose(input){calls.push('propose');asked.propose=input;return {...empty,...script.proposal};},
    async mend(input){calls.push('mend');asked.mend=input;return {...empty,...script.mended};},
    async compare(input){calls.push('compare');asked.compare=input;return {howCountedA:'甲',howCountedB:'乙',same:script.same??'yes',differsIn:[]};},
    async review(input){const turn=calls.filter(name=>name==='review').length,ids=input.claims.map(claim=>claim.id);calls.push('review');(asked.review??=[]).push(input);return (script.reviews?.[turn]??(names=>names.map(name=>says(name))))(ids);},
  };
  const digest=createSourceDigest({standing:async()=>held.claims??[],mayShare:item=>!held.closed?.some(shut=>shut.record.ref.objectId===item.record.ref.objectId),rename:async(_context,names)=>{renamed.push(...names);},
    features:{async propose(_context,_ref,proposal){features.push(proposal);return {features:PORT.features,kept:[]};},
      async readSource(_context,ref,only){const found=all.find(item=>item.record.ref.objectId===ref.objectId);return found?{...found,passages:found.passages.filter(item=>!only||only.includes(item.id))}:null;}},
    // Two passages are alike here when they share any two signs in a row.
    passages:{async search(_context,query,limit=10){const pairs=[...query].map((_,at)=>query.slice(at,at+2)).filter(pair=>pair.length===2);
      const hits=all.flatMap(item=>item.passages.map(({id:passage,text})=>({sourceRef:item.record.ref,title:item.title,passage,text,score:pairs.filter(pair=>text.includes(pair)).length}))).filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score);
      return {hits:hits.slice(0,limit),uncut:held.uncut??0,termsDropped:false};}}});
  const run=(over:{first?:boolean;questions?:string[]}={})=>digest({writer,reviewer,models,source:PORT,part:PORT.passages,first:true,questions:[],now,operation:'synthetic',...over});
  return {run,calls,asked,features,renamed};
}
const kinds=(notes:{kind:string}[])=>notes.map(note=>note.kind);
const stored=(draft:ClaimDraft,index:number,over:Partial<Claim>={})=>({...draft,id:id(index),version:id(index+100),independent:1,searchedAgainst:null,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over}) as Claim;

test('a source is read, written about and checked in three calls, and only what stands comes out',async()=>{
  const {run,calls,asked,features,renamed}=library({proposal:{claims:[explained(),fact()],unknowns:['吊机哪天到？'],commandPassages:['S1 p3']}}),{submissions,notes,unknowns}=await run({questions:['扩建卡在哪？']});
  assert.deepEqual(calls,['read','propose','review']);assert.deepEqual([asked.propose.main,asked.propose.questions,unknowns],['S1',['扩建卡在哪？'],['吊机哪天到？']]);
  assert.deepEqual(submissions.map(item=>[item.id,item.draft.text,item.reviewedBy]),[['n1','新吊机要等两年',reviewer],['n2','扩建要等吊机',reviewer]],'what is leaned on comes first');
  assert.deepEqual(submissions[1]!.draft.because,[submissions[0]!.made]);assert.deepEqual(submissions[0]!.draft.proposedBy,{principalId:'writer',kind:'agent',model:'claude-haiku-5-5'});
  assert.deepEqual(submissions[0]!.searchedAgainst,{queries:['新吊机要等两年'],passages:[{sourceRef:PORT.record.ref,passage:'p1'}],on:'2026-07-05'},'its own passage is not a find');
  assert.deepEqual(features,[{model:'claude-haiku-5-5',features:{kind:'report',side:'卖广告',mentions:[{name:'青石港',pageRef:null}]},
    heardFrom:[{passage:'p1',heardFrom:{name:'合成周刊'}},{passage:'p2',heardFrom:null},{passage:'p3',heardFrom:{name:'港务局'}}]}],'a speaker or a thing that the source never names is not taken');
  assert.deepEqual(renamed,[{name:'新港',was:'青石港',cite:{sourceRef:PORT.record.ref,passage:'p3'}}]);
  assert.deepEqual(kinds(notes),['not_in_source','not_in_source','commands_in_source']);
  await run({first:false});assert.deepEqual(features[1]!.features,{},'the later parts of a long source do not say again what kind it is');
});
test('the reviewer sees the passages with their neighbours, and nothing of who wrote it',async()=>{
  const {run,asked}=library({proposal:{claims:[fact()]}});await run();
  const [{claims,show}]=asked.review;assert.deepEqual([show,claims[0].supports,claims[0].id],[['S1 p1','S1 p2','S1 p3'],['S1 p2'],'n1']);
  assert.deepEqual(Object.keys(claims[0]).sort(),['because','draft','found','id','old','opposes','supports']);
});
test('a verdict whose quotes are not there is asked for once more, and then it is for a person',async()=>{
  const once=library({proposal:{claims:[fact()]},reviews:[ids=>ids.map(name=>flawed(name,'要等三年'))]}),passed=await once.run();
  assert.deepEqual(once.calls,['read','propose','review','review']);assert.equal(passed.submissions.length,1);
  assert.equal(passed.notes.filter(note=>note.kind==='void_finding').length,1);
  const twice=library({proposal:{claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})]},reviews:[ids=>[flawed(ids[0]!,'要等三年'),says('n3')],ids=>ids.map(name=>flawed(name,'要等三年'))]}),left=await twice.run();
  assert.deepEqual(twice.asked.review.map((item:any)=>item.claims.map((claim:any)=>claim.id)),[['n1','n3'],['n1']],'only the one that nobody has checked yet');
  assert.deepEqual([left.submissions.map(item=>item.id),kinds(left.notes).filter(kind=>kind==='needs_person'),twice.calls.includes('mend')],[['n3'],['needs_person'],false],'the writer never hears of it');
});
test('what has to be mended goes back once, with the words that stand, and is checked again as new',async()=>{
  const mend=library({proposal:{claims:[fact(),explained(),fact({id:'n3',supports:['S1 p7']})]},mended:{claims:[fact({text:'新吊机还要等两年'}),fact({id:'n4'})]},reviews:[ids=>ids.map(name=>name==='n1'?{...flawed('n1'),mustFix:[...flawed('n1').mustFix,...flawed('n1','编的话').mustFix]}:says(name))]}),result=await mend.run();
  assert.deepEqual(mend.calls,['read','propose','review','mend','review']);
  assert.deepEqual(mend.asked.mend.claims.map((item:any)=>[item.claim.id,item.problems.map((problem:any)=>problem.quote)]),[['n3',[null]],['n1',['要等两年']]],'the finding that did not stand is not passed on');
  assert.deepEqual(mend.asked.review[1].claims.map((claim:any)=>claim.id),['n1','n2'],'what leans on changed words is looked at again');
  assert.deepEqual(result.submissions.map(item=>item.draft.text),['新吊机还要等两年','扩建要等吊机']);assert.deepEqual(result.submissions[1]!.draft.because,[result.submissions[0]!.made]);
  assert.deepEqual(kinds(result.notes).filter(kind=>kind==='dropped'),['dropped'],'n3 was given up, and n4 was not asked for');

  const stubborn=library({proposal:{claims:[fact(),explained()]},mended:{claims:[fact()]},reviews:[ids=>[flawed('n1'),says('n2')],ids=>[flawed('n1'),...ids.includes('n2')?[says('n2')]:[]]]}),none=await stubborn.run();
  assert.deepEqual([none.submissions,stubborn.calls.filter(name=>name==='mend').length],[[],1],'once, not for ever; and what leaned on it goes with it');
});
test('what speaks against a claim is found in both, and the old one is written again with it',async()=>{
  const other=source(2,['海关说新吊机要等一年就到。'],'海关'),old=stored({text:'新吊机等一年就到',kind:'fact',times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:other.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,
    proposedBy:{principalId:'writer',kind:'agent',model:'claude-haiku-5-5'}},31);
  const found=library({proposal:{claims:[fact()]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'要等一年就到',claim:'C1'}]})]]},{sources:[other],claims:[old]}),{submissions}=await found.run();
  assert.deepEqual(found.asked.propose.desk.claims().map((item:any)=>[item.label,item.claim.id]),[['C1',old.id]]);
  assert.deepEqual(submissions.map(item=>[item.id,item.draft.opposes,item.draft.replaces?.why??null]),[['n1',old.supports,null],['C1',[{sourceRef:PORT.record.ref,passage:'p2'}],'more_opposition']]);
  assert.deepEqual([submissions[1]!.made.id,submissions[1]!.draft.replaces!.claim],[old.id,{id:old.id,version:old.version}]);assert.equal(found.calls.includes('compare'),false);

  const amount=(value:number)=>({value,unit:'年',of:'新吊机到货',period:null,howCounted:null}),count=fact({kind:'number',number:amount(2),old:{claim:'C1',how:'against'}});
  for(const [same,opposes] of [['yes',1],['unknown',1],['no',0]] as const){
    const numbers=library({proposal:{claims:[count]},same},{sources:[other],claims:[{...old,kind:'number',number:amount(1)}]}),result=await numbers.run();
    assert.deepEqual([result.submissions.map(item=>item.draft.opposes.length),numbers.calls.at(-1)],[opposes?[1,1]:[0],'compare'],`counted the same way: ${same}`);
  }
  const shut=library({proposal:{claims:[fact()]}},{sources:[other],claims:[old],closed:[other]});await shut.run();
  assert.deepEqual([shut.asked.propose.desk.claims(),shut.asked.propose.desk.sources().length,shut.asked.review[0].claims[0].found],[[],1,['S1 p1']],'a source that may not be shared stays out, and so do the claims on it');
});
test('the writer is told the claims that rest nearby and what leans on them, and the reviewer sees what all of it rests on',async()=>{
  const other=source(2,['海关说新吊机要等一年就到。','别的话。','不相干。'],'海关'),far=source(3,['毫不沾边'],'远处'),by={principalId:'writer',kind:'agent' as const,model:'claude-haiku-5-5'},times={happened:null,published:null,learned:'2026-05-20T08:00:00.000Z',due:null};
  const on=(item:Source,passage:string,index:number,over:Partial<Claim>={})=>stored({text:`旧 ${index}`,kind:'fact',times,supports:[{sourceRef:item.record.ref,passage}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},index,over);
  const near=on(other,'p1',31),upper=on(other,'p3',32,{kind:'explanation',supports:[],because:[{id:near.id,version:near.version}]}),shaky=on(other,'p1',33,{state:'needs_review'}),away=on(far,'p1',34);
  const {run,asked}=library({proposal:{claims:[explained({id:'n2',text:'另有说法',because:['C1']})]}},{sources:[other,far],claims:[away,near,upper,shaky]});await run();
  assert.deepEqual(asked.propose.desk.claims().map((item:any)=>item.claim.text),['旧 31','旧 32'],'nothing new may lean on a claim that has to be looked at again');
  assert.ok(asked.review[0].show.includes('S2 p1'),'the passage under the claim it leans on');assert.deepEqual(asked.review[0].claims[0].because,['C1']);
  const looked=library({proposal:{claims:[fact({text:'毫不沾边'})]}},{sources:[far]});await looked.run();assert.deepEqual([looked.asked.review[0].claims[0].found,looked.asked.review[0].show.includes('S2 p1')],[['S2 p1'],true]);
});
test('the same claim from one more source is a new version of it; without anything new it is nothing',async()=>{
  const other=source(2,['海关也说新吊机要等两年。'],'海关'),words={text:'新吊机要等两年',kind:'fact' as const,times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:{principalId:'writer',kind:'agent' as const,model:'claude-haiku-5-5'}};
  const old=stored({...words,supports:[{sourceRef:other.record.ref,passage:'p1'}]},31),same=fact({old:{claim:'C1',how:'same'}});
  const more=await library({proposal:{claims:[same]}},{sources:[other],claims:[old]}).run();
  assert.deepEqual([more.submissions[0]!.draft.replaces!.why,more.submissions[0]!.draft.supports.length,more.submissions[0]!.made.id],['more_support',2,old.id]);
  const both=await library({proposal:{claims:[same]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S1 p1',quote:'三号吊机坏了',claim:null}]})]]},{sources:[other],claims:[old]}).run();
  assert.equal(both.submissions[0]!.draft.replaces!.why,'more_opposition','with something against it as well');
  const known=library({proposal:{claims:[same]}},{sources:[other],claims:[{...old,supports:[...old.supports,{sourceRef:PORT.record.ref,passage:'p2'}]}]}),nothing=await known.run();
  assert.deepEqual([nothing.submissions,known.calls],[[],['read','propose']]);
});
test('nobody checks their own words, nobody claims to have searched what is not cut yet, and the cost of one part is bounded',async()=>{
  const digest=library({proposal:{claims:[fact()]}},{uncut:1});assert.equal((await digest.run()).submissions[0]!.searchedAgainst,null);
  const own=createSourceDigest({} as never);
  await assert.rejects(own({writer,reviewer:{...reviewer,principalId:'writer'},models:{} as ClaimModels,source:PORT,part:PORT.passages,first:true,questions:[],now,operation:'x'}),{code:'CLAIM_SELF_REVIEWED'});
  await assert.rejects(own({writer:{...writer,principal:{...writer.principal,actor:{kind:'human',model:null}}},reviewer,models:{} as ClaimModels,source:PORT,part:PORT.passages,first:true,questions:[],now,operation:'x'}),{code:'LIBRARY_WRITER_UNNAMED'});
  const crowd=library({proposal:{claims:Array.from({length:12},(_,index)=>fact({id:`n${index+1}`}))}}),many=await crowd.run();assert.deepEqual([many.submissions.length,kinds(many.notes).includes('too_many')],[8,true]);

  const other=source(2,['海关说新吊机要等一年就到。'],'海关'),old=stored({text:'一年',kind:'number',number:{value:1,unit:'年',of:'新吊机到货',period:null,howCounted:null},times:{happened:null,published:null,learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:other.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:reviewer},31);
  const count=fact({kind:'number',number:{value:2,unit:'年',of:'新吊机到货',period:null,howCounted:null},old:{claim:'C1',how:'against'}}),void_=(ids:string[])=>ids.map(name=>flawed(name,'编的话'));
  const worst=library({proposal:{claims:[count]},mended:{claims:[count]},reviews:[void_,ids=>ids.map(name=>flawed(name)),void_]},{sources:[other],claims:[old]});await worst.run();
  assert.equal(worst.calls.length,CALLS_PER_PART,worst.calls.join(' '));
});
test('a long source is cut into parts between passages',()=>{
  const texts=(...sizes:number[])=>sizes.map(size=>({text:'长'.repeat(size)}));
  assert.deepEqual(partsOf(texts(4,4,4),8).map(part=>part.length),[2,1]);assert.deepEqual(partsOf(texts(20,1),8).map(part=>part.length),[1,1],'one that is too long goes alone');
  assert.deepEqual(partsOf([],8),[]);
});
