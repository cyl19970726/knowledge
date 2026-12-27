import assert from 'node:assert/strict';
import test from 'node:test';
import { forkOf, shownOf, type Drawn } from '../src/figure.ts';
import { crossings, heaviestFirst, onOneSide, untangled } from '../src/order.ts';

const line = (from: string, to: string, heft = 1, more: Partial<Drawn> = {}): Drawn => ({ key: `${from}>${to}`, from: { id: from, name: from }, to: { id: to, name: to }, what: null, direction: 'pushes', contested: false, by: 1, heft, ...more });
/** Numbers that look like chance and are the same every time. */
const chance = (seed: number) => () => (seed = seed * 1_103_515_245 + 12_345 & 0x7fffffff) / 0x7fffffff;
const orders = (ids: string[]): string[][] => ids.length < 2 ? [ids] : ids.flatMap((id, i) => orders(ids.filter((_, other) => other !== i)).map(rest => [id, ...rest]));
const once = (ids: string[]) => [...new Set(ids)];

test('a thing that is driven and drives in turn stands on one side only, and what is drawn weighs the most', () => {
  const next = chance(7);
  for (let round = 0; round < 60; round += 1) {
    const lines = orders(['甲', '乙', '丙', '丁', '戊']).map(([a, b]) => [a!, b!] as const).filter((pair, i, all) => all.findIndex(other => other[0] === pair[0] && other[1] === pair[1]) === i && next() < 0.4).map(([a, b]) => line(a, b, 1 + Math.floor(next() * 9)));
    const { drawn, rest } = onOneSide(lines), lefts = new Set(drawn.map(one => one.from.id)), weigh = (some: Drawn[]) => some.reduce((sum, one) => sum + one.heft, 0);
    assert.ok(drawn.every(one => !lefts.has(one.to.id))); assert.deepEqual([...drawn, ...rest].map(one => one.key).sort(), lines.map(one => one.key).sort());
    for (let mask = 0; mask < 32; mask += 1) { const right = (id: string) => mask >> '甲乙丙丁戊'.indexOf(id) & 1; assert.ok(weigh(lines.filter(one => !right(one.from.id) && right(one.to.id))) <= weigh(drawn)); }
  }
});
test('no other order of the two sides has fewer crossings', () => {
  const next = chance(11);
  for (let round = 0; round < 250; round += 1) {
    const lines = ['因1', '因2', '因3', '因4'].flatMap(from => ['处1', '处2', '处3', '处4'].flatMap(to => next() < 0.38 ? line(from, to) : [])).sort(() => next() - 0.5), { causes, places } = untangled(lines);
    assert.deepEqual([...causes].sort(), once(lines.map(one => one.from.id)).sort()); assert.deepEqual([...places].sort(), once(lines.map(one => one.to.id)).sort());
    const least = Math.min(...orders(causes).flatMap(one => orders(places).map(other => crossings(lines, one, other))));
    assert.equal(crossings(lines, causes, places), least, lines.map(one => one.key).join(' '));
  }
});
test('where nothing crosses anyway, things stand in the order they were given', () => {
  assert.deepEqual(untangled([line('雾', '东湾'), line('雾', '北滩'), line('浪', '石桥'), line('冰', '霜汀')]), { causes: ['雾', '浪', '冰'], places: ['东湾', '北滩', '石桥', '霜汀'] });
  assert.deepEqual(heaviestFirst([line('甲', '乙', 2), line('丙', '丁', 5), line('戊', '乙', 4)]).map(one => one.key), ['戊>乙', '甲>乙', '丙>丁']);
});
test('what need not cross does not cross on the drawing either, however long the names are', () => {
  for (const long of ['', '，名字长得没有道理、怎么也放不进一行里的那一种']) {
    const lines = [line('甲', '乙'), line('丙', '丁'), line('甲', '戊'), line('丙', '乙'), line('己', '丁'), line('庚', '戊')].map(one => ({ ...one, from: { ...one.from, name: one.from.name + long }, to: { ...one.to, name: one.to.name + long } }));
    for (const width of [240, 448, 900]) { const { paths } = forkOf(lines, width); for (const a of paths) for (const b of paths) assert.ok((a.from - b.from) * (a.to - b.to) >= 0, `${width}: ${a.key} and ${b.key}`); }
  }
});
test('what there is no room for is left out, the lightest first, and never so much that little is left', () => {
  const lines = [line('甲', '一', 9), line('乙', '二', 2), line('丙', '三', 6), line('丁', '四', 1), line('戊', '五', 4)], keys = (some: Drawn[]) => some.map(one => one.key);
  const whole = shownOf(lines, 448, 2_000); assert.deepEqual([keys(whole.drawn), whole.rest], [keys(lines), []]);
  const tight = shownOf(lines, 448, whole.fork.height - 1); assert.deepEqual([keys(tight.drawn), keys(tight.rest)], [['甲>一', '乙>二', '丙>三', '戊>五'], ['丁>四']]);
  assert.deepEqual(keys(shownOf(lines, 448, 10).rest), ['乙>二', '丁>四']);
});
test('a place that goes on to drive something says so in words, the topic before all else', () => {
  const says = (...more: Drawn[]) => shownOf([line('水', '屋顶', 9, { direction: 'holds_back' }), line('钱', '屋顶', 9), ...more], 448, 900).fork.places.find(place => place.name === '屋顶')!.then.join('');
  assert.equal(says(), ''); assert.equal(says(line('屋顶', '收成', 6)), '推着收成'); assert.equal(says(line('屋顶', '收成', 6), line('屋顶', '菜园', 2, { to: { id: '菜园', name: '菜园', isTopic: true } })), '推着菜园等两样');
  assert.equal(says(line('屋顶', '收成', 6, { direction: 'holds_back' }), line('屋顶', '人', 2)), '拦着收成'); assert.equal(says(line('屋顶', '收成', 6, { direction: 'moves_together' })), '和收成一起动');
});
/** Fourteen things and a hundred and fifty lines between them, with long names: as many as a map can hold. Either anything joins anything, or half of them drive the other half. */
function crowd(seed: number, halves: boolean): Drawn[] {
  const next = chance(seed), names = Array.from({ length: 14 }, (_, i) => `第${i}样名字长得放不进一行的东西`), lines: Drawn[] = [];
  while (lines.length < 150) {
    const [a, b] = [Math.floor(next() * 14), Math.floor(next() * 14)], [from, to] = halves ? [a % 7, 7 + b % 7] : [a, b];
    if (from !== to) lines.push(line(names[from]!, names[to]!, 1 + Math.floor(next() * 9), { key: `${lines.length}` }));
  }
  return heaviestFirst(lines);
}
test('a crowded map is worked out in fifty milliseconds, whatever room there is', () => {
  // Counted by the work this process does, not by the clock: on a busy machine the clock tells how busy that is.
  const took: string[] = [], spent = (since?: NodeJS.CpuUsage) => { const { user, system } = process.cpuUsage(since); return (user + system) / 1_000; };
  for (const halves of [false, true]) for (const high of [340, 1_500, 5_000]) for (const seed of [1, 2, 3, 4]) {
    // Each time the lines are new ones, so nothing is remembered.
    const quickest = Math.min(...[1, 2, 3, 4].map(() => { const lines = crowd(seed, halves), from = process.cpuUsage(); shownOf(lines, 448, high); return spent(from); }));
    if (quickest > 50) took.push(`${halves ? 'halves' : 'any'} ${high} ${seed}: ${quickest.toFixed(1)}`);
  }
  assert.deepEqual(took, []);
});
test('the same lines in the same room are worked out once', () => {
  const lines = crowd(5, false), first = shownOf(lines, 448, 440);
  assert.equal(shownOf(lines, 448, 440), first); assert.notEqual(shownOf(lines, 600, 440), first); assert.notEqual(shownOf([...lines], 448, 440), first); assert.equal(shownOf(lines, 448, 440), first);
});
