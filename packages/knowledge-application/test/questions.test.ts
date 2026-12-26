import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {QuestionSchema,TakeQuestionResultSchema,type Question} from '@commerce/knowledge-contracts/v2';
import {DEFAULT_COST_ESTIMATE,DEFAULT_IMPACT,DEFAULT_UNCERTAINTY,DRY_ROUNDS,QUESTION_MOVES,afterRound,askAgain,createQuestionApplication,moveQuestion,newQuestion,questionKey,questionScope} from '../src/questions.ts';
import type {CapabilityContext} from '../src/sources.ts';

const same=(...texts:string[])=>assert.equal(new Set(texts.map(questionKey)).size,1,texts.join(' | '));
const differ=(...texts:string[])=>assert.equal(new Set(texts.map(questionKey)).size,texts.length,texts.join(' | '));
const at='2026-11-20T00:00:00.000Z',lease={takenBy:'synthetic-taker',expiresAt:'2026-11-20T01:00:00.000Z'};
const make=(from:Question['from'])=>newQuestion({text:'合成问题',parent:null,about:[],from,why:'synthetic'},{id:randomUUID(),createdAt:at,proposedBy:{principalId:'synthetic',kind:'service',model:null}});

test('spaces, width, case and punctuation do not make another question',()=>{
  same('ABC 轻土够吗？','abc轻土够吗','ＡＢＣ　轻土够吗?','「ABC」轻土够吗……');
  same('What holds back roof gardens?','what  holds back roof gardens','What holds back roof-gardens');
  same('涨了5% 对吗？','涨了５％对吗');
  same('涨了 5%，对吗','涨了5%、对吗？','涨了５％……对吗');
  same('R 5 楼何时开园','R5楼何时开园');
  same('在 3, 5 之间','在3,5之间');
  assert.notEqual(questionKey('？？'),questionKey('！'),'a text of marks only keeps its marks');
});
test('another number or another negation is always another question',()=>{
  differ('涨了 1.5 倍吗','涨了 15 倍吗','涨了 1 5 倍吗','涨了 1,5 倍吗');
  differ('增速是 -5% 吗','增速是 5% 吗','增速是 5 吗','增速是 .5% 吗','增速是 5‰ 吗');
  same('增速是 －5% 吗','增速是 - 5% 吗');
  differ('3-5 年会涨吗','35 年会涨吗','3/5 年会涨吗');
  differ('10² 够吗','102 够吗');
  differ('轻土会不会不够','轻土会不会够','轻土会不够');
  differ('is it notable','is it not able');
  differ('is a != b','is a = b');
  differ('C# 怎么样','C 怎么样');
});
test('a unit keeps its case, an amount keeps its sign, and a sentence keeps its pauses',()=>{
  differ('16Gb 够吗','16GB 够吗','16gb 够吗');same('16 GB 够吗','16GB够吗？','１６ＧＢ 够吗');
  differ('HBM 每 GB 多少钱','HBM 每 Gb 多少钱');differ('按 MW 算吗','按 mW 算吗');differ('要多少 MWh','要多少 mWh');differ('链路是几百 Gbps','链路是几百 GBps');differ('price per MB','price per Mb');
  same('HBM3E 够吗','hbm3e 够吗','Hbm3E够吗？');same('H100 GPU 缺吗','h100 gpu 缺吗');same('GB200 缺吗','gb200 缺吗');same('GPT-4o 涨价吗','gpt-4O 涨价吗');same('5 KW 够吗','5 kW 够吗');same('2026 CAPEX 多少','2026 capex 多少');same('第 3 Phase 完了吗','第 3 phase 完了吗');
  differ('要 5 M 吗','要 5 m 吗');differ('要几 M 吗','要几 m 吗');same('M 是什么','m 是什么');differ('撑 5 ms 吗','撑 5 Ms 吗');same('MS 是谁','ms 是谁');differ('压到 5 MPa 吗','压到 5 mPa 吗');
  differ('要 5 mW 吗','要 5 MW 吗');differ('要五百 mW 吗','要五百 MW 吗');differ('要几 mW 吗','要几 MW 吗');
  same('ABC 有 5 MW 吗','abc 有5MW吗');
  differ('亏了 -$5 亿吗','亏了 $5 亿吗');differ('亏了 -US$5 亿吗','亏了 US$5 亿吗');differ('亏了 -RMB 5 亿吗','亏了 RMB 5 亿吗');differ('亏了 -¥5 亿吗','亏了 ¥5 亿吗');
  same('亏了 -$5 亿吗','亏了－＄5亿吗？');
  differ('能不能停？电够吗','能不能停电？够吗','能不能停电够吗');same('能不能停？电够吗','能不能停，电够吗','能不能停 电够吗？','能不能停——电够吗');
  differ('停了，-5 度够吗','停了 -5 度够吗');
  differ('Who saw it? Alone','Who saw it alone');same('Who saw it? Alone','who saw it, alone?');
});
test('the same words about another thing, or under another question, are another question',()=>{
  const ref=(objectId:string)=>({projectId:'synthetic',spaceId:'synthetic-space',domain:'knowledge' as const,objectId,versionId:randomUUID(),contentDigest:null}),page=randomUUID(),other=randomUUID();
  const scope=(about:Parameters<typeof questionScope>[0]['about'],extra:{parent?:string;pageRef?:string}={})=>JSON.stringify(questionScope({about,parent:extra.parent??null,...extra.pageRef?{pageRef:ref(extra.pageRef)}:{}}));
  const named=(...names:string[])=>names.map(name=>({name,pageRef:null}));
  assert.notEqual(scope(named('甲厂')),scope(named('乙厂')));assert.notEqual(scope(named('甲厂')),scope([]));
  assert.equal(scope(named('甲厂','乙厂')),scope(named('乙厂','甲厂 ','甲厂')),'in any order');
  assert.equal(scope([{name:'甲厂',pageRef:ref(page)}]),scope([{name:'甲工厂',pageRef:ref(page)}]),'two names of one page');
  assert.notEqual(scope([{name:'甲厂',pageRef:ref(page)}]),scope([{name:'甲厂',pageRef:ref(other)}]));
  assert.notEqual(scope([],{parent:page}),scope([],{parent:other}));
  assert.notEqual(scope([],{pageRef:page}),scope([],{pageRef:other}),'raised on two pages without saying about what');
  assert.equal(scope(named('甲厂'),{pageRef:page}),scope(named('甲厂')),'what it is about says enough, so a person asking the same finds it');
});
test('the lane follows the origin and unset values take the named defaults',()=>{
  assert.deepEqual((['person','chat','disputed','expired','forecast_due','unknown','empty_cell'] as const).map(from=>QuestionSchema.parse(make(from)).lane),
    ['person','person','fix','fix','fix','self','self']);
  const made=make('unknown');
  assert.deepEqual([made.impact,made.uncertainty,made.costEstimate],[DEFAULT_IMPACT,DEFAULT_UNCERTAINTY,DEFAULT_COST_ESTIMATE]);
  assert.deepEqual([DEFAULT_IMPACT,DEFAULT_UNCERTAINTY,DEFAULT_COST_ESTIMATE],[2,3,5]);
});
test('a question only moves along the table',()=>{
  const states=Object.keys(QUESTION_MOVES) as Question['state'][],moved:string[]=[];
  for(const from of states)for(const to of states){
    const question:Question={...make('unknown'),state:from,lease:from==='taken'?lease:null};
    try{QuestionSchema.parse(moveQuestion(question,to,to==='taken'?lease:null));moved.push(`${from}>${to}`);}catch(error){assert.equal((error as {code?:string}).code,'QUESTION_MOVE_FORBIDDEN');}
  }
  assert.deepEqual(moved.sort(),['waiting>taken','taken>waiting','taken>taken','taken>digesting','taken>parked','digesting>waiting','digesting>answered','digesting>parked','answered>waiting','parked>waiting'].sort());
});
test('a claim that a person calls wrong goes first, and is not the same question as another claim called wrong',()=>{
  const wrongClaim={id:randomUUID(),version:randomUUID()},seed={text:'合成：这句不对',parent:null,about:[],from:'person' as const,why:'synthetic'};
  const made={id:randomUUID(),createdAt:'2026-11-20T00:00:00.000Z',proposedBy:{principalId:'synthetic',kind:'human' as const,model:null}};
  const said=QuestionSchema.parse(newQuestion({...seed,wrongClaim},made));assert.deepEqual([said.lane,said.from,said.wrongClaim],['fix','person',wrongClaim]);
  assert.deepEqual([newQuestion(seed,made).lane,newQuestion(seed,made).wrongClaim],['person',null]);
  const scope=(claim:typeof wrongClaim|null)=>JSON.stringify(questionScope({...seed,wrongClaim:claim}));
  assert.equal(scope(wrongClaim),scope({...wrongClaim}));assert.notEqual(scope(wrongClaim),scope({...wrongClaim,id:randomUUID()}));assert.notEqual(scope(wrongClaim),scope({...wrongClaim,version:randomUUID()}));
  assert.equal(scope(null),JSON.stringify(questionScope(seed)),'the keys of all other questions stay what they were');
  assert.deepEqual(askAgain({...said,state:'answered'},'person'),said);
});
test('a person asking again takes the question over and reopens it; the library only wondering again changes nothing',()=>{
  const own=make('unknown'),answered:Question={...own,state:'answered'},parked:Question={...make('person'),state:'parked'};
  assert.deepEqual(askAgain(own,'chat'),{...own,from:'chat',lane:'person'});
  assert.deepEqual(askAgain({...own,state:'taken',lease},'person'),{...own,state:'taken',lease,from:'person',lane:'person'});
  assert.deepEqual(askAgain(answered,'person'),{...own,from:'person',lane:'person',state:'waiting'});
  assert.deepEqual(askAgain(parked,'chat'),{...parked,state:'waiting'});
  for(const question of [own,answered,parked])assert.equal(askAgain(question,'unknown'),question);
  const mistake=make('disputed');
  assert.equal(askAgain(mistake,'person'),mistake,'a repair keeps its place in front of what people ask');
  assert.deepEqual(askAgain({...mistake,state:'answered'},'chat'),mistake);
  assert.equal(askAgain({...mistake,state:'answered'},'unknown').state,'answered');
});
test('something found wrong reopens the question and puts it in the fix lane, whoever asked it first',()=>{
  const own=make('unknown'),asked=make('chat');
  for(const from of ['expired','disputed','forecast_due'] as const){
    assert.deepEqual(QuestionSchema.parse(askAgain({...own,state:'answered'},from)),{...own,from,lane:'fix'},from);
    assert.deepEqual(askAgain({...own,state:'taken',lease},from),{...own,state:'taken',lease,from,lane:'fix'});
    assert.deepEqual(QuestionSchema.parse(askAgain({...asked,state:'parked'},from)),{...asked,lane:'fix'},'still asked by a person');
    const mistake=make('expired');
    assert.deepEqual(askAgain({...mistake,state:'answered'},from),mistake);assert.equal(askAgain(mistake,from),mistake);
  }
});
test('two rounds in a row without anything new lower a question by one step, never below the lowest',()=>{
  let question:Question={...make('person'),impact:3},dryRounds=0;const seen:[number,number][]=[];
  for(const foundNew of [false,true,false,false,false,false,false,false]){({question,dryRounds}=afterRound(question,dryRounds,foundNew));seen.push([question.impact,dryRounds]);}
  assert.equal(DRY_ROUNDS,2);
  assert.deepEqual(seen,[[3,1],[3,0],[3,1],[2,0],[2,1],[1,0],[1,1],[1,0]]);
  assert.deepEqual({...question,impact:3},{...make('person'),id:question.id,impact:3},'nothing else moves');
});
test('an assignment fits the contract, with the page a question hangs on and texts of any allowed length',async()=>{
  const scope={projectId:'synthetic',spaceId:'synthetic-space'},pageRef={...scope,domain:'knowledge' as const,objectId:randomUUID(),versionId:randomUUID(),contentDigest:null},now={...pageRef,versionId:randomUUID()};
  const context:CapabilityContext={scope,principal:{id:'synthetic',clientInstallationId:'synthetic',projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:['exploration_reading']},
    purpose:'exploration_reading',authorization:{actions:[],adapterIds:[],rightsPolicyIds:[]}};
  const taken:Question={...make('unknown'),text:'长'.repeat(2000),pageRef,state:'taken',lease},unused=async()=>{throw new Error('Not part of this test');};
  let readable=true;const leaseId=randomUUID(),wrongClaim={id:randomUUID(),version:randomUUID()};
  const {internal}=createQuestionApplication({port:{put:unused,settle:unused,list:unused,take:async()=>({question:taken,lease:{id:leaseId,...lease}})},
    readPage:async(_context,ref)=>{assert.deepEqual(ref,pageRef);return readable?{ref:now,title:'合成页',body:'\u{1f33f}'.repeat(3000)}:null;},
    readClaim:async(_context,ref)=>{assert.deepEqual(ref,wrongClaim);return readable?{text:'合成：错的那句'}:null;}});
  const take=async()=>TakeQuestionResultSchema.parse(await internal.take(context,{taker:'synthetic',can:['find_sources'],leaseSeconds:60})).assignment!;
  const {known,missing,...given}=await take();
  assert.deepEqual([given.lease.id,'id' in given.question.lease!],[leaseId,false],'the id comes once, beside the question');
  assert.deepEqual([known.length,known[0].pageRef,known[0].claim,missing],[1,now,null,['长'.repeat(1000)]]);
  assert.ok(known[0].text.startsWith('合成页\n\n')&&!/[\ud800-\udbff]$/.test(known[0].text));
  readable=false;assert.deepEqual((await take()).known,[]);
  Object.assign(taken,{wrongClaim,lane:'fix',from:'person'});assert.deepEqual((await take()).known,[]);
  const wrong={text:'合成：不对',parent:null,about:[],from:'person' as const,why:'synthetic',wrongClaim};
  await assert.rejects(internal.put(context,wrong),(error:{code?:string})=>error.code==='CLAIM_UNKNOWN','a claim nobody can point at');
  readable=true;await assert.rejects(internal.put(context,wrong),/Not part of this test/,'one that is there gets past the check');
  assert.deepEqual((await take()).known.map(item=>[item.claim,item.pageRef]),[[wrongClaim,null],[null,now]],'the claim called wrong comes first');
  await assert.rejects(internal.put(context,{text:'合成',parent:null,about:[{name:'别处',pageRef:{...pageRef,spaceId:'synthetic-other'}}],from:'unknown',why:'synthetic'}),(error:{code?:string})=>error.code==='REF_SCOPE_MISMATCH');
});
