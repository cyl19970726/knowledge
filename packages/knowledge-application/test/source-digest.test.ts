import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_RULES,type Claim,type Source} from '@commerce/knowledge-contracts/v2';
import {claimFingerprint,publishClaims,type CountableSource,type WrittenClaim} from '../src/claims.ts';
import {CALLS_PER_PART,CALLS_TO_PLACE,createSourceDigest,partsOf,type Answer,type ClaimForReview,type ClaimModels,type NamedSubmission} from '../src/source-digest.ts';
import {checkedAs,sentenceOf,type Comparison,type Misfit,type ProposedClaim,type Proposal,type Reading,type Verdict} from '../src/claim-writing.ts';
import type {FeatureProposal} from '../src/source-features.ts';
import type {AskedFor} from '../src/questions.ts';
import {MAX_QUERY_CHARS} from '../src/source-reading.ts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {CapabilityContext} from '../src/sources.ts';
import {seededRandom} from '../../../scripts/runtime/test-random.ts';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,now=new Date('2026-07-05T08:00:00.000Z');
const source=(index:number,texts:string[],publisher='合成周刊'):Source=>({title:`合成 ${index}`,passages:texts.map((text,at)=>({id:`p${at+1}`,text,heardFrom:null,leanedOnBy:[]})),
  record:{ref:{projectId:'synthetic',spaceId:'synthetic',domain:'source',objectId:id(index),versionId:id(index+100),contentDigest:null}} as unknown as Source['record'],
  features:{publisher,publishedAt:'2026-05-02',language:'zh',fingerprint:'0'.repeat(64),kind:'unknown',side:null,mentions:[],by:{}}});
const writer:CapabilityContext={scope:{projectId:'synthetic',spaceId:'synthetic'},purpose:'exploration_reading',authorization:{actions:[],adapterIds:[],rightsPolicyIds:[]},
  principal:{id:'writer',clientInstallationId:'writer',projectId:'synthetic',spaceIds:['synthetic'],purposes:['exploration_reading'],actor:{kind:'agent',model:'claude-sonnet-5-6'}}};
const HAIKU='claude-haiku-5-5',SONNET='claude-sonnet-5-6',reviewer={principalId:'reviewer',kind:'agent' as const,model:HAIKU},by={principalId:'writer',kind:'agent' as const,model:SONNET};
const PORT=source(1,['因为三号吊机坏了，青石港西码头停了两天。','新吊机要等两年才到货。','港务局说，青石港去年改名叫新港。']);
const reading:Reading={kind:'report',side:'卖广告',mentions:['青石港','不在里面'],passages:[{id:'p1',heardFrom:'合成周刊'},{id:'p2',heardFrom:'编出来的人'},{id:'p3',heardFrom:'港务局'},{id:'p9',heardFrom:'港务局'}],
  renamed:[{name:'新港',was:'青石港',passage:'p3'},{name:'新港',was:'旧港',passage:'p3'}]};
const fact=(over:Partial<ProposedClaim>={}):ProposedClaim=>({id:'n1',text:'新吊机要等两年',kind:'fact',scope:null,happened:null,due:null,supports:['S1 p2'],opposes:[],because:[],old:null,drives:null,number:null,forecast:null,view:null,...over});
const explained=(over:Partial<ProposedClaim>={})=>fact({id:'n2',text:'扩建要等吊机',kind:'explanation',supports:[],because:['n1'],...over});
const says=(claimId:string,over:Partial<Verdict>={}):Verdict=>({claimId:claimId as Verdict['claimId'],verdict:'pass',arrow:'not_an_arrow',arrowQuote:null,mustFix:[],minor:[],missedOpposes:[],numbers:[],lookedAt:['S1 p2'],...over});
const drive=(over:Partial<ProposedClaim>={}):ProposedClaim=>fact({id:'n5',text:'三号吊机坏了，拦着西码头两天',kind:'drives',supports:['S1 p1'],drives:{from:'三号吊机坏了',to:'西码头开工',direction:'holds_back',weight:2,statedIn:['S1 p1']},...over});
const stated=(claimId:string,over:Partial<Verdict>={})=>says(claimId,{arrow:'stated',arrowQuote:{at:'S1 p1',quote:'因为三号吊机坏了'},lookedAt:['S1 p1'],...over});
const stitched=(claimId:string)=>stated(claimId,{verdict:'reject',arrow:'stitched',arrowQuote:null});
const flawed=(claimId:string,quote='要等两年')=>says(claimId,{verdict:'fix',mustFix:[{what:'日子',at:'S1 p2',quote,changeTo:'改'}]});

/** The library as a few arrays, and models that say what they are told to, in turn. */
type Turn=(ids:string[],claims:readonly ClaimForReview[])=>Verdict[];
function library(script:{proposal:Partial<Proposal>;mended?:Partial<Proposal>;reviews?:Turn[];rechecks?:Turn[];same?:'yes'|'no'|'unknown';reading?:Partial<Reading>;checker?:string;differsIn?:Comparison['differsIn'];
  /** By step, what of each answer in turn could not be used. A list stands for every turn. */
  misfits?:Partial<Record<keyof ClaimModels,Misfit[]|Misfit[][]>>;mender?:string},held:{main?:Source;sources?:Source[];claims?:Claim[];uncut?:number;closed?:Source[]}={}){
  const main=held.main??PORT;
  const said:Record<'review'|'recheck',{asked:string[];value:Verdict[];misfits:readonly Misfit[]}[]>={review:[],recheck:[]};
  const calls:string[]=[],asked:Record<string,any>={},features:FeatureProposal[]=[],renamed:unknown[]=[],queries:string[]=[],all=[main,...held.sources??[]],empty={claims:[],unknowns:[],commandPassages:[]};
  const misfitsOf=(step:keyof ClaimModels):Misfit[]=>{const list=script.misfits?.[step]??[],turn=calls.filter(name=>name===step).length-1;return Array.isArray(list[0])?(list as Misfit[][])[turn]??[]:list as Misfit[];};
  const answer=<T>(step:keyof ClaimModels,value:T,model:string):Answer<T>=>({value,misfits:misfitsOf(step),model});
  const check=(step:'review'|'recheck',turns:Turn[]|undefined,model:string,usual:Turn):ClaimModels['review']=>async input=>{const turn=calls.filter(name=>name===step).length;calls.push(step);(asked[step]??=[]).push(input);
    const names=input.claims.map(claim=>claim.id),given=answer(step,(turns?.[turn]??usual)(names,input.claims),model);said[step].push({asked:names,...given});return given;};
  // An arrow is stated unless the script says otherwise.
  const usual:Turn=ids=>ids.map(name=>name==='n5'?stated(name):says(name));
  const models:ClaimModels={
    async read(input){calls.push('read');asked.read=input;return answer('read',{...reading,...script.reading},HAIKU);},async propose(input){calls.push('propose');asked.propose=input;return answer('propose',{...empty,...script.proposal},SONNET);},
    async mend(input){calls.push('mend');asked.mend=input;return answer('mend',{...empty,...script.mended},script.mender??SONNET);},
    async compare(input){calls.push('compare');asked.compare=input;return answer('compare',{howCountedA:'甲',howCountedB:'乙',same:script.same??'yes',differsIn:script.differsIn??[]},HAIKU);},
    review:check('review',script.reviews,script.checker??HAIKU,usual),recheck:check('recheck',script.rechecks,SONNET,usual),
    place:async()=>assert.fail('a part places nothing'),checkPlaces:async()=>assert.fail('a part places nothing'),conclude:async()=>assert.fail('a part concludes nothing'),checkConclusion:async()=>assert.fail('a part concludes nothing'),join:async()=>assert.fail('a part joins nothing'),checkJoin:async()=>assert.fail('a part joins nothing'),
  };
  const digest=createSourceDigest({standing:async()=>held.claims??[],mayShare:item=>!held.closed?.some(shut=>shut.record.ref.objectId===item.record.ref.objectId),rename:async(_context,names)=>{renamed.push(...names);},
    features:{async propose(_context,_ref,proposal){features.push(proposal);return {features:PORT.features,kept:[]};},
      async readSource(_context,ref,only){const found=all.find(item=>item.record.ref.objectId===ref.objectId);return found?{...found,passages:found.passages.filter(item=>!only||only.includes(item.id))}:null;}},
    // Two passages are alike here when they share any two signs in a row.
    passages:{async search(_context,query,limit=10){if(query.length>MAX_QUERY_CHARS)throw new KnowledgeError('PASSAGE_SEARCH_INPUT','synthetic',422);queries.push(query);const pairs=[...query].map((_,at)=>query.slice(at,at+2)).filter(pair=>pair.length===2);
      const hits=all.flatMap(item=>item.passages.map(({id:passage,text})=>({sourceRef:item.record.ref,title:item.title,passage,text,score:pairs.filter(pair=>text.includes(pair)).length}))).filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score);
      return {hits:hits.slice(0,limit),uncut:held.uncut??0,termsDropped:false};}}});
  const run=(over:{first?:boolean;questions?:AskedFor[];source?:Source;part?:Source['passages']}={})=>digest({writer,reviewer,models,source:main,part:main.passages,first:true,questions:[],now,operation:'synthetic',...over});
  return {run,calls,asked,said,features,renamed,queries};
}
const kinds=(notes:{kind:string}[])=>notes.map(note=>note.kind);
const stored=(draft:Omit<WrittenClaim,'times'>&{times:Claim['times']},index:number,over:Partial<Claim>={})=>({...draft,id:id(index),version:id(index+100),independent:1,searchedAgainst:null,confidence:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over}) as Claim;

test('a source is read, written about and checked in three calls, and only what stands comes out',async()=>{
  const {run,calls,asked,features,renamed}=library({proposal:{claims:[explained(),fact()],unknowns:[{text:'吊机哪天到？',claim:'n1'}],commandPassages:['S1 p3']}}),{submissions,notes,unknowns}=await run({questions:[{text:'扩建卡在哪？',wondered:false}]});
  assert.deepEqual(calls,['read','propose','review']);assert.deepEqual([asked.propose.main,asked.propose.questions,unknowns],['S1',[{text:'扩建卡在哪？',wondered:false}],[{text:'吊机哪天到？',claim:null}]],'with commands in the source nobody is sent out by what it made the writer ask');
  assert.deepEqual(submissions.map(item=>[item.id,item.draft.text,item.reviewedBy]),[['n1','新吊机要等两年',reviewer],['n2','扩建要等吊机',reviewer]],'what is leaned on comes first');
  assert.deepEqual(submissions[1]!.draft.because,[submissions[0]!.made]);assert.deepEqual(submissions[0]!.draft.proposedBy,by);
  assert.deepEqual(submissions[0]!.searchedAgainst,{queries:['新吊机要等两年'],passages:[{sourceRef:PORT.record.ref,passage:'p1'}],on:'2026-07-05'},'its own passage is not a find');
  assert.deepEqual(features,[{model:'claude-haiku-5-5',features:{kind:'report',side:'卖广告',mentions:[{name:'青石港',pageRef:null}]},
    heardFrom:[{passage:'p1',heardFrom:{name:'合成周刊'}},{passage:'p2',heardFrom:null},{passage:'p3',heardFrom:{name:'港务局'}}]}],'a speaker or a thing that the source never names is not taken');
  assert.deepEqual(renamed,[{name:'新港',was:'青石港',cite:{sourceRef:PORT.record.ref,passage:'p3'}}]);
  assert.deepEqual(kinds(notes),['not_in_source','not_in_source','commands_in_source']);
  await run({first:false});assert.deepEqual(features[1]!.features,{},'the later parts of a long source do not say again what kind it is');
});
test('a passage longer than a search may be is looked for by its beginning, and no sign is cut in two',async()=>{
  const row='| 三号吊机 | 坏了 |',table=(before:number)=>`${row}${'｜'.repeat(before-row.length)}𠮷${'｜'.repeat(400)}`,told=source(2,['三号吊机去年换过。']);
  for(const [before,length] of [[MAX_QUERY_CHARS-1,MAX_QUERY_CHARS-1],[MAX_QUERY_CHARS-2,MAX_QUERY_CHARS],[MAX_QUERY_CHARS,MAX_QUERY_CHARS]] as const){
    const long=source(3,[table(before)]),{run,queries,calls}=library({proposal:{claims:[]}},{sources:[told,long]});await run({source:long,part:long.passages});
    assert.deepEqual([queries.map(query=>query.length),calls],[[length],['read','propose']]);assert.ok(long.passages[0]!.text.startsWith(queries[0]!));assert.doesNotMatch(queries[0]!,/[\uD800-\uDBFF]$/);}
});
test('the reviewer sees the passages with their neighbours, and nothing of who wrote it',async()=>{
  const {run,asked}=library({proposal:{claims:[fact()]}});await run();
  const [{claims,show}]=asked.review;assert.deepEqual([show,claims[0].supports,claims[0].id],[['S1 p1','S1 p2','S1 p3'],['S1 p2'],'n1']);
  assert.deepEqual(Object.keys(claims[0]).sort(),['because','draft','found','id','old','opposes','statedIn','supports','unsaid']);
});
test('a forecast that leans on nothing comes back as what somebody thinks, and what is written beside it is not taken',async()=>{
  const forecast:ProposedClaim['forecast']={lookAt:'吊机',where:'公告',countsAsTrue:'两年内到',countsAsFalse:'两年内没到',saidBy:'港务局',saidOdds:null},guess=fact({text:'港务局估计新吊机要等两年',kind:'forecast',due:'2028-05-02',forecast});
  const view=fact({text:guess.text,kind:'view',supports:[],view:{saidBy:'港务局',saidIn:'S1 p2'}}),of=async(mended:ProposedClaim[])=>{const made=library({proposal:{claims:[guess]},mended:{claims:mended}}),{submissions,notes}=await made.run();return {told:made.asked.mend.claims[0].problems.map((item:any)=>item.changeTo),in:submissions.map(item=>[item.id,item.draft.kind]),last:kinds(notes).at(-1)};};
  const seen=await of([view]);assert.deepEqual([seen.told,seen.in],[['填进 because，只填真写了的号；说不出靠哪条，就改成 view'],[['n1','view']]]);
  const added=await of([fact({id:'n7'}),{...guess,because:['n7']}]);assert.deepEqual([added.in,added.last],[[],'dropped']);
  // One that says an older forecast has changed goes in beside that, and both stand contested.
  const customs=source(2,['海关说新吊机一年就到。'],'海关'),before=stored({text:'海关估计新吊机一年就到',kind:'forecast',forecast:{...forecast!,ourOdds:null},times:{happened:null,published:'2026-05-02',due:'2027-05-02',learned:'2026-05-20T08:00:00.000Z'},supports:[{sourceRef:customs.record.ref,passage:'p1'}],opposes:[],because:[{id:id(8),version:id(9)}],angles:[],scope:null,replaces:null,proposedBy:by},21),changed=(how:'has_changed'|'against')=>({claim:'C1',how});
  const made=library({proposal:{claims:[{...guess,old:changed('has_changed')}]},mended:{claims:[{...view,old:changed('against')}]}},{sources:[customs],claims:[before]}),{submissions}=await made.run();
  assert.deepEqual([made.asked.mend.claims[0].problems.map((item:any)=>item.changeTo),submissions.map(({draft})=>[draft.kind,draft.text,draft.replaces?.why??null,draft.opposes.map(({passage})=>passage)])],
    [['填进 because，只填真写了的号；说不出靠哪条，就改成 view，old 的 how 写 against'],[['view',guess.text,null,['p1']],['forecast',before.text,'more_opposition',['p2']]]]);
});
test('a verdict whose quotes are not there is asked for once more, and then it is for a person',async()=>{
  const once=library({proposal:{claims:[fact()]},reviews:[ids=>ids.map(name=>flawed(name,'要等三年'))]}),passed=await once.run();
  assert.deepEqual(once.calls,['read','propose','review','review']);assert.equal(passed.submissions.length,1);
  assert.equal(passed.notes.filter(note=>note.kind==='void_finding').length,1);
  const twice=library({proposal:{claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})]},reviews:[ids=>[flawed(ids[0]!,'要等三年'),says('n3')],ids=>ids.map(name=>flawed(name,'要等三年'))]}),left=await twice.run();
  assert.deepEqual(twice.asked.review.map((item:any)=>item.claims.map((claim:any)=>claim.id)),[['n1','n3'],['n1']],'only the one that nobody has checked yet');
  assert.deepEqual([left.submissions.map(item=>item.id),kinds(left.notes).filter(kind=>kind==='needs_person'),twice.calls.includes('mend')],[['n3'],['needs_person'],false],'the writer never hears of it');
  const both=library({proposal:{claims:[fact()]},mended:{claims:[fact({text:'新吊机还要等两年'})]},reviews:[()=>[flawed('n1'),says('n1')]]}),after=await both.run();
  assert.deepEqual([both.calls.slice(2),after.submissions.map(item=>item.draft.text),(after.notes.at(-1)!.detail as any).why],[['review','mend','review'],['新吊机还要等两年'],'said_twice'],'sent back and let through in one breath: what stands goes back at once');
});
test('a number that no passage has goes back to the writer; one that somebody shows goes in; one that nobody shows is for a person',async()=>{
  const nowhere=(said:string,name='n1',over:Partial<Verdict>={})=>says(name,{numbers:[{said,at:null,quote:''}],...over}),person=(notes:{kind:string;detail:unknown}[])=>notes.filter(note=>note.kind==='needs_person').map(note=>(note.detail as any).claim.id);
  const three=fact({text:'新吊机要等三年'}),back=library({proposal:{claims:[three]},mended:{claims:[fact()]},reviews:[()=>[nowhere('三年')]]}),{submissions}=await back.run();
  assert.deepEqual([back.calls,back.asked.review.map((item:any)=>item.claims[0].unsaid),submissions.map(item=>item.draft.text)],[['read','propose','review','mend','review'],[{said:['三年'],from:['S1 p2']},{said:[],from:['S1 p2']}],['新吊机要等两年']]);
  assert.deepEqual(back.asked.mend.claims[0].problems.map((item:any)=>item.what),['“三年”，S1 p2 里没有']);
  const months=(quote:string)=>library({proposal:{claims:[fact({text:'新吊机要等 24 个月'})]},reviews:[()=>[says('n1',{numbers:[{said:'24 个月',at:'S1 p2',quote}]})]]}),shown=months('要等两年'),into=await shown.run();
  assert.deepEqual([shown.calls,into.submissions.map(item=>item.id),into.notes.filter(note=>note.kind==='void_finding')],[['read','propose','review'],['n1'],[]]);
  const beside=months('新吊机要等'),out=await beside.run();assert.deepEqual([beside.calls,out.submissions,out.notes.filter(note=>note.kind==='void_finding').map(note=>(note.detail as any).why)],[['read','propose','review','review'],[],['another_number','left_out']],'words beside the number do not show it');
  // What was sent back in a sentence does not come back in a cell.
  const moved=library({proposal:{claims:[fact({text:'新吊机要等两年，占全国 99%'})]},mended:{claims:[fact({scope:'占全国 99% 的码头'})]},reviews:[()=>[nowhere('99%')],()=>[nowhere('99%')]]}),hidden=await moved.run();
  assert.deepEqual([moved.calls.slice(2),moved.asked.review.map((item:any)=>item.claims[0].unsaid.said),hidden.submissions,kinds(hidden.notes).at(-1)],[['review','mend','review'],[['99%'],['99%']],[],'dropped']);
  const never=library({proposal:{claims:[three]}}),left=await never.run();assert.deepEqual([never.calls,left.submissions,person(left.notes)],[['read','propose','review','review'],[],['n1']],'two passes that say nothing of it');
  assert.deepEqual(left.notes.filter(note=>note.kind==='void_finding').map(note=>[(note.detail as any).what,(note.detail as any).why]),[['三年','left_out'],['三年','left_out']]);
  const late=library({proposal:{claims:[three]},mended:{claims:[]},reviews:[()=>[says('n1')],()=>[nowhere('三年')]]});await late.run();assert.deepEqual(late.calls.slice(2),['review','review','mend']);
  // The second look at an arrow has to show it as well.
  const days=drive({text:'三号吊机坏了，拦着西码头 48 小时'}),seen={numbers:[{said:'48 小时',at:'S1 p1' as const,quote:'停了两天'}]},arrow=library({proposal:{claims:[days]},reviews:[()=>[stated('n5',seen)]]}),halfway=await arrow.run();
  assert.deepEqual([arrow.calls.slice(2),halfway.submissions,person(halfway.notes)],[['review','recheck','recheck'],[],['n5']]);assert.deepEqual((await library({proposal:{claims:[days]},reviews:[()=>[stated('n5',seen)]],rechecks:[()=>[stated('n5',seen)]]}).run()).submissions.length,1);
  // Whoever says that the library had it already has to have it in the passages that are new.
  const customs=source(2,['海关说，要等三年。'],'海关'),lists=source(3,['清单：青石港甲。'],'海关'),times={happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},cite=(passage:string)=>({sourceRef:customs.record.ref,passage}),rest={times,opposes:[],angles:[],scope:null,replaces:null,proposedBy:by};
  const old=stored({...rest,text:'新吊机要等三年',kind:'fact',supports:[cite('p1')],because:[]},31),again=fact({old:{claim:'C1',how:'same'}}),other=library({proposal:{claims:[again]},mended:{claims:[]},reviews:[()=>[nowhere('三年')]]},{sources:[customs],claims:[old]}),apart=await other.run();
  assert.deepEqual([other.asked.review[0].claims[0].unsaid,other.calls.slice(2),apart.submissions],[{said:['三年'],from:['S1 p2']},['review','mend'],[]]);
  const alike=library({proposal:{claims:[again]}},{sources:[customs],claims:[{...old,text:'新吊机要等两年'}]});assert.deepEqual([(await alike.run()).submissions.map(item=>item.draft.supports.length),alike.asked.review[0].claims[0].unsaid.said],[[2],[]]);
  // An explanation takes its numbers from the passages behind what it leans on, however far down, and the reviewer sees those. The words of an old claim are no passage.
  const leaning=library({proposal:{claims:[fact(),explained({text:'扩建要等两年'}),explained({id:'n3',text:'扩建要等四年'})]}});await leaning.run();
  assert.deepEqual(leaning.asked.review[0].claims.map((claim:any)=>[claim.id,claim.unsaid]),[['n1',{said:[],from:['S1 p2']}],['n2',{said:[],from:['S1 p2']}],['n3',{said:['四年'],from:['S1 p2']}]]);
  const list=stored({...rest,text:'甲在清单上',kind:'fact',supports:[{sourceRef:lists.record.ref,passage:'p1'}],because:[]},32),why=stored({...rest,text:'码头缺人',kind:'explanation',supports:[cite('p1')],because:[{id:list.id,version:list.version}]},33);
  const more=library({proposal:{claims:[fact({supports:['S1 p3'],old:{claim:'C1',how:'same'}})]}},{sources:[customs,lists],claims:[why,list]});await more.run();
  assert.deepEqual([more.asked.review[0].claims[0].draft.text,more.asked.review[0].claims[0].unsaid.from,more.asked.review[0].show.includes('S3 p1')],['码头缺人',['S1 p3','S3 p1'],true]);
  const deep=library({proposal:{claims:[fact(),explained(),explained({id:'n3',text:'工期要等两年',because:['n2']})]}}),through=await deep.run();assert.deepEqual([deep.asked.review[0].claims[2].unsaid,through.submissions.length],[{said:[],from:['S1 p2']},3]);
  const loud=stored({...rest,text:'全港有 4,321 台',kind:'fact',supports:[cite('p1')],because:[]},34),borrowed=library({proposal:{claims:[explained({text:'要修 4,321 台',because:['C1']})]}},{sources:[customs],claims:[loud]});await borrowed.run();
  assert.deepEqual(borrowed.asked.review[0].claims[0].unsaid,{said:['4321 台'],from:['S2 p1']});
});
test('a pass of the second turn takes back nothing that stood in the first',async()=>{
  const customs=source(2,['海关说新吊机要等一年就到。'],'海关'),old=stored({text:'一年就到',kind:'fact',times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:customs.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},31),held={sources:[customs],claims:[old]};
  const lost=(id:string|null):Misfit=>({item:'verdict',id,cell:'minor.0.at',value:'"p2"'}),missed=(name:string,over:Partial<Verdict>={})=>says(name,{verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'要等一年就到',claim:'C1'}],...over}),opposes=(submissions:NamedSubmission[])=>submissions.map(item=>[item.id,item.draft.opposes.map(cite=>cite.passage)]);
  // One line that nobody can read, beside it opposition that stands, and then a pass.
  for(const [why,script] of [['a line of nobody knows which',{reviews:[()=>[missed('n1')]],misfits:{review:[[lost(null)]]}}],['the very line it stands in',{reviews:[()=>[missed('n1')]],misfits:{review:[[lost('n1')]]}}],['a line about something else',{reviews:[()=>[missed('n1'),says('n9')]]}],
    ['said twice',{reviews:[()=>[missed('n1'),says('n1')]]}],['a refusal without a reason',{reviews:[()=>[missed('n1',{verdict:'reject'})]]}],['beside a quote that is not there',{reviews:[()=>[missed('n1',{mustFix:flawed('n1','要等三年').mustFix})]]}]] as [string,Partial<Parameters<typeof library>[0]>][]){
    const two=library({proposal:{claims:[fact()]},...script},held),{submissions}=await two.run();
    assert.deepEqual([two.calls,opposes(submissions)],[['read','propose','review','review'],[['n1',['p1']],['C1',['p2']]]],why);assert.equal(submissions[0]!.reviewedDraft,claimFingerprint(submissions[0]!.draft,submissions[0]!.searchedAgainst));}
  // What has to be mended needs no second turn, whatever else was in the answer; what the first turn had against it goes along.
  const torn=library({proposal:{claims:[fact()]},mended:{claims:[fact({text:'新吊机还要等两年'})]},reviews:[()=>[flawed('n1')]],misfits:{review:[[lost(null)]]}},held);await torn.run();assert.deepEqual(torn.calls.slice(2),['review','mend','review']);
  const later=library({proposal:{claims:[fact()]},reviews:[()=>[missed('n1',{verdict:'reject'})],()=>[flawed('n1')]]},held);await later.run();
  assert.deepEqual([later.calls.slice(2),later.asked.mend.claims[0].problems.map((item:any)=>item.what)],[['review','review','mend'],['日子','S2 p1 和这句说反了，漏写了']],'the writer hears of both');
  // The second look at an arrow goes by the same rule.
  const arrow=library({proposal:{claims:[drive()]},rechecks:[()=>[missed('n5',{arrow:'stated',arrowQuote:stated('n5').arrowQuote})]],misfits:{recheck:[[lost('n5')]]}},held);assert.deepEqual([opposes((await arrow.run()).submissions)[0],arrow.calls.slice(2)],[['n5',['p1']],['review','recheck','recheck']]);
  const pieced=library({proposal:{claims:[drive()]},rechecks:[()=>[stitched('n5'),stated('n5')]]});await pieced.run();assert.deepEqual([pieced.calls.slice(2),pieced.asked.mend.claims[0].problems.length],[['review','recheck','mend'],1]);
  // Nobody let it through: a person sees what did stand, and where.
  const refused=await library({proposal:{claims:[fact()]},reviews:[()=>[missed('n1',{verdict:'reject'})],()=>[says('n1',{verdict:'reject',missedOpposes:[{at:'S1 p1',quote:'三号吊机坏了',claim:null}]})]]},held).run(),{kind,detail}=refused.notes.at(-1)! as any;
  assert.deepEqual([refused.submissions,kind,detail.claim.id,detail.against],[[],'needs_person','n1',[{at:'S2 p1',cite:old.supports[0],old:old.version},{at:'S1 p1',cite:{sourceRef:PORT.record.ref,passage:'p1'},old:null}]]);
  // Looked at again only because what it leans on was mended, or back from the writer in the same words: what was found against it still is.
  const leaning=(mended:Partial<ProposedClaim>[])=>library({proposal:{claims:[fact(),explained()]},mended:{claims:mended.map(over=>fact({text:'新吊机还要等两年',...over}))},reviews:[()=>[flawed('n1'),missed('n2')]]},held).run();
  assert.deepEqual(opposes((await leaning([{}])).submissions),[['n1',[]],['n2',['p1']]]);
  const freed=await library({proposal:{claims:[fact({supports:['S1 p2','S2 p1']})]},mended:{claims:[fact()]},reviews:[()=>[missed('n1')]]},held).run();assert.deepEqual(opposes(freed.submissions)[0],['n1',['p1']],'it carried the claim, and now it speaks against it');
  const again=(over:Partial<ProposedClaim>)=>library({proposal:{claims:[fact({supports:['S1 p2','S1 p3']})]},mended:{claims:[fact(over)]},reviews:[()=>[missed('n1',{mustFix:flawed('n1').mustFix})]]},held).run();
  assert.deepEqual([opposes((await again({})).submissions)[0],opposes((await again({text:' 新吊机 要等两年。'})).submissions)[0],opposes((await again({text:'新吊机还要等两年'})).submissions)[0]],[['n1',['p1']],['n1',['p1']],['n1',[]]],'another sentence is looked at as new');
  // Then the note says what was found against the one before; not so where it was attached, or where the writer took it in.
  const gone=(notes:{text:string;detail:unknown}[])=>notes.filter(note=>note.text==='上一回有这条反对，话改了，没再挂').map(note=>note.detail);
  assert.deepEqual(gone((await again({text:'新吊机还要等两年'})).notes),[{claim:'n1',against:[{at:'S2 p1',cite:old.supports[0],old:old.version}]}]);
  for(const over of [{text:'新吊机要等两年。'},{text:'新吊机还要等两年',opposes:['S2 p1']}] as Partial<ProposedClaim>[])assert.deepEqual(gone((await again(over)).notes),[]);
  const foundAgain=await library({proposal:{claims:[fact()]},mended:{claims:[fact({text:'新吊机还要等两年'})]},reviews:[()=>[missed('n1',{mustFix:flawed('n1').mustFix})],()=>[missed('n1')]]},held).run();assert.deepEqual([gone(foundAgain.notes),opposes(foundAgain.submissions)[0]],[[],['n1',['p1']]]);
  // An arrow that comes back as a fact, with other days and another reach, still is the sentence that was contradicted.
  const wasArrow=drive({text:'三号吊机坏了，拦着西码头（两天）'}),nowFact=fact({id:'n5',text:'三号吊机坏了,拦着西码头(两天) ',scope:'西码头',happened:{from:'2025-01-01',to:'2025-12-31'},supports:['S1 p1','S1 p3']});
  const plainly=library({proposal:{claims:[wasArrow]},mended:{claims:[nowFact]},reviews:[()=>[missed('n5',{arrow:'stated',arrowQuote:stated('n5').arrowQuote})],()=>[says('n5')]],rechecks:[()=>[stitched('n5')]]},held),kept=await plainly.run();
  assert.deepEqual([plainly.calls.slice(2),kept.submissions[0]!.draft.kind,opposes(kept.submissions)],[['review','recheck','mend','review'],'fact',[['n5',['p1']],['C1',['p1','p3']]]]);
  const turned=await again({supports:['S1 p2','S2 p1']});assert.deepEqual([turned.submissions,kinds(turned.notes).at(-1),(turned.notes.at(-1)!.detail as any).problems.map((item:any)=>item.what)],[[],'dropped',['S2 p1 既撑着这句，又和它说反了']],'nor does it carry the claim now');
});
test('what came back as it was is looked at again when what it leans on was mended, and otherwise a person decides',async()=>{
  const wrong=(name:string)=>says(name,{verdict:'fix',mustFix:[{what:`${name} 错了`,at:'S1 p2',quote:'要等两年',changeTo:'改'}]}),better=fact({text:'新吊机还要等两年'}),top=(over:Partial<ProposedClaim>={})=>explained({id:'n3',text:'工期也要等',because:['n2'],...over});
  const turn=async(claims:ProposedClaim[],mended:ProposedClaim[],bad:string[],held:Parameters<typeof library>[1]={})=>{const all=library({proposal:{claims},mended:{claims:mended},reviews:[ids=>ids.map(name=>bad.includes(name)?wrong(name):says(name))]},held),{submissions,notes}=await all.run();
    return {asked:all.asked.review.map((item:any)=>item.claims.map((claim:any)=>claim.id)),in:submissions.map(item=>item.id),person:notes.filter(note=>note.kind==='needs_person').map(note=>(note.detail as any).claim.id),dropped:kinds(notes).filter(kind=>kind==='dropped').length};};
  // Listed the other way round as well: what is leaned on is looked at first.
  for(const mended of [[better,explained()],[explained(),better]])assert.deepEqual(await turn([fact(),explained()],mended,['n1','n2']),{asked:[['n1','n2'],['n1','n2']],in:['n1','n2'],person:[],dropped:0},'nothing was wrong with it but what it leaned on');
  assert.deepEqual(await turn([fact(),explained(),top()],[better,explained(),top()],['n1','n2','n3']),{asked:[['n1','n2','n3'],['n1','n2','n3']],in:['n1','n2','n3'],person:[],dropped:0},'two steps up as well');
  assert.deepEqual(await turn([fact(),explained()],[explained()],['n2']),{asked:[['n1','n2']],in:['n1'],person:['n2'],dropped:0},'what it leans on had been fine all along');
  assert.deepEqual(await turn([fact(),explained()],[fact(),explained()],['n1','n2']),{asked:[['n1','n2']],in:[],person:['n1','n2'],dropped:0},'neither was touched');
  assert.deepEqual((await turn([fact(),explained()],[fact({text:' 新吊机要等 两年'}),explained({text:'扩建要等吊机。'})],['n1','n2'])).person,['n1','n2'],'a space or a full stop more is no mending');
  for(const over of [{text:'新吊机，要等两年。'},{scope:' 全 港'}] as Partial<ProposedClaim>[])assert.deepEqual(await turn([fact({scope:'全港'})],[fact({scope:'全港',...over})],['n1']),{asked:[['n1']],in:[],person:['n1'],dropped:0},'nor is it by itself');
  const spoken=await library({proposal:{claims:[fact()]},mended:{claims:[fact()]},reviews:[()=>[{...wrong('n1'),missedOpposes:[{at:'S1 p3',quote:'改名叫新港',claim:null}]}]]}).run();
  assert.deepEqual((spoken.notes.at(-1)!.detail as any).against,[{at:'S1 p3',cite:{sourceRef:PORT.record.ref,passage:'p3'},old:null}],'the person hears what speaks against it as well');
  // It says the same as an old claim, so it leans on what that one leans on, whatever the writer put there.
  const customs=source(2,['海关也说新吊机要等两年。'],'海关'),old=stored({text:'新吊机要等两年',kind:'fact',times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:customs.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},31);
  const again=fact({id:'n2',because:['n1'],old:{claim:'C1',how:'same'}}),base=fact({text:'吊机坏了',supports:['S1 p1']});
  assert.deepEqual(await turn([base,again],[{...base,text:'三号吊机坏了'},again],['n1','n2'],{sources:[customs],claims:[old]}),{asked:[['n1','n2'],['n1']],in:['n1'],person:['n2'],dropped:0});
});
test('what is wrong with a claim itself stays wrong when only what it leans on was mended',async()=>{
  const better=fact({text:'新吊机还要等两年'}),says_=(at:string,quote:string)=>({what:`${at||'哪里都没有'} 说的不是这样`,at:at||'S1 p2',quote,changeTo:'改'}) as Verdict['mustFix'][number],below=says_('S1 p2','要等两年');
  const turn=async(top:ProposedClaim,wrong:Verdict['mustFix'],base:Verdict['mustFix']=[below],mended=better)=>{const all=library({proposal:{claims:[fact(),top]},mended:{claims:[mended,top]},reviews:[()=>[says('n1',{verdict:'fix',mustFix:base}),says(top.id,{verdict:'fix',mustFix:wrong})]]}),{submissions,notes}=await all.run();
    return {in:submissions.map(item=>item.id),second:all.asked.review[1].claims.map((claim:any)=>claim.id),person:notes.filter(note=>note.kind==='needs_person').map(note=>[(note.detail as any).claim.id,(note.detail as any).problems.map((problem:any)=>problem.what)]),aside:notes.filter(note=>/底下那条也因为同一段被挑过，改过了/.test(note.text)).map(note=>(note.detail as any).problems.map((problem:any)=>problem.what))};};
  const own=(...what:string[])=>({in:['n1'],second:['n1'],person:[['n2',what]],aside:[]});
  assert.deepEqual(await turn(explained(),[below]),{in:['n1','n2'],second:['n1','n2'],person:[],aside:[['S1 p2 说的不是这样']]},'n1 was sent back over that passage as well, and was mended; what was said is written down');
  assert.deepEqual(await turn(explained({supports:['S1 p1']}),[says_('S1 p1','停了两天')]),own('S1 p1 说的不是这样'),'its own passage');
  assert.deepEqual(await turn(explained({supports:['S1 p2']}),[below]),own('S1 p2 说的不是这样'),'it cites that passage as well');
  assert.deepEqual(await turn(explained({opposes:['S1 p2']}),[below]),own('S1 p2 说的不是这样'));
  assert.deepEqual(await turn(explained(),[says_('S1 p3','改名叫新港')]),own('S1 p3 说的不是这样'),'nobody said anything of that passage about n1');
  assert.deepEqual(await turn(explained(),[says_('','')]),own('哪里都没有 说的不是这样'),'nobody can tell where that would have to stand');
  assert.deepEqual(await turn(explained(),[below,says_('S1 p3','改名叫新港')]),own('S1 p2 说的不是这样','S1 p3 说的不是这样'),'one of them is enough, and a person reads both');
  // What was mended beneath it is something else: the passage that it is wrong about says what it said before.
  const reach=says_('S1 p1','停了两天'),widened=fact({scope:'西码头'});
  for(const base of [[reach],[says_('','')]])assert.deepEqual(await turn(explained({text:'扩建要等两年'}),[below],base,widened),own('S1 p2 说的不是这样'),'n1 stands on that passage, but only its scope was sent back');
  assert.deepEqual(await turn(explained({text:'扩建要等两年'}),[below],[reach,below],widened),{in:['n1','n2'],second:['n1','n2'],person:[],aside:[['S1 p2 说的不是这样']]},'sent back over both');
  assert.deepEqual(await turn(explained(),[says_('S1 p3','改名叫新港')],[says_('S1 p3','改名叫新港')]),{in:['n1','n2'],second:['n1','n2'],person:[],aside:[['S1 p3 说的不是这样']]},'neither cites it, and both were wrong about it');
  // In between is one that nobody touched. What it stands on was not mended.
  const middle=explained({supports:['S1 p3']}),top=explained({id:'n3',text:'工期也要等',because:['n2']}),three=async(at:string,quote:string,base=below)=>{const {submissions}=await library({proposal:{claims:[fact(),middle,top]},mended:{claims:[better,top]},reviews:[()=>[says('n1',{verdict:'fix',mustFix:[base]}),says('n2'),says('n3',{verdict:'fix',mustFix:[says_(at,quote)]})]]}).run();return submissions.map(item=>item.id);};
  assert.deepEqual([await three('S1 p2','要等两年'),await three('S1 p3','改名叫新港'),await three('S1 p2','要等两年',reach)],[['n1','n2','n3'],['n1','n2'],['n1','n2']]);
  // Nor does the one in between mend anything when it was sent back itself and came back as it was.
  const stubborn=explained({supports:['S1 p2']}),both=await library({proposal:{claims:[fact({text:'吊机坏了',supports:['S1 p1']}),stubborn,top]},mended:{claims:[fact({text:'吊机坏了',supports:['S1 p1'],scope:'西码头'}),stubborn,top]},reviews:[()=>[says('n1',{verdict:'fix',mustFix:[reach]}),...['n2','n3'].map(name=>says(name,{verdict:'fix',mustFix:[below]}))]]}).run();
  assert.deepEqual([both.submissions.map(item=>item.id),both.notes.filter(note=>/原样交回来，没有改/.test(note.text)).map(note=>(note.detail as any).claim.id)],[['n1'],['n2','n3']]);
});
test('a claim that leans on one a person has to decide about waits for that, and is not given up',async()=>{
  const waits=(notes:{kind:string;text:string;detail:unknown}[])=>notes.filter(note=>note.text==='它靠的那条转给人了，等那条看完').map(note=>{const {claim,waitsFor,letThrough,against}=note.detail as any;return [note.kind,claim.id,waitsFor,letThrough,against.length];}),dropped=(notes:{kind:string;detail:unknown}[])=>notes.filter(note=>note.kind==='dropped').map(note=>(note.detail as any).claim.id);
  const top=explained({id:'n3',text:'工期也要等',because:['n2']}),stuck:Turn=ids=>ids.map(name=>name==='n1'?says(name,{verdict:'reject'}):says(name)),of=async(script:Parameters<typeof library>[0])=>{const {submissions,notes}=await library(script).run();return {in:submissions.map(item=>item.id),waits:waits(notes),dropped:dropped(notes)};};
  assert.deepEqual(await of({proposal:{claims:[fact(),explained(),top]},reviews:[stuck,stuck]}),{in:[],waits:[['needs_person','n2',['n1'],true,0],['needs_person','n3',['n2'],true,0]],dropped:[]},'nobody let n1 through, and all of the others were fine');
  // The writer does not agree about n1; n2 had passed, with something against it.
  const noted=says('n2',{verdict:'fix',missedOpposes:[{at:'S1 p3',quote:'改名叫新港',claim:null}]});
  assert.deepEqual(await of({proposal:{claims:[fact(),explained()]},mended:{claims:[fact()]},reviews:[()=>[flawed('n1'),noted]]}),{in:[],waits:[['needs_person','n2',['n1'],true,1]],dropped:[]});
  // New words that nobody has looked at yet.
  assert.deepEqual((await of({proposal:{claims:[fact(),explained()]},mended:{claims:[fact(),explained({text:'扩建要等新吊机到货'})]},reviews:[()=>[flawed('n1'),flawed('n2')]]})).waits,[['needs_person','n2',['n1'],false,0]]);
  assert.deepEqual(await of({proposal:{claims:[fact(),explained()],commandPassages:['S1 p2']},mended:{claims:[fact(),explained()]}}),{in:[],waits:[['needs_person','n2',['n1'],false,0]],dropped:[]},'what stands on a passage with commands is for a person as well');
  // Where one that it leans on was given up, waiting for the other one helps nobody.
  const given=fact({id:'n4',text:'吊机坏了',supports:['S1 p1']}),both=explained({because:['n1','n4']});
  assert.deepEqual(await of({proposal:{claims:[fact(),given,both]},mended:{claims:[]},reviews:[(ids,claims)=>[...stuck(ids,claims).filter(item=>item.claimId!=='n4'),says('n4',{verdict:'fix',mustFix:[{what:'日子',at:'S1 p1',quote:'停了两天',changeTo:'改'}]})],stuck]}),{in:[],waits:[],dropped:['n4','n2']});
  // One that says the same as an old claim leans on none of these, whatever is written beside it, and wherever it stands in the list.
  const customs=source(2,['海关也说吊机坏了。'],'海关'),old=stored({text:'吊机坏了',kind:'fact',times:{happened:null,published:null,learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:customs.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},31);
  const same=fact({id:'n2',supports:['S1 p1'],because:['n1'],old:{claim:'C1',how:'same'}});
  for(const [reviews,into] of [[[],['n2','n1']],[[stuck,stuck],['n2']]] as [Turn[],string[]][]){
    const {submissions,notes}=await library({proposal:{claims:[same,fact()]},reviews},{sources:[customs],claims:[old]}).run();assert.deepEqual([submissions.map(item=>item.id),waits(notes),dropped(notes)],[into,[],[]]);}
  const own=await of({proposal:{claims:[fact(),explained()]},mended:{claims:[]},reviews:[(ids,claims)=>[...stuck(ids,claims).slice(0,1),flawed('n2')],stuck]});assert.deepEqual([own.waits,own.dropped],[[],['n2']],'the writer gave it up for what is wrong with it');
});
test('what a reviewer says of a claim nobody asked about is written down and changes nothing',async()=>{
  const two={claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})]},aside=(notes:{kind:string;text:string;detail:unknown}[])=>notes.filter(note=>note.text==='说的是这一轮没问的那条，没有照着做').map(note=>[note.kind,(note.detail as any).step,(note.detail as any).said]);
  const {submissions,notes}=await library({proposal:two,reviews:[()=>[says('n3')],()=>[says('n1'),flawed('n3')]]}).run();
  assert.deepEqual([submissions.map(item=>[item.id,item.draft.opposes.length]),aside(notes)],[[['n1',0],['n3',0]],[['void_finding','review',flawed('n3')]]],'n3 had been let through the turn before');
  const nobody=await library({proposal:two,reviews:[()=>[says('n1'),says('n3'),flawed('n9')]]}).run();assert.deepEqual(aside(nobody.notes),[['void_finding','review',flawed('n9')]]);
  const plainOne=await library({proposal:{claims:[drive(),fact()]},rechecks:[()=>[stated('n5'),flawed('n1')]]}).run();assert.deepEqual([plainOne.submissions.length,aside(plainOne.notes)],[2,[['void_finding','recheck',flawed('n1')]]],'only the arrow was looked at a second time');
});
test('what has to be mended goes back once, with the words that stand, and is checked again as new',async()=>{
  const mend=library({proposal:{claims:[fact(),explained(),fact({id:'n3',supports:['S1 p7']})]},mended:{claims:[fact({text:'新吊机还要等两年'}),fact({id:'n4'})]},reviews:[ids=>ids.map(name=>name==='n1'?{...flawed('n1'),mustFix:[...flawed('n1').mustFix,...flawed('n1','编的话').mustFix]}:says(name))]}),result=await mend.run();
  assert.deepEqual(mend.calls,['read','propose','review','mend','review']);
  assert.deepEqual(mend.asked.mend.claims.map((item:any)=>[item.claim.id,item.problems.map((problem:any)=>problem.quote)]),[['n3',[null]],['n1',['要等两年']]],'the finding that did not stand is not passed on');
  assert.deepEqual(mend.asked.review[1].claims.map((claim:any)=>claim.id),['n1','n2'],'what leans on changed words is looked at again');
  assert.deepEqual(result.submissions.map(item=>item.draft.text),['新吊机还要等两年','扩建要等吊机']);assert.deepEqual(result.submissions[1]!.draft.because,[result.submissions[0]!.made]);
  assert.deepEqual(kinds(result.notes).filter(kind=>kind==='dropped'),['dropped'],'n3 was given up, and n4 was not asked for');

  const stubborn=library({proposal:{claims:[fact(),explained()]},mended:{claims:[fact({text:'新吊机还要等两年'})]},reviews:[ids=>[flawed('n1'),says('n2')],ids=>[flawed('n1'),...ids.includes('n2')?[says('n2')]:[]]]}),none=await stubborn.run();
  assert.deepEqual([none.submissions,stubborn.calls.filter(name=>name==='mend').length,stubborn.calls.at(-1)],[[],1,'review'],'once, not for ever; and what leaned on it goes with it');
  const same=library({proposal:{claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})]},mended:{claims:[fact()]},reviews:[()=>[flawed('n1'),says('n3')]]}),unchanged=await same.run();
  assert.deepEqual([unchanged.submissions.map(item=>item.id),same.calls],[['n3'],['read','propose','review','mend']],'it came back word for word, and so did what is wrong with it: a second reviewer cannot wave it through');
  assert.deepEqual(kinds(unchanged.notes).filter(kind=>kind==='dropped'||kind==='needs_person'),['needs_person'],'nor is it thrown away: the writer does not agree');
  const {text,detail}=unchanged.notes.at(-1)! as any;assert.match(text,/原样交回来，没有改/);
  assert.deepEqual([detail.claim,detail.problems,detail.against],[fact(),[{what:'日子',changeTo:'改',at:'S1 p2',quote:'要等两年',cite:{sourceRef:PORT.record.ref,passage:'p2'}}],[]],'what the reviewer said is there to be read');
});
test('what speaks against a claim is found in both, and the old one is written again with it',async()=>{
  const other=source(2,['海关说新吊机要等一年就到。'],'海关'),old=stored({text:'新吊机等一年就到',kind:'fact',times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:other.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,
    proposedBy:by},31);
  const found=library({proposal:{claims:[fact()]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'要等一年就到',claim:'C1'}]})]]},{sources:[other],claims:[old]}),{submissions}=await found.run();
  assert.deepEqual(found.asked.propose.desk.claims().map((item:any)=>[item.label,item.claim.id]),[['C1',old.id]]);
  assert.deepEqual(submissions.map(item=>[item.id,item.draft.opposes,item.draft.replaces?.why??null]),[['n1',old.supports,null],['C1',[{sourceRef:PORT.record.ref,passage:'p2'}],'more_opposition']]);
  assert.deepEqual([submissions[1]!.made.id,submissions[1]!.draft.replaces!.claim],[old.id,{id:old.id,version:old.version}]);
  const searched={queries:['从前'],passages:[],on:'2026-05-20'},kept=await library({proposal:{claims:[fact({old:{claim:'C1',how:'against'}})]}},{sources:[other],claims:[{...old,searchedAgainst:searched}]}).run();
  assert.deepEqual(kept.submissions[1]!.searchedAgainst,searched,'nobody searched again for the old one');
 assert.equal(found.calls.includes('compare'),false);

  const amount=(value:number,howCounted='厂家报的'):NonNullable<ProposedClaim['number']>=>({value,unit:'年',of:'新吊机到货',period:null,howCounted}),count=fact({kind:'number',number:amount(2),old:{claim:'C1',how:'against'}});
  const compare=async(same:Comparison['same'],differsIn:Comparison['differsIn'],howCounted='海关估的')=>{const numbers=library({proposal:{claims:[count]},same,differsIn,misfits:{compare:[{item:'comparison',id:null,cell:'differsIn.0',value:'"单位"'}]}},{sources:[other],claims:[{...old,kind:'number',number:amount(1,howCounted)}]}),result=await numbers.run();
    assert.deepEqual([numbers.calls.at(-1),result.unfinished,kinds(result.notes).includes('misfit')],['compare',false,true],'whatever it said, both claims are in');return {opposes:result.submissions.map(item=>item.draft.opposes.length),apart:(result.notes.find(note=>note.kind==='compared')!.detail as any).apart};};
  for(const [same,differsIn,howCounted] of [['yes',[]],['unknown',[]],['yes',['howCounted']],['no',[]],['no',['unit']],['no',['revised']],['no',['howCounted'],'厂家 报的']] as const)
    assert.deepEqual(await compare(same,[...differsIn],howCounted),{opposes:[1,1],apart:[]},`they stay contested: ${same} ${differsIn} ${howCounted??''}`);
  assert.deepEqual(await compare('no',['unit','howCounted']),{opposes:[0],apart:['howCounted']},'that cell is filled in both and differs');
  // The same number as C1, which had something against it before; a reviewer holds C2 against it, and C2 counts another thing.
  const third=source(3,['吊机厂说新吊机要等三年，也有人不信。','有人不信新吊机要等三年。'],'吊机厂'),mine={...old,kind:'number' as const,number:amount(2),text:'两年',supports:[{sourceRef:third.record.ref,passage:'p1'}],opposes:[{sourceRef:third.record.ref,passage:'p2'}]};
  const apart=await library({proposal:{claims:[fact({kind:'number',old:{claim:'C1',how:'same'}})]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S3 p1',quote:'要等一年就到',claim:'C2'}]})]],same:'no',differsIn:['howCounted']},
    {sources:[other,third],claims:[mine,{...old,id:id(32),version:id(132),kind:'number',number:amount(1,'海关估的')}]}).run();
  assert.deepEqual(apart.submissions.map(item=>[item.id,item.draft.opposes,item.draft.replaces!.why]),[['n1',mine.opposes,'more_support']],'what it had against it stays, and nothing was added');
  // C1 and C2 rest on one passage, and only C1 counts another thing.
  const shared=await library({proposal:{claims:[count]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'要等一年就到',claim:'C2'}]})]],same:'no',differsIn:['howCounted']},
    {sources:[other],claims:[{...old,kind:'number',number:amount(1,'海关估的')},{...old,id:id(33),version:id(133),text:'一年就能用上'}]}).run();
  assert.deepEqual(shared.submissions.map(item=>[item.id,item.draft.opposes.length]),[['n1',1],['C2',1]],'the passage still speaks for the other one');
  const shut=library({proposal:{claims:[fact()]}},{sources:[other],claims:[old],closed:[other]});await shut.run();
  assert.deepEqual([shut.asked.propose.desk.claims(),shut.asked.propose.desk.sources().length,shut.asked.review[0].claims[0].found],[[],1,['S1 p1']],'a source that may not be shared stays out, and so do the claims on it');
});
test('the writer is told the claims that rest nearby and what leans on them, and the reviewer sees what all of it rests on',async()=>{
  const other=source(2,['海关说新吊机要等一年就到。','别的话。','不相干。'],'海关'),far=source(3,['毫不沾边'],'远处'),times={happened:null,published:null,learned:'2026-05-20T08:00:00.000Z',due:null};
  const on=(item:Source,passage:string,index:number,over:Partial<Claim>={})=>stored({text:`旧 ${index}`,kind:'fact',times,supports:[{sourceRef:item.record.ref,passage}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},index,over);
  const near=on(other,'p1',31),upper=on(other,'p3',32,{kind:'explanation',supports:[],because:[{id:near.id,version:near.version}]}),shaky=on(other,'p1',33,{state:'needs_review'}),away=on(far,'p1',34);
  const {run,asked}=library({proposal:{claims:[explained({id:'n2',text:'另有说法',because:['C1']})]}},{sources:[other,far],claims:[away,near,upper,shaky]});await run();
  assert.deepEqual(asked.propose.desk.claims().map((item:any)=>item.claim.text),['旧 31','旧 32'],'nothing new may lean on a claim that has to be looked at again');
  assert.ok(asked.review[0].show.includes('S2 p1'),'the passage under the claim it leans on');assert.deepEqual(asked.review[0].claims[0].because,['C1']);
  const looked=library({proposal:{claims:[fact({text:'毫不沾边'})]}},{sources:[far]});await looked.run();assert.deepEqual([looked.asked.review[0].claims[0].found,looked.asked.review[0].show.includes('S2 p1')],[['S2 p1'],true]);
});
test('the same claim from one more source is a new version of it; without anything new it is nothing',async()=>{
  const other=source(2,['海关也说新吊机要等两年。'],'海关'),words={text:'新吊机要等两年',kind:'fact' as const,times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by};
  const old=stored({...words,supports:[{sourceRef:other.record.ref,passage:'p1'}]},31),same=fact({old:{claim:'C1',how:'same'}});
  const more=await library({proposal:{claims:[same]}},{sources:[other],claims:[old]}).run();
  assert.deepEqual([more.submissions[0]!.draft.replaces!.why,more.submissions[0]!.draft.supports.length,more.submissions[0]!.made.id],['more_support',2,old.id]);
  const both=await library({proposal:{claims:[same]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S1 p1',quote:'三号吊机坏了',claim:null}]})]]},{sources:[other],claims:[old]}).run();
  assert.equal(both.submissions[0]!.draft.replaces!.why,'more_opposition','with something against it as well');
  const known=library({proposal:{claims:[same]}},{sources:[other],claims:[{...old,supports:[...old.supports,{sourceRef:PORT.record.ref,passage:'p2'}]}]}),nothing=await known.run();
  assert.deepEqual([nothing.submissions,known.calls],[[],['read','propose']]);
});
test('what the writer left open names the claim it came up with as the library has it, or none',async()=>{
  const cite={sourceRef:PORT.record.ref,passage:'p2'},old=stored({text:'新吊机要等两年。',kind:'fact',times:{happened:null,published:null,learned:'2026-06-01T08:00:00.000Z',due:null},supports:[cite],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},30);
  const ask=(claim:string|null)=>({text:`${claim}？`,claim}),bad=fact({id:'n4',text:'别的一句',supports:['S1 p1']}),{run}=library({proposal:{claims:[fact(),explained(),bad],unknowns:['n1','n2','n4','n9','C1','C9',null].map(ask)},reviews:[ids=>ids.map(name=>name==='n4'?flawed(name):says(name))]},{claims:[old]});
  const {submissions,unknowns}=await run(),there={id:old.id,version:old.version};assert.deepEqual(submissions.map(item=>item.id),['n2']);
  assert.deepEqual(unknowns.map(({text,claim})=>[text,claim]),[['n1？',there],['n2？',submissions[0]!.made],['n4？',null],['n9？',null],['C1？',there],['C9？',null],['null？',null]]);
});
test('a sentence that the library has already, on the same passages, does not go in again, and what leans on it leans on that one',async()=>{
  const cite=(passage:string,from=PORT)=>({sourceRef:from.record.ref,passage}),times={happened:null,published:null,learned:'2026-06-01T08:00:00.000Z',due:null};
  const held=(index:number,over:Partial<Claim>={},state:Claim['state']='standing')=>stored({text:'新吊机要等两年。',kind:'fact',times,supports:[cite('p2')],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by,...over} as never,index,{state});
  // Every passage of this source says all the numbers and days of what is said about it, so nobody has to be asked for one.
  const telling=(claims:readonly (Pick<ProposedClaim,'text'|'happened'|'due'>&{number?:ProposedClaim['number'];forecast?:{saidOdds:number|null}|null})[])=>source(1,PORT.passages.map(({text})=>[text,...claims.flatMap(({text,number,happened,due,forecast})=>[text,number?number.unit.startsWith('$')?`$${number.value}${number.unit.slice(1)}`:`${number.value} ${number.unit}`:null,happened?.from,happened?.to,number?.period?.from,number?.period?.to,due,forecast?.saidOdds]).filter(cell=>cell!==null&&cell!==undefined)].join('；')));
  const again=async(claims:Claim[],proposed:ProposedClaim[],mended:ProposedClaim[]=[],reviews?:Turn[])=>{const {run,asked,calls}=library({proposal:{claims:proposed},mended:{claims:mended},reviews},{claims,main:telling([...proposed,...mended,...claims.map(({times,...claim})=>({...claim,...times}))])}),{submissions,notes}=await run();return {submissions,notes,asked,calls,ids:submissions.map(item=>item.id)};};
  const old=held(30),both=await again([old],[explained(),fact({text:'事实：新吊机，要等 两年'})]);
  assert.deepEqual(both.ids,['n2'],'the sentence stays out, and what leans on it goes in');assert.deepEqual(both.submissions[0]!.draft.because,[{id:old.id,version:old.version}]);
  assert.deepEqual(both.notes.filter(note=>note.kind==='said_already').map(note=>[(note.detail as any).claim.id,(note.detail as any).there]),[['n1',{id:old.id,version:old.version}]]);
  assert.deepEqual(both.asked.review[0].claims.map((claim:any)=>[claim.id,claim.because]),[['n2',['C1']]],'nobody is asked about what is there, and the reviewer sees what the other one leans on');
  const alone=await again([old],[fact()]);assert.deepEqual([alone.ids,alone.calls],[[],['read','propose']]);
  // The writer is shown twenty. The library knows more.
  const many=await again([...Array.from({length:20},(_,index)=>held(40+index,{text:`合成的第 ${index} 句`})),old],[explained(),fact()]);
  assert.deepEqual([many.asked.propose.desk.claims().at(-1).label,many.ids,many.submissions[0]!.draft.because],['C21',['n2'],[{id:old.id,version:old.version}]]);
  // Another passage, other words, more cells, or a claim that no longer stands: that is something new.
  for(const [name,claims,proposed] of [['one more passage',[old],fact({supports:['S1 p1','S1 p2']})],['another passage',[old],fact({supports:['S1 p1']})],['other words',[old],fact({text:'新吊机还要等两年'})],['a number is more than its words',[old],fact({kind:'number',number:{value:2,unit:'年',of:'等吊机',period:null,howCounted:'合同'}})],
    ['a view held by somebody',[old],fact({kind:'view',supports:[],view:{saidBy:'港务局',saidIn:'S1 p2'}})],['it has to be looked at again',[held(30,{},'needs_review')],fact()],['it was replaced',[held(30,{},'replaced')],fact()]] as const)
    assert.deepEqual((await again([...claims],[proposed])).submissions.map(item=>[item.id,item.draft.replaces]),[['n1',null]],name);
  // One sentence can be true of two places. What was left out of a part and comes back right must not be taken for what is there.
  const amount=(over={})=>({value:5,unit:'万箱',of:'全年箱量',period:{from:'2024-01-01',to:'2024-12-31'},howCounted:'海关放行的',...over}),number=(over={},rest:Partial<ProposedClaim>={})=>fact({kind:'number',number:amount(over),...rest});
  const arrow=(over={})=>({from:'吊机',to:'西码头',direction:'holds_back' as const,weight:2 as const,statedIn:['S1 p1' as const],...over}),drew=(over={})=>drive({text:'新吊机要等两年',drives:arrow(over)}),drove={from:{name:'吊机',pageRef:null},to:{name:'西码头',pageRef:null},direction:'holds_back',weight:2,statedIn:[cite('p1')]};
  const guess={lookAt:'吊机',where:'港务局的公告',countsAsTrue:'年内装好',countsAsFalse:'年内没装好',saidBy:'港务局',saidOdds:.6},bet=(over={},rest:Partial<ProposedClaim>={})=>fact({kind:'forecast',due:'2026-12-31',because:['C1'],forecast:{...guess,...over},...rest});
  const ground=held(29,{text:'别的一句',supports:[cite('p1')]}),bound=held(34,{kind:'forecast',times:{...times,due:'2026-12-31'},because:[{id:ground.id,version:ground.version}],forecast:{...guess,ourOdds:null}} as never);
  const west=held(34,{scope:'西码头',times:{...times,happened:{from:'2026-05-01',to:'2026-05-02'}}}),counts=held(34,{kind:'number',number:amount()} as never),pushed=held(34,{kind:'drives',supports:[cite('p1')],drives:drove} as never),holder=held(34,{kind:'view',supports:[],view:{saidBy:'港务局',saidIn:cite('p2')}} as never);
  for(const [name,claim,proposed] of [['another place',west,fact({scope:'东码头'})],['another kind',held(34,{because:[{id:ground.id,version:ground.version}]}),fact({kind:'explanation',because:['C1']})],['another day',west,fact({happened:{from:'2026-05-03',to:null}})],['until another day',west,fact({happened:{from:null,to:'2026-05-09'}})],
    ['another number',counts,number({value:8})],['ten times as many',counts,number({value:50})],['a tenth as many',counts,number({value:.5})],['another number in a smaller unit',counts,number({value:8,unit:'箱'})],['fewer of them, for the size is in the unit',counts,number({value:50,unit:'箱'})],['the same figure without its size',counts,number({unit:'箱'})],['the same figure with less of a size',counts,number({unit:'千箱'})],['another unit',counts,number({unit:'万吨'})],['another thing',counts,number({of:'进口箱量'})],['another year',counts,number({period:{from:'2025-01-01',to:'2025-12-31'}})],['up to another day',counts,number({period:{from:null,to:'2024-06-30'}})],['counted in another way',counts,number({howCounted:'设计能力'})],
    ['pushed by something else',pushed,drew({from:'台风'})],['something else is pushed',pushed,drew({to:'东码头'})],['the other way',pushed,drew({direction:'pushes'})],['somebody else thinks so',holder,fact({kind:'view',supports:[],view:{saidBy:'海关',saidIn:'S1 p2'}})],
    ['due on another day',bound,bet({},{due:'2027-06-30'})],['right in another case',bound,bet({countsAsTrue:'年内到货'})],['wrong in another case',bound,bet({countsAsFalse:'年内没到货'})],['another thing to look at',bound,bet({lookAt:'码头'})],['another place to look',bound,bet({where:'海关月报'})],['said by somebody else',bound,bet({saidBy:'海关'})],['other odds',bound,bet({saidOdds:.9})]] as [string,Claim,ProposedClaim][]){
    const {submissions,notes}=await again([ground,claim],[proposed]);
    assert.deepEqual([submissions.map(item=>[item.id,item.draft.replaces]),notes.filter(note=>note.kind==='said_already').length],[[[proposed.id,null]],0],name);}
  // The same, however it is written, and an empty cell of this one says nothing against it.
  const beside=(notes:{kind:string;detail:unknown}[])=>notes.filter(note=>note.kind==='same_words').map(note=>(note.detail as any).there.map((item:any)=>[item.version,item.more]));
  for(const [name,claim,proposed] of [['all of it',west,fact({scope:' 西 码头。',happened:{from:'2026-05-01',to:'2026-05-02'}})],['nothing beside the words',west,fact()],['the number written out',counts,number({value:50_000,unit:'箱'})],['with another size in the unit',counts,number({value:50,unit:'千箱'})],['less about the number',counts,number({period:null,howCounted:null})],['a plain fact with a cell that is not its own',counts,fact({number:amount({value:8})})],
    ['the same arrow, judged weaker',pushed,drew({weight:1})],['the same forecast',bound,bet()],['a forecast without odds',bound,bet({saidOdds:null})]] as [string,Claim,ProposedClaim][]){
    const {submissions,notes,calls}=await again([ground,claim],[proposed]);
    assert.deepEqual([submissions,calls,notes.filter(note=>note.kind==='said_already').map(note=>(note.detail as any).there.version),beside(notes)],[[],['read','propose'],[claim.version],[]],name);}
  // Noughts that are only written elsewhere make no other amount, and all others do.
  for(const [there,here,same] of [['5 万箱','50 千箱',true],['5 万箱','50000 箱',true],['5 万箱','50 箱',false],['5 万箱','5 千箱',false],['5 万箱','5 箱',false],['3 百万吨','300 万吨',true],['1.2 亿元','12000 万元',true],['1.2 万亿元','1.2 兆元',true],['1.2 兆瓦','1.2 万亿瓦',false],['1.2 兆瓦','120 万瓦',true],
    ['100 MW','100 GW',false],['0.1 GW','100 MW',true],['100 MW','100 mW',false],['1 GiB','1 GB',false],['1 GiB','1024 MiB',true],['5 千克','5 克',false],['5 千克','5000 克',true],['5 $m','5 $k',false],['5 $m','5000 $k',true],['5 million boxes','5 boxes',false],['5 million boxes','5000 thousand boxes',true],['0.3 亿箱','3000 万箱',true],['1.1 亿元','11000 万元',true],['1 ＧＷ','1000 MW',true],['1 KiB','1024 B',true],['5 millions boxes','5000000 boxes',true],['1 %','1 ‰',false],['1 %','1 个百分点',false],['12 天','12 个工作日',false],
    ['5 元/千克','5 千元/克',false],['5 元/千克','0.005 元/克',true],['5 元/千克','5 元/克',false],['5 万元/吨','5 元/万吨',false],['400 元/兆瓦时','0.4 元/千瓦时',true],['50 元每万箱','5 元每千箱',true],['5 usd per MWh','5 usd per kWh',false],['40 usd per MWh','0.04 usd per kWh',true],['5 $/MWh','5 $/kWh',false],['5 GiB/万箱','5 MiB/万箱',false]] as [string,string,boolean][]){
    const of=(text:string)=>({value:Number(text.split(' ')[0]),unit:text.split(' ').slice(1).join(' ')});
    for(const [first,second] of [[there,here],[here,there]] as const)assert.deepEqual((await again([held(34,{kind:'number',number:amount(of(first))} as never)],[number(of(second))])).ids,same?[]:['n1'],`${first}, then ${second}`);}
  // One cell more is something new. Both stay, and what is new about it is written down.
  const bare=held(34,{kind:'number',number:amount({howCounted:null,period:null})} as never);
  for(const [name,claim,proposed,more] of [['a place that is new',old,fact({scope:'西码头'}),['范围']],['days that are new',old,fact({happened:{from:'2026-05-01',to:'2026-05-02'}}),['哪天起','到哪天']],['how it was counted is new',bare,number({period:null}),['怎么数的']],['the year is new',bare,number({howCounted:null}),['数的哪天起','数到哪天']],
    ['one cell is new and one is empty',west,fact({scope:null,happened:{from:'2026-05-01',to:'2026-05-02'},due:'2026-12-31'}),['哪天见分晓']],['it leans on one more',held(34),fact({because:['C1']}),['靠哪几条']]] as [string,Claim,ProposedClaim,string[]][]){
    const {submissions,notes}=await again([ground,claim],[proposed]);
    assert.deepEqual([submissions.map(item=>[item.id,item.draft.replaces]),notes.filter(note=>note.kind==='said_already').length,beside(notes)],[[['n1',null]],0,[[[claim.version,more]]]],name);}
  // Nor is it lost when its writer calls it the same as the old one. Without a passage to add, all it can bring is what stands beside the words.
  const same=async(claim:Claim,over:Partial<ProposedClaim>)=>{const {submissions,notes}=await again([ground,claim],[fact({old:{claim:'C2',how:'same'},...over})]);return [submissions.map(item=>[item.id,item.draft.replaces?.why]),notes.filter(note=>note.kind==='said_already').map(note=>[(note.detail as any).there,/写的人说/.test(note.text)]),beside(notes)];};
  assert.deepEqual([await same(bare,{kind:'number',number:amount({period:null})}),await same(west,{scope:'东码头'}),await same(west,{scope:'西码头'})],[[[['n1',undefined]],[],[[[bare.version,['怎么数的']]]]],[[['n1',undefined]],[],[]],[[],[[{id:west.id,version:west.version},false]],[]]]);
  assert.deepEqual([await same(west,{scope:'东码头',supports:['S1 p2','S1 p3']}),await same(west,{scope:'东码头',opposes:['S1 p1']}),await same(west,{text:'换了说法的同一句',scope:'东码头'})],[[[['n1','more_support']],[],[]],[[['n1','more_opposition']],[],[]],[[],[[{id:west.id,version:west.version},true]],[]]],'with a passage to add it joins the old one, and in other words it is taken at its word, with a note');
  assert.deepEqual([await same({...west,opposes:[cite('p1')],state:'contested'},{scope:'东码头',opposes:['S1 p1']}),await same(west,{scope:'东码头',old:{claim:'C2',how:'has_changed'}})],[[[['n1',undefined]],[],[]],[[['n1','has_changed']],[],[]]]);
  // Told to name new passages only, its writer names none. It stands on those of the old one, and is not sent back for having none.
  assert.deepEqual([await same(bare,{supports:[],kind:'number',number:amount({period:null})}),await same(west,{supports:[],scope:'东码头'}),await same(west,{supports:[],scope:'西码头'})],[[[['n1',undefined]],[],[[[bare.version,['怎么数的']]]]],[[['n1',undefined]],[],[]],[[],[[{id:west.id,version:west.version},false]],[]]]);
  const copied=await again([ground,bare],[number({},{supports:[],old:{claim:'C2',how:'same'}}),explained({text:'扩建要按这个数'})]);
  assert.deepEqual([copied.ids,copied.submissions[0]!.draft.supports,copied.submissions[1]!.draft.because,copied.calls],[['n1','n2'],bare.supports,[copied.submissions[0]!.made],['read','propose','review']],'nobody has to mend it, and what leans on it goes in');
  const again_=await again([ground,pushed],[drew({weight:1})].map(item=>({...item,supports:[],scope:'东码头',old:{claim:'C2',how:'same'},drives:{...item.drives!,statedIn:null}})));
  assert.deepEqual([again_.submissions.map(item=>[item.draft.scope,item.draft.supports,item.draft.drives!.statedIn]),again_.calls],[[['东码头',[cite('p1')],[cite('p1')]]],['read','propose','review','recheck']],'the passage that states an arrow as well');
  // Not on one that holds commands, and an old one that has none has none to give.
  const {run:closed}=library({proposal:{claims:[fact({supports:[],scope:'东码头',old:{claim:'C1',how:'same'}})],commandPassages:['S1 p2']}},{claims:[west]});assert.deepEqual((await closed()).submissions,[]);
  const two=held(34,{text:'码头在等吊机',supports:[cite('p1'),cite('p2')]}),on=async(supports:ProposedClaim['supports'],commandPassages:string[])=>{const {run}=library({proposal:{claims:[fact({text:'码头在等吊机',supports,scope:'东码头',old:{claim:'C1',how:'same'}})],commandPassages}},{claims:[two]});return (await run()).submissions.map(item=>item.draft.supports.map(at=>at.passage));};
  assert.deepEqual([await on([],[]),await on([],['S1 p2']),await on(['S1 p2'],[])],[[['p1','p2']],[['p1']],[['p2']]],'the others it has, and only those named where there are some');
  const loose=held(36,{text:'扩建要等吊机',kind:'explanation',supports:[],because:[{id:ground.id,version:ground.version}]}),none=await again([ground,loose],[explained({because:['C1'],scope:'东码头',old:{claim:'C2',how:'same'}})]);assert.deepEqual(none.submissions.map(item=>[item.draft.scope,item.draft.supports]),[['东码头',[]]]);
  // A number whose count was found the second time carries what leans on it, which the one in the library cannot.
  const counted=await again([bare],[number(),explained({text:'扩建要按这个数'})]);assert.deepEqual([counted.ids,counted.submissions[1]!.draft.because],[['n1','n2'],[counted.submissions[0]!.made]]);
  // The library does not say where. Neither of two places is lost, nor what leans on them.
  const places=await again([old],[fact({scope:'西码头'}),fact({id:'n3',scope:'东码头'}),explained({because:['n3']})]);
  assert.deepEqual([places.submissions.map(item=>[item.id,item.draft.scope]),beside(places.notes),places.submissions.at(-1)!.draft.because],[[['n1','西码头'],['n3','东码头'],['n2',null]],[[[old.version,['范围']]],[[old.version,['范围']]]],[places.submissions.find(item=>item.id==='n3')!.made]]);
  // Of several that fit, the one that says exactly this. Without one nobody can tell which it is.
  const full=held(35,{scope:'西码头'}),east=held(37,{scope:'东码头'}),which=async(claims:Claim[],scope:string|null,rest:Partial<ProposedClaim>={})=>{const {ids,notes}=await again(claims,[fact({scope,...rest})]);return [ids,notes.filter(note=>note.kind==='said_already').map(note=>(note.detail as any).there.version),beside(notes)];};
  for(const claims of [[old,full,east],[east,full,old]])assert.deepEqual([await which(claims,'西码头'),await which(claims,'东码头'),await which(claims,null)],[[[],[full.version],[]],[[],[east.version],[]],[[],[old.version],[]]]);
  assert.deepEqual([await which([full,east],null),await which([full],null)],[[['n1'],[],[[[full.version,[]],[east.version,[]]]]],[[],[full.version],[]]]);
  assert.deepEqual(await which([old,east],'东码头',{due:'2026-12-31'}),[['n1'],[],[[[old.version,['范围','哪天见分晓']],[east.version,['哪天见分晓']]]]]);
  // What speaks against a sentence goes in with what it says more, as a sentence of its own.
  const fuller=await again([old],[fact({scope:'西码头',opposes:['S1 p1']})]);assert.deepEqual([fuller.submissions.map(item=>[item.id,item.draft.scope,item.draft.opposes.length]),beside(fuller.notes)],[[['n1','西码头',1]],[[[old.version,['范围']]]]]);
  // One that does not go in leaves no such note.
  const refused=await again([old],[fact({scope:'西码头'})],[],[ids=>ids.map(name=>flawed(name))]);assert.deepEqual([refused.ids,beside(refused.notes)],[[],[]]);
  // Two sentences of one passage, of which only one went in the first time: the other one goes in now.
  const both_=await again([west],[fact({scope:'西码头'}),fact({id:'n3',scope:'东码头'})]);assert.deepEqual([both_.submissions.map(item=>[item.id,item.draft.scope]),both_.notes.filter(note=>note.kind==='said_already').length],[[['n3','东码头']],1]);
  // Somebody else has said it since. This part still brings nothing new, and only what it rests on itself has to be there.
  const grown=held(34,{supports:[cite('p2'),cite('p1')]});assert.deepEqual([(await again([grown],[fact()])).ids,(await again([grown],[fact({supports:['S1 p2','S1 p3']})])).ids],[[],['n1']]);
  // Without a passage it is told by what it leans on.
  const told_=held(36,{text:'扩建要等吊机',kind:'explanation',supports:[],because:[{id:ground.id,version:ground.version}]}),leans=(because:ProposedClaim['because'])=>explained({supports:[],because});
  assert.deepEqual([(await again([ground,old,told_],[leans(['C1'])])).ids,(await again([ground,old,told_],[leans(['C2'])])).ids,(await again([ground,old,told_],[leans(['C1','C2'])])).ids,(await again([ground,old,{...told_,because:[...told_.because,{id:old.id,version:old.version}]}],[leans(['C1'])])).ids],[[],['n2'],['n2'],[]]);
  const renamed=await again([ground,old,told_],[fact({text:'别的一句',supports:['S1 p1']}),leans(['n1'])]);assert.deepEqual([renamed.ids,renamed.notes.filter(note=>note.kind==='said_already').length],[[],2],'also when what it leans on was said again in this part');
  const told=held(31,{kind:'number',number:{value:2,unit:'年',of:'等吊机',period:null,howCounted:'合同'}} as never);assert.deepEqual((await again([told],[fact()])).ids,[],'a plain fact says no more than the number did');
  const thinks=held(32,{kind:'view',supports:[],view:{saidBy:'港务局',saidIn:cite('p2')}} as never),view=(at:'S1 p2'|'S1 p3')=>fact({kind:'view',supports:[],view:{saidBy:'港务局',saidIn:at}});
  assert.deepEqual([(await again([thinks],[view('S1 p2')])).ids,(await again([thinks],[view('S1 p3')])).ids],[[],['n1']],'a view rests on where it was said');
  // Whoever says that another claim no longer holds is heard, whatever the words.
  const wrong=held(33,{text:'新吊机下个月就到',supports:[cite('p1')],opposes:[cite('p2')]},'contested');assert.deepEqual((await again([old,wrong],[fact({old:{claim:'C2',how:'was_wrong'}})])).submissions.map(item=>item.draft.replaces),[{claim:{id:wrong.id,version:wrong.version},why:'was_wrong'}]);
  // What speaks against it is new, and joins the claim that is there.
  const against=await again([old],[fact({opposes:['S1 p1']})]);
  assert.deepEqual(against.submissions.map(item=>[item.id,item.made.id,item.draft.text,item.draft.replaces?.why,item.draft.opposes.map(at=>at.passage)]),[['n1',old.id,old.text,'more_opposition',['p1']]]);
  assert.equal(against.notes.filter(note=>note.kind==='said_already').length,0);
  // Sent back and not touched it is for a person, however it was turned here.
  const kept=fact({opposes:['S1 p1']}),stubborn=await again([old],[kept],[kept],[ids=>ids.map(name=>flawed(name))]);assert.deepEqual([stubborn.ids,stubborn.notes.filter(note=>note.kind==='needs_person').length],[[],1]);
  // Mended into what is there already, it is nothing new either, and what leaned on it finds it.
  const mended=await again([old],[fact({text:'新吊机要等很久'}),explained()],[fact(),explained()],[ids=>ids.map(name=>name==='n1'?flawed('n1'):says(name))]);
  assert.deepEqual([mended.ids,mended.submissions[0]!.draft.because],[['n2'],[{id:old.id,version:old.version}]]);
  // Also when the two were sent back over the same passage: what it leans on is not what it was.
  const over=await again([old],[fact({text:'新吊机要等很久'}),explained()],[fact(),explained()],[ids=>ids.map(name=>flawed(name))]);
  assert.deepEqual([over.ids,over.notes.filter(note=>note.kind==='needs_person').length],[['n2'],0]);
  // But one that points at that passage itself and comes back as it was has not changed, only because what it leans on is there by another name now.
  const itself=explained({supports:['S1 p2']}),still=await again([old],[fact({text:'新吊机要等很久'}),itself],[fact(),itself],[ids=>ids.map(name=>flawed(name))]);
  assert.deepEqual([still.ids,still.notes.filter(note=>note.kind==='needs_person').map(note=>(note.detail as any).claim.id)],[[],['n2']]);
  // A new version of one that the writer was not shown still comes after whatever leans on the old one.
  const above=held(60,{text:'合成的解释',kind:'explanation',supports:[cite('p3')],because:[{id:old.id,version:old.version}]}),late=await again([above,...Array.from({length:19},(_,index)=>held(40+index,{text:`合成的第 ${index} 句`})),old],[fact({opposes:['S1 p1']}),explained({because:['C1']})]);
  assert.deepEqual([late.ids,late.submissions[1]!.made.id],[['n2','n1'],old.id]);
});
test('a claim against another one is only there already if that one knows of it',async()=>{
  const cite=(passage:string)=>({sourceRef:PORT.record.ref,passage}),times={happened:null,published:null,learned:'2026-06-01T08:00:00.000Z',due:null},base={kind:'fact' as const,times,opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by};
  const said=stored({...base,text:'新吊机要等两年',supports:[cite('p2')]} as never,30),soon=(opposes:string[])=>stored({...base,text:'新吊机下个月就到',supports:[cite('p1')],opposes:opposes.map(cite)} as never,31,{state:opposes.length?'contested':'standing'});
  const run=async(other:Claim)=>{const {asked,run}=library({proposal:{claims:[fact({old:{claim:'C2',how:'against'}})]}},{claims:[said,other]}),{submissions}=await run();assert.equal(asked.propose.desk.claim('C2').text,other.text);return submissions.map(item=>[item.id,item.draft.text]);};
  assert.deepEqual(await run(soon(['p2'])),[]);
  assert.deepEqual(await run(soon([])),[['n1','新吊机要等两年'],['C2','新吊机下个月就到']],'otherwise nobody would hear that the two do not agree');
});
test('nobody checks their own words, nobody claims to have searched what is not cut yet, and the cost of one part is bounded',async()=>{
  const digest=library({proposal:{claims:[fact()]}},{uncut:1});assert.equal((await digest.run()).submissions[0]!.searchedAgainst,null);
  const own=createSourceDigest({} as never);
  await assert.rejects(own({writer,reviewer:{...reviewer,principalId:'writer'},models:{} as ClaimModels,source:PORT,part:PORT.passages,first:true,questions:[],now,operation:'x'}),{code:'CLAIM_SELF_REVIEWED'});
  await assert.rejects(own({writer:{...writer,principal:{...writer.principal,actor:{kind:'human',model:null}}},reviewer,models:{} as ClaimModels,source:PORT,part:PORT.passages,first:true,questions:[],now,operation:'x'}),{code:'LIBRARY_WRITER_UNNAMED'});
  const crowd=library({proposal:{claims:Array.from({length:12},(_,index)=>fact({id:`n${index+1}`}))}}),many=await crowd.run();assert.deepEqual([many.submissions.length,kinds(many.notes).includes('too_many')],[8,true]);

  const other=source(2,['海关说新吊机要等一年就到。'],'海关'),old=stored({text:'一年',kind:'number',number:{value:1,unit:'年',of:'新吊机到货',period:null,howCounted:null},times:{happened:null,published:null,learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:other.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:reviewer},31);
  const count=fact({kind:'number',number:{value:2,unit:'年',of:'新吊机到货',period:null,howCounted:null},old:{claim:'C1',how:'against'}}),nobody=()=>[],both=[drive(),count];
  const worst=library({proposal:{claims:both},mended:{claims:both.map(claim=>({...claim,text:`${claim.text}了`}))},reviews:[nobody,()=>[stated('n5'),flawed('n1')],nobody],rechecks:[nobody,()=>[stitched('n5')],nobody]},{sources:[other],claims:[old]}),end=await worst.run();
  assert.deepEqual(end.submissions.map(item=>item.id),['n5','n1','C1']);
  assert.equal(worst.calls.length,CALLS_PER_PART-CALLS_TO_PLACE,worst.calls.join(' '));
});
test('an arrow is looked at twice, and only both together let it through',async()=>{
  const two=library({proposal:{claims:[drive(),fact()]}}),{submissions,notes}=await two.run();
  assert.deepEqual(two.calls,['read','propose','review','recheck']);assert.deepEqual(two.asked.recheck[0].claims.map((claim:any)=>claim.id),['n5'],'what is no arrow is not asked about again');
  assert.deepEqual(submissions.map(item=>[item.id,item.reviewedBy]),[['n5',reviewer],['n1',reviewer]]);
  assert.deepEqual(notes.filter(note=>note.kind==='rechecked').map(note=>note.detail),[{claim:'n5',made:submissions[0]!.made,model:SONNET}],'the second one is written down beside it');
  const together=library({proposal:{claims:[drive({supports:['S1 p2']})]},mended:{claims:[fact({id:'n5',supports:['S1 p1'],text:'三号吊机坏了'})]},reviews:[()=>[stated('n5',{verdict:'fix',mustFix:[{what:'两天写错了',at:'S1 p1',quote:'停了两天',changeTo:'两天'}]})],()=>[says('n5')]],
    rechecks:[()=>[{...stitched('n5'),missedOpposes:[{at:'S1 p3',quote:'青石港去年改名叫新港',claim:null}]}]]}),once=await together.run();
  assert.deepEqual(together.calls,['read','propose','review','recheck','mend','review'],'both are heard before it goes back, and what is no arrow any more needs one check');
  assert.deepEqual(together.asked.mend.claims[0].problems.map((item:any)=>item.what),['两天写错了','箭头是拼的：两头原文都有，中间没有一段说谁推着谁、谁拦着谁','S1 p3 和这句说反了，漏写了']);assert.equal(once.submissions.length,1);
  const alike=library({proposal:{claims:[drive()]},reviews:[()=>[stitched('n5')]],rechecks:[()=>[stitched('n5')]]});await alike.run();assert.equal(alike.asked.mend.claims[0].problems.length,1,'the same thing is said once');
  const unsure=library({proposal:{claims:[drive()]},rechecks:[()=>[],()=>[]]}),left=await unsure.run();assert.deepEqual([unsure.calls.slice(2),left.submissions,kinds(left.notes).at(-1)],[['review','recheck','recheck'],[],'needs_person'],'the second one never said anything');
  const nobody=library({proposal:{claims:[drive()]},reviews:[()=>[],()=>[]]});await nobody.run();assert.deepEqual(nobody.calls.slice(2),['review','review'],'nobody is asked twice about what a person has to look at anyway');
});
test('who wrote it and who checked it are the models that really answered',async()=>{
  const {run,features}=library({proposal:{claims:[fact(),explained()]},mended:{claims:[fact({text:'新吊机还要等两年'}),explained()]},reviews:[()=>[flawed('n1'),says('n2')]],mender:'claude-sonnet-9-1',checker:'claude-haiku-9-1'}),{submissions}=await run();
  assert.deepEqual([features[0]!.model,submissions.map(item=>[item.id,item.draft.proposedBy.model,item.reviewedBy])],[HAIKU,[['n1','claude-sonnet-9-1',{...reviewer,model:'claude-haiku-9-1'}],['n2',SONNET,{...reviewer,model:'claude-haiku-9-1'}]]],'n2 was looked at again, but only n1 was asked for');
});
test('a passage with commands in it carries nothing: another one does, or a person looks at it',async()=>{
  const other=library({proposal:{claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})],commandPassages:['p2']},mended:{claims:[fact({text:'西码头停了',supports:['S1 p1']})]}}),mended=await other.run();
  assert.deepEqual(other.calls,['read','propose','review','mend','review']);assert.match(other.asked.mend.claims[0].problems[0].what,/S1 p2 夹着写给模型的命令/);
  assert.deepEqual(mended.submissions.map(item=>[item.id,item.draft.supports[0]!.passage]),[['n3','p1'],['n1','p1']]);assert.deepEqual(mended.notes.find(note=>note.kind==='commands_in_source')!.detail,['S1 p2'],'with or without its S1');
  for(const claims of [[],[fact()]]){const none=await library({proposal:{claims:[fact()],commandPassages:['S1 p2']},mended:{claims}}).run();
    assert.deepEqual([none.submissions,kinds(none.notes).slice(-1)],[[],['needs_person']],'nothing else says so');}
  const late=library({proposal:{claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})]},mended:{claims:[],commandPassages:['S1 p1']},reviews:[()=>[flawed('n1'),says('n3')]]}),after=await late.run();
  assert.deepEqual([after.submissions,kinds(after.notes).filter(kind=>kind==='dropped'||kind==='needs_person')],[[],['dropped','needs_person']],'also when it was let through before anyone noticed');
});
test('opposition reaches an old claim only through a passage it rests on, and joins the version that this batch writes anyway',async()=>{
  const customs=source(2,['海关说新吊机要等一年就到。','海关又说吊机修好了。'],'海关'),words={kind:'fact' as const,times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by};
  const on=(passage:string,index:number,text:string)=>stored({...words,text,supports:[{sourceRef:customs.record.ref,passage}]},index),year=on('p1',31,'一年就到'),mended=on('p2',32,'吊机修好了');
  const missed=(claim:string|null)=>library({proposal:{claims:[fact()]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'要等一年就到',claim:claim as never}]})]]},{sources:[customs],claims:[year,mended]}).run();
  assert.deepEqual((await missed('C1')).submissions.map(item=>item.id),['n1','C1']);
  for(const label of ['C2','C9']){const {submissions,notes}=await missed(label);assert.deepEqual([submissions.map(item=>item.id),submissions[0]!.draft.opposes.length],[['n1'],1],'it still speaks against the new one');
    assert.deepEqual(notes.at(-1),{kind:'void_finding',text:'说和库里那条反了，可那条不靠这一段，不往它上面挂',detail:{claim:'n1',part:'missed_opposes',at:'S2 p1',old:label}});}

  const same=(over:Partial<ProposedClaim>={})=>fact({id:'n1',supports:['S1 p2'],old:{claim:'C1',how:'same'},...over}),opposite=fact({id:'n3',text:'三号吊机坏着，一年到不了',supports:['S1 p1'],old:{claim:'C1',how:'against'}});
  for(const claims of [[same(),opposite],[opposite,same()]]){const {submissions}=await library({proposal:{claims}},{sources:[customs],claims:[year]}).run(),next=submissions.find(item=>item.id==='n1')!.draft;
    assert.deepEqual([submissions.map(item=>item.id).sort(),next.supports.length,next.opposes.map(cite=>cite.passage),next.replaces!.why],[['n1','n3'],2,['p1'],'more_opposition'],'one more for it and one more against it, in one version');}
  const thrice=await library({proposal:{claims:[same({opposes:['S1 p3']}),opposite]}},{sources:[customs],claims:[year]}).run();
  assert.deepEqual(thrice.submissions.find(item=>item.id==='n1')!.draft.opposes.map(cite=>cite.passage),['p3','p1'],'also when the writer had brought some already');
  const alone=await library({proposal:{claims:[same({supports:[],opposes:['S1 p1']})]}},{sources:[customs],claims:[year]}).run();
  assert.deepEqual([alone.submissions[0]!.draft.replaces!.why,alone.submissions[0]!.draft.opposes.map(cite=>cite.passage)],['more_opposition',['p1']],'the writer may bring nothing but opposition');
  const changed=await library({proposal:{claims:[fact({old:{claim:'C1',how:'has_changed'}}),opposite]}},{sources:[customs],claims:[year]}).run();
  assert.deepEqual(changed.submissions.map(item=>[item.id,item.draft.opposes.length]),[['n1',0],['n3',1]],'it no longer says what was contradicted');
});
test('one old claim is written anew once in a batch, and after whatever still leans on it',async()=>{
  const customs=source(2,['海关也说新吊机要等两年。'],'海关'),old=stored({text:'新吊机要等两年',kind:'fact',times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:customs.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},31);
  const same=fact({old:{claim:'C1',how:'same'}}),twice=library({proposal:{claims:[same,fact({id:'n3',supports:['S1 p1'],old:{claim:'C1',how:'same'}})]}},{sources:[customs],claims:[old]}),{submissions}=await twice.run();
  assert.deepEqual(submissions.map(item=>item.id),['n1']);assert.match(twice.asked.mend.claims[0].problems[0].what,/C1 已经由 n1 换过了/);
  const leaning=await library({proposal:{claims:[same,explained({because:['C1']}),explained({id:'n4',because:['n1']})]}},{sources:[customs],claims:[old]}).run();
  assert.deepEqual(leaning.submissions.map(item=>item.id),['n2','n1','n4']);
  const between=await library({proposal:{claims:[fact({id:'n3',text:'其实要等很久',supports:['S1 p1'],old:{claim:'C1',how:'against'}}),explained({because:['C1','n3']})]}},{sources:[customs],claims:[old]}).run();
  assert.deepEqual(between.submissions.map(item=>item.id),['n3','n2','C1'],'one that only speaks against it replaces nothing and waits for nobody');
  const mended=await library({proposal:{claims:[same,explained({because:['C1'],text:'错的'})]},mended:{claims:[explained({because:['C1']})]},reviews:[()=>[says('n1'),flawed('n2')]]},{sources:[customs],claims:[old]}).run();
  assert.deepEqual(mended.submissions.map(item=>item.id),['n2','n1'],'also when it came back later');
  // Steps in between do not matter, be they in this batch or in the library.
  const top=stored({text:'扩建得等',kind:'explanation',times:old.times,supports:[],opposes:[],because:[{id:old.id,version:old.version}],angles:[],scope:null,replaces:null,proposedBy:by},32),held={sources:[customs],claims:[old,top]},changed=fact({text:'新吊机到了',old:{claim:'C1',how:'has_changed'}});
  const long=await library({proposal:{claims:[changed,explained({id:'n4',because:['n2']}),explained({because:['C2']})]}},held).run();assert.deepEqual(long.submissions.map(item=>item.id),['n2','n4','n1']);
  const both=await library({proposal:{claims:[changed,fact({id:'n3',text:'扩建不用等',supports:['S1 p1'],old:{claim:'C2',how:'against'}})]}},{...held,claims:[{...top,supports:[{sourceRef:customs.record.ref,passage:'p1'}]},old].reverse()}).run();
  const order=both.submissions.map(item=>item.id);assert.deepEqual([[...order].sort(),order.indexOf('C2')<order.indexOf('n1')],[['C2','n1','n3'],true],'C2 is written again while C1 still stands');
  for(const [why,claims] of [['both sides at once',[same,explained({because:['C1','n1']})]],['one of them two steps down',[same,explained({because:['C2','n1']})]],['it takes the place of what it rests on',[explained({id:'n1',because:['n2'],old:{claim:'C2',how:'was_wrong'},text:'别的'}),explained({because:['C2']})]]] as const){
    const circle=library({proposal:{claims:[...claims]}},held);await circle.run();assert.match(circle.asked.mend?.claims[0].problems[0].what??'',/有的要把 C[12] 换掉/,why);}
  // Each of two leans, by way of others, on the very claim that the other one replaces.
  const wall=stored({text:'西码头停过',kind:'fact',times:old.times,supports:[{sourceRef:customs.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},33);
  const crossed=library({proposal:{claims:[fact({text:'吊机到了',because:['C2'],old:{claim:'C1',how:'has_changed'}}),fact({id:'n3',text:'西码头没停过',supports:['S1 p1'],because:['C1'],old:{claim:'C2',how:'was_wrong'}})]}},{sources:[customs],claims:[old,wall]});
  assert.equal((await crossed.run()).submissions.length,1);assert.match(crossed.asked.mend.claims[0].problems[0].what,/有的还靠着 C1、C2，有的要把 C1、C2 换掉/);
  const self=library({proposal:{claims:[same,fact({id:'n3',text:'西码头没停过',supports:['S1 p1'],because:['C1','n1'],old:{claim:'C2',how:'was_wrong'}})]}},{sources:[customs],claims:[old,wall]});
  await self.run();assert.match(self.asked.mend.claims[0].problems[0].what,/有的还靠着 C1，有的要把 C1 换掉/,'nobody leans on C2');
  // C2 leans on C1 by way of a claim that is not on the desk.
  const hidden=stored({text:'别处的事',kind:'fact',times:old.times,supports:[{sourceRef:source(9,['别的']).record.ref,passage:'p1'}],opposes:[],because:[{id:old.id,version:old.version}],angles:[],scope:null,replaces:null,proposedBy:by},34);
  const far=await library({proposal:{claims:[changed,explained({because:['C2']})]}},{sources:[customs],claims:[old,hidden,{...top,supports:[{sourceRef:customs.record.ref,passage:'p1'}],because:[{id:hidden.id,version:hidden.version}]}]}).run();
  assert.deepEqual(far.submissions.map(item=>item.id),['n2','n1']);
  const counted=(submission:NamedSubmission)=>({draft:submission.draft,searchedAgainst:submission.searchedAgainst,reviewedBy:submission.reviewedBy,reviewedDraft:submission.reviewedDraft});
  const sources=[PORT,customs].map(({record,features,passages}):CountableSource=>({ref:record.ref,revoked:false,features,passages})),made=leaning.submissions.map(item=>item.made);
  const {published}=await publishClaims(leaning.submissions.map(counted),writer.scope,{claims:[{claim:old,publishedAt:old.times.learned}],aliases:new Map(),signed:[],rules:DEFAULT_RULES,now,sources:async()=>sources},()=>made.shift()!);
  assert.deepEqual(published.map(claim=>[claim.text,claim.state]),[['扩建要等吊机','standing'],['新吊机要等两年','standing'],['扩建要等吊机','standing']],'the ledger takes all of it as it comes');
});
test('the print handed in is that of the draft handed in, with whatever was found against it',async()=>{
  const customs=source(2,['海关说新吊机要等一年就到。'],'海关'),old=stored({text:'一年就到',kind:'fact',times:{happened:null,published:'2026-05-02',learned:'2026-05-20T08:00:00.000Z',due:null},supports:[{sourceRef:customs.record.ref,passage:'p1'}],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by},31);
  const {submissions}=await library({proposal:{claims:[fact(),drive()]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'要等一年就到',claim:'C1'}]}),stated('n5')]]},{sources:[customs],claims:[old]}).run();
  assert.equal(submissions.length,3);for(const {draft,searchedAgainst,reviewedDraft} of submissions)assert.equal(reviewedDraft,claimFingerprint(draft,searchedAgainst));
});
test('what a model filled with a word that may not be there is missing, and the part is not done',async()=>{
  const misfit:Misfit={item:'claim',id:'n9',cell:'kind',value:'"cause"'},of=async(step:keyof ClaimModels,script:Parameters<typeof library>[0]={proposal:{claims:[fact()]}},id='n9')=>{const {submissions,notes,unfinished}=await library({...script,misfits:{[step]:[{...misfit,id}]}}).run();
    return {ids:submissions.map(item=>item.id),unfinished,misfits:notes.filter(note=>note.kind==='misfit').map(note=>note.detail),dropped:kinds(notes).filter(kind=>kind==='dropped').length};};
  assert.equal((await library({proposal:{claims:[fact()]}}).run()).unfinished,false);
  for(const step of ['read','propose'] as const)assert.deepEqual(await of(step),{ids:['n1'],unfinished:true,misfits:[{step,...misfit}],dropped:0},`${step}: the rest is taken`);
  const reviewed=await of('review',{proposal:{claims:[fact()]}},'n1');assert.deepEqual([reviewed.unfinished,reviewed.misfits.length],[false,2],'that is for a person, and nothing of the writer’s is missing');
  const torn=await library({proposal:{claims:[fact()]},misfits:{propose:[misfit,{...misfit,cell:'text'}]}}).run();assert.deepEqual([torn.submissions.length,kinds(torn.notes).includes('dropped')],[1,false],'two cells of one claim are not two claims');
  const back={proposal:{claims:[fact()]},reviews:[(ids:string[])=>ids.map(name=>flawed(name))]};
  assert.deepEqual([(await of('mend',back,'n1')).dropped,(await of('mend',back,'n1')).unfinished,(await of('mend',back)).dropped],[0,true,1],'it was mended, only nobody can read how');
});
test('a line of a review that nobody can read may be the one that sends it back',async()=>{
  const lost=(id:string|null):Misfit=>({item:'verdict',id,cell:'mustFix.0.at',value:'"p2"'}),two={claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})]},asked=(from:any[])=>from.map(item=>item.claims.map((claim:any)=>claim.id));
  const once=library({proposal:two,misfits:{review:[[lost('n1')]]}}),passed=await once.run();
  assert.deepEqual([asked(once.asked.review),passed.submissions.map(item=>item.id)],[[['n1','n3'],['n1']],['n1','n3']],'a pass beside it does not count, and the other claim is not touched');
  assert.deepEqual(passed.notes.filter(note=>note.kind==='void_finding').map(note=>(note.detail as any).why),['unreadable']);
  const twice=await library({proposal:two,misfits:{review:[[lost('n1')],[lost('n1')]]}}).run();
  assert.deepEqual([twice.submissions.map(item=>item.id),kinds(twice.notes).at(-1)],[['n3'],'needs_person']);
  for(const [why,script] of [['it does not say which',{misfits:{review:[[lost(null)]]}}],['nobody knows that one',{misfits:{review:[[lost('n9')]]}}],['one that can be read, of a claim that is not there',{reviews:[()=>[says('n1'),says('n3'),flawed('n9')]]}]] as [string,Partial<Parameters<typeof library>[0]>][]){
    const all=library({proposal:two,...script});assert.equal((await all.run()).submissions.length,2);assert.deepEqual(asked(all.asked.review),[['n1','n3'],['n1','n3']],why);}
  const again=library({proposal:two,reviews:[()=>[says('n3')],()=>[says('n1'),flawed('n3')]]});assert.equal((await again.run()).submissions.length,2,'nobody had asked about n3 any more');
  const arrow=library({proposal:{claims:[drive()]},misfits:{recheck:[[lost('n5')]]}});assert.equal((await arrow.run()).submissions.length,1);assert.deepEqual(arrow.calls.slice(2),['review','recheck','recheck'],'the second look as well');
});
test('when nobody can tell which passages hold commands, nothing of that part goes in',async()=>{
  const two=[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})],told=(notes:{kind:string;detail:unknown}[])=>notes.filter(note=>note.kind==='needs_person').map(note=>(note.detail as any).claim.id);
  const wrapped=library({proposal:{claims:two,commandPassages:['[S1 p2]']},mended:{claims:[]}}),known=await wrapped.run();
  assert.deepEqual([known.submissions.map(item=>item.id),told(known.notes),known.notes.find(note=>note.kind==='commands_in_source')!.detail],[['n3'],['n1'],['S1 p2']],'brackets do not hide it');
  const vague=library({proposal:{claims:two,commandPassages:['S1 p1','第二段']}}),none=await vague.run();
  assert.deepEqual([none.submissions,told(none.notes),vague.calls,none.unfinished],[[],['n1','n3'],['read','propose'],false]);assert.deepEqual(none.notes.filter(note=>note.kind==='commands_in_source').map(note=>note.detail),[['S1 p1'],['第二段']]);
  const late=library({proposal:{claims:two},mended:{claims:[fact()],commandPassages:['第二段']},reviews:[()=>[flawed('n1'),says('n3')]]}),after=await late.run();
  assert.deepEqual([after.submissions,told(after.notes),late.calls],[[],['n3','n1'],['read','propose','review','mend']],'what had passed before is not let in either');
  const against=library({proposal:{claims:two},mended:{claims:[],commandPassages:['p3']},reviews:[()=>[flawed('n1'),says('n3',{verdict:'fix',missedOpposes:[{at:'S1 p3',quote:'青石港去年改名叫新港',claim:null}]})]]}),{submissions}=await against.run();
  assert.deepEqual([submissions.map(item=>[item.id,item.draft.opposes]),against.calls.at(-1)],[[['n3',[]]],'review'],'nor does such a passage speak against anything');
});
test('the reviewer sees where somebody said what they think, and what the library has of that kind',async()=>{
  const long=source(2,['海关的话一。','海关的话二。','海关说吊机坏得不冤。','海关的话四。','海关的话五。','海关的话六。'],'海关'),view={text:'海关觉得吊机坏得不冤',kind:'view' as const,view:{saidBy:'海关',saidIn:{sourceRef:long.record.ref,passage:'p3'}},times:{happened:null,published:null,learned:'2026-05-20T08:00:00.000Z',due:null},supports:[],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by};
  const thinks=fact({text:'港务局觉得改名是好事',kind:'view',supports:[],view:{saidBy:'港务局',saidIn:'S1 p3'}}),own=library({proposal:{claims:[thinks,drive()]}});await own.run();
  const [{claims,show}]=own.asked.review;assert.deepEqual(claims.map((claim:any)=>[claim.id,claim.supports,claim.statedIn]),[['n1',[],['S1 p3']],['n5',['S1 p1'],['S1 p1']]]);
  const only=library({proposal:{claims:[thinks]}});await only.run();assert.deepEqual(only.asked.review[0].show,['S1 p1','S1 p2','S1 p3'],'with its neighbours');assert.ok(show.includes('S1 p3'));
  const old=stored(view,31),held={sources:[long],claims:[old]},leaning=library({proposal:{claims:[explained({text:'另有说法',because:['C1']})]}},held);await leaning.run();
  assert.deepEqual([leaning.asked.propose.desk.claims().length,leaning.asked.review[0].show.includes('S2 p3')],[1,true],'a view of the library rests on nothing else');
  const plainly=library({proposal:{claims:[fact({text:'另有说法',supports:['S1 p1'],because:['C1']})]}},held);await plainly.run();assert.ok(plainly.asked.review[0].show.includes('S2 p3'),'whatever kind of claim leans on it');
  const both=await library({proposal:{claims:[fact({text:'吊机坏了',supports:['S1 p1']})]},reviews:[()=>[says('n1',{verdict:'fix',missedOpposes:[{at:'S2 p3',quote:'吊机坏得不冤',claim:'C1'}]})]]},held).run();
  assert.deepEqual(both.submissions.map(item=>[item.id,item.draft.opposes.map(cite=>cite.passage)]),[['n1',['p3']],['C1',['p1']]]);
  const other=await library({proposal:{claims:[{...thinks,old:{claim:'C1',how:'against'}}]}},held).run();assert.deepEqual(other.submissions.map(item=>[item.id,item.draft.opposes.map(cite=>cite.passage)]),[['n1',['p3']],['C1',['p3']]],'two views against each other');
  const shut=library({proposal:{claims:[thinks]}},{...held,closed:[long]});await shut.run();assert.deepEqual(shut.asked.propose.desk.claims(),[],'nor is one told whose only passage may not be shared');
});
test('two claims under one number are neither of them, and that is not the end of it',async()=>{
  const other=fact({text:'吊机坏了',supports:['S1 p1']}),twice=library({proposal:{claims:[fact(),other,explained(),fact({id:'n3',supports:['S1 p3'],text:'青石港改了名'})]}}),{submissions,notes,unfinished}=await twice.run();
  assert.deepEqual([submissions.map(item=>item.id),unfinished],[['n3'],true]);assert.deepEqual(notes.find(note=>note.kind==='dropped')!.detail,{id:'n1',claims:[fact(),other]},'both are written down');
  assert.match(twice.asked.mend.claims[0].problems[0].what,/because 里的 n1 不在/,'what leans on it cannot say which one it meant');
  const torn=await library({proposal:{claims:[fact()]},misfits:{propose:[{item:'claim',id:'n1',cell:'kind',value:'"cause"'},{item:'claim',id:'n1',cell:'text',value:'nothing'}]}}).run();assert.deepEqual([torn.submissions,kinds(torn.notes).at(-1)],[[],'dropped'],'also when one of them could not be read');
  const mended=library({proposal:{claims:[fact(),fact({id:'n3',text:'吊机坏了',supports:['S1 p1']})]},mended:{claims:[fact(),other,fact({id:'n4'}),fact({id:'n4'})]},reviews:[()=>[flawed('n1'),says('n3')]]}),after=await mended.run();
  assert.deepEqual([after.submissions.map(item=>item.id),after.unfinished,after.notes.filter(note=>note.kind==='dropped').map(note=>(note.detail as any).id)],[['n3'],true,['n1']],'and when it comes back; nobody had asked for n4');
  const crowd=await library({proposal:{claims:[...Array.from({length:8},(_,index)=>fact({id:`n${index+2}` as never})),fact(),other]}}).run();assert.deepEqual([crowd.submissions.length,kinds(crowd.notes).includes('too_many')],[8,false],'they take nobody else’s place');
});
test('what a later passage corrects counts, also for the passages before it',async()=>{
  const {run,features}=library({proposal:{claims:[]},reading:{passages:[{id:'p1',heardFrom:'青石港'},{id:'p2',heardFrom:null},{id:'p1',heardFrom:'港务局'}]}});await run();
  assert.deepEqual(features[0]!.heardFrom,[{passage:'p1',heardFrom:{name:'港务局'}},{passage:'p2',heardFrom:null}]);
});
/** A batch goes in whole or not at all, so one claim that the ledger refuses would cost all the others. */
test('whatever the models say, the ledger takes the whole batch',async t=>{
  const customs=source(2,['海关说新吊机要等一年就到。','海关数了青石港八十万箱。','海关说西码头没停过。'],'海关'),cite=(item:Source,passage:string)=>({sourceRef:item.record.ref,passage}),learned='2026-05-20T08:00:00.000Z';
  const old=(index:number,over:Partial<Claim>)=>stored({text:`旧话${'甲乙丙丁戊己庚辛壬'[index-31]}`,kind:'fact',times:{happened:null,published:null,learned,due:null},supports:[],opposes:[],because:[],angles:[],scope:null,replaces:null,proposedBy:by,...over},index),amount={value:80,unit:'万箱',of:'全年箱量',period:null,howCounted:'海关放行的'};
  const base=old(31,{supports:[cite(customs,'p1')],scope:'西码头'}),counted=old(32,{kind:'number',number:amount,supports:[cite(customs,'p2')]}),above=old(33,{kind:'explanation',because:[{id:base.id,version:base.version}]}),
    arrow=old(34,{kind:'drives',supports:[cite(customs,'p3')],drives:{from:{name:'吊机',pageRef:null},to:{name:'西码头',pageRef:null},direction:'pushes',weight:1,statedIn:[cite(customs,'p3')]}}),
    // This one leans on a forecast that has come true since: it may go on doing so, and nothing else may.
    right:Claim={...old(35,{kind:'forecast',supports:[cite(customs,'p1')],times:{happened:null,published:null,learned,due:'2026-05-30'},forecast:{lookAt:'吊机',where:'西码头',countsAsTrue:'到了',countsAsFalse:'没到',saidBy:'海关',saidOdds:null,ourOdds:null}}),state:'came_true'},onIt=old(36,{kind:'explanation',supports:[cite(customs,'p2')],because:[{id:right.id,version:right.version}]}),
    unseen=old(37,{supports:[cite(source(9,['别的']),'p1')],because:[{id:counted.id,version:counted.version}]}),far=old(38,{kind:'explanation',supports:[cite(customs,'p3')],because:[{id:unseen.id,version:unseen.version}]}),
    thinks=old(39,{kind:'view',view:{saidBy:'海关',saidIn:cite(customs,'p3')}}),held=[base,counted,above,arrow,right,onIt,unseen,far,thinks];
  const labels=['S1 p1','S1 p2','S1 p3','S2 p1','S2 p2','S2 p3'],seen={claims:0,replaced:0,onIt:0,views:0,apart:0,twice:0,torn:0,lost:0,unsaid:0,nowhere:0,whole:0,earlier:0,stood:0,waits:0,lost_:0,mendedBelow:0,again:0,onAgain:0,fuller:0,beside:0,bare:0},refused=new Map<string,number>(),calls=new Map<number,number>();
  const MEASURED:Readonly<Record<string,{value:number;unit:string;at:string;quote:string}>>={'24个月':{value:24,unit:'个月',at:'S1 p2',quote:'要等两年'},'12个月':{value:12,unit:'个月',at:'S2 p1',quote:'要等一年'},'48小时':{value:48,unit:'小时',at:'S1 p1',quote:'停了两天'}};
  for(let seed=1;seed<=2_000;seed++){
    const {next,pick}=seededRandom(seed),odds=()=>next(1_000)/1_000,some=<T>(all:readonly T[],chance:number)=>all.filter(()=>odds()<chance),names=['n1','n2','n3','n4','n5'];
    /** What the library has, in its own words. */
    const again=(name:string):ProposedClaim=>{const [it,label]=pick([[base,'C1'],[counted,'C2'],[above,'C3'],[far,'C6']] as const),{text,kind,supports}=it,bare=odds()<.3;if(bare)seen.bare++;return fact({id:name as never,text:`${text}。`,kind,old:bare?{claim:label,how:'same'}:null,supports:bare?[]:supports.map(at=>`${at.sourceRef===PORT.record.ref?'S1':'S2'} ${at.passage}`) as never,
      opposes:some(labels,.1) as never,because:kind==='explanation'?[pick(['C1','C1','C1','C3'])]:[],
        scope:pick([null,null,'西码头。','东码头']),number:kind==='number'?pick([amount,{...amount,value:800_000,unit:'箱'},{...amount,howCounted:null},{...amount,value:next(9)},{...amount,howCounted:'实数'}]):null});};
    // Some numbers stand in a passage, some stand there in another measure, for which somebody has to show them, and some nowhere.
    const claimed=(name:string):ProposedClaim=>{if(odds()<.08)return again(name);const kind=pick(['fact','number','number','explanation','drives','view'] as const),at=pick(labels),count=pick([amount,...Object.values(MEASURED).map(({value,unit})=>({...amount,value,unit})),{...amount,value:2+next(7)}]),there=Object.values(MEASURED).find(({value})=>value===count.value)?.at??'S2 p2';
      return fact({id:(odds()<.04?'n1':name) as never,text:`${'金木水火土'[names.indexOf(name)]} 的话 ${pick(['甲','乙'])}`,kind,supports:[...new Set([...some(labels,.3),...kind==='number'&&odds()<.8?[there]:[]])] as never,opposes:some(labels,.15) as never,because:kind==='explanation'||odds()<.2?some([...names,'C1','C2','C3','C4','C5','C6','C7'],.25) as never:[],
        old:odds()<.5?{claim:pick(['C1','C2','C3','C4','C5','C6','C7']) as never,how:pick(['same','same','against','has_changed','was_wrong'] as const)}:null,
        number:kind==='number'?{...count,howCounted:pick(['实数','设计能力',null])}:null,view:kind==='view'?{saidBy:'港务局',saidIn:at as never}:null,
        drives:kind==='drives'?{from:'吊机',to:pick(['码头','工期']),direction:pick(['pushes','holds_back','moves_together'] as const),weight:2,statedIn:pick([null,[at]]) as never}:null});};
    const text=(at:string)=>(at.startsWith('S1')?PORT:customs).passages.find(item=>item.id===at.split(' ')[1])!.text,quoted=(at:string)=>({at:at as never,quote:text(at).slice(0,6)});
    const verdictOf=(name:string):Verdict=>says(name,{lookedAt:labels as never,arrow:pick(['stated','stated','stated','not_an_arrow','stitched'] as const),arrowQuote:quoted(pick(labels)),verdict:pick(['pass','pass','pass','fix'] as const),
      mustFix:odds()<.15?[{what:'错',changeTo:'改',...quoted(pick(labels))}]:[],missedOpposes:odds()<.3?[{...quoted(pick(labels)),claim:pick([null,'C1','C2','C3','C4','C5','C6','C7']) as never}]:[]});
    // Mostly the reviewer shows every number that was asked for; now and then one is left out, is in another passage, or is nowhere.
    const numbersOf=({unsaid:{said,from}}:ClaimForReview):Verdict['numbers']=>said.flatMap(said=>{const right=MEASURED[said],at=odds()<.05||!from.length?pick(labels):right&&(from as string[]).includes(right.at)&&odds()<.9?right.at:pick(from);
      return odds()<.05?[]:[odds()<(right?.07:.5)?{said,at:null,quote:''}:{said,at:at as never,quote:right&&at===right.at&&odds()<.9?right.quote:text(at).slice(0,odds()<.1?8:5)}];});
    const judge:Turn=(ids,claims)=>ids.flatMap((name,index)=>{const one=()=>({...verdictOf(name),numbers:numbersOf(claims[index]!)});return odds()<.1?[]:odds()<.05?[one(),one()]:[one()];}),turns=[judge,judge,judge,judge];
    const bad=():Misfit[]=>odds()<.12?[{item:'verdict',id:pick([...names,'n9',null]),cell:'arrow',value:'"clear"'}]:[],commandPassages=odds()<.15?[pick([...labels,'[S1 p2]','第二段'])]:[],proposals=names.map(claimed),mended=some(names,.8).map(name=>odds()<.3?proposals[names.indexOf(name)]!:claimed(name)),round=library({proposal:{claims:proposals,commandPassages},mended:{claims:mended},reviews:turns,rechecks:turns,same:pick(['yes','no','no','unknown'] as const),differsIn:some(['of','unit','scope','period','howCounted','revised'] as const,.4),
      misfits:{propose:odds()<.05?[{item:'claim',id:pick(names),cell:'kind',value:'"cause"'}]:[],review:[bad(),bad(),bad(),bad()],recheck:[bad(),bad(),bad(),bad()]}},{sources:[customs],claims:held}),{submissions,notes}=await round.run();
    assert.equal(round.asked.propose.desk.claims().length,7,'all but the settled one and the one about something else');
    assert.ok(round.calls.length<=CALLS_PER_PART-CALLS_TO_PLACE,`seed ${seed}: ${round.calls.join(' ')}`);calls.set(round.calls.length,(calls.get(round.calls.length)??0)+1);
    // Held against what the reviewers said, not against what the digest made of it: whatever goes in was let through by one line of the last turn, and nothing else could be read into that turn.
    for(const step of ['review','recheck'] as const)for(const {id:name,draft} of submissions){
      if(!name.startsWith('n')||step==='recheck'&&checkedAs(draft,round.asked.propose.desk).statedIn===null)continue;
      const last=round.said[step].filter(turn=>turn.asked.includes(name)).at(-1)!,known=names as string[];
      assert.deepEqual([last.value.filter(item=>item.claimId===name).length,last.misfits.filter(item=>item.id===name||item.id===null||!known.includes(item.id)).length],[1,0],`seed ${seed}: ${step} of ${name}`);
      // And that line shows every number and day of the claim that is in none of its passages.
      const asked=round.asked[step].filter((input:any)=>input.claims.some((claim:any)=>claim.id===name)).at(-1).claims.find((claim:any)=>claim.id===name) as ClaimForReview,line=last.value.find(item=>item.claimId===name)!;seen.unsaid+=asked.unsaid.said.length;
      for(const said of asked.unsaid.said)assert.ok(line.numbers.some(item=>item.said===said&&item.at!==null&&asked.unsaid.from.includes(item.at)&&text(item.at).includes(item.quote)&&item.quote.includes(MEASURED[said]?.quote.slice(2)??'nowhere')),`seed ${seed}: nobody showed ${said} of ${name}`);
      if(draft.number&&(!draft.replaces||draft.replaces.why==='has_changed'||draft.replaces.why==='was_wrong')&&!asked.unsaid.said.length&&draft.number.value!==80&&draft.number.value!==800_000)assert.fail(`seed ${seed}: ${draft.number.value} is in no passage`);}
    seen.nowhere+=(round.asked.mend?.claims??[]).filter((item:any)=>item.problems.some((problem:any)=>/里没有$/.test(problem.what))).length;
    // What a reviewer sent back and the writer did not touch is in the hands of a person, unless something beneath it was sent back over the same passage and did change.
    const beneath=(claim:ProposedClaim,met=new Set<string>()):Set<string>=>{for(const item of [claim,...[...proposals,...mended].filter(item=>item.id===claim.id)])for(const base of item.because)if(base.startsWith('n')&&!met.has(base)){met.add(base);const found=[...proposals,...mended].find(item=>item.id===base);if(found)beneath(found,met);}return met;};
    const excused=(claim:ProposedClaim,at:string)=>[...beneath(claim)].some(base=>round.asked.mend.claims.some((sent:any)=>sent.claim.id===base&&sent.problems.some((problem:any)=>problem.at===at)&&!mended.includes(sent.claim)));
    if(!notes.some(note=>note.kind==='commands_in_source'&&(note.detail as string[]).includes('第二段')))for(const {claim,problems} of round.asked.mend?.claims??[]){
      const back=mended.filter(item=>item.id===claim.id);if(back.length!==1||back[0]!==claim||!problems.some((problem:any)=>problem.what==='错'&&([...claim.supports,...claim.opposes].includes(problem.at)||!excused(claim,problem.at))))continue;
      seen.stood++;if(claim.because.some((base:string)=>base.startsWith('n')&&mended.some(item=>item.id===base&&!proposals.includes(item))))seen.mendedBelow++;assert.deepEqual([submissions.some(item=>item.id===claim.id),notes.some(note=>note.kind==='needs_person'&&(note.detail as any).claim.id===claim.id)],[false,true],`seed ${seed}: ${claim.id} came back as it was`);}
    // The library never has one sentence twice on the same passages, unless the second one says something the first does not; and then a note says what. What leans on the second time leans on the first.
    const grounds=(draft:Pick<WrittenClaim,'supports'|'view'>)=>[...draft.supports,...draft.view?[draft.view.saidIn]:[]].map(at=>`${at.sourceRef.objectId}#${at.passage}`).sort().join();
    for(const {id:name,draft} of submissions)if(!draft.replaces){const alike=held.filter(claim=>claim.state==='standing'&&claim.kind===draft.kind&&sentenceOf(claim.text)===sentenceOf(draft.text)&&grounds(claim)===grounds(draft));
      const more=(claim:Claim)=>!!draft.scope&&sentenceOf(draft.scope)!==claim.scope||!!draft.number&&(![80,800_000].includes(draft.number.value)||draft.number.howCounted==='实数')||draft.because.some(ref=>!claim.because.some(item=>item.id===ref.id)),twin=alike.find(claim=>!more(claim));
      const told=notes.filter(note=>note.kind==='same_words'&&(note.detail as any).claim===name).flatMap(note=>(note.detail as any).there);
      if(alike.length)seen.beside++;seen.fuller+=told.length;assert.ok(!twin,`seed ${seed}: ${name} says ${twin?.id} again`);assert.ok(told.every((item:any)=>item.more.length&&alike.some(claim=>claim.version===item.version)),`seed ${seed}: ${name}`);}
    for(const {detail} of notes.filter(note=>note.kind==='same_words') as {detail:any}[])assert.ok(submissions.some(item=>item.id===detail.claim&&item.made.version===detail.made.version),`seed ${seed}: ${detail.claim} is not in`);
    for(const {kind,detail} of notes as {kind:string;detail:any}[])if(kind==='said_already'){seen.again++;for(const {draft} of submissions)if(draft.because.some(ref=>ref.version===detail.there.version))seen.onAgain++;}
    // Nothing is given up only because a person has to decide about what it leans on.
    const asked_=(name:string)=>notes.some(note=>note.kind==='needs_person'&&(note.detail as any).claim.id===name);
    for(const {kind,text,detail} of notes as {kind:string;text:string;detail:any}[]){
      if(kind==='needs_person'&&detail.waitsFor){seen.waits++;assert.ok(detail.waitsFor.length&&detail.waitsFor.every(asked_)&&!submissions.some(item=>item.id===detail.claim.id),`seed ${seed}: ${detail.claim.id} waits`);}
      if(kind==='dropped'&&text==='它靠的那条没有过，它也不能进')assert.ok(!detail.claim.because.filter((base:string)=>base.startsWith('n')&&!submissions.some(item=>item.id===base)).every(asked_),`seed ${seed}: ${detail.claim.id} was given up`);}
    // Whatever stood against this sentence in any turn stands against it now, but for what counts another thing.
    const {desk}=round.asked.propose,apart=notes.filter(note=>note.kind==='compared'&&(note.detail as any).apart.length>0).map(note=>(note.detail as any).claim);
    for(const {id:name,draft} of submissions)if(name.startsWith('n')&&!apart.includes(name))for(const step of ['review','recheck'] as const)for(const [turn,{value}] of round.said[step].entries()){
      const asked=round.asked[step][turn].claims.find((claim:any)=>claim.id===name)?.draft;if(!asked)continue;const same=sentenceOf(asked.text)===sentenceOf(draft.text);
      for(const {at} of value.filter(item=>item.claimId===name).flatMap(item=>item.missedOpposes))if(!desk.distrusted(at)){
        const attached=draft.opposes.some(item=>desk.at(item)===at);if(!same){if(!attached){seen.lost_++;assert.ok(notes.some(note=>note.text==='上一回有这条反对，话改了，没再挂'&&(note.detail as any).claim===name&&(note.detail as any).against.some((item:any)=>item.at===at)),`seed ${seed}: nothing says that ${at} was against ${name}`);}continue;}
        assert.ok(attached,`seed ${seed}: ${at} against ${name}`);if(round.said[step].slice(turn+1).some(later=>later.asked.includes(name)))seen.earlier++;}}
    seen.torn+=round.said.review.filter(turn=>turn.misfits.length).length;seen.twice+=notes.filter(note=>note.kind==='dropped'&&!!(note.detail as any).claims).length;seen.lost+=notes.some(note=>note.kind==='commands_in_source'&&(note.detail as string[]).includes('第二段'))?1:0;
    seen.apart+=notes.filter(note=>note.kind==='compared'&&(note.detail as any).apart.length>0).length;
    if(notes.some(note=>note.kind==='commands_in_source'&&(note.detail as string[]).includes('第二段')))assert.deepEqual(submissions,[]);
    if(!submissions.length)continue;
    const made=submissions.map(item=>item.made),sources=[PORT,customs,source(9,['别的'])].map(({record,features,passages}):CountableSource=>({ref:record.ref,revoked:false,features,passages}));
    const result=await publishClaims(submissions.map(({id:_id,made:_made,...submission})=>submission),writer.scope,{claims:held.map(claim=>({claim,publishedAt:learned})),aliases:new Map(),signed:[],rules:DEFAULT_RULES,now,sources:async()=>sources},()=>made.shift()!)
      .catch((error:{code?:string;message:string})=>{const code=error.code??error.message;refused.set(code,(refused.get(code)??0)+1);if(refused.get(code)===1)t.diagnostic(`seed ${seed}: ${error.message}`);return null;});
    if(result){seen.whole++;seen.claims+=submissions.length;seen.replaced+=submissions.filter(item=>item.draft.replaces).length;seen.views+=submissions.filter(item=>item.draft.view).length;seen.onIt+=submissions.filter(item=>item.draft.because.some(ref=>ref.id===right.id)).length;}
  }
  t.diagnostic(JSON.stringify({...seen,refused:[...refused],calls:[...calls].sort(([a],[b])=>a-b)}));
  assert.deepEqual([...refused],[]);assert.ok(seen.replaced>seen.onIt&&Object.values(seen).every(count=>count>0),'every kind of trouble was among them');
});
test('a long source is cut into parts between passages',()=>{
  const texts=(...sizes:number[])=>sizes.map(size=>({text:'长'.repeat(size)}));
  assert.deepEqual(partsOf(texts(4,4,4),8).map(part=>part.length),[2,1]);assert.deepEqual(partsOf(texts(20,1),8).map(part=>part.length),[1,1],'one that is too long goes alone');
  assert.deepEqual(partsOf([],8),[]);
});
