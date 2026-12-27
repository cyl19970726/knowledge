import type { ReactNode } from 'react';
import type { Reading } from './sources.ts';

/** The frame around anything opened to be read: the way back, its name, and what to do while it is still coming. */
export function Reader({ reading, back, onBack, title, facts, what, children }: { reading: Reading<unknown>; back: string; onBack: () => void; title?: string; facts?: ReactNode; what: string; children: ReactNode }) {
  return <article className="dm-page" aria-busy={reading.state === 'reading'}>
    <header className="dm-page-head"><button type="button" className="dm-back" onClick={onBack}><i aria-hidden="true">‹</i>{back}</button>{title && <h2>{title}</h2>}{facts}</header>
    {reading.state === 'read' ? children : <Waiting {...{ reading, what }} />}
  </article>;
}
export function Waiting({ reading, what }: { reading: Exclude<Reading<unknown>, { state: 'read' }>; what: string }) {
  return <p className="dm-kind" role="status">{reading.state === 'reading' ? `正在取${what}` : <>{what}没取到<button type="button" className="dm-again-read" onClick={reading.again}>再取一次</button></>}</p>;
}
