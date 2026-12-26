import type { Round } from '@commerce/knowledge-contracts/v2';
import { Switch } from './Nav.tsx';
import type { HomeData } from './types.ts';
import { dayOf, STEP } from './words.ts';

type Props = { data: HomeData; topic: string; wide: boolean;
  /** The round of a past date. Back then nothing had just changed and no step was under way, so neither is shown. */ then: number | null;
  /** An open page says itself what changed on it. */ reading: boolean;
  /** Map or questions; null elsewhere. */ side: 'map' | 'questions' | null; asks: number; onSide: (side: 'map' | 'questions') => void;
  on: boolean; onChanges: () => void };
export function Top({ data, topic, wide, then, reading, side, asks, onSide, on, onChanges }: Props) {
  const round = data.rounds.at(-1), step = then === null ? round?.step ?? null : null;
  return <header className="dm-top">
    <h1 className="dm-unseen">谁在推着「{topic}」</h1>
    {round && <p className="dm-round"><StepRing step={step} /><strong>第 {then ?? round.round} 圈</strong>{step && <span>走到{STEP[step]}</span>}</p>}
    {side && asks > 0 && <Switch label="题" options={[{ id: 'map', name: '图' }, { id: 'questions', name: `小题 ${asks}` }]} on={side} onPick={onSide} />}
    {wide && then === null && <Calls data={data} />}
    {then === null && !reading && round && round.changes.length > 0 && <button type="button" className="dm-changes" data-focus="changes" aria-pressed={on} onClick={onChanges}><b className="dm-new" aria-hidden="true">变</b>这一圈变了 {round.changes.length} 处</button>}
    {data.synthetic && <span className="dm-synthetic">示例，内容是编的</span>}
  </header>;
}
/** The six steps of a round and where it is now. A finished round is full. */
function StepRing({ step }: { step: NonNullable<Round['step']> | null }) {
  const steps = Object.keys(STEP) as NonNullable<Round['step']>[], now = step === null ? steps.length : steps.indexOf(step);
  const at = (turn: number) => `${(20 + Math.sin(turn * 2 * Math.PI) * 14).toFixed(2)} ${(20 - Math.cos(turn * 2 * Math.PI) * 14).toFixed(2)}`;
  return <svg width={40} height={40} viewBox="0 0 40 40" aria-hidden="true">{steps.map((name, i) => <path key={name} data-step={i < now ? 'done' : i === now ? 'now' : 'later'} d={`M${at((i + 0.09) / 6)}A14 14 0 0 1 ${at((i + 0.91) / 6)}`} fill="none" strokeWidth={6.5} />)}</svg>;
}
/** Model calls today against the daily limit. If the round started earlier, only that round. Nothing is shown when the count is unknown. */
function Calls({ data: { rounds, now, limits: { modelCallsPerDay: limit } } }: { data: HomeData }) {
  const day = dayOf(now.asOf), isToday = (round: Round) => dayOf(round.startedAt) === day, today = rounds.length > 0 && isToday(rounds.at(-1)!);
  const calls = (today ? rounds.filter(isToday) : rounds.slice(-1)).map(round => round.spent.modelCalls);
  const known = calls.flatMap(count => count.state === 'known' ? [count.value] : []), total = known.reduce((a, b) => a + b, 0);
  if (!known.length || known.length < calls.length) return null;
  return <p className="dm-calls">{today ? '今天' : '这一圈'}调了 <b>{total}</b> 次{today && <><i aria-hidden="true"><i style={{ width: `${Math.min(100, total / Math.max(1, limit) * 100)}%` }} /></i>上限 {limit}</>}</p>;
}
