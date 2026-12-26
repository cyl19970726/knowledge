import type { Source } from '@commerce/knowledge-contracts/v2';
import { useEffect, useRef } from 'react';
import type { OpenPage } from './DetailPanel.tsx';
import { Reader } from './Reader.tsx';
import { Sheet } from './Sheet.tsx';
import { LeanCount } from './SourceList.tsx';
import { refKey, useRead, useWholeSource } from './sources.ts';
import { KindGlyph } from './stroke.tsx';
import type { HomeData, Lean, Reads, ReadSource, Ref, SourceRow } from './types.ts';
import { dayWord, maybeClaim, passageNo, SOURCE_KIND } from './words.ts';

type Props = { data: HomeData; readSource: ReadSource; listSources: Reads['listSources']; id: string; said: string | null; wide: boolean; back: string; onSay: (said: string | null) => void; onPage: OpenPage; onBack: () => void };
/** The address holds only which source it is; the full reference comes from the list, or from a claim that quotes it. */
export function refOf(data: HomeData, rows: SourceRow[], id: string): Ref | null {
  return rows.find(row => refKey(row.ref) === id)?.ref ?? data.claims.flatMap(claim => [...claim.supports, ...claim.opposes, ...claim.view ? [claim.view.saidIn] : []]).find(cite => refKey(cite.sourceRef) === id)?.sourceRef ?? null;
}
/** A source, passage by passage, with the passages something leans on marked. */
export function SourceView(props: Props) {
  const { data, listSources, id, back, onBack } = props, list = useRead(listSources, 'sources', listSources), rows = list.state === 'read' ? list.result : [], ref = refOf(data, rows, id);
  if (list.state !== 'read') return <Reader {...{ back, onBack }} reading={list} what="这份原件">{null}</Reader>;
  if (!ref) return <Reader {...{ back, onBack }} reading={list} what="这份原件"><p className="dm-kind">这份原件找不到了</p></Reader>;
  return <Whole {...props} sourceRef={ref} leans={rows.find(row => refKey(row.ref) === id)?.leans ?? []} />;
}
type WholeProps = Props & { sourceRef: Ref; leans: Lean[] };
function Whole(props: WholeProps) {
  const { data, readSource, sourceRef, leans, back, onBack } = props, reading = useWholeSource(readSource, sourceRef), source = reading.state === 'read' ? reading.result : null;
  const who = source?.features.publisher ?? '不知道谁发的';
  return <Reader {...{ reading, back, onBack }} what="这份原件" title={source ? source.title ?? who : undefined} facts={source && <p className="dm-page-facts">
    <span>{[source.title && who, SOURCE_KIND[source.features.kind], dayWord(source.features.publishedAt, data.now.asOf)].filter(Boolean).join('，')}</span><LeanCount leans={leans} /></p>}>
    {source && <Passages {...props} source={source} />}
  </Reader>;
}
/** The passage the address names; on a wide screen, otherwise the first one something leans on. */
export const passageOf = (source: Source, leans: Lean[], said: string | null, wide: boolean): string | null =>
  source.passages.find(passage => passage.id === said)?.id ?? (wide ? source.passages.find(passage => leans.some(lean => lean.passage === passage.id))?.id ?? null : null);

function Passages({ data, source, leans, said, wide, onSay, onPage }: WholeProps & { source: Source }) {
  const on = passageOf(source, leans, said, wide), picked = source.passages.find(passage => passage.id === on), body = useRef<HTMLDivElement>(null), here = leans.filter(lean => lean.passage === on);
  // Arriving from a quotation, the passage may be further down.
  useEffect(() => { if (said) body.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' }); }, [source]);
  const panel = picked && here.length > 0 && <>
    <h2>{here.every(lean => lean.against) ? `第 ${passageNo(picked.id)} 段反对谁` : `谁靠着第 ${passageNo(picked.id)} 段`}</h2>
    <blockquote className="dm-quote">“{picked.text}”</blockquote>
    <ul className="dm-rows">{here.map(lean => <li key={`${lean.said}${lean.text}`}><LeanRow {...{ data, lean, onPage }} /></li>)}</ul>
  </>;
  return <div className="dm-page-body">
    <div className="dm-paper" ref={body}><ol className="dm-says dm-passages">{source.passages.map(({ id, text }) => {
      const leaning = leans.filter(lean => lean.passage === id), inside = <><span className="dm-no">{passageNo(id)}</span><span className="dm-text">{text}</span>{leaning.length > 0 && <span className="dm-foot"><LeanCount leans={leaning} /></span>}</>;
      return <li key={id}>{leaning.length > 0 ? <button type="button" className="dm-sentence" data-leaned aria-pressed={on === id} onClick={() => onSay(id)}>{inside}</button> : <div className="dm-sentence">{inside}</div>}</li>;
    })}</ol></div>
    {wide ? panel && <aside className="dm-pane dm-detail" aria-label="靠着这一段的话" aria-live="polite">{panel}</aside> : panel && <Sheet key={on} onClose={() => onSay(null)}>{panel}</Sheet>}
  </div>;
}
function LeanRow({ data, lean, onPage }: { data: HomeData; lean: Lean; onPage: OpenPage }) {
  const { page } = lean, body = <><KindGlyph claim={maybeClaim(data, lean.claim)} /><span><strong>{lean.text}</strong>{lean.against && <b className="dm-mark dm-two">它反对这句</b>}{page && <span>在「{page.title}」</span>}</span></>;
  return page ? <button type="button" className="dm-row" onClick={() => onPage(page.ref, lean.said)}>{body}</button> : <div className="dm-row">{body}</div>;
}
