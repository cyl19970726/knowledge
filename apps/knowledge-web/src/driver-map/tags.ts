// Places the small labels: a loop's label in the free space inside it, the others on their own line or just beside it, as far from everything else as possible.
import type { Layout } from './layout.ts';
import type { Point } from './route.ts';

/** ring: the lines form a closed loop, in order, so look for space inside it first. beside: the label must not cover its line. */
export type Tag = { key: string; lines: string[]; w: number; h: number; ring?: boolean; beside?: boolean };
type Rect = { x: number; y: number; w: number; h: number };

export function placeTags(layout: Layout, tags: Tag[]): Map<string, Point> {
  const taken: Rect[] = [], spots = new Map<string, Point>(), drawn = new Set(layout.lines.filter(line => line.drawn).map(line => line.id));
  const routes = layout.routes.filter(route => drawn.has(route.id));
  const apart = (at: Point, tag: Tag) => Math.min(...[...layout.boxes.values(), ...taken].map(box =>
    Math.max(Math.abs(box.x + box.w / 2 - at.x) - (box.w + tag.w) / 2, Math.abs(box.y + box.h / 2 - at.y) - (box.h + tag.h) / 2)));
  const covers = (at: Point, tag: Tag, margin: number, own: boolean) => routes.filter(route => (own || !tag.lines.includes(route.id))
    && route.points.some(p => Math.abs(p.x - at.x) < tag.w / 2 + margin && Math.abs(p.y - at.y) < tag.h / 2 + margin)).length;

  for (const tag of tags) {
    const best = (tag.ring && insideRing(tag)) || (tag.beside && besideLine(tag)) || onLine(tag);
    if (!best) continue;
    spots.set(tag.key, best);
    taken.push({ x: best.x - tag.w / 2, y: best.y - tag.h / 2, w: tag.w, h: tag.h });
  }
  return spots;

  function insideRing(tag: Tag): Point | null {
    const ring = tag.lines.flatMap(id => routes.find(route => route.id === id)?.points ?? []), xs = ring.map(p => p.x), ys = ring.map(p => p.y);
    const centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    let best: Point | null = null, nearest = Infinity;
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += 6) for (let x = Math.min(...xs); x <= Math.max(...xs); x += 6) {
      const at = { x, y }, far = Math.hypot(x - centre.x, y - centre.y);
      if (far < nearest && encloses(ring, at) && apart(at, tag) >= 5 && covers(at, tag, 9, true) === 0) { best = at; nearest = far; }
    }
    return best;
  }
  function besideLine(tag: Tag): Point | null {
    let best: Point | null = null, most = -Infinity;
    for (const route of routes) if (tag.lines.includes(route.id)) route.points.forEach((point, i, points) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)], size = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (a.y - b.y) / size, ny = (b.x - a.x) / size;
      const off = Math.abs(nx) * tag.w / 2 + Math.abs(ny) * tag.h / 2 + 10;
      for (const side of [1, -1]) {
        const at = { x: point.x + side * nx * off, y: point.y + side * ny * off }, free = Math.min(24, apart(at, tag));
        if (at.x < tag.w / 2 || at.x > layout.width - tag.w / 2 || at.y < tag.h / 2 || at.y > layout.height - tag.h / 2) continue;
        // On its own line is worst, then on a box, then near another line. Otherwise the middle of the line.
        const score = Math.min(0, free) * 20 + free - covers(at, tag, 3, true) * 400 - covers(at, tag, 16, false) * 30 - covers(at, tag, 40, false) * 8 - Math.abs(i / points.length - 0.5) * 12;
        if (score > most + 1e-6) { most = score; best = at; }
      }
    });
    return best;
  }
  function onLine(tag: Tag): Point | null {
    let best: Point | null = null, most = -Infinity;
    for (const route of routes) if (tag.lines.includes(route.id)) for (const point of route.points.slice(3, -5)) {
      const at = { x: Math.min(Math.max(point.x, tag.w / 2 + 4), layout.width - tag.w / 2 - 4), y: point.y }, free = Math.min(24, apart(at, tag));
      // Lose points for touching a box or covering another line.
      const score = Math.min(0, free) * 10 + free - covers(at, tag, 9, false) * 30;
      if (score > most + 1e-6) { most = score; best = at; }
    }
    return best;
  }
}
function encloses(ring: Point[], at: Point): boolean {
  let inside = false;
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; if ((a.y > at.y) !== (b.y > at.y) && at.x < (b.x - a.x) * (at.y - a.y) / (b.y - a.y) + a.x) inside = !inside; });
  return inside;
}
