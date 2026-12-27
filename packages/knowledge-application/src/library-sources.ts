import type {z} from 'zod';
import type {KnowledgeRef,SourceUpsert} from '@commerce/knowledge-contracts';
import type {ListRequestSchema,PutBackRequest,PutBackResult,Question,ReadSourceRequestSchema,Source,SourceFeatures,SourcesResultSchema} from '@commerce/knowledge-contracts/v2';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {digest} from '@commerce/knowledge-core/utils';
import type {Principal,ReadContext} from './index.ts';
import {UNDECLARED,applyFeatures,authorOf,isOpenCell,type FeatureProposal,type FeatureProposalResult,type SourceFeaturePort} from './source-features.ts';
import type {NothingFound} from './questions.ts';
import {assertStorable,authorizeSourceWrite,type CapabilityContext} from './sources.ts';

export type SourcePutBack=Omit<Extract<PutBackRequest,{what:'source'}>,'what'>;
export type PutBackJob=Extract<PutBackResult,{what:'source'}>['job'];
export interface LibrarySourcePort {
  /** All of it or nothing: the source, its title, what the sender knows, and the look at the question. The same key answers the same. What was sent and not stored is said through `warn`. */
  put(context:CapabilityContext,input:SourcePutBack,key:string,warn:(text:string)=>void):Promise<KnowledgeRef>;
}
/** Runs once the source is stored and before the answer goes out. A replayed key runs it again, so one stored source must always lead to one job. */
export type OnStored=(context:CapabilityContext,stored:{sourceRef:KnowledgeRef}&Pick<SourcePutBack,'questionId'|'leaseId'>)=>Promise<PutBackJob>;

const isModel=(author:unknown):boolean=>typeof author==='object'&&author!==null&&digest(author)!==digest(UNDECLARED);
/**
 * Puts in what came along with a source. Whoever sends one was not asked to judge it: what another person settled stays, whoever sends,
 * and what another principal's model found out stays unless a person sends. Whoever has not `seen` what is there only fills what is still open,
 * and a cell that a person left empty is not, not even to them.
 */
export function fillKnown(held:{features:SourceFeatures;proposedBy:Readonly<Record<string,string>>},known:FeatureProposal['features'],sender:Principal,seen=true):FeatureProposalResult{
  if(!Object.keys(known).length)return {features:held.features,kept:[]};
  const author=authorOf(sender.actor),cells:Record<string,unknown>=held.features,by:Record<string,unknown>=held.features.by;
  const theirs=Object.keys(known).filter(name=>!seen&&(!isOpenCell(cells[name])||by[name]===undefined)||held.proposedBy[name]!==sender.id&&(author===null?by[name]===undefined:isModel(by[name])&&!isOpenCell(cells[name])));
  const {features,kept}=applyFeatures(held.features,Object.fromEntries(Object.entries(known).filter(([name])=>!theirs.includes(name))),author);
  return {features,kept:[...theirs,...kept]};
}
/** When it was fetched and which head the sender saw belong to the sending, not to the source. Publisher and day are features: they can be put right without a new version. */
export function sameSource(stored:SourceUpsert,sent:SourceUpsert):boolean{
  const frozen=({obtainedAt:_at,expectedSourceHead:_head,existingObjectId:_object,publisher:_publisher,publishedAt:_day,...rest}:SourceUpsert)=>digest(rest);
  return frozen(stored)===frozen(sent);
}
/** Whoever does not say which version they saw may only send what is there already. What their own side calls that version, who fetched it and what they noted beside it do not matter then: the words are the same. */
export const sameWithoutVersion=(stored:SourceUpsert,sent:SourceUpsert):boolean=>
  sameSource({...stored,acquirer:sent.acquirer,limitations:sent.limitations,externalIdentity:{...stored.externalIdentity,externalVersion:sent.externalIdentity.externalVersion}},sent);
/** The stored source keeps its own limitations. Whoever noted others hears it, or a "heard from somebody else" would be lost without a word. */
export function warnOfUnsaved(stored:Pick<SourceUpsert,'limitations'>,sent:Pick<SourceUpsert,'limitations'>,warn:(text:string)=>void):void{
  const unsaved=sent.limitations.filter(text=>!stored.limitations.includes(text)).length;
  if(unsaved)warn(`库里早有这一份，留的是原来写的 limitations。这回写的有 ${unsaved} 条没存下；要存，就放成新的一版：expectedSourceHead 填现在这一版，externalVersion 换一个，原来的 limitations 一起带上。`);
}
/** The ledger keeps the id of a lease beside the question, never in it. */
export const leaseHolds=({lease}:Pick<Question,'lease'>,held:string|null,leaseId:string,now:Date):boolean=>lease!==null&&held===leaseId&&Date.parse(lease.expiresAt)>now.getTime();

const outside=(context:ReadContext,ref:KnowledgeRef)=>ref.projectId!==context.scope.projectId||ref.spaceId!==context.scope.spaceId;
export const createPutBack=(options:{port:LibrarySourcePort;onStored?:OnStored;nothingFound?:(context:CapabilityContext,request:NothingFound,key:string)=>Promise<Question>})=>async(context:CapabilityContext,request:PutBackRequest,key:string,warn:(text:string)=>void=()=>{}):Promise<PutBackResult>=>{
  if(request.what==='nothing'&&options.nothingFound){const {what,...said}=request;return {what,question:await options.nothingFound(context,said,key)};}
  if(request.what!=='source')throw new KnowledgeError('PUT_BACK_KIND_UNSUPPORTED',`This library does not take a ${request.what} yet`,501);
  const {what,title,features,questionId,leaseId}=request,source=authorizeSourceWrite(context,request.source);
  assertStorable({title,features});
  if(Object.keys(features).length&&authorOf(context.principal.actor)===UNDECLARED)
    throw new KnowledgeError('FEATURE_MODEL_REQUIRED','Features need a sender known to be a person, a service, or an agent with its model',403);
  if(features.mentions?.some(({pageRef})=>pageRef&&outside(context,pageRef)))throw new KnowledgeError('REF_SCOPE_MISMATCH','A source can only mention pages of its own space',403);
  // Neither is ever cut into passages, so nobody could read it back or cite it.
  if(source.custody.mode!=='managed_copy'||source.sourceKind==='caller_feedback')
    throw new KnowledgeError('PUT_BACK_TEXT_REQUIRED','A source for the library brings its own text; an address or feedback cannot be read back',422);
  // Private-use characters are somebody's letters: some PDFs come out in nothing else.
  if(!/[^\s\p{Cc}\p{Cf}\p{Cs}\p{Cn}\p{Default_Ignorable_Code_Point}]/u.test(source.custody.text))
    throw new KnowledgeError('PUT_BACK_TEXT_REQUIRED','custody.text has nothing to read in it, only blanks',422);
  const sourceRef=await options.port.put(context,{title,source,features,questionId,leaseId},key,warn);
  try{return {what,sourceRef,job:await options.onStored?.(context,{sourceRef,questionId,leaseId})??null};
  }catch(cause){throw Object.assign(new KnowledgeError('PUT_BACK_UNFINISHED','The source is stored, but not what follows from it; send the same again with the same key',503),{commitStatus:'committed',cause});}
};

const CLOSED=new Set(['SOURCE_UNREADABLE','SOURCE_PURPOSE_FORBIDDEN','SOURCE_DIGEST_MISMATCH']);
const versionOf=({objectId,versionId}:KnowledgeRef)=>`${objectId}/${versionId}`;
/** That a passage was heard from a source this reader cannot read is said, and which source is not. Only on the way out: the library counts by the whole. */
async function withoutClosedOrigins(port:Pick<SourceFeaturePort,'unreadable'>,context:ReadContext,source:Source):Promise<Source>{
  const named=new Map(source.passages.flatMap(({heardFrom})=>heardFrom&&'sourceRef' in heardFrom?[[versionOf(heardFrom.sourceRef),heardFrom.sourceRef]]:[]));
  if(!named.size)return source;
  const closed=new Set((await port.unreadable(context,[...named.values()])).map(versionOf));
  const hidden=source.passages.filter(({heardFrom})=>heardFrom&&'sourceRef' in heardFrom&&closed.has(versionOf(heardFrom.sourceRef))).map(({id})=>id);
  if(!hidden.length)return source;
  const which=hidden.length>20?`${hidden.slice(0,20).join('、')} 等 ${hidden.length} 段`:hidden.join('、');
  return {...source,record:{...source.record,limitations:[...source.record.limitations.slice(0,99),`${which}另有出处，你看不到。`]},
    passages:source.passages.map(item=>hidden.includes(item.id)?{...item,heardFrom:null}:item)};
}
export interface SourceListPort {
  /** Only what `readSource` would give this caller, so that neither a line nor a page tells of anything else. */
  sources(context:ReadContext,request:Omit<z.infer<typeof ListRequestSchema>,'purpose'>):Promise<z.infer<typeof SourcesResultSchema>>;
}
export const createListSources=(port:SourceListPort)=>async(context:ReadContext,{purpose,...request}:z.infer<typeof ListRequestSchema>)=>{
  if(purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);
  return port.sources(context,request);
};
/** Whoever may read the source gets it. Everybody else hears the same as for a source that does not exist. */
export const createReadSource=(port:Pick<SourceFeaturePort,'readSource'|'unreadable'>)=>async(context:ReadContext,{sourceRef,passages,purpose}:z.infer<typeof ReadSourceRequestSchema>):Promise<Source>=>{
  if(purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);
  if(outside(context,sourceRef))throw new KnowledgeError('REF_SCOPE_MISMATCH','This source belongs to another space',403);
  const source=sourceRef.domain!=='source'?null:await port.readSource(context,sourceRef,passages).catch((error:unknown)=>{
    if(error instanceof KnowledgeError&&CLOSED.has(error.code))return null;throw error;});
  if(!source)throw new KnowledgeError('NOT_FOUND','There is no such source to read here',404);
  return withoutClosedOrigins(port,context,source);
};
