import type {Pool} from 'pg';
import {createChainReader} from '@commerce/knowledge-application';
import {createPgChains} from '@commerce/knowledge-service-adapter';
import {mountV2,type V2Host} from './v2-route.ts';

/** How what stands under a topic hangs together. The rounds write it, into a table that comes with the claims, so it is mounted after them. */
export function mountV2Chains(host:V2Host,options:{pool:Pool}):void{
  mountV2(host,'chains',createChainReader({port:createPgChains(options.pool)}));
}
