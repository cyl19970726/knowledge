import type {Pool} from 'pg';
import {createLibrarySearch,createPutBack,createReadSource,type OnStored,type QuestionApplication,type SourceOwnerPort,type SourcePassagePort,type SourceTitlePort} from '@commerce/knowledge-application';
import {createPgClaimLookup,createPgLibrarySources,createPgSourceFeatures} from '@commerce/knowledge-service-adapter';
import type {KnowledgeWriterGrant} from '@commerce/knowledge-core/writer-authority';
import {mountV2,type V2Host} from './v2-route.ts';

/** Reading a source and searching them is always there; handing one in only where writing is allowed, and after the question ledger, whose rows it looks at. */
export function mountV2Sources(host:V2Host,options:{pool:Pool;writerGrant?:KnowledgeWriterGrant;sources:SourceOwnerPort;passages:SourcePassagePort&SourceTitlePort;readerIds:readonly string[];onStored?:OnStored;questions?:Pick<QuestionApplication,'nothingFound'>}):void{
  const {pool,writerGrant,sources,passages,readerIds,onStored,questions}=options;
  mountV2(host,'readSource',createReadSource(createPgSourceFeatures(pool,{sources,passages,leaningOn:createPgClaimLookup(pool).leaningOn})));
  const search=createLibrarySearch(passages);
  mountV2(host,'search',(context,input,_key,warn)=>search(context,input,warn));
  if(writerGrant)mountV2(host,'putBack',createPutBack({port:createPgLibrarySources(pool,{writerGrant,readerIds}),onStored,nothingFound:questions?.nothingFound}));
}
