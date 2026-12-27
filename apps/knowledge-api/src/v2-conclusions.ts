import type {Pool} from 'pg';
import {createConclusionReader} from '@commerce/knowledge-application';
import {createPgConclusions} from '@commerce/knowledge-service-adapter';
import {mountV2,type V2Host} from './v2-route.ts';

/** What questions come down to. The rounds write it, into a table that comes with the claims, so it is mounted after them. */
export function mountV2Conclusions(host:V2Host,options:{pool:Pool}):void{
  mountV2(host,'conclusions',createConclusionReader({port:createPgConclusions(options.pool)}));
}
