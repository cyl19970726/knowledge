// Where everything in the drawing of a chain goes: where it starts on the left, what comes of it on the right, and every step between two things a line. Pure, like
// figure.ts: the same chain and the same width give the same drawing. A line that passes over a column has a row of its own there, so none runs through a name.
import type { Chain } from '@commerce/knowledge-contracts/v2';
import { emsOf, linesOf, thickOf } from './figure.ts';

export type Thing = Pick<Chain['things'][number], 'id' | 'name' | 'note'>;
export type Step = Pick<Chain['lines'][number], 'from' | 'to' | 'direction' | 'said' | 'weight'>;
/** `ends`: nothing comes of it any more, so it is what the whole chain comes to. */
export type ThingBox = Thing & { ends: boolean; lines: string[]; notes: string[]; left: number; top: number; width: number; height: number; /** How high its lines leave and land. */ at: number };
export type StepPath = Step & { key: string; d: string; start: number; end: number; y: number; /** How far a bar at its end reaches to either side, so that it stays off the lines beside it. */ tall: number; thick: number };
export type ChainDrawing = { width: number; height: number; things: ThingBox[]; steps: StepPath[] };

export const stepKey = ({ from, to }: Pick<Step, 'from' | 'to'>): string => `${from} ${to}`;
export const SIZES = { name: 24, nameLine: 32, end: 28, endLine: 38, note: 17, noteLine: 24 } as const;
/** Between two columns, and how narrow a column of words may get before the drawing is wider than its room. */
const GAP = 76, LEAST = 128, /** Between two lines that land on one thing. */ LAND = 19, /** Between two rows of a column. */ APART = 26, BY = 12;

/** One row of a column: a thing, or a line on its way past. */
type Row = { key: string; thing: Thing | null; up: number; down: number; at: number };
type Leg = { from: string; to: string; stiff: boolean };

/** How many steps there are at the most from where the chain starts to each thing. What nothing comes of stands at the end, however short the way there was. */
function columnsOf(things: readonly Thing[], steps: readonly Step[]): Map<string, number> {
  const depth = new Map(things.map(({ id }) => [id, 0]));
  // A chain runs one way, so after as many turns as there are things nothing moves any more.
  for (let turn = 0; turn < things.length; turn += 1) for (const { from, to } of steps) depth.set(to, Math.max(depth.get(to)!, depth.get(from)! + 1));
  const last = Math.max(0, ...depth.values());
  for (const { id } of things) if (!steps.some(({ from }) => from === id)) depth.set(id, last);
  return depth;
}
const crossings = (legs: readonly Leg[], place: ReadonlyMap<string, number>): number => legs.reduce((sum, a, i) => sum + legs.slice(i + 1).filter(b => (place.get(a.from)! - place.get(b.from)!) * (place.get(a.to)! - place.get(b.to)!) < 0).length, 0);
/** Puts the rows of each column in the order with the fewest crossings that some turns of moving everything beside its neighbours, and then swapping two at a time, come to. */
function ordered(columns: readonly string[][], legs: readonly Leg[]): string[][] {
  const between = columns.slice(1).map((column, i) => legs.filter(leg => column.includes(leg.to) && columns[i]!.includes(leg.from)));
  const count = (order: readonly string[][]) => { const place = new Map(order.flatMap(column => column.map((key, i) => [key, i] as const))); return between.reduce((sum, some) => sum + crossings(some, place), 0); };
  let order = columns.map(column => [...column]), best = order.map(column => [...column]), least = count(order);
  const keep = () => { const now = count(order); if (now < least) { least = now; best = order.map(column => [...column]); } };
  for (let turn = 0; turn < 8 && least; turn += 1) {
    const down = turn % 2 === 0, ways = order.map((_, i) => down ? i : order.length - 1 - i).slice(1);
    for (const i of ways) {
      const beside = new Map(order[down ? i - 1 : i + 1]!.map((key, at) => [key, at])), some = between[down ? i - 1 : i]!;
      const pull = new Map(order[i]!.map((key, at) => { const near = some.flatMap(leg => (down ? leg.to : leg.from) === key ? [beside.get(down ? leg.from : leg.to)!] : []); return [key, near.length ? near.reduce((sum, one) => sum + one, 0) / near.length : at]; }));
      order[i] = [...order[i]!].sort((a, b) => pull.get(a)! - pull.get(b)!);
    }
    keep();
  }
  order = best;
  for (let better = least > 0; better;) {
    better = false;
    for (const column of order) for (let i = 0; i + 1 < column.length; i += 1) {
      const swap = () => { [column[i], column[i + 1]] = [column[i + 1]!, column[i]!]; };
      swap();
      const now = count(order);
      if (now < least) { least = now; better = true; } else swap();
    }
  }
  return order;
}
/** As near to where each wants to be as their order and their room allow. */
function settled(rows: readonly Row[], wants: readonly number[]): number[] {
  const offsets = rows.map(() => 0);
  rows.forEach((row, i) => { if (i) offsets[i] = offsets[i - 1]! + rows[i - 1]!.down + row.up + (row.thing && rows[i - 1]!.thing ? APART : BY); });
  // Whichever would overlap move as one block, to where they want to be on the whole.
  const blocks: { sum: number; count: number }[] = [];
  wants.forEach((want, i) => { blocks.push({ sum: want - offsets[i]!, count: 1 }); while (blocks.length > 1 && blocks.at(-2)!.sum / blocks.at(-2)!.count >= blocks.at(-1)!.sum / blocks.at(-1)!.count) { const { sum, count } = blocks.pop()!, before = blocks.at(-1)!; before.sum += sum; before.count += count; } });
  return blocks.flatMap(({ sum, count }) => Array.from({ length: count }, () => sum / count)).map((at, i) => at + offsets[i]!);
}

export function chainOf(things: readonly Thing[], steps: readonly Step[], room: number): ChainDrawing {
  if (!things.length) return { width: room, height: 0, things: [], steps: [] };
  const depth = columnsOf(things, steps), count = Math.max(...depth.values()) + 1, wide = Math.max(LEAST, Math.floor((room + GAP) / count - GAP)), width = Math.max(room, count * (wide + GAP) - GAP), leftOf = (column: number) => column * (wide + GAP);
  const rows = new Map<string, Row>(), words = new Map<string, { lines: string[]; notes: string[]; line: number; size: number; ends: boolean }>(), into = (id: string) => steps.filter(({ to }) => to === id);
  for (const thing of things) {
    const ends = !steps.some(({ from }) => from === thing.id), size = ends ? SIZES.end : SIZES.name, line = ends ? SIZES.endLine : SIZES.nameLine, lines = linesOf(thing.name, wide, size), notes = thing.note ? linesOf(thing.note, wide, SIZES.note) : [], half = lines.length * line / 2, land = (into(thing.id).length - 1) * LAND / 2 + 12;
    words.set(thing.id, { lines, notes, line, size, ends });
    rows.set(thing.id, { key: thing.id, thing, up: Math.max(half, land), down: Math.max(half + notes.length * SIZES.noteLine, land), at: 0 });
  }
  const columns: string[][] = Array.from({ length: count }, () => []), legs: Leg[] = [], ways = new Map<string, string[]>();
  for (const { id } of things) columns[depth.get(id)!]!.push(id);
  for (const step of steps) {
    const way = [step.from];
    for (let column = depth.get(step.from)! + 1; column < depth.get(step.to)!; column += 1) { const key = `${stepKey(step)} ${column}`; rows.set(key, { key, thing: null, up: 8, down: 8, at: 0 }); columns[column]!.push(key); way.push(key); }
    way.push(step.to); ways.set(stepKey(step), way);
    way.slice(1).forEach((to, i) => legs.push({ from: way[i]!, to, stiff: !rows.get(way[i]!)!.thing || !rows.get(to)!.thing }));
  }
  const order = ordered(columns, legs).map(column => column.map(key => rows.get(key)!));
  for (const column of order) settled(column, column.map(() => 0)).forEach((at, i) => { column[i]!.at = at; });
  for (let turn = 0; turn < 80; turn += 1) for (const column of turn % 2 ? [...order].reverse() : order) {
    const wants = column.map(({ key, at }) => { let sum = 0, weight = 0; for (const { from, to, stiff } of legs) if (from === key || to === key) { const pull = stiff ? 3 : 1; sum += pull * rows.get(from === key ? to : from)!.at; weight += pull; } return weight ? sum / weight : at; });
    settled(column, wants).forEach((at, i) => { column[i]!.at = at; });
  }
  // Lines part as soon as the last word of their column is behind them.
  const past = columns.map((column, i) => leftOf(i) + Math.min(wide, Math.max(0, ...column.flatMap(key => { const it = words.get(key); return it ? [...it.lines.map(line => emsOf(line) * it.size), ...it.notes.map(line => emsOf(line) * SIZES.note)] : []; }))) + 12);
  const top = Math.min(...[...rows.values()].map(({ at, up }) => at - up));
  for (const row of rows.values()) row.at = Math.round(row.at - top);
  const height = Math.max(...[...rows.values()].map(({ at, down }) => at + down));
  const boxes = things.map((thing): ThingBox => { const { lines, notes, line, ends } = words.get(thing.id)!, { at } = rows.get(thing.id)!, half = lines.length * line / 2; return { ...thing, ends, lines, notes, left: leftOf(depth.get(thing.id)!), top: at - half, width: wide, height: half * 2 + notes.length * SIZES.noteLine, at }; });
  // Of the lines that land on one thing the highest lands highest.
  const lands = new Map(things.flatMap(({ id }) => { const some = into(id).map(step => ({ key: stepKey(step), from: rows.get(ways.get(stepKey(step))!.at(-2)!)!.at })).sort((a, b) => a.from - b.from); return some.map(({ key }, i) => [key, rows.get(id)!.at + (i - (some.length - 1) / 2) * LAND] as const); }));
  return { width, height, things: boxes, steps: steps.map((step): StepPath => {
    const key = stepKey(step), first = depth.get(step.from)!, { lines, size } = words.get(step.from)!, start = leftOf(first) + Math.min(wide, Math.max(...lines.map(emsOf)) * size) + 12, end = leftOf(depth.get(step.to)!) - 16, y = lands.get(key)!, heights = [...ways.get(key)!.slice(0, -1).map(key => rows.get(key)!.at), y];
    // Straight past the words of its column, then over to the next: so it never comes near what stands below them.
    const d = heights.slice(1).reduce((way, next, i) => { const before = heights[i]!, edge = past[first + i]!, to = i === heights.length - 2 ? end : leftOf(first + i + 1), from = Math.max(edge, i ? 0 : start), mid = (from + to) / 2; return `${way}H${from}${before === next ? `H${to}` : `C${mid} ${before} ${mid} ${next} ${to} ${next}`}`; }, `M${start} ${heights[0]}`);
    return { ...step, key, d, start, end, y, tall: into(step.to).length > 1 ? LAND / 2 : 19, thick: thickOf(step.weight) };
  }) };
}
