// What a claim stands on: how sure, how far it reaches, the passages for and against, and the claims it leans on.
import type { Cite, Claim, Question } from '@commerce/knowledge-contracts/v2';
import type { ReactNode } from 'react';
import { Lack } from './Reader.tsx';
import { passagesKey, passagesOf, refKey, usePassages } from './sources.ts';
import { AskGlyph, LineGlyph } from './stroke.tsx';
import type { HomeData, ReadSource, Ref } from './types.ts';
import { backingOf, claimOf, CONFIDENCE, dayWord, IMPACT, oddsWord, passageNo, periodWord, QUESTION_FROM, QUESTION_STATE, SOURCE_KIND, STATE } from './words.ts';

/** Opens a whole source, at one passage. */
export type OpenSource = (source: Ref, passage: string) => void;
type Passages = ReturnType<typeof usePassages>;
type Reads = { passages: Passages; data: HomeData; onSource: OpenSource };
const keyOf = (cite: Cite) => `${cite.sourceRef.objectId}/${cite.sourceRef.versionId}#${cite.passage}`;
const nowOf = (data: HomeData) => data.asOf;

export function Sure({ claim }: { claim: Claim }) {
  const level = claim.confidence === null ? 0 : { low: 1, medium: 2, high: 3 }[claim.confidence];
  return <span className="dm-sure"><i aria-hidden="true">{[1, 2, 3].map(step => <b key={step} data-full={step <= level || undefined} />)}</i>把握{claim.confidence ? CONFIDENCE[claim.confidence] : '还没有'}</span>;
}
export function Backing({ claim }: { claim: Claim }) {
  const { supports, opposes, text } = backingOf(claim);
  return <span className="dm-backing"><i aria-hidden="true">{Array.from({ length: supports }, (_, i) => <b key={i} />)}{Array.from({ length: opposes }, (_, i) => <b key={`x${i}`} data-against />)}</i>{text}</span>;
}

/** The tag follows the claim's state and nothing else, whatever kind of claim it is. */
export function Tagged({ claim }: { claim: Claim }) {
  const word = STATE[claim.state];
  return word ? <b className={claim.state === 'contested' ? 'dm-mark dm-two' : 'dm-mark dm-stale'}>{word}</b> : null;
}

type Stance = 'for' | 'against' | 'cited';
const STANCE: Record<Stance, string> = { for: '支持', against: '反对', cited: '原文' };
/** Passages of one source, shown together. `outright` marks the ones that say in so many words what drives what. */
function Quote({ passages, onSource, cites, stance, now, outright = false }: { passages: Passages; onSource: OpenSource; cites: Cite[]; stance: Stance; now: string; outright?: boolean }) {
  const came = passages.state === 'read' ? passages.result.get(passagesKey(passagesOf(cites)))! : null, against = stance === 'against' || undefined, label = <b>{STANCE[stance]}</b>;
  if (came === null || 'why' in came) return <figure className="dm-quote" data-against={against} aria-busy={came === null}>
    <figcaption data-reading={came === null || undefined}>{label}{came === null ? '正在读原文' : <Lack why={came.why} what="原文" again={passages.again} />}</figcaption>
  </figure>;
  const { publisher, publishedAt, kind } = came.result.features, textOf = (cite: Cite) => came.result.passages.find(passage => passage.id === cite.passage)?.text;
  return <figure className="dm-quote" data-against={against}>
    <figcaption>{label}<strong>{publisher ?? '不知道谁发的'}</strong>{SOURCE_KIND[kind]}</figcaption>
    {cites.map(cite => <blockquote key={cite.passage}>{textOf(cite) ? `“${textOf(cite)}”` : '这一段看不到了。'}</blockquote>)}
    <p>{dayWord(publishedAt, now)}，第 {cites.map(cite => passageNo(cite.passage)).join('、')} 段{outright && <em>原文明说</em>}<button type="button" className="dm-whole-source" data-focus={`source:${refKey(cites[0].sourceRef)}`} onClick={() => onSource(cites[0].sourceRef, cites[0].passage)}>看原件</button></p>
  </figure>;
}
/** Where a view was said comes first, then the passages that state it outright; two from one source are read as one. */
function quotesOf(claim: Claim): { cites: Cite[]; stance: Stance; outright: boolean }[] {
  const stated = claim.drives?.statedIn ?? [], named = new Set(stated.map(keyOf)), bySource = new Map<string, Cite[]>();
  for (const cite of stated) { const source = keyOf({ ...cite, passage: '' }); bySource.set(source, [...bySource.get(source) ?? [], cite]); }
  const said = claim.view && ![...claim.supports, ...stated].some(cite => keyOf(cite) === keyOf(claim.view!.saidIn)) ? [claim.view.saidIn] : [];
  return [
    ...said.map(cite => ({ cites: [cite], stance: 'cited' as const, outright: false })),
    ...[...bySource.values()].map(cites => ({ cites, stance: 'for' as const, outright: true })),
    ...claim.supports.filter(cite => !named.has(keyOf(cite))).map(cite => ({ cites: [cite], stance: 'for' as const, outright: false })),
    ...claim.opposes.map(cite => ({ cites: [cite], stance: 'against' as const, outright: false })),
  ];
}
function Quotes({ passages, onSource, data, claim }: Reads & { claim: Claim }) {
  const quotes = quotesOf(claim);
  return quotes.length > 0 && <div className="dm-quotes">{quotes.map(quote => <Quote key={`${quote.stance}${keyOf(quote.cites[0])}`} {...{ passages, onSource, ...quote }} now={nowOf(data)} />)}</div>;
}
/** The passages a plain sentence quotes itself. */
export function Cited({ readSource, onSource, data, cites }: { readSource: ReadSource; onSource: OpenSource; data: HomeData; cites: Cite[] }) {
  const passages = usePassages(readSource, cites.map(cite => [cite]));
  return <div className="dm-quotes">{cites.map(cite => <Quote key={`${cite.sourceRef.objectId}#${cite.passage}`} {...{ passages, onSource }} now={nowOf(data)} cites={[cite]} stance="cited" />)}</div>;
}

const DEEPEST = 3;
/** An explanation or a forecast stands on other claims; each opens to its own passages. */
function Because({ passages, onSource, data, claim, depth }: Reads & { claim: Claim; depth: number }) {
  const pillars = pillarsOf(data, claim);
  return pillars.length > 0 && <section className="dm-because"><h3>{pillars.length > 1 ? `它靠这 ${pillars.length} 句` : '它靠这句'}</h3>
    {pillars.map((pillar, i) => <details key={keyOfClaim(pillar)} open={depth === 1 && i === 0}>
      <summary><span>{pillar.text} <Tagged claim={pillar} />{pillar.supports.length > 0 && <Backing claim={pillar} />}</span></summary>
      <Quotes {...{ passages, onSource, data }} claim={pillar} />{depth < DEEPEST && <Because {...{ passages, onSource, data }} claim={pillar} depth={depth + 1} />}
    </details>)}
  </section>;
}
const pillarsOf = (data: HomeData, claim: Claim): Claim[] => claim.because.flatMap(ref => claimOf(data, ref) ?? []);
/** Every claim whose passages are shown with this one. */
const standing = (data: HomeData, claim: Claim, deeper = DEEPEST): Claim[] => [claim, ...deeper > 0 ? pillarsOf(data, claim).flatMap(pillar => standing(data, pillar, deeper - 1)) : []];
const keyOfClaim = (claim: Claim) => `${claim.id}/${claim.version}`;

/** Everything under the heading of a claim. All its passages are read as one, and what stands below them, `children` too, waits until they are here: it would move. */
export function Evidence({ readSource, onSource, data, claim, children }: { readSource: ReadSource; data: HomeData; onSource: OpenSource; claim: Claim; children?: ReactNode }) {
  const passages = usePassages(readSource, standing(data, claim).flatMap(quotesOf).map(quote => quote.cites));
  const now = nowOf(data), before = claimOf(data, claim.replaces && claim.replaces.claim), graded = claim.kind !== 'forecast' && claim.kind !== 'view';
  return <>
    {claim.forecast && <ForecastFacts {...{ data, claim }} />}
    {claim.number && <dl className="dm-question dm-table">
      <div><dt>数什么</dt><dd>{claim.number.of}</dd></div>
      <div><dt>怎么数</dt><dd>{claim.number.howCounted ?? '没写明，不能拿来比'}</dd></div>
      <div><dt>哪一段</dt><dd>{periodWord(claim.number.period, now)}</dd></div>
    </dl>}
    <p className="dm-facts">{claim.view && <span className="dm-scope">{claim.view.saidBy}的看法</span>}{graded && <Sure claim={claim} />}{claim.scope && <span className="dm-scope">管{claim.scope}</span>}<Tagged claim={claim} /></p>
    {claim.supports.length + claim.opposes.length > 0 && claim.because.length === 0 && <p className="dm-facts"><Backing claim={claim} /></p>}
    <Quotes {...{ passages, onSource, data, claim }} />
    {passages.state === 'read' && <><Because {...{ passages, onSource, data, claim }} depth={1} />
    {before && <p className="dm-before"><b>{dayWord(claim.times.learned, now)}以前</b>{before.text !== claim.text ? before.text : `${before.drives ? `${IMPACT[before.drives.weight]}，` : ''}${backingOf(before).text}`}</p>}
    {children}</>}
  </>;
}
/** What was written down before the outcome is known: the day, where to look, and what counts. */
export function ForecastFacts({ data, claim }: { data: HomeData; claim: Claim }) {
  const forecast = claim.forecast!;
  return <dl className="dm-question dm-table">
    <div><dt>哪天对</dt><dd>{dayWord(claim.times.due, nowOf(data))}</dd></div>
    <div><dt>看什么</dt><dd>{forecast.lookAt}</dd></div>
    <div><dt>去哪看</dt><dd>{forecast.where}</dd></div>
    <div><dt>算对</dt><dd>{forecast.countsAsTrue}</dd></div>
    <div><dt>算错</dt><dd>{forecast.countsAsFalse}</dd></div>
    {(forecast.saidOdds !== null || forecast.ourOdds) && <div><dt>有几成</dt><dd><Odds claim={claim} /></dd></div>}
  </dl>;
}
/** The two odds are kept apart, because they are scored apart. */
export function Odds({ claim: { forecast } }: { claim: Claim }) {
  return <span className="dm-odds">{forecast!.saidOdds !== null && <span>{forecast!.saidBy}说{oddsWord(forecast!.saidOdds)}</span>}{forecast!.ourOdds && <span>我们估{oddsWord(forecast!.ourOdds.value)}</span>}</span>;
}

export function QuestionDetail({ question, children }: { question: Question; children?: ReactNode }) {
  return <>
    <p className="dm-kind"><AskGlyph />没人查过，变成了一道题</p>
    <h2>{question.text}</h2>
    <dl className="dm-question">
      <div><dt>为什么问</dt><dd>{question.why}</dd></div>
      <div><dt>从哪来</dt><dd>{QUESTION_FROM[question.from]}</dd></div>
      <div><dt>走到哪</dt><dd>{QUESTION_STATE[question.state]}，{IMPACT[question.impact]}</dd></div>
    </dl>
    {children}
  </>;
}
/** A line's sample and its relation in words. */
export function LineKind({ look, band, children }: { look: Parameters<typeof LineGlyph>[0]['look']; band?: boolean; children: ReactNode }) {
  return <p className="dm-kind"><LineGlyph look={look} band={band} /><span>{children}{look.direction !== 'comes_before' && <>，<span className="dm-whole">{IMPACT[look.weight]}</span></>}</span></p>;
}
