import {ReviewRequestSchema,ReviewDecisionSchema,ReviewEscalationRequestSchema,type ReviewEscalationRequest,type ReviewRequest,type ReviewDecision,type ReviewTicket,type FinalizeReceipt,type CandidateView} from '@commerce/knowledge-contracts';
import {KnowledgeError} from '@commerce/knowledge-core/types';
import {authorizeCapability,type CapabilityContext} from './sources.ts';
const MODEL_FAMILIES=['haiku','sonnet','opus','fable'] as const;
/** The family a full model name belongs to, or null for a name nobody here knows, a misspelt one included. */
export function modelFamily(name:string):typeof MODEL_FAMILIES[number]|null{
  const words=name.toLowerCase().split(/[^a-z]+/);return MODEL_FAMILIES.find(family=>words.includes(family))??null;
}
/**
 * Whether one of these may check what the other wrote. Versions of one family count as one model: they tend to miss the same things.
 * A name that is not known may be anybody, so it counts as the same.
 */
export const areTwoFamilies=(one:string,other:string):boolean=>{const family=modelFamily(one),another=modelFamily(other);return family!==null&&another!==null&&family!==another;};
export interface ReviewPort {
  request(context:CapabilityContext,input:ReviewRequest,key:string):Promise<ReviewTicket>;
  ticket(context:CapabilityContext,id:string):Promise<ReviewTicket|null>;
  viewCandidate(context:CapabilityContext,id:string):Promise<CandidateView|null>;
  decide(context:CapabilityContext,id:string,input:ReviewDecision,key:string):Promise<FinalizeReceipt>;
  /** Pending tickets the caller may decide (never its own proposals), oldest first. */
  queue?(context:CapabilityContext,input:{escalated:'exclude'|'only'|'include';targetKind?:'candidate'|'research_result';limit:number}):Promise<ReviewTicket[]>;
  escalate?(context:CapabilityContext,id:string,input:ReviewEscalationRequest,key:string):Promise<ReviewTicket>;
}
export function createReviewApplication(port:ReviewPort){return{
  request(context:CapabilityContext,input:unknown,key:string){authorizeCapability(context,'review:request');
    const parsed=ReviewRequestSchema.parse(input);if(parsed.purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Review purpose differs',403);
    return port.request(context,parsed,key);},
  ticket:(context:CapabilityContext,id:string)=>port.ticket(context,id),
  viewCandidate:(context:CapabilityContext,id:string)=>port.viewCandidate(context,id),
  decide(context:CapabilityContext,id:string,input:unknown,key:string){authorizeCapability(context,'review:decide');
    return port.decide(context,id,ReviewDecisionSchema.parse(input),key);},
  queue(context:CapabilityContext,input:{escalated:'exclude'|'only'|'include';targetKind?:'candidate'|'research_result';limit:number}){
    if(!context.authorization.actions.includes('review:decide')&&!context.authorization.actions.includes('review:read'))
      throw new KnowledgeError('CAPABILITY_FORBIDDEN','Review queue needs review:read or review:decide',403);
    if(!port.queue)throw new KnowledgeError('REVIEW_QUEUE_UNAVAILABLE','Review queue is unavailable',503);
    return port.queue(context,input);},
  escalate(context:CapabilityContext,id:string,input:unknown,key:string){authorizeCapability(context,'review:decide');
    const parsed=ReviewEscalationRequestSchema.parse(input);if(parsed.purpose!==context.purpose)throw new KnowledgeError('PURPOSE_MISMATCH','Escalation purpose differs',403);
    if(!port.escalate)throw new KnowledgeError('REVIEW_ESCALATION_UNAVAILABLE','Review escalation is unavailable',503);
    return port.escalate(context,id,parsed,key);},
};}
