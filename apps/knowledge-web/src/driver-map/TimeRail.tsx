import type { KeyboardEvent } from 'react';
import { spread } from './layout.ts';
import type { Stop } from './past.ts';
import { momentWord } from './words.ts';

type Moment = Pick<Stop, 'asOf'>;
const TICKS = 1000;
/** Where each date sits, from 0 to 1: by real time, but never closer than `gap`, or the dots of a busy week would lie on top of each other. */
export function placesOf(stops: Moment[], gap: number): number[] {
  const times = stops.map(stop => Date.parse(stop.asOf)), first = times[0], length = Math.max(1, times.at(-1)! - first), last = stops.length - 1;
  if (last < 1) return times.map(() => 1);
  return spread(times.map(time => (time - first) / length), Array(last).fill(Math.min(gap, 1 / last)), times.map((_, i) => i === 0 || i === last ? 1e6 : 1), 0, 1);
}
/** The date closest to the pointer. */
export const nearestPlace = (along: number[], at: number): number => along.reduce((best, place, i) => Math.abs(place - at) < Math.abs(along[best] - at) ? i : best, 0);
/** Dates too close together would overlap. The selected, current and oldest dates are written first, the rest where there is room. Every dot stays. */
export function named(along: number[], index: number, room: number): Set<number> {
  const shown = new Set([index]), last = along.length - 1;
  for (const i of [last, 0, ...along.map((_, i) => last - i)]) if (!shown.has(i) && [...shown].every(other => Math.abs(along[i] - along[other]) >= room)) shown.add(i);
  return shown;
}
export function TimeRail({ stops, index, wide, onMove, onHold }: { stops: Stop[]; index: number; wide: boolean; onMove: (index: number) => void; /** Called when the days being passed are not yet a choice. */ onHold: () => void }) {
  if (stops.length < 2) return null;
  const along = placesOf(stops, wide ? 0.026 : 0.068), words = named(along, index, wide ? 0.1 : 0.27), here = momentWord(stops[index].asOf, stops);
  const onKeyDown = (event: KeyboardEvent) => {
    const next = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: stops.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (stops[next]) { onHold(); onMove(next); }
  };
  return <section className="dm-time" aria-label="时间">
    {wide && <strong data-past={index < stops.length - 1 || undefined}>{index < stops.length - 1 ? `${here}以为的` : '往回拖'}</strong>}
    <div className="dm-track">
      <i className="dm-gone" aria-hidden="true" style={{ width: `${along[index] * 100}%` }} />
      <input type="range" aria-label="看哪一天的图" min={0} max={TICKS} step={1} value={Math.round(along[index] * TICKS)} aria-valuetext={here}
        onChange={event => { const next = nearestPlace(along, Number(event.target.value) / TICKS); if (next !== index) { onHold(); onMove(next); } }} onKeyDown={onKeyDown} />
      {stops.map((stop, i) => <button key={stop.asOf} type="button" tabIndex={-1} style={{ left: `${along[i] * 100}%` }} data-on={i === index || undefined} aria-label={momentWord(stop.asOf, stops)} onClick={() => onMove(i)}><i aria-hidden="true" />{words.has(i) && momentWord(stop.asOf, stops)}</button>)}
    </div>
  </section>;
}
