import type { DriverMap, MapEdge, MapNode } from '@commerce/knowledge-contracts/v2';
import { useState, type CSSProperties } from 'react';
import { ClaimRow, LoopRing, outTitle, SinceThen, Verdict, verdictThen, type OpenPage, type OpenThing } from './DetailPanel.tsx';
import { lineId } from './layout.ts';
import { LeftOut, Legend } from './MapCanvas.tsx';
import { stopsOf } from './past.ts';
import type { Picked } from './picked.ts';
import { Sheet } from './Sheet.tsx';
import { AskGlyph, COLOUR, dashOf, Head, widthOf } from './stroke.tsx';
import type { MapData } from './types.ts';
import { asksOf, claimOf, linesInto, linesOnto, linesOut, loopsWith, momentWord, nameIn, questionOf, sentenceOf, topicOf, unasked, unsaid, wayTo } from './words.ts';

type Props = { data: MapData; map: DriverMap; trail: string[]; onTrail: (trail: string[]) => void; onPick: (picked: Picked) => void; onPage: OpenPage; onThing: OpenThing };

/** Phones do not get the whole map: one node at a time with its drivers listed below, each line still drawn. Tapping goes one step further back. */
export function PhoneMap({ data, map, trail, onTrail, onPick, onPage, onThing }: Props) {
  const topic = topicOf(map), latest = data.now, steps = trail.filter(id => map.nodes.some(node => node.id === id));
  const focus = map.nodes.find(node => node.id === steps.at(-1)) ?? topic, before = steps.length > 1 ? steps.at(-2)! : topic.id;
  const lines = linesOnto(map, focus.id), asks = asksOf(map, focus.id), onward = linesOut(map, focus.id);
  const pitch = Math.min(22, 92 / Math.max(1, lines.length)), gutter = pitch * lines.length + 8, lane = (index: number) => gutter - 6 - (index + 0.5) * pitch;
  const [legend, setLegend] = useState(false), unknown = map.nodes.filter(node => node.kind === 'unknown'), towards = new Set(unknown.flatMap(node => wayTo(map, node.near!)));
  return <div className="dm-phone">
    {(focus === topic || map !== latest) && <div className="dm-phone-bar">
      {map !== latest && <p className="dm-then">{momentWord(map.asOf, stopsOf(latest))}以为的</p>}
      {focus === topic && unknown.length > 0 && <button type="button" className="dm-ask-card" data-focus={unknown.length > 1 ? 'asks' : `node:${unknown[0].id}`} onClick={() => onPick(unknown.length > 1 ? { kind: 'asks' } : { kind: 'node', id: unknown[0].id })}><AskGlyph /><span>没人查过{unknown.length > 1 ? `的有 ${unknown.length} 处` : `：${unknown[0].name}`}</span></button>}
      <button type="button" className="dm-legend-go" onClick={() => setLegend(true)}>图例</button>
    </div>}
    {legend && <Sheet label="图例" onClose={() => setLegend(false)}><h2>图例</h2><Legend maps={[map]} /></Sheet>}
    {focus !== topic && <button type="button" className="dm-back" onClick={() => onTrail(steps.slice(0, -1))}><i aria-hidden="true">‹</i>{nameIn(map, before)}</button>}
    <h2 className="dm-focus" data-topic={focus === topic || undefined}>{focus.name}{focus.pageRef ? <button type="button" onClick={() => onPage(focus.pageRef!)} aria-label={`打开「${focus.name}」这张页`}>打开页</button> : focus.kind === 'thing' && <button type="button" data-focus={`thing:${focus.id}`} onClick={() => onThing(focus.id)} aria-label={`看「${focus.name}」靠什么`}>看靠什么</button>}</h2>
    {lines.length > 0 && <>
      <svg className="dm-heads" width={gutter} height={26} viewBox={`0 0 ${gutter} 26`} aria-hidden="true">{lines.map((edge, i) => <g key={lineId(edge)}>
        <path d={`M${lane(i)} ${edge.direction === 'pushes' ? 14 : 3}V26`} stroke={COLOUR[edge.direction]} strokeWidth={widthOf(edge)} strokeDasharray={dashOf(edge)} /><Head look={edge} end={{ x: lane(i), y: 0 }} enters="bottom" /></g>)}</svg>
      <ul className="dm-lanes" style={{ '--gutter': `${gutter}px` } as CSSProperties}>{lines.map((edge, i) => <li key={lineId(edge)}>
        <span aria-hidden="true">{lines.slice(i + 1).map((other, j) => <i key={lineId(other)} className="dm-pass" style={rail(other, lane(i + 1 + j))} />)}<i className="dm-turn" style={{ ...rail(edge, lane(i)), width: gutter - lane(i) + widthOf(edge) / 2 }} /></span>
        <LaneCard {...{ data, map, edge, onPick }} again={steps.includes(edge.from) || edge.from === topic.id} asked={towards.has(edge.from)} onFurther={() => onTrail([...steps, edge.from])} />
      </li>)}</ul>
    </>}
    {asks.map(node => <button key={node.id} type="button" className="dm-ask-card" data-focus={`node:${node.id}`} onClick={() => onPick({ kind: 'node', id: node.id })}><AskGlyph /><span><strong>{node.name}</strong>{questionOf(data, node)?.why ?? unasked(data)}</span>{node.changed && <b className="dm-new">变</b>}</button>)}
    {focus !== topic && onward.length > 0 && <section className="dm-section"><h3>{outTitle(onward)}</h3><ul className="dm-rows">{onward.map(edge => <ClaimRow key={lineId(edge)} label="to" {...{ data, map, edge, onPick }} />)}</ul></section>}
    {focus === topic && <p className="dm-verdict">{map === latest ? <Verdict map={map} /> : verdictThen(map, latest)}</p>}
    {focus === topic && map !== latest && <SinceThen {...{ data, map, latest, onPick }} />}
    {focus === topic && map.loops.map((_, index) => <button key={index} type="button" className="dm-ring-card" data-focus={`loop:${index}`} onClick={() => onPick({ kind: 'loop', id: String(index) })}><strong>自己推自己</strong><LoopRing map={map} index={index} /></button>)}
    {focus === topic && map.hidden + map.underReview > 0 && <LeftOut {...{ map, onPick }} picked={null} past={map !== latest} />}
  </div>;
}
function LaneCard({ data, map, edge, again, asked, onPick, onFurther }: { data: MapData; map: DriverMap; edge: MapEdge; again: boolean; /** Behind it is something nobody has looked into. */ asked: boolean; onPick: (picked: Picked) => void; onFurther: () => void }) {
  const node: MapNode = map.nodes.find(item => item.id === edge.from)!, topicId = topicOf(map).id, claim = claimOf(data, edge.claim), behind = linesInto(map, node.id).length + asksOf(map, node.id).length;
  return <div className="dm-card">
    <button type="button" className="dm-say" data-focus={`line:${lineId(edge)}`} aria-label={sentenceOf(map, edge, claim, unsaid(data))} onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>
      <strong>{nameIn(map, node.id)}{edge.changed && <b className="dm-new">变</b>}{loopsWith(map, edge).length > 0 && <em>圈里</em>}</strong>{edge.what && <span className="dm-what">{edge.to === topicId ? '' : `${nameIn(map, edge.to)}：`}{edge.what}</span>}{claim?.text ?? unsaid(data)}</button>
    {again ? <span className="dm-again">绕回来了</span> : behind > 0 && <button type="button" className="dm-further" data-focus={`further:${node.id}`} aria-label={`往后看，谁在推${nameIn(map, node.id)}${asked ? '，后面有没人查过的' : ''}`} onClick={onFurther}>{asked && <b aria-hidden="true">?</b>}{behind}<i aria-hidden="true">›</i></button>}
  </div>;
}
function rail(edge: MapEdge, x: number): CSSProperties {
  const width = widthOf(edge);
  return { left: x - width / 2, borderWidth: width, borderColor: COLOUR[edge.direction], borderStyle: edge.direction === 'moves_together' ? 'double' : dashOf(edge) ? 'dashed' : 'solid' };
}
