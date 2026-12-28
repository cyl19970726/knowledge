// The second page of a topic: how its claims hang together, step by step, and below that the sentences which only come out of several sources at once.
import { useMemo, type CSSProperties } from 'react';
import { claimPanelOf, Icon, isOpen, Lost, Marks, Tags, Text, type Ways } from './bits.tsx';
import { chainOf, SIZES } from './chain.ts';
import { Lines, Stroke, useRoom } from './drawings.tsx';
import { leansOf } from './leans.ts';
import { sourcesUnder, type TopicData } from './reads.ts';
import { after, DOES_TO, sourceName } from './words.ts';

type Given = { data: TopicData; ways: Ways; onAgain: () => void };
export function Chain({ data, ways, onAgain }: Given) {
  const { chain, topic, question, lacks } = data, said = useMemo(() => leansOf(data.versions, chain?.sentences ?? []).flatMap(({ claim }) => claim ?? []), [data, chain]), missing = (chain?.sentences.length ?? 0) - said.length;
  return <article className="page chain">
    <header className="answer">
      {(question?.from === 'person' || question?.from === 'chat') && <p className="asked">你问的</p>}
      <h1><Text>{topic.text}</Text></h1>
      {chain?.needsReview && <div className="under"><span className="grade"><Marks of={['要重看']} /></span></div>}
    </header>
    <hr className="thick" />
    {lacks.chain ? <Lost why={lacks.chain} what="图谱" onAgain={onAgain} /> : !chain || !chain.lines.length && !chain.sentences.length ? <p className="nothing">还没有把几份接起来</p> : <>
      {chain.lines.length > 0 && <Steps {...{ chain, ways }} />}
      {lacks.claims ? <Lost why={lacks.claims} what="收下的判断" onAgain={onAgain} /> : chain.sentences.length > 0 && <section className="joined" aria-labelledby="joined"><hr className="double" /><h2 id="joined">{`接起来才看得出的${after('', chain.sentences.length, '句')}`}</h2>
        {/* The claims are read once and the chain when somebody comes here, so it may be the newer of the two. */}
        {missing > 0 && <p className="lost" role="status"><span>{`${said.length ? `${after('有', missing, '句')}` : ''}没读到`}</span><button type="button" className="push" onClick={onAgain}>再读一次</button></p>}
        <ul data-count={said.length}>{said.map(claim => { const from = sourcesUnder(data, claim); return <li key={claim.id}><button type="button" className="sentence" aria-pressed={isOpen(ways.panel, claim)} onClick={() => ways.onOpen(claimPanelOf(claim))}><Text>{claim.text}</Text></button>
          <div className="origin">{from.length > 0 && <span className="from"><Icon of="original" /><span>{[...new Set(from.map(line => line.publisher ?? sourceName(line)))].join('、')}</span></span>}<Tags {...{ data, claim }} /></div></li>; })}</ul></section>}
    </>}
  </article>;
}

const place = (left: number, top: number, width: number, height: number): CSSProperties => ({ left, top, width, height });
/** The chain itself. Where it has more columns than there is room for, it is moved sideways and not made smaller. */
function Steps({ chain: { things, lines }, ways: { panel, onOpen } }: { chain: NonNullable<TopicData['chain']>; ways: Ways }) {
  const [box, room] = useRoom(1160), { width, height, things: boxes, steps } = useMemo(() => chainOf(things, lines, room), [things, lines, room]), nameOf = (id: string) => things.find(thing => thing.id === id)!.name;
  return <div className="along"><div ref={box}><div className="drawing" style={{ width, height }}>
    <svg role="group" aria-label="一步一步怎么连着" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>{steps.map(({ key, d, start, end, y, tall, thick, direction, said, from, to }) => <Stroke key={key} path={{ key, direction, thick, contested: false, inferred: !said }} {...{ d, start, end, y, tall }} from={y}
      label={`${nameOf(from)}，${DOES_TO[direction]}${nameOf(to)}${said ? '' : '，没有哪份直说'}`} picked={panel?.kind === 'step' && panel.from === nameOf(from) && panel.to === nameOf(to)} onLine={() => onOpen({ kind: 'step', from: nameOf(from), to: nameOf(to) })} />)}</svg>
    {boxes.map(({ id, name, ends, lines, notes, left, top, width, height }) => <button key={id} type="button" className="link-in" data-ends={ends || undefined} aria-label={name} aria-pressed={panel?.kind === 'link' && panel.name === name} style={place(left, top, width, height)} onClick={() => onOpen({ kind: 'link', name })}>
      <span className="name"><Lines of={lines} line={ends ? SIZES.endLine : SIZES.nameLine} /></span>{notes.length > 0 && <span className="noted"><Lines of={notes} line={SIZES.noteLine} /></span>}</button>)}
  </div></div></div>;
}
