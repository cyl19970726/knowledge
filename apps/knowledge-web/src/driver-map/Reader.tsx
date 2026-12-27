import type { ReactNode } from 'react';
import type { Why } from './library.ts';
import type { Reading } from './sources.ts';

/** The frame around anything opened to be read: the way back, its name, and what to do while it is still coming. */
export function Reader({ reading, back, onBack, title, facts, what, children }: { reading: Reading<unknown>; back: string; onBack: () => void; title?: string; facts?: ReactNode; what: string; children: ReactNode }) {
  return <article className="dm-page" aria-busy={reading.state === 'reading'}>
    <header className="dm-page-head"><button type="button" className="dm-back" onClick={onBack}><i aria-hidden="true">‹</i>{back}</button>{title && <h2>{title}</h2>}{facts}</header>
    {reading.state === 'read' ? children : <Waiting {...{ reading, what }} />}
  </article>;
}
export const lackWord = (why: Why, what: string): string => ({ closed: `还没有${what}`, missing: `${what}找不到了`, refused: `${what}不给看`, failed: `${what}没读到` })[why];
/** What did not come. Only what may come the next time has a button. */
export const Lack = ({ why, what, again }: { why: Why; what: string; again: () => void }) => <>{lackWord(why, what)}{why === 'failed' && <button type="button" className="dm-again-read" onClick={again}>再读一次</button>}</>;
export function Waiting({ reading, what }: { reading: Exclude<Reading<unknown>, { state: 'read' }>; what: string }) {
  return <p className="dm-kind" role="status">{reading.state === 'reading' ? `正在读${what}` : <Lack why={reading.why} again={reading.again} what={what} />}</p>;
}
/** It came, and there is nothing in it. */
export const None = ({ what }: { what: string }) => <p className="dm-kind" role="status">{lackWord('closed', what)}</p>;
