import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { useResizableWorkbench, type SplitConfig } from '../resizable-workbench.tsx';
import { useDay } from './days.ts';
import { ChangesDetail, DetailPanel, type OpenPage, type OpenThing } from './DetailPanel.tsx';
import type { OpenSource } from './Evidence.tsx';
import { useFocusBack } from './focus.ts';
import { Guard } from './Guard.tsx';
import { cameFor, type Home } from './home.ts';
import type { Size } from './layout.ts';
import { MapCanvas } from './MapCanvas.tsx';
import { Nav } from './Nav.tsx';
import { PageList } from './PageList.tsx';
import { PageView } from './PageView.tsx';
import { daysOf } from './past.ts';
import { PhoneMap } from './PhoneMap.tsx';
import { followed, HOME, opened, useView, type ListName, type Picked, type View } from './picked.ts';
import { QuestionList } from './QuestionList.tsx';
import { splitFrom } from './questions.ts';
import { Again, Lack, OrRejoin, Waiting } from './Reader.tsx';
import { Sheet } from './Sheet.tsx';
import { SourceList } from './SourceList.tsx';
import { refKey } from './sources.ts';
import { SourceView } from './SourceView.tsx';
import { ThingView } from './ThingView.tsx';
import { TimeRail } from './TimeRail.tsx';
import { Top } from './Top.tsx';
import type { HomeData, MapData, Reads, Ref } from './types.ts';
import { lackWord, titleOf } from './words.ts';

const SPLIT: SplitConfig = { id: 'driver-map', defaultRatio: 0.74, label: '调整图与原文宽度', paneIds: ['driver-map', 'driver-detail'] };
const WIDE = '(min-width: 1000px)';
const watchWidth = (notify: () => void) => { const query = matchMedia(WIDE); query.addEventListener('change', notify); return () => query.removeEventListener('change', notify); };
const BACK = { map: '回到图', questions: '回到小题', pages: '回到页', sources: '回到原件', page: '回到上一张页', source: '回到那份原件', thing: '回到那样东西' } as const;

type Props = { home: Home; initial?: Partial<View>; wide?: boolean; mapSize?: Size; /** What to show when the connection file does not open the library. */ refused?: ReactNode } & Omit<Reads, 'readHome'>;
export const DriverMapHome = (props: Props) => <Guard what="这一页" resets={null}><Page {...props} /></Guard>;

/** Keeps the address and what is shown together. Nothing but the ways in is drawn until all of the home page has come: whatever stood below would move. */
function Page({ home, initial, wide: fixedWide, refused, ...rest }: Props) {
  const screenWide = useSyncExternalStore(watchWidth, () => matchMedia(WIDE).matches, () => true), wide = fixedWide ?? screenWide;
  const seen = useView(wide, initial), { view, go } = seen, shown = useSyncExternalStore(home.watch, home.get, home.get), data = cameFor(shown, view.topic), title = titleOf(data);
  useFocusBack(view);
  useEffect(() => { if (home.get().topic !== view.topic) home.open(view.topic); }, [home, view.topic]);
  useEffect(() => { document.title = title; }, [title]);
  // Goes to the beginning of the same topic, then somewhere from there. One that this library does not have is left behind for the first one it has.
  const nowhere = shown.state === 'failed' && shown.why === 'missing';
  const start = useCallback((to: Partial<View>) => go(({ topic }) => ({ ...HOME, topic: nowhere ? null : topic, ...to })), [go, nowhere]);
  if (data) return <Whole key={data.topic.id} {...{ data, ...rest, ...seen, home, start, wide }} />;
  if (shown.state === 'failed' && shown.why === 'barred' && refused) return refused;
  return <main className="dm" data-wide={wide || undefined} aria-busy={shown.state !== 'failed'}>
    <Nav at={view.list ?? 'questions'} onGo={list => start({ list })} />
    <div className="dm-main">{shown.state === 'failed' && shown.why !== 'failed' ? <p className="dm-kind" role="status"><OrRejoin said={lackWord(shown.why, '题')} also={nowhere && <Again name="去第一道题" onAgain={() => start({})} />} /></p> : <Waiting reading={shown.state === 'failed' ? shown : { state: 'reading' }} what="题" />}</div>
  </main>;
}

type WholeProps = Omit<Props, 'initial' | 'wide' | 'refused'> & ReturnType<typeof useView> & { data: HomeData; wide: boolean; start: (to: Partial<View>) => void };
function Whole({ home, data, view, wide, go, start, onHold, onSay, readMap, readPage, readSource, readClaims, readLeans, listPages, listSources, mapSize }: WholeProps) {
  const stops = useMemo(() => daysOf(data), [data]), found = stops.findIndex(stop => stop.asOf === view.at), index = found < 0 ? stops.length - 1 : found, past = index < stops.length - 1, at = past ? stops[index].asOf : null;
  const day = useDay(readMap, data.topic.id, data.now, stops, index), { map, waiting } = day, asks = useMemo(() => splitFrom(data).length, [data]);
  // Without a map there is still what this round changed.
  const front = view.open.at(-1), under = view.open.at(-2), round = data.rounds.at(-1), picked = map ? followed(map, view.picked) : round && view.picked?.kind === 'changes' ? view.picked : null;
  const split = useResizableWorkbench(SPLIT), [sliding, setSliding] = useState(false), { separatorProps } = split;

  // Picking something on the map leaves whatever was open on top of it.
  const onPick = useCallback((next: Picked) => go({ picked: next, list: null, open: [] }), [go]);
  const onPage = useCallback<OpenPage>((page, said) => go(({ open }) => ({ open: opened(open, { kind: 'page', id: page.objectId, said: said ?? null }) })), [go]);
  const onThing = useCallback<OpenThing>((id, said) => go(({ open }) => ({ open: opened(open, { kind: 'thing', id, said: said ?? null }) })), [go]);
  const known = useRef(new Map<string, Ref>());
  const onSource = useCallback<OpenSource>((source, passage) => { known.current.set(refKey(source), source); go(({ open }) => ({ open: opened(open, { kind: 'source', id: refKey(source), said: passage || null }) })); }, [go]);
  const reading = { data, at, wide, back: BACK[under?.kind ?? view.list ?? 'map'], raised: view.raised, onSay, onLower: () => go({}), onPage, onBack: () => go(({ open }) => ({ open: open.slice(0, -1) })) };
  const list = { data, by: view.by, only: view.only, onView: go }, onAgain = home.refresh, onAnew = () => home.open(view.topic);
  const onMap = !front && view.list === null, turn = useMemo(() => ({}), [view, data, map]);
  const whole = data as MapData;
  const panel = (map || picked) && <Guard what="点中的" resets={turn}>{map ? <DetailPanel {...{ readSource, map, picked, onPick, onPage, onThing, onSource, onAgain }} data={whole} /> : <ChangesDetail {...{ data, map, onPick, onPage, onThing }} round={round!} />}</Guard>;
  const aside = { 'aria-label': '点中的', 'aria-live': 'polite', onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Escape' && picked) { event.preventDefault(); onPick(null); } } } as const;
  const beside = <>{picked && <button type="button" className="dm-icon dm-close" aria-label="收起" onClick={() => onPick(null)}><X size={20} /></button>}{panel}</>;

  return <main className="dm" data-wide={wide || undefined}>
    <Nav at={view.list ?? 'questions'} onGo={(to: ListName | null) => start({ list: to })} />
    <div className="dm-main">
      <Guard what="顶上这一条" resets={turn}><Top {...{ data, wide, asks }} onAgain={onAnew} topic={data.topic.text} then={past ? stops[index].round : null} reading={front !== undefined} side={front || view.list === 'pages' || view.list === 'sources' ? null : view.list ?? 'map'}
        onSide={side => start({ list: side === 'map' ? null : side })} on={onMap && picked?.kind === 'changes'} onChanges={() => start({ picked: onMap && picked?.kind === 'changes' ? null : { kind: 'changes' } })} /></Guard>
      <Guard what="这一块" resets={turn}>{front?.kind === 'page' ? <PageView key={front.id} {...{ ...reading, map, readPage, readClaims, readSource, onPick, onSource, onAgain }} pageId={front.id} said={front.said} />
        : front?.kind === 'thing' ? <ThingView key={front.id} {...{ ...reading, map, readClaims, readSource, onPick, onSource }} id={front.id} said={front.said} />
        : front ? <SourceView key={front.id} {...{ ...reading, readSource, readLeans, listSources }} known={known.current} id={front.id} said={front.said} />
        : view.list === 'questions' ? <QuestionList {...{ data, readPage, onPage }} onAgain={onAnew} />
        : view.list === 'pages' ? <PageList {...{ ...list, listPages, onPage }} />
        : view.list === 'sources' ? <SourceList {...{ ...list, listSources }} onSource={source => onSource(source, '')} />
        : !map ? <><p className="dm-kind" role="status"><Lack why={data.lacks.map ?? 'closed'} what="图" again={onAnew} /></p>{wide && picked && <aside className="dm-pane dm-detail dm-alone" {...aside}>{beside}</aside>}</>
        : <div className="dm-day" aria-busy={waiting}>
          <div className="dm-shown" inert={waiting}>{wide ? <div className="dm-bench" ref={split.containerRef} style={split.style} data-expanded={split.expanded || undefined}>
            <section id="driver-map" className="dm-pane dm-map" aria-label="图">
              <Guard what="图" resets={turn}><MapCanvas {...{ map, picked, onPick }} data={whole} still={sliding} initialSize={mapSize} /></Guard>
              <button type="button" className="dm-icon dm-expand" aria-label={split.expanded ? '图和原文一起看' : '只看图'} onClick={() => split.setExpanded(value => !value)}>{split.expanded ? <Minimize2 size={20} /> : <Maximize2 size={20} />}</button>
            </section>
            <div className="dm-separator" hidden={split.expanded} {...separatorProps} onPointerDown={event => { separatorProps.onPointerDown(event); setSliding(event.button === 0); }} onLostPointerCapture={() => { separatorProps.onLostPointerCapture(); setSliding(false); }} />
            <aside id="driver-detail" className="dm-pane dm-detail" hidden={split.expanded} {...aside}>{beside}</aside>
          </div> : <Guard what="图" resets={turn}><PhoneMap {...{ map, onPick, onPage, onThing }} data={whole} trail={view.trail} onTrail={trail => go({ trail })} /></Guard>}</div>
          {waiting && <div className="dm-wait">{day.lost?.why === 'missing' ? <p className="dm-kind" role="status">那时还没有这道题</p> : <Waiting reading={day.lost ?? { state: 'reading' }} what="这一天的图" />}</div>}
        </div>}</Guard>
      {onMap && <Guard what="时间" resets={turn}><TimeRail {...{ stops, index, wide, onHold }} onMove={next => go({ at: next === stops.length - 1 ? null : stops[next].asOf, picked: null })} /></Guard>}
    </div>
    {!wide && onMap && !waiting && picked && <Sheet onClose={() => onPick(null)}>{panel}</Sheet>}
  </main>;
}
