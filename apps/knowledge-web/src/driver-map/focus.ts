// A button that was pressed may be gone once it has done its work, and the focus with it. This puts the focus where the reader now is.
import { useEffect, useRef } from 'react';
import type { Picked, View } from './picked.ts';

export const pickedKey = (picked: NonNullable<Picked>): string => 'id' in picked ? `${picked.kind}:${picked.id}` : picked.kind;
/** A fixed part of the page, or the button that carries this key. A key holds names people wrote, so it is compared and never made part of a selector. */
export type Place = { css: string } | { key: string };
const TITLE: Place = { css: '.dm-page-head h2' }, PANEL: Place = { css: '.dm-detail > h2' }, MAP: Place = { css: '[data-spot][tabindex="0"], .dm-focus' };

/** Where the focus belongs after going from one view to the next, the best place first. */
export function landing(was: View, is: View): Place[] {
  const left = was.open.at(-1);
  if (is.open.length > was.open.length) return [TITLE];
  if (left && is.open.length < was.open.length) return [{ key: `${left.kind}:${left.id}` }, is.open.length ? TITLE : PANEL, MAP];
  if (is.open.length) return is.open.at(-1)!.id === left?.id ? [] : [TITLE];
  if (is.list !== was.list) return [];
  if (was.picked && !is.picked) return [{ key: pickedKey(was.picked) }, MAP];
  if (is.picked && is.picked !== was.picked) return [PANEL];
  if (is.trail.length < was.trail.length) return [{ key: `further:${was.trail.at(-1)}` }, MAP];
  return is.trail.length > was.trail.length ? [MAP] : [];
}

const lost = () => !document.activeElement || document.activeElement === document.body;
type Page = Pick<ParentNode, 'querySelector' | 'querySelectorAll'>;
/** On the map first, then in a list. */
export function find(page: Page, place: Place): HTMLElement | null {
  if ('css' in place) return page.querySelector<HTMLElement>(place.css);
  return [...page.querySelectorAll<HTMLElement>('[data-spot]')].find(item => item.dataset.spot === place.key)
    ?? [...page.querySelectorAll<HTMLElement>('[data-focus]')].find(item => item.dataset.focus === place.key) ?? null;
}
const first = (places: Place[]) => { for (const place of places) { const found = find(document, place); if (found) return found; } return null; };
/** What was opened may still be loading: wait for the best place, and after a moment take the next best. The reader's own move always wins. */
export function useFocusBack(view: View): void {
  const before = useRef(view);
  useEffect(() => {
    const places = landing(before.current, view);
    before.current = view;
    if (!places.length) return;
    // On a phone the whole page scrolls, so what opens would otherwise start halfway down. A picked sentence brings itself into view.
    if (places[0] === TITLE && !view.open.at(-1)?.said) scrollTo(0, 0);
    let timer = 0, tries = 0;
    const seek = () => {
      if (!lost()) return;
      const only = places.length === 1, found = first(only || tries > 10 ? places : places.slice(0, -1));
      if (found) { if (/^H\d$/.test(found.tagName)) found.tabIndex = -1; found.focus({ preventScroll: only }); }
      else if ((tries += 1) < 400) timer = window.setTimeout(seek, 50);
    };
    seek();
    return () => clearTimeout(timer);
  }, [view]);
}
