import type {Pool} from 'pg';
import {createRoundReader,createRoundRunner,createSourceDigest,type LibraryModels,type RoundRunner,type SourceOwnerPort,type SourcePassagePort} from '@commerce/knowledge-application';
import {createPgClaimLookup,createPgRounds,createPgSourceFeatures,migrateRounds} from '@commerce/knowledge-service-adapter';
import type {Source} from '@commerce/knowledge-contracts/v2';
import type {ModelDisclosurePolicy} from '@commerce/knowledge-claude-adapter';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import type {LibraryIdentities} from './library.ts';
import {mountV2,type V2Host} from './v2-route.ts';

const TICK_MS=5*60_000;
/** What it takes for the library to work on its own. Without it sources are only kept. */
export interface LibraryAtWork {identities:LibraryIdentities;models:LibraryModels;disclosure:ModelDisclosurePolicy}
/** The rounds, and whoever works them off. Mounted after the ledgers of questions and claims, whose tables both write to. */
export async function mountV2Rounds(host:V2Host,options:{pool:Pool;writerGrant:KnowledgeWriterGrant;sources:SourceOwnerPort;passages:SourcePassagePort;sameModelSpaces?:readonly string[];atWork?:LibraryAtWork}):Promise<RoundRunner|null>{
  const {pool,writerGrant,sources,passages,sameModelSpaces,atWork}=options;
  await migrateRounds(pool);
  const port=createPgRounds(pool,{writerGrant,now:host.now,sameModelSpaces});
  mountV2(host,'rounds',createRoundReader({port}));
  if(!atWork)return null;
  const {identities:{writer,reviewer},models,disclosure}=atWork,actorOf=(entry:typeof writer)=>({principalId:entry.principal.id,kind:'agent' as const,model:entry.principal.actor!.model});
  // Every claim says which model wrote it and which one checked it, so what is declared has to be what runs.
  for(const [role,entry] of [['writer',writer],['reviewer',reviewer]] as const)
    if(entry.principal.actor?.model!==models[role])throw new Error(`The library's ${role} is declared as ${entry.principal.actor?.model}, but ${models[role]} would run`);
  if(!writer.capabilities.actions.includes('sources:features'))throw new Error('The library\'s writer needs sources:features to say who is speaking in a source');
  const allowed=new Set(disclosure.rightsPolicyIds),mayShare=(source:Source)=>{const policy=source.record.provenance?.rightsPolicyRef;return !!policy&&allowed.has(policy);};
  const features=createPgSourceFeatures(pool,{sources,passages,writerGrant});
  return createRoundRunner({port,features,mayShare,models,writer:{principal:writer.principal,authorization:writer.capabilities},reviewer:actorOf(reviewer),now:host.now,
    scopes:writer.principal.spaceIds.map(spaceId=>({projectId:writer.principal.projectId,spaceId})),report:message=>process.stderr.write(`${message}\n`),
    digest:createSourceDigest({features,passages,standing:createPgClaimLookup(pool).inForce,mayShare,rename:port.rename})});
}
/** Goes on with what is waiting at the start and every few minutes, until the server closes. */
export function keepWorking(runner:RoundRunner,closed:AbortSignal):void{
  const tick=()=>void runner.tick().catch(error=>process.stderr.write(`Looking for waiting work failed: ${error instanceof Error?error.message:'Unexpected error'}\n`));
  tick();const timer=setInterval(tick,TICK_MS);timer.unref();
  closed.addEventListener('abort',()=>{clearInterval(timer);void runner.stop();},{once:true});
}
