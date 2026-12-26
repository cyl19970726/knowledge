import {areTwoFamilies,modelFamily} from '@commerce/knowledge-application';
import type {ApiPrincipal} from './index.ts';

/** Whoever writes claims for the library and whoever checks them, by principal id. */
export interface LibraryConfig {writer:string;reviewer:string}
export interface LibraryIdentities {writer:ApiPrincipal;reviewer:ApiPrincipal}

/**
 * Two identities, always. Two model families as well, unless every space they share is named in `sameModelSpaces`.
 * The API refuses to start otherwise: a library that checks itself would look like one that is checked.
 */
export function libraryIdentities(library:LibraryConfig,principals:readonly ApiPrincipal[],sameModelSpaces:readonly string[]=[]):LibraryIdentities{
  const named=(role:keyof LibraryConfig)=>{const found=principals.find(entry=>entry.principal.id===library[role]);
    if(!found)throw new Error(`The library's ${role} is not among the configured principals`);
    if(found.principal.actor?.kind!=='agent'||!found.principal.actor.model)throw new Error(`The library's ${role} must be declared as an agent, with its model`);
    if(modelFamily(found.principal.actor.model)===null)throw new Error(`The library's ${role} is declared with the model "${found.principal.actor.model}", which is not one this service knows. Check the spelling`);
    return {entry:found,model:found.principal.actor.model};};
  const writer=named('writer'),reviewer=named('reviewer');
  if(writer.entry===reviewer.entry)throw new Error('The library needs two principals: nobody checks what they wrote themselves');
  for(const cell of ['spaceIds','purposes'] as const)
    if(writer.entry.principal[cell].some(item=>!reviewer.entry.principal[cell].includes(item)))throw new Error(`The library's reviewer must reach the same ${cell==='spaceIds'?'spaces':'purposes'} as its writer`);
  if(!areTwoFamilies(writer.model,reviewer.model)&&writer.entry.principal.spaceIds.some(space=>!sameModelSpaces.includes(space)))
    throw new Error('The library\'s reviewer must run another model than its writer');
  return {writer:writer.entry,reviewer:reviewer.entry};
}
/** Names only. The clock is not among them: a started server cannot be told what day it is. */
export function readLibraryConfig(env:NodeJS.ProcessEnv):LibraryConfig|undefined{
  const writer=env.KNOWLEDGE_LIBRARY_WRITER?.trim(),reviewer=env.KNOWLEDGE_LIBRARY_REVIEWER?.trim();
  if(!writer&&!reviewer)return undefined;
  if(!writer||!reviewer)throw new Error('Set KNOWLEDGE_LIBRARY_WRITER and KNOWLEDGE_LIBRARY_REVIEWER together');
  return {writer,reviewer};
}
