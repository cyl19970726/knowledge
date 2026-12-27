// The map of the day the timeline is on. Only that day and the ones on either side of it are asked for.
import type { DriverMap } from '@commerce/knowledge-contracts/v2';
import { useEffect, useState } from 'react';
import type { Stop } from './past.ts';
import { ask, type Failed } from './sources.ts';
import type { ReadMap } from './types.ts';

/** Dragging passes many days. A day is asked for once the pointer has rested on it this long. */
const REST = 120;
/** The day in view first, then its neighbours, so that one step either way shows at once. */
export const wantedDays = (stops: Stop[], index: number): string[] => [index, index - 1, index + 1].flatMap(i => stops[i]?.asOf ?? []);

export type Day<Now> = { map: Now; /** The map is still the one shown before. */ waiting: boolean; /** Set when the day could not be read. */ lost: Failed | null };
export function useDay<Now extends DriverMap | null>(readMap: ReadMap, questionId: string, now: Now, stops: Stop[], index: number): Day<Now | DriverMap> {
  const read = (asOf: string) => readMap({ questionId, asOf }), asOf = stops[index].asOf, latest = stops.at(-1)!.asOf;
  const [first] = useState(() => asOf === latest ? null : ask(() => read(asOf))), begun = first === null || first instanceof Promise ? null : first;
  const [days, setDays] = useState<ReadonlyMap<string, DriverMap>>(() => new Map(begun && 'result' in begun ? [[asOf, begun.result]] : []));
  const [failed, setFailed] = useState(begun && 'why' in begun ? { day: asOf, why: begun.why } : null), [attempt, setAttempt] = useState(0);
  // The current map comes with the home page, which may be read again.
  const here = asOf === latest ? now : days.get(asOf);
  useEffect(() => {
    let wanted = true;
    setFailed(null);
    const timer = setTimeout(() => {
      for (const day of wantedDays(stops, index)) if (day !== latest && !days.has(day)) void Promise.resolve(ask(() => read(day))).then(came => {
        if ('result' in came) setDays(before => before.has(day) ? before : new Map(before).set(day, came.result));
        else if (wanted && day === asOf) setFailed({ day, why: came.why });
      });
    }, here === undefined ? REST : 0);
    return () => { wanted = false; clearTimeout(timer); };
  }, [readMap, stops, index, attempt]);
  // Until a day arrives, the last one shown stays, dimmed, instead of a blank map.
  const [shown, setShown] = useState<Now | DriverMap>(here ?? now);
  if (here !== undefined && here !== shown) setShown(here);
  return { map: here ?? shown, waiting: here === undefined, lost: here === undefined && failed?.day === asOf ? { state: 'failed', why: failed.why, again: () => setAttempt(count => count + 1) } : null };
}
