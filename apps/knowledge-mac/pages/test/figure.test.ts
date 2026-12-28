import assert from 'node:assert/strict';
import test from 'node:test';
import { aroundOf, cellsOf, emsOf, forkOf, linesOf, SIZE, type Drawn } from '../src/figure.ts';
import { wordsIn } from '../src/words.ts';

const line = (from: string, to: string, more: Partial<Drawn> = {}): Drawn => ({ key: `${from}>${to}`, from: { id: from, name: from }, to: { id: to, name: to }, what: '晚了两小时', direction: 'holds_back', contested: false, by: 1, heft: 1, ...more });
const LONG = '一处名字长得没有道理、怎么也放不进一行里的渡口', WORD = 'Unbelievablylongharbourname';
const LINES = [line('雾', '东湾'), line('雾', LONG, { what: '头班船要等到太阳出来、雾全部散尽以后才放，比以前晚了不止两小时' }), line(LONG, '石桥', { contested: true }), line(WORD, WORD), line('冰', '东湾'), line('冰', '霜汀', { what: null }),
  line('沙', '一处', { to: { id: '一处 甲', name: '东湾一处', called: LONG } }), line('灯', '一处', { key: '灯>', to: { id: '一处 乙', name: '东湾一处', called: WORD }, what: null, contested: true })];
const WIDTHS = [200, 280, 360, 448, 620, 900];
/** One box lies over another. */
const over = (a: { top: number; height: number }, b: { top: number; height: number }) => a.top < b.top + b.height && b.top < a.top + a.height;

test('no word lies on another, however long they are and however little room there is', () => {
  for (const width of WIDTHS) {
    const fork = forkOf(LINES, width);
    for (const boxes of [fork.causes, fork.places]) boxes.forEach((box, i) => boxes.slice(i + 1).forEach(other => assert.ok(!over(box, other), `${width}: ${box.name} and ${other.name}`)));
    for (const { lines } of fork.causes) for (const text of lines) assert.ok(emsOf(text) * SIZE.cause <= fork.cause, `${width}: ${text}`);
    for (const { lines, own, says, text, top, height } of fork.places) {
      for (const [of, size] of [[lines, SIZE.name], [own, SIZE.what], ...says.map(say => [say.lines, SIZE.what] as const)] as const) for (const one of of) assert.ok(emsOf(one) * size <= Math.max(72, width - fork.place), `${width}: ${one}`);
      assert.ok(text + lines.length * SIZE.nameLine + own.length * SIZE.whatLine + says.reduce((sum, say) => sum + (say.lines.length + Number(say.contested)) * SIZE.whatLine, 0) <= top + height + 0.01);
    }
    assert.ok([...fork.causes, ...fork.places].every(box => box.top >= -0.01 && box.top + box.height <= fork.height + 0.01), 'everything is inside the drawing');
  }
});
test('one cause of several places forks, and several causes of one place come together there', () => {
  const fork = forkOf(LINES, 448), at = (key: string) => fork.paths.find(path => path.key === key)!;
  assert.equal(at('雾>东湾').from, at(`雾>${LONG}`).from);
  assert.deepEqual(fork.places.map(place => place.name).filter(name => name === '东湾'), ['东湾']);
  const place = fork.places.find(place => place.name === '东湾')!;
  assert.notEqual(at('雾>东湾').to, at('冰>东湾').to);
  for (const key of ['雾>东湾', '冰>东湾']) assert.ok(at(key).to > place.top && at(key).to < place.top + place.height);
});
test('the more sources say it, the thicker the line', () => {
  const [one, two, many] = forkOf([1, 2, 5].map(by => line(`因${by}`, `处${by}`, { by })), 448).paths.map(path => path.thick) as [number, number, number];
  assert.ok(one < two && two < many);
});
test('nothing at all is drawn as nothing', () => { assert.equal(forkOf([], 448).height, 0); });
test('a line breaks between words, and inside one only when it has to', () => {
  assert.deepEqual(linesOf('青石港的渡船', 19 * 3, 19), ['青石港', '的渡船']);
  assert.deepEqual(linesOf('南坞修船厂（鸥嘴）的排期', 19 * 6, 19), ['南坞修船厂', '（鸥嘴）的排', '期']);
  // A number stays with what it counts, and a name is not left with one sign on the next line.
  assert.deepEqual(linesOf('青石港口岸一处', 24 * 6, 24), ['青石港口岸', '一处']);
  assert.deepEqual(['多花 12 到 36 个月', '2026 年开工', '停了五艘', '还缺 1,200 MW', '等了7–10年', '一座 7.5兆瓦的'].map(text => wordsIn(text).join('|')), ['多花 |12 到 |36 个月', '2026 年|开工', '停了|五艘', '还|缺 |1,200 MW', '等|了|7–10年', '一座 |7.5兆瓦|的']);
  assert.ok(linesOf(WORD, 100, 20).length > 1);
  assert.equal(linesOf(WORD, 100, 20).join(''), WORD);
});
test('whoever stands in the middle has its neighbours on rows of their own', () => {
  for (const width of [320, 560, 820, 1160]) {
    const around = aroundOf({ name: LONG, called: WORD }, LINES, LINES.map(line => ({ end: line.to, line })), width);
    for (const rows of [around.into, around.out]) rows.forEach((row, i) => { const next = rows[i + 1]; if (next) assert.ok(row.y + row.height / 2 <= next.y - next.height / 2, `${width}: ${row.end.name}`); assert.ok(row.lines.length * 34 + row.own.length * SIZE.whatLine <= row.height); });
    assert.ok(around.box.lines.length * 48 + around.box.own.length * SIZE.whatLine <= around.box.height); assert.ok(around.box.own.length > 0 && around.out.some(row => row.own.length > 0));
  }
});
test('a share becomes cells that can be counted', () => {
  assert.deepEqual([60, 85, 0, 100, 33].map(cellsOf), [{ cells: 10, full: 6, across: 4 }, { cells: 20, full: 17, across: 7 }, { cells: 10, full: 0, across: 4 }, { cells: 10, full: 10, across: 4 }, { cells: 20, full: 7, across: 7 }]);
  // Nearly all is not all, and hardly any is not none.
  assert.deepEqual([99, 98, 97.5, 2, 1, 0.4, 100, 0].map(percent => { const { cells, full } = cellsOf(percent); return [cells, full]; }), [[20, 19], [20, 19], [20, 19], [20, 1], [20, 1], [20, 1], [10, 10], [10, 0]]);
});
