import assert from 'node:assert/strict';
import test from 'node:test';
import { back, begin, cameFrom, canBack, canForward, close, current, forward, go, jump, left, open, type Place } from '../src/history.ts';

const TOPIC: Place = { page: 'topic', topic: 'q1' }, THING: Place = { page: 'thing', topic: 'q1', id: 'n1' }, SOURCE: Place = { page: 'source', topic: 'q1', source: 's1', passage: 'p4' };
const start = begin(TOPIC, '题');

test('going back gives the page as it was left: how far down, and what was open beside it', () => {
  const opened = open(left(start, 120), { kind: 'claim', id: 'c/1' }), away = go(left(opened, 140), SOURCE, '年审'), again = back(away);
  assert.deepEqual(current(again), { at: TOPIC, name: '题', panel: { kind: 'claim', id: 'c/1' }, scroll: 140, across: 0, unfolded: false });
  assert.deepEqual(current(back(again)), { at: TOPIC, name: '题', panel: null, scroll: 120, across: 0, unfolded: false });
  assert.deepEqual(current(forward(again)), current(away));
});
test('there is nothing before the first page or after the last', () => {
  assert.ok(!canBack(start) && !canForward(start));
  assert.equal(back(start), start); assert.equal(forward(start), start);
});
test('closing what is open goes back to the page without it, and forward opens it again', () => {
  const twice = open(open(start, { kind: 'claim', id: 'a/1' }), { kind: 'claim', id: 'b/1' }), shut = close(twice);
  assert.equal(current(shut).panel, null); assert.ok(canForward(shut)); assert.deepEqual(current(forward(shut)).panel, { kind: 'claim', id: 'a/1' });
  assert.equal(close(start), start);
});
test('a new page forgets what lay ahead, and the page one is on is no new page', () => {
  const there = go(back(go(start, THING, '北滩')), SOURCE, '年审');
  assert.ok(!canForward(there)); assert.equal(there.steps.length, 2);
  assert.equal(go(start, TOPIC, '题'), start);
  assert.equal(current(go(open(start, { kind: 'answer' }), TOPIC, '题')).panel, null);
});
test('the way back by name leads past everything on the page itself', () => {
  const reading = go(go(open(go(start, THING, '北滩'), { kind: 'claim', id: 'a/1' }), SOURCE, '年审'), { ...SOURCE, source: 's2', passage: null }, '月报'), came = cameFrom(reading)!;
  assert.equal(came.name, '北滩');
  assert.deepEqual(current(jump(reading, came.index)), { at: THING, name: '北滩', panel: { kind: 'claim', id: 'a/1' }, scroll: null, across: 0, unfolded: false });
  assert.equal(cameFrom(start), null);
});
