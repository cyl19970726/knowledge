// The approach that was not kept, here only for comparison: lines pull like springs, boxes in a column push apart, and it settles by itself.
// Columns, box sizes, spacing, line drawing and crossing counts are shared with the kept layout, so the comparison is fair.
import type { DriverMap } from '@commerce/knowledge-contracts/v2';
import { finish, seatsFor, settle, type Layout, type Size } from '../src/driver-map/layout.ts';

export function springLayout(map: DriverMap, size: Size, frames: DriverMap[] = [map]): Layout {
  const seats = seatsFor(map, size, frames), boxes = seats.items.flat();
  seats.items.forEach(column => column.forEach((box, i) => { box.y = (i + 0.5) / column.length * size.height; }));
  const at = new Map(boxes.map(box => [box.id, box])), stops = seats.lines.map(line => [line.from, ...seats.gates.get(line.id) ?? [], line.to].map(id => at.get(id)!));
  const STEPS = 600;
  for (let step = 0; step < STEPS; step += 1) {
    const force = new Map(boxes.map(box => [box.id, 0])), heat = 1 - step / STEPS;
    const push = (id: string, value: number) => force.set(id, force.get(id)! + value);
    seats.lines.forEach((line, i) => stops[i].slice(1).forEach((b, j) => {
      const a = stops[i][j], rest = a.layer === b.layer ? 90 : 0, away = b.y - a.y, pull = 0.04 * line.weight * (Math.abs(away) - rest) * Math.sign(away || 1);
      push(a.id, pull); push(b.id, -pull);
    }));
    for (const column of seats.items) column.forEach((a, i) => column.slice(i + 1).forEach(b => {
      const away = b.y - a.y || 0.5, shove = Math.min(40, 9000 / (away * away)) * Math.sign(away);
      push(a.id, -shove); push(b.id, shove);
    }));
    for (const box of boxes) box.y = Math.min(size.height - box.h / 2, Math.max(box.h / 2, box.y + Math.max(-30, Math.min(30, force.get(box.id)!)) * heat));
  }
  // Take only the resulting order and apply the same spacing, so the lengths can be compared.
  const order = seats.items.map(column => [...column].sort((a, b) => a.y - b.y || (a.id < b.id ? -1 : 1)).map(box => box.id));
  return finish(seats, settle(seats, order));
}
