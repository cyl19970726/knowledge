// A running library, read by the ports and shapes of contract v2. It began as a copy of apps/knowledge-web/src/driver-map/service.ts. The difference: these
// pages may not reach the network, so the app asks for them. It alone knows the address and the token, and a page only names a port.
import { EnvelopeV2Schema, V2_PORTS, type FoundFor } from '@commerce/knowledge-contracts/v2';
import type { z } from 'zod';
import { NotRead, type Library } from './library.ts';

type Ports = typeof V2_PORTS;
export type Port = 'map' | 'rounds' | 'conclusions' | 'chains' | 'claims' | 'questions' | 'sources' | 'readSource';
/** Asks one port. It fails only when there was no answer at all. */
export type Send = (port: Port, body: unknown) => Promise<{ status: number; body: string }>;
export type Space = { projectId: string; spaceId: string; purpose: string };
/** Set by a service that serves a made-up library. */
const MADE_UP = 'synthetic_engineering_fixture';
const MOST = 200, ROUNDS = 100;

export function serviceLibrary({ projectId, spaceId, purpose }: Space, send: Send): Library {
  let synthetic = false, entered = false;
  async function ask<N extends Port>(name: N, request: z.input<Ports[N]['request']>): Promise<z.output<Ports[N]['result']>> {
    let reply: { status: number; body: string };
    try { reply = await send(name, request); } catch { throw new NotRead('failed', `${name}: no answer`); }
    if (reply.status !== 200) throw refusal(name, reply.status, reply.body, entered);
    const read = EnvelopeV2Schema(V2_PORTS[name].result as z.ZodTypeAny).safeParse(parsed(reply.body)), scope = read.data?.effectiveScope;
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
  const from = (cursor: string | undefined) => ({ purpose, limit: MOST, ...cursor === undefined ? {} : { cursor } });
  return {
    get synthetic() { return synthetic; },
    questions: () => whole(async cursor => { const { questions: items, nextCursor } = await ask('questions', from(cursor)); return { items, nextCursor }; }),
    map: ({ questionId }) => ask('map', { questionId }),
    rounds: async ({ questionId }) => { const { rounds, unfinished } = await ask('rounds', { questionId, limit: ROUNDS }); return { rounds, unfinished }; },
    claims: async () => {
      // One part that does not say it, and it is not known of all of them.
      let foundFor: FoundFor[] | null = [];
      const claims = await whole(async cursor => { const { claims: items, foundFor: some, nextCursor } = await ask('claims', from(cursor)); foundFor = foundFor && some ? [...foundFor, ...some] : null; return { items, nextCursor }; });
      return { claims, foundFor };
    },
    sources: () => whole(async cursor => { const { sources: items, nextCursor } = await ask('sources', from(cursor)); return { items, nextCursor }; }),
    readSource: ({ sourceRef, passages }) => ask('readSource', { sourceRef, purpose, ...passages ? { passages } : {} }),
    // One that is not there is left out of the list.
    conclusion: async ({ questionId }) => (await ask('conclusions', { questionIds: [questionId] })).conclusions.find(said => said.questionId === questionId) ?? null,
    chain: async ({ questionId }) => (await ask('chains', { questionIds: [questionId] })).chains.find(chain => chain.questionId === questionId) ?? null,
  };
}

const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
/** A port the service does not have answers 501, or 404 without one of its own codes. With a code, it is the thing asked for that is not there. A token that is not known, or not for this space, opens nothing; one that was good before has run out. */
function refusal(name: Port, status: number, text: string, entered: boolean): NotRead {
  const said = parsed(text), code = typeof said === 'object' && said !== null && 'code' in said && typeof said.code === 'string' ? said.code : null;
  const why = status === 401 || code === 'SCOPE_FORBIDDEN' ? entered ? 'expired' : 'barred' : status === 403 ? 'refused' : status === 501 || (status === 404 && code === null) ? 'closed' : status === 404 ? 'missing' : 'failed';
  return new NotRead(why, `${name}: ${status}${code ? ` ${code}` : ''}`);
}
