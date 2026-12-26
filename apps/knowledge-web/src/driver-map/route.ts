// Draws the lines once the boxes are placed, and counts crossings on the lines as drawn. Independent of the layout approach.
import type { Weight } from '@commerce/knowledge-contracts/v2';

export type Point = { x: number; y: number };
export type Side = 'left' | 'right' | 'top' | 'bottom';
export type Box = { id: string; layer: number; x: number; y: number; w: number; h: number };
/** One line on the map is one claim. Lines with drawn=false only keep an open question beside its node. */
export type Line = { id: string; from: string; to: string; weight: Weight; drawn: boolean };
export type Placed = {
  width: number; height: number;
  boxes: Map<string, Box>;
  /** Room reserved in the columns a long backward line passes through. */
  gates: Map<string, Box[]>;
  lines: Line[];
};
export type Route = { id: string; d: string; points: Point[]; mid: Point; start: Point; end: Point; enters: Side };

const PORT = 26;
export const portPitch = PORT;
const round = (value: number) => Math.round(value * 10) / 10;
const middle = (box: Box) => box.y + box.h / 2;

type End = { line: Line; box: Box; side: Side; toward: number; turn: -1 | 0 | 1; reach: number };

/** Two boxes in one column with nothing between them are joined straight up or down. */
export function neighbours(placed: Placed, a: Box, b: Box): boolean {
  const low = Math.min(middle(a), middle(b)), high = Math.max(middle(a), middle(b));
  const between = (box: Box) => box !== a && box !== b && box.layer === a.layer && middle(box) > low && middle(box) < high;
  return ![...placed.boxes.values(), ...[...placed.gates.values()].flat()].some(between);
}

function endsOf(placed: Placed): Map<string, [End, End]> {
  const crowds = { left: new Map<string, number>(), right: new Map<string, number>() };
  for (const line of placed.lines) {
    const from = placed.boxes.get(line.from)!, to = placed.boxes.get(line.to)!;
    for (const [box, there] of from.layer === to.layer ? [] : [[from, to], [to, from]]) { const side = crowds[there.layer > box.layer ? 'left' : 'right']; side.set(box.id, (side.get(box.id) ?? 0) + 1); }
  }
  return new Map(placed.lines.map((line): [string, [End, End]] => {
    const from = placed.boxes.get(line.from)!, to = placed.boxes.get(line.to)!;
    if (from.layer !== to.layer) {
      const gates = placed.gates.get(line.id) ?? [];
      const leaves: Side = from.layer > to.layer ? 'right' : 'left', enters: Side = from.layer > to.layer ? 'left' : 'right';
      return [line.id, [
        { line, box: from, side: leaves, toward: middle(gates[0] ?? to), turn: 0, reach: 0 },
        { line, box: to, side: enters, toward: middle(gates.at(-1) ?? from), turn: 0, reach: 0 },
      ]];
    }
    const down = middle(to) > middle(from), reach = Math.abs(middle(to) - middle(from));
    if (neighbours(placed, from, to)) return [line.id, [
      { line, box: from, side: down ? 'bottom' : 'top', toward: from.x, turn: 0, reach },
      { line, box: to, side: down ? 'top' : 'bottom', toward: to.x, turn: 0, reach },
    ]];
    // To go round the boxes in between, use the side where fewer lines end.
    const passed = [...placed.boxes.values()].filter(box => box.layer === from.layer
      && middle(box) > Math.min(middle(from), middle(to)) && middle(box) < Math.max(middle(from), middle(to)));
    const count = (side: 'left' | 'right') => passed.reduce((sum, box) => sum + (crowds[side].get(box.id) ?? 0), 0);
    const side: Side = count('right') <= count('left') ? 'right' : 'left';
    return [line.id, [
      { line, box: from, side, toward: middle(to), turn: down ? 1 : -1, reach },
      { line, box: to, side, toward: middle(from), turn: down ? -1 : 1, reach },
    ]];
  }));
}

/** Where each line meets its box. Lines on one side are spread out and sorted by where they go. */
function portsOf(ends: Map<string, [End, End]>): Map<End, Point> {
  const groups = new Map<string, End[]>();
  for (const pair of ends.values()) for (const end of pair) {
    const key = `${end.box.id} ${end.side}`;
    const group = groups.get(key);
    if (group) group.push(end); else groups.set(key, [end]);
  }
  const ports = new Map<End, Point>();
  for (const group of groups.values()) {
    const { box, side } = group[0];
    const upright = side === 'left' || side === 'right';
    // Top to bottom: arcs going up (nearest first), lines to other columns (by target), arcs going down (farthest first).
    const sorted = [...group].sort((a, b) => a.turn - b.turn
      || (a.turn === 0 ? a.toward - b.toward : a.turn < 0 ? a.reach - b.reach : b.reach - a.reach)
      || (a.line.id < b.line.id ? -1 : 1));
    const room = upright ? box.h - 14 : box.w - 40;
    const pitch = sorted.length > 1 ? Math.min(PORT, room / (sorted.length - 1)) : 0;
    sorted.forEach((end, index) => {
      const offset = (index - (sorted.length - 1) / 2) * pitch;
      ports.set(end, upright
        ? { x: side === 'left' ? box.x : box.x + box.w, y: middle(box) + offset }
        : { x: box.x + box.w / 2 + offset, y: side === 'top' ? box.y : box.y + box.h });
    });
  }
  return ports;
}

type Cubic = [Point, Point, Point, Point];
function cubicsFor(placed: Placed, pair: [End, End], start: Point, end: Point): Cubic[] {
  const [from, to] = pair;
  if (from.side === 'top' || from.side === 'bottom') {
    const lift = (end.y - start.y) / 3;
    return [[start, { x: start.x, y: start.y + lift }, { x: end.x, y: end.y - lift }, end]];
  }
  if (from.turn !== 0) {
    // The arc must not touch the next column.
    const edge = (box: Box) => from.side === 'right' ? box.x : -(box.x + box.w), own = from.side === 'right' ? from.box.x + from.box.w : -from.box.x;
    const free = Math.min(...[...placed.boxes.values()].map(edge).filter(x => x > own)) - own;
    const out = (from.side === 'right' ? 1 : -1) * Math.min(96, 18 + from.reach * 0.24, Math.max(12, free - 14) / 0.75);
    return [[start, { x: start.x + out, y: start.y }, { x: end.x + out, y: end.y }, end]];
  }
  const forward = to.side === 'left';
  const stops = [start, ...(placed.gates.get(from.line.id) ?? []).flatMap(gate => {
    const near = { x: forward ? gate.x : gate.x + gate.w, y: middle(gate) }, far = { x: forward ? gate.x + gate.w : gate.x, y: middle(gate) };
    return [near, far];
  }), end];
  return stops.slice(1).map((stop, index) => {
    const last = stops[index], half = (stop.x - last.x) / 2;
    return [last, { x: last.x + half, y: last.y }, { x: stop.x - half, y: stop.y }, stop];
  });
}
const at = ([a, b, c, d]: Cubic, t: number): Point => {
  const s = 1 - t, k = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return { x: k[0] * a.x + k[1] * b.x + k[2] * c.x + k[3] * d.x, y: k[0] * a.y + k[1] * b.y + k[2] * c.y + k[3] * d.y };
};

/** The most line ends on either side of a box, which sets its height. */
export function busiestSide(placed: Placed): Map<string, number> {
  const counts = new Map<string, number>(), most = new Map<string, number>();
  for (const pair of endsOf(placed).values()) for (const { box, side } of pair) {
    if (side === 'top' || side === 'bottom') continue;
    const key = `${box.id} ${side}`, count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count); most.set(box.id, Math.max(most.get(box.id) ?? 0, count));
  }
  return most;
}

/** The heights at which each line leaves and arrives, for setting box heights. */
export function portHeights(placed: Placed): Map<string, [number, number]> {
  const ends = endsOf(placed), ports = portsOf(ends);
  return new Map([...ends].map(([id, [from, to]]) => [id, [ports.get(from)!.y, ports.get(to)!.y]]));
}

export function routeLines(placed: Placed): Route[] {
  const ends = endsOf(placed), ports = portsOf(ends);
  return placed.lines.map(line => {
    const pair = ends.get(line.id)!, start = ports.get(pair[0])!, end = ports.get(pair[1])!;
    const cubics = cubicsFor(placed, pair, start, end);
    const points = [start, ...cubics.flatMap(cubic => Array.from({ length: 16 }, (_, index) => at(cubic, (index + 1) / 16)))];
    const d = `M${round(start.x)} ${round(start.y)}` + cubics.map(([, b, c, e]) => `C${[b, c, e].map(p => `${round(p.x)} ${round(p.y)}`).join(' ')}`).join('');
    return { id: line.id, d, points, start, end, mid: at(cubics[Math.floor(cubics.length / 2)], 0.5), enters: pair[1].side };
  });
}

export type Measured = { crossings: number; throughBoxes: number; length: number };
/** Counts on the lines as drawn, not on the layout's own estimate. Undrawn lines are skipped. */
export function measure(placed: Placed, all = routeLines(placed)): Measured {
  let crossings = 0, throughBoxes = 0, length = 0;
  const lines = new Map(placed.lines.map(line => [line.id, line])), routes = all.filter(route => lines.get(route.id)!.drawn), extents = routes.map(route => around(route.points));
  routes.forEach((route, index) => {
    for (let i = index + 1; i < routes.length; i += 1) crossings += crossingsBetween(route.points, routes[i].points, extents[index], extents[i]);
    const line = lines.get(route.id)!;
    for (const box of placed.boxes.values()) {
      if (box.id !== line.from && box.id !== line.to && route.points.some(p => p.x > box.x + 1 && p.x < box.x + box.w - 1 && p.y > box.y + 1 && p.y < box.y + box.h - 1)) throughBoxes += 1;
    }
    for (let i = 1; i < route.points.length; i += 1) length += Math.hypot(route.points[i].x - route.points[i - 1].x, route.points[i].y - route.points[i - 1].y);
  });
  return { crossings, throughBoxes, length: Math.round(length) };
}
type Around = { left: number; right: number; top: number; bottom: number };
const around = (points: Point[]): Around => {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const { x, y } of points) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y; }
  return { left, right, top, bottom };
};
// Shift one line slightly first: two lines that meet exactly at a sampled point would otherwise be missed.
const DX = 0.0131, DY = 0.0177;
const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
/** Lines and pieces of lines that are nowhere near each other cannot cross, so only the rest are worked out. */
function crossingsBetween(a: Point[], b: Point[], near: Around, other: Around): number {
  if (near.right < other.left + DX || other.right + DX < near.left || near.bottom < other.top + DY || other.bottom + DY < near.top) return 0;
  let count = 0;
  for (let i = 1; i < a.length; i += 1) {
    const { x: px, y: py } = a[i - 1], { x: qx, y: qy } = a[i], left = Math.min(px, qx), right = Math.max(px, qx), top = Math.min(py, qy), bottom = Math.max(py, qy);
    if (right < other.left + DX || left > other.right + DX || bottom < other.top + DY || top > other.bottom + DY) continue;
    for (let j = 1; j < b.length; j += 1) {
      const rx = b[j - 1].x + DX, sx = b[j].x + DX, ry = b[j - 1].y + DY, sy = b[j].y + DY;
      if ((rx < left && sx < left) || (rx > right && sx > right) || (ry < top && sy < top) || (ry > bottom && sy > bottom)) continue;
      if (side(px, py, qx, qy, rx, ry) * side(px, py, qx, qy, sx, sy) < 0 && side(rx, ry, sx, sy, px, py) * side(rx, ry, sx, sy, qx, qy) < 0) count += 1;
    }
  }
  return count;
}
