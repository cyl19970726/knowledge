// A source as it was read, passage by passage, with each sentence it gave the library written beside the passage it came from.
import type { Source } from '@commerce/knowledge-contracts/v2';
import { useLayoutEffect, useRef, useState } from 'react';
import { claimPanelOf, isOpen, Lost, Tags, Text, Waiting, type Ways } from './bits.tsx';
import type { Ref } from './library.ts';
import { besideOf, byDay, notesOn, refFor, sentencesIn, type Note } from './original.ts';
import { claimOf, refKey, type Book, type TopicData } from './reads.ts';
import { useRead } from './useRead.ts';
import { after, DOES_TO, leftWord, monthWord, sourceName } from './words.ts';

type Given = { data: TopicData; book: Book; at: { source: string; passage: string | null }; ways: Ways; onAgain: () => void };
export function Original({ data, book, at, ways, onAgain }: Given) {
  const ref = refFor(data, at.source), { onGo } = ways, { sources, unfinished, unsure, lacks } = data, left = new Map(unfinished?.items.map(item => [item.sourceRef.objectId, item.state]));
  return <div className="reading">
    <nav className="sources" aria-label="原件"><h2>{sources.length && !lacks.sources && !unsure ? `这道题的 ${sources.length} 份原件` : '原件'}</h2>
      {(lacks.sources ?? unsure) && <Lost why={(lacks.sources ?? unsure)!} what="原件单子" some={!lacks.sources} onAgain={onAgain} />}
      <ul>{byDay(sources).map(line => <li key={refKey(line.sourceRef)}><button type="button" aria-current={line.sourceRef.objectId === ref?.objectId || undefined} onClick={() => onGo({ page: 'source', topic: data.topic.id, source: refKey(line.sourceRef), passage: null }, sourceName(line))}><b>{sourceName(line)}</b><span>{monthWord(line.publishedAt)}{left.has(line.sourceRef.objectId) && `，${leftWord(left.get(line.sourceRef.objectId)!)}`}</span></button></li>)}</ul></nav>
    {ref ? <Paper key={refKey(ref)} {...{ data, book, ref_: ref, passage: at.passage, ways }} /> : <Lost why={lacks.sources ?? lacks.claims ?? 'missing'} what="这份原件" onAgain={onAgain} />}
  </div>;
}

function Paper({ data, book, ref_, passage, ways }: { data: TopicData; book: Book; ref_: Ref; passage: string | null; ways: Ways }) {
  const reading = useRead(() => book.source(ref_), refKey(ref_), book);
  if (reading.state === 'reading') return <div className="leaf" aria-busy="true"><div className="paper"><Waiting what="这份原件" /></div></div>;
  if (reading.state === 'failed') return <div className="leaf"><Lost why={reading.why} what="这份原件" onAgain={reading.again} /></div>;
  return <Leaf {...{ data, source: reading.result, passage, ways }} />;
}

/** Notes keep level with their passages, and make way for each other downwards. */
function Leaf({ data, source, passage, ways }: { data: TopicData; source: Source; passage: string | null; ways: Ways }) {
  const notes = notesOn(data, source.record.ref), leaf = useRef<HTMLDivElement>(null), [tops, setTops] = useState<{ note: number; from: number }[]>([]), [foot, setFoot] = useState(0), count = sentencesIn(notes);
  useLayoutEffect(() => {
    const set = () => {
      const box = leaf.current;
      if (!box?.querySelectorAll) return;
      let free = 60;
      const next = [...box.querySelectorAll<HTMLElement>('[data-notes]')].map(note => { const text = note.previousElementSibling as HTMLElement, from = text.offsetTop + Math.min(30, text.offsetHeight / 2), top = Math.max(free, from - 14); free = top + note.offsetHeight + 28; return { note: Math.round(top), from: Math.round(from) }; });
      setTops(before => JSON.stringify(before) === JSON.stringify(next) ? before : next); setFoot(Math.round(free));
    };
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const watching = new ResizeObserver(set);
    watching.observe(leaf.current!);
    return () => watching.disconnect();
  }, [source, count]);
  const stands = besideOf(notes, source.passages, passage);
  let nth = -1;
  return <div className="leaf" ref={leaf} style={{ minHeight: foot }}>
    <p className="gave">{count ? after('这一份写出了', count, '句') : '这一份还没写出哪句'}</p>
    <article className="paper"><h1>{sourceName({ title: source.title, publisher: source.features.publisher })}</h1>
      {source.passages.map(({ id, text }) => {
        const beside = stands.get(id), here = id === passage, place = beside && tops[nth += 1];
        return <div key={id} className="passage" id={`passage-${id}`} data-leaned={notes.has(id) || undefined} data-here={here || undefined}><p><mark>{text}</mark></p>
          {beside && <div data-notes className="notes" style={{ top: place?.note }}><Reach drop={place ? place.from - place.note : 14} here={beside.here} /><ul>{beside.notes.map(note => <Beside key={note.claim.id} {...{ data, note, ways }} />)}</ul></div>}</div>;
      })}</article>
  </div>;
}
/** From the edge of the paper to the note, which may have had to stand lower. */
const Reach = ({ drop, here }: { drop: number; here: boolean }) => <svg className="reach-note" aria-hidden="true" width={34} height={Math.abs(drop - 14) + 8} style={{ top: Math.min(drop, 14) - 4 }}><path strokeWidth={here ? 4 : 1.5} d={drop === 14 ? 'M0 4H34' : `M0 ${drop < 14 ? 4 : drop - 10}H12V${drop < 14 ? 18 - drop : 4}H34`} /></svg>;
function Beside({ data, note: { claim, against, arrow }, ways }: { data: TopicData; note: Note; ways: Ways }) {
  const to = arrow && data.things.get(arrow.to), drawn = to && !to.isTopic ? to : arrow && data.things.get(arrow.from), now = claimOf(data.versions, claim) ?? claim;
  return <li><button type="button" className="sentence" aria-pressed={isOpen(ways.panel, now)} onClick={() => ways.onOpen(claimPanelOf(now))}><Text>{now.text}</Text></button>
    <div className="origin">{arrow && drawn && <><svg className="mark" data-direction={arrow.direction} role="img" aria-label={DOES_TO[arrow.direction]} viewBox="0 0 30 20" width={30} height={20}><path d="M0 10H26" />{arrow.direction === 'holds_back' ? <path className="bar" d="M27 0V20" /> : <path className="tip" d="M20 3L30 10L20 17Z" />}</svg>
      <button type="button" className="link" onClick={() => ways.onGo({ page: 'thing', topic: data.topic.id, id: drawn.id }, drawn.name)}><span className="cut">{`图上的${drawn.name}`}</span></button></>}{against && <span className="tag">说反话</span>}<Tags {...{ data, claim: now }} /></div></li>;
}
