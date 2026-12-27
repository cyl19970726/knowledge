import type { Source } from '@commerce/knowledge-contracts/v2';
import { useEffect, useRef } from 'react';
import type { OpenPage } from './DetailPanel.tsx';
import { showPicked } from './focus.ts';
import { daysOf } from './past.ts';
import { Lack, Reader } from './Reader.tsx';
import { Sheet } from './Sheet.tsx';
import { LeanCount, leaningWord } from './SourceList.tsx';
import { refKey, useRead, useWholeSource } from './sources.ts';
import { KindGlyph } from './stroke.tsx';
import type { HomeData, Lean, Reads, ReadSource, Ref } from './types.ts';
import { claimOf, dayWord, lackWord, momentWord, passageNo, SOURCE_KIND } from './words.ts';

type Props = { data: HomeData; readSource: ReadSource; readLeans: Reads['readLeans']; listSources: Reads['listSources'];
  /** The day it was opened on; null is now. What leans on it is read as of then. */ at: string | null; /** Sources opened by a tap, so their full reference is known. */ known: ReadonlyMap<string, Ref>; id: string; said: string | null; /** Whether a tap here has raised the sheet on a phone. */ raised: boolean; wide: boolean; back: string; onSay: (said: string) => void; onLower: () => void; onPage: OpenPage; onBack: () => void };
/** The address holds only which source it is; the full reference comes from the tap that opened it, from a claim that quotes it, or from the list. */
export const refOf = (data: HomeData, id: string, known: ReadonlyMap<string, Ref>): Ref | null =>
  known.get(id) ?? data.claims.flatMap(claim => [...claim.supports, ...claim.opposes, ...claim.view ? [claim.view.saidIn] : []]).find(cite => refKey(cite.sourceRef) === id)?.sourceRef ?? null;
/** A source, passage by passage, with the passages something leans on marked. It opens even when the list of what leans on it does not come. */
export function SourceView(props: Props) {
  const ref = refOf(props.data, props.id, props.known);
  return ref ? <Whole {...props} sourceRef={ref} /> : <Listed {...props} />;
}
/** No claim quotes it, so only the list of sources can tell which one the address means. */
function Listed(props: Props) {
  const { data, listSources, id, back, onBack } = props, list = useRead(() => listSources(data), 'sources', listSources), row = list.state === 'read' ? list.result.find(({ ref }) => refKey(ref) === id) : undefined;
  if (row) return <Whole {...props} sourceRef={row.ref} />;
  return <Reader {...{ back, onBack }} reading={list} what="这份原件"><p className="dm-kind">{lackWord('missing', '这份原件')}</p></Reader>;
}
type WholeProps = Props & { sourceRef: Ref };
function Whole(props: WholeProps) {
  const { data, readSource, readLeans, sourceRef, at, back, onBack } = props, reading = useWholeSource(readSource, sourceRef);
  const list = useRead(() => readLeans({ data, asOf: at ?? undefined }), `leans@${at ?? ''}`, readLeans), leans = list.state === 'read' ? list.result.filter(lean => lean.source === sourceRef.objectId) : [], source = reading.state === 'read' ? reading.result : null;
  const who = source?.features.publisher ?? '不知道谁发的';
  return <Reader {...{ reading, back, onBack }} what="这份原件" title={source ? source.title ?? who : undefined} facts={<>
    {at !== null && <p className="dm-then">{momentWord(at, daysOf(data))}以为的</p>}
    {source && <p className="dm-page-facts"><span>{[source.title && who, SOURCE_KIND[source.features.kind], dayWord(source.features.publishedAt, data.asOf)].filter(Boolean).join('，')}</span>
      {list.state === 'read' ? <LeanCount leans={leans} /> : <span className="dm-lean" data-reading={list.state === 'reading' || undefined} role="status">{list.state === 'reading' ? '正在读谁靠着它' : list.why === 'closed' ? unnamed(source, at) : <Lack why={list.why} what="谁靠着它" again={list.again} />}</span>}</p>}
  </>}>
    {source && <Passages {...{ ...props, source, leans }} />}
  </Reader>;
}
/** The claims cannot be read yet. How many lean on it now stands on its passages, and is the count in the list of sources. */
function unnamed({ passages }: Source, at: string | null): string {
  const claims = new Set(passages.flatMap(passage => passage.leanedOnBy.map(claim => claim.id))).size;
  return at !== null ? '不知道那时谁靠着它' : claims ? `${leaningWord(claims)}，不知道是哪${claims > 1 ? '几' : ''}条` : leaningWord(0);
}
/** The passage the address names; on a wide screen, otherwise the first one something leans on. */
export const passageOf = (source: Source, leans: Lean[], said: string | null, wide: boolean): string | null =>
  source.passages.find(passage => passage.id === said)?.id ?? (wide ? source.passages.find(passage => leans.some(lean => lean.passage === passage.id))?.id ?? null : null);

function Passages({ data, source, leans, said, raised, wide, onSay, onLower, onPage }: WholeProps & { source: Source; leans: Lean[] }) {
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
