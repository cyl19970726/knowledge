// A running library, read over HTTP by the paths and shapes of contract v2.
import { EnvelopeV2Schema, V2_BASE_PATH, V2_PORTS } from '@commerce/knowledge-contracts/v2';
import type { z } from 'zod';
import { NotRead, type Library } from './library.ts';

type Ports = typeof V2_PORTS;
type Name = 'map' | 'rounds' | 'claims' | 'questions' | 'pages' | 'readPage' | 'sources' | 'readSource';
export type Access = { /** Where the service is: an origin. */ service: string; projectId: string; spaceId: string; purpose: string; token: string };
/** Set by a service that serves a made-up library. */
const MADE_UP = 'synthetic_engineering_fixture';
const MOST = 200, ROUNDS = 100;

/** The token stays in here and leaves only in the header of a request to this one service. */
export function serviceLibrary({ service, projectId, spaceId, purpose, token }: Access, { send = (url, init) => fetch(url, init), waitMs = 20_000 }: { send?: typeof fetch; waitMs?: number } = {}): Library {
  const base = V2_BASE_PATH.replace(':projectId', () => encodeURIComponent(projectId)).replace(':spaceId', () => encodeURIComponent(spaceId));
  let synthetic = false, entered = false;
  async function ask<N extends Name>(name: N, request: z.input<Ports[N]['request']>): Promise<z.output<Ports[N]['result']>> {
    const url = new URL(`${base}${V2_PORTS[name].path}`, service);
    // The shapes of `map` and `rounds` have no cell for the purpose, so the service takes it from the address.
    if (!('purpose' in request)) url.searchParams.set('purpose', purpose);
    let status: number, text: string;
    try {
      const reply = await send(url, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(request), credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(waitMs) });
      status = reply.status; text = await reply.text();
    } catch { throw new NotRead('failed', `${name}: no answer`); }
    if (status !== 200) throw refusal(name, status, text, entered);
    const read = EnvelopeV2Schema(V2_PORTS[name].result as z.ZodTypeAny).safeParse(parsed(text)), scope = read.data?.effectiveScope;
    if (!read.success || scope?.projectId !== projectId || scope.spaceId !== spaceId) throw new NotRead('failed', `${name}: the answer does not keep to the contract`);
    entered = true;
    synthetic ||= read.data.warnings.includes(MADE_UP);
    return read.data.data as z.output<Ports[N]['result']>;
  }
  /** Follows a list to its end. */
  async function whole<Item>(part: (cursor: string | undefined) => Promise<{ items: Item[]; nextCursor: string | null }>): Promise<Item[]> {
    const all: Item[] = [], seen = new Set<string>();
    for (let cursor: string | undefined;;) {
      const { items, nextCursor } = await part(cursor);
      all.push(...items);
      if (nextCursor === null) return all;
      if (seen.has(nextCursor)) throw new NotRead('failed', 'The list goes round in circles');
      seen.add(cursor = nextCursor);
    }
  }
  const at = (asOf: string | undefined) => asOf === undefined ? {} : { asOf }, from = (cursor: string | undefined) => ({ purpose, limit: MOST, ...cursor === undefined ? {} : { cursor } });
  return {
    get synthetic() { return synthetic; },
    questions: () => whole(async cursor => { const { questions: items, nextCursor } = await ask('questions', from(cursor)); return { items, nextCursor }; }),
    map: ({ questionId, asOf }) => ask('map', { questionId, ...at(asOf) }),
    rounds: ({ questionId }) => ask('rounds', { questionId, limit: ROUNDS }),
    claims: ({ asOf }) => whole(async cursor => { const { claims: items, nextCursor } = await ask('claims', { ...from(cursor), ...at(asOf) }); return { items, nextCursor }; }),
    pages: () => whole(async cursor => { const { pages: items, nextCursor } = await ask('pages', from(cursor)); return { items, nextCursor }; }),
    readPage: ({ pageId, asOf }) => ask('readPage', { pageId, purpose, ...at(asOf) }),
    sources: () => whole(async cursor => { const { sources: items, nextCursor } = await ask('sources', from(cursor)); return { items, nextCursor }; }),
    readSource: ({ sourceRef, passages }) => ask('readSource', { sourceRef, purpose, ...passages ? { passages } : {} }),
  };
}

const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
/** A port the service does not have answers 501, or 404 without one of its own codes. With a code, it is the thing asked for that is not there. A token that is not known, or not for this space, opens nothing; one that was good before has run out. */
function refusal(name: Name, status: number, text: string, entered: boolean): NotRead {
  const said = parsed(text), code = typeof said === 'object' && said !== null && 'code' in said && typeof said.code === 'string' ? said.code : null;
  const why = status === 401 || code === 'SCOPE_FORBIDDEN' ? entered ? 'expired' : 'barred' : status === 403 ? 'refused' : status === 501 || (status === 404 && code === null) ? 'closed' : status === 404 ? 'missing' : 'failed';
  return new NotRead(why, `${name}: ${status}${code ? ` ${code}` : ''}`);
}
