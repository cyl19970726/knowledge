import {KnowledgeError} from '@commerce/knowledge-core/types';
import type {Claim,Source} from '@commerce/knowledge-contracts/v2';
import {groundsOf} from './claims.ts';
import type {SourceFeaturePort} from './source-features.ts';
import type {CapabilityContext} from './sources.ts';

/** What every step shares in which one model writes a few cells about claims and another checks them. */
export const ADDRESS=/:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|gov|edu|cn|ai|dev|app|co)\b/iu;
/** One line, and nothing in it that a ledger cannot hold. */
export const tidy=(text:string|null)=>text?.replace(/[\s\p{Cc}\p{Cs}]+/gu,' ').trim()||null;
/** As long as the ledger takes. A sign that would be cut in half goes as a whole. */
const WRONG_MAX=500;
/** What a reviewer held against something. */
export const wrongOf=(wrong:string|null)=>(tidy(wrong)??'审的人说不行，没说哪里不行').slice(0,WRONG_MAX).replace(/[\uD800-\uDBFF]$/,'');
/** The sources that carry a claim, each once. Null where one of them may not go to a model, or cannot be read: then what was made of it may not go either. */
export function shareableSources({features,mayShare}:{features:Pick<SourceFeaturePort,'readSource'>;mayShare:(source:Source)=>boolean},reader:CapabilityContext):(claim:Claim)=>Promise<Source[]|null>{
  const read=new Map<string,Promise<Source|null>>();
  return async claim=>{const all=await Promise.all(groundsOf(claim).map(({sourceRef,passage})=>{const at=`${sourceRef.objectId}/${sourceRef.versionId}`,
      source=read.get(at)??features.readSource(reader,{...sourceRef,contentDigest:null},[passage]).then(found=>found&&mayShare(found)?found:null).catch((error:unknown)=>{if(error instanceof KnowledgeError&&error.status<500)return null;throw error;});
      read.set(at,source);return source;}));
    return all.every(source=>source!==null)?[...new Set(all)]:null;};
}
