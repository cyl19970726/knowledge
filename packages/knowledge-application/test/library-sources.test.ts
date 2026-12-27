import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {SourceUpsertSchema,type SourceUpsert} from '@commerce/knowledge-contracts';
import {PutBackRequestSchema,PutBackResultSchema,type PutBackRequest,type Question,type Source,type SourceFeatures} from '@commerce/knowledge-contracts/v2';
import {createPutBack,createReadSource,fillKnown,leaseHolds,sameSource,sameWithoutVersion,warnOfUnsaved,type LibrarySourcePort,type OnStored,type SourcePutBack} from '../src/library-sources.ts';
import {applyFeatures,UNDECLARED,firstFeatures,type FeatureAuthor} from '../src/source-features.ts';
import type {Principal} from '../src/index.ts';
import {createSourceApplication,type CapabilityContext} from '../src/sources.ts';

/** Every text and name here is synthetic. */
const code=(value:string,status?:number)=>(error:unknown)=>error instanceof KnowledgeError&&error.code===value&&(status===undefined||error.status===status);
const id=(index:number)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`;
const scope={projectId:'synthetic-project',spaceId:'synthetic-space'},ref={...scope,domain:'source' as const,objectId:id(1),versionId:id(2),contentDigest:null};
const who=(name:string,actor?:Principal['actor']):Principal=>({id:name,clientInstallationId:name,projectId:scope.projectId,spaceIds:[scope.spaceId],purposes:['exploration_reading'],...actor?{actor}:{}});
const person=who('person',{kind:'human',model:null}),service=who('service',{kind:'service',model:null}),agent=who('agent',{kind:'agent',model:'model-a'}),other=who('other',{kind:'agent',model:'model-b'});
const context=(principal=agent,over:Partial<CapabilityContext['authorization']>={}):CapabilityContext=>({scope,principal,purpose:'exploration_reading',
  authorization:{actions:['sources:write'],adapterIds:['manual'],rightsPolicyIds:['synthetic-local-only'],...over}});
const TEXT='合成的图书船每个月靠岸两次，带来新的绘本和旧的地图。';
const source=(over:Partial<SourceUpsert>={}):SourceUpsert=>SourceUpsertSchema.parse({externalIdentity:{adapterId:'manual',externalObjectId:'synthetic-1',externalVersion:'1'},expectedSourceHead:null,
  sourceSchemaVersion:'document-text@1',contentDigest:createHash('sha256').update(TEXT).digest('hex'),custody:{mode:'managed_copy',text:TEXT},sourceKind:'document',author:null,publisher:'合成船务',
  acquirer:'synthetic',publishedAt:null,obtainedAt:'2026-11-20T00:00:00.000Z',assertionKind:'source_claim',sourceGroups:[],anchors:[],actualCoverage:[],limitations:['Synthetic test'],rightsPolicyRef:'synthetic-local-only',...over});
const handIn=(over:Partial<SourcePutBack>={}):PutBackRequest=>PutBackRequestSchema.parse({what:'source',title:'合成的标题',source:source(),features:{},questionId:null,leaseId:null,...over});

test('what is known goes in under the name of whoever sent it',()=>{
  const held=(author:FeatureAuthor)=>({features:firstFeatures(source(),TEXT,author),proposedBy:{}}),known={kind:'report' as const,publisher:'合成别家',side:'合成的立场'};
  const by=(principal:Principal)=>{const {features,kept}=fillKnown(held('program'),known,principal);return [features.kind,features.by.kind,features.publisher,features.by.publisher,kept];};
  assert.deepEqual(by(person),['report',undefined,'合成别家',undefined,[]]);
  assert.deepEqual(by(service),['report','program','合成别家','program',[]]);
  assert.deepEqual(by(agent),['report',{model:'model-a'},'合成船务','program',['publisher']],'a model does not replace what the program read off the source');
  assert.deepEqual(fillKnown(held('program'),{},agent),{features:held('program').features,kept:[]});
  // A row that was worked out again no longer knows its sender: whoever knows better may fill it.
  const again=fillKnown(held(UNDECLARED),{publisher:'合成别家'},agent);assert.deepEqual([again.kept,again.features.publisher,again.features.by.publisher],[[],'合成别家',{model:'model-a'}]);
});

test('handing a source in again changes no cell that somebody else filled, unless a person does',()=>{
  const features:SourceFeatures={...firstFeatures(source(),TEXT,'program'),kind:'commentary',side:'合成的立场',mentions:[{name:'合成船员',pageRef:null}]};
  const {publisher:_publisher,...rest}=features.by;
  const held={features:{...features,by:{...rest,kind:{model:'model-a'},side:{model:'model-b'},mentions:{model:'model-a'}}},proposedBy:{publisher:'person',kind:'agent',side:'other',mentions:'other'}};
  const known={publisher:'合成别家',kind:'data' as const,side:'合成的新立场',mentions:[]};
  const again=fillKnown(held,known,agent);
  assert.deepEqual([...again.kept].sort(),['mentions','publisher','side'],'one model under two principals is still two');
  assert.deepEqual(again.features,{...held.features,kind:'data'});
  assert.deepEqual([...fillKnown(held,known,service).kept].sort(),['kind','mentions','publisher','side']);
  assert.deepEqual([...fillKnown(held,known,other).kept].sort(),['kind','publisher']);
  const settled=fillKnown(held,known,person);assert.deepEqual(settled.kept,[]);
  assert.deepEqual([settled.features.publisher,settled.features.kind,settled.features.side,settled.features.mentions],['合成别家','data','合成的新立场',[]]);
  for(const name of Object.keys(known) as (keyof typeof known)[])assert.equal(settled.features.by[name],undefined);
  // A person who sends a source again does not undo what another person settled, not even a cell settled as empty.
  const second=fillKnown({features:{...held.features,publisher:null},proposedBy:held.proposedBy},known,who('second person',{kind:'human',model:null}));
  assert.deepEqual([second.kept,second.features.publisher,second.features.kind],[['publisher'],null,'data']);
  // Who has not seen what is there fills what is open, and takes back nothing, not even their own word.
  const half={features:{...held.features,side:null},proposedBy:held.proposedBy},ownWord=applyFeatures(half.features,{side:null},{model:'model-a'});
  for(const sender of [agent,person,service]){const {features,kept}=fillKnown({...half,features:ownWord.features},{kind:'data',side:'合成的新立场'},sender,false);
    assert.deepEqual([features.kind,features.side,kept],[held.features.kind,'合成的新立场',['kind']],sender.id);}
  const {side:_emptied,...others}=ownWord.features.by,cleared={features:{...ownWord.features,by:others},proposedBy:{...held.proposedBy,side:'person'}};
  assert.deepEqual([false,true].map(seen=>fillKnown(cleared,{side:'合成的新立场'},person,seen).features.side),[null,'合成的新立场'],'what a person emptied stays empty until they say they have seen it');
  // What a model left empty is still open, what a person left empty is settled.
  const empty={features:{...held.features,side:null},proposedBy:held.proposedBy};assert.equal(fillKnown(empty,{side:'合成的新立场'},agent).features.side,'合成的新立场');
  const {side:_side,...none}=held.features.by;assert.deepEqual(fillKnown({features:{...held.features,side:null,by:none},proposedBy:{side:'person'}},{side:'合成的新立场'},agent).kept,['side']);
});

test('the same source is the same words from the same place, whenever it was fetched',()=>{
  const stored=source();
  assert.equal(sameSource(JSON.parse(JSON.stringify(stored)),source({obtainedAt:'2026-12-01T00:00:00.000Z',expectedSourceHead:id(2),existingObjectId:id(1)})),true);
  for(const over of [{publisher:null},{publishedAt:'2026-11-01T00:00:00.000Z'}])assert.equal(sameSource(stored,source(over)),true,'publisher and day are features');
  for(const over of [{limitations:[]},{author:'合成作者'},{custody:{mode:'managed_copy' as const,text:`${TEXT}。`}}])assert.equal(sameSource(stored,source(over)),false);
  const later={externalIdentity:{...stored.externalIdentity,externalVersion:'合成的另一版'}};
  assert.deepEqual([sameSource(stored,source(later)),sameWithoutVersion(stored,source(later))],[false,true],'what the sender calls the version matters only once a version is named');
  for(const over of [{rightsPolicyRef:'synthetic-other'},{externalIdentity:{...stored.externalIdentity,externalObjectId:'合成的另一份'}},{custody:{mode:'managed_copy' as const,text:`${TEXT}。`}}])
    assert.equal(sameWithoutVersion(stored,source(over)),false);
  // The same words, fetched by another hand or with other notes beside them, are the same source. Once a version is named, all of it counts.
  for(const over of [{acquirer:'合成的另一只手'},{limitations:['合成的另一种写法']},{limitations:[]}])assert.deepEqual([sameWithoutVersion(stored,source(over)),sameSource(stored,source(over))],[true,false],JSON.stringify(over));
});

test('notes that were sent along and not stored are said, and nothing is said when none is lost',()=>{
  const said=(there:string[],sent:string[])=>{const heard:string[]=[];warnOfUnsaved({limitations:there},{limitations:sent},text=>void heard.push(text));return heard;};
  assert.deepEqual(said(['一','二'],['二','三','四']),['库里早有这一份，留的是原来写的 limitations。这回写的有 2 条没存下；要存，就放成新的一版：expectedSourceHead 填现在这一版，externalVersion 换一个，原来的 limitations 一起带上。']);
  for(const sent of [['一','二'],['二','一'],['一'],[]])assert.deepEqual(said(['一','二'],sent),[],JSON.stringify(sent));
});

test('a lease holds only its own question, and only until it runs out',()=>{
  const question={lease:{takenBy:'synthetic-taker',expiresAt:'2026-11-20T01:00:00.000Z'}},before=new Date('2026-11-20T00:59:59.999Z');
  assert.equal(leaseHolds(question,id(7),id(7),before),true);assert.equal(leaseHolds(question,id(7),id(8),before),false);assert.equal(leaseHolds(question,null,id(7),before),false);
  assert.equal(leaseHolds(question,id(7),id(7),new Date('2026-11-20T01:00:00.000Z')),false);
  assert.equal(leaseHolds({lease:null},id(7),id(7),before),false,'handed back already: the ledger still knows the lease, but it holds nothing');
});

test('only a source with its own words, from someone who may write it, reaches the store',async()=>{
  const seen:SourcePutBack[]=[],port:LibrarySourcePort={async put(_context,input){seen.push(input);return ref;}},putBack=createPutBack({port});
  const refused=(request:PutBackRequest,value:string,status:number,sender=context())=>assert.rejects(putBack(sender,request,'key'),code(value,status));
  await refused(PutBackRequestSchema.parse({what:'withdraw',sourceRef:ref,reason:'合成的理由'}),'PUT_BACK_KIND_UNSUPPORTED',501);
  await refused(PutBackRequestSchema.parse({what:'report',questionId:null,leaseId:null,report:{kind:'report',title:'合成报告',identity:{key:'synthetic',aliases:[]},now:['s1'],
    sentences:[{id:'s1',text:'合成的一句。',cites:[{sourceRef:ref,passage:'p1'}],claim:null}],sections:[],unknowns:[],answer:null}}),'PUT_BACK_KIND_UNSUPPORTED',501);
  await refused(PutBackRequestSchema.parse({what:'nothing',questionId:id(7),leaseId:null,why:'not_found',searched:['合成的词'],note:'合成的说明'}),'PUT_BACK_KIND_UNSUPPORTED',501);
  const nothing=PutBackRequestSchema.parse({what:'nothing',questionId:id(7),leaseId:null,why:'not_found',searched:['合成的词'],note:'合成的说明'}),question={id:id(7)} as Question,asked:unknown[]=[];
  assert.deepEqual(await createPutBack({port,nothingFound:async(sender,said,key)=>{asked.push(sender.principal.id,said,key);return question;}})(context(agent,{actions:[]}),nothing,'key'),{what:'nothing',question},'the ledger decides who may');
  assert.deepEqual(asked,[agent.id,{questionId:id(7),leaseId:null,why:'not_found',searched:['合成的词'],note:'合成的说明'},'key']);
  await refused(handIn(),'CAPABILITY_FORBIDDEN',403,context(agent,{actions:['sources:features']}));
  await refused(handIn(),'CAPABILITY_FORBIDDEN',403,{...context(),scope:{...scope,spaceId:'synthetic-elsewhere'}});
  await refused(handIn(),'SOURCE_RIGHTS_FORBIDDEN',403,context(agent,{adapterIds:[]}));await refused(handIn(),'SOURCE_RIGHTS_FORBIDDEN',403,context(agent,{rightsPolicyIds:[]}));
  const page={...scope,domain:'knowledge' as const,objectId:id(3),versionId:id(4),contentDigest:null};
  await refused(handIn({features:{mentions:[{name:'合成别处',pageRef:{...page,spaceId:'synthetic-elsewhere'}}]}}),'REF_SCOPE_MISMATCH',403);
  await refused(handIn({source:source({custody:{mode:'reference_only',opaqueLocator:'synthetic-locator'}})}),'PUT_BACK_TEXT_REQUIRED',422);
  await refused(handIn({source:source({sourceKind:'caller_feedback'})}),'PUT_BACK_TEXT_REQUIRED',422);
  for(const nameless of [who('nobody'),who('nobody',{kind:'agent',model:null})])
    await refused(handIn({features:{kind:'report'}}),'FEATURE_MODEL_REQUIRED',403,context(nameless));
  for(const blank of [' \n\t','\u3000\u3000','\u200b\ufeff\n\u3164'])
    await assert.rejects(putBack(context(),handIn({source:source({custody:{mode:'managed_copy',text:blank}})}),'key'),(error:unknown)=>code('PUT_BACK_TEXT_REQUIRED',422)(error)&&/only blanks/.test((error as Error).message));
  assert.equal(seen.length,0);
  for(const words of ['？！','\u{1f6a2}','a','\ue000\ue001'])await putBack(context(),handIn({source:source({custody:{mode:'managed_copy',text:words}})}),'key');
  await putBack(context(who('nobody')),handIn(),'key');assert.equal(seen.length,5,'a source on its own needs no name');seen.length=0;
  const request=handIn({features:{mentions:[{name:'合成本处',pageRef:page}]},questionId:id(5),leaseId:id(6)});
  assert.deepEqual(PutBackResultSchema.parse(await putBack(context(),request,'key')),{what:'source',sourceRef:ref,job:null});
  assert.deepEqual([{what:'source',...seen[0]}],[request],'title, features, question and lease all go along');
  const heard:string[]=[];await createPutBack({port:{async put(_context,_input,_key,warn){warn('合成的一句');return ref;}}})(context(),handIn(),'key',text=>void heard.push(text));assert.deepEqual(heard,['合成的一句'],'what the store has to say reaches the sender');
});

test('text that cannot be stored is refused by the cell it is in, by either port',async()=>{
  let stored=0;const putBack=createPutBack({port:{async put(){stored+=1;return ref;}}}),registry=createSourceApplication({async upsert(){stored+=1;return {};}} as unknown as Parameters<typeof createSourceApplication>[0]);
  const says=(...words:string[])=>(error:unknown)=>code('TEXT_NOT_STORABLE',422)(error)&&words.every(word=>(error as Error).message.includes(word));
  const text=(value:string)=>source({custody:{mode:'managed_copy',text:value}});
  for(const [broken,...words] of [['合成\0的船','custody.text','null character','position 2'],['合成的\ud83d船','custody.text','surrogate','position 3'],['\udea2合成','custody.text','surrogate','position 0']]){
    await assert.rejects(putBack(context(),handIn({source:text(broken)}),'key'),says(...words));await assert.rejects(registry.upsert(context(),text(broken),'key'),says(...words));}
  await assert.rejects(putBack(context(),handIn({source:source({publisher:'合成\0船务'})}),'key'),says('publisher'));
  await assert.rejects(putBack(context(),handIn({source:source({limitations:['好的','坏\ud800的']})}),'key'),says('limitations.1'));
  await assert.rejects(putBack(context(),handIn({title:'合成\0标题'}),'key'),says('title'));
  await assert.rejects(putBack(context(),handIn({features:{mentions:[{name:'坏\ud800的',pageRef:null}]}}),'key'),says('features.mentions.0.name'));
  assert.equal(stored,0);await putBack(context(),handIn({source:text('合成的\u{1f6a2}靠岸了')}),'key');assert.equal(stored,1,'a whole one is fine');
});

test('what a stored source sets off is over before the answer, and a broken one is picked up by the same key',async()=>{
  const steps:string[]=[],job={id:id(9),state:'queued' as const};let broken=true;
  const onStored:OnStored=async(_context,stored)=>{assert.deepEqual(stored,{sourceRef:ref,questionId:id(5),leaseId:id(6)});
    steps.push('started');await new Promise(resolve=>setTimeout(resolve,5));if(broken)throw new Error('synthetic break');steps.push('done');return job;};
  const putBack=createPutBack({port:{async put(){steps.push('stored');return ref;}},onStored}),send=()=>putBack(context(),handIn({questionId:id(5),leaseId:id(6)}),'key');
  await assert.rejects(send(),(error:any)=>code('PUT_BACK_UNFINISHED',503)(error)&&error.commitStatus==='committed'&&!error.message.includes('synthetic break'));
  broken=false;assert.deepEqual(await send(),{what:'source',sourceRef:ref,job});
  assert.deepEqual(steps,['stored','started','stored','started','done']);
  await assert.rejects(createPutBack({port:{async put(){throw new KnowledgeError('SOURCE_HEAD_CONFLICT','synthetic',409);}},onStored})(context(),handIn(),'key'),code('SOURCE_HEAD_CONFLICT',409));
  assert.equal(steps.length,5,'nothing stored, nothing set off');
});

test('a source heard from one the reader cannot read is told of, not named',async()=>{
  const at=(index:number)=>({sourceRef:{...ref,objectId:id(index),versionId:id(index+100)}}),page={pageRef:{...ref,domain:'knowledge' as const}};
  const source=(heard:Source['passages'][number]['heardFrom'][],limitations=['合成的限制'])=>({title:'合成',record:{limitations},passages:heard.map((heardFrom,index)=>({id:`p${index+1}`,text:'合成的一段。',heardFrom,leanedOnBy:[]}))}) as unknown as Source;
  const asked:string[][]=[],read=(value:Source,closed:number[])=>createReadSource({async readSource(){return value;},async unreadable(_context,refs){
    asked.push(refs.map(item=>item.objectId));return refs.filter(item=>closed.some(index=>id(index)===item.objectId));}})(context(),{sourceRef:ref,purpose:'exploration_reading'});
  const found=source([at(11),{name:'合成船员'},at(12),null,at(11),page]);
  assert.equal(await read(found,[]),found,'nothing closed, nothing changed');
  const seen=await read(found,[11]);
  assert.deepEqual(seen.passages.map(item=>item.heardFrom),[null,{name:'合成船员'},at(12),null,null,page]);
  assert.deepEqual(seen.record.limitations,['合成的限制','p1、p5另有出处，你看不到。']);assert.equal(JSON.stringify(seen).includes(id(11)),false);assert.equal(JSON.stringify(seen).includes(id(111)),false);
  assert.deepEqual(asked,[[id(11),id(12)],[id(11),id(12)]],'each asked once');
  assert.deepEqual(found.passages[0].heardFrom,at(11),'what the library itself reads stays whole');
  await read(source([null,{name:'合成船员'},page]),[]);assert.equal(asked.length,2,'nothing to ask');
  const many=await read(source(Array.from({length:30},()=>at(11)),Array.from({length:100},(_,index)=>`${index}`)),[11]);
  assert.equal(many.record.limitations.length,100);assert.match(many.record.limitations[99],/p20 等 30 段另有出处/);
});

test('a source that cannot be read says so without a reason',async()=>{
  const request={sourceRef:ref,purpose:'exploration_reading'},unreadable=async()=>[],read=(answer:()=>Promise<Source|null>)=>createReadSource({readSource:answer,unreadable});
  const found={title:'合成的标题',passages:[] as Source['passages']} as Source;let asked:unknown[]=[];
  assert.equal(await createReadSource({unreadable,async readSource(...args){asked=args;return found;}})(context(),{...request,passages:['p2']}),found);
  assert.deepEqual(asked.slice(1),[ref,['p2']]);
  const closed=[async()=>null,...['SOURCE_UNREADABLE','SOURCE_PURPOSE_FORBIDDEN','SOURCE_DIGEST_MISMATCH'].map(value=>async()=>{throw new KnowledgeError(value,'synthetic reason',403);})];
  const messages=await Promise.all([...closed.map(answer=>read(answer)(context(),request)),read(async()=>found)(context(),{...request,sourceRef:{...ref,domain:'analysis'}})]
    .map(answer=>answer.then(()=>assert.fail('was read'),(error:KnowledgeError)=>[error.code,error.status,error.message])));
  assert.equal(new Set(messages.map(item=>JSON.stringify(item))).size,1);assert.deepEqual(messages[0].slice(0,2),['NOT_FOUND',404]);
  await assert.rejects(read(async()=>{throw new KnowledgeError('PASSAGE_CUT_UNKNOWN','synthetic',409);})(context(),request),code('PASSAGE_CUT_UNKNOWN'),'a fault of ours is not hidden');
  await assert.rejects(read(async()=>found)(context(),{...request,sourceRef:{...ref,spaceId:'synthetic-elsewhere'}}),code('REF_SCOPE_MISMATCH',403));
  await assert.rejects(read(async()=>found)(context(),{...request,purpose:'marketing_decision'}),code('PURPOSE_MISMATCH',403));
});
