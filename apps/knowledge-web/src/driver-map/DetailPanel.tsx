import type { DriverMap, MapEdge, MapNode, Round } from '@commerce/knowledge-contracts/v2';
import type { ReactNode } from 'react';
import { lineId } from './layout.ts';
import { changeWord, sinceThen, type Since } from './past.ts';
import type { Picked } from './picked.ts';
import { Backing, Evidence, LineKind, QuestionDetail, type OpenSource } from './Evidence.tsx';
import { JustChanged } from './Guard.tsx';
import { AskGlyph, KindGlyph, LineGlyph } from './stroke.tsx';
import { thingOf } from './things.ts';
import type { HomeData, MapData, ReadSource, Ref } from './types.ts';
import { asksOf, claimOf, heaviest, holding, LAYER, linesOnto, linesOut, listed, loopEdges, loopsWith, nameIn, questionOf, relationOf, topicOf, unasked, underReview, unsaid } from './words.ts';

/** Opens a page, at a sentence if one is given: a sentence id, or the key of the claim it states. */
export type OpenPage = (page: Ref, said?: string) => void;
/** Opens what is known of a thing on the map that has no page, at a claim if its key is given. */
export type OpenThing = (id: string, said?: string) => void;
export type PanelProps = { readSource: ReadSource; data: MapData; map: DriverMap; picked: Picked; onPick: (picked: Picked) => void; onPage: OpenPage; onThing: OpenThing; onSource: OpenSource;
  /** Reads the home page again. */ onAgain: () => Promise<void> };
type RowProps = { data: MapData; map: DriverMap; onPick: (picked: Picked) => void };

export function DetailPanel(props: PanelProps) {
  const { data, map, picked } = props, round = data.rounds.at(-1);
  const edge = picked?.kind === 'line' ? map.edges.find(item => lineId(item) === picked.id) : undefined;
  const node = picked?.kind === 'node' ? map.nodes.find(item => item.id === picked.id && item.kind !== 'topic') : undefined;
  if (edge) return <LineDetail {...props} edge={edge} />;
  if (node) return node.kind === 'unknown' ? <AskDetail {...props} node={node} /> : <NodeDetail {...props} node={node} />;
  if (picked?.kind === 'loop' && map.loops[Number(picked.id)]) return <LoopDetail {...props} index={Number(picked.id)} />;
  if (picked?.kind === 'changes' && round) return <ChangesDetail {...props} round={round} />;
  if (picked?.kind === 'review' && map === data.now) return <ReviewDetail {...props} />;
  if (picked?.kind === 'asks') return <><h2>没人查过的</h2><Asks {...props} /></>;
  return <Overview {...props} />;
}

/** label: when the heading already names one end, show only the other. */
export function ClaimRow({ data, map, edge, label, onPick }: RowProps & { edge: MapEdge; label?: 'from' | 'to' }) {
  return <li><button type="button" className="dm-row" data-focus={`line:${lineId(edge)}`} onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>
    <LineGlyph look={edge} band={loopsWith(map, edge).length > 0} />
    <span><strong>{label ? nameIn(map, edge[label]) : relationOf(map, edge)}</strong>{claimOf(data, edge.claim)?.text ?? unsaid(data)}</span>
    {edge.changed && <b className="dm-new">变</b>}
  </button></li>;
}
export function AskRow({ data, node, onPick }: Omit<RowProps, 'map'> & { node: MapNode }) {
  return <li><button type="button" className="dm-row" data-focus={`node:${node.id}`} onClick={() => onPick({ kind: 'node', id: node.id })}>
    <AskGlyph /><span><strong>{node.name}</strong>{questionOf(data, node)?.why ?? unasked(data)}</span>
    {node.changed && <b className="dm-new">变</b>}
  </button></li>;
}
function Rows({ title, children }: { title: string; children: ReactNode }) {
  return <section className="dm-section"><h3>{title}</h3><ul className="dm-rows">{children}</ul></section>;
}

/** Each thing once, however many lines it has. */
const endsOf = (edges: MapEdge[]) => [...new Set(edges.map(edge => edge.from))];
/** More than this many names are too long to read at a glance. How many there are is said instead; the rows below name them all. */
const NAMED = 3;
const isWhich = (names: string[]) => names.length > NAMED ? `有 ${names.length} 样` : `是${listed(names)}`;
/** Sentences to read at a glance: what weighs most on the topic, and what is holding that back. */
export function verdict(map: DriverMap): string[] {
  const edges = heaviest(map), top = endsOf(edges), many = top.length > NAMED;
  if (!top.length) return [];
  const against = edges.every(edge => edge.direction === 'holds_back') ? '，在拦着它' : '';
  const held = many ? [] : top.flatMap(id => { const by = endsOf(holding(map, id)); return by.length ? [`${top.length > 1 ? nameIn(map, id) : '它'}眼下被${by.length > NAMED ? ` ${by.length} 样` : listed(by.map(end => nameIn(map, end)))}拦着。`] : []; });
  return [`影响最大的${isWhich(top.map(id => nameIn(map, id)))}${against}。`, ...held];
}
export const Verdict = ({ map }: { map: DriverMap }) => { const said = verdict(map); return <>{(said.length ? said : ['还没看到谁在影响它。']).map(text => <span key={text}>{text}</span>)}</>; };
const held = (edges: MapEdge[]) => edges.some(edge => edge.direction === 'holds_back');
export const intoTitle = (edges: MapEdge[]) => held(edges) ? '谁在推它，谁在拦它' : '谁在推它';
export const outTitle = (edges: MapEdge[]) => !held(edges) ? '它推着谁' : edges.every(edge => edge.direction === 'holds_back') ? '它拦着谁' : '它推着谁，拦着谁';
export const verdictThen = (map: DriverMap, latest: DriverMap): string => {
  // By name: a thing may have got its page, and with it another id, since then.
  const [was, is] = [map, latest].map(each => endsOf(heaviest(each)).map(id => nameIn(each, id))), then = isWhich(was), now = isWhich(is);
  if (!was.length) return is.length ? `那时还没看到谁在影响它，现在看影响最大的${now}。` : '那时还没看到谁在影响它。';
  if (was.length === is.length && was.every(name => is.includes(name))) return `影响最大的，那时候就${was.length > NAMED ? `有这 ${was.length} 样` : then}。`;
  if (was.length > NAMED && is.length > NAMED) {
    // Two counts would not tell what is different.
    const gone = was.filter(name => !is.includes(name)).length, more = is.length - was.length + gone;
    return `影响最大的，那时有 ${was.length} 样，${[gone === was.length ? '现在都不算了' : gone && `其中 ${gone} 样现在不算了`, more && `${gone ? '又' : '现在又'}多了 ${more} 样`].filter(Boolean).join('，')}。`;
  }
  return is.length ? `那时以为影响最大的${then}，现在看${now}。` : `那时以为影响最大的${then}，现在不算了。`;
};
function Overview({ data, map, onPick }: PanelProps) {
  const latest = data.now, into = linesOnto(map, topicOf(map).id);
  if (map !== latest) return <Then {...{ data, map, latest, onPick }} />;
  return <>
    <h2><Verdict map={map} /></h2>
    {into.length > 0 && <Rows title={LAYER[1]}>{into.map(edge => <ClaimRow key={lineId(edge)} label="from" {...{ data, map, edge, onPick }} />)}</Rows>}
    {map.nodes.some(node => node.kind === 'unknown') && <section className="dm-section"><h3>没人查过</h3><Asks {...{ data, map, onPick }} /></section>}
  </>;
}
const Asks = ({ data, map, onPick }: RowProps) => <ul className="dm-rows">{map.nodes.filter(node => node.kind === 'unknown').map(node => <AskRow key={node.id} {...{ data, node, onPick }} />)}</ul>;
const SINCE_TITLE: Record<Since['kind'], string> = { wrong: '那时看错了', moved: '后来变了', review: '现在在重看', gone: '后来不算了', unseen: '那时没看到' };
function Then(props: RowProps & { latest: DriverMap }) { return <><h2>{verdictThen(props.map, props.latest)}</h2><SinceThen {...props} /></>; }
export function SinceThen({ data, map, latest, onPick }: RowProps & { latest: DriverMap }) {
  const since = sinceThen(map, latest, data);
  return <>
    {(['wrong', 'moved', 'review', 'gone', 'unseen'] as const).map(kind => { const items = since.filter(item => item.kind === kind); return items.length > 0 &&
      <Rows key={kind} title={SINCE_TITLE[kind]}>{items.map(({ then, now }) => {
        const edge = then ?? now!, body = <><LineGlyph look={edge} /><span><strong>{relationOf(then ? map : latest, edge)}</strong>{then && now ? changeWord(then, now, data) : claimOf(data, edge.claim)?.text ?? unsaid(data)}</span></>;
        return <li key={lineId(edge)}>{then ? <button type="button" className="dm-row" data-focus={`line:${lineId(edge)}`} onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>{body}</button> : <div className="dm-row">{body}</div>}</li>;
      })}</Rows>; })}
  </>;
}

/** The way to a thing's page, or to what is known of it when it has none. */
const Go = ({ node, said, onPage, onThing }: { node: MapNode; said?: string } & Pick<PanelProps, 'onPage' | 'onThing'>) => node.pageRef
  ? <button type="button" className="dm-go" data-focus={`page:${node.pageRef.objectId}`} onClick={() => onPage(node.pageRef!, said)}>打开「{node.name}」这张页</button>
  : <button type="button" className="dm-go" data-focus={`thing:${node.id}`} onClick={() => onThing(node.id, said)}>看「{node.name}」靠什么</button>;
function LineDetail({ readSource, onSource, data, map, edge, onPick, onPage, onThing, onAgain }: PanelProps & { edge: MapEdge }) {
  const claim = claimOf(data, edge.claim), further = <>
    {loopsWith(map, edge).map(index => <button key={index} type="button" className="dm-loop-go" data-focus={`loop:${index}`} onClick={() => onPick({ kind: 'loop', id: String(index) })}>看它绕的那个圈</button>)}
    <div className="dm-actions">{[edge.from, edge.to].map(id => map.nodes.find(node => node.id === id)!).filter(node => node.pageRef || node.kind === 'thing').map(node => <Go key={node.id} {...{ node, onPage, onThing }} said={lineId(edge)} />)}</div>
  </>;
  return <>
    <h2>{claim?.text ?? relationOf(map, edge)}</h2>
    <LineKind look={edge} band={loopsWith(map, edge).length > 0}>{relationOf(map, edge)}</LineKind>
    {claim ? <Evidence {...{ readSource, onSource, data, claim }}>{further}</Evidence> : <JustChanged key={lineId(edge)} lack={data.lacks.claims} what="判断" onAgain={onAgain}>{further}</JustChanged>}
  </>;
}
function NodeDetail({ data, map, node, onPick, onPage, onThing }: PanelProps & { node: MapNode }) {
  const into = linesOnto(map, node.id), out = linesOut(map, node.id), asks = asksOf(map, node.id);
  return <>
    <h2>{node.name}</h2>
    {node.kind !== 'place' && <div className="dm-actions"><Go {...{ node, onPage, onThing }} /></div>}
    {into.length > 0 && <Rows title={intoTitle(into)}>{into.map(edge => <ClaimRow key={lineId(edge)} label="from" {...{ data, map, edge, onPick }} />)}</Rows>}
    {asks.length > 0 && <Rows title="它后面没人查过">{asks.map(item => <AskRow key={item.id} {...{ data, onPick }} node={item} />)}</Rows>}
    {out.length > 0 && <Rows title={outTitle(out)}>{out.map(edge => <ClaimRow key={lineId(edge)} label="to" {...{ data, map, edge, onPick }} />)}</Rows>}
  </>;
}
function AskDetail({ data, map, node, onPick, onAgain }: PanelProps & { node: MapNode }) {
  const question = questionOf(data, node);
  const beside = <div className="dm-actions"><button type="button" className="dm-go" onClick={() => onPick({ kind: 'node', id: node.near! })}>看它挨着的「{nameIn(map, node.near!)}」</button></div>;
  return question ? <QuestionDetail question={question}>{beside}</QuestionDetail> : <><h2>{node.name}</h2><JustChanged key={node.id} lack={data.lacks.questions} what="题" onAgain={onAgain}>{beside}</JustChanged></>;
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
function ReviewDetail({ data }: PanelProps) {
  const claims = underReview(data);
  return <>
    <h2>{claims.length || data.now.underReview} 条在重看，先没画</h2>
    <ul className="dm-rows">{claims.map(claim => <li key={`${claim.id}/${claim.version}`}><div className="dm-row"><LineGlyph look={{ ...claim.drives!, solid: false }} /><span><strong>{claim.text}</strong><Backing claim={claim} /></span></div></li>)}</ul>
  </>;
}
/** What changed this round and why, as the round reports it. A change that is not on the map, or has no map to be on, opens the page it is on, or else what is known of the thing it is about. */
export function ChangesDetail({ data, map, round, onPick, onPage, onThing }: Pick<PanelProps, 'onPick' | 'onPage' | 'onThing'> & { data: HomeData; map: DriverMap | null; round: Round }) {
  return <>
    <h2>这一圈变了 {round.changes.length} 处</h2>
    <ul className="dm-rows">{round.changes.map((change, index) => {
      const edge = change.claim && map?.edges.find(item => lineId(item) === lineId({ claim: change.claim! })), node = map?.nodes.find(item => item.questionId !== null && item.questionId === change.questionId);
      const claim = claimOf(data, change.claim), said = change.claim ? lineId({ claim: change.claim }) : undefined, page = change.pageRef, thing = claim && thingOf(claim);
      const [to, go] = edge ? [`line:${lineId(edge)}`, () => onPick({ kind: 'line', id: lineId(edge) })] : node ? [`node:${node.id}`, () => onPick({ kind: 'node', id: node.id })]
        : page ? [`page:${page.objectId}`, () => onPage(page, said)] : thing ? [`thing:${thing}`, () => onThing(thing, said)] : [];
      const body = <>{edge ? <LineGlyph look={edge} /> : node ? <AskGlyph /> : claim ? <KindGlyph claim={claim} /> : <span className="dm-glyph" />}<span><strong>{change.text}</strong>{change.why}</span></>;
      return <li key={index}>{go ? <button type="button" className="dm-row" data-focus={to} onClick={go}>{body}</button> : <div className="dm-row">{body}</div>}</li>;
    })}</ul>
  </>;
}
