import {randomUUID} from 'node:crypto';
import type {Express,Request,Response} from 'express';
import type {z} from 'zod';
import {CONTRACT_VERSION_V2,EnvelopeV2Schema,V2_BASE_PATH,V2_PORTS} from '@commerce/knowledge-contracts/v2';
import type {CapabilityContext,CapabilityPrincipal,Principal} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';

type Ports=typeof V2_PORTS;
/** What every v2 port needs from the API around it. `now` is the library's clock, see `KnowledgeApiConfig`. */
export interface V2Host {app:Express;now:()=>Date;capabilities:(principalId:string)=>CapabilityPrincipal;warnings:string[]}
/** One v2 port behind the same authentication as v1: scope and purpose, the contract's shapes both ways, one envelope, one way to fail. What `run` warns of goes out beside a good answer. */
export function mountV2<N extends keyof Ports>(host:V2Host,name:N,run:(context:CapabilityContext,input:z.infer<Ports[N]['request']>,key:string,warn:(text:string)=>void)=>Promise<unknown>):void{
  host.app.post(`${V2_BASE_PATH}${V2_PORTS[name].path}`,async(req:Request,res:Response)=>{const requestId=randomUUID();try{
    const principal=res.locals.principal as Principal,scope={projectId:String(req.params.projectId),spaceId:String(req.params.spaceId)};
    const purpose=String(req.body?.purpose??req.query.purpose??'exploration_reading');
    if(scope.projectId!==principal.projectId||!principal.spaceIds.includes(scope.spaceId)||!principal.purposes.includes(purpose))
      throw new KnowledgeError('SCOPE_FORBIDDEN','Project, space or purpose is not authorized',403);
    const input=V2_PORTS[name].request.safeParse(req.body);
    if(!input.success)throw new KnowledgeError('INVALID_REQUEST',input.error.message,400);
    const said:string[]=[],data=await run({scope,principal,purpose,authorization:host.capabilities(principal.id)},input.data as z.infer<Ports[N]['request']>,String(req.header('Idempotency-Key')??''),text=>void said.push(text));
    const body=EnvelopeV2Schema(V2_PORTS[name].result).parse({contractVersion:CONTRACT_VERSION_V2,requestId,effectiveScope:scope,observedAt:host.now().toISOString(),data,warnings:[...host.warnings,...said]});
    res.setHeader('cache-control','no-store');res.json(body);
  }catch(error){const known=error instanceof KnowledgeError?error as KnowledgeError&{commitStatus?:string;operationId?:string}:null,status=known?.status??500;
    res.status(status).json({requestId,code:known?.code??'INTERNAL_ERROR',message:known?.message??'Knowledge request failed',
      // Sending the same again helps when the library was not ready. A conflict stays one until whoever sent it changes something.
      retryable:status===503&&known?.commitStatus!=='unknown',commitStatus:known?.commitStatus??'not_committed',...known?.operationId?{operationId:known.operationId}:{}});
  }});
}
