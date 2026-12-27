// The page of a topic: what the answer is for now, what it rests on, and what nobody knows yet.
import type { Question } from '@commerce/knowledge-contracts/v2';
import { useMemo } from 'react';
import type { Panel } from './because.ts';
import { claimPanelOf, isOpen, Lost, Marks, Ring, Sentence, Sure, Text, type Ways } from './bits.tsx';
import { Cells, Fork, pickedOf, useRoom } from './drawings.tsx';
import { fitting } from './figure.ts';
import { byNewest, columnsOf, drawnOf, freshOf, looseOf, openUnder, readOf, restsOn, RING, stepOf, type Column, type Say, type Share } from './front.ts';
import { heaviestFirst } from './order.ts';
import { byDay } from './original.ts';
import { claimKey, refKey, topicsIn, under, type Astray, type TopicData } from './reads.ts';
import { after, aroundShare, astrayWord, many, more, sourceName, SURE, unfinishedWord } from './words.ts';

type Given = { data: TopicData; ways: Ways; /** When the reader last looked at this topic. Null the first time. */ seen: string | null; /** The claims of no topic, once they are known. */ astray: Astray | null; onAgain: () => void };
export function Front({ data, ways, seen, astray, onAgain }: Given) {
  const { topic, question, conclusion, lacks } = data, wide = conclusion !== null && conclusion.columns.length > 0, unsaid = data.unsure !== null && !lacks.questions && !lacks.map && !lacks.conclusion, { fell, review } = restsOn(data);
  return <article className="page front" data-answered={conclusion !== null || undefined}>
    <header className="head">
      <div className="answer">
        {conclusion && <p className="asked"><Text>{`${question?.from === 'person' || question?.from === 'chat' ? '你问的' : '这道题'}：${topic.text}`}</Text></p>}
        <h1>{(conclusion?.text ?? topic.text).split(/(?<=[；。！？])/).map((clause, i) => <span key={i} className="clause"><Text>{clause}</Text></span>)}</h1>
        <div className="under">
          {/* A library that has no such port will have none the next time either. */}
          {conclusion ? <span className="grade">把握<Sure level={conclusion.confidence} />{SURE[conclusion.confidence]}<Marks of={review ? ['要重看'] : []} /></span> : lacks.conclusion ? <Lost why={lacks.conclusion} what="答案" onAgain={lacks.conclusion === 'closed' ? undefined : onAgain} /> : <span className="grade">还没有答案</span>}
          {fell && <span>{fell}</span>}
          {conclusion && <button type="button" className="link" aria-pressed={ways.panel?.kind === 'answer'} onClick={() => ways.onOpen({ kind: 'answer' })}>{`靠这 ${conclusion.because.length} 句`}</button>}
          <Read {...{ data, ways, onAgain }} />
          {/* Under an answer nothing else would say it. */}
          {wide && unsaid && <Lost why={data.unsure!} what="归这道题的判断" some onAgain={onAgain} />}
          {/* What cannot be told of this topic cannot be told of the rest either, and is said once. */}
          {astray && !data.unsure && !lacks.claims && (astray.unsure ? <Lost why={astray.unsure} what="没归上题的判断" onAgain={onAgain} /> : astray.claims.length > 0 && <button type="button" className="link" aria-pressed={ways.panel?.kind === 'astray'} onClick={() => ways.onOpen({ kind: 'astray' })}>{`${after('有', astray.claims.length, '句')}${astrayWord(astray.owned)}`}</button>)}
        </div>
      </div>
      <Fresh {...{ data, ways, seen }} />
    </header>
    <hr className="thick" />
    {lacks.claims ? <Lost why={lacks.claims} what="收下的判断" onAgain={onAgain} /> : wide ? <Columns {...{ data, ways, onAgain }} /> : <Found {...{ data, ways, onAgain }} />}
    <Open {...{ data, ways, onAgain }} />
  </article>;
}

/** The sources it was read from, and the way to them. Only what is read to the end counts as read. */
function Read({ data, ways: { onGo }, onAgain }: Omit<Given, 'seen' | 'astray'>) {
  const { sources, unfinished, lacks } = data, first = byDay(sources)[0], count = sources.length, read = readOf(data), left = unfinished && unfinishedWord(unfinished);
  // Of one topic among several only what its sentences quote is known, so without them the number is not known either.
  const unsure = data.unsure ?? (topicsIn(data.questions).length > 1 ? lacks.claims : undefined);
  const words = lacks.sources ? `引到的 ${count} 份` : unsure ? `找到 ${count} 份原件` : read === null ? `有 ${count} 份原件` : read === 0 ? '原件都没读完' : `读了 ${read} 份原件`;
  return <>
    {lacks.sources ? <Lost why={lacks.sources} what="原件单子" onAgain={onAgain} /> : !first && (unsure ? <Lost why={unsure} what="这道题的原件" onAgain={onAgain} /> : <span>还没有原件</span>)}
    {first && <button type="button" className="link" onClick={() => onGo({ page: 'source', topic: data.topic.id, source: refKey(first.sourceRef), passage: null }, sourceName(first))}>{words}</button>}
    {left && <span>{left}</span>}
    {lacks.rounds && <Lost why={lacks.rounds} what="查的进度" onAgain={onAgain} />}
  </>;
}

const FEW = 3, /** How high the questions at the foot of the page are, with the space around them. */ FOOT = 125;
function Fresh({ data, ways, seen }: Pick<Given, 'data' | 'ways' | 'seen'>) {
  const fresh = freshOf(data, seen), some = fresh.slice(0, FEW);
  if (!some.length) return null;
  return <section className="fresh" aria-labelledby="fresh"><header><h2 id="fresh">你上次看过以后</h2>{fresh.length > FEW && <button type="button" className="link small" aria-pressed={ways.panel?.kind === 'fresh'} onClick={() => ways.onOpen({ kind: 'fresh' })}>{after('一共', fresh.length, '句')}</button>}</header>
    <ul>{some.map(({ claim, name, text }) => <li key={claim.id}><button type="button" aria-pressed={isOpen(ways.panel, claim)} onClick={() => ways.onOpen(claimPanelOf(claim))}>{name && <b>{name}</b>}<span className="two-lines">{text}</span></button></li>)}</ul>
  </section>;
}

const linesOn = ({ data, ways }: Pick<Given, 'data' | 'ways'>) => ({ picked: pickedOf(ways.panel), onLine: (id: string) => ways.onOpen({ kind: 'claim', id }), onThing: (id: string, name: string) => ways.onGo({ page: 'thing', topic: data.topic.id, id }, name) });
/**
 * What a drawing leaves out, said once and in one row: 还有七条, 一句没挂上图, 三样没放下, 一条在重看没画. `rest` are the lines it had no room for, by their keys, and undefined
 * where there is no drawing. Only the first drawing of a map speaks for the whole of it.
 */
function LeftOut({ data, ways: { panel, onOpen }, rest, of, whole = true }: Pick<Given, 'data' | 'ways'> & { rest?: string[]; /** What the drawing is called. */ of: string; whole?: boolean }) {
  const loose = whole ? looseOf(data).length : 0, hidden = whole ? data.hidden : 0, review = whole ? data.underReview : 0;
  const parts: { words: string; opens?: Panel }[] = [...rest?.length ? [{ words: many(rest.length, '条'), opens: { kind: 'lines', of, ids: rest } as const }] : [], ...loose ? [{ words: `${many(loose, '句')}没挂上图`, opens: { kind: 'loose' } as const }] : [],
    ...hidden ? [{ words: `${many(hidden, '样')}没放下` }] : [], ...review ? [{ words: `${many(review, '条')}在重看没画` }] : []];
  return parts.length > 0 && <p className="undrawn">{parts.map(({ words, opens }, i) => { const said = rest && i === 0 ? `还有${/^\d/.test(words) ? ' ' : ''}${words}` : words; return opens ? <button key={i} type="button" className="link small" aria-pressed={panel?.kind === opens.kind && (opens.kind !== 'lines' || (panel.kind === 'lines' && panel.of === of))} onClick={() => onOpen(opens)}>{said}</button> : <span key={i}>{said}</span>; })}</p>;
}
/** Lines need the room of two columns of cells. */
const shareOf = ({ share, lines }: Column) => share ? share.percent % 10 === 0 ? 1 : 1.85 : lines.length ? 2.2 : 1.4;
function Columns({ data, ways, onAgain }: Omit<Given, 'seen' | 'astray'>) {
  const columns = useMemo(() => columnsOf(data), [data]), first = columns.findIndex(column => column.lines.length > 0);
  return <><div className="columns" data-count={columns.length} style={{ gridTemplateColumns: columns.map(column => `minmax(0, ${shareOf(column)}fr)`).join(' ') }}>{columns.map((column, i) => <section key={i} aria-label={column.title}>
    <h2><Text>{column.title}</Text></h2>{column.note && <p className="note"><Text>{column.note}</Text></p>}
    {column.share && <Counted {...{ share: column.share, ways }} />}
    {/* What the map leaves out is said once, under the first drawing of it. */}
    {column.lines.length > 0 && <Fork lines={column.lines} label={column.title} {...linesOn({ data, ways })}>{rest => <LeftOut {...{ data, ways, rest }} of={column.title} whole={i === first} />}</Fork>}
    {column.says.length > 0 && <Says {...{ column, ways }} />}
    {data.lacks.map && i === 0 && <Lost why={data.lacks.map} what="图" onAgain={onAgain} />}
  </section>)}</div>{first < 0 && <LeftOut {...{ data, ways }} of="图" />}</>;
}

/** A share, as cells and with its number large: within its sentence where that states it, otherwise above it. */
function Counted({ share: { percent, held, text, marks, opens }, ways }: Pick<Given, 'ways'> & { share: Share }) {
  const [before, number, rest] = aroundShare(text, percent) ?? ['', null, text], words = (part: string) => part && <span><Text>{part}</Text></span>;
  return <button type="button" className="share" aria-pressed={isOpen(ways.panel, opens!)} onClick={() => ways.onOpen(claimPanelOf(opens!))}>
    <Cells percent={percent} held={held} label={number ? text : `${percent}% ${text}`} />{before && <b>{words(before)}</b>}<strong>{number ? number.replace(/[%％]$/u, '') : percent}{!number?.endsWith('成') && <small>%</small>}</strong>{(rest || marks.length > 0) && <b>{words(rest)}<Marks of={marks} /></b>}</button>;
}

/** The sentences of a column, as many as the first screen has room for. What more there is opens beside the page, with everything else the column names. */
function Says({ column: { title, says, refs }, ways: { panel, onOpen } }: Pick<Given, 'ways'> & { column: Column }) {
  const [box, width, high] = useRoom(280, 0, FOOT), count = fitting(says.map(({ text, marks }) => [text, ...marks.map(mark => `　${mark}　`)].join('')), width, high, FEW), ids = refs.map(claimKey);
  return <div className="shorts" ref={box}>{says.slice(0, count).map(say => <Short key={say.ref.id} {...{ say, panel, onOpen }} />)}
    {says.length > count && <button type="button" className="link small" aria-pressed={panel?.kind === 'column' && panel.ids[0] === ids[0]} onClick={() => onOpen({ kind: 'column', of: title, ids })}>{more(says.length - count, '句')}</button>}</div>;
}
function Short({ say: { text, marks, opens }, panel, onOpen }: { say: Say } & Pick<Ways, 'panel' | 'onOpen'>) {
  const words = <><span><Text>{text}</Text></span><Marks of={marks} /></>;
  return opens ? <button type="button" className="say" aria-pressed={isOpen(panel, opens)} onClick={() => onOpen(claimPanelOf(opens))}>{words}</button> : <p className="say">{words}</p>;
}

/** There are no columns. What was found stands by itself: the lines on the map, and every sentence taken in. */
function Found({ data, ways, onAgain }: Omit<Given, 'seen' | 'astray'>) {
  const lines = useMemo(() => heaviestFirst(data.arrows.flatMap(arrow => drawnOf(data, arrow))), [data]), claims = useMemo(() => byNewest(data.claims), [data]), { unsure, lacks } = data, title = lines.every(line => line.direction === 'holds_back') ? '谁拦着谁' : '谁在拦，谁在推';
  if (!claims.length && !lines.length && !lacks.map && !unsure) return <p className="nothing">还没有收下的判断</p>;
  return <div className="columns" data-plain={!lines.length || undefined}>
    {lines.length > 0 && <section aria-label={title}><h2>{title}</h2><Fork lines={lines} label={title} {...linesOn({ data, ways })}>{rest => <LeftOut {...{ data, ways, rest }} of={title} />}</Fork></section>}
    <section aria-label="收下的判断"><h2>{!claims.length ? unsure ? '收下的判断' : '还没有收下的判断' : unsure ? `找到的 ${claims.length} 句` : `收下的 ${claims.length} 句`}</h2>{lacks.map ? <Lost why={lacks.map} what="图" after={unsure ? '，归这道题的判断也就认不全' : ''} onAgain={onAgain} /> : unsure && <Lost why={unsure} what="归这道题的判断" some={claims.length > 0} onAgain={onAgain} />}{!lines.length && <LeftOut {...{ data, ways }} of="图" />}<ul className="claims">{claims.map(claim => <Sentence key={claim.id} {...{ data, claim, ways }} />)}</ul></section>
  </div>;
}

function Open({ data, ways, onAgain }: Omit<Given, 'seen' | 'astray'>) {
  const open = openUnder(data), shown = ways.unfolded ? open : open.slice(0, FEW), { questions, topic, lacks } = data;
  if (!open.length) return <footer className="open"><hr className="double" />{lacks.questions ? <Lost why={lacks.questions} what="小题" onAgain={onAgain} /> : <p className="nothing">{under(questions, topic.id).length ? '没有还在查的小题' : '还没有小题'}</p>}</footer>;
  return <footer className="open"><hr className="double" /><section aria-labelledby="open"><h2 id="open">还没查清</h2>
    <ul>{shown.map(question => <Ask key={question.id} {...{ data, question, ways }} />)}{open.length > shown.length && <li><button type="button" className="link small" onClick={ways.onUnfold}>{more(open.length - shown.length, '道')}</button></li>}</ul></section></footer>;
}
export function Ask({ data, question, ways }: Pick<Given, 'data' | 'ways'> & { question: Question }) {
  const step = stepOf(data, question);
  return <li><button type="button" className="ask" data-taken={step !== null || undefined} onClick={() => ways.onGo({ page: 'topic', topic: question.id }, question.text)}>{step !== null && <Ring done={step.done} of={RING} />}<span><Text>{question.text}</Text></span></button></li>;
}
