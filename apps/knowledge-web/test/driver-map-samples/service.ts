// A running service, played without a network: it answers the paths of contract v2 from a library held in memory, one part of a list at a time.
import { CONTRACT_VERSION_V2, V2_BASE_PATH, V2_PORTS } from '@commerce/knowledge-contracts/v2';
import { createDemo, DEMO_SCOPE } from '@commerce/knowledge-contracts/v2/demo';
import { NotRead, type Library } from '../../src/driver-map/library.ts';
import type { Access } from '../../src/driver-map/service.ts';

export const ACCESS: Access = { service: 'http://127.0.0.1:4310', ...DEMO_SCOPE, purpose: 'exploration_reading', token: 'made-up-token' };
type Port = 'questions' | 'map' | 'rounds' | 'claims' | 'pages' | 'read-page' | 'sources' | 'read-source';
export type Asked = { port: Port; url: URL; init: RequestInit; body: any };
/** What a port says instead: an answer of its own, `closed` as when it was never mounted, a wait, or nothing at all. */
export type Instead = (asked: Asked) => Response | Promise<Response | null> | null;

export const reply = (data: unknown, scope: object = DEMO_SCOPE): Response => Response.json({ contractVersion: CONTRACT_VERSION_V2, requestId: 'r1', effectiveScope: scope, observedAt: new Date(0).toISOString(), data, warnings: [] });
export const refuse = (status: number, code: string): Response => Response.json({ requestId: 'r1', code, message: code, retryable: false, commitStatus: 'not_committed' }, { status });
/** As the server answers a path it does not know. */
export const closed = (): Response => new Response('<!DOCTYPE html><pre>Cannot POST</pre>', { status: 404, headers: { 'content-type': 'text/html' } });

const PART = 7;
export function service(library: Library, instead: Partial<Record<Port, Instead>> = {}): { send: typeof fetch; asked: Asked[] } {
  const asked: Asked[] = [], base = V2_BASE_PATH.replace(':projectId', DEMO_SCOPE.projectId).replace(':spaceId', DEMO_SCOPE.spaceId), { unfinished } = createDemo();
  const part = (name: string, items: unknown[], { cursor }: { cursor?: string }) => { const from = Number(cursor ?? 0), next = from + PART; return { [name]: items.slice(from, next), nextCursor: next < items.length ? String(next) : null }; };
  const answers: Record<Port, (body: any) => Promise<unknown>> = {
    questions: async body => ({ ...part('questions', await library.questions(), body), turnedDown: [], noWord: [] }), map: body => library.map(body), rounds: async body => ({ ...await library.rounds(body), limits: createDemo().rules.limits, unfinished }),
    claims: async body => part('claims', await library.claims(body), body), pages: async body => part('pages', await library.pages(), body), sources: async body => part('sources', await library.sources(), body),
    'read-page': body => library.readPage(body), 'read-source': body => library.readSource(body),
  };
  const send = async (at: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(at)), port = url.pathname.slice(base.length + 1) as Port, body = JSON.parse(String(init.body)), request = Object.values(V2_PORTS).find(each => each.path === `/${port}`)!.request;
    if (!url.pathname.startsWith(`${base}/`)) return closed();
    asked.push({ port, url, init, body });
    if (!request.safeParse(body).success) return refuse(400, 'INVALID_REQUEST');
    const other = await instead[port]?.(asked.at(-1)!);
    if (other) return other;
    try { return reply(await answers[port](body)); } catch (error) { return error instanceof NotRead ? refuse(404, 'NOT_FOUND') : refuse(500, 'INTERNAL_ERROR'); }
  };
  return { send, asked };
}
