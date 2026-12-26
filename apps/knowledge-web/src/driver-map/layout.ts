// Places the boxes. Left to right is the distance from the topic and comes from the data; only up and down is decided here.
//
// How: try the orders within each column, keep the one with the fewest crossings and the shortest heavy lines, then shift heights to straighten the lines.
// The other approach, a spring layout, is in test/driver-map-spring.ts. On the three samples all its lines are longer and two maps cross far more, so it was not kept.
import type { DriverMap, MapEdge, MapNode } from '@commerce/knowledge-contracts/v2';
import { busiestSide, measure, portHeights, portPitch, routeLines, type Box, type Line, type Placed, type Route } from './route.ts';

export type Size = { width: number; height: number };
export type Column = { layer: number; x: number; w: number };
export type Layout = Placed & { columns: Column[]; routes: Route[] };
type Options = {
  /** The maps whose boxes the columns must fit: this one and the current one, so changing the date rarely moves a column. */
  frames?: DriverMap[];
  /** A map already laid out. Among equally good orders, prefer the one that matches it. */
  near?: Placed;
};

const NODE_H = 46, LINE_H = 21, WIDEST = 180, TOPIC_W = 188, TOPIC_H = 132, GATE_H = 16, MARGIN = 8;
const GAP = 20, GAP_LINKED = 58, GUTTER = 56;
const EVEN_PULL = 0.5;
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** A line is one version of one claim. */
export const lineId = (edge: Pick<MapEdge, 'claim'>) => `${edge.claim.id}/${edge.claim.version}`;
/** An open question has no line; it only sits beside a node. This names the undrawn pull that keeps it there. */
export const besideId = (nodeId: string) => `beside:${nodeId}`;
export function linesOf(map: DriverMap): Line[] {
  return [
    ...map.edges.map(edge => ({ id: lineId(edge), from: edge.from, to: edge.to, weight: edge.weight, drawn: true })),
    ...map.nodes.filter(node => node.near !== null).map(node => ({ id: besideId(node.id), from: node.id, to: node.near!, weight: 2 as const, drawn: false })),
  ].filter(line => line.from !== line.to).sort((a, b) => byText(a.id, b.id));
}

const textWidth = (text: string) => [...text].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2e7f ? 17 : 9.5), 0);
const inset = (node: MapNode) => node.kind === 'unknown' ? 56 : 30;
const nodeWidth = (node: MapNode) => Math.min(WIDEST, Math.max(116, Math.ceil(textWidth(node.name)) + inset(node)));
/** A long name wraps once, then is cut; the panel shows it in full. */
const nodeHeight = (node: MapNode, w: number) => NODE_H + (textWidth(node.name) > w - inset(node) + 2 ? LINE_H : 0);

export function columnsFor(frames: DriverMap[], width: number): Column[] {
  const depth = Math.max(...frames.flatMap(map => map.nodes.map(node => node.layer)));
  const widths = Array.from({ length: depth + 1 }, (_, layer) => layer === 0 ? TOPIC_W
    : Math.max(116, ...frames.flatMap(map => map.nodes.filter(node => node.layer === layer).map(nodeWidth))));
  const filled = widths.reduce((a, b) => a + b, 0) + 2 * MARGIN;
  // Leave room for an arrow between columns. On a narrow screen the map grows and scrolls instead of overlapping.
  const gutter = depth === 0 ? 0 : Math.max(GUTTER, (width - filled) / depth);
  let right = Math.max(width, filled + gutter * depth) - MARGIN;
  return widths.map((w, layer) => { const x = right - w; right = x - gutter; return { layer, x, w }; });
}

/** Boxes by column, not yet ordered. Both approaches start here. */
export type Seats = { size: Size; columns: Column[]; lines: Line[]; items: Box[][]; gates: Map<string, string[]> };
export function seatsFor(map: DriverMap, asked: Size, frames: DriverMap[] = [map]): Seats {
  const columns = columnsFor(frames, asked.width), lines = linesOf(map), size = { ...asked, width: Math.round(columns[0].x + columns[0].w + MARGIN) };
  const layerOf = new Map(map.nodes.map(node => [node.id, node.layer as number]));
  const items: Box[][] = columns.map(() => []);
  for (const node of [...map.nodes].sort((a, b) => byText(a.id, b.id))) {
    const { x, w } = columns[node.layer];
    items[node.layer].push({ id: node.id, layer: node.layer, x, w, y: 0, h: node.kind === 'topic' ? TOPIC_H : nodeHeight(node, w) });
  }
  const gates = new Map<string, string[]>();
  for (const line of lines) {
    const from = layerOf.get(line.from)!, to = layerOf.get(line.to)!;
    if (to - from < 2) continue;
    const ids: string[] = [];
    for (let layer = from + 1; layer < to; layer += 1) {
      const id = `${line.id}@${layer}`;
      ids.push(id); items[layer].push({ id, layer, x: columns[layer].x, w: columns[layer].w, y: 0, h: GATE_H });
    }
    gates.set(line.id, ids);
  }
  return { size, columns, lines, items, gates };
}

type Pull = [a: number, b: number, weight: number];
type Pulls = { across: Pull[][]; within: Pull[][] };
/** Splits lines into single steps: across[k] joins column k to column k-1, within[k] stays inside column k. */
function pullsOf(seats: Seats, index: Map<string, number>): Pulls {
  const layer = new Map(seats.items.flat().map(box => [box.id, box.layer]));
  const across: Pull[][] = [...seats.items, []].map(() => []), within: Pull[][] = seats.items.map(() => []);
  for (const line of seats.lines) {
    const stops = [line.from, ...seats.gates.get(line.id) ?? [], line.to];
    for (let i = 1; i < stops.length; i += 1) {
      const la = layer.get(stops[i - 1])!, lb = layer.get(stops[i])!, a = index.get(stops[i - 1])!, b = index.get(stops[i])!;
      if (la === lb) within[la].push([a, b, line.weight]);
      else across[Math.max(la, lb)].push(la > lb ? [a, b, line.weight] : [b, a, line.weight]);
    }
  }
  return { across, within };
}

const CROSS = 1000, SKIP = 260, LONG = 40, STRAY = 6;
/** The part of the cost that changes when column k is reordered: the gaps on both sides and the column itself. seat is the position, spot is that position from 0 to 1. */
function columnCost(k: number, column: number[], pulls: Pulls, seat: number[], spot: number[], near: (number | undefined)[]): number {
  let cost = 0;
  for (const lines of [pulls.across[k], pulls.across[k + 1]]) for (let i = 0; i < lines.length; i += 1) {
    const [a, b, weight] = lines[i];
    cost += LONG * weight * Math.abs(spot[a] - spot[b]);
    for (let j = i + 1; j < lines.length; j += 1) if ((seat[a] - seat[lines[j][0]]) * (seat[b] - seat[lines[j][1]]) < 0) cost += CROSS;
  }
  const arcs = pulls.within[k].map(([a, b]) => seat[a] < seat[b] ? [seat[a], seat[b]] : [seat[b], seat[a]]);
  arcs.forEach(([low, high], i) => {
    if (high - low > 1) {
      // Going round the boxes in between crosses every line that ends on that side, so take the quieter side.
      const passed = (id: number) => seat[id] > low && seat[id] < high;
      const right = pulls.across[k].filter(([a]) => passed(a)).length, left = pulls.across[k + 1].filter(([, b]) => passed(b)).length;
      cost += SKIP * (high - low - 1) + CROSS * Math.min(left, right);
    }
    for (const [lo, hi] of arcs.slice(i + 1)) if ((low < lo && lo < high && high < hi) || (lo < low && low < hi && hi < high)) cost += CROSS;
  });
  for (const id of column) if (near[id] !== undefined) cost += STRAY * Math.abs(spot[id] - near[id]!);
  return cost;
}

function* permutations(list: number[]): Generator<number[]> {
  if (list.length <= 1) { yield list; return; }
  for (let i = 0; i < list.length; i += 1) for (const rest of permutations([...list.slice(0, i), ...list.slice(i + 1)])) yield [list[i], ...rest];
}
const EXHAUST = 7;
function bestColumn(column: number[], cost: (column: number[]) => number): number[] {
  let best = column, lowest = cost(column);
  const consider = (next: number[]) => { const value = cost(next); if (value < lowest - 1e-9) { best = next; lowest = value; return true; } return false; };
  if (column.length <= EXHAUST) { for (const next of permutations(column)) consider(next); return best; }
  for (let better = true; better;) {
    better = false;
    for (const id of column) {
      const rest = best.filter(other => other !== id);
      for (let i = 0; i <= rest.length; i += 1) if (consider([...rest.slice(0, i), id, ...rest.slice(i)])) better = true;
    }
  }
  return best;
}

/** Improves several starting orders until nothing helps. The starts come from the data, so the result never varies. */
function candidateOrders(seats: Seats, near?: Placed): string[][][] {
  const ids = seats.items.flat().map(box => box.id), index = new Map(ids.map((id, i) => [id, i]));
  const pulls = pullsOf(seats, index);
  const anchors = ids.map(id => { const box = near?.boxes.get(id); return box && near ? (box.y + box.h / 2) / near.height : undefined; });
  const plain = seats.items.map(column => column.map(box => index.get(box.id)!));
  const followed = plain.map(column => [...column]);
  for (let k = 1; k < followed.length; k += 1) {
    const pull = (id: number) => { const mine = pulls.across[k].filter(([a]) => a === id); return mine.length ? mine.reduce((sum, [, b]) => sum + followed[k - 1].indexOf(b), 0) / mine.length : 0; };
    followed[k].sort((a, b) => pull(a) - pull(b) || a - b);
  }
  const starts = [plain, plain.map(column => [...column].reverse()), followed];
  if (near) starts.unshift(plain.map(column => [...column].sort((a, b) => (anchors[a] ?? 0.5) - (anchors[b] ?? 0.5) || a - b)));
  const found = new Map<string, string[][]>();
  for (const start of starts) for (const inward of [false, true]) {
    const order = start.map(column => [...column]), seat: number[] = [], spot: number[] = [];
    const sit = (column: number[]) => column.forEach((id, i) => { seat[id] = i; spot[id] = (i + 0.5) / column.length; });
    order.forEach(sit);
    const turns = order.map((_, k) => k).filter(k => order[k].length > 1);
    if (inward) turns.reverse();
    for (let round = 0, changed = true; changed && round < 12; round += 1) {
      changed = false;
      for (const k of turns) {
        const next = bestColumn(order[k], column => { sit(column); return columnCost(k, column, pulls, seat, spot, anchors); });
        if (next.join() !== order[k].join()) changed = true;
        order[k] = next; sit(next);
      }
    }
    const named = order.map(column => column.map(id => ids[id]));
    found.set(named.map(column => column.join('|')).join('/'), named);
  }
  return [...found.values()];
}

/** Keeps the order and the required distances while staying closest to where each item wants to be (isotonic regression). */
export function spread(wanted: number[], apart: number[], weights: number[], low: number, high: number): number[] {
  const shift: number[] = [0];
  for (let i = 1; i < wanted.length; i += 1) shift[i] = shift[i - 1] + apart[i - 1];
  const blocks: { sum: number; weight: number; size: number }[] = [];
  wanted.forEach((value, i) => {
    blocks.push({ sum: (value - shift[i]) * weights[i], weight: weights[i], size: 1 });
    while (blocks.length > 1 && blocks.at(-2)!.sum / blocks.at(-2)!.weight > blocks.at(-1)!.sum / blocks.at(-1)!.weight) {
      const last = blocks.pop()!, previous = blocks.at(-1)!;
      previous.sum += last.sum; previous.weight += last.weight; previous.size += last.size;
    }
  });
  const flat = blocks.flatMap(block => Array.from({ length: block.size }, () => block.sum / block.weight));
  return flat.map((value, i) => Math.min(Math.max(value, low), high - shift.at(-1)!) + shift[i]);
}

/** With the order fixed, sets the heights: each box moves toward its lines so they run straight, with a light pull toward even spacing. */
export function settle(seats: Seats, order: string[][], rounds = 60): Placed {
  const boxes = new Map(seats.items.flat().map(box => [box.id, { ...box }]));
  const columns = order.map(column => column.map(id => boxes.get(id)!)), isGate = new Set([...seats.gates.values()].flat());
  const placed: Placed = {
    width: seats.size.width, height: seats.size.height, lines: seats.lines,
    boxes: new Map([...boxes].filter(([id]) => !isGate.has(id))),
    gates: new Map([...seats.gates].map(([id, gates]) => [id, gates.map(gate => boxes.get(gate)!)])),
  };
  // Only once the order is known can we count the line ends on each side, which sets how tall a box must be.
  for (const column of columns) column.forEach((box, i) => { box.y = i * 200; });
  for (const [id, count] of busiestSide(placed)) { const box = boxes.get(id)!; box.h = Math.max(box.h, (count - 1) * portPitch + 28); }

  const linked = (a: Box, b: Box) => seats.lines.some(line => (line.from === a.id && line.to === b.id) || (line.from === b.id && line.to === a.id));
  const gapsOf = (column: Box[]) => column.slice(1).map((box, i) => linked(column[i], box) ? GAP_LINKED : isGate.has(box.id) || isGate.has(column[i].id) ? GAP * 0.7 : GAP);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0), tall = (column: Box[]) => sum(column.map(box => box.h));
  // The fullest column nearly fills the height and the others share its spacing. If it cannot fit, the map grows; the text never shrinks.
  const height = placed.height = Math.max(seats.size.height, ...columns.map(column => tall(column) + sum(gapsOf(column)) * 0.8 + 2 * MARGIN));
  const loose = Math.max(0.8, Math.min(2.4, ...columns.filter(column => column.length > 1).map(column => (height - 2 * MARGIN - tall(column)) * (column.length > 4 ? 0.94 : 0.8) / sum(gapsOf(column)))));
  const plans = columns.map(column => {
    const apart = gapsOf(column).map((gap, i) => (column[i].h + column[i + 1].h) / 2 + gap * loose), first = (column[0]?.h ?? 0) / 2, last = (column.at(-1)?.h ?? 0) / 2;
    const each = (height - 2 * MARGIN - first - last - sum(apart)) / (column.length + 1);
    let y = MARGIN + each + first;
    const even = column.map((_, i) => { if (i > 0) y += apart[i - 1] + each; return y; });
    return { apart, even, low: MARGIN + first, high: height - MARGIN - last };
  });
  const put = (column: Box[], centres: number[]) => column.forEach((box, i) => { box.y = centres[i] - box.h / 2; });
  columns.forEach((column, k) => put(column, plans[k].even));
  for (let round = 0; round < rounds; round += 1) {
    const ports = portHeights(placed), pull = new Map<string, { sum: number; weight: number }>();
    const add = (id: string, delta: number, weight: number) => { const now = pull.get(id) ?? { sum: 0, weight: 0 }; pull.set(id, { sum: now.sum + delta * weight, weight: now.weight + weight }); };
    for (const line of seats.lines) {
      if (boxes.get(line.from)!.layer === boxes.get(line.to)!.layer) continue;
      const [from, to] = ports.get(line.id)!, gates = (seats.gates.get(line.id) ?? []).map(id => boxes.get(id)!);
      const heights = [from, ...gates.map(gate => gate.y + gate.h / 2), to], owners = [line.from, ...gates.map(gate => gate.id), line.to];
      for (let i = 1; i < heights.length; i += 1) { const delta = heights[i] - heights[i - 1]; add(owners[i - 1], delta, line.weight); add(owners[i], -delta, line.weight); }
    }
    columns.forEach((column, k) => {
      const wants = column.map((box, i) => { const own = pull.get(box.id) ?? { sum: 0, weight: 0 }, centre = box.y + box.h / 2;
        return centre + (own.sum + EVEN_PULL * (plans[k].even[i] - centre)) / (own.weight + EVEN_PULL) * 0.7; });
      put(column, spread(wants, plans[k].apart, column.map(box => (pull.get(box.id)?.weight ?? 0) + EVEN_PULL), plans[k].low, plans[k].high));
    });
  }
  for (const box of boxes.values()) box.y = Math.round(box.y);
  return placed;
}

export function finish(seats: Seats, placed: Placed): Layout { return { ...placed, columns: seats.columns, routes: routeLines(placed) }; }

export function layoutMap(map: DriverMap, size: Size, options: Options = {}): Layout {
  const seats = seatsFor(map, size, options.frames);
  let best: Placed | null = null, lowest = Infinity;
  for (const order of candidateOrders(seats, options.near)) {
    const placed = settle(seats, order), { crossings, throughBoxes, length } = measure(placed);
    const cost = (crossings + 2 * throughBoxes) * 1e6 + length;
    if (cost < lowest) { best = placed; lowest = cost; }
  }
  return finish(seats, best!);
}
