import type {z} from 'zod';
import type {SearchRequestSchema,SearchResult} from '@commerce/knowledge-contracts/v2';
import {planPassageQuery} from '@commerce/knowledge-core/passage-query';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import type {SourcePassagePort,SourceTitlePort} from './source-reading.ts';

/**
 * Looks through the sources word by word. Sources that were not looked through, and a question that was cut short or has no words to
 * look for, are said beside the answer, so that an empty one is not taken for "the library has nothing". A single character between words is passed over
 * without a word. With room left, sources whose title alone has the words come last, and are said to be that. There are no pages yet, hence no sentences.
 */
export const createLibrarySearch=(port:Pick<SourcePassagePort,'search'>&SourceTitlePort)=>async(context:ReadContext,{text,limit,purpose}:z.infer<typeof SearchRequestSchema>,warn:(text:string)=>void):Promise<SearchResult>=>{
  if(purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);
  const {hits,uncut,termsDropped}=await port.search(context,text,limit);
  // With room left, every source that has a word in its text is among the hits already.
  const byTitle=hits.length<limit?await port.searchTitles(context,text,limit-hits.length,hits.map(({sourceRef})=>sourceRef)):[];
  const {terms,literal}=planPassageQuery(text);
  if(!terms.length)warn('这句话没法搜：至少要有两个连着的字。没找到不等于库里没有。');
  if(literal)warn('这句话拆不出词，只把整句照字面找了一遍。没找到不等于库里没有。');
  if(termsDropped)warn('这句话太长，只拿前面一部分词去找了。');
  if(byTitle.length)warn(`最后 ${byTitle.length} 段是标题对上了才带出来的，正文里没有这些词。先读原文，再看用不用。`);
  if(uncut)warn(`还有 ${uncut} 份原件没切成段，这次没找过。`);
  return {passages:[...hits,...byTitle].map(({sourceRef,passage,title,text:words})=>({cite:{sourceRef:{...sourceRef,domain:'source'},passage},title,text:words})),sentences:[]};
};
