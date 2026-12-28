// A window for the tests: the pages in the made-up browser, and what a reader does to them.
import assert from 'node:assert/strict';
import { afterEach } from 'node:test';
import type { Claim } from '@commerce/knowledge-contracts/v2';
import type { ReactNode } from 'react';
import { NotRead, type Claims, type Library, type Why } from '../../src/library.ts';
import { sampleLibrary, LAST_LOOKED } from '../../src/sample/index.ts';
import type { Around, Shell, Told } from '../../src/shell.ts';
import { fire, openPage, page, type Item } from './browser.ts';

openPage('http://127.0.0.1/');
const { act } = await import('react'), { createRoot } = await import('react-dom/client');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
export const { App } = await import('../../src/App.tsx'), { Start } = await import('../../src/Start.tsx');

let shown: { unmount: () => void } | null = null;
/** Puts a page on the screen, in the place of whatever is there. */
export async function show(node: ReactNode): Promise<void> {
  shown?.unmount();
  const box = page.createElement('div');
  page.body.appendChild(box);
  const root = createRoot(box as unknown as HTMLElement);
  shown = { unmount: () => { act(() => root.unmount()); page.body.removeChild(box); } };
  await act(async () => { root.render(node); });
  await settle();
}
/** The reads of the sample come in a few turns of the loop. */
export const settle = () => act(async () => { for (let i = 0; i < 24; i += 1) await new Promise(done => setImmediate(done)); });
afterEach(() => { shown?.unmount(); shown = null; });
export const seen = () => LAST_LOOKED, sample = (more: Partial<Library> = {}): Library => ({ ...sampleLibrary(), synthetic: true, ...more });
const own = (await sampleLibrary().claims()).foundFor!;
/** These claims as a library lists them: every wording of one of the sample was found for what the sample says, and one the sample does not have for the question `other`, or for none. */
export const held = (claims: Claim[], other: string | null = null): Claims => ({ claims, foundFor: claims.map(({ id, version }) => { const line = own.find(({ claim }) => claim.id === id); return { claim: { id, version }, questionId: line ? line.questionId : other }; }) });
export const all = (css: string): Item[] => page.querySelectorAll(css), one = (css: string): Item => { const found = page.querySelector(css); assert.ok(found, `nothing at ${css}`); return found; }, text = (css: string): string => one(css).textContent;
export const called = (name: string, css = 'button'): Item => { const found = all(css).find(item => item.textContent.includes(name) || item.getAttribute('aria-label')?.includes(name)); assert.ok(found, `nothing called ${name}`); return found; };
export const does = async (act_: () => void) => { await act(async () => { act_(); }); await settle(); }, press = (item: Item) => does(() => item.click()), key = (name: string, more: object = {}, on: Item = page.body) => does(() => fire(on, 'keydown', { key: name, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more }));
export const lost = async (): Promise<never> => { throw new NotRead('failed', 'unplugged'); }, fails = (why: Why) => async (): Promise<never> => { throw new NotRead(why, why); };
/** The app around the page: what it was shown last, and how it tells the page what was pressed. */
export function around(): { shell: Shell; tell: (what: Told) => Promise<void>; again: () => Promise<void>; shown: () => Around } {
  let heard: ((what: Told) => void) | null = null, last: Around | null = null;
  const tell = (what: Told) => does(() => heard!(what));
  return { shell: { begin: async () => ({ library: null }), read: lost, show: next => { last = next; }, web() {}, connect() {}, listen: hears => { heard = hears; return () => { heard = null; }; } }, tell, again: () => tell({ do: 'again' }), shown: () => last! };
}
/** An answer that comes when the test says so. */
export function later<Result>(): { read: () => Promise<Result>; come: (result: Result) => Promise<void>; fail: () => Promise<void> } {
  let done: (result: Result) => void, failed: (error: Error) => void;
  const answer = new Promise<Result>((resolve, reject) => { done = resolve; failed = reject; });
  return { read: () => answer, come: result => does(() => done(result)), fail: () => does(() => failed(new NotRead('failed', 'unplugged'))) };
}
