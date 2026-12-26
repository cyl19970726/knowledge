import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { useResizableWorkbench, type SplitConfig } from '../resizable-workbench.tsx';
import { useDay } from './days.ts';
import { DetailPanel, type OpenPage } from './DetailPanel.tsx';
import type { OpenSource } from './Evidence.tsx';
import { useFocusBack } from './focus.ts';
import { Guard } from './Guard.tsx';
import type { Size } from './layout.ts';
import { MapCanvas } from './MapCanvas.tsx';
import { Nav } from './Nav.tsx';
import { PageList } from './PageList.tsx';
import { PageView } from './PageView.tsx';
import { stopsOf } from './past.ts';
import { PhoneMap } from './PhoneMap.tsx';
import { changed, followed, HOME, opened, readView, tapped, useAddress, useHeld, type Picked, type View } from './picked.ts';
import { QuestionList } from './QuestionList.tsx';
import { splitFrom } from './questions.ts';
import { Waiting } from './Reader.tsx';
import { Sheet } from './Sheet.tsx';
import { SourceList } from './SourceList.tsx';
import { refKey } from './sources.ts';
import { SourceView } from './SourceView.tsx';
import { TimeRail } from './TimeRail.tsx';
import { Top } from './Top.tsx';
import type { HomeData, Reads, Ref } from './types.ts';
import { topicOf } from './words.ts';

const SPLIT: SplitConfig = { id: 'driver-map', defaultRatio: 0.74, label: '调整图与原文宽度', paneIds: ['driver-map', 'driver-detail'] };
const WIDE = '(min-width: 1000px)';
const watchWidth = (notify: () => void) => { const query = matchMedia(WIDE); query.addEventListener('change', notify); return () => query.removeEventListener('change', notify); };
const BACK = { map: '回到图', questions: '回到小题', pages: '回到页', sources: '回到原件', page: '回到上一张页', source: '回到那份原件' } as const;

type Props = { data: HomeData; initial?: Partial<View>; wide?: boolean; mapSize?: Size } & Reads;
export const DriverMapHome = (props: Props) => <Guard what="这一页" resets={null}><Home {...props} /></Guard>;

function Home({ data: first, readHome, readMap, readPage, readSource, listPages, listSources, initial, wide: fixedWide, mapSize }: Props) {
  const [again, setAgain] = useState<HomeData | null>(null), data = again ?? first;
  const onAgain = useCallback(async () => setAgain(await readHome()), [readHome]);
  const screenWide = useSyncExternalStore(watchWidth, () => matchMedia(WIDE).matches, () => true), wide = fixedWide ?? screenWide;
  const [view, setView] = useState<View>(() => ({ ...readView(typeof location === 'undefined' ? '' : location.hash), ...initial })), [held, onHold] = useHeld();
  useAddress(view, held, setView);
  useFocusBack(view);
  const go = useCallback((change: Partial<View>) => setView(before => changed(before, change)), []);

  const stops = useMemo(() => stopsOf(data.now), [data.now]), found = stops.findIndex(stop => stop.asOf === view.at), index = found < 0 ? stops.length - 1 : found, past = index < stops.length - 1, at = past ? stops[index].asOf : null;
  const day = useDay(readMap, data.now, stops, index), { map, waiting } = day, asks = useMemo(() => splitFrom(data).length, [data]);
  const topic = topicOf(data.now), front = view.open.at(-1), under = view.open.at(-2), picked = followed(map, view.picked);
  const split = useResizableWorkbench(SPLIT), [sliding, setSliding] = useState(false), { separatorProps } = split;
  useEffect(() => { document.title = `${topic.name} · 知库`; }, [topic.name]);

  // Picking something on the map leaves whatever was open on top of it.
  const onPick = useCallback((next: Picked) => go({ picked: next, list: null, open: [] }), [go]);
  const onPage = useCallback<OpenPage>((page, said) => setView(before => changed(before, { open: opened(before.open, { kind: 'page', id: page.objectId, said: said ?? null }) })), []);
  const known = useRef(new Map<string, Ref>());
  const onSource = useCallback<OpenSource>((source, passage) => { known.current.set(refKey(source), source); setView(before => changed(before, { open: opened(before.open, { kind: 'source', id: refKey(source), said: passage || null }) })); }, []);
  const reading = { data, at, wide, back: BACK[under?.kind ?? view.list ?? 'map'], raised: view.raised, onSay: (said: string) => setView(before => tapped(before, said)), onLower: () => go({}), onPage, onBack: () => setView(before => changed(before, { open: before.open.slice(0, -1) })) };
  const list = { data, by: view.by, only: view.only, onView: go };
  const onMap = !front && view.list === null, turn = useMemo(() => ({}), [view, data, map]);
  const panel = <Guard what="点中的" resets={turn}><DetailPanel {...{ readSource, data, map, picked, onPick, onPage, onSource, onAgain }} /></Guard>;

  return <main className="dm" data-wide={wide || undefined}>
    <Nav at={view.list ?? 'questions'} onGo={to => go({ ...HOME, list: to })} />
    <div className="dm-main">
      <Guard what="顶上这一条" resets={turn}><Top {...{ data, wide, asks }} topic={topic.name} then={past ? stops[index].round : null} reading={front !== undefined} side={front || view.list === 'pages' || view.list === 'sources' ? null : view.list ?? 'map'}
        onSide={side => go({ ...HOME, list: side === 'map' ? null : side })} on={onMap && picked?.kind === 'changes'} onChanges={() => go({ ...HOME, picked: onMap && picked?.kind === 'changes' ? null : { kind: 'changes' } })} /></Guard>
      <Guard what="这一块" resets={turn}>{front?.kind === 'page' ? <PageView key={front.id} {...{ ...reading, map, readPage, readSource, onPick, onSource, onAgain }} pageId={front.id} said={front.said} />
        : front ? <SourceView key={front.id} {...{ ...reading, readSource, listSources }} known={known.current} id={front.id} said={front.said} />
        : view.list === 'questions' ? <QuestionList {...{ data, readPage, onPage }} />
        : view.list === 'pages' ? <PageList {...{ ...list, listPages, onPage }} />
        : view.list === 'sources' ? <SourceList {...{ ...list, listSources }} onSource={source => onSource(source, '')} />
        : <div className="dm-day" aria-busy={waiting}>
          <div className="dm-shown" inert={waiting}>{wide ? <div className="dm-bench" ref={split.containerRef} style={split.style} data-expanded={split.expanded || undefined}>
            <section id="driver-map" className="dm-pane dm-map" aria-label="图">
              <Guard what="图" resets={turn}><MapCanvas {...{ data, map, picked, onPick }} still={sliding} initialSize={mapSize} /></Guard>
              <button type="button" className="dm-icon dm-expand" aria-label={split.expanded ? '图和原文一起看' : '只看图'} onClick={() => split.setExpanded(value => !value)}>{split.expanded ? <Minimize2 size={20} /> : <Maximize2 size={20} />}</button>
            </section>
            <div className="dm-separator" hidden={split.expanded} {...separatorProps} onPointerDown={event => { separatorProps.onPointerDown(event); setSliding(event.button === 0); }} onLostPointerCapture={() => { separatorProps.onLostPointerCapture(); setSliding(false); }} />
            <aside id="driver-detail" className="dm-pane dm-detail" hidden={split.expanded} aria-label="点中的" aria-live="polite" onKeyDown={event => { if (event.key === 'Escape' && picked) { event.preventDefault(); onPick(null); } }}>
              {picked && <button type="button" className="dm-icon dm-close" aria-label="收起" onClick={() => onPick(null)}><X size={20} /></button>}{panel}
            </aside>
          </div> : <Guard what="图" resets={turn}><PhoneMap {...{ data, map, onPick, onPage }} trail={view.trail} onTrail={trail => go({ trail })} /></Guard>}</div>
          {waiting && <div className="dm-wait"><Waiting reading={day.again ? { state: 'failed', again: day.again } : { state: 'reading' }} what="这一天的图" /></div>}
        </div>}</Guard>
      {onMap && <Guard what="时间" resets={turn}><TimeRail {...{ stops, index, wide, onHold }} onMove={next => go({ at: next === stops.length - 1 ? null : stops[next].asOf, picked: null })} /></Guard>}
    </div>
    {!wide && onMap && !waiting && picked && <Sheet onClose={() => onPick(null)}>{panel}</Sheet>}
  </main>;
}
