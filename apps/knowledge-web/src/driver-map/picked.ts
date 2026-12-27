// The selection, the date, the open list and whatever is open on top of it live in the address, so the browser's back button works.
import type { DriverMap } from '@commerce/knowledge-contracts/v2';
import { useCallback, useEffect, useRef, useState } from 'react';
import { lineId } from './layout.ts';

export type Picked = { kind: 'line' | 'node' | 'loop'; id: string } | { kind: 'changes' | 'review' | 'asks' } | null;
/**
 * A page, a source, or a thing on the map that has no page, being read. `said` is what is picked in it: on a page a sentence, or a claim
 * (opening a page from a line lands on the sentence that states it); in a source a passage; of a thing one of its claims.
 */
export type Open = { kind: 'page' | 'source' | 'thing'; id: string; said: string | null };
export type ListName = 'questions' | 'pages' | 'sources';
export type View = {
  /** Whose home page it is: a question's id. Null is the first one asked. */ topic: string | null;
  at: string | null; /** Picking makes a new one, even of what is picked already. Everything else keeps the one there is, so it shows whether the reader has just picked. */ picked: Picked; trail: string[];
  /** Null is the map. */
  list: ListName | null;
  /** How the list is grouped, and the one kind it is narrowed to. */
  by: string | null; only: string | null;
  /** What is open on top of the map or the list, the last one in front. Going back closes one. */
  open: Open[];
  /** On a phone, whether what is picked in the front page shows its sheet. It is not in the address: only a tap there raises it, never arriving, going back or reloading. */
  raised: boolean;
};
export const HOME: View = { topic: null, at: null, picked: null, trail: [], list: null, by: null, only: null, open: [], raised: false };

/** Every change lowers the sheet, but for the tap that raises it. */
export const changed = (view: View, change: Partial<View>): View => ({ ...view, raised: false, ...change });
/** Picks something in the page or source in front. A wide screen shows it beside the page and has no sheet to raise. */
export const tapped = (view: View, said: string, wide: boolean): View => changed(view, { open: view.open.map((item, i) => i === view.open.length - 1 ? { ...item, said } : item), raised: !wide });
export const pickedKey = (picked: NonNullable<Picked>): string => 'id' in picked ? `${picked.kind}:${picked.id}` : picked.kind;
/** The view an address asks for. What was picked already is not picked again. */
export const returned = (before: View, view: View): View => before.picked && view.picked && pickedKey(before.picked) === pickedKey(view.picked) ? { ...view, picked: before.picked } : view;

/** Reading the home page again may draw a line from a newer version of its claim. The one picked is then the newer one. */
export function followed(map: DriverMap, picked: Picked): Picked {
  if (picked?.kind !== 'line' || map.edges.some(edge => lineId(edge) === picked.id)) return picked;
  const next = map.edges.find(edge => picked.id.startsWith(`${edge.claim.id}/`));
  return next ? { kind: 'line', id: lineId(next) } : picked;
}

const DEEPEST = 6;
/** Opening something that is already open underneath goes back to it instead of piling up. */
export function opened(open: Open[], next: Open): Open[] {
  const under = open.findIndex(item => item.kind === next.kind && item.id === next.id);
  return [...(under < 0 ? open : open.slice(0, under)), next].slice(-DEEPEST);
}

const PLAIN = ['changes', 'review', 'asks'] as const;
const isList = (value: string | null): value is ListName => value === 'questions' || value === 'pages' || value === 'sources';
export function readView(hash: string): View {
  const query = new URLSearchParams(hash.replace(/^#/, '')), open: Open[] = [], list = query.get('list');
  // In the order they were opened; `said` belongs to the one before it.
  for (const [key, value] of query) {
    if (key === 'page' || key === 'source' || key === 'thing') open.push({ kind: key, id: value, said: null });
    else if (key === 'said' && open.length) open.at(-1)!.said = value;
  }
  const of = (kind: 'line' | 'node' | 'loop'): Picked => query.has(kind) ? { kind, id: query.get(kind)! } : null;
  return {
    topic: query.get('topic') || null, at: query.get('at'), list: isList(list) ? list : null, by: query.get('by'), only: query.get('only'), open: open.slice(-DEEPEST),
    picked: of('line') ?? of('node') ?? of('loop') ?? PLAIN.filter(kind => query.has(kind)).map(kind => ({ kind }))[0] ?? null,
    trail: query.getAll('trail').filter(Boolean), raised: false,
  };
}
export function writeView(view: View): string {
  const query = new URLSearchParams();
  for (const key of ['topic', 'at', 'list', 'by', 'only'] as const) if (view[key]) query.set(key, view[key]);
  for (const id of view.trail) query.append('trail', id);
  if (view.picked) query.set(view.picked.kind, 'id' in view.picked ? view.picked.id : '1');
  for (const { kind, id, said } of view.open) { query.append(kind, id); if (said) query.append('said', said); }
  return query.size ? `#${query}` : '';
}

const DOWN = ['pointerdown', 'touchstart', 'keydown'] as const, UP = ['pointerup', 'pointercancel', 'touchend', 'touchcancel', 'keyup', 'blur'] as const;
/** True from the first day a drag or a held key passes until it is let go. A screen reader moves the slider with neither, and is done at once. */
export function useHeld(): [held: boolean, hold: () => void] {
  const [held, setHeld] = useState(false), down = useRef(false);
  useEffect(() => {
    const press = () => { down.current = true; }, release = () => { down.current = false; setHeld(false); }, settled = () => { if (!down.current) setHeld(false); };
    // Capturing, so that nothing on the page can keep the release from arriving.
    for (const name of DOWN) addEventListener(name, press, true);
    for (const name of UP) addEventListener(name, release, true);
    addEventListener('change', settled);
    return () => { for (const name of DOWN) removeEventListener(name, press, true); for (const name of UP) removeEventListener(name, release, true); removeEventListener('change', settled); };
  }, []);
  return [held, useCallback(() => setHeld(true), [])];
}
/**
 * What to do with the browser history. A new view is one step more, so back returns to what was there; the days passed while dragging add
 * none, the day it is let go on does. An address that says the same in another spelling is put right in place: one step more would send
 * back to that spelling, which would add the step again, and there would be no way out.
 */
export function nextStep(view: View, held: boolean, here: string): { how: 'push' | 'replace'; hash: string } | null {
  const hash = writeView(view);
  return held || hash === here ? null : { how: writeView(readView(here)) === hash ? 'replace' : 'push', hash };
}
export function useAddress(view: View, held: boolean, onBack: (view: View) => void): void {
  useEffect(() => { const back = () => onBack(readView(location.hash)); addEventListener('popstate', back); return () => removeEventListener('popstate', back); }, [onBack]);
  useEffect(() => { const next = nextStep(view, held, location.hash); if (next) history[`${next.how}State`](null, '', next.hash || location.pathname + location.search); }, [view, held]);
}

type Change = Partial<View> | ((before: View) => Partial<View>);
/** What is shown, kept in the address, and the ways to change it. */
export function useView(wide: boolean, initial?: Partial<View>) {
  const [view, setView] = useState<View>(() => ({ ...readView(typeof location === 'undefined' ? '' : location.hash), ...initial })), [held, onHold] = useHeld();
  // A sheet belongs to the narrow page it was raised on. When the window turns wide or narrow it goes down.
  const [width, setWidth] = useState(wide);
  if (width !== wide) { setWidth(wide); setView(changed(view, {})); }
  useAddress(view, held, useCallback(next => setView(before => returned(before, next)), []));
  const go = useCallback((change: Change) => setView(before => changed(before, typeof change === 'function' ? change(before) : change)), []);
  const onSay = useCallback((said: string) => setView(before => tapped(before, said, wide)), [wide]);
  return { view, onHold, go, onSay };
}
