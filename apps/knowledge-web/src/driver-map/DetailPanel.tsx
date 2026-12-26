import type { DriverMap, MapEdge, MapNode, Round } from '@commerce/knowledge-contracts/v2';
import type { ReactNode } from 'react';
import { lineId } from './layout.ts';
import { changeWord, sinceThen, type Since } from './past.ts';
import type { Picked } from './picked.ts';
import { Backing, Evidence, LineKind, QuestionDetail, type OpenSource } from './Evidence.tsx';
import { AskGlyph, KindGlyph, LineGlyph } from './stroke.tsx';
import type { HomeData, ReadSource, Ref } from './types.ts';
import { asksOf, claimOf, heaviest, linesInto, linesOut, loopEdges, loopsWith, maybeClaim, nameIn, questionOf, relationOf, topicOf, underReview } from './words.ts';

/** Opens a page, at a sentence if one is given: a sentence id, or the key of the claim it states. */
export type OpenPage = (page: Ref, said?: string) => void;
export type PanelProps = { readSource: ReadSource; data: HomeData; map: DriverMap; picked: Picked; onPick: (picked: Picked) => void; onPage: OpenPage; onSource: OpenSource };
type RowProps = { data: HomeData; map: DriverMap; onPick: (picked: Picked) => void };

export function DetailPanel(props: PanelProps) {
  const { data, map, picked } = props;
  const edge = picked?.kind === 'line' ? map.edges.find(item => lineId(item) === picked.id) : undefined;
  const node = picked?.kind === 'node' ? map.nodes.find(item => item.id === picked.id && item.kind !== 'topic') : undefined;
  if (edge) return <LineDetail {...props} edge={edge} />;
  if (node) return node.kind === 'unknown' ? <AskDetail {...props} node={node} /> : <NodeDetail {...props} node={node} />;
  if (picked?.kind === 'loop' && map.loops[Number(picked.id)]) return <LoopDetail {...props} index={Number(picked.id)} />;
  if (picked?.kind === 'changes') return <ChangesDetail {...props} round={data.rounds.at(-1)!} />;
  if (picked?.kind === 'review') return <ReviewDetail {...props} />;
  return <Overview {...props} />;
}

/** label: when the heading already names one end, show only the other. */
export function ClaimRow({ data, map, edge, label, onPick }: RowProps & { edge: MapEdge; label?: 'from' | 'to' }) {
  return <li><button type="button" className="dm-row" onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>
    <LineGlyph look={edge} band={loopsWith(map, edge).length > 0} />
    <span><strong>{label ? nameIn(map, edge[label]) : relationOf(map, edge)}</strong>{claimOf(data, edge.claim).text}</span>
    {edge.changed && <b className="dm-new">变</b>}
  </button></li>;
}
export function AskRow({ data, node, onPick }: Omit<RowProps, 'map'> & { node: MapNode }) {
  return <li><button type="button" className="dm-row" onClick={() => onPick({ kind: 'node', id: node.id })}>
    <AskGlyph /><span><strong>{node.name}</strong>{questionOf(data, node).why}</span>
    {node.changed && <b className="dm-new">变</b>}
  </button></li>;
}
function Rows({ title, children }: { title: string; children: ReactNode }) {
  return <section className="dm-section"><h3>{title}</h3><ul className="dm-rows">{children}</ul></section>;
}

/** Two sentences to read at a glance: what pushes hardest and what holds it back. */
export function Verdict({ map }: { map: DriverMap }) {
  const names = heaviest(map), held = linesInto(map, topicOf(map).id).filter(edge => edge.direction === 'holds_back').map(edge => nameIn(map, edge.from));
  return <>{names.length > 0 && <span>推得最重的是{names.join('、')}。</span>}{held.length > 0 && <span>{held.join('、')}在拦着。</span>}</>;
}
const held = (edges: MapEdge[]) => edges.some(edge => edge.direction === 'holds_back');
export const intoTitle = (edges: MapEdge[]) => held(edges) ? '谁在推它，谁在拦它' : '谁在推它';
export const outTitle = (edges: MapEdge[]) => !held(edges) ? '它推着谁' : edges.every(edge => edge.direction === 'holds_back') ? '它拦着谁' : '它推着谁，拦着谁';
export const verdictThen = (map: DriverMap, latest: DriverMap): string => {
  const was = heaviest(map).join('、'), is = heaviest(latest).join('、');
  return was === is ? `${was}，那时候就推得最重。` : `那时以为${was}推得最重，现在看是${is}。`;
};
function Overview({ data, map, onPick }: PanelProps) {
  const latest = data.now, asks = map.nodes.filter(node => node.kind === 'unknown');
  if (map !== latest) return <Then {...{ data, map, latest, onPick }} />;
  return <>
    <h2><Verdict map={map} /></h2>
    <Rows title="直接推它的">{linesInto(map, topicOf(map).id).map(edge => <ClaimRow key={lineId(edge)} label="from" {...{ data, map, edge, onPick }} />)}</Rows>
    {asks.length > 0 && <Rows title="没人查过">{asks.map(node => <AskRow key={node.id} {...{ data, node, onPick }} />)}</Rows>}
  </>;
}
const SINCE_TITLE: Record<Since['kind'], string> = { wrong: '那时看错了', moved: '后来变了', review: '现在在重看', gone: '后来不算了', unseen: '那时没看到' };
function Then(props: RowProps & { latest: DriverMap }) { return <><h2>{verdictThen(props.map, props.latest)}</h2><SinceThen {...props} /></>; }
export function SinceThen({ data, map, latest, onPick }: RowProps & { latest: DriverMap }) {
  const since = sinceThen(map, latest, data);
  return <>
    {(['wrong', 'moved', 'review', 'gone', 'unseen'] as const).map(kind => { const items = since.filter(item => item.kind === kind); return items.length > 0 &&
      <Rows key={kind} title={SINCE_TITLE[kind]}>{items.map(({ then, now }) => {
        const edge = then ?? now!, body = <><LineGlyph look={edge} /><span><strong>{relationOf(then ? map : latest, edge)}</strong>{then && now ? changeWord(then, now, data) : claimOf(data, edge.claim).text}</span></>;
        return <li key={lineId(edge)}>{then ? <button type="button" className="dm-row" onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>{body}</button> : <div className="dm-row">{body}</div>}</li>;
      })}</Rows>; })}
  </>;
}

function LineDetail({ readSource, onSource, data, map, edge, onPick, onPage }: PanelProps & { edge: MapEdge }) {
  const claim = claimOf(data, edge.claim);
  return <>
    <h2>{claim.text}</h2>
    <LineKind look={edge} band={loopsWith(map, edge).length > 0}>{relationOf(map, edge)}</LineKind>
    <Evidence {...{ readSource, onSource, data, claim }} />
    {loopsWith(map, edge).map(index => <button key={index} type="button" className="dm-loop-go" onClick={() => onPick({ kind: 'loop', id: String(index) })}>看它绕的那个圈</button>)}
    <div className="dm-actions">{[edge.from, edge.to].map(id => map.nodes.find(node => node.id === id)!).filter(node => node.pageRef).map(node =>
      <button key={node.id} type="button" className="dm-go" onClick={() => onPage(node.pageRef!, lineId({ claim }))}>打开「{node.name}」这张页</button>)}</div>
  </>;
}
function NodeDetail({ data, map, node, onPick, onPage }: PanelProps & { node: MapNode }) {
  const into = linesInto(map, node.id), out = linesOut(map, node.id), asks = asksOf(map, node.id);
  return <>
    <h2>{node.name}</h2>
    {node.pageRef && <div className="dm-actions"><button type="button" className="dm-go" onClick={() => onPage(node.pageRef!)}>打开「{node.name}」这张页</button></div>}
    {into.length > 0 && <Rows title={intoTitle(into)}>{into.map(edge => <ClaimRow key={lineId(edge)} label="from" {...{ data, map, edge, onPick }} />)}</Rows>}
    {asks.length > 0 && <Rows title="它后面没人查过">{asks.map(item => <AskRow key={item.id} {...{ data, onPick }} node={item} />)}</Rows>}
    {out.length > 0 && <Rows title={outTitle(out)}>{out.map(edge => <ClaimRow key={lineId(edge)} label="to" {...{ data, map, edge, onPick }} />)}</Rows>}
  </>;
}
function AskDetail({ data, map, node, onPick }: PanelProps & { node: MapNode }) {
  return <QuestionDetail question={questionOf(data, node)}>
    <div className="dm-actions"><button type="button" className="dm-go" onClick={() => onPick({ kind: 'node', id: node.near! })}>看它挨着的「{nameIn(map, node.near!)}」</button></div>
  </QuestionDetail>;
}
function LoopDetail({ data, map, index, onPick }: PanelProps & { index: number }) {
  return <>
    <h2>自己推自己，越转越快</h2>
    <LoopRing map={map} index={index} />
    <Rows title="一圈怎么转的">{loopEdges(map, index).map(edge => <ClaimRow key={lineId(edge)} {...{ data, map, edge, onPick }} />)}</Rows>
  </>;
}
/** The loop drawn on its own. */
export function LoopRing({ map, index }: { map: DriverMap; index: number }) {
  const loop = map.loops[index], centre = { x: 165, y: 105 }, rx = 104, ry = 78;
  const at = (turn: number) => ({ x: centre.x + Math.sin(turn * 2 * Math.PI) * rx, y: centre.y - Math.cos(turn * 2 * Math.PI) * ry });
  return <svg className="dm-ring" viewBox="0 0 330 210" role="img" aria-label={`${loop.map(id => nameIn(map, id)).join('，推着')}，又推回${nameIn(map, loop[0])}`}>
    <ellipse cx={centre.x} cy={centre.y} rx={rx} ry={ry} fill="none" stroke="var(--dm-loop)" strokeWidth={22} />
    {loop.map((id, i) => { const a = at((i + 0.5) / loop.length), b = at((i + 0.51) / loop.length); return <path key={id} d="M-9 -9L9 0L-9 9Z" fill="var(--dm-ink)" transform={`translate(${a.x} ${a.y}) rotate(${Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI})`} />; })}
    {loop.map((id, i) => { const point = at(i / loop.length), name = nameIn(map, id), w = Math.min(120, Math.max(64, name.length * 15 + 20)); return <g key={id}>
      <rect x={point.x - w / 2} y={point.y - 16} width={w} height={32} rx={8} fill="#fff" stroke="var(--dm-ink)" strokeWidth={2} />
      <text x={point.x} y={point.y + 5.5} textAnchor="middle" fontSize={15} fontWeight={700} fill="var(--dm-ink)">{name}</text></g>; })}
  </svg>;
}
/** Left off the map on purpose, so say which. */
function ReviewDetail({ data, map }: PanelProps) {
  const claims = underReview(data);
  return <>
    <h2>{map.underReview} 条在重看，先没画</h2>
    <ul className="dm-rows">{claims.map(claim => <li key={`${claim.id}/${claim.version}`}><div className="dm-row"><LineGlyph look={{ ...claim.drives!, solid: false }} /><span><strong>{claim.text}</strong><Backing claim={claim} /></span></div></li>)}</ul>
  </>;
}
/** What changed this round and why, as the round reports it. A change that is not on the map opens the page it is on. */
function ChangesDetail({ data, map, round, onPick, onPage }: PanelProps & { round: Round }) {
  return <>
    <h2>这一圈变了 {round.changes.length} 处</h2>
    <ul className="dm-rows">{round.changes.map((change, index) => {
      const edge = change.claim && map.edges.find(item => lineId(item) === lineId({ claim: change.claim! })), node = map.nodes.find(item => item.questionId !== null && item.questionId === change.questionId);
      const claim = maybeClaim(data, change.claim), go = edge ? () => onPick({ kind: 'line', id: lineId(edge) }) : node ? () => onPick({ kind: 'node', id: node.id }) : change.pageRef ? () => onPage(change.pageRef!, change.claim ? lineId({ claim: change.claim }) : undefined) : undefined;
      const body = <>{edge ? <LineGlyph look={edge} /> : node ? <AskGlyph /> : claim ? <KindGlyph claim={claim} /> : <span className="dm-glyph" />}<span><strong>{change.text}</strong>{change.why}</span></>;
      return <li key={index}>{go ? <button type="button" className="dm-row" onClick={go}>{body}</button> : <div className="dm-row">{body}</div>}</li>;
    })}</ul>
  </>;
}
