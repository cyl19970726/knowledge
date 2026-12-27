// How wide what opens beside the page is.
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import { fire, Item } from './samples/browser.ts';
import { all, App, called, does, key, one, press, sample, seen, show, text } from './samples/window.tsx';

const flat = Item.prototype.getBoundingClientRect, kept = new Map<string, string>();
let wide = 1200;
beforeEach(() => {
  kept.clear(); wide = 1200;
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => { kept.set(name, value); } };
  Item.prototype.getBoundingClientRect = function () { return { ...flat.call(this), width: wide }; };
});
afterEach(() => { Item.prototype.getBoundingClientRect = flat; });
const open = async () => { await show(<App library={sample()} seen={seen} />); one('.stage').clientWidth = wide; await press(called('北滩', '.stroke')); };
/** How wide it is, in pixels. */
const width = () => Math.round((1 - parseFloat(String(one('.sides').style['--split-left'])) / 100) * wide), border = () => one('.border');
const drag = (to: number) => does(() => { fire(border(), 'pointerdown', { button: 0, pointerId: 1, clientX: 760 }); fire(border(), 'pointermove', { pointerId: 1, clientX: to }); fire(border(), 'pointerup', { pointerId: 1, clientX: to }); });

test('it is as wide as it was drawn, in a window of any size, until the reader sets it otherwise', async () => {
  for (wide of [884, 1200, 1700]) { await open(); assert.equal(width(), 440); }
});
test('it is dragged, and neither side ever gets too narrow to read', async () => {
  await open(); await drag(600); assert.equal(width(), 600); await drag(20); assert.equal(width(), wide - 336); await drag(1190); assert.equal(width(), 348);
  // What moves without being held moves nothing.
  await does(() => fire(border(), 'pointermove', { pointerId: 1, clientX: 600 })); assert.equal(width(), 348);
});
test('the keys move it, and a double click puts it back', async () => {
  await open(); assert.equal(border().getAttribute('role'), 'separator'); assert.equal(border().tabIndex, 0); assert.equal(border().getAttribute('aria-valuenow'), '63');
  await key('ArrowLeft', {}, border()); assert.equal(width(), 470); await key('ArrowRight', {}, border()); await key('ArrowRight', {}, border()); assert.equal(width(), 410); await key('Home', {}, border()); assert.equal(width(), wide - 336); await key('End', {}, border()); assert.equal(width(), 348);
  await does(() => fire(border(), 'dblclick', { button: 0, detail: 2 })); assert.equal(width(), 440); assert.ok(all('.because').length === 1);
});
test('it is remembered the next time something opens, and the next time the app does', async () => {
  await open(); await drag(500); await key('Escape'); await press(called('东湾', '.stroke')); assert.equal(width(), 700); await open(); assert.equal(width(), 700);
});
test('where there is no room for both it lies over the page, and there is no border to move', async () => {
  wide = 600; await open(); assert.equal(all('.border').length, 0); assert.ok(one('.sides').hasAttribute('data-narrow')); assert.match(text('.because'), /撑它的/);
});
