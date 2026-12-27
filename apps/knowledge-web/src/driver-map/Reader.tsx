import { createContext, useContext, type ReactNode } from 'react';
import { keepFocus } from './focus.ts';
import type { Why } from './library.ts';
import type { Reading } from './sources.ts';
import { lackWord } from './words.ts';

/** The frame around anything opened to be read: the way back, its name, and what to do while it is still coming. */
export function Reader({ reading, back, onBack, title, facts, what, children }: { reading: Reading<unknown>; back: string; onBack: () => void; title?: string; facts?: ReactNode; what: string; children: ReactNode }) {
  return <article className="dm-page" aria-busy={reading.state === 'reading'}>
    <header className="dm-page-head"><button type="button" className="dm-back" onClick={onBack}><i aria-hidden="true">‹</i>{back}</button>{title && <h2>{title}</h2>}{facts}</header>
    {reading.state === 'read' ? children : <Waiting {...{ reading, what }} />}
  </article>;
}
/** Words, and after them what can be done about it. */
export type Said = { said: string; /** Set large, as at the top of the home page. */ loud?: boolean; also?: ReactNode };
export const Words = ({ said, loud, also }: Said) => <>{loud ? <strong>{said}</strong> : said}{also}</>;
/** Adds the way to hand over a new connection file, set by the entry. It takes the words too: once a file turns out wrong, that is said instead of them. The sample never needs one. */
export const Rejoin = createContext<((it: Said) => ReactNode) | null>(null);
export function OrRejoin(it: Said) { const rejoin = useContext(Rejoin); return rejoin ? rejoin(it) : <Words {...it} />; }
/** Pressing it takes it away, so the focus is looked after. */
export const Again = ({ onAgain, name = '再读一次' }: { onAgain: () => void; name?: string }) => <button type="button" className="dm-again-read" onClick={event => { keepFocus(event.currentTarget); onAgain(); }}>{name}</button>;
/** What did not come, why, and what can be done about it. Only what may come the next time can be read again. */
export function Lack({ why, what, again, loud }: { why: Why; what: string; again: () => void; loud?: boolean }) {
  const said = lackWord(why, what);
  return why === 'expired' || why === 'barred' ? <OrRejoin {...{ said, loud }} /> : <Words {...{ said, loud }} also={why === 'failed' && <Again onAgain={again} />} />;
}
export function Waiting({ reading, what }: { reading: Exclude<Reading<unknown>, { state: 'read' }>; what: string }) {
  return <p className="dm-kind" data-reading={reading.state === 'reading' || undefined} role="status">{reading.state === 'reading' ? `正在读${what}` : <Lack why={reading.why} again={reading.again} what={what} />}</p>;
}
/** It came, and there is nothing in it. */
export const None = ({ what }: { what: string }) => <p className="dm-kind" role="status">{lackWord('closed', what)}</p>;
