import type { Claim, DriverMap, Page, Sentence } from '@commerce/knowledge-contracts/v2';
import { useEffect, useRef } from 'react';
import { Backing, Evidence, LineKind, Odds, QuestionDetail, Quote, Tagged, type OpenSource } from './Evidence.tsx';
import type { OpenPage } from './DetailPanel.tsx';
import { showPicked } from './focus.ts';
import { JustChanged } from './Guard.tsx';
import { lineId } from './layout.ts';
import { stopsOf } from './past.ts';
import type { Picked } from './picked.ts';
import { Reader } from './Reader.tsx';
import { Sheet } from './Sheet.tsx';
import { usePage, useSource } from './sources.ts';
import { KIND_WORD, KindGlyph } from './stroke.tsx';
import type { HomeData, ReadPage, ReadSource, Ref } from './types.ts';
import { claimOf, dayOf, dayWord, loopsWith, momentWord, PAGE_KIND, QUESTION_STATE, relationIn, relationOf } from './words.ts';

type Props = { data: HomeData; map: DriverMap; /** The date the page is read as of; null is now. */ at: string | null; pageId: string; said: string | null; /** Whether a tap here has raised the sheet on a phone. */ raised: boolean; wide: boolean; back: string;
  readPage: ReadPage; readSource: ReadSource; onSay: (said: string) => void; onLower: () => void; onPage: OpenPage; onSource: OpenSource; onBack: () => void; onPick: (picked: Picked) => void; onAgain: () => Promise<void> };
type Mark = '改了' | '新加';

/** A page, sentence by sentence. Picking a sentence shows the passages it stands on. */
export function PageView(props: Props) {
  const { data, map, at, pageId, readPage, back, onBack } = props, past = at !== null;
  const reading = usePage(readPage, pageId, at ?? undefined), page = reading.state === 'read' ? reading.result : null;
  return <Reader {...{ reading, back, onBack }} what="这张页" title={page?.title ?? map.nodes.find(node => node.pageRef?.objectId === pageId)?.name} facts={<>
    {past && <p className="dm-then">{momentWord(at, stopsOf(data.now))}以为的</p>}
    {page && <PageFacts data={data} page={page} past={past} />}
  </>}>{page && <PageBody {...props} page={page} past={past} />}</Reader>;
}

const claimIn = (data: HomeData, sentence: Sentence) => claimOf(data, sentence.claim);
/** What this round did to a sentence, as the round reports it. */
export function markOf(data: HomeData, sentence: Sentence): Mark | null {
  const change = sentence.claim && data.rounds.at(-1)?.changes.find(item => item.claim && lineId({ claim: item.claim }) === lineId({ claim: sentence.claim! }));
  return !change ? null : change.kind === 'claim_added' ? '新加' : change.kind === 'claim_changed' ? '改了' : null;
}
function PageFacts({ data, page, past }: { data: HomeData; page: Page; past: boolean }) {
  const marks = past ? [] : page.sentences.map(sentence => markOf(data, sentence)), count = (mark: Mark) => marks.filter(item => item === mark).length;
  const words = [count('改了') && `改了 ${count('改了')} 句`, count('新加') && `新加 ${count('新加')} 句`].filter(Boolean).join('，');
  return <p className="dm-page-facts"><span>{PAGE_KIND[page.kind]}，{dayWord(page.publishedAt, data.now.asOf)}写的</span>{words && <span className="dm-page-new">这一圈{words}</span>}</p>;
}

/** The other pages its sentences name, heaviest first. */
export function linkedPages(data: HomeData, page: Page): { name: string; pageRef: Ref }[] {
  const ends = page.sentences.flatMap(sentence => { const drives = claimIn(data, sentence)?.drives; return drives ? [drives.from, drives.to].map(end => ({ ...end, weight: drives.weight })) : []; });
  const seen = new Set([page.pageRef.objectId]);
  return ends.sort((a, b) => b.weight - a.weight).flatMap(({ name, pageRef }) => { if (!pageRef || seen.has(pageRef.objectId)) return []; seen.add(pageRef.objectId); return [{ name, pageRef }]; });
}
/** The sentence or open question the address names; on a wide screen, otherwise the first sentence of the current view, so the passages are never blank. */
export function spotOf(page: Page, said: string | null, wide: boolean): string | null {
  const named = page.sentences.find(sentence => sentence.id === said || (sentence.claim && lineId({ claim: sentence.claim }) === said));
  if (named) return named.id;
  if (said?.startsWith('u') && page.unknowns[Number(said.slice(1))]) return said;
  return wide ? page.now[0] ?? page.sentences[0]?.id ?? null : null;
}

function PageBody(props: Props & { page: Page; past: boolean }) {
  const { data, page, past, said, raised, wide, readSource, onLower, onPage } = props, spot = spotOf(page, said, wide), now = data.now.asOf;
  // The address may name the picked sentence by its claim. Tapping it again changes nothing there.
  const onSay = (id: string) => props.onSay(id === spot && said ? said : id);
  const lead = page.sentences.filter(sentence => page.now.includes(sentence.id)), rest = page.sentences.filter(sentence => !page.now.includes(sentence.id));
  const forecasts = page.sentences.flatMap(sentence => { const claim = claimIn(data, sentence); return claim?.forecast ? [{ sentence, claim }] : []; }), linked = linkedPages(data, page);
  const body = useRef<HTMLDivElement>(null);
  // Arriving from a line on the map, the sentence may be further down.
  useEffect(() => { if (said) showPicked(body.current); }, [page]);
  const row = (sentence: Sentence) => <SentenceRow key={sentence.id} {...{ sentence, readSource, now }} claim={claimIn(data, sentence)} on={spot === sentence.id} mark={past ? null : markOf(data, sentence)} stale={page.needsReview.includes(sentence.id)} onSay={onSay} />;
  const spotted = page.sentences.find(sentence => sentence.id === spot), asked = spot?.startsWith('u') ? page.unknowns[Number(spot.slice(1))] : undefined, question = asked && data.questions.find(item => item.id === asked.questionId);
  const panel = spotted ? <SentenceDetail {...props} sentence={spotted} /> : question ? <QuestionDetail question={question} /> : null;
  return <div className="dm-page-body">
    <div className="dm-paper" ref={body}>
      {linked.length > 0 && <nav className="dm-linked" aria-label="连着的页"><b>连着</b>{linked.map(({ name, pageRef }) => <button key={pageRef.objectId} type="button" data-focus={`page:${pageRef.objectId}`} onClick={() => onPage(pageRef)}>{name}</button>)}</nav>}
      {page.legacy && <div className="dm-legacy">{page.legacy.body}</div>}
      {lead.length > 0 && <ul className="dm-says dm-lead" aria-label="现在的看法">{lead.map(row)}</ul>}
      {rest.length > 0 && <ul className="dm-says">{rest.map(row)}</ul>}
      {page.unknowns.length > 0 && <section className="dm-section"><h3>还不知道</h3><ul className="dm-says">{page.unknowns.map((unknown, i) => <UnknownRow key={unknown.text} text={unknown.text} state={data.questions.find(item => item.id === unknown.questionId)?.state} on={spot === `u${i}`} onSay={() => onSay(`u${i}`)} />)}</ul></section>}
      {forecasts.length > 0 && <section className="dm-section"><h3>到时候对一对</h3><div className="dm-dues">{forecasts.map(({ sentence, claim }) => <DueCard key={sentence.id} claim={claim} />)}</div></section>}
    </div>
    {wide ? panel && <aside className="dm-pane dm-detail" aria-label="这句靠的原文" aria-live="polite">{panel}</aside> : raised && panel && <Sheet key={spot} onClose={onLower}>{panel}</Sheet>}
  </div>;
}

function UnknownRow({ text, state, on, onSay }: { text: string; state: keyof typeof QUESTION_STATE | undefined; on: boolean; onSay: () => void }) {
  const inside = <><span className="dm-glyph dm-kind-glyph" aria-hidden="true"><i data-open>?</i></span><span className="dm-text">{text}</span>{state && <span className="dm-foot"><span className="dm-scope">{QUESTION_STATE[state]}</span></span>}</>;
  return <li>{state ? <button type="button" className="dm-sentence" aria-pressed={on} onClick={onSay}>{inside}</button> : <div className="dm-sentence">{inside}</div>}</li>;
}
function SentenceRow({ sentence, claim, readSource, now, on, mark, stale, onSay }: { sentence: Sentence; claim: Claim | undefined; readSource: ReadSource; now: string; on: boolean; mark: Mark | null; stale: boolean; onSay: (said: string) => void }) {
  const kind = claim && KIND_WORD[claim.kind];
  return <li><button type="button" className="dm-sentence" aria-pressed={on} data-mark={mark ?? undefined} onClick={() => onSay(sentence.id)}>
    <KindGlyph claim={claim} />
    <span className="dm-text">{kind && <span className="dm-unseen">{kind}：</span>}{sentence.text}{mark && ' '}{mark && <b className="dm-mark">{mark}</b>}{stale && ' '}{stale && <b className="dm-mark dm-stale">待重看</b>}</span>
    <span className="dm-foot">{claim ? <Footing claim={claim} now={now} /> : sentence.cites.length > 0 && <Origin {...{ readSource, now }} cite={sentence.cites[0]} more={sentence.cites.length - 1} />}</span>
  </button></li>;
}
/** The short answer to "says who?" at the end of a row. */
function Footing({ claim, now }: { claim: Claim; now: string }) {
  if (claim.state === 'contested') return <Tagged claim={claim} />;
  if (claim.forecast) return <span className="dm-origin">{claim.state === 'came_true' ? '说中了' : claim.state === 'came_false' ? '没说中' : `${dayWord(claim.times.due, now)}对`}</span>;
  if (claim.because.length > 0) return <span className="dm-origin">靠 {claim.because.length} 句判断</span>;
  if (claim.view) return <span className="dm-origin">{claim.view.saidBy}说的</span>;
  return <Backing claim={claim} />;
}
function Origin({ readSource, cite, more, now }: { readSource: ReadSource; cite: Sentence['cites'][number]; more: number; now: string }) {
  const reading = useSource(readSource, [cite]);
  if (reading.state !== 'read') return null;
  const { publisher, publishedAt } = reading.result.features;
  return <span className="dm-origin">{publisher ?? '不知道谁发的'}{publishedAt && `，${dayWord(publishedAt, now)}`}{more > 0 && `，另有 ${more} 处`}</span>;
}

function SentenceDetail({ data, map, sentence, readSource, onSource, onPick, onAgain }: Props & { sentence: Sentence }) {
  const claim = claimIn(data, sentence), now = data.now.asOf, edge = claim && map.edges.find(item => lineId(item) === lineId({ claim }));
  if (sentence.claim && !claim) return <><h2>{sentence.text}</h2><JustChanged key={sentence.id} onAgain={onAgain} /></>;
  if (!claim) return <><h2>{sentence.text}</h2><div className="dm-quotes">{sentence.cites.map(cite => <Quote key={`${cite.sourceRef.objectId}#${cite.passage}`} {...{ readSource, onSource, now }} cites={[cite]} stance="cited" />)}</div></>;
  return <>
    <h2>{claim.text}</h2>
    {claim.drives && <LineKind look={edge ?? { ...claim.drives, solid: claim.confidence !== 'low' }} band={edge && loopsWith(map, edge).length > 0}>{edge ? relationOf(map, edge) : relationIn(data, claim.drives)}</LineKind>}
    <Evidence {...{ readSource, onSource, data, claim }} />
    {edge && <div className="dm-actions"><button type="button" className="dm-go" onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>在图上看这条线</button></div>}
  </>;
}

/** A forecast as a leaf of a calendar: the day it is checked, and what will count. */
function DueCard({ claim }: { claim: Claim }) {
  const [year, month, day] = dayOf(claim.times.due!).split('-').map(Number), forecast = claim.forecast!;
  return <div className="dm-due">
    <p className="dm-leaf"><span>{year} 年</span><strong>{month} 月 {day} 日</strong></p>
    <dl><div><dt>看什么</dt><dd>{forecast.lookAt}</dd></div><div><dt>去哪看</dt><dd>{forecast.where}</dd></div><div><dt>算对</dt><dd>{forecast.countsAsTrue}</dd></div></dl>
    <Odds claim={claim} />
  </div>;
}
