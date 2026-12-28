// Where everything in the drawing of a chain goes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chainOf, SIZES, stepKey, type ChainDrawing, type Step, type Thing } from '../src/chain.ts';
import { emsOf } from '../src/figure.ts';
import { sampleLibrary } from '../src/sample/index.ts';
import { topicsIn } from '../src/reads.ts';

const library = sampleLibrary(), sample = (await library.chain({ questionId: topicsIn(await library.questions())[0]!.id }))!;
/** Always the same numbers, so that a drawing that goes wrong goes wrong again. */
function dice(seed: number): (sides: number) => number { let state = seed; return sides => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 2147483648 * sides); }; }
const NAMES = ['浪高', '头班船等雾散', '会修船的师傅只有一位', '停卖早票', '东湾渡口清晨的雾一年比一年散得晚，头班船开不准'], NOTES = [null, '北滩晚 2 小时', '气象站三年的雾日记录里，第三年平均 9 点才散'];
/** As large and as tangled as the contract lets one be: every line from an earlier thing to a later one. */
function anyChain(seed: number): { things: Thing[]; steps: Step[] } {
  const roll = dice(seed), count = 2 + roll(13), ids = Array.from({ length: count }, (_, i) => `t${i + 1}`), steps = new Map<string, Step>();
  for (let tries = 0; tries < 1 + roll(30) && steps.size < 24; tries += 1) { const from = roll(count - 1), to = from + 1 + roll(count - from - 1), step: Step = { from: ids[from]!, to: ids[to]!, direction: roll(3) ? 'pushes' : 'holds_back', said: roll(2) > 0, weight: 1 + roll(3) as 1 | 2 | 3 }; steps.set(stepKey(step), step); }
  const used = new Set([...steps.values()].flatMap(({ from, to }) => [from, to]));
  return { things: ids.filter(id => used.has(id)).map(id => ({ id, name: NAMES[roll(NAMES.length)]!, note: NOTES[roll(NOTES.length)]! })), steps: [...steps.values()] };
}
/** How high a line is at one place across, where it runs level there. */
function levelAt(d: string, across: number): number | null {
  let [x, y] = d.match(/^M([\d.-]+) ([\d.-]+)/)!.slice(1).map(Number) as [number, number];
  if (across < x) return null;
  for (const [, over, curve] of d.matchAll(/H([\d.-]+)|C([\d.\- ]+)/g)) { const to = over ? Number(over) : Number(curve!.split(' ')[4]); if (across >= x && across <= to) return over ? y : NaN; x = to; if (curve) y = Number(curve.split(' ')[5]); }
  return null;
}
const bumps = ({ things, steps }: ChainDrawing): string[] => [
  ...things.flatMap((a, i) => things.slice(i + 1).filter(b => a.left === b.left && a.top < b.top + b.height && b.top < a.top + a.height).map(b => `${a.id} lies on ${b.id}`)),
  ...steps.flatMap(step => things.filter(({ id }) => id !== step.from && id !== step.to).flatMap(box => {
    // As far as its words reach. There a line has to run level, and beside them.
    const words = Math.max(...box.lines.map(line => emsOf(line) * (box.ends ? SIZES.end : SIZES.name)), ...box.notes.map(line => emsOf(line) * SIZES.note));
    return [0, 0.25, 0.5, 0.75, 1].some(part => { const y = levelAt(step.d, box.left + 1 + part * (Math.min(words, box.width) - 2)); return y !== null && !(y < box.top || y > box.top + box.height); }) ? [`${step.key} runs through ${box.id}`] : [];
  })),
];

test('whatever the chain and however wide the page, no name lies on another and no line runs through one', () => {
  for (let seed = 1; seed <= 150; seed += 1) for (const room of [1160, 700, 330]) {
    const { things, steps } = anyChain(seed), drawn = chainOf(things, steps, room);
    assert.deepEqual(bumps(drawn), [], `chain ${seed} at ${room}`); assert.equal(drawn.steps.length, steps.length); assert.ok(drawn.width >= room);
    for (const { left, top, width, height } of drawn.things) assert.ok(left >= 0 && top >= 0 && left + width <= drawn.width && top + height <= drawn.height, `chain ${seed} at ${room}`);
    for (const { start, end } of drawn.steps) assert.ok(start < end, `chain ${seed} at ${room}: a line runs from left to right`);
    assert.doesNotMatch(drawn.steps.map(({ d }) => d).join(), /NaN|undefined/);
  }
});
test('it starts on the left, and what nothing comes of any more stands on the right, one below the other', () => {
  const { things, steps, width } = chainOf(sample.things, sample.lines, 1160), of = (name: string) => things.find(thing => thing.name === name)!, ends = things.filter(thing => thing.ends);
  assert.equal(width, 1160); assert.deepEqual(ends.map(({ name }) => name), ['停卖早票', '船按点开', '班次停下']); assert.equal(new Set(ends.map(({ left }) => left)).size, 1);
  assert.equal(of('雾散得晚').left, 0); assert.ok(of('头班等雾').left > 0 && of('头班等雾').left < of('船按点开').left);
  // Two lines land on one thing: apart from each other, the higher one from what stands higher.
  const land = steps.filter(({ to }) => to === of('船按点开').id).map(({ from, y }) => [things.find(({ id }) => id === from)!.at, y] as const); assert.equal(land.length, 2); assert.ok((land[0]![0] - land[1]![0]) * (land[0]![1] - land[1]![1]) > 0); assert.ok(Math.abs(land[0]![1] - land[1]![1]) >= 2 * steps[0]!.tall - 20);
});
test('where no two lines have to cross, none do', () => {
  const things = ['a', 'b', 'c', 'x', 'y', 'z'].map((id): Thing => ({ id, name: id, note: null })), step = (from: string, to: string): Step => ({ from, to, direction: 'pushes', said: true, weight: 1 });
  const { steps, things: boxes } = chainOf(things, [step('a', 'z'), step('b', 'y'), step('c', 'x')], 900), at = (id: string) => boxes.find(box => box.id === id)!.at;
  for (const one of steps) for (const other of steps) if (one !== other) assert.ok((at(one.from) - at(other.from)) * (at(one.to) - at(other.to)) > 0, `${one.key} and ${other.key}`);
});
test('more columns than there is room for make it wider, not smaller; and no things make no drawing', () => {
  const things = Array.from({ length: 14 }, (_, i): Thing => ({ id: `t${i + 1}`, name: '停卖早票', note: null })), steps = things.slice(1).map((thing, i): Step => ({ from: `t${i + 1}`, to: thing.id, direction: 'pushes', said: true, weight: 1 }));
  const drawn = chainOf(things, steps, 1000); assert.ok(drawn.width > 2000); assert.ok(drawn.things.every(({ width }) => width >= 128)); assert.deepEqual(chainOf([], [], 800), { width: 800, height: 0, things: [], steps: [] });
});
