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

const NODE_H = 46, LINE_H = 21, WHAT_H = 18, WHAT_SIZE = 14 / 17, WIDEST = 180, TOPIC_W = 188, TOPIC_H = 132, GATE_H = 16, MARGIN = 8;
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
/** What a box says: the short name of a cause where it has one. The panel shows the whole. */
export const labelOf = (node: MapNode): string => node.short ?? node.name;
/** Under the name of a cause: what comes of it where it lands. */
export const whatOf = (map: DriverMap, node: MapNode): string | null => [...new Set(map.edges.filter(edge => edge.from === node.id).flatMap(edge => edge.what ?? []))].join('；') || null;
const inset = (node: MapNode) => node.kind === 'unknown' ? 56 : 30;
const nodeWidth = (map: DriverMap) => (node: MapNode) => Math.min(WIDEST, Math.max(116, Math.ceil(Math.max(textWidth(labelOf(node)), textWidth(whatOf(map, node) ?? '') * WHAT_SIZE)) + inset(node)));
/** A long name wraps once, then is cut; the panel shows it in full. */
const nodeHeight = (map: DriverMap, node: MapNode, w: number) => {
  const what = textWidth(whatOf(map, node) ?? '') * WHAT_SIZE, room = w - inset(node) + 2;
  return NODE_H + (textWidth(labelOf(node)) > room ? LINE_H : 0) + (what > room ? 2 : what ? 1 : 0) * WHAT_H;
};

export function columnsFor(frames: DriverMap[], width: number): Column[] {
  const depth = Math.max(...frames.flatMap(map => map.nodes.map(node => node.layer)));
  const widths = Array.from({ length: depth + 1 }, (_, layer) => layer === 0 ? TOPIC_W
    : Math.max(116, ...frames.flatMap(map => map.nodes.filter(node => node.layer === layer).map(nodeWidth(map)))));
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
    items[node.layer].push({ id: node.id, layer: node.layer, x, w, y: 0, h: node.kind === 'topic' ? TOPIC_H : nodeHeight(map, node, w) });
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
/**
 * The part of the cost that changes when column k is reordered: the gaps on both sides and the column itself. What two boxes cost each
 * other and what each costs in each place is worked out once, so trying an order takes the same time however many lines there are.
 * `base` is what no order can avoid; `here` and `above` are what comes on top of it.
 */
type ColumnCost = { base: number; /** The box, the place. */ here: Float64Array[]; /** The box above, the box below. */ above: Float64Array[]; bends: (order: number[]) => number };
function columnCost(column: number[], k: number, pulls: Pulls, seat: number[], spot: number[], near: (number | undefined)[]): ColumnCost {
  const n = column.length, at = new Map(column.map((id, i) => [id, i]));
  const here = column.map(id => Float64Array.from({ length: n }, (_, i) => near[id] === undefined ? 0 : STRAY * Math.abs((i + 0.5) / n - near[id]!)));
  // Each line as [the box here, the seat of the box on the other side].
  const sides = [pulls.across[k].map(([a, b, w]) => [at.get(a)!, seat[b], spot[b], w]), pulls.across[k + 1].map(([a, b, w]) => [at.get(b)!, seat[a], spot[a], w])];
  for (const [mine, , far, w] of sides.flat()) for (let i = 0; i < n; i += 1) here[mine][i] += LONG * w * Math.abs((i + 0.5) / n - far);
  // Two lines cross when the box above here has its other end below there.
  const above = column.map(() => new Float64Array(n));
  for (const lines of sides) for (const [a, there] of lines) for (const [b, other] of lines) if (a !== b && there > other) above[a][b] += CROSS;
  let base = 0;
  for (const costs of here) { const least = Math.min(...costs); base += least; costs.forEach((cost, i) => { costs[i] = cost - least; }); }
  for (let a = 0; a < n; a += 1) for (let b = a + 1; b < n; b += 1) { const least = Math.min(above[a][b], above[b][a]); base += least; above[a][b] -= least; above[b][a] -= least; }
  // Lines that stay in the column. Several between the same two boxes are one arc that counts several times.
  const arcs = new Map<string, [a: number, b: number, times: number]>();
  for (const [a, b] of pulls.within[k]) { const [x, y] = [at.get(a)!, at.get(b)!].sort((p, q) => p - q), arc = arcs.get(`${x} ${y}`); if (arc) arc[2] += 1; else arcs.set(`${x} ${y}`, [x, y, 1]); }
  const inside = [...arcs.values()], [right, left] = sides.map(lines => { const count = new Int32Array(n); for (const [mine] of lines) count[mine] += 1; return count; }), seats = new Int32Array(n);
  const bends = (order: number[]) => {
    let cost = 0;
    for (let i = 0; i < n; i += 1) seats[order[i]] = i;
    for (let i = 0; i < inside.length; i += 1) {
      const [a, b, times] = inside[i], low = Math.min(seats[a], seats[b]), high = Math.max(seats[a], seats[b]);
      if (high - low > 1) {
        // Going round the boxes in between crosses every line that ends on that side, so take the quieter side.
        let onRight = 0, onLeft = 0;
        for (let j = low + 1; j < high; j += 1) { onRight += right[order[j]]; onLeft += left[order[j]]; }
        cost += times * (SKIP * (high - low - 1) + CROSS * Math.min(onLeft, onRight));
      }
      for (let j = i + 1; j < inside.length; j += 1) {
        const [c, d, more] = inside[j], lo = Math.min(seats[c], seats[d]), hi = Math.max(seats[c], seats[d]);
        if ((low < lo && lo < high && high < hi) || (lo < low && low < hi && hi < high)) cost += times * more * CROSS;
      }
    }
    return cost;
  };
  return { base, here, above, bends };
}

const EXHAUST = 7;
/** How many steps the search may take on one map. The first start always gets one full pass; past the limit, the best found so far is kept. */
const STEPS = 200_000;
type Budget = { left: number };
/** The cheapest order of a column, as places in the one given. Of equal ones, the one given wins, then the first found. */
function bestOrder({ base, here, above, bends }: ColumnCost, budget: Budget): number[] {
  const count = here.length;
  const costOf = (order: number[]) => { let cost = base + bends(order); for (let i = 0; i < count; i += 1) { cost += here[order[i]][i]; for (let j = i + 1; j < count; j += 1) cost += above[order[i]][order[j]]; } return cost; };
  let best = here.map((_, i) => i), lowest = costOf(best);
  if (count <= EXHAUST) {
    // From the top down, leaving out every beginning that already costs more than the best whole order.
    const order: number[] = [], used = here.map(() => false);
    const place = (so: number) => {
      budget.left -= 1;
      if (order.length === count) { const cost = so + bends(order); if (cost < lowest - 1e-9) { best = [...order]; lowest = cost; } return; }
      for (let id = 0; id < count; id += 1) if (!used[id]) {
        let cost = so + here[id][order.length];
        for (let other = 0; other < count; other += 1) if (!used[other] && other !== id) cost += above[id][other];
        if (cost >= lowest - 1e-9) continue;
        used[id] = true; order.push(id); place(cost); order.pop(); used[id] = false;
      }
    };
    place(base);
    return best;
  }
  const consider = (next: number[]) => { budget.left -= 1; const cost = costOf(next); if (cost < lowest - 1e-9) { best = next; lowest = cost; return true; } return false; };
  for (let better = true; better && budget.left > 0;) {
    better = false;
    for (let id = 0; id < count; id += 1) {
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
  const found = new Map<string, string[][]>(), budget: Budget = { left: STEPS }, known = new Map<string, number[]>();
  for (const start of starts) for (const inward of [false, true]) {
    if (found.size && budget.left <= 0) break;
    const order = start.map(column => [...column]), seat: number[] = [], spot: number[] = [];
    const sit = (column: number[]) => column.forEach((id, i) => { seat[id] = i; spot[id] = (i + 0.5) / column.length; });
    order.forEach(sit);
    const turns = order.map((_, k) => k).filter(k => order[k].length > 1);
    if (inward) turns.reverse();
    for (let round = 0, changed = true; changed && round < 12 && (round === 0 || budget.left > 0); round += 1) {
      changed = false;
      for (const k of turns) {
        // Different starts soon meet: the same column between the same neighbours has the same answer.
        const key = [order[k], order[k - 1], order[k + 1]].map(column => column?.join()).join('|');
        const next = known.get(key) ?? bestOrder(columnCost(order[k], k, pulls, seat, spot, anchors), budget).map(i => order[k][i]);
        known.set(key, next);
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
