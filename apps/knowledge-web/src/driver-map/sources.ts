// Past maps, pages, passages and the lists are read when they are opened, not loaded with the home page.
import type { Cite, Source } from '@commerce/knowledge-contracts/v2';
import { useEffect, useMemo, useState } from 'react';
import { whyOf, type Why } from './library.ts';
import type { ReadPage, ReadSource, Ref } from './types.ts';

export const refKey = (ref: Ref) => `${ref.objectId}/${ref.versionId}`;

export type Failed = { state: 'failed'; why: Why; again: () => void };
export type Reading<Result> = { state: 'reading' } | { state: 'read'; result: Result } | Failed;
/** What came of one read. */
export type Came<Result> = { result: Result } | { why: Why };
/** Asks at once. An answer that is here already comes without a promise; a promise never fails, it says why. */
export function ask<Result>(read: () => Result | Promise<Result>): Came<Result> | Promise<Came<Result>> {
  const lost = (error: unknown) => ({ why: whyOf(error) });
  try { const got = read(); return got instanceof Promise ? got.then(result => ({ result }), lost) : { result: got }; } catch (error) { return lost(error); }
}
/** `key` names what is read; `read` is called again only when the key changes or after a failure. What an earlier key answers late is dropped. */
export function useRead<Result>(read: () => Result | Promise<Result>, key: string, by: unknown): Reading<Result> {
  const [attempt, setAttempt] = useState(0), [settled, setSettled] = useState<{ from: unknown; came: Came<Result> } | null>(null);
  const got = useMemo(() => ask(read), [by, key, attempt]);
  useEffect(() => {
    if (!(got instanceof Promise)) return;
    let wanted = true;
    void got.then(came => { if (wanted) setSettled({ from: got, came }); });
    return () => { wanted = false; };
  }, [got]);
  const came = got instanceof Promise ? settled?.from === got ? settled.came : null : got;
  if (!came) return { state: 'reading' };
  return 'result' in came ? { state: 'read', result: came.result } : { state: 'failed', why: came.why, again: () => setAttempt(count => count + 1) };
}
/**
 * Several reads as one: it is done when each of them has come or failed. Whatever is drawn from them is then drawn in one go, and nothing
 * moves away from under the pointer because something above it came later.
 */
export function useAll<Request, Result>(read: (request: Request) => Result | Promise<Result>, requests: Request[], keyOf: (request: Request) => string): Reading<ReadonlyMap<string, Came<Result>>> & { again: () => void } {
  const [attempt, setAttempt] = useState(0), wanted = new Map(requests.map(request => [keyOf(request), request]));
  const reading = useRead(() => {
    const got = [...wanted].map(([key, request]) => [key, ask(() => read(request))] as const);
    if (!got.some(([, came]) => came instanceof Promise)) return new Map(got as (readonly [string, Came<Result>])[]);
    return Promise.all(got.map(async ([key, came]) => [key, await came] as const)).then(all => new Map(all));
  }, `${attempt} ${[...wanted.keys()].join(' ')}`, read);
  return { ...reading, again: () => setAttempt(count => count + 1) };
}

/** Passages of one source, in the order asked for. */
export const passagesOf = (cites: Cite[]): Parameters<ReadSource>[0] => ({ sourceRef: cites[0]!.sourceRef, passages: cites.map(cite => cite.passage) });
export const passagesKey = ({ sourceRef, passages }: Parameters<ReadSource>[0]) => `${refKey(sourceRef)}#${passages?.join() ?? ''}`;
/** Every group of passages at once. */
export const usePassages = (read: ReadSource, groups: Cite[][]) => useAll<Parameters<ReadSource>[0], Source>(read, groups.map(passagesOf), passagesKey);
export const useWholeSource = (read: ReadSource, sourceRef: Ref) => useRead(() => read({ sourceRef }), refKey(sourceRef), read);
export const usePage = (read: ReadPage, pageId: string, asOf?: string) => useRead(() => read({ pageId, asOf }), `${pageId}@${asOf ?? ''}`, read);
export const usePages = (read: ReadPage, pageIds: string[]) => useAll(read, pageIds.map(pageId => ({ pageId })), ({ pageId }) => pageId);
