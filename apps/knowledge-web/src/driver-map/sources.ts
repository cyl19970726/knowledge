// Past maps, pages, passages and the two lists are read when they are opened, not loaded with the home page.
import type { Cite, Page, Source } from '@commerce/knowledge-contracts/v2';
import { useEffect, useMemo, useState } from 'react';
import type { ReadPage, Reads, ReadSource, Ref, SourceRow } from './types.ts';

/** Keeps what was read; once it has come, the next read of it is immediate. A failed read is forgotten, so it can be tried again. */
function kept<Request, Result>(had: Map<string, Result | Promise<Result>>, read: (request: Request) => Result | Promise<Result>, keyOf: (request: Request) => string): (request: Request) => Result | Promise<Result> {
  return request => {
    const key = keyOf(request), before = had.get(key);
    if (before !== undefined) return before;
    const got = read(request);
    had.set(key, got);
    if (got instanceof Promise) got.then(result => had.set(key, result), () => had.delete(key));
    return got;
  };
}
export const refKey = (ref: Ref) => `${ref.objectId}/${ref.versionId}`;
/** The lists are read afresh each time they are opened, and the current pages once the home page has been read again. */
export function cachedReads(reads: Reads): Reads {
  const pages = new Map<string, Page | Promise<Page>>();
  return {
    ...reads,
    readHome: () => { for (const key of pages.keys()) if (key.endsWith('@')) pages.delete(key); return reads.readHome(); },
    readMap: kept(new Map(), reads.readMap, ({ questionId, asOf }) => `${questionId}@${asOf ?? ''}`),
    readPage: kept(pages, reads.readPage, ({ pageId, asOf }) => `${pageId}@${asOf ?? ''}`),
    readSource: kept(new Map(), reads.readSource, ({ sourceRef, passages }) => `${refKey(sourceRef)}#${passages?.join() ?? ''}`),
  };
}

export type Reading<Result> = { state: 'reading' } | { state: 'read'; result: Result } | { state: 'failed'; again: () => void };
/** `key` names what is read; `read` is called again only when the key changes or after a failure. */
export function useRead<Result>(read: () => Result | Promise<Result>, key: string, by: unknown): Reading<Result> {
  const [attempt, setAttempt] = useState(0), [settled, setSettled] = useState<{ from: unknown; result: Result | null } | null>(null);
  const got = useMemo(read, [by, key, attempt]);
  useEffect(() => {
    if (!(got instanceof Promise)) return;
    let wanted = true;
    got.then(result => { if (wanted) setSettled({ from: got, result }); }, () => { if (wanted) setSettled({ from: got, result: null }); });
    return () => { wanted = false; };
  }, [got]);
  if (!(got instanceof Promise)) return { state: 'read', result: got };
  if (settled?.from !== got) return { state: 'reading' };
  return settled.result !== null ? { state: 'read', result: settled.result } : { state: 'failed', again: () => setAttempt(count => count + 1) };
}
/** Passages of one source, in the order asked for. */
export function useSource(read: ReadSource, cites: Cite[]): Reading<Source> {
  const { sourceRef } = cites[0], passages = cites.map(cite => cite.passage);
  return useRead(() => read({ sourceRef, passages }), `${refKey(sourceRef)}#${passages.join()}`, read);
}
export const useSourceList = (list: Reads['listSources'], asOf?: string): Reading<SourceRow[]> => useRead(() => list({ asOf }), `sources@${asOf ?? ''}`, list);
export const useWholeSource = (read: ReadSource, sourceRef: Ref) => useRead(() => read({ sourceRef }), refKey(sourceRef), read);
export const usePage = (read: ReadPage, pageId: string, asOf?: string) => useRead(() => read({ pageId, asOf }), `${pageId}@${asOf ?? ''}`, read);
