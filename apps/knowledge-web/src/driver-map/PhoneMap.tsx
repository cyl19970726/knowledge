import type { DriverMap, MapEdge, MapNode } from '@commerce/knowledge-contracts/v2';
import type { CSSProperties } from 'react';
import { ClaimRow, LoopRing, outTitle, SinceThen, Verdict, verdictThen, type OpenPage } from './DetailPanel.tsx';
import { lineId } from './layout.ts';
import { stopsOf } from './past.ts';
import type { Picked } from './picked.ts';
import { AskGlyph, COLOUR, dashOf, Head, widthOf } from './stroke.tsx';
import type { HomeData } from './types.ts';
import { asksOf, claimOf, linesInto, linesOut, loopsWith, momentWord, nameIn, questionOf, sentenceOf, topicOf } from './words.ts';

type Props = { data: HomeData; map: DriverMap; trail: string[]; onTrail: (trail: string[]) => void; onPick: (picked: Picked) => void; onPage: OpenPage };

/** Phones do not get the whole map: one node at a time with its drivers listed below, each line still drawn. Tapping goes one step further back. */
export function PhoneMap({ data, map, trail, onTrail, onPick, onPage }: Props) {
  const topic = topicOf(map), latest = data.now, steps = trail.filter(id => map.nodes.some(node => node.id === id));
  const focus = map.nodes.find(node => node.id === steps.at(-1)) ?? topic, before = steps.length > 1 ? steps.at(-2)! : topic.id;
  const lines = linesInto(map, focus.id), asks = asksOf(map, focus.id), onward = linesOut(map, focus.id);
  const pitch = Math.min(22, 92 / Math.max(1, lines.length)), gutter = pitch * lines.length + 8, lane = (index: number) => gutter - 6 - (index + 0.5) * pitch;
  return <div className="dm-phone">
    {map !== latest && <p className="dm-then">{momentWord(map.asOf, stopsOf(latest))}以为的</p>}
    {focus !== topic && <button type="button" className="dm-back" onClick={() => onTrail(steps.slice(0, -1))}><i aria-hidden="true">‹</i>{nameIn(map, before)}</button>}
    <h2 className="dm-focus" data-topic={focus === topic || undefined}>{focus.name}{focus.pageRef && <button type="button" onClick={() => onPage(focus.pageRef!)} aria-label={`打开「${focus.name}」这张页`}>打开页</button>}</h2>
    {lines.length > 0 && <>
      <svg className="dm-heads" width={gutter} height={26} viewBox={`0 0 ${gutter} 26`} aria-hidden="true">{lines.map((edge, i) => <g key={lineId(edge)}>
        <path d={`M${lane(i)} ${edge.direction === 'pushes' ? 14 : 3}V26`} stroke={COLOUR[edge.direction]} strokeWidth={widthOf(edge)} strokeDasharray={dashOf(edge)} /><Head look={edge} end={{ x: lane(i), y: 0 }} enters="bottom" /></g>)}</svg>
      <ul className="dm-lanes" style={{ '--gutter': `${gutter}px` } as CSSProperties}>{lines.map((edge, i) => <li key={lineId(edge)}>
        <span aria-hidden="true">{lines.slice(i + 1).map((other, j) => <i key={lineId(other)} className="dm-pass" style={rail(other, lane(i + 1 + j))} />)}<i className="dm-turn" style={{ ...rail(edge, lane(i)), width: gutter - lane(i) + widthOf(edge) / 2 }} /></span>
        <LaneCard {...{ data, map, edge, onPick }} again={steps.includes(edge.from) || edge.from === topic.id} onFurther={() => onTrail([...steps, edge.from])} />
      </li>)}</ul>
    </>}
    {asks.map(node => <button key={node.id} type="button" className="dm-ask-card" onClick={() => onPick({ kind: 'node', id: node.id })}><AskGlyph /><span><strong>{node.name}</strong>{questionOf(data, node).why}</span>{node.changed && <b className="dm-new">变</b>}</button>)}
    {focus !== topic && onward.length > 0 && <section className="dm-section"><h3>{outTitle(onward)}</h3><ul className="dm-rows">{onward.map(edge => <ClaimRow key={lineId(edge)} label="to" {...{ data, map, edge, onPick }} />)}</ul></section>}
    {focus === topic && <p className="dm-verdict">{map === latest ? <Verdict map={map} /> : verdictThen(map, latest)}</p>}
    {focus === topic && map !== latest && <SinceThen {...{ data, map, latest, onPick }} />}
    {focus === topic && map.loops.map((_, index) => <button key={index} type="button" className="dm-ring-card" onClick={() => onPick({ kind: 'loop', id: String(index) })}><strong>自己推自己</strong><LoopRing map={map} index={index} /></button>)}
    {focus === topic && map.hidden + map.underReview > 0 && <p className="dm-left-out">
      {map.hidden > 0 && <span>还有 {map.hidden} 个影响小的，没画</span>}
      {map.underReview > 0 && <button type="button" onClick={() => onPick({ kind: 'review' })}>{map.underReview} 条在重看，先没画</button>}</p>}
  </div>;
}
function LaneCard({ data, map, edge, again, onPick, onFurther }: { data: HomeData; map: DriverMap; edge: MapEdge; again: boolean; onPick: (picked: Picked) => void; onFurther: () => void }) {
  const node: MapNode = map.nodes.find(item => item.id === edge.from)!, claim = claimOf(data, edge.claim), behind = linesInto(map, node.id).length + asksOf(map, node.id).length;
  return <div className="dm-card">
    <button type="button" className="dm-say" aria-label={sentenceOf(map, edge, claim)} onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>
      <strong>{node.name}{edge.changed && <b className="dm-new">变</b>}{loopsWith(map, edge).length > 0 && <em>圈里</em>}</strong>{claim.text}</button>
    {again ? <span className="dm-again">绕回来了</span> : behind > 0 && <button type="button" className="dm-further" aria-label={`往后看，谁在推${node.name}`} onClick={onFurther}>{behind}<i aria-hidden="true">›</i></button>}
  </div>;
}
function rail(edge: MapEdge, x: number): CSSProperties {
  const width = widthOf(edge);
  return { left: x - width / 2, borderWidth: width, borderColor: COLOUR[edge.direction], borderStyle: edge.direction === 'moves_together' ? 'double' : dashOf(edge) ? 'dashed' : 'solid' };
}
