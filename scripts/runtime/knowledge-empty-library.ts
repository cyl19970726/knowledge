import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {migrateKnowledge} from '../../packages/knowledge/src/migrations.ts';
import {rotateKnowledgeWriterAuthority} from '../../packages/knowledge/src/writer-authority.ts';
import type {LibraryModels} from '../../packages/knowledge-application/src/index.ts';
import {tokenSha256,type ApiPrincipal,type KnowledgeApiConfig} from '../../apps/knowledge-api/src/index.ts';

/** What each identity may do. The writer cannot decide a review and the reviewer cannot write, on top of the check that they are two. */
const ACTIONS={
  writer:['sources:features','questions:read','questions:write','questions:take','claims:read'],
  reviewer:['review:read','review:decide','questions:read','claims:read'],
  person:['sources:write','sources:revoke','questions:read','questions:write','claims:read','rounds:read'],
};
type Role=keyof typeof ACTIONS;
/**
 * A library with nothing in it, for tests and exams: a new project with one space, a writer and a reviewer on two models, and a person who
 * asks and hands in sources. A project that already has a writer is refused, so this never opens somebody's library.
 */
export async function openEmptyLibrary(pool:Pool,options:{projectId?:string;spaceId?:string;purposes?:string[];models?:{writer:string;reviewer:string};now?:()=>Date;
  /** Whatever plays the two models. Without it sources are only kept. */
  libraryModels?:(models:{writer:string;reviewer:string})=>LibraryModels}={}){
  const projectId=options.projectId??`synthetic-${randomUUID()}`,spaceId=options.spaceId??'synthetic-library';
  const models=options.models??{writer:'claude-haiku-5-5',reviewer:'claude-sonnet-5-6'};
  await migrateKnowledge(pool);
  const writerGrant=await rotateKnowledgeWriterAuthority(pool,projectId,null,{ownerId:'synthetic-library',mode:'active'});
  const tokens=Object.fromEntries(Object.keys(ACTIONS).map(role=>[role,`synthetic-${randomUUID()}`])) as Record<Role,string>;
  const principals=(Object.keys(ACTIONS) as Role[]).map((role):ApiPrincipal=>({tokenSha256:tokenSha256(tokens[role]),
    principal:{id:`library-${role}`,clientInstallationId:`library-${role}`,projectId,spaceIds:[spaceId],purposes:options.purposes??['exploration_reading'],
      actor:role==='person'?{kind:'human',model:null}:{kind:'agent',model:models[role]}},
    capabilities:{actions:ACTIONS[role],adapterIds:['manual'],rightsPolicyIds:['synthetic-local-only']}}));
  const api:Pick<KnowledgeApiConfig,'pool'|'principals'|'library'|'writerGrant'|'now'|'libraryModels'|'modelDisclosure'>={pool,principals,library:{writer:'library-writer',reviewer:'library-reviewer'},writerGrant,...options.now?{now:options.now}:{},
    ...options.libraryModels?{libraryModels:options.libraryModels(models),modelDisclosure:{rightsPolicyIds:['synthetic-local-only'],allowWikiPages:false}}:{}};
  return {projectId,spaceId,tokens,api};
}
