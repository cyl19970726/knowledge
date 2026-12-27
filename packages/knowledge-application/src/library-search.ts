import type {z} from 'zod';
import type {SearchRequestSchema,SearchResult} from '@commerce/knowledge-contracts/v2';
import {planPassageQuery} from '@commerce/knowledge-core/passage-query';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {ReadContext} from './index.ts';
import type {SourcePassagePort} from './source-reading.ts';

/**
 * Looks through the sources word by word. Sources that were not looked through, and a question that was cut short or has no words to
 * look for, are said beside the answer, so that an empty one is not taken for "the library has nothing". A single character between words is passed over
 * without a word. There are no pages yet, hence no sentences.
 */
export const createLibrarySearch=(port:Pick<SourcePassagePort,'search'>)=>async(context:ReadContext,{text,limit,purpose}:z.infer<typeof SearchRequestSchema>,warn:(text:string)=>void):Promise<SearchResult>=>{
  if(purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Requested purpose differs from authenticated context',403);
  const {hits,uncut,termsDropped}=await port.search(context,text,limit);
  const {terms,literal}=planPassageQuery(text);
  if(!terms.length)warn('这句话没法搜：至少要有两个连着的字。没找到不等于库里没有。');
  if(literal)warn('这句话拆不出词，只把整句照字面找了一遍。没找到不等于库里没有。');
  if(termsDropped)warn('这句话太长，只拿前面一部分词去找了。');
  if(uncut)warn(`还有 ${uncut} 份原件没切成段，这次没找过。`);
  return {passages:hits.map(({sourceRef,passage,title,text:words})=>({cite:{sourceRef:{...sourceRef,domain:'source'},passage},title,text:words})),sentences:[]};
};
