// The map of the day the timeline is on. Only that day and the ones on either side of it are asked for.
import type { DriverMap } from '@commerce/knowledge-contracts/v2';
import { useEffect, useState } from 'react';
import type { Stop } from './past.ts';
import type { ReadMap } from './types.ts';

/** Dragging passes many days. A day is asked for once the pointer has rested on it this long. */
const REST = 120;
/** The day in view first, then its neighbours, so that one step either way shows at once. */
export const wantedDays = (stops: Stop[], index: number): string[] => [index, index - 1, index + 1].flatMap(i => stops[i]?.asOf ?? []);

export type Day<Now> = { map: Now; /** The map is still the one shown before. */ waiting: boolean; /** Set when the day could not be read. */ again: (() => void) | null };
export function useDay<Now extends DriverMap | null>(readMap: ReadMap, questionId: string, now: Now, stops: Stop[], index: number): Day<Now | DriverMap> {
  const read = (asOf: string) => readMap({ questionId, asOf }), asOf = stops[index].asOf, latest = stops.at(-1)!.asOf;
  const [days, setDays] = useState<ReadonlyMap<string, DriverMap>>(() => {
    const first = asOf === latest ? now : read(asOf);
    return new Map(first === null || first instanceof Promise ? [] : [[asOf, first]]);
  });
  const [failed, setFailed] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  // The current map comes with the home page, which may be read again.
  const here = asOf === latest ? now : days.get(asOf);
  useEffect(() => {
    let wanted = true;
    setFailed(null);
    const timer = setTimeout(() => {
      for (const day of wantedDays(stops, index)) if (day !== latest && !days.has(day)) Promise.resolve(read(day)).then(
        map => setDays(before => before.has(day) ? before : new Map(before).set(day, map)),
        () => { if (wanted && day === asOf) setFailed(day); });
    }, here === undefined ? REST : 0);
    return () => { wanted = false; clearTimeout(timer); };
  }, [readMap, stops, index, attempt]);
  // Until a day arrives, the last one shown stays, dimmed, instead of a blank map.
  const [shown, setShown] = useState<Now | DriverMap>(here ?? now);
  if (here !== undefined && here !== shown) setShown(here);
  return { map: here ?? shown, waiting: here === undefined, again: here === undefined && failed === asOf ? () => setAttempt(count => count + 1) : null };
}
