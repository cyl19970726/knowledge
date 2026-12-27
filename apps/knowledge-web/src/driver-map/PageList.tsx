import { Catalogue, grouped, type Way } from './Catalogue.tsx';
import type { OpenPage } from './DetailPanel.tsx';
import { byName, letterOf } from './letters.ts';
import { lackWord, None, Waiting } from './Reader.tsx';
import { useRead } from './sources.ts';
import type { HomeData, PageRow, Reads } from './types.ts';
import { dayWord, PAGE_KIND } from './words.ts';

type Props = { data: HomeData; listPages: Reads['listPages']; by: string | null; only: string | null; onView: (change: { by?: string | null; only?: string | null }) => void; onPage: OpenPage };
const PILLS = 3;
/** Every page, the most recently changed round first. */
export function PageList({ data, listPages, by, only, onView, onPage }: Props) {
  const reading = useRead(() => listPages(data), 'pages', listPages), { asOf } = data, now = data.now?.round ?? null;
  if (reading.state !== 'read') return <Waiting reading={reading} what="页" />;
  if (!reading.result.length) return <None what="页" />;
  const dayIn = (round: number | undefined) => { const day = round === undefined ? undefined : round === now ? asOf : data.now?.goBackTo.find(stop => stop.round === round)?.asOf; return day && dayWord(day, asOf); };
  const ways: Way<PageRow>[] = [
    { id: 'round', name: '按哪一圈改的', groupsOf: rows => grouped([...rows].sort((a, b) => (b.changedIn[0] ?? 0) - (a.changedIn[0] ?? 0) || byName(a.title, b.title)), row => row.changedIn.length ? `第 ${row.changedIn[0]} 圈` : '没记哪一圈', row => dayIn(row.changedIn[0])) },
    { id: 'name', name: '按名字', groupsOf: rows => grouped([...rows].sort((a, b) => byName(a.title, b.title)), row => letterOf(row.title)) },
  ];
  return <Catalogue label="页" rows={reading.result} {...{ ways, by, only, onView }} kinds={PAGE_KIND} kindOf={row => row.kind} keyOf={row => row.pageRef.objectId}>{row =>
    <button type="button" className="dm-entry" data-focus={`page:${row.pageRef.objectId}`} onClick={() => onPage(row.pageRef)}>
      <span className="dm-ask-text"><strong>{row.title}{row.needsReview > 0 && <> <b className="dm-mark dm-stale">{row.needsReview} 句待重看</b></>}</strong>{row.lost ? <span>{lackWord('failed', '这张页')}</span> : row.now && <span>{row.now}</span>}</span>
      <Rounds rounds={row.changedIn} now={now} />
    </button>}
  </Catalogue>;
}
function Rounds({ rounds, now }: { rounds: number[]; now: number | null }) {
  if (!rounds.length) return null;
  return <span className="dm-rounds">第 {rounds.slice(0, PILLS).map((round, i) => <span key={round}>{i > 0 && <span className="dm-unseen">、</span>}<b data-now={round === now || undefined}>{round}</b></span>)} 圈改过{rounds.length > PILLS && `，再早 ${rounds.length - PILLS} 次`}</span>;
}
