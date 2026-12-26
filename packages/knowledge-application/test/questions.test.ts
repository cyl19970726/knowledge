import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {QuestionSchema,TakeQuestionResultSchema,type Question} from '@commerce/knowledge-contracts/v2';
import {DEFAULT_COST_ESTIMATE,DEFAULT_IMPACT,DEFAULT_UNCERTAINTY,DRY_ROUNDS,QUESTION_MOVES,afterRound,askAgain,createQuestionApplication,moveQuestion,newQuestion,questionKey} from '../src/questions.ts';
import type {CapabilityContext} from '../src/sources.ts';

const same=(...texts:string[])=>assert.equal(new Set(texts.map(questionKey)).size,1,texts.join(' | '));
const differ=(...texts:string[])=>assert.equal(new Set(texts.map(questionKey)).size,texts.length,texts.join(' | '));
const at='2026-11-20T00:00:00.000Z',lease={id:randomUUID(),takenBy:'synthetic-taker',expiresAt:'2026-11-20T01:00:00.000Z'};
const make=(from:Question['from'])=>newQuestion({text:'合成问题',parent:null,about:[],from,why:'synthetic'},{id:randomUUID(),createdAt:at,proposedBy:{principalId:'synthetic',kind:'service',model:null}});

test('spaces, width, case and punctuation do not make another question',()=>{
  same('ABC 轻土够吗？','abc轻土够吗','ＡＢＣ　轻土够吗?','「ABC」轻土够吗……');
  same('What holds back roof gardens?','what  holds back roof gardens','What holds back roof-gardens');
  same('涨了 5%，对吗','涨了5% 对吗？','涨了５％对吗');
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
test('a person asking again takes the question over and reopens it; the library asking again changes nothing',()=>{
  const own=make('unknown'),answered:Question={...own,state:'answered'},parked:Question={...make('person'),state:'parked'};
  assert.deepEqual(askAgain(own,'chat'),{...own,from:'chat',lane:'person'});
  assert.deepEqual(askAgain({...own,state:'taken',lease},'person'),{...own,state:'taken',lease,from:'person',lane:'person'});
  assert.deepEqual(askAgain(answered,'person'),{...own,from:'person',lane:'person',state:'waiting'});
  assert.deepEqual(askAgain(parked,'chat'),{...parked,state:'waiting'});
  for(const question of [own,answered,parked])assert.equal(askAgain(question,'unknown'),question);
  const mistake=make('disputed');
  assert.equal(askAgain(mistake,'person'),mistake,'a repair keeps its place in front of what people ask');
  assert.deepEqual(askAgain({...mistake,state:'answered'},'chat'),mistake);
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
  let readable=true;
  const {internal}=createQuestionApplication({port:{put:unused,settle:unused,list:unused,take:async()=>taken},
    readPage:async(_context,ref)=>{assert.deepEqual(ref,pageRef);return readable?{ref:now,title:'合成页',body:'\u{1f33f}'.repeat(3000)}:null;}});
  const take=async()=>TakeQuestionResultSchema.parse(await internal.take(context,{taker:'synthetic',can:['find_sources'],leaseSeconds:60})).assignment!;
  const {known,missing}=await take();
  assert.deepEqual([known.length,known[0].pageRef,known[0].claim,missing],[1,now,null,['长'.repeat(1000)]]);
  assert.ok(known[0].text.startsWith('合成页\n\n')&&!/[\ud800-\udbff]$/.test(known[0].text));
  readable=false;assert.deepEqual((await take()).known,[]);
  await assert.rejects(internal.put(context,{text:'合成',parent:null,about:[{name:'别处',pageRef:{...pageRef,spaceId:'synthetic-other'}}],from:'unknown',why:'synthetic'}),(error:{code?:string})=>error.code==='REF_SCOPE_MISMATCH');
});
