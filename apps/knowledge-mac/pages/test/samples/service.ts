// A running service, played without a network: it answers the ports from a library held in memory, one part of a list at a time. It began as a copy of
// apps/knowledge-web/test/driver-map-samples/service.ts, which goes away with the web pages.
import { CONTRACT_VERSION_V2, V2_PORTS, type DriverMap } from '@commerce/knowledge-contracts/v2';
import { createDemo, DEMO_SCOPE } from '@commerce/knowledge-contracts/v2/demo';
import { NotRead, type Library } from '../../src/library.ts';
import type { Port, Send, Space } from '../../src/service.ts';

export const SPACE: Space = { projectId: DEMO_SCOPE.projectId, spaceId: DEMO_SCOPE.spaceId, purpose: 'exploration_reading' };
type Reply = { status: number; body: string };
export const reply = (data: unknown, scope: object = DEMO_SCOPE, warnings: string[] = []): Reply => ({ status: 200, body: JSON.stringify({ contractVersion: CONTRACT_VERSION_V2, requestId: 'r1', effectiveScope: scope, observedAt: new Date(0).toISOString(), data, warnings }) });
export const refuse = (status: number, code: string): Reply => ({ status, body: JSON.stringify({ requestId: 'r1', code, message: code, retryable: false, commitStatus: 'not_committed' }) });
/** As the server answers a path it does not know. */
export const closed = (): Reply => ({ status: 404, body: '<!DOCTYPE html><pre>Cannot POST</pre>' });
/** A map from a service that knows nothing yet of where a line lands. */
export function asBefore({ unplaced: _, ...map }: DriverMap) {
  const nodes = map.nodes.filter(node => node.kind !== 'place').map(({ partOf: _, short: __, spot: ___, ...node }) => node), ids = new Set(nodes.map(node => node.id));
  return { ...map, nodes, edges: map.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)).map(({ what: _, ...edge }) => edge) };
}

const PART = 7;
export function service(library: Library, instead: Partial<Record<Port, () => Reply | Promise<Reply>>> = {}): { send: Send; asked: { port: Port; body: any }[] } {
  const asked: { port: Port; body: any }[] = [], { rules: { limits } } = createDemo();
  const part = (name: string, items: unknown[], { cursor }: { cursor?: string }) => { const from = Number(cursor ?? 0), next = from + PART; return { [name]: items.slice(from, next), nextCursor: next < items.length ? String(next) : null }; };
  const answers: Record<Port, (body: any) => Promise<unknown>> = {
    questions: async body => ({ ...part('questions', await library.questions(), body), turnedDown: [], noWord: [] }), map: body => library.map(body), rounds: async body => ({ ...await library.rounds(body), limits }),
    chains: async ({ questionIds }) => ({ chains: (await Promise.all(questionIds.map((questionId: string) => library.chain({ questionId })))).flatMap(chain => chain ?? []) }),
    conclusions: async ({ questionIds }) => ({ conclusions: (await Promise.all(questionIds.map((questionId: string) => library.conclusion({ questionId })))).flatMap(said => said ?? []) }),
    claims: async body => { const { claims, foundFor } = await library.claims(), { claims: some, nextCursor } = part('claims', claims, body); return { claims: some, ...foundFor && part('foundFor', foundFor, body), nextCursor }; }, sources: async body => part('sources', await library.sources(), body), readSource: body => library.readSource(body),
  };
  return { asked, send: async (port, body) => {
    asked.push({ port, body });
    if (!V2_PORTS[port].request.safeParse(body).success) return refuse(400, 'INVALID_REQUEST');
    if (instead[port]) return instead[port]();
    try { return reply(await answers[port](body)); } catch (error) { return error instanceof NotRead ? refuse(404, 'NOT_FOUND') : refuse(500, 'INTERNAL_ERROR'); }
  } };
}
