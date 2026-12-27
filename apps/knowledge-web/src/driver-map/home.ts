// The home page that is being shown, outside React, so that which answer counts does not hang on when something was drawn.
import { NotRead, whyOf } from './library.ts';
import type { Reading } from './sources.ts';
import type { HomeData, Part, Reads } from './types.ts';

export type Shown = Reading<HomeData> & { topic: string | null };
export type Home = {
  get: () => Shown; watch: (notify: () => void) => () => void;
  /** Turns to a topic, or to the first one asked. What an earlier topic answers from then on is dropped. */
  open: (topic: string | null) => void;
  /** Reads the same topic again and leaves what is shown until all of it has come. */
  refresh: () => Promise<void>;
};
/** What of it can be drawn for a topic, if all of it has come. */
export const cameFor = (shown: Shown, topic: string | null): HomeData | null => shown.state === 'read' && shown.topic === topic ? shown.result : null;
export function homeOf(readHome: Reads['readHome'], first: string | null = null): Home {
  const watching = new Set<() => void>();
  let shown!: Shown, turn = 0;
  const show = (next: Shown) => { shown = next; for (const notify of [...watching]) notify(); };
  const open = (topic: string | null) => {
    const mine = ++turn, got = readHome({ topic });
    if (!(got instanceof Promise)) return show({ topic, state: 'read', result: got });
    show({ topic, state: 'reading' });
    got.then(result => { if (mine === turn) show({ topic, state: 'read', result }); }, error => { if (mine === turn) show({ topic, state: 'failed', why: whyOf(error), again: () => open(topic) }); });
  };
  const refresh = async () => {
    const mine = ++turn, { topic } = shown, before = shown.state === 'read' ? shown.result : null, result = await readHome({ topic });
    if (mine !== turn) return;
    // What is on the page is not given up for an answer that has less.
    const less = before && (Object.keys(result.lacks) as Part[]).find(part => !(part in before.lacks));
    if (less) throw new NotRead(result.lacks[less]!, 'Less came than before');
    show({ topic, state: 'read', result });
  };
  open(first);
  return { get: () => shown, watch: notify => { watching.add(notify); return () => watching.delete(notify); }, open, refresh };
}
