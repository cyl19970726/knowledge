import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaimSchema,saysTheSame,saysTheSameAgainstMore,type Claim,type ClaimDraft,type ClaimRef} from '@commerce/knowledge-contracts/v2';
import {createDesk,draftClaim,judgeVerdict,opposed,quoteIsThere,type DeskSource,type ProposedClaim,type Verdict} from '../src/claim-writing.ts';

/** Every text and name here is made up. */
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`;
const source=(index:number,publishedAt:string|null='2026-05-02'):DeskSource=>({ref:{projectId:'synthetic',spaceId:'synthetic',domain:'source',objectId:id(index),versionId:id(index+100),contentDigest:null},title:`合成 ${index}`,publisher:'青石港务局',publishedAt});
const TEXT={p6:'因为三号吊机坏了，青石港西码头停了两天。',p7:'新吊机要等两年才到货。',p8:'扩建停下，是因为环评没过。',p9:'Queues grew because of the storm.'};
const bench=()=>{const desk=createDesk();desk.show(source(1),Object.entries(TEXT).map(([key,text])=>({id:key,text})));desk.show(source(2,'2026-06-01'),[{id:'p1',text:'海关说西码头一天也没停。'}]);return desk;};
const proposed=(over:Partial<ProposedClaim>={}):ProposedClaim=>({id:'n1',text:'三号吊机坏了，拦着青石港西码头两天',kind:'drives',scope:'西码头',happened:null,due:null,supports:['S1 p6'],opposes:[],because:[],old:null,
  drives:{from:'三号吊机坏了',to:'西码头开工',direction:'holds_back',weight:2,statedIn:['S1 p6']},number:null,forecast:null,view:null,...over});
const fact=(over:Partial<ProposedClaim>={})=>proposed({text:'新吊机要等两年',kind:'fact',supports:['S1 p7'],drives:null,...over});
const verdict=(over:Partial<Verdict>={}):Verdict=>({claimId:'n1',verdict:'pass',arrow:'stated',arrowQuote:{at:'S1 p6',quote:'因为三号吊机坏了'},mustFix:[],minor:[],missedOpposes:[],lookedAt:['S1 p6','S1 p7'],...over});
const plain=(over:Partial<Verdict>={})=>verdict({arrow:'not_an_arrow',arrowQuote:null,...over});
const finding=(at:string,quote:string)=>({what:'日子错了',at,quote,changeTo:'两年'});

test('a quote counts when it stands in the passage letter by letter, spaces and full or half width aside',()=>{
  assert.equal(quoteIsThere('三号吊机坏了',TEXT.p6),true);assert.equal(quoteIsThere(' 三号 吊机坏了,青石港',TEXT.p6),true);assert.equal(quoteIsThere('Ｑｕｅｕｅｓ grew',TEXT.p9),true);
  assert.equal(quoteIsThere('三号吊机修好了',TEXT.p6),false);assert.equal(quoteIsThere('queues grew',TEXT.p9),false,'another case is another word');
  assert.equal(quoteIsThere('三号吊机……停了两天',TEXT.p6),false,'pieces joined by dots');
  for(const nothing of ['','  ','。','因'])assert.equal(quoteIsThere(nothing,TEXT.p6),false,JSON.stringify(nothing));
  assert.equal(quoteIsThere('三号吊机',undefined),false);
});
test('what a reviewer says counts only with words that are there; what does not count is no pass',()=>{
  const desk=bench(),judge=(said:Verdict|undefined,claim=proposed())=>judgeVerdict(claim,said,desk),voids=(said:Verdict,claim?:ProposedClaim)=>judge(said,claim).void.map(item=>[item.part,item.why]);
  assert.deepEqual(judge(verdict()),{outcome:'pass',problems:[],against:[],void:[]});
  assert.equal(judge(verdict({minor:[{what:'换了叫法',at:'S1 p6'}]})).outcome,'pass','small things do not hold it up');
  assert.equal(judge(undefined).outcome,'again','no word about it is no pass');

  const invented=verdict({verdict:'fix',mustFix:[finding('S1 p7','要等三年')]});
  assert.deepEqual([judge(invented).outcome,judge(invented).problems,voids(invented)],['again',[],[['must_fix','quote_not_there']]],'an invented quote');
  const misplaced=verdict({verdict:'fix',mustFix:[finding('S1 p6','要等两年')]});
  assert.deepEqual([judge(misplaced).outcome,voids(misplaced)],['again',[['must_fix','quote_not_there']]],'the right words, another passage');
  assert.deepEqual(voids(verdict({verdict:'fix',mustFix:[finding('S9 p6','要等两年')]})),[['must_fix','no_such_passage']]);
  const spaced=judge(verdict({verdict:'fix',mustFix:[finding('S1 p7','新吊机 要等两年')]}));
  assert.deepEqual([spaced.outcome,spaced.void,spaced.problems],['mend',[],[{what:'日子错了',changeTo:'两年',at:'S1 p7',quote:'新吊机 要等两年'}]],'only a space more');
  assert.equal(judge(verdict({verdict:'fix',mustFix:[finding('S1 p7','要等三年'),finding('S1 p7','要等两年')]})).outcome,'mend','one finding that stands is enough');

  for(const [arrowQuote,why] of [[null,'quote_not_there'],[{at:'S1 p6',quote:''},'quote_not_there'],[{at:'S1 p6',quote:'由于三号吊机'},'quote_not_there'],[{at:'S1 p8',quote:'是因为环评没过'},'no_such_passage']] as const)
    assert.deepEqual([judge(verdict({arrowQuote})).outcome,voids(verdict({arrowQuote}))],['again',[['arrow',why]]],`stated without its words: ${JSON.stringify(arrowQuote)}`);
  assert.equal(judge(verdict({arrow:'not_an_arrow',arrowQuote:null})).outcome,'again','it is one');
  const tied=proposed({drives:{...proposed().drives!,direction:'moves_together',statedIn:null}});assert.equal(judge(plain(),tied).outcome,'pass','things that only move together need no such words');
  for(const arrow of ['stitched','absent'] as const){
    const said=verdict({verdict:'reject',arrow,arrowQuote:null});
    assert.deepEqual([judge(said).outcome,judge(said).problems.length],['mend',1]);
    assert.deepEqual([judge({...said,lookedAt:['S1 p7']}).outcome,voids({...said,lookedAt:['S1 p7']})],['again',[['arrow','looked_nowhere']]],'without having read the passage that is said to state it');
  }

  const missing=plain({verdict:'fix',mustFix:[{what:'原文没说是哪家说的',at:'S1 p7',quote:'',changeTo:''}]});
  assert.deepEqual(judge(missing,fact()).problems,[{what:'原文没说是哪家说的',changeTo:null,at:null,quote:null}],'words that are not there cannot be quoted');
  assert.deepEqual(voids({...missing,lookedAt:[]},fact()),[['must_fix','looked_nowhere']]);assert.deepEqual(voids({...missing,lookedAt:['S7 p1']},fact()),[['must_fix','looked_nowhere']]);

  const against=plain({verdict:'fix',missedOpposes:[{at:'S2 p1',quote:'一天也没停',claim:'C1'}]});
  assert.deepEqual([judge(against,fact()).outcome,judge(against,fact()).against],['pass',[{at:'S2 p1',claim:'C1'}]],'the words are fine, there is just more to say against them');
  assert.equal(judge({...against,verdict:'reject'},fact()).outcome,'again','a refusal without a reason that stands');
  assert.equal(judge(plain({verdict:'fix'}),fact()).outcome,'again','sent back for nothing');
  assert.equal(judge(plain({missedOpposes:[{at:'S2 p1',quote:'停了一天',claim:null}]}),fact()).outcome,'again','a pass that names opposition nobody can find');
  assert.equal(judge(plain({verdict:'fix',missedOpposes:[{at:'S1 p7',quote:'要等两年',claim:null}]}),fact()).outcome,'mend','the passage that carries it cannot speak against it');
});

const actor={principalId:'writer',kind:'agent' as const,model:'claude-haiku-5-5'},learned='2026-07-05T08:00:00.000Z';
const claimed=(draft:ClaimDraft,index:number,over:Partial<Claim>={}):Claim=>ClaimSchema.parse({...draft,id:id(index),version:id(index+100),independent:1,searchedAgainst:null,confidence:draft.kind==='forecast'||draft.kind==='view'?null:'low',state:'standing',replacedBy:null,replacedWhy:null,reviewedBy:null,judgedBy:null,...over});
test('a proposal becomes a draft of the contract, or says what a program found wrong with it',()=>{
  const desk=bench(),made=new Map<string,{ref:ClaimRef;claim:ClaimDraft}>(),making={desk,proposedBy:actor,learned,made};
  const draft=(claim:ProposedClaim)=>{const result=draftClaim(claim,making);assert.ok(result.draft,JSON.stringify(result.problems));return result.draft;};
  const wrong=(claim:ProposedClaim,pattern:RegExp)=>{const result=draftClaim(claim,making);assert.equal(result.draft,null);assert.match(result.problems.map(item=>item.what).join('\n'),pattern);};
  const drive=draft(proposed({text:'判断：三号吊机坏了，拦着西码头两天'}));
  assert.deepEqual([drive.text,drive.drives!.statedIn,drive.times,drive.proposedBy,drive.replaces],['三号吊机坏了，拦着西码头两天',[{sourceRef:source(1).ref,passage:'p6'}],{happened:null,published:'2026-05-02',learned,due:null},actor,null]);
  assert.deepEqual(draft(proposed({supports:[]})).supports,drive.supports,'the passage that states it supports it');
  assert.deepEqual(draft(fact({supports:['S1 p7','S2 p1','S1 p7']})).times.published,'2026-06-01');assert.equal(draft(fact({supports:['S1 p7','S2 p1','S1 p7']})).supports.length,2);
  assert.equal(draft(fact({drives:proposed().drives})).drives,undefined,'a cell of another kind is left out');
  assert.equal(draft(fact({happened:{from:null,to:null}})).times.happened,null);
  wrong(fact({supports:['S1 p1']}),/S1 p1/);wrong(fact({supports:['S3 p7']}),/S3 p7/);wrong(fact({supports:[]}),/supporting passage/);
  wrong(proposed({drives:{...proposed().drives!,statedIn:null}}),/statedIn/);wrong(proposed({drives:null}),/drives/);
  assert.equal(draft(proposed({drives:{...proposed().drives!,direction:'moves_together',statedIn:null}})).drives!.statedIn,null);
  wrong(fact({happened:{from:'去年',to:null}}),/times\.happened/);wrong(fact({text:'判断：'}),/text/);

  const count=(howCounted:string|null)=>fact({kind:'number',number:{value:2,unit:'年',of:'新吊机到货',period:{from:null,to:null},howCounted}});
  made.set('n1',{ref:{id:id(11),version:id(12)},claim:draft(count(null))});made.set('n2',{ref:{id:id(13),version:id(14)},claim:drive});
  assert.equal(made.get('n1')!.claim.number!.period,null);
  const why=(because:ProposedClaim['because'])=>proposed({id:'n9',text:'西码头停过，是因为吊机',kind:'explanation',supports:[],drives:null,because});
  assert.deepEqual(draft(why(['n2','n2'])).because,[{id:id(13),version:id(14)}]);
  wrong(why(['n1']),/怎么数/);wrong(why(['n5']),/n5/);wrong(why(['C1']),/C1/);wrong(why([]),/靠哪几条/);
});
test('a claim the library has is told apart: the same with more behind it, the opposite, or no longer so',()=>{
  const desk=bench(),proposedBy=actor,making={desk,proposedBy,learned,made:new Map()};
  const first=draftClaim(fact(),making).draft!,old=claimed({...first,times:{...first.times,learned:'2026-05-20T08:00:00.000Z'}},21),label=desk.know(old);
  assert.deepEqual([label,desk.know(old),desk.restingOn('S1 p7'),desk.restingOn('S1 p6')],['C1','C1',['C1'],[]]);
  const more=draftClaim(fact({text:'照抄错了',supports:['S1 p7','S2 p1'],old:{claim:'C1',how:'same'}}),making).draft!;
  assert.deepEqual([more.text,more.supports.length,more.replaces,more.times.published],[old.text,2,{claim:{id:old.id,version:old.version},why:'more_support'},'2026-06-01'],'its words are the old ones, whatever the model wrote');
  assert.equal(saysTheSame(first,more),true);
  for(const how of ['has_changed','was_wrong'] as const)assert.deepEqual(draftClaim(fact({text:'新吊机到了',supports:['S2 p1'],old:{claim:'C1',how}}),making).draft!.replaces,{claim:{id:old.id,version:old.version},why:how});
  assert.match(draftClaim(proposed({old:{claim:'C1',how:'has_changed'}}),making).problems[0]!.what,/C1 是 fact/);
  assert.match(draftClaim(fact({old:{claim:'C2',how:'same'}}),making).problems[0]!.what,/C2/);
  const other=draftClaim(fact({text:'新吊机早就到了',supports:['S2 p1'],old:{claim:'C1',how:'against'}}),making).draft!;
  assert.deepEqual([other.replaces,other.opposes],[null,old.supports],'each stands with the passages of the other against it');
  const against=opposed(old,other.supports,{learned,proposedBy})!;
  assert.equal(saysTheSameAgainstMore(old,against),true);assert.equal(against.replaces!.why,'more_opposition');
  assert.equal(opposed({...old,opposes:other.supports},other.supports,{learned,proposedBy}),null);assert.equal(opposed(old,[],{learned,proposedBy}),null);
  const theirs={...actor,principalId:'another'},guess={...old,kind:'forecast' as const,proposedBy:theirs};
  assert.deepEqual([opposed(guess,other.supports,{learned,proposedBy})!.proposedBy,opposed({...old,proposedBy:theirs},other.supports,{learned,proposedBy})!.proposedBy],[theirs,actor],'a forecast stays with whoever made it');
});
