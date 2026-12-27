import type {Pool} from 'pg';
import {createMapReader} from '@commerce/knowledge-application';
import {createPgMap} from '@commerce/knowledge-service-adapter';
import {mountV2,type V2Host} from './v2-route.ts';

/** The driver map. It has no table of its own, so it is mounted after the ledgers it is worked out from. */
export function mountV2Map(host:V2Host,options:{pool:Pool}):void{
  mountV2(host,'map',createMapReader({port:createPgMap(options.pool),now:host.now}));
}
