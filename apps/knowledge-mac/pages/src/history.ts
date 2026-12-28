// Where the reader is and where they have been. One step is a page with whatever is open beside it; going back gives both, as they were left.
import type { Panel } from './because.ts';

export type Place = { page: 'topic'; topic: string } | /** How its claims hang together. */ { page: 'chain'; topic: string } | { page: 'thing'; topic: string; id: string } | { page: 'source'; topic: string; source: string; passage: string | null };
/** How the reader left a page: how far down it was, null before it was ever drawn, how far a drawing wider than the page was moved sideways, and whether every open question was shown. */
type Left = { scroll: number | null; across: number; unfolded: boolean };
export type Step = Left & { at: Place; /** What the way back calls it. */ name: string; panel: Panel | null };
export type History = { steps: readonly Step[]; now: number };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const arrive = (at: Place, name: string): Step => ({ at, name, panel: null, scroll: null, across: 0, unfolded: false });
export const begin = (at: Place, name: string): History => ({ steps: [arrive(at, name)], now: 0 });
export const current = (history: History): Step => history.steps[history.now]!;
const push = (history: History, step: Step): History => ({ steps: [...history.steps.slice(0, history.now + 1), step], now: history.now + 1 });
const change = (history: History, to: Partial<Step>, index = history.now): History => ({ ...history, steps: history.steps.map((step, i) => i === index ? { ...step, ...to } : step) });

/** A name leads to a page, an origin to its passage. Going where one is already only closes what is open beside it. */
export const go = (history: History, at: Place, name: string): History => same(at, current(history).at) ? close(history) : push(history, arrive(at, name));
/** A sentence or a line opens beside the page, which does not move. */
export const open = (history: History, panel: Panel): History => same(panel, current(history).panel) ? history : push(history, { ...current(history), panel });
/** Goes back to before anything was opened beside this page, so that forward opens it again. The page itself has been read on since, and stays as it is. */
export function close(history: History): History {
  const { at, panel, scroll, across, unfolded } = current(history);
  if (!panel) return history;
  for (let i = history.now - 1; i >= 0 && same(history.steps[i]!.at, at); i -= 1) if (!history.steps[i]!.panel) return { ...change(history, { scroll, across, unfolded }, i), now: i };
  return change(history, { panel: null });
}
/** Remembers where the page was, before leaving it. */
export const left = (history: History, scroll: number, across = 0): History => current(history).scroll === scroll && current(history).across === across ? history : change(history, { scroll, across });
export const unfold = (history: History): History => change(history, { unfolded: true });
export const canBack = (history: History): boolean => history.now > 0;
export const canForward = (history: History): boolean => history.now < history.steps.length - 1;
export const back = (history: History): History => canBack(history) ? { ...history, now: history.now - 1 } : history;
export const forward = (history: History): History => canForward(history) ? { ...history, now: history.now + 1 } : history;

const subject = (at: Place) => at.page === 'source' ? 'source' : at.page === 'thing' ? `thing ${at.id}` : at.page === 'chain' ? `chain ${at.topic}` : `topic ${at.topic}`;
/** The page this one was come to from. Turning over sources is still being among the sources. */
export function cameFrom(history: History): { index: number; name: string } | null {
  const here = subject(current(history).at);
  for (let i = history.now - 1; i >= 0; i -= 1) if (subject(history.steps[i]!.at) !== here) return { index: i, name: history.steps[i]!.name };
  return null;
}
export const jump = (history: History, index: number): History => history.steps[index] ? { ...history, now: index } : history;
