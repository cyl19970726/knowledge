// The drawings: causes and the places they reach, one thing with its neighbours, and a share to count. Where everything goes is worked out in figure.ts.
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Panel } from './because.ts';
import { aroundOf, cellsOf, shownOf, SIZE, thickOf, type Beside, type Drawn, type End, type Path, type Row } from './figure.ts';
import { DOES, DOES_TO, wholeName } from './words.ts';

/** `BOARD` is how high the drawing board is. However low the window, a drawing may be as high as `FLOOR`, which is four places. `UNDER` is what is said below it. */
const BOARD = 440, FLOOR = 340, UNDER = 70;
const topOf = (item: HTMLElement | null): number => { let top = 0; for (let at = item; at; at = at.offsetParent as HTMLElement | null) top += at.offsetTop; return top; };
/** How much room there is: how wide, and how high until the first screenful ends, less what stands `under` it, but `least` in any case. Before that is known, as much as on the drawing board. */
export function useRoom(first: number, least = FLOOR, under = UNDER): [RefObject<HTMLDivElement | null>, number, number] {
  const box = useRef<HTMLDivElement>(null), [{ width, high }, setRoom] = useState({ width: first, high: BOARD });
  useLayoutEffect(() => {
    const item = box.current!, stage = item.closest<HTMLElement>('.stage');
    const measure = () => { const width = item.clientWidth, high = Math.max(least, (stage?.clientHeight ?? 0) + topOf(stage) - topOf(item) - under); if (width) setRoom(now => now.width === width && now.high === high ? now : { width, high }); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watching = new ResizeObserver(measure);
    watching.observe(item);
    if (stage) watching.observe(stage);
    // What stands above it moves it down when it grows.
    for (let above = item.previousElementSibling; above; above = above.previousElementSibling) watching.observe(above);
    return () => watching.disconnect();
  }, [least, under]);
  return [box, width, high];
}
type Picking = { onThing: (id: string, name: string) => void; onLine: (key: string) => void; picked: string | null };
export const pickedOf = (panel: Panel | null): string | null => panel?.kind === 'claim' ? panel.id : null;
const pressing = (act: () => void) => ({ role: 'button', tabIndex: 0, onClick: act, onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); act(); } } });
const at = (left: number, top: number, width: number, height: number): CSSProperties => ({ left, top, width, height });
export const Lines = ({ of, line }: { of: string[]; line: number }) => <>{of.map((text, i) => <span key={i} className="line" style={{ height: line, lineHeight: `${line}px` }}>{text}</span>)}</>;
/** Under a name that several places share, the one that only this place has. */
const Own = ({ of }: { of: string[] }) => of.length > 0 && <span className="own"><Lines of={of} line={SIZE.whatLine} /></span>;

/** What a line ends in says what it does: a bar holds back, a head pushes, heads at both ends move together, and a ring only came before. */
function Ending({ x, y, direction, tall = 19 }: { x: number; y: number; direction: Drawn['direction']; tall?: number }) {
  if (direction === 'holds_back') return <path className="bar" d={`M${x + 3} ${y - tall}V${y + tall}`} />;
  if (direction === 'comes_before') return <circle className="hollow" cx={x} cy={y} r={5} />;
  return <path className="tip" d={`M${x - 7} ${y - 8}L${x + 6} ${y}L${x - 7} ${y + 8}Z`} />;
}
export function Stroke({ path, d, end, start, y, from, tall, label, picked, onLine }: { path: Pick<Path, 'key' | 'direction' | 'contested' | 'thick'> & { /** No source says this step outright. */ inferred?: boolean }; d: string; start: number; end: number; y: number; from: number; /** How far a bar reaches to either side. */ tall?: number; label: string; picked: boolean; onLine: (key: string) => void }) {
  return <g className="stroke" data-direction={path.direction} data-contested={path.contested || undefined} data-inferred={path.inferred || undefined} data-picked={picked || undefined} aria-label={label} {...pressing(() => onLine(path.key))}>
    <path className="reach" d={d} /><path className="run" d={d} strokeWidth={picked ? 6 : path.thick} />
    {path.direction === 'moves_together' && <path className="tip" d={`M${start + 8} ${from - 8}L${start - 5} ${from}L${start + 8} ${from + 8}Z`} />}<Ending x={end} y={y} direction={path.direction} tall={tall} />
  </g>;
}

/** Causes on the left, places on the right. What stands below is told which lines there was no room for. */
export function Fork({ lines, onThing, onLine, picked, label, children }: { lines: Drawn[]; label: string; children: (rest: string[]) => ReactNode } & Picking) {
  const [box, width, high] = useRoom(448), { fork: { height, cause, start, end, place, causes, places, paths }, drawn, rest } = shownOf(lines, width, high), mid = (start + end) / 2, lineOf = (key: string) => drawn.find(line => line.key === key)!;
  return <><div className="drawing" ref={box} style={{ height }}>
    {places.filter(at => picked !== null && drawn.some(line => line.key === picked && line.to.id === at.id)).map(spot => <div key={spot.id} className="spot" style={at(place - 10, spot.top - 7, width - place + 10, spot.height + 14)} />)}
    <svg role="group" aria-label={label} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>{paths.map(path => { const line = lineOf(path.key); return <Stroke key={path.key} {...{ path, start, end, onLine }} y={path.to} from={path.from} picked={picked === path.key}
      d={path.from === path.to ? `M${start} ${path.from}H${end}` : `M${start} ${path.from}C${mid + 6} ${path.from} ${mid - 6} ${path.to} ${end} ${path.to}`} label={`${line.from.name}，${DOES_TO[line.direction]}${wholeName(line.to)}`} />; })}</svg>
    {causes.map(({ id, name, lines: text, top, height: high }) => <button key={id} type="button" className="cause" aria-label={name} style={at(0, top, cause, high)} onClick={() => onThing(id, name)}><Lines of={text} line={SIZE.causeLine} /></button>)}
    {places.map(({ id, lines: text, own, says, then, text: from, top, height: high, ...end }) => { const name = wholeName(end); return <div key={id} className="place" style={at(place, from, width - place, high - from + top)}>
      <button type="button" className="name" aria-label={name} onClick={() => onThing(id, name)}><Lines of={text} line={SIZE.nameLine} /><Own of={own} /></button>
      {says.map(say => <button key={say.key} type="button" className="what" onClick={() => onLine(say.key)}><Lines of={say.lines} line={SIZE.whatLine} />{say.contested && <b className="line" style={{ height: SIZE.whatLine, lineHeight: `${SIZE.whatLine}px` }}>有人不同意</b>}</button>)}
      {then.length > 0 && <button type="button" className="what" onClick={() => onThing(id, name)}><Lines of={then} line={SIZE.whatLine} /></button>}
    </div>; })}
  </div>
    {children(rest.map(line => line.key))}</>;
}

/** One thing in the middle, whatever it is. */
export function Around({ it, into, out, onThing, onLine, picked }: { it: Pick<End, 'name' | 'called'>; into: Drawn[]; out: Beside[] } & Picking) {
  const [box, width] = useRoom(1160), name = wholeName(it), { height, left, box: middle, right, into: ins, out: outs } = aroundOf(it, into, out, width);
  const word = (x: number, end: number, y: number, text: string, held: boolean): ReactNode => <span className="does" data-held={held || undefined} style={at(x, y - 34, end - x, 24)}>{text}</span>;
  const inStart = left + 12, inEnd = middle.x - 14, outStart = middle.x + middle.width, outEnd = right - 22;
  const side = (row: Row, x: number, wide: number, align: 'left' | 'right') => <button key={`${row.end.id}${row.line?.key ?? ''}`} type="button" className="beside" aria-label={wholeName(row.end)} data-align={align} style={at(x, row.y - row.height / 2, wide, row.height)} onClick={() => onThing(row.end.id, wholeName(row.end))}><Lines of={row.lines} line={34} /><Own of={row.own} /></button>;
  return <div className="drawing" ref={box} style={{ height }}>
    <svg role="group" aria-label={`${name}连着谁`} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      {ins.map(({ line, y }) => <Stroke key={line!.key} path={{ ...line!, thick: Math.max(3, thickOf(line!.by)) }} start={inStart} end={inEnd} y={y} from={y} d={`M${inStart} ${y}H${inEnd}`} picked={picked === line!.key} label={`${line!.from.name}，${DOES_TO[line!.direction]}${name}`} onLine={onLine} />)}
      {outs.map(({ line, end, y }) => line ? <Stroke key={line.key} path={{ ...line, thick: Math.max(3, thickOf(line.by)) }} start={outStart} end={outEnd} y={y} from={y} d={`M${outStart} ${y}H${outEnd}`} picked={picked === line.key} label={`${name}，${DOES_TO[line.direction]}${wholeName(end)}`} onLine={onLine} />
        : <g key={end.id} className="one-of"><path d={`M${outStart} ${y}H${outEnd}`} /><circle cx={outEnd + 3} cy={y} r={7} /></g>)}
    </svg>
    {ins.map(row => <span key={row.line!.key}>{word(inStart, inEnd, row.y, DOES[row.line!.direction], row.line!.direction === 'holds_back')}{side(row, 0, left, 'right')}</span>)}
    <div className="middle" style={at(middle.x, middle.top, middle.width, middle.height)}><Lines of={middle.lines} line={48} /><Own of={middle.own} /></div>
    {outs.map(row => <span key={`${row.end.id}${row.line?.key ?? ''}`}>{word(outStart, outEnd, row.y, row.line ? DOES_TO[row.line.direction] : '是其中一处', row.line?.direction === 'holds_back')}{side(row, right, Math.max(72, width - right), 'left')}</span>)}
  </div>;
}

/** A share as cells to count. */
export function Cells({ percent, held, label }: { percent: number; held: boolean; label: string }) {
  const { cells, full, across } = cellsOf(percent);
  return <div className="cells" role="img" aria-label={label} data-held={held || undefined} style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 44px))`, maxWidth: 57 * across - 13 }}>{Array.from({ length: cells }, (_, i) => <i key={i} data-full={i < full || undefined} />)}</div>;
}
