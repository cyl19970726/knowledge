// A button that was pressed may be gone once it has done its work, and the focus with it. This puts the focus where the reader now is.
import { useEffect, useRef } from 'react';
import { pickedKey, type View } from './picked.ts';

/** Picked just now, be it the same thing again. */
const isPicked = (was: View, is: View) => is.picked !== null && is.picked !== was.picked;
/** A fixed part of the page, or the button that carries this key. A key holds names people wrote, so it is compared and never made part of a selector. */
export type Place = { css: string } | { key: string };
const TITLE: Place = { css: '.dm-page-head h2' }, SAID: Place = { css: '.dm-page-body [aria-pressed="true"]' }, PANEL: Place = { css: '.dm-detail > h2' }, MAP: Place = { css: '[data-spot][tabindex="0"], .dm-focus' };

/** Where the focus belongs after going from one view to the next, the best place first. */
export function landing(was: View, is: View): Place[] {
  const left = was.open.at(-1);
  if (is.open.length > was.open.length) return [TITLE];
  if (left && is.open.length < was.open.length) {
    const opener = { key: `${left.kind}:${left.id}` };
    // On a phone the button that opened it may be in a sheet that is down by now; what it was about is still marked.
    if (is.open.length) return [opener, SAID, TITLE];
    // Seeing a line on the map closes the page as well, but it is no way back.
    return isPicked(was, is) ? [PANEL] : [opener, PANEL, MAP];
  }
  if (is.open.length) return is.open.at(-1)!.id === left?.id ? [] : [TITLE];
  if (is.list !== was.list) return [];
  if (was.picked && !is.picked) return [{ key: pickedKey(was.picked) }, MAP];
  if (isPicked(was, is)) return [PANEL];
  if (is.trail.length < was.trail.length) return [{ key: `further:${was.trail.at(-1)}` }, MAP];
  return is.trail.length > was.trail.length ? [MAP] : [];
}
/**
 * Whether the focus goes there although it is not lost. What a key opened is read next, so the focus follows it into the panel; what a
 * pointer picked on the map keeps it. And a sheet that comes back takes the focus for its own first button, not for the one that was used.
 */
export function follows(was: View, is: View, byKey: boolean, inSheet: boolean): boolean {
  if (is.open.length < was.open.length) return inSheet;
  return byKey && is.open.length === 0 && is.list === was.list && isPicked(was, is);
}
/**
 * A key, or a screen reader, whose press arrives as a click that no pointer made. Going back or forward is neither, though a key may have
 * asked the browser for it: nothing was picked on the page, so the focus stays where it is, on the slider for one.
 */
export const byKey = (event: { type: string; detail?: number }, before: boolean): boolean => event.type === 'keydown' || (event.type === 'click' && (before || event.detail === 0));

type Page = Pick<Document, 'querySelector' | 'querySelectorAll' | 'activeElement' | 'body'>;
/** On the map first, then in a list. */
export function find(page: Pick<Page, 'querySelector' | 'querySelectorAll'>, place: Place): HTMLElement | null {
  if ('css' in place) return page.querySelector<HTMLElement>(place.css);
  return [...page.querySelectorAll<HTMLElement>('[data-spot]')].find(item => item.dataset.spot === place.key)
    ?? [...page.querySelectorAll<HTMLElement>('[data-focus]')].find(item => item.dataset.focus === place.key) ?? null;
}
/** What was opened may still be loading: wait for the best place, and after a moment take the next best. The reader's own move always wins. */
export function settle(page: Page, places: Place[], follow: boolean, later: (run: () => void) => void): void {
  const start = page.activeElement;
  const seek = (tries: number) => {
    const at = page.activeElement;
    if (at && at !== page.body && !(follow && at === start)) return;
    for (const place of tries > 10 ? places : places.slice(0, 1)) {
      const found = find(page, place);
      if (!found) continue;
      if (/^H\d$/.test(found.tagName)) found.tabIndex = -1;
      return found.focus({ preventScroll: places.length === 1 });
    }
    if (tries < 400) later(() => seek(tries + 1));
  };
  seek(0);
}

/** What to look for in a part of the page that has been read again, the best place first. */
const CAME = ['.dm-again-read', '.dm-page-head h2', '[data-spot][tabindex="0"], .dm-focus', 'h2', 'button'];
/**
 * A button that reads something again is gone once it is pressed. The focus stays in that part of the page: on the words that say it is being
 * read, then on what came, or on the button again if it did not. `from` is the button and then everything it stood in, the innermost first.
 * The reader's own move always wins, and a press on an empty part of the page is one too, though it leaves the focus nowhere: `left` says so.
 */
export function stay(page: Pick<Page, 'activeElement' | 'body'>, from: HTMLElement[], later: (run: () => void) => void, left: () => boolean): void {
  let put = from[0]!;
  const seek = (tries: number) => {
    const at = page.activeElement;
    if (left() || (at && at !== page.body && at !== put)) return;
    const again = () => { if (tries < 500) later(() => seek(tries + 1)); };
    if (from[0]!.isConnected) return again();
    for (const part of from) {
      if (!part.isConnected) continue;
      const reading = part.matches('[data-reading]') ? part : part.querySelector<HTMLElement>('[data-reading]');
      const found = reading ?? CAME.map(css => part.querySelector<HTMLElement>(css)).find(item => item !== null);
      if (!found) continue;
      if (found !== at) {
        if (!found.matches('button, [tabindex]')) found.tabIndex = -1;
        found.focus({ preventScroll: true });
        put = found;
      }
      return reading ? again() : undefined;
    }
    again();
  };
  later(() => seek(0));
}
export function keepFocus(button: HTMLElement): void {
  const from: HTMLElement[] = [];
  for (let part: HTMLElement | null = button; part && part !== document.body; part = part.parentElement) from.push(part);
  // The press on the button itself is over: a pointer goes down before it clicks.
  let left = false;
  document.addEventListener('pointerdown', () => { left = true; }, { capture: true, once: true });
  stay(document, from, run => { setTimeout(run, 50); }, () => left);
}

/** Arriving at one sentence: from the top of the page, down only as far as it takes to see it. */
export function showPicked(within: HTMLElement | null): void {
  scrollTo(0, 0);
  within?.querySelector('[aria-pressed="true"], [aria-current]')?.scrollIntoView({ block: 'nearest' });
}

/** What a change of the view came from, the last one before it. */
export const MADE_BY = ['keydown', 'pointerdown', 'click', 'popstate'] as const;
export function useFocusBack(view: View): void {
  const before = useRef(view), key = useRef(false);
  useEffect(() => {
    const note = (event: Event) => { key.current = byKey(event as UIEvent, key.current); };
    for (const name of MADE_BY) addEventListener(name, note, true);
    return () => { for (const name of MADE_BY) removeEventListener(name, note, true); };
  }, []);
  useEffect(() => {
    const was = before.current, places = landing(was, view);
    before.current = view;
    if (!places.length) return;
    // On a phone the whole page scrolls, so what opens would otherwise start halfway down. A picked sentence brings itself into view.
    if (places[0] === TITLE && !view.open.at(-1)?.said) scrollTo(0, 0);
    let timer = 0;
    settle(document, places, follows(was, view, key.current, !!document.activeElement?.closest('dialog')), run => { timer = window.setTimeout(run, 50); });
    return () => clearTimeout(timer);
  }, [view]);
}
