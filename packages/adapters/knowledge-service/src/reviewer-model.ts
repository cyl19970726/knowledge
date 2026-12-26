import type {Pool} from 'pg';
import type {CapabilityContext} from '@commerce/knowledge-application';
import {KnowledgeError} from '@commerce/knowledge-core/types';

/** Versions of one Claude family count as one model: they tend to miss the same things. */
const modelFamily=(name:string)=>/haiku|sonnet|opus|fable/.exec(name.toLowerCase())?.[0]??name.toLowerCase();
/**
 * A reviewing agent may not approve pages its own model wrote, unless the space is named in `sameModelSpaces`.
 * That the reviewer is another principal is checked with the decision itself and has no setting.
 */
export async function assertReviewerModel(pool:Pool,context:CapabilityContext,ticketId:string,sameModelSpaces:ReadonlySet<string>):Promise<void>{
  const reviewer=context.principal.actor;
  if(reviewer?.kind!=='agent'||sameModelSpaces.has(context.scope.spaceId))return;
  // A finalized ticket is left to the decision, which replays its receipt.
  const row=(await pool.query<{writer:string|null}>(`SELECT COALESCE(c.result#>>'{provider,modelReturned}',c.result#>>'{provider,modelRequested}') AS writer
    FROM ccl_knowledge_review_tickets t JOIN ccl_knowledge_compilations c ON c.id::text=t.target_id::text AND c.project_id=t.project_id AND c.space_id=t.space_id
    WHERE t.id=$1 AND t.project_id=$2 AND t.space_id=$3 AND t.state='pending'`,[ticketId,context.scope.projectId,context.scope.spaceId])).rows[0];
  if(row?.writer&&(!reviewer.model||modelFamily(reviewer.model)===modelFamily(row.writer)))
    throw new KnowledgeError('REVIEW_SAME_MODEL','The model that wrote these pages cannot approve them',403);
}
