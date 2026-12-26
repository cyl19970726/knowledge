import {randomUUID} from 'node:crypto';
import type {Express,Request,Response} from 'express';
import type {Pool} from 'pg';
import {CONTRACT_VERSION_V2,EnvelopeV2Schema,V2_BASE_PATH,V2_PORTS} from '@commerce/knowledge-contracts/v2';
import {createQuestionApplication,type CapabilityContext,type CapabilityPrincipal,type KnowledgeApplication,type Principal,type ReadContext} from '@commerce/knowledge-application';
import {createPgQuestions,migrateQuestions} from '@commerce/knowledge-service-adapter';
import {KnowledgeError,type KnowledgeStore} from '@commerce/knowledge-core/types';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';

const PAGE_BYTES=1_000_000;
type Reader=Pick<KnowledgeApplication,'inspectWikiCandidate'|'readCandidate'>;
/** The current version of a page through the bounded page read: published, valid, reviewed for this purpose, its sources readable by this principal. */
export const currentPageReader=(store:Pick<KnowledgeStore,'head'>,reader:Reader)=>async(context:ReadContext,pageRef:{objectId:string})=>{
  const head=await store.head(context.scope.projectId,pageRef.objectId);if(!head)return null;
  try{return await reader.readCandidate(context,await reader.inspectWikiCandidate(context,{...context.scope,domain:'knowledge',...head,contentDigest:null}),PAGE_BYTES);
  }catch(error){if(error instanceof KnowledgeError&&error.status<500)return null;throw error;}
};
/** The question ledger. Mounted only where writing is allowed, behind the same authentication as v1. */
export async function mountV2Questions(app:Express,options:{pool:Pool;writerGrant:KnowledgeWriterGrant;store:Pick<KnowledgeStore,'head'>;reader:Reader;
  capabilities:(principalId:string)=>CapabilityPrincipal;warnings:string[]}):Promise<void>{
  await migrateQuestions(options.pool);
  const questions=createQuestionApplication({port:createPgQuestions(options.pool,{writerGrant:options.writerGrant}),readPage:currentPageReader(options.store,options.reader)});
  const mount=<N extends 'putQuestion'|'takeQuestion'|'questions'>(name:N,run:(context:CapabilityContext,input:any,key:string)=>Promise<unknown>)=>
    app.post(`${V2_BASE_PATH}${V2_PORTS[name].path}`,async(req:Request,res:Response)=>{const requestId=randomUUID();try{
      const principal=res.locals.principal as Principal,scope={projectId:String(req.params.projectId),spaceId:String(req.params.spaceId)};
      const purpose=String(req.body?.purpose??req.query.purpose??'exploration_reading');
      if(scope.projectId!==principal.projectId||!principal.spaceIds.includes(scope.spaceId)||!principal.purposes.includes(purpose))
        throw new KnowledgeError('SCOPE_FORBIDDEN','Project, space or purpose is not authorized',403);
      const input=V2_PORTS[name].request.safeParse(req.body);
      if(!input.success)throw new KnowledgeError('INVALID_REQUEST',input.error.message,400);
      const data=await run({scope,principal,purpose,authorization:options.capabilities(principal.id)},input.data,String(req.header('Idempotency-Key')??''));
      const body=EnvelopeV2Schema(V2_PORTS[name].result).parse({contractVersion:CONTRACT_VERSION_V2,requestId,effectiveScope:scope,observedAt:new Date().toISOString(),data,warnings:options.warnings});
      res.setHeader('cache-control','no-store');res.json(body);
    }catch(error){const known=error instanceof KnowledgeError?error as KnowledgeError&{commitStatus?:string;operationId?:string}:null,status=known?.status??500;
      res.status(status).json({requestId,code:known?.code??'INTERNAL_ERROR',message:known?.message??'Knowledge request failed',
        retryable:(status===409||status===503)&&known?.commitStatus!=='unknown',commitStatus:known?.commitStatus??'not_committed',...known?.operationId?{operationId:known.operationId}:{}});
    }});
  mount('putQuestion',questions.putQuestion);mount('takeQuestion',questions.takeQuestion);mount('questions',questions.questions);
}
