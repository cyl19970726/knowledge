// One read of the library as React sees it. Copied from apps/knowledge-web/src/driver-map/sources.ts.
import { useEffect, useMemo, useState } from 'react';
import { whyOf, type Why } from './library.ts';

export type Failed = { state: 'failed'; why: Why; again: () => void };
export type Reading<Result> = { state: 'reading' } | { state: 'read'; result: Result } | Failed;
type Came<Result> = { result: Result } | { why: Why };
/** Asks at once. An answer that is here already comes without a promise; a promise never fails, it says why. */
function ask<Result>(read: () => Result | Promise<Result>): Came<Result> | Promise<Came<Result>> {
  const lost = (error: unknown) => ({ why: whyOf(error) });
  try { const got = read(); return got instanceof Promise ? got.then(result => ({ result }), lost) : { result: got }; } catch (error) { return lost(error); }
}
/** `key` names what is read; `read` is called again only when the key or `by` changes, or after a failure. What an earlier key answers late is dropped. */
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
