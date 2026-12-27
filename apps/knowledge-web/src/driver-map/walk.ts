// Arrow keys follow the lines. Left: what drives it. Right: what it drives. Up and down: the neighbour. An open question and a place have no line of their own to follow.
import type { DriverMap } from '@commerce/knowledge-contracts/v2';
import { lineId, type Layout } from './layout.ts';
import { linesInto, linesOut, partsOf, topicOf } from './words.ts';

export type Spot = { kind: 'node' | 'line'; id: string };

export function step(map: DriverMap, layout: Layout, spot: Spot, key: string): Spot | null {
  const layer = (id: string) => map.nodes.find(node => node.id === id)?.layer ?? 0;
  if (key === 'Home') return { kind: 'node', id: topicOf(map).id };
  if (spot.kind === 'node') {
    if (key === 'ArrowLeft') {
      const line = linesInto(map, spot.id)[0], ask = map.nodes.find(node => node.near === spot.id) ?? partsOf(map, spot.id)[0];
      return line ? { kind: 'line', id: lineId(line) } : ask ? { kind: 'node', id: ask.id } : null;
    }
    if (key === 'ArrowRight') {
      const own = map.nodes.find(node => node.id === spot.id), without = own?.near ?? own?.partOf;
      if (without) return { kind: 'node', id: without };
      const line = [...linesOut(map, spot.id)].sort((a, b) => layer(a.to) - layer(b.to))[0];
      return line ? { kind: 'line', id: lineId(line) } : null;
    }
    const own = layout.boxes.get(spot.id);
    if (!own) return null;
    const column = [...layout.boxes.values()].filter(box => box.layer === own.layer).sort((a, b) => a.y - b.y);
    const next = column[column.indexOf(own) + move(key)];
    return next && move(key) ? { kind: 'node', id: next.id } : null;
  }
  const edge = map.edges.find(item => lineId(item) === spot.id);
  if (!edge) return null;
  if (key === 'ArrowLeft') return { kind: 'node', id: edge.from };
  if (key === 'ArrowRight') return { kind: 'node', id: edge.to };
  const end = new Map(layout.routes.map(route => [route.id, route.end.y]));
  const beside = linesInto(map, edge.to).sort((a, b) => end.get(lineId(a))! - end.get(lineId(b))! || (lineId(a) < lineId(b) ? -1 : 1));
  const next = beside[beside.findIndex(item => lineId(item) === spot.id) + move(key)];
  return next && move(key) ? { kind: 'line', id: lineId(next) } : null;
}
const move = (key: string) => key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
