import type { Source } from '@commerce/knowledge-contracts/v2';
import { useEffect, useRef } from 'react';
import type { OpenPage } from './DetailPanel.tsx';
import { showPicked } from './focus.ts';
import { stopsOf } from './past.ts';
import { Reader } from './Reader.tsx';
import { Sheet } from './Sheet.tsx';
import { LeanCount } from './SourceList.tsx';
import { refKey, useSourceList, useWholeSource, type Reading } from './sources.ts';
import { KindGlyph } from './stroke.tsx';
import type { HomeData, Lean, Reads, ReadSource, Ref, SourceRow } from './types.ts';
import { claimOf, dayWord, momentWord, passageNo, SOURCE_KIND } from './words.ts';

type Props = { data: HomeData; readSource: ReadSource; listSources: Reads['listSources'];
  /** The day it was opened on; null is now. What leans on it is read as of then. */ at: string | null; /** Sources opened by a tap, so their full reference is known. */ known: ReadonlyMap<string, Ref>; id: string; said: string | null; /** Whether a tap here has raised the sheet on a phone. */ raised: boolean; wide: boolean; back: string; onSay: (said: string) => void; onLower: () => void; onPage: OpenPage; onBack: () => void };
/** The address holds only which source it is; the full reference comes from the tap that opened it, from a claim that quotes it, or from the list. */
export function refOf(data: HomeData, rows: SourceRow[], id: string, known: ReadonlyMap<string, Ref> = new Map()): Ref | null {
  return known.get(id) ?? data.claims.flatMap(claim => [...claim.supports, ...claim.opposes, ...claim.view ? [claim.view.saidIn] : []]).find(cite => refKey(cite.sourceRef) === id)?.sourceRef ?? rows.find(row => refKey(row.ref) === id)?.ref ?? null;
}
/** A source, passage by passage, with the passages something leans on marked. It opens even when the list of what leans on it does not come. */
export function SourceView(props: Props) {
  const { data, listSources, at, known, id, back, onBack } = props, list = useSourceList(listSources, at ?? undefined), rows = list.state === 'read' ? list.result : [], ref = refOf(data, rows, id, known);
  if (ref) return <Whole {...props} {...{ list }} sourceRef={ref} leans={rows.find(row => refKey(row.ref) === id)?.leans ?? []} />;
  return <Reader {...{ back, onBack }} reading={list} what="这份原件"><p className="dm-kind">这份原件找不到了</p></Reader>;
}
type WholeProps = Props & { sourceRef: Ref; leans: Lean[]; list: Reading<SourceRow[]> };
function Whole(props: WholeProps) {
  const { data, readSource, sourceRef, leans, list, at, back, onBack } = props, reading = useWholeSource(readSource, sourceRef), source = reading.state === 'read' ? reading.result : null;
  const who = source?.features.publisher ?? '不知道谁发的';
  return <Reader {...{ reading, back, onBack }} what="这份原件" title={source ? source.title ?? who : undefined} facts={<>
    {at !== null && <p className="dm-then">{momentWord(at, stopsOf(data.now))}以为的</p>}
    {source && <p className="dm-page-facts"><span>{[source.title && who, SOURCE_KIND[source.features.kind], dayWord(source.features.publishedAt, data.now.asOf)].filter(Boolean).join('，')}</span>
      {list.state === 'read' ? <LeanCount leans={leans} /> : <span className="dm-lean" role="status">{list.state === 'reading' ? '正在取谁靠着它' : <>谁靠着它没取到<button type="button" className="dm-again-read" onClick={list.again}>再取一次</button></>}</span>}</p>}
  </>}>
    {source && <Passages {...props} source={source} />}
  </Reader>;
}
/** The passage the address names; on a wide screen, otherwise the first one something leans on. */
export const passageOf = (source: Source, leans: Lean[], said: string | null, wide: boolean): string | null =>
  source.passages.find(passage => passage.id === said)?.id ?? (wide ? source.passages.find(passage => leans.some(lean => lean.passage === passage.id))?.id ?? null : null);

function Passages({ data, source, leans, said, raised, wide, onSay, onLower, onPage }: WholeProps & { source: Source }) {
  const on = passageOf(source, leans, said, wide), picked = source.passages.find(passage => passage.id === on), body = useRef<HTMLDivElement>(null), here = leans.filter(lean => lean.passage === on);
  // Arriving from a quotation, the passage may be further down.
  useEffect(() => { if (said) showPicked(body.current); }, [source]);
  const panel = picked && here.length > 0 && <>
    <h2>{here.every(lean => lean.against) ? `第 ${passageNo(picked.id)} 段反对谁` : `谁靠着第 ${passageNo(picked.id)} 段`}</h2>
    <blockquote className="dm-quote">“{picked.text}”</blockquote>
    <ul className="dm-rows">{here.map(lean => <li key={`${lean.said}${lean.text}`}><LeanRow {...{ data, lean, onPage }} /></li>)}</ul>
  </>;
  return <div className="dm-page-body">
    <div className="dm-paper" ref={body}><ol className="dm-says dm-passages">{source.passages.map(({ id, text }) => {
      const leaning = leans.filter(lean => lean.passage === id), inside = <><span className="dm-no">{passageNo(id)}</span><span className="dm-text">{text}</span>{leaning.length > 0 && <span className="dm-foot"><LeanCount leans={leaning} /></span>}</>;
      return <li key={id}>{leaning.length > 0 ? <button type="button" className="dm-sentence" data-leaned aria-pressed={on === id} onClick={() => onSay(id)}>{inside}</button> : <div className="dm-sentence" aria-current={on === id || undefined}>{inside}</div>}</li>;
    })}</ol></div>
    {wide ? panel && <aside className="dm-pane dm-detail" aria-label="靠着这一段的话" aria-live="polite">{panel}</aside> : raised && panel && <Sheet key={on} onClose={onLower}>{panel}</Sheet>}
  </div>;
}
function LeanRow({ data, lean, onPage }: { data: HomeData; lean: Lean; onPage: OpenPage }) {
  const { page } = lean, body = <><KindGlyph claim={claimOf(data, lean.claim)} /><span><strong>{lean.text}</strong>{lean.against && <b className="dm-mark dm-two">它反对这句</b>}{page && <span>在「{page.title}」</span>}</span></>;
  return page ? <button type="button" className="dm-row" data-focus={`page:${page.ref.objectId}`} onClick={() => onPage(page.ref, lean.said)}>{body}</button> : <div className="dm-row">{body}</div>;
}
