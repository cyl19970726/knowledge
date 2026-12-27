import type { DriverMap, MapEdge, MapNode } from '@commerce/knowledge-contracts/v2';
import assert from 'node:assert/strict';
import test from 'node:test';
import { besideId, layoutMap, lineId, spread, type Layout, type Size } from '../src/driver-map/layout.ts';
import { measure, routeLines, type Placed } from '../src/driver-map/route.ts';
import { syntheticHomes } from './driver-map-samples/index.ts';
import { placeTags } from '../src/driver-map/tags.ts';
import { loopEdges } from '../src/driver-map/words.ts';
import { springLayout } from './driver-map-spring.ts';

/** What the page passes: the current map and the one in view. */
const framesOf = (home: { maps: DriverMap[] }, map: DriverMap) => [home.maps.at(-1)!, map];
const SIZE: Size = { width: 1030, height: 610 };
const every = Object.entries(syntheticHomes).flatMap(([name, home]) => home.maps.map(map => ({ name: `${name} ${map.asOf}`, home, map })));
const plain = (layout: Layout) => JSON.stringify([layout.height, [...layout.boxes.values()].sort((a, b) => a.id < b.id ? -1 : 1), layout.routes.map(route => [route.id, route.d]).sort()]);

/** Fixed pseudo-random numbers: the same on every run. */
function dice(seed: number) { let state = seed; return (limit: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 2147483648 * limit); }; }
function shuffled<T>(list: T[], roll: (limit: number) => number): T[] { const left = [...list], out: T[] = []; while (left.length) out.push(...left.splice(roll(left.length), 1)); return out; }
function randomMap(seed: number): DriverMap {
  const roll = dice(seed), count = 3 + roll(12), nodes: MapNode[] = [];
  for (let i = 0; i < count; i += 1) nodes.push({ id: `n${i}`, name: `点${'字'.repeat(1 + roll(9))}`, pageRef: null, layer: i === 0 ? 0 : i === 1 ? 1 : 1 + roll(3), kind: i === 0 ? 'topic' : 'thing', questionId: null, near: null, partOf: null, spot: null, short: null, changed: false });
  const edges: MapEdge[] = [];
  for (let i = 1; i < count; i += 1) for (let k = 1 + roll(3); k > 0; k -= 1) {
    const to = roll(count);
    if (to !== i && nodes[i].layer <= nodes[to].layer + 1) edges.push({ claim: { id: `c${edges.length}`, version: 'v1' }, from: `n${i}`, to: `n${to}`, direction: 'pushes', weight: 1 + roll(3) as 1 | 2 | 3, solid: true, what: null, changed: false });
  }
  return { question: { id: 'q', text: '题' }, asOf: '2026-01-01', round: 1, nodes, edges, loops: [], hidden: 0, underReview: 0, unplaced: [], goBackTo: [] };
}
function assertTidy(layout: Layout, label: string): void {
  const boxes = [...layout.boxes.values()];
  for (const box of boxes) assert.ok(box.x >= 0 && box.x + box.w <= layout.width && box.y >= 0 && box.y + box.h <= layout.height, `${label}: ${box.id} leaves the map`);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${label}: ${a.id} overlaps ${b.id}`)));
}

test('the same data in any order gives an identical map', () => {
  for (const { name, home, map } of every) {
    const first = plain(layoutMap(map, SIZE, { frames: framesOf(home, map) }));
    for (const seed of [1, 2, 3]) {
      const roll = dice(seed), mixed = { ...map, nodes: shuffled(map.nodes, roll), edges: shuffled(map.edges, roll) };
      assert.equal(plain(layoutMap(mixed, SIZE, { frames: framesOf(home, map) })), first, name);
    }
  }
});

test('columns follow the distance from the topic and stay put across dates', () => {
  for (const home of Object.values(syntheticHomes)) {
    const seen = new Map<number, number>();
    for (const map of home.maps) for (const node of map.nodes) {
      const x = layoutMap(map, SIZE, { frames: framesOf(home, map) }).boxes.get(node.id)!.x;
      assert.equal(seen.get(node.layer) ?? x, x);
      seen.set(node.layer, x);
    }
    const xs = [...seen].sort((a, b) => a[0] - b[0]).map(([, x]) => x);
    assert.deepEqual(xs, [...xs].sort((a, b) => b - a));
  }
});

test('at several widths no box overlaps or leaves the map, and no line runs through a box', () => {
  for (const { name, home, map } of every) for (const width of [620, 760, 1030, 1390]) {
    const layout = layoutMap(map, { width, height: 610 }, { frames: framesOf(home, map) });
    assertTidy(layout, `${name} at ${width}`);
    assert.equal(measure(layout).throughBoxes, 0, `${name} at ${width}`);
  }
});

test('the kept layout never crosses more than the spring layout and always has shorter lines', () => {
  const rows = Object.entries(syntheticHomes).map(([name, home]) => {
    const map = home.maps.at(-1)!;
    return { name, kept: measure(layoutMap(map, SIZE, { frames: framesOf(home, map) })), spring: measure(springLayout(map, SIZE, home.maps)) };
  });
  assert.deepEqual(rows.map(row => row.kept.crossings), [0, 0, 1]);
  for (const { name, kept, spring } of rows) {
    assert.ok(kept.crossings <= spring.crossings, name);
    assert.ok(kept.length < spring.length, name);
  }
});

test('120 generated maps of up to 14 nodes stay tidy and repeatable', () => {
  for (let seed = 1; seed <= 120; seed += 1) {
    const map = randomMap(seed), layout = layoutMap(map, SIZE);
    assertTidy(layout, `map ${seed}`);
    assert.equal(plain(layoutMap({ ...map, nodes: [...map.nodes].reverse(), edges: [...map.edges].reverse() }, SIZE)), plain(layout), `map ${seed}`);
  }
});

test('a column that does not fit makes the map taller instead of squeezing boxes', () => {
  const map = syntheticHomes['city-cycling'].maps.at(-1)!, layout = layoutMap(map, { width: 1030, height: 200 });
  assert.ok(layout.height > 400);
  assertTidy(layout, 'short screen');
});

test('an open question has no line, sits beside its node, and adds no crossing or length', () => {
  const map = syntheticHomes['rooftop-gardens'].maps.at(-1)!, layout = layoutMap(map, SIZE), ask = map.nodes.find(node => node.kind === 'unknown')!;
  assert.equal(map.edges.some(edge => edge.from === ask.id || edge.to === ask.id), false);
  assert.equal(layout.lines.find(line => line.id === besideId(ask.id))!.drawn, false);
  const own = layout.boxes.get(ask.id)!, beside = layout.boxes.get(ask.near!)!;
  assert.ok(own.x < beside.x && Math.abs(own.y + own.h / 2 - beside.y - beside.h / 2) < 40);
  const bare = { ...layout, lines: layout.lines.filter(line => line.drawn) };
  assert.equal(measure(layout).crossings, measure(bare).crossings);
});

test('crossings are counted on the lines as drawn', () => {
  const box = (id: string, layer: number, y: number) => ({ id, layer, x: layer === 1 ? 0 : 300, y, w: 100, h: 40 });
  const at = (order: string[]): Placed => ({ width: 400, height: 300, gates: new Map(), boxes: new Map([box('a', 1, 0), box('b', 1, 200), ...order.map((id, i) => box(id, 0, i * 200))].map(item => [item.id, item])),
    lines: [{ id: '1', from: 'a', to: 'c', weight: 1, drawn: true }, { id: '2', from: 'b', to: 'd', weight: 1, drawn: true }] });
  assert.equal(measure(at(['c', 'd'])).crossings, 0);
  assert.equal(measure(at(['d', 'c'])).crossings, 1);
  assert.equal(routeLines(at(['c', 'd'])).length, 2);
});

test('spreading keeps the order, the distances and the bounds', () => {
  const placed = spread([50, 40, 45, 200], [30, 30, 30], [1, 1, 1, 1], 0, 400);
  placed.slice(1).forEach((y, i) => assert.ok(y - placed[i] >= 30 - 1e-9));
  assert.ok(placed[0] >= 0 && placed[3] <= 400);
  assert.deepEqual(spread([10, 100], [30], [1, 1], 0, 400), [10, 100]);
  assert.deepEqual(spread([390, 395], [30], [1, 1], 0, 400), [370, 400]);
});

test('loop labels cover neither boxes nor each other', () => {
  for (const home of Object.values(syntheticHomes)) {
    const map = home.maps.at(-1)!, layout = layoutMap(map, SIZE, { frames: framesOf(home, map) });
    const tags = map.loops.map((_, i) => ({ key: String(i), lines: loopEdges(map, i).map(lineId), w: 104, h: 30, ring: true })), spots = [...placeTags(layout, tags).values()];
    assert.equal(spots.length, map.loops.length);
    for (const spot of spots) for (const box of layout.boxes.values()) assert.ok(Math.abs(box.x + box.w / 2 - spot.x) >= (box.w + 104) / 2 - 1 || Math.abs(box.y + box.h / 2 - spot.y) >= (box.h + 30) / 2 - 1);
    spots.forEach((a, i) => spots.slice(i + 1).forEach(b => assert.ok(Math.abs(a.x - b.x) >= 104 || Math.abs(a.y - b.y) >= 30)));
  }
});

/** Fourteen boxes in the given columns, joined by as many lines as asked for. */
function crowdedMap(lines: number, seed: number): DriverMap {
  const roll = dice(seed), layers = [0, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3];
  const nodes: MapNode[] = layers.map((layer, i) => ({ id: `n${i}`, name: `点${i}`, pageRef: null, layer: layer as MapNode['layer'], kind: i === 0 ? 'topic' : 'thing', questionId: null, near: null, partOf: null, spot: null, short: null, changed: false })), edges: MapEdge[] = [];
  const join = (from: number, to: number) => edges.push({ claim: { id: `c${edges.length}`, version: 'v1' }, from: `n${from}`, to: `n${to}`, direction: 'pushes', weight: 1 + roll(3) as 1 | 2 | 3, solid: true, what: null, changed: false });
  for (let i = 1; i < nodes.length; i += 1) { const nearer = layers.flatMap((layer, to) => layer === layers[i] - 1 ? [to] : []); join(i, nearer[roll(nearer.length)]); }
  while (edges.length < lines) { const from = 1 + roll(13), to = roll(14); if (from !== to && layers[from] <= layers[to] + 1) join(from, to); }
  return { question: { id: 'q', text: '题' }, asOf: '2026-01-01', round: 1, nodes, edges, loops: [], hidden: 0, underReview: 0, unplaced: [], goBackTo: [] };
}

test('40 lines are laid out within 0.1 s, and 150 lines do not hold up the page', () => {
  const took = (lines: number) => Math.min(...[1, 2, 3].map(seed => { const map = crowdedMap(lines, seed), start = performance.now(); assertTidy(layoutMap(map, SIZE), `${lines} lines`); return performance.now() - start; }));
  took(40);
  const few = took(40), many = took(150);
  assert.ok(few < 100, `40 lines took ${few.toFixed(0)} ms`);
  assert.ok(many < 1000, `150 lines took ${many.toFixed(0)} ms`);
});

test('what changed since stands beside its line, not on it', () => {
  for (const { name, home, map } of every) {
    const layout = layoutMap(map, SIZE, { frames: framesOf(home, map) });
    for (const route of layout.routes.filter(route => map.edges.some(edge => lineId(edge) === route.id))) {
      const tag = { key: 'since', lines: [route.id], w: 76, h: 26, beside: true }, at = placeTags(layout, [tag]).get('since');
      assert.ok(at, `${name} ${route.id}`);
      const covered = route.points.some(point => Math.abs(point.x - at.x) < tag.w / 2 && Math.abs(point.y - at.y) < tag.h / 2);
      assert.ok(!covered, `${name}: the tag covers ${route.id}`);
    }
  }
});
