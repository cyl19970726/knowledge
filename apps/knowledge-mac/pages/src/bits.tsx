// The small parts every page is made of.
import type { Cite, Claim } from '@commerce/knowledge-contracts/v2';
import type { ReactNode } from 'react';
import type { Panel } from './because.ts';
import type { Place } from './history.ts';
import { isShaken, nowOf } from './leans.ts';
import type { Why } from './library.ts';
import { claimKey, refKey, type TopicData } from './reads.ts';
import { lackWord, LEVEL, passageNo, sourceName, tagsOf, wordsIn } from './words.ts';

/** The three ways on from anything: a name changes the page, a sentence or a line opens beside it, an origin turns to its passage. */
export type Ways = { onGo: (at: Place, name: string) => void; onOpen: (panel: Panel) => void; /** What is open beside the page. */ panel: Panel | null; /** Whether every open question is shown, and how to get there. */ unfolded: boolean; onUnfold: () => void };
export const claimPanelOf = (claim: Pick<Claim, 'id' | 'version'>): Panel => ({ kind: 'claim', id: claimKey(claim) });
export const isOpen = (panel: Panel | null, claim: Pick<Claim, 'id' | 'version'>): boolean => panel?.kind === 'claim' && panel.id === claimKey(claim);

const ICONS = {
  original: <><path d="M9 2H24V20" /><path d="M4 7H19V26H4Z" /><path d="M8 13H15M8 18H15" /></>, back: <path d="M17 5L8 14L17 23" />, forward: <path d="M11 5L20 14L11 23" />,
  sidebar: <><rect x="3" y="5" width="22" height="18" rx="4" /><path d="M11 5V23" /></>, web: <><path d="M3 14C8 6 20 6 25 14C20 22 8 22 3 14Z" /><circle cx="14" cy="14" r="3.5" /></>, close: <path d="M6 6L22 22M22 6L6 22" />,
};
export const Icon = ({ of, size = 20 }: { of: keyof typeof ICONS; size?: number }) => <svg className="icon" aria-hidden="true" viewBox="0 0 28 28" width={size} height={size}>{ICONS[of]}</svg>;

/** Breaks between words. A piece too long to keep whole may still break. */
export const Text = ({ children }: { children: string }) => <>{wordsIn(children).map((word, i) => word.length > 9 ? word : <span key={i} className="word">{word}</span>)}</>;
/** What is worth a mark: the state of a claim, and that something it leans on no longer holds where the library has not said so yet. */
export const Tags = ({ data, claim }: { data: Pick<TopicData, 'versions'>; claim: Claim }) => <>{[...tagsOf(claim), ...claim.state !== 'needs_review' && isShaken(data.versions, claim) ? ['要重看'] : []].map(tag => <span key={tag} className="tag">{tag}</span>)}</>;
/** The three boxes of how sure something is. */
export const Sure = ({ level }: { level: keyof typeof LEVEL | null }) => <span className="sure" aria-hidden="true">{[1, 2, 3].map(step => <i key={step} data-full={(level !== null && step <= LEVEL[level]) || undefined} />)}</span>;

/** An origin: which source, which passage. It turns to that passage. */
export function Origin({ data, cite, onGo, children }: { data: TopicData; cite: Cite; onGo: Ways['onGo']; children?: ReactNode }) {
  const name = sourceName(data.named.find(line => line.sourceRef.objectId === cite.sourceRef.objectId));
  return <div className="origin"><span className="from"><Icon of="original" /><button type="button" className="link" onClick={() => onGo({ page: 'source', topic: data.topic.id, source: refKey(cite.sourceRef), passage: cite.passage }, name)}><span className="cut">{name}</span><span className="passage">第 {passageNo(cite.passage)} 段</span></button></span>{children}</div>;
}
/** One sentence of the library with where it comes from. Pressing the sentence opens what it stands on. One that has been put otherwise since says so, and gives the new wording. */
export function Sentence({ data, claim, ways: { onGo, onOpen, panel } }: { data: TopicData; claim: Claim; ways: Ways }) {
  const cite = claim.view?.saidIn ?? claim.supports[0], now = nowOf(data.versions, claim);
  return <li className="says"><button type="button" className="sentence" aria-pressed={isOpen(panel, claim)} onClick={() => onOpen(claimPanelOf(claim))}><Text>{claim.text}</Text></button>
    {cite ? <Origin {...{ data, cite, onGo }}><Tags {...{ data, claim }} /></Origin> : <div className="origin"><Tags {...{ data, claim }} /></div>}{now !== undefined && <Since {...{ data, now, ways: { onOpen, panel } }} />}</li>;
}
/** The wording that took the place of another, or that it did not come. */
export const Since = ({ data, now, ways: { onOpen, panel } }: { data: TopicData; now: Claim | null; ways: Pick<Ways, 'onOpen' | 'panel'> }) => now === null ? <div className="since"><span>现在那句没读到</span></div> : <div className="since"><span>现在说的是</span><button type="button" className="sentence" aria-pressed={isOpen(panel, now)} onClick={() => onOpen(claimPanelOf(now))}><Text>{now.text}</Text></button><div className="origin"><Tags {...{ data, claim: now }} /></div></div>;
/** Something could not be read. It never looks like there being nothing. `some`: a part of it did come. */
export const Lost = ({ why, what, some, after = '', onAgain }: { why: Why; what: string; some?: boolean; /** What else to say of it. */ after?: string; onAgain?: () => void }) => <p className="lost" role="status"><span>{`${lackWord(why, what, some)}${after}`}</span>{/* What the library does not say it will not say the next time either. */}{onAgain && why !== 'untold' && <button type="button" className="push" onClick={onAgain}>再读一次</button>}</p>;
/** It is being read. Nothing is said of what comes at once: the style shows this only after a moment. */
export const Waiting = ({ what }: { what: string }) => <p className="nothing waiting" role="status">{`正在读${what}`}</p>;

/** Six steps, as many of them dark as have been begun. Where that is not known, one ring without steps. */
export function Ring({ done, of }: { done: number | null; of: number }) {
  if (done === null) return <svg className="ring" role="img" aria-label="正在查" viewBox="0 0 40 40" width={40} height={40}><circle cx={20} cy={20} r={15} /></svg>;
  const turn = 2 * Math.PI / of, gap = 0.087, spot = (angle: number) => `${(20 + 15 * Math.cos(angle)).toFixed(2)} ${(20 + 15 * Math.sin(angle)).toFixed(2)}`;
  return <svg className="ring" role="img" aria-label="正在查" viewBox="0 0 40 40" width={40} height={40}>{Array.from({ length: of }, (_, i) => <path key={i} data-on={i < done || undefined} d={`M${spot(-Math.PI / 2 + i * turn + gap)}A15 15 0 0 1 ${spot(-Math.PI / 2 + (i + 1) * turn - gap)}`} />)}</svg>;
}
