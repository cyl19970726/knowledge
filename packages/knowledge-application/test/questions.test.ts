import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {QuestionSchema,TakeQuestionResultSchema,type Question} from '@commerce/knowledge-contracts/v2';
import {DOUBT_CHARS,OWN_TURNS,doubtSeed,ENOUGH_CANNOT,IMPACT_TURNS,LOST_DIGESTS,OWN_WAITING,PERSON_ORIGINS,afterDigest,cannotBeDone,comeBack,howManyCannot,jumps,DEFAULT_COST_ESTIMATE,DEFAULT_UNCERTAINTY,DRY_ROUNDS,QUESTION_MOVES,afterRound,askAgain,asksInEarnest,backWithNothing,canTake,createQuestionApplication,impactOf,moveQuestion,newQuestion,nextInTurn,questionKey,questionScope,settleImpact,stillCannot,takerKey,turnsSoFar,waitedLongest,type Counts,type PassedBy,type Waiting,type QuestionPort,wondered} from '../src/questions.ts';
import type {CapabilityContext} from '../src/sources.ts';
import {seededRandom} from '../../../scripts/runtime/test-random.ts';

const same=(...texts:string[])=>assert.equal(new Set(texts.map(questionKey)).size,1,texts.join(' | '));
const differ=(...texts:string[])=>assert.equal(new Set(texts.map(questionKey)).size,texts.length,texts.join(' | '));
const at='2026-11-20T00:00:00.000Z',lease={takenBy:'synthetic-taker',expiresAt:'2026-11-20T01:00:00.000Z'};
const make=(from:Question['from'])=>newQuestion({text:'合成问题',parent:null,about:[],from,why:'synthetic'},{id:randomUUID(),createdAt:at,proposedBy:{principalId:'synthetic',kind:'service',model:null}});

test('width, spaces and the marks at the end do not make another question',()=>{
  same('ABC 轻土够吗？','ABC轻土够吗','ＡＢＣ　轻土够吗?',' ABC  轻土 够吗 ？！ ','ABC轻土够吗。','ABC 轻土够吗.');
  same('What holds back roof gardens?','What  holds back roof\tgardens','What holds back roof gardens !');
  same('涨了5% 对吗？','涨了５％对吗');same('增速是 －5% 吗','增速是-5%吗');same('亏了 -$5 亿吗','亏了－＄5亿吗？');same('16GB 够吗','１６ＧＢ够吗');same('3～5 年会涨吗','3~5年会涨吗');
  same('caf\u00e9 够吗','cafe\u0301 够吗');
  assert.notEqual(questionKey('？？'),questionKey('！'),'a text of marks only keeps its marks');
});
test('anything else makes another question',()=>{
  differ('涨了 1.5 倍吗','涨了 15 倍吗','涨了 1 5 倍吗','涨了 1,5 倍吗');
  differ('增速是 -5% 吗','增速是 5% 吗','增速是 5 吗','增速是 .5% 吗','增速是 5‰ 吗');
  differ('3-5 年会涨吗','35 年会涨吗','3/5 年会涨吗');differ('10² 够吗','102 够吗');differ('① 够吗','1 够吗');differ('ｱ 够吗','ア 够吗');
  differ('轻土会不会不够','轻土会不会够','轻土会不够');differ('is it notable','is it not able');differ('is a != b','is a = b');differ('C# 怎么样','C 怎么样');
  differ('16Gb 够吗','16GB 够吗','16gb 够吗');differ('单颗16GB8层够吗','单颗16Gb8层够吗');differ('每GB10美元贵吗','每Gb10美元贵吗');differ('HBM 每 GB 多少钱','HBM 每 Gb 多少钱');
  differ('按 MW 算吗','按 mW 算吗');differ('要多少 MWh','要多少 mWh');differ('链路是几百 Gbps','链路是几百 GBps');differ('price per MB','price per Mb');
  for(const [one,other] of [['M','m'],['ms','Ms'],['MPa','mPa'],['mW','MW'],['Mt','MT'],['MJ','mJ'],['MΩ','mΩ'],['PJ','pJ']])for(const amount of ['5 ','五百 ','几 ','每 '])differ(`要${amount}${one} 吗`,`要${amount}${other} 吗`);
  differ('HBM3E 够吗','hbm3e 够吗');
  differ('亏了 -$5 亿吗','亏了 $5 亿吗');differ('亏了 -US$5 亿吗','亏了 US$5 亿吗');differ('亏了 -RMB 5 亿吗','亏了 RMB 5 亿吗');differ('亏了 -¥5 亿吗','亏了 ¥5 亿吗');
  differ('能不能停？电够吗','能不能停电？够吗','能不能停电够吗');differ('停了，-5 度够吗','停了 -5 度够吗');differ('Who saw it? Alone','Who saw it alone');
  differ('轻土够吗','轻土够吗，','轻土够吗……','「轻土」够吗');
});
test('one letter, one mark or one capital that is changed anywhere makes another question, however it is dressed',t=>{
  const {next,pick}=seededRandom(7),tried=new Set<string>();
  const words=['轻土','够吗','会不会','停电','三'],plain=['GB','Gb','mW','HBM3E','roof','Is','5','1.5','-3','10²','$7','C#','MΩ','é'],marks=[...'?!.,:;-/%‰()"=。、…「」～'],signs=[...marks,...'轻不三aZmMkK059²₂ΩµÉ'];
  const isHan=(char:string|undefined)=>!!char&&/\p{Script=Han}/u.test(char),ends=(char:string)=>'?!.。'.includes(char);
  /** As short as it can be written: half width, no space that does not count, no mark at the end. */
  function text():string{let made='';for(let left=2+next(6);left>0;left-=1){const word=pick([...words,...plain]),last=[...made].at(-1);made+=(made&&!isHan(last)&&!isHan([...word][0])?pick([' ',',','?','. ']):made&&!next(4)?pick([',','?']):'')+word;}return made;}
  const dress=(bare:string)=>{const chars=[...bare];return pick(['',' ','\u3000'])+chars.map((char,at)=>(char>='!'&&char<='~'&&!next(3)?String.fromCharCode(char.charCodeAt(0)+0xfee0):char===' '?pick([' ','  ','\u3000']):char)
    +(isHan(char)||isHan(chars[at+1])?pick(['','',' ','\u00a0']):'')).join('')+pick(['','？','?!',' 。','.','！ ']);};
  for(let round=0;round<4000;round+=1){
    const bare=text(),chars=[...bare],at=next(chars.length),char=chars[at]!,flipped=char===char.toLowerCase()?char.toUpperCase():char.toLowerCase();
    const put=pick(at===chars.length-1?signs.filter(item=>!ends(item)):signs),how=next(flipped===char?3:4);
    const other=[...chars.slice(0,at),...how===0?[put]:how===1?[char,put]:how===2?[]:[flipped],...chars.slice(at+1)].join('');
    assert.equal(questionKey(dress(bare)),bare,'the three things that do not count are all that goes');
    if(other===bare)continue;
    assert.notEqual(questionKey(dress(other)),bare,`${bare} | ${other}`);tried.add(`${bare}\n${other}`);
  }
  t.diagnostic(`${tried.size} different pairs`);assert.ok(tried.size>3500,'the row does not repeat itself');
});
test('the same words about another thing, or under another question, are another question',()=>{
  const ref=(objectId:string)=>({projectId:'synthetic',spaceId:'synthetic-space',domain:'knowledge' as const,objectId,versionId:randomUUID(),contentDigest:null}),page=randomUUID(),other=randomUUID();
  const scope=(about:Parameters<typeof questionScope>[0]['about'],extra:{parent?:string;pageRef?:string}={})=>JSON.stringify(questionScope({about,parent:extra.parent??null,...extra.pageRef?{pageRef:ref(extra.pageRef)}:{}}));
  const named=(...names:string[])=>names.map(name=>({name,pageRef:null}));
  assert.notEqual(scope(named('甲厂')),scope(named('乙厂')));assert.notEqual(scope(named('甲厂')),scope([]));
  assert.equal(scope(named('甲厂','乙厂')),scope(named('乙厂','甲厂 ','甲厂')),'in any order');
  assert.equal(scope(named('OpenCo')),scope(named(' ＯｐｅｎＣＯ')),'a name goes by the key that names have everywhere, not by that of a question');assert.notEqual(scope(named('OpenCo')),scope(named('OpenCo Inc')));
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
  assert.deepEqual([made.impact,made.uncertainty,made.costEstimate],[2,DEFAULT_UNCERTAINTY,DEFAULT_COST_ESTIMATE]);
  assert.deepEqual([DEFAULT_UNCERTAINTY,DEFAULT_COST_ESTIMATE],[3,5]);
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
  const made={id:randomUUID(),createdAt:at,proposedBy:{principalId:'synthetic',kind:'human' as const,model:null}};
  const said=QuestionSchema.parse(newQuestion({...seed,wrongClaim},made));assert.deepEqual([said.lane,said.from,said.wrongClaim],['fix','person',wrongClaim]);
  assert.deepEqual([newQuestion(seed,made).lane,newQuestion(seed,made).wrongClaim],['person',null]);
  const scope=(claim:typeof wrongClaim|null)=>JSON.stringify(questionScope({...seed,wrongClaim:claim}));
  assert.equal(scope(wrongClaim),scope({...wrongClaim}));assert.notEqual(scope(wrongClaim),scope({...wrongClaim,id:randomUUID()}));assert.notEqual(scope(wrongClaim),scope({...wrongClaim,version:randomUUID()}));
  for(const other of [seed,{...seed,wrongClaim:null}])assert.deepEqual(questionScope(other),{parent:null,about:[]},'the keys of all other questions stay what they were');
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
test('the program says how much a question matters, and a model moves that by one step if it says why',()=>{
  const worked=(steps:number,...leaning:number[])=>leaning.map(count=>impactOf({steps,leaning:count}));
  assert.deepEqual([worked(0,0,1,2,3,900),worked(1,0,1),worked(2,0,1,2,3),worked(99,0,3)],[[2,3,3,3,3],[2,3],[1,2,2,3],[1,3]],'near the first question, and under how many claims');
  const said=(impact:1|2|3|undefined,impactWhy?:string)=>([1,2,3] as const).map(base=>settleImpact(base,{impact,impactWhy}));
  assert.deepEqual([said(3,'合成'),said(2,'合成'),said(1,'合成')],[[2,3,3],[2,2,2],[1,1,2]]);
  for(const silent of [said(3),said(3,''),said(1,' \n'),said(undefined,'合成')])assert.deepEqual(silent,[1,2,3],'without a reason nothing moves');
  const made=newQuestion({text:'合成',parent:null,about:[],from:'unknown',why:'synthetic',impact:3,impactWhy:'合成'},{id:randomUUID(),createdAt:at,proposedBy:{principalId:'synthetic',kind:'service',model:null}},{steps:4,leaning:0});
  assert.deepEqual([made.impact,'impactWhy' in QuestionSchema.parse(made)],[2,false]);
});
test('whoever may only ask does not hear why somebody else asked the same',async()=>{
  const unused=async()=>{throw new Error('Not part of this test');},first={...make('person'),why:'合成：别人的由头'},scope={projectId:'synthetic',spaceId:'synthetic-space'};
  const ask=async(actions:string[],merged:boolean,why='合成：我的由头')=>{const said:string[]=[],app=createQuestionApplication({port:{put:async()=>({question:first,merged}),take:unused,settle:unused,list:unused,nothingFound:unused,tried:unused},readPage:unused,readClaim:unused});
    const context:CapabilityContext={scope,principal:{id:'synthetic',clientInstallationId:'synthetic',projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:['exploration_reading'],actor:{kind:'human',model:null}},purpose:'exploration_reading',authorization:{actions:['questions:write',...actions],adapterIds:[],rightsPolicyIds:[]}};
    const answer=await app.putQuestion(context,{text:first.text,parent:null,about:[],from:'person',why,wrongClaim:null},'key',text=>void said.push(text));assert.deepEqual(answer,{merged,question:{...first,why:answer.question.why}});return [answer.question.why,said.length];};
  assert.deepEqual([await ask([],true),await ask(['questions:read'],true),await ask([],false),await ask([],true,first.why)],[['合成：我的由头',1],[first.why,0],[first.why,0],[first.why,0]]);
});
test('two rounds in a row without anything new lower a question by one step, and at the lowest they put it aside until something new comes up',()=>{
  const one=takerKey('甲','帮手'),other=takerKey('乙','帮手');
  let question:Question={...make('person'),impact:3},dry:Counts={dryRounds:0,impactWas:null,passedBy:{[one]:'not_found',[other]:'cannot_do'}};const seen:[number,number,string][]=[],out=():Question=>({...question,state:'taken',lease});
  const round=(foundNew:boolean)=>{const {question:next,...rest}=afterRound(out(),dry,foundNew);question=next;dry=rest;return [question.impact,dry.dryRounds,question.state] as [number,number,string];};
  for(const foundNew of [false,true,false,false,false,false,false,false])seen.push(round(foundNew));
  assert.equal(DRY_ROUNDS,2);
  assert.deepEqual(seen,[[3,1,'waiting'],[3,0,'waiting'],[3,1,'waiting'],[2,0,'waiting'],[2,1,'waiting'],[1,0,'waiting'],[1,1,'waiting'],[1,0,'parked']]);
  assert.deepEqual({...question,impact:3,state:'waiting'},{...make('person'),id:question.id,impact:3},'nothing else moves');
  assert.deepEqual(dry,{dryRounds:0,impactWas:3,passedBy:{[other]:'cannot_do'}},'once it comes back everybody looks again, but for whoever cannot');
  assert.deepEqual(comeBack(question,dry),{question:{...question,state:'waiting',impact:3},dryRounds:0,impactWas:null,passedBy:{[other]:'cannot_do'}},'something new, and it is worth again what it was worth at first');
  // One that began at the lowest has no step to go down.
  question={...make('unknown'),impact:1};dry={dryRounds:0,impactWas:null,passedBy:{[one]:'not_found',[other]:'cannot_do'}};assert.deepEqual([round(false),round(false),dry],[[1,1,'waiting'],[1,0,'parked'],{dryRounds:0,impactWas:1,passedBy:{[other]:'cannot_do'}}]);
  for(const state of ['answered','digesting','taken'] as const)assert.equal(comeBack({...question,state,lease:state==='taken'?lease:null},dry).question.state,state,'only one that was put aside moves');
  assert.deepEqual([...['person','chat','disputed','expired','forecast_due','unknown','empty_cell'] as const].map(asksInEarnest),[true,true,true,true,true,false,false]);
});
test('what a writer left open is a question of its own only if it reads as one, and says where it came from',()=>{
  const ref={projectId:'synthetic',spaceId:'synthetic-space',domain:'source' as const,objectId:randomUUID(),versionId:randomUUID(),contentDigest:null},claim={id:randomUUID(),version:randomUUID()},from={name:'三号吊机',pageRef:null},to={name:'西码头',pageRef:null};
  const seed=(text:string,drives:{from:typeof from;to:typeof to}|null=null)=>doubtSeed({text,parent:null,claim,sourceRef:ref,drives}),reads=(text:string)=>seed(text)!==null;
  const {why,...rest}=seed(' 三号吊机哪天能修好？ ',{from,to})!;assert.deepEqual(rest,{text:'三号吊机哪天能修好？',parent:null,about:[from,to],from:'unknown',cameFrom:{claim,sourceRef:ref}});assert.ok(why);
  const question=QuestionSchema.parse(newQuestion(seed('三号吊机哪天能修好？')!,{id:randomUUID(),createdAt:'2026-11-20T00:00:00.000Z',proposedBy:{principalId:'synthetic',kind:'agent',model:'synthetic'}}));
  assert.deepEqual([question.lane,question.from,question.about,question.cameFrom,question.reviewedBy],['self','unknown',[],{claim,sourceRef:ref},null]);
  assert.deepEqual([wondered(question),wondered({...question,from:'person'}),wondered({...question,from:'forecast_due'}),wondered({...question,cameFrom:null}),OWN_WAITING],[true,false,true,false,30]);
  assert.deepEqual(['When?','“哪天修好？”','哪天修好（最早）？ ',`${'长'.repeat(DOUBT_CHARS-1)}？`].map(reads),[true,true,true,true]);
  assert.deepEqual(['','？','哪天修好','哪天修好？告诉我。','先做这个。\n哪天修好？','先做这个。\u2028哪天修好？',`${'长'.repeat(DOUBT_CHARS)}？`,'哪天\u200b修好？','先看 synthetic\ufe0f.test ，哪天修好？'].map(reads),Array(9).fill(false));
  // Whatever may be an address keeps it a note, in full width as well.
  for(const address of ['https://synthetic','HTTPS：／／synthetic','synthetic.test/x','SYNTHETIC．TEST','synthetic。test','合成.公司','合成.中国','合成.中國','合成.网络','合成.網絡','合成.рф','10.0.0.1','１０．０．０．１：８０８０','fe80::1','fe80:1:2:3:4:5:6:7','port:8080','a@synthetic','a＠合成','a.sh','合成.集团','合成.在线','合成.香港','合成。test','हिन्दी.test','合成.भारत','localhost/x','//synthetic/x','http:/synthetic/x','file:/synthetic','\\\\synthetic\\x'])assert.equal(reads(`先看 ${address} ，哪天修好？`),false,address);
  for(const text of ['先修 1.5 倍的，哪天修好？','坏了。哪天修好？','坏了……哪天修好？','1.吊机哪天修好？','2026.12.27.1 那天修好了吗？','从 10:30 到 11:30 修得好吗？','甲：乙 3:2 赢了吗？','It broke. When will it work?','1.6T 的哪天有？'])assert.equal(reads(text),true,text);
});
test('an assignment fits the contract, with the page a question hangs on and texts of any allowed length',async()=>{
  const scope={projectId:'synthetic',spaceId:'synthetic-space'},pageRef={...scope,domain:'knowledge' as const,objectId:randomUUID(),versionId:randomUUID(),contentDigest:null},now={...pageRef,versionId:randomUUID()};
  const context:CapabilityContext={scope,principal:{id:'synthetic',clientInstallationId:'synthetic',projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:['exploration_reading']},
    purpose:'exploration_reading',authorization:{actions:[],adapterIds:[],rightsPolicyIds:[]}};
  const taken:Question={...make('unknown'),text:'长'.repeat(2000),pageRef,state:'taken',lease},unused=async()=>{throw new Error('Not part of this test');};
  let readable=true;const leaseId=randomUUID(),wrongClaim={id:randomUUID(),version:randomUUID()},broken=async()=>{throw new Error('synthetic break');},none=async()=>null;
  const {internal}=createQuestionApplication({port:{put:unused,settle:unused,list:unused,nothingFound:unused,tried:async()=>[],take:async()=>({question:taken,lease:{id:leaseId,...lease}})},
    readPage:async(_context,ref)=>{assert.deepEqual(ref,pageRef);return readable?{ref:now,title:'合成页',body:'\u{1f33f}'.repeat(3000)}:null;},
    readClaim:async(_context,ref)=>{assert.deepEqual(ref,wrongClaim);return readable?{text:'合成：错的那句'}:null;}});
  const take=async()=>TakeQuestionResultSchema.parse(await internal.take(context,{taker:'synthetic',can:['find_sources'],leaseSeconds:60})).assignment!;
  const {known,missing,...given}=await take();
  assert.deepEqual([given.lease.id,'id' in given.question.lease!],[leaseId,false],'the id comes once, beside the question');
  assert.deepEqual([known.length,known[0].pageRef,known[0].claim,missing],[1,now,null,['长'.repeat(1000)]]);
  assert.ok(known[0].text.startsWith('合成页\n\n')&&!/[\ud800-\udbff]$/.test(known[0].text));
  readable=false;assert.deepEqual((await take()).known,[]);
  const called={wrongClaim,lane:'fix' as const,from:'person' as const},grown={cameFrom:{claim:wrongClaim,sourceRef:{...pageRef,domain:'source' as const}}};
  // The question is out under a lease by then, so whoever took it gets it whatever becomes of the page or the claim.
  const able={...context,authorization:{...context.authorization,actions:['questions:take']}},want={taker:'synthetic',can:['find_sources' as const],leaseSeconds:60};
  for(const [read,hangsOn,warned] of [[broken,{pageRef},1],[none,{pageRef},1],[broken,{pageRef:null},0],[broken,{pageRef,...called},2],[none,{pageRef:null,...called},1],[broken,{pageRef,...grown},3],[none,{pageRef:null,...grown},2]] as const){
    const app=createQuestionApplication({port:{put:unused,settle:unused,list:unused,nothingFound:unused,tried:async()=>[],take:async()=>({question:{...taken,...hangsOn},lease:{id:leaseId,...lease}})},readPage:read,readClaim:read,onUnread:id=>void unread.push(id)}),warnings:string[]=[],unread:string[]=[];
    const {assignment}=TakeQuestionResultSchema.parse(await app.takeQuestion(able,want,'key',text=>void warnings.push(text)));
    assert.deepEqual([assignment!.lease.id,assignment!.known,warnings.length,unread],[leaseId,[],warned,read===broken?Array(warned-('cameFrom' in hangsOn?1:0)).fill(taken.id):[]]);
  }
  // It is told which of the two it is that nobody could read, and that nobody has looked at what the library wondered about, until a person asks the same.
  const own='这道题是库从一份原件里自己提的',askedToo={...grown,from:'person' as const,lane:'person' as const};
  for(const [hangsOn,there,said] of [[called,true,[]],[grown,true,[own]],[askedToo,true,[]],[called,false,['这道题指着一句判断说不对']],[grown,false,[own,'这道题是从一句判断引出来的']]] as const){const warnings:string[]=[];
    const app=createQuestionApplication({port:{put:unused,settle:unused,list:unused,nothingFound:unused,tried:async()=>[],take:async()=>({question:{...taken,...hangsOn},lease:{id:leaseId,...lease}})},readPage:async()=>({ref:now,title:'合成页',body:'合成'}),readClaim:async()=>there?{text:'合成'}:null});
    await app.takeQuestion(able,want,'key',text=>void warnings.push(text));assert.deepEqual(warnings.map(text=>text.split('，')[0]),said);}
  Object.assign(taken,grown);readable=true;assert.deepEqual((await take()).known.map(item=>[item.claim,item.text.slice(0,3)]),[[wrongClaim,'合成：'],[null,'合成页']],'and so does the claim that a question of its own came up with');readable=false;
  Object.assign(taken,called);assert.deepEqual((await take()).known,[]);
  const wrong={text:'合成：不对',parent:null,about:[],from:'person' as const,why:'synthetic',wrongClaim};
  await assert.rejects(internal.put(context,wrong),(error:{code?:string})=>error.code==='CLAIM_UNKNOWN','a claim nobody can point at');
  readable=true;await assert.rejects(internal.put(context,wrong),/Not part of this test/,'one that is there gets past the check');
  assert.deepEqual((await take()).known.map(item=>[item.claim,item.pageRef]),[[wrongClaim,null],[null,now]],'the claim called wrong comes first');
  await assert.rejects(internal.put(context,{text:'合成',parent:null,about:[{name:'别处',pageRef:{...pageRef,spaceId:'synthetic-other'}}],from:'unknown',why:'synthetic'}),(error:{code?:string})=>error.code==='REF_SCOPE_MISMATCH');
});
test('whoever found nothing cost it a round, whoever cannot do it says nothing about it until enough have said so',()=>{
  const held:Question={...make('person'),impact:3,state:'taken',lease},none:Counts={dryRounds:0,impactWas:null,passedBy:{}},free:Question={...held,state:'waiting',lease:null};
  const by=(identity:string,name='帮手')=>takerKey(identity,name),once=backWithNothing(held,none,'not_found',by('甲'));assert.deepEqual(once,{question:free,dryRounds:1,impactWas:null,passedBy:{[by('甲')]:'not_found'}});
  assert.deepEqual(backWithNothing(held,once,'not_found',by('乙')),{question:{...free,impact:2},dryRounds:0,impactWas:3,passedBy:{[by('甲')]:'not_found',[by('乙')]:'not_found'}},'the second in a row, whoever it was');
  let so:ReturnType<typeof backWithNothing>=once;const states:string[]=[];
  const told=[by('乙'),by('乙'),by('乙','二号'),by('乙','三号'),by('乙','四号'),by('丙'),by('丁')];for(const who of told){so=backWithNothing(held,so,'cannot_do',who);states.push(so.question.state);assert.deepEqual([so.question.impact,so.question.lease,so.dryRounds,so.impactWas],[3,null,1,null]);}
  assert.deepEqual([ENOUGH_CANNOT,states],[3,[...told.slice(1).map(()=>'waiting'),'parked']],'one identity is one, however often and under however many names it says so, and one who found nothing is none');
  assert.deepEqual([so.passedBy,howManyCannot(so.passedBy)],[Object.fromEntries(told.slice(1).map(who=>[who,'cannot_do'])),3],'who they were stays with it, by name, and is counted by identity');
  assert.deepEqual(comeBack(so.question,so),{question:free,dryRounds:0,impactWas:null,passedBy:{}},'whatever brings it back asks all of them again');
  const two={...so,passedBy:{[by('乙')]:'cannot_do',[by('乙','二号')]:'cannot_do',[by('丙')]:'cannot_do',[by('甲')]:'not_found'} as PassedBy};assert.deepEqual(comeBack(so.question,two).passedBy,stillCannot(two.passedBy),'and one that was put aside for something else does not');
  const cannot=(...who:string[])=>cannotBeDone(Object.fromEntries(who.map(key=>[key,'cannot_do' as const])));
  assert.deepEqual([cannot(by('甲'),by('乙'),by('丙')),cannot(by('甲'),by('乙'),by('乙','二号')),cannotBeDone({[by('甲')]:'cannot_do',[by('乙')]:'cannot_do',[by('丙')]:'not_found'})],[true,false,false]);
  assert.throws(()=>backWithNothing(free,none,'not_found','甲'),(error:{code?:string})=>error.code==='QUESTION_MOVE_FORBIDDEN');
  assert.equal(new Set([takerKey('甲','乙'),takerKey('甲乙',''),takerKey('甲","乙',''),takerKey('甲',' 乙')]).size,4,'one identity has many helpers, and no two of them are taken for one');
  assert.deepEqual([canTake(['write_report']),canTake(['find_sources']),canTake(['try_it']),canTake(['write_report','try_it'])],[false,true,true,true]);
});
test('all the sources handed in for a question are one round, and one that could not be worked through is none',()=>{
  const one=takerKey('甲','帮手'),other=takerKey('乙','帮手');
  const out:Question={...make('person'),impact:3,state:'digesting'},free:Question={...out,state:'waiting'},before={dryRounds:1,impactWas:null,passedBy:{[one]:'not_found',[other]:'cannot_do'} as PassedBy,lostDigests:1};
  assert.deepEqual(afterDigest(out,before,{foundNew:false,failed:false}),{question:{...free,impact:2},dryRounds:0,impactWas:3,passedBy:before.passedBy,lostDigests:0});
  for(const failed of [false,true])assert.deepEqual(afterDigest(out,before,{foundNew:true,failed}),{question:free,dryRounds:0,impactWas:null,passedBy:{[other]:'cannot_do'},lostDigests:0},'something new from one of them is enough');
  const lost=afterDigest(out,before,{foundNew:false,failed:true});assert.deepEqual(lost,{...before,question:free,lostDigests:2},'nobody knows whether there was anything in it');
  assert.deepEqual([LOST_DIGESTS,afterDigest(out,lost,{foundNew:false,failed:true})],[3,{...lost,question:{...free,state:'parked'},lostDigests:3,passedBy:{[other]:'cannot_do'}}]);
});
test('what was looked for in vain reaches the next taker, and only somebody who may take questions can say so',async()=>{
  const scope={projectId:'synthetic',spaceId:'synthetic-space'},unused=async()=>{throw new Error('Not part of this test');},taken:Question={...make('unknown'),state:'taken',lease},leaseId=randomUUID(),tried=[{searched:['合成的词'],note:'合成：没有',at}];
  const may=(...actions:string[]):CapabilityContext=>({scope,principal:{id:'synthetic',clientInstallationId:'synthetic',projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:['exploration_reading']},purpose:'exploration_reading',authorization:{actions,adapterIds:[],rightsPolicyIds:[]}});
  const seen:unknown[]=[],said={questionId:taken.id,leaseId,why:'not_found' as const,searched:['合成的词'],note:'合成：没有'},port:QuestionPort={put:unused,settle:unused,list:unused,take:async()=>({question:taken,lease:{id:leaseId,...lease}}),tried:async(_context,id)=>{assert.equal(id,taken.id);return tried;},
    nothingFound:async(_context,request,key,mayRead)=>{seen.push([request,key,mayRead]);return taken;}};
  const app=(over:Partial<QuestionPort>={},unread:string[]=[])=>createQuestionApplication({port:{...port,...over},readPage:unused,readClaim:unused,onUnread:id=>void unread.push(id)}),want={taker:'synthetic',can:['find_sources' as const],leaseSeconds:60};
  assert.deepEqual(TakeQuestionResultSchema.parse(await app().takeQuestion(may('questions:take'),want,'key')).assignment!.tried,tried);
  const unread:string[]=[],warnings:string[]=[],{assignment}=await app({tried:async()=>{throw new Error('synthetic break');}},unread).takeQuestion(may('questions:take'),want,'key',text=>void warnings.push(text));
  assert.deepEqual([assignment!.lease.id,assignment!.tried,warnings.length,unread],[leaseId,[],1,[taken.id]],'the question goes out whatever becomes of that');
  assert.equal(await app().nothingFound(may('questions:take'),said,'key'),taken);await app().nothingFound(may('questions:take','questions:read'),said,'other');
  assert.deepEqual(seen,[[said,'key',false],[said,'other',true]]);
  await assert.rejects(app().nothingFound(may('questions:read','questions:write','sources:write'),said,'key'),(error:{code?:string})=>error.code==='CAPABILITY_FORBIDDEN');
  for(const [cell,broken] of [['searched.1',{searched:['好的','坏\ud800的']}],['note',{note:'合成\0'}]] as [string,Partial<typeof said>][])
    await assert.rejects(app().nothingFound(may('questions:take'),{...said,...broken},'key'),(error:{code?:string;message:string})=>error.code==='TEXT_NOT_STORABLE'&&error.message.includes(cell));
  assert.equal(seen.length,2);
});
test('a mistake first but not twice running, then people and the library in turn, and inside a lane the impacts in turn',()=>{
  const kind=(name:string)=>{const [lane,impact]=name.split(' ');return {lane,impact:Number(impact)} as Pick<Question,'lane'|'impact'>;},had=(...lanes:[Question['lane'],number][])=>lanes.map(([lane,times])=>({lane,times}));
  const next=(open:string[],...before:[Question['lane'],number][])=>{const got=nextInTurn(open.map(kind),had(...before));return got&&`${got.lane} ${got.impact}`;},all=['self 1','person 1','fix 1','self 3','person 3','fix 3','self 2','person 2','fix 2'];
  assert.deepEqual([IMPACT_TURNS,[...PERSON_ORIGINS].sort()],[[3,2,3,1,3,2],['chat','person']]);
  for(const [open,before,is] of [[[],[],null],[all,[],'fix 3'],[all,[['fix',1]],'person 3'],[all,[['person',1],['fix',1]],'fix 2'],[all,[['fix',2],['person',1]],'self 3'],[all,[['fix',3],['self',1],['person',1]],'person 2'],[all,[['self',7],['fix',3],['person',3]],'fix 1'],
    [['self 2','person 2'],[],'person 2'],[['self 2'],[['self',9]],'self 2'],[['fix 1'],[['fix',4],['self',1]],'fix 1'],[['self 1','fix 1'],[['fix',4],['self',1]],'self 1'],[['person 1','fix 1'],[['fix',4],['person',1]],'person 1'],[['self 1','person 1'],[['person',1]],'self 1'],[['self 1','person 1'],[['self',1],['person',1]],'person 1'],
    [['self 1','self 2'],[['person',1]],'self 2'],[['self 1','self 3'],[['person',1],['self',1]],'self 3'],[['self 1','self 3'],[['person',1],['self',3]],'self 1'],[['self 3','self 2'],[['person',1],['self',3]],'self 3'],[['self 1','self 2'],[['person',1],['self',9]],'self 1'],[['self 1','self 2'],[['person',1],['self',6]],'self 2']] as [string[],[Question['lane'],number][],string|null][])
    assert.equal(next(open,...before),is,`${open.join(', ')} after ${JSON.stringify(before)}`);
});
type Item={name:string;question:Question;counts:Counts;line:Waiting};
/** The ledger in a few lines: what goes out by the real rules, and what comes of it by a script. Who comes is an identity, or one of its names as `甲/one`. */
function days(rounds:number,first:[string,Question['from'],1|2|3][],outcome:(name:string)=>'new'|'none'|'dead',born:(round:number)=>[string,Question['from'],1|2|3][]=()=>[],who=(_round:number)=>'甲',cannot=(_who:string,_name:string)=>false,askedAgain=(_round:number,_out:string[]):string[]=>[]){
  let clock=0;const made=([name,from,impact]:[string,Question['from'],1|2|3]):Item=>({name,question:{...make(from),impact},counts:{dryRounds:0,impactWas:null,passedBy:{}},line:{id:name,asked:clock++,taken:null,again:null}}),items=first.map(made),had:{who:string;lane:Question['lane'];at:number}[]=[],out:string[]=[],jumped=new Map<string,boolean>();
  for(let round=0;round<rounds;round++){items.push(...born(round).map(made));for(const name of askedAgain(round,out))items.find(item=>item.name===name)!.line.again=clock++;
    const taker=who(round),identity=taker.split('/')[0]!,theirs=had.filter((item,at)=>item.who.split('/')[0]===identity&&(item.who===taker||had.slice(0,at).filter(({who})=>who===item.who).length<OWN_TURNS));
    const open=items.filter(item=>item.question.state==='waiting'&&!cannot(taker,item.name)),next=nextInTurn(open.map(item=>item.question),turnsSoFar(theirs.map(item=>({lane:item.lane,own:item.who===taker,times:1,last:item.at}))));if(!next){out.push('');continue;}
    const kind=`${next.lane} ${next.impact}`,alike=open.filter(({question})=>question.lane===next.lane&&question.impact===next.impact),first=waitedLongest(alike.map(({line})=>line),[kind,`${kind} ${taker}`].some(key=>jumped.get(key)))!,item=alike.find(({line})=>line===first)!;
    out.push(item.name);for(const key of [kind,`${kind} ${taker}`])jumped.set(key,jumps(first));item.line.taken=clock++;had.push({who:taker,lane:next.lane,at:item.line.taken});
    const came=outcome(item.name);if(came!=='dead'){const {question,...counts}=afterRound({...item.question,state:'digesting'},item.counts,came==='new');item.question=question;item.counts=counts;}}
  return {out,count:(...names:string[])=>out.filter(name=>names.some(start=>name.startsWith(start))).length,parked:items.filter(item=>item.question.state==='parked').map(item=>item.name)};}
test('nobody waits for ever: not behind one that kills every worker, not behind those that always bring something, not behind a heap of small ones',()=>{
  const asked:[string,Question['from'],1|2|3][]=[['甲','person',3],['乙','person',3],['丙','person',2]],always=()=>'new' as const,small=(name:string)=>name.startsWith('小')?'none' as const:'new' as const;
  const each=({count}:ReturnType<typeof days>,...names:string[])=>names.map(name=>count(name));
  assert.deepEqual(each(days(60,asked,name=>name==='甲'?'dead':'new'),'甲','乙','丙'),[20,20,20],'one that kills every worker costs its own turns and no more');
  const rich=days(60,[...asked,['丁','unknown',2]],name=>'甲乙'.includes(name)?'new':'none');assert.deepEqual([each(rich,'甲','乙','丙','丁'),rich.parked],[[26,26,4,4],['丙','丁']],'those of less impact get their turns, and come to an end');
  const heap=days(60,asked,small,round=>['a','b','c'].map(name=>[`小${round}${name}`,'unknown',2]));assert.deepEqual([heap.count('甲','乙','丙'),each(heap,'甲','乙','丙')],[30,[10,10,10]],'half of it is for what people asked, and none of theirs waits');
  const mistake=days(60,[...asked,['错','disputed',3]],name=>name==='错'?'dead':'new');assert.deepEqual(each(mistake,'错','甲','乙','丙'),[30,10,10,10],'a mistake that kills every worker takes every other turn and no more');
  assert.equal(days(20,asked,always,round=>round===10?[['错','disputed',1]]:[]).out.indexOf('错'),10,'one that comes in goes out at once');
  const old=Array.from({length:100},(_,index)=>[`小${index}`,'unknown',1] as [string,'unknown',1]),late=days(300,[...asked,...old],small,round=>round===10?[['急','unknown',3]]:[]).out.indexOf('急');assert.ok(late>=10&&late<=13,`what matters does not stand behind a hundred that do not, but went out in round ${late}`);
  const done=days(300,asked,()=>'none');assert.deepEqual([done.parked.sort(),done.out.filter(Boolean).length],[['丙','乙','甲'],16],'nothing found anywhere, and it comes to an end');
  // Two that come in turn, and one of them cannot do what the other can. Each has turns of its own, so the row of the one does not use up those of the other.
  const pair=days(120,[['难','person',3],['中','person',2],['小','person',1]],always,()=>[],round=>round%2?'乙':'甲',(who,name)=>who==='甲'&&name==='难');assert.ok(pair.count('难')>=20,`the only one who can do it gets it, ${pair.count('难')} times`);
  const every=days(120,[['难','person',3],['中','person',2],['小','person',1]],always,()=>[],round=>round%4===3?'乙':'甲',(who,name)=>who==='甲'&&name==='难');assert.ok(every.count('难')>=10,`also when they come one time in four, ${every.count('难')} times`);
  // The names of one identity, always one after the other. Sharing their turns to the end, the one would get what people ask each time and the other never.
  const names=(...order:string[])=>(round:number)=>`甲/${order[round%order.length]}`,only=(who:string,name:string)=>name==='难'&&who!=='甲/two',mixed:[string,Question['from'],1|2|3][]=[['难','person',3],['易','person',3],['自','unknown',2]];
  const strict=days(120,mixed,always,()=>[],names('one','two'),only);assert.ok(strict.count('难')>=12,`${strict.count('难')} times`);
  // A new name each time shares the turns of the others, or each would begin with what people asked.
  const fresh=days(60,mixed,always,()=>[],round=>`甲/${round}`);assert.deepEqual(each(fresh,'难','易','自'),[15,15,30]);
  // A name that stays, and between any two times that it comes a new one. Once the one that stays has turns of its own, it leaves theirs to the new ones.
  const beside=days(120,[['难','person',3],['中','person',2],['小','person',1]],always,()=>[],round=>round%2?`甲/${round}`:'甲/old',(who,name)=>name==='难'&&who==='甲/old');assert.ok(beside.count('难')>=20,`${beside.count('难')} times`);
});
test('names share their turns until one had twelve, and one that jumps the line does not do so twice running',()=>{
  const take=(lane:Question['lane'],own:boolean,times:number,last:number)=>({lane,own,times,last});assert.equal(OWN_TURNS,12);
  assert.deepEqual(turnsSoFar([]),[]);
  assert.deepEqual(turnsSoFar([take('person',true,11,5),take('person',false,4,9),take('self',false,1,7)]),[{lane:'person',times:15},{lane:'self',times:1}]);
  assert.deepEqual(turnsSoFar([take('person',true,11,5),take('self',false,1,7)]),[{lane:'self',times:1},{lane:'person',times:11}],'the latest first');
  assert.deepEqual(turnsSoFar([take('person',true,7,5),take('self',true,5,8),take('person',false,4,9),take('fix',false,3,10)]),[{lane:'self',times:5},{lane:'person',times:7}],'enough of its own, out of whatever lanes');
  const line=(id:string,asked:number,taken:number|null=null,again:number|null=null):Waiting=>({id,asked,taken,again}),first=(before:boolean,...waiting:Waiting[])=>waitedLongest(waiting,before)?.id;
  assert.deepEqual([jumps(line('a',1)),jumps(line('a',1,null,3)),jumps(line('a',1,4,3)),jumps(line('a',1,4)),jumps(line('a',1,4,5))],[false,false,false,false,true],'only what went out can come back ahead of its turn');
  assert.equal(first(false),undefined);assert.equal(first(false,line('a',1,9),line('b',2,8),line('c',7)),'c');assert.equal(first(true,line('a',1,9),line('b',2,8),line('c',7)),'c');
  assert.equal(first(false,line('a',1,9,10),line('b',2,8)),'a');assert.equal(first(true,line('a',1,9,10),line('b',2,8)),'b');assert.equal(first(false,line('a',1,9,7),line('b',2,8)),'b','it went out since');
  assert.equal(first(true,line('a',1,9,10)),'a','alone it goes all the same');
  assert.equal(first(false,line('a',1,9,10),line('b',2,8,11),line('c',5)),'b','of two that jump the one that waited longest, and not the first asked');assert.equal(first(false,line('a',1,9,10),line('b',6,8,11),line('c',5)),'c');
  // 甲 is asked again each time it comes back: twice at first, for the first time it did not jump, and then every other time. Then three of the four are.
  const four:[string,Question['from'],1|2|3][]=['甲','乙','丙','丁'].map(name=>[name,'person',3]),always=()=>'new' as const;
  const one=days(60,four,always,undefined,undefined,undefined,(_,out)=>out.at(-1)==='甲'?['甲']:[]);assert.deepEqual(['甲','乙','丙','丁'].map(name=>one.count(name)),[31,10,10,9],one.out.join(''));
  const most=days(60,four,always,undefined,undefined,undefined,(_,out)=>out.at(-1)&&out.at(-1)!=='丁'?[out.at(-1)!]:[]);assert.ok(most.count('丁')>=12,`${most.count('丁')} times`);
  // Between two times that the one comes, the other takes what only it can do, and that never jumps.
  const between=days(60,[['热','person',3],['他','person',3],['冷','person',3]],always,undefined,round=>`甲/${round%2}`,(who,name)=>(name==='他')===(who==='甲/1'),(_,out)=>out.at(-1)==='他'&&out.includes('热')?['热']:[]);
  assert.ok(between.count('冷')>=12,`${between.count('冷')} times`);
});
