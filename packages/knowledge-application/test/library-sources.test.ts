import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {SourceUpsertSchema,type SourceUpsert} from '@commerce/knowledge-contracts';
import {PutBackRequestSchema,PutBackResultSchema,type PutBackRequest,type Source,type SourceFeatures} from '@commerce/knowledge-contracts/v2';
import {createPutBack,createReadSource,fillKnown,leaseHolds,sameSource,type LibrarySourcePort,type OnStored,type SourcePutBack} from '../src/library-sources.ts';
import {programFeatures} from '../src/source-features.ts';
import type {Principal} from '../src/index.ts';
import type {CapabilityContext} from '../src/sources.ts';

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
  const held={features:programFeatures(source(),TEXT),proposedBy:{}},known={kind:'report' as const,publisher:'合成别家',side:'合成的立场'};
  const by=(principal:Principal)=>{const {features,kept}=fillKnown(held,known,principal);return [features.kind,features.by.kind,features.publisher,features.by.publisher,kept];};
  assert.deepEqual(by(person),['report',undefined,'合成别家',undefined,[]]);
  assert.deepEqual(by(service),['report','program','合成别家','program',[]]);
  assert.deepEqual(by(agent),['report',{model:'model-a'},'合成船务','program',['publisher']],'a model does not replace what the program read off the source');
  for(const nameless of [who('nobody'),who('nobody',{kind:'agent',model:null})]){
    assert.throws(()=>fillKnown(held,known,nameless),code('FEATURE_MODEL_REQUIRED',403));
    assert.deepEqual(fillKnown(held,{},nameless),{features:held.features,kept:[]},'a source on its own needs no name');}
});

test('handing a source in again changes no cell that somebody else filled, unless a person does',()=>{
  const features:SourceFeatures={...programFeatures(source(),TEXT),kind:'commentary',side:'合成的立场',mentions:[{name:'合成船员',pageRef:null}]};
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
  // What a model left empty is still open, what a person left empty is settled.
  const empty={features:{...held.features,side:null},proposedBy:held.proposedBy};assert.equal(fillKnown(empty,{side:'合成的新立场'},agent).features.side,'合成的新立场');
  const {side:_side,...none}=held.features.by;assert.deepEqual(fillKnown({features:{...held.features,side:null,by:none},proposedBy:{side:'person'}},{side:'合成的新立场'},agent).kept,['side']);
});

test('the same source is the same words from the same place, whenever it was fetched',()=>{
  const stored=source();
  assert.equal(sameSource(JSON.parse(JSON.stringify(stored)),source({obtainedAt:'2026-12-01T00:00:00.000Z',expectedSourceHead:id(2),existingObjectId:id(1)})),true);
  for(const over of [{publisher:null},{limitations:[]},{custody:{mode:'managed_copy' as const,text:`${TEXT}。`}},{publishedAt:'2026-11-01T00:00:00.000Z'}])assert.equal(sameSource(stored,source(over)),false);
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
    sentences:[{id:'s1',text:'合成的一句。',cites:[{sourceRef:ref,passage:'p1'}],claim:null}],unknowns:[],answer:null}}),'PUT_BACK_KIND_UNSUPPORTED',501);
  await refused(handIn(),'CAPABILITY_FORBIDDEN',403,context(agent,{actions:['sources:features']}));
  await refused(handIn(),'CAPABILITY_FORBIDDEN',403,{...context(),scope:{...scope,spaceId:'synthetic-elsewhere'}});
  await refused(handIn(),'SOURCE_RIGHTS_FORBIDDEN',403,context(agent,{adapterIds:[]}));await refused(handIn(),'SOURCE_RIGHTS_FORBIDDEN',403,context(agent,{rightsPolicyIds:[]}));
  const page={...scope,domain:'knowledge' as const,objectId:id(3),versionId:id(4),contentDigest:null};
  await refused(handIn({features:{mentions:[{name:'合成别处',pageRef:{...page,spaceId:'synthetic-elsewhere'}}]}}),'REF_SCOPE_MISMATCH',403);
  await refused(handIn({source:source({custody:{mode:'reference_only',opaqueLocator:'synthetic-locator'}})}),'PUT_BACK_TEXT_REQUIRED',422);
  await refused(handIn({source:source({sourceKind:'caller_feedback'})}),'PUT_BACK_TEXT_REQUIRED',422);
  assert.equal(seen.length,0);
  const request=handIn({features:{mentions:[{name:'合成本处',pageRef:page}]},questionId:id(5),leaseId:id(6)});
  assert.deepEqual(PutBackResultSchema.parse(await putBack(context(),request,'key')),{what:'source',sourceRef:ref,job:null});
  assert.deepEqual([{what:'source',...seen[0]}],[request],'title, features, question and lease all go along');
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

test('a source that cannot be read says so without a reason',async()=>{
  const request={sourceRef:ref,purpose:'exploration_reading'},read=(answer:()=>Promise<Source|null>)=>createReadSource({readSource:answer});
  const found={title:'合成的标题'} as Source;let asked:unknown[]=[];
  assert.equal(await createReadSource({async readSource(...args){asked=args;return found;}})(context(),{...request,passages:['p2']}),found);
  assert.deepEqual(asked.slice(1),[ref,['p2']]);
  const closed=[async()=>null,...['SOURCE_UNREADABLE','SOURCE_PURPOSE_FORBIDDEN','SOURCE_DIGEST_MISMATCH'].map(value=>async()=>{throw new KnowledgeError(value,'synthetic reason',403);})];
  const messages=await Promise.all([...closed.map(answer=>read(answer)(context(),request)),read(async()=>found)(context(),{...request,sourceRef:{...ref,domain:'analysis'}})]
    .map(answer=>answer.then(()=>assert.fail('was read'),(error:KnowledgeError)=>[error.code,error.status,error.message])));
  assert.equal(new Set(messages.map(item=>JSON.stringify(item))).size,1);assert.deepEqual(messages[0].slice(0,2),['NOT_FOUND',404]);
  await assert.rejects(read(async()=>{throw new KnowledgeError('PASSAGE_CUT_UNKNOWN','synthetic',409);})(context(),request),code('PASSAGE_CUT_UNKNOWN'),'a fault of ours is not hidden');
  await assert.rejects(read(async()=>found)(context(),{...request,sourceRef:{...ref,spaceId:'synthetic-elsewhere'}}),code('REF_SCOPE_MISMATCH',403));
  await assert.rejects(read(async()=>found)(context(),{...request,purpose:'marketing_decision'}),code('PURPOSE_MISMATCH',403));
});
