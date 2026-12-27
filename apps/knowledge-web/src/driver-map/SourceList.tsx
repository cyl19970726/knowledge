import { Catalogue, grouped, type Way } from './Catalogue.tsx';
import { byName } from './letters.ts';
import { None, Waiting } from './Reader.tsx';
import { refKey, useRead } from './sources.ts';
import type { HomeData, Lean, Reads, SourceRow } from './types.ts';
import { dayOf, dayWord, SOURCE_KIND } from './words.ts';

type Props = { data: HomeData; listSources: Reads['listSources']; by: string | null; only: string | null; onView: (change: { by?: string | null; only?: string | null }) => void; onSource: (source: SourceRow['ref']) => void };
/** Every source, the most recent first. */
export function SourceList({ data, listSources, by, only, onView, onSource }: Props) {
  const reading = useRead(() => listSources(data), 'sources', listSources), now = data.asOf;
  if (reading.state !== 'read') return <Waiting reading={reading} what="原件" />;
  if (!reading.result.length) return <None what="原件" />;
  const newest = (a: SourceRow, b: SourceRow) => { const x = a.features.publishedAt ?? '', y = b.features.publishedAt ?? ''; return x < y ? 1 : x > y ? -1 : 0; };
  const month = ({ features: { publishedAt } }: SourceRow) => { if (!publishedAt) return '没写哪天'; const [year, at] = dayOf(publishedAt).split('-').map(Number); return `${year === Number(dayOf(now).slice(0, 4)) ? '' : `${year} 年 `}${at} 月`; };
  const who = (row: SourceRow) => row.features.publisher ?? '不知道谁发的';
  const ways: Way<SourceRow>[] = [
    { id: 'day', name: '按哪天发的', groupsOf: rows => grouped([...rows].sort(newest), month) },
    { id: 'who', name: '按谁发的', groupsOf: rows => grouped([...rows].sort((a, b) => byName(who(a), who(b)) || newest(a, b)), who) },
  ];
  return <Catalogue label="原件" rows={reading.result} {...{ ways, by, only, onView }} kinds={SOURCE_KIND} kindOf={row => row.features.kind} keyOf={row => refKey(row.ref)}>{row =>
    <button type="button" className="dm-entry" data-focus={`source:${refKey(row.ref)}`} onClick={() => onSource(row.ref)}>
      <span className="dm-ask-text"><strong>{row.title ?? who(row)}</strong><span>{[row.title && who(row), SOURCE_KIND[row.features.kind], dayWord(row.features.publishedAt, now)].filter(Boolean).join('，')}</span></span>
      {row.leans ? <LeanCount leans={row.leans} /> : <span className="dm-lean">{leaningWord(row.leaningClaims)}</span>}
    </button>}
  </Catalogue>;
}

/** The service counts the claims that lean on a source whether or not it lets them be read. */
export const leaningWord = (claims: number): string => claims ? `${claims} 条判断靠它` : '没有判断靠它';
const DOTS = 10;
/** Sentences, not passages: one that leans on two passages of a source counts once. */
export function leanCount(leans: Lean[]): { supports: number; opposes: number } {
  const count = (against: boolean) => new Set(leans.filter(lean => lean.against === against).map(lean => lean.claim ? lean.said : lean.text)).size;
  return { supports: count(false), opposes: count(true) };
}
export function LeanCount({ leans }: { leans: Lean[] }) {
  const { supports, opposes } = leanCount(leans), dots = (count: number) => Array.from({ length: Math.min(DOTS, count) }, (_, i) => i);
  if (!leans.length) return <span className="dm-lean">没有话靠它</span>;
  return <span className="dm-lean dm-backing"><i aria-hidden="true">{dots(supports).map(i => <b key={i} />)}{dots(opposes).map(i => <b key={`x${i}`} data-against />)}</i>{[supports && `${supports} 句靠它`, opposes && `反对 ${opposes} 句`].filter(Boolean).join('，')}</span>;
}
