// The map of the day the timeline is on. Only that day and the ones on either side of it are asked for.
import type { DriverMap } from '@commerce/knowledge-contracts/v2';
import { useEffect, useState } from 'react';
import type { Stop } from './past.ts';
import type { ReadMap } from './types.ts';

/** Dragging passes many days. A day is asked for once the pointer has rested on it this long. */
const REST = 120;
/** The day in view first, then its neighbours, so that one step either way shows at once. */
export const wantedDays = (stops: Stop[], index: number): string[] => [index, index - 1, index + 1].flatMap(i => stops[i]?.asOf ?? []);

export type Day = { map: DriverMap; /** The map is still the one shown before. */ waiting: boolean; /** Set when the day could not be read. */ again: (() => void) | null };
export function useDay(readMap: ReadMap, now: DriverMap, stops: Stop[], index: number): Day {
  const read = (asOf: string) => readMap({ questionId: now.question.id, asOf }), asOf = stops[index].asOf;
  const [days, setDays] = useState<ReadonlyMap<string, DriverMap>>(() => {
    const first = asOf === now.asOf ? now : read(asOf);
    return new Map(first instanceof Promise ? [] : [[asOf, first]]);
  });
  const [failed, setFailed] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  // The current map comes with the home page, which may be read again.
  const here = asOf === now.asOf ? now : days.get(asOf);
  useEffect(() => {
    let wanted = true;
    setFailed(null);
    const timer = setTimeout(() => {
      for (const day of wantedDays(stops, index)) if (day !== now.asOf && !days.has(day)) Promise.resolve(read(day)).then(
        map => setDays(before => before.has(day) ? before : new Map(before).set(day, map)),
        () => { if (wanted && day === asOf) setFailed(day); });
    }, here ? 0 : REST);
    return () => { wanted = false; clearTimeout(timer); };
  }, [readMap, stops, index, attempt]);
  // Until a day arrives, the last one shown stays, dimmed, instead of a blank map.
  const [shown, setShown] = useState(here ?? now);
  if (here && here !== shown) setShown(here);
  return { map: here ?? shown, waiting: !here, again: !here && failed === asOf ? () => setAttempt(count => count + 1) : null };
}
