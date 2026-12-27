import type {Pool} from 'pg';
import {createClaimApplication,createLibraryAsk,type AnswerModels,type SourceOwnerPort,type SourcePassagePort} from '@commerce/knowledge-application';
import {mayShareSource,type ModelDisclosurePolicy} from '@commerce/knowledge-claude-adapter';
import {createPgClaims,createPgLibraryAnswers,createPgSourceFeatures,migrateLibraryAnswers} from '@commerce/knowledge-service-adapter';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {mountV2,type V2Host} from './v2-route.ts';

/** Answers from the library. Mounted only where there are models for it, after the ledger of claims, whose list it reads like anybody else. */
export async function mountV2Ask(host:V2Host,options:{pool:Pool;writerGrant:KnowledgeWriterGrant;sources:SourceOwnerPort;passages:SourcePassagePort;models:AnswerModels;disclosure:ModelDisclosurePolicy}):Promise<void>{
  const {pool,writerGrant,sources,passages,models,disclosure}=options;
  await migrateLibraryAnswers(pool);
  mountV2(host,'ask',createLibraryAsk({port:createPgLibraryAnswers(pool,{writerGrant}),passages,features:createPgSourceFeatures(pool,{sources,passages}),
    claims:createClaimApplication({port:createPgClaims(pool,{writerGrant,now:host.now})}).claims,mayShare:mayShareSource(disclosure),models,now:host.now}));
}
