// One sentence of what is being read, and what it stands on. Used by a page and by a thing that has none.
import type { Claim, DriverMap, Source } from '@commerce/knowledge-contracts/v2';
import type { ReactNode } from 'react';
import { Backing, Evidence, LineKind, Tagged, type OpenSource } from './Evidence.tsx';
import { lineId } from './layout.ts';
import type { Picked } from './picked.ts';
import { KIND_WORD, KindGlyph } from './stroke.tsx';
import type { HomeData, ReadSource } from './types.ts';
import { dayWord, loopsWith, relationIn, relationOf } from './words.ts';

export type Mark = '改了' | '新加';
/** What this round did to a claim, as the round reports it. */
export function markOf(data: HomeData, { claim }: { claim: Pick<Claim, 'id' | 'version'> | null }): Mark | null {
  const change = claim && data.rounds.at(-1)?.changes.find(item => item.claim && lineId({ claim: item.claim }) === lineId({ claim }));
  return !change ? null : change.kind === 'claim_added' ? '新加' : change.kind === 'claim_changed' ? '改了' : null;
}

export function SentenceRow({ text, claim, origin, now, on, mark, stale, onSay }: { text: string; claim: Claim | undefined; /** Where a sentence without a claim comes from. */ origin?: ReactNode; now: string; on: boolean; mark: Mark | null; stale: boolean; onSay: () => void }) {
  const kind = claim && KIND_WORD[claim.kind];
  return <li><button type="button" className="dm-sentence" aria-pressed={on} data-mark={mark ?? undefined} onClick={onSay}>
    <KindGlyph claim={claim} />
    <span className="dm-text">{kind && <span className="dm-unseen">{kind}：</span>}{text}{mark && ' '}{mark && <b className="dm-mark">{mark}</b>}{stale && ' '}{stale && <b className="dm-mark dm-stale">待重看</b>}</span>
    <span className="dm-foot">{claim ? <Footing claim={claim} now={now} /> : origin}</span>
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
export function Origin({ source: { features: { publisher, publishedAt } }, more, now }: { source: Source; more: number; now: string }) {
  return <span className="dm-origin">{publisher ?? '不知道谁发的'}{publishedAt && `，${dayWord(publishedAt, now)}`}{more > 0 && `，另有 ${more} 处`}</span>;
}

/** A claim with everything it stands on, and the way to its line on the map. */
export function ClaimDetail({ data, map, claim, readSource, onSource, onPick }: { data: HomeData; map: DriverMap | null; claim: Claim; readSource: ReadSource; onSource: OpenSource; onPick: (picked: Picked) => void }) {
  const edge = map?.edges.find(item => lineId(item) === lineId({ claim }));
  return <>
    <h2>{claim.text}</h2>
    {claim.drives && <LineKind look={edge ?? { ...claim.drives, solid: claim.confidence !== 'low' }} band={edge && loopsWith(map!, edge).length > 0}>{edge ? relationOf(map!, edge) : relationIn(data, claim.drives)}</LineKind>}
    <Evidence {...{ readSource, onSource, data, claim }}>
      {edge && <div className="dm-actions"><button type="button" className="dm-go" onClick={() => onPick({ kind: 'line', id: lineId(edge) })}>在图上看这条线</button></div>}
    </Evidence>
  </>;
}
