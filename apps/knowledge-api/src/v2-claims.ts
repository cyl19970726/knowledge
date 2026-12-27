import type {Pool} from 'pg';
import {createClaimApplication} from '@commerce/knowledge-application';
import {createPgClaims,migrateClaims} from '@commerce/knowledge-service-adapter';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {mountV2,type V2Host} from './v2-route.ts';

/** The claim ledger. Only its two reads are ports; whatever writes to it is called from inside the service. */
export async function mountV2Claims(host:V2Host,options:{pool:Pool;writerGrant:KnowledgeWriterGrant;sameModelSpaces?:readonly string[]}):Promise<void>{
  await migrateClaims(options.pool);
  const claims=createClaimApplication({port:createPgClaims(options.pool,{writerGrant:options.writerGrant,now:host.now}),sameModelSpaces:options.sameModelSpaces});
  mountV2(host,'claims',claims.claims);mountV2(host,'changes',claims.changes);
}
