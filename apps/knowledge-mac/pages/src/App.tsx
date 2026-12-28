// The window: one page of one topic, whatever is open beside it, and the way back. Inside the Mac app the list of topics and the toolbar are the app's own;
// in a browser the page draws them itself.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Panel } from './because.ts';
import { Because } from './Because.tsx';
import { Lost, Waiting, type Ways } from './bits.tsx';
import { Chain } from './Chain.tsx';
import { Chrome } from './Chrome.tsx';
import { Front } from './Front.tsx';
import * as steps from './history.ts';
import type { History, Place } from './history.ts';
import type { Library, Why } from './library.ts';
import { Original } from './Original.tsx';
import { refFor, webPageOf } from './original.ts';
import { bookOf, refKey, rootOf, type Astray, type Book, type Part, type TopicData, type TopicLine } from './reads.ts';
import type { Around, Shell, Told } from './shell.ts';
import { Stage } from './Stage.tsx';
import { Thing } from './Thing.tsx';
import { useRead } from './useRead.ts';

/** Remembers when each topic was last looked at. Within one run of the app it always answers with the time before this run. */
export type Seen = (topic: string, now: string) => string | null;
type Given = { library: Library; seen: Seen; shell?: Shell | null };
export function App({ library, seen, shell = null }: Given) {
  // Reading again waits for what is being read: who presses twice gets one reading, not two at once.
  const [reading, setReading] = useState(0), book = useMemo(() => bookOf(library), [library, reading]), topics = useRead(book.topics, 'topics', book), waits = useRef(false), again = useCallback(() => { if (!waits.current) setReading(count => count + 1); }, []), known = useRef<TopicLine[]>([]);
  waits.current = topics.state === 'reading';
  // Once another reading has begun, or the window shows another library, the one before it goes no further.
  useEffect(() => { book.wanted(true); return () => book.wanted(false); }, [book]);
  if (topics.state === 'read') known.current = topics.result;
  // Once there is a page, reading again leaves the reader on it: the page itself says what did not come.
  if (known.current.length) return <Window topics={known.current} {...{ library, book, seen, shell, again }} />;
  if (topics.state === 'reading') return <Frame shell={shell}><Stage busy><Alone><Waiting what="选题" /></Alone></Stage></Frame>;
  if (topics.state === 'failed') return <Frame shell={shell} onTold={{ again }}><Stage><Alone><Lost why={topics.why} what="选题" onAgain={again} /><Another {...{ shell }} why={topics.why} /></Alone></Stage></Frame>;
  return <Frame shell={shell} onTold={{ again }}><Stage><Alone><p className="nothing">还没有选题</p></Alone></Stage></Frame>;
}
/** The one thing there is to say, in the middle of the page. */
export const Alone = ({ children }: { children: ReactNode }) => <div className="page alone">{children}</div>;
/** Who is not let in may have another connection to come in by. */
const Another = ({ shell, why }: { shell: Shell | null; why: Why }) => shell && (why === 'barred' || why === 'expired') && <button type="button" className="push" onClick={shell.connect}>换一份连接</button>;

const NOTHING: Around = { topics: [], topic: null, views: [], view: null, back: false, forward: false, label: null, web: null, panel: false, synthetic: false };
type On = Partial<{ back: () => void; forward: () => void; label: () => void; close: () => void; again: () => void; web: () => void; topic: (id: string) => void; view: (id: string) => void }>;
/** Whichever draws the controls is told the same things and asks for the same things. */
export function Frame({ shell, around = NOTHING, onTold = {}, children }: { shell: Shell | null; around?: Around; onTold?: On; children: ReactNode }) {
  const on = useRef(onTold), said = JSON.stringify(around);
  on.current = onTold;
  const told = useCallback((what: Told) => what.do === 'topic' || what.do === 'view' ? on.current[what.do]?.(what.id) : on.current[what.do]?.(), []);
  useEffect(() => shell?.listen(told), [shell, told]);
  useEffect(() => { shell?.show(JSON.parse(said) as Around); }, [shell, said]);
  return shell ? <div className="window" data-shell>{children}</div> : <Chrome {...{ around, told }}>{children}</Chrome>;
}

const PART: Record<Part, string> = { questions: '小题', map: '图', rounds: '查的进度', claims: '收下的判断', sources: '原件单子', conclusion: '答案', chain: '图谱' };
/** The two pages of a topic, as the toolbar calls them. */
const VIEWS = [{ id: 'topic', text: '头版' }, { id: 'chain', text: '图谱' }] as const;
/** The drawing that may be wider than its page. */
const wideIn = (stage: HTMLElement | null) => stage?.querySelector<HTMLElement>('.along');
/** What came the last time and did not come now. */
const lostSince = (before: TopicData, now: TopicData): Part[] => (Object.keys(now.lacks) as Part[]).filter(part => !before.lacks[part]);
function Window({ topics, library, book, seen, shell, again: readAgain }: { topics: TopicLine[]; library: Library; book: Book; seen: Seen; shell: Shell | null; again: () => void }) {
  const [history, setHistory] = useState<History>(() => steps.begin({ page: 'topic', topic: topics[0]!.id }, topics[0]!.text)), { at, panel, scroll, across, unfolded } = steps.current(history), stage = useRef<HTMLElement>(null);
  const data = useRead(() => book.topic(at.topic), at.topic, book), came = steps.cameFrom(history), rest = useRead(book.astray, 'astray', book);
  // Whoever reads a topic again keeps what they were looking at until something came that is at least as whole.
  const had = useRef<TopicData | null>(null), before = had.current?.topic.id === at.topic ? had.current : null, fresh = data.state === 'read' ? data.result : null, lost = fresh && before ? lostSince(before, fresh) : [];
  const ready = fresh && !lost.length ? fresh : before, root = ready ? rootOf(ready.questions, at.topic) : at.topic, web = useWebPage(book, ready, at), hadAstray = useRef<Astray | null>(null);
  had.current = ready;
  // What was known of the rest is not unlearned because this time a topic did not come.
  if (rest.state === 'read' && !(rest.result.unsure && hadAstray.current?.unsure === null)) hadAstray.current = rest.result;
  // Where the page was is written down on the way out, so that coming back finds it there. A page that was not drawn yet was nowhere.
  const drawn = useRef(false);
  drawn.current = ready !== null;
  const move = useCallback((step: (history: History) => History) => setHistory(now => step(drawn.current ? steps.left(now, stage.current?.scrollTop ?? 0, wideIn(stage.current)?.scrollLeft) : now)), []), waits = useRef(false), again = useCallback(() => { if (!waits.current) readAgain(); }, [readAgain]);
  waits.current = data.state === 'reading';
  const ways: Ways = { panel, onGo: (to, name) => move(now => steps.go(now, to, name)), onOpen: (next: Panel) => move(now => steps.open(now, next)), unfolded, onUnfold: () => move(steps.unfold) }, close = () => move(steps.close);
  const last = ready ? seen(at.topic, ready.asOf) : null, astray = hadAstray.current;
  const failed = data.state === 'failed' ? { why: data.why, what: '这道题' } : lost.length ? { why: fresh!.lacks[lost[0]!]!, what: lost.map(part => PART[part]).join('、') } : null;

  const spot = JSON.stringify(at), here = ready !== null;
  useLayoutEffect(() => {
    const box = stage.current;
    if (!box || !here) return;
    box.scrollTop = scroll ?? 0;
    const wide = wideIn(box);
    if (wide) wide.scrollLeft = across;
    // Only on the first arrival: whoever comes back finds the page where they left it.
    if (at.page !== 'source' || at.passage === null || scroll !== null) return;
    // The source may still be on its way. Its passage is looked for until it is there.
    const find = () => { const passage = document.getElementById(`passage-${at.passage}`), down = passage ? passage.getBoundingClientRect().top - box.getBoundingClientRect().top : 0; if (down > box.clientHeight * 0.6) box.scrollTop = down - box.clientHeight / 3; return passage !== null; };
    if (find() || typeof MutationObserver === 'undefined') return;
    const watching = new MutationObserver(() => { if (find()) watching.disconnect(); });
    watching.observe(box, { childList: true, subtree: true });
    return () => watching.disconnect();
  }, [spot, history.now, here]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && panel) { event.preventDefault(); close(); }
      if (shell || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const topic = topics[Number(event.key) - 1], act = event.key === '[' ? () => move(steps.back) : event.key === ']' ? () => move(steps.forward) : topic && (() => move(now => steps.go(now, { page: 'topic', topic: topic.id }, topic.text)));
      if (act) { event.preventDefault(); act(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // On the pages of a topic itself there is nothing it is part of, so nothing to go back up to. A library that has no chains has no page for one either.
  const own = (at.page === 'topic' || at.page === 'chain') && at.topic === root, label = came && !own ? came : null, hasChains = useRef(false);
  // One topic is like the other in that, so the buttons stay while the next one is still on its way.
  if (ready) hasChains.current = ready.lacks.chain !== 'closed';
  const views = own && hasChains.current && (ready || topics.some(({ id }) => id === at.topic)) ? [...VIEWS] : [];
  const around: Around = { topics: topics.map(({ id, text }) => ({ id, text })), topic: root, views, view: views.length ? at.page : null, back: steps.canBack(history), forward: steps.canForward(history), label: label?.name ?? null, web, panel: panel !== null, synthetic: library.synthetic };
  const onTold: On = { back: () => move(steps.back), forward: () => move(steps.forward), label: () => { if (label) move(now => steps.jump(now, label.index)); }, close, again, web: () => { if (web && shell) shell.web(web); }, topic: id => { const topic = topics.find(item => item.id === id); if (topic) ways.onGo({ page: 'topic', topic: id }, topic.text); },
    view: id => { if (own) ways.onGo({ page: id === 'chain' ? 'chain' : 'topic', topic: at.topic }, id === 'chain' ? '图谱' : ready?.topic.text ?? topics.find(item => item.id === at.topic)?.text ?? ''); } };
  return <Frame {...{ shell, around, onTold }}>
    {ready && failed && <div className="notice"><Lost {...failed} after="，下面还是刚才读到的" onAgain={again} /><Another {...{ shell }} why={failed.why} /></div>}
    <Stage box={stage} busy={data.state === 'reading'}>
      {!ready && <Alone>{failed ? <><Lost {...failed} onAgain={again} /><Another {...{ shell }} why={failed.why} /></> : <Waiting what="这道题" />}</Alone>}
      {ready && <Page {...{ data: ready, book, at, ways, seen: last, astray, onAgain: again }} />}</Stage>
    {ready && data.state === 'reading' && <p className="busy waiting" role="status">正在再读一遍</p>}
    {ready && panel && <Because data={ready} {...{ book, panel, ways, seen: last, astray, stage, onClose: close, onAgain: again }} />}</Frame>;
}
function Page({ data, book, at, ways, seen, astray, onAgain }: { data: TopicData; book: Book; at: Place; ways: Ways; seen: string | null; astray: Astray | null; onAgain: () => void }) {
  if (at.page === 'topic') return <Front key={at.topic} {...{ data, ways, seen, astray, onAgain }} />;
  if (at.page === 'chain') return <Chain key={at.topic} {...{ data, ways, onAgain }} />;
  return at.page === 'thing' ? <Thing key={at.id} id={at.id} {...{ data, ways, onAgain }} /> : <Original {...{ data, book, at, ways, onAgain }} />;
}
function useWebPage(book: Book, data: TopicData | null, at: Place): string | null {
  const key = at.page === 'source' ? at.source : '', ref = data && key ? refFor(data, key) : undefined, source = useRead(async () => ref ? await book.source(ref) : null, ref ? refKey(ref) : '', book);
  return source.state === 'read' && source.result ? webPageOf(source.result) : null;
}
