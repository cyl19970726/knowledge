// How a line looks, all in one place: colour and end say push or hold back, an open end says one merely came before the other, thickness says impact, a dash says not yet confirmed.
import type { Claim, MapEdge, Weight } from '@commerce/knowledge-contracts/v2';
import type { ReactNode } from 'react';
import { Flag, Hash, MessageCircle, Split } from 'lucide-react';
import type { Point, Side } from './route.ts';

export const INK = '#1b2230', RED = '#c0301b', SLATE = '#4a5a70';
export const COLOUR: Record<MapEdge['direction'], string> = { pushes: INK, holds_back: RED, moves_together: SLATE, comes_before: INK };
const WIDTH: Record<Weight, number> = { 1: 2, 2: 4.5, 3: 8 };
export type Look = Pick<MapEdge, 'direction' | 'weight' | 'solid'>;
export const widthOf = (look: Look) => look.direction === 'comes_before' ? 2.5 : look.direction === 'moves_together' ? 6 : WIDTH[look.weight];
export const dashOf = (look: Look) => look.solid || look.direction === 'comes_before' ? undefined : `${4 + widthOf(look) * 1.6} ${4 + widthOf(look) * 1.1}`;

/** The line stops where the arrowhead starts. */
const headLength = (look: Look) => look.direction === 'pushes' ? 9 + widthOf(look) * 1.5 : 0;
const INWARD: Record<Side, [number, number]> = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] };

export function Head({ look, end, enters }: { look: Look; end: Point; enters: Side }) {
  const [dx, dy] = INWARD[enters], width = widthOf(look), back = headLength(look), half = 5 + width * 0.95;
  const place = (along: number, across: number) => `${(end.x + dx * along - dy * across).toFixed(1)} ${(end.y + dy * along + dx * across).toFixed(1)}`;
  if (look.direction === 'pushes') return <path d={`M${place(0, 0)}L${place(-back, half)}L${place(-back, -half)}Z`} fill={INK} />;
  if (look.direction === 'holds_back') return <path d={`M${place(-3.5, 5.5 + width * 0.6)}L${place(-3.5, -5.5 - width * 0.6)}`} stroke={RED} strokeWidth={5} strokeLinecap="round" fill="none" />;
  if (look.direction === 'comes_before') return <path d={`M${place(-12, 9)}L${place(-1.5, 0)}L${place(-12, -9)}`} stroke={INK} strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  return null;
}
/** Cuts the part covered by the arrowhead off the end of the line. */
function trimmed(points: Point[], look: Look): Point[] {
  let left = headLength(look) * 0.85;
  const kept = [...points];
  while (left > 0 && kept.length > 1) {
    const end = kept.pop()!, before = kept.at(-1)!, size = Math.hypot(end.x - before.x, end.y - before.y);
    if (size > left) { kept.push({ x: end.x + (before.x - end.x) * left / size, y: end.y + (before.y - end.y) * left / size }); break; }
    left -= size;
  }
  return kept;
}
/** Fits the dashes to the length, at least two of them, so both ends finish on ink and look connected. */
function fittedDash(points: Point[], look: Look): string | undefined {
  const dash = dashOf(look)?.split(' ').map(Number);
  if (!dash) return undefined;
  const length = points.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - points[i].x, point.y - points[i].y), 0), [solid, gap] = dash;
  const scale = length / (Math.max(2, Math.round((length + gap) / (solid + gap))) * (solid + gap) - gap);
  return `${(solid * scale).toFixed(2)} ${(gap * scale).toFixed(2)}`;
}
export function Stroke({ points, look }: { points: Point[]; look: Look }) {
  const kept = trimmed(points, look), d = kept.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join('');
  const line = <path d={d} fill="none" stroke={COLOUR[look.direction]} strokeWidth={widthOf(look)} strokeDasharray={fittedDash(kept, look)} strokeLinejoin="round" />;
  return look.direction === 'moves_together' ? <>{line}<path d={d} fill="none" stroke="var(--dm-map)" strokeWidth={2.5} /></> : line;
}
/** The short sample in the legend and lists, drawn exactly like the map. */
export function LineGlyph({ look, band = false, width = 46 }: { look: Look; band?: boolean; width?: number }) {
  const start = { x: 3, y: 15 }, end = { x: width - 3, y: 15 };
  return <svg className="dm-glyph" width={width} height={30} viewBox={`0 0 ${width} 30`} aria-hidden="true">
    {band && <path d={`M10 15H${width - 10}`} stroke="var(--dm-loop)" strokeWidth={24} strokeLinecap="round" />}
    <Stroke points={[start, end]} look={look} /><Head look={look} end={end} enters="left" />
  </svg>;
}
export function AskGlyph(): ReactNode {
  return <svg className="dm-glyph" width={46} height={30} viewBox="0 0 46 30" aria-hidden="true"><rect x={7} y={4} width={32} height={22} rx={11} fill="none" stroke={INK} strokeWidth={2} strokeDasharray="4.5 3.5" /><text x={23} y={20.5} textAnchor="middle" fontSize={15} fontWeight={700} fill={INK}>?</text></svg>;
}

export const KIND_WORD: Partial<Record<Claim['kind'], string>> = { explanation: '解释', forecast: '预测', number: '数字', view: '看法' };
const KIND_ICON = { explanation: Split, forecast: Flag, number: Hash, view: MessageCircle };
/** What sort of statement a sentence is. A line looks as it does on the map; a plain fact needs no sign. */
export function KindGlyph({ claim }: { claim: Claim | undefined }): ReactNode {
  if (claim?.drives) return <LineGlyph look={{ ...claim.drives, solid: claim.confidence !== 'low' && claim.confidence !== null }} />;
  const Icon = claim && claim.kind in KIND_ICON ? KIND_ICON[claim.kind as keyof typeof KIND_ICON] : null;
  return <span className="dm-glyph dm-kind-glyph" aria-hidden="true">{Icon && <i><Icon size={18} strokeWidth={2.4} /></i>}</span>;
}
