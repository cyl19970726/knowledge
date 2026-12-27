import type { DriverMap, MapEdge } from '@commerce/knowledge-contracts/v2';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { besideId, labelOf, layoutMap, lineId, whatOf, type Layout, type Size } from './layout.ts';
import { sinceThen } from './past.ts';
import type { Picked } from './picked.ts';
import { AskGlyph, Head, INK, LineGlyph, Stroke, widthOf } from './stroke.tsx';
import { placeTags, type Tag } from './tags.ts';
import type { MapData } from './types.ts';
import { step, type Spot } from './walk.ts';
import { claimOf, LAYER, loopEdges, nameIn, nodeSentence, sentenceOf, topicOf, unsaid, wordsIn } from './words.ts';

type Props = { data: MapData; map: DriverMap; picked: Picked; onPick: (picked: Picked) => void; /** The room is being resized by hand: keep the layout until it is let go. */ still?: boolean; /** The room below the headings, when there is no browser to measure it. */ initialSize?: Size };
const SINCE = { wrong: '看错了', moved: '后来变了', review: '在重看', gone: '后来不算了' } as const;

/** The column headings above the map, as tall as the offsets in driver-map.css. */
const HEAD = 44;
/** Which lines stay bright for a selection. null means all of them. */
export function litLines(map: DriverMap, picked: Picked): Set<string> | null {
  if (picked === null) return null;
  if (!('id' in picked)) return picked.kind !== 'changes' ? null : new Set([...map.edges.filter(edge => edge.changed).map(edge => lineId(edge)), ...map.nodes.filter(node => node.changed && node.kind === 'unknown').map(node => besideId(node.id))]);
  if (picked.kind === 'line') return new Set([picked.id]);
  if (picked.kind === 'loop') return new Set(map.loops[Number(picked.id)] ? loopEdges(map, Number(picked.id)).map(edge => lineId(edge)) : []);
  return new Set([...map.edges.filter(edge => edge.from === picked.id || edge.to === picked.id).map(edge => lineId(edge)),
    ...map.nodes.filter(node => node.near !== null && (node.id === picked.id || node.near === picked.id)).map(node => besideId(node.id))]);
}

export function MapCanvas({ data, map, picked, onPick, still = false, initialSize }: Props) {
  const room = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(initialSize ?? null);
  useLayoutEffect(() => {
    const element = room.current;
    if (!element || still) return;
    const read = () => setSize(before => {
      const next = { width: element.clientWidth, height: element.clientHeight - HEAD };
      return before?.width === next.width && before.height === next.height ? before : next;
    });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [still]);
  const latest = data.now;
  // When the map has to scroll sideways, start at the topic.
  useLayoutEffect(() => { const element = room.current; if (element) element.scrollLeft = element.scrollWidth; }, [size]);
  const layout = useMemo(() => {
    if (!size || size.width < 1) return null;
    // Columns fit the current map and the one in view, so they only move for a date with a wider box in it.
    const frames = [latest, map], now = layoutMap(latest, size, { frames });
    return map === latest ? now : layoutMap(map, size, { frames, near: now });
  }, [data, latest, map, size]);

  const [spot, setSpot] = useState<Spot>({ kind: 'node', id: topicOf(map).id });
  const [shown, setShown] = useState<string | null>(null);
  const here = spot.kind === 'node' ? map.nodes.some(node => node.id === spot.id) : map.edges.some(edge => lineId(edge) === spot.id);
  const current: Spot = here ? spot : { kind: 'node', id: topicOf(map).id };
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    stage.current?.querySelector<HTMLElement>(`[data-spot="${CSS.escape(`${current.kind}:${current.id}`)}"]`)?.focus();
  });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { if (picked) { event.preventDefault(); onPick(null); } return; }
    if (!layout || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!/^(Arrow(Left|Right|Up|Down)|Home)$/.test(event.key)) return;
    event.preventDefault();
    const next = step(map, layout, current, event.key);
    if (next) { moved.current = true; setSpot(next); }
  };

  return <div className="dm-canvas" data-past={map !== latest || undefined}>
    <div className="dm-room" ref={room}>
      {layout && <Stage key={latest.question.id} {...{ data, map, layout, picked, onPick, current, shown, setShown, setSpot }} stageRef={stage} onKeyDown={onKeyDown} />}
    </div>
    {[latest, map].some(item => item.hidden + item.underReview > 0) && <LeftOut {...{ map, picked, onPick }} past={map !== latest} />}
    <Legend maps={[latest, map]} />
  </div>;
}

type StageProps = Props & { layout: Layout; current: Spot; shown: string | null; setShown: (id: string | null) => void; setSpot: (spot: Spot) => void;
  stageRef: RefObject<HTMLDivElement | null>; onKeyDown: (event: KeyboardEvent) => void };
function Stage({ data, map, layout, picked, onPick, current, shown, setShown, setSpot, stageRef, onKeyDown }: StageProps) {
  const latest = data.now, edges = new Map(map.edges.map(edge => [lineId(edge), edge]));
  const routes = new Map(layout.routes.map(route => [route.id, route])), lit = litLines(map, picked);
  const since = useMemo(() => map === latest ? [] : sinceThen(map, latest, data).filter(item => item.kind !== 'unseen'), [data, latest, map]);
  const loopLines = map.loops.map((_, index) => loopEdges(map, index).map(edge => lineId(edge)));
  const spots = useMemo(() => {
    const tags: Tag[] = map.loops.map((_, index) => ({ key: `loop:${index}`, lines: loopLines[index], w: map.loops.length > 1 ? 118 : 104, h: 30, ring: true }));
    for (const item of since) tags.push({ key: `since:${lineId(item.then!)}`, lines: [lineId(item.then!)], w: item.kind === 'gone' ? 92 : 76, h: 26, beside: true });
    for (const edge of map.edges) if (edge.changed) tags.push({ key: `new:${lineId(edge)}`, lines: [lineId(edge)], w: 26, h: 26 });
    return placeTags(layout, tags);
  }, [layout, map, since]);
  const ends = picked?.kind === 'line' ? [edges.get(picked.id)?.from, edges.get(picked.id)?.to] : picked?.kind === 'node' ? [picked.id] : [];
  // Reading order: nearest to the topic first, then the heavier line.
  const layer = new Map(map.nodes.map(node => [node.id, node.layer]));
  const reading = [...map.edges].sort((a, b) => layer.get(a.to)! - layer.get(b.to)! || (a.to < b.to ? -1 : a.to > b.to ? 1 : b.weight - a.weight));
  const place = (id: string): CSSProperties => { const at = spots.get(id)!; return { left: at.x, top: at.y }; };
  const bubble = shown && edges.has(shown) ? { edge: edges.get(shown)!, at: routes.get(shown)!.mid } : null;

  return <div className="dm-stage" ref={stageRef} style={{ height: layout.height + HEAD, minWidth: layout.width }} role="group" aria-label={`谁在推着${topicOf(map).name}。左右方向键顺着线走，上下换旁边的。`} onKeyDown={onKeyDown}>
    {layout.columns.map(column => map.nodes.some(node => node.layer === column.layer) &&
      <div className="dm-column" key={column.layer} style={{ left: column.x, width: column.w }}>{LAYER[column.layer]}</div>)}
    <svg className="dm-lines" width={layout.width} height={layout.height}>
      <g aria-hidden="true">{[...new Set(loopLines.flat())].map(id => <path key={id} className="dm-band" data-dim={(lit !== null && !lit.has(id)) || undefined} d={routes.get(id)!.d} strokeWidth={widthOf(edges.get(id)!) + 17} />)}</g>
      {reading.map(edge => <LineOnMap key={lineId(edge)} {...{ edge, map, data }} route={routes.get(lineId(edge))!}
        dim={lit !== null && !lit.has(lineId(edge))} on={picked?.kind === 'line' && picked.id === lineId(edge)}
        tab={current.kind === 'line' && current.id === lineId(edge)}
        onPick={() => { setSpot({ kind: 'line', id: lineId(edge) }); onPick({ kind: 'line', id: lineId(edge) }); }} onSpot={() => setSpot({ kind: 'line', id: lineId(edge) })} onShow={setShown} />)}
    </svg>
    {map.nodes.map(node => { const box = layout.boxes.get(node.id)!, what = whatOf(map, node); return <button key={node.id} type="button" className={`dm-node dm-${node.kind}`} data-what={what !== null || undefined} data-spot={`node:${node.id}`}
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }} tabIndex={current.kind === 'node' && current.id === node.id ? 0 : -1}
      data-on={ends.includes(node.id) || undefined} aria-pressed={picked?.kind === 'node' && picked.id === node.id} aria-label={nodeSentence(map, node)} onFocus={() => setSpot({ kind: 'node', id: node.id })}
      onClick={() => { onPick(node.kind === 'topic' ? null : { kind: 'node', id: node.id }); }}>
      {node.kind === 'unknown' && <i aria-hidden="true">?</i>}<span>{wordsIn(labelOf(node)).map((word, i) => <Fragment key={i}>{i > 0 && <wbr />}{word}</Fragment>)}</span>{what && <small>{what}</small>}{node.changed && <b className="dm-new" aria-hidden="true">变</b>}
    </button>; })}
    {map.nodes.filter(node => node.near !== null).map(node => { const route = routes.get(besideId(node.id))!; return <i key={node.id} className="dm-socket" aria-hidden="true" style={{ left: route.end.x, top: route.end.y }}>?</i>; })}
    {map.edges.filter(edge => edge.changed && spots.has(`new:${lineId(edge)}`)).map(edge => <b key={lineId(edge)} className="dm-new dm-on-line" aria-hidden="true" style={place(`new:${lineId(edge)}`)}>变</b>)}
    {map.loops.map((loop, index) => spots.has(`loop:${index}`) && <button key={index} type="button" className="dm-loop-tag" data-focus={`loop:${index}`} style={place(`loop:${index}`)}
      aria-pressed={picked?.kind === 'loop' && picked.id === String(index)} aria-label={`自己推自己的圈：${loop.map(id => nameIn(map, id)).join('，推着')}，又推着${nameIn(map, loop[0])}`}
      onClick={() => onPick({ kind: 'loop', id: String(index) })}>自己推自己{map.loops.length > 1 ? ` ${index + 1}` : ''}</button>)}
    {since.map(item => spots.has(`since:${lineId(item.then!)}`) && <span key={lineId(item.then!)} className={`dm-since dm-since-${item.kind}`} style={place(`since:${lineId(item.then!)}`)} aria-hidden="true">{SINCE[item.kind as keyof typeof SINCE]}</span>)}
    {bubble && <p className="dm-bubble" aria-hidden="true" data-below={bubble.at.y < 90 || undefined} style={{ left: Math.min(Math.max(bubble.at.x, 128), layout.width - 128), top: bubble.at.y }}>{claimOf(data, bubble.edge.claim)?.text ?? unsaid(data)}</p>}
  </div>;
}

function LineOnMap({ edge, map, data, route, dim, on, tab, onPick, onSpot, onShow }: { edge: MapEdge; map: DriverMap; data: MapData; route: Layout['routes'][number];
  dim: boolean; on: boolean; tab: boolean; onPick: () => void; onSpot: () => void; onShow: (id: string | null) => void }) {
  return <g className="dm-line" role="button" tabIndex={tab ? 0 : -1} data-spot={`line:${lineId(edge)}`} data-dim={dim || undefined} data-on={on || undefined} data-new={edge.changed || undefined}
    aria-pressed={on} aria-label={sentenceOf(map, edge, claimOf(data, edge.claim), unsaid(data))} onClick={onPick}
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPick(); } }}
    onPointerEnter={() => onShow(lineId(edge))} onPointerLeave={() => onShow(null)} onFocus={() => { onShow(lineId(edge)); onSpot(); }} onBlur={() => onShow(null)}>
    <path className="dm-halo" d={route.d} strokeWidth={widthOf(edge) + 15} />
    <path className="dm-hit" d={route.d} strokeWidth={Math.max(20, widthOf(edge) + 12)} />
    <Stroke points={route.points} look={edge} /><Head look={edge} end={route.end} enters={route.enters} />
  </g>;
}

/** What the map leaves out and why, so nobody takes a missing line for nothing there. It keeps its place when the current map needs it, or the map would jump while dragging. */
export function LeftOut({ map, past, picked, onPick }: Pick<Props, 'map' | 'picked' | 'onPick'> & { /** Which ones were being reviewed back then is not kept, only how many. */ past: boolean }) {
  return <p className="dm-left-out">
    {map.hidden > 0 && <span>还有 {map.hidden} 个影响小的，没画</span>}
    {map.underReview > 0 && (past ? <span>那时有 {map.underReview} 条在重看，没画</span>
      : <button type="button" data-focus="review" aria-pressed={picked?.kind === 'review'} onClick={() => onPick(picked?.kind === 'review' ? null : { kind: 'review' })}>{map.underReview} 条在重看，先没画</button>)}
  </p>;
}
/** Lists only what the current map and the one in view contain, so it rarely changes, or moves the map, while dragging. */
export function Legend({ maps }: { maps: DriverMap[] }) {
  const has = (test: (edge: MapEdge) => boolean) => maps.some(map => map.edges.some(test)), solid = { solid: true, weight: 2 } as const;
  return <ul className="dm-legend" aria-label="图例">
    {has(edge => edge.direction === 'pushes') && <li><LineGlyph width={40} look={{ ...solid, direction: 'pushes' }} />推着</li>}
    {has(edge => edge.direction === 'holds_back') && <li><LineGlyph width={40} look={{ ...solid, direction: 'holds_back' }} />拦着</li>}
    {has(edge => edge.direction === 'moves_together') && <li><LineGlyph width={40} look={{ ...solid, direction: 'moves_together' }} />一起动</li>}
    {has(edge => edge.direction === 'moves_together' && !edge.solid) && <li><LineGlyph width={46} look={{ ...solid, direction: 'moves_together', solid: false }} />一起动，还没坐实</li>}
    {has(edge => edge.direction === 'comes_before') && <li><LineGlyph width={40} look={{ ...solid, direction: 'comes_before' }} />先后</li>}
    <li><svg className="dm-glyph" width={46} height={30} viewBox="0 0 46 30" aria-hidden="true"><path d="M4 8H42" stroke={INK} strokeWidth={2} /><path d="M4 20H42" stroke={INK} strokeWidth={8} /></svg>越粗影响越大</li>
    {has(edge => !edge.solid && edge.direction !== 'comes_before') && <li><LineGlyph width={40} look={{ direction: 'pushes', weight: 1, solid: false }} />还没坐实</li>}
    {maps.some(map => map.loops.length > 0) && <li><LineGlyph look={{ ...solid, direction: 'pushes' }} band />自己推自己</li>}
    {maps.some(map => map.nodes.some(node => node.kind === 'unknown')) && <li><AskGlyph />没人查过</li>}
  </ul>;
}
