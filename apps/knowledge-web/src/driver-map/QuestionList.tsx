import type { Page, Question } from '@commerce/knowledge-contracts/v2';
import { Check, Eraser, Hourglass, Lightbulb, ListOrdered, MessageCircle, Pause, Search } from 'lucide-react';
import { Backing, Odds, Sure, Tagged } from './Evidence.tsx';
import type { OpenPage } from './DetailPanel.tsx';
import { laneOf, LANES, splitFrom } from './questions.ts';
import { Lack, Waiting } from './Reader.tsx';
import { usePages, type Came } from './sources.ts';
import type { HomeData, ReadPage } from './types.ts';
import { claimOf, lackWord, LANE, QUESTION_STATE } from './words.ts';

const LANE_ICON = { fix: Eraser, person: MessageCircle, self: Lightbulb } as const;
const STATE_ICON = { waiting: ListOrdered, taken: Search, digesting: Hourglass, answered: Check, parked: Pause } as const;
type Props = { data: HomeData; readPage: ReadPage; onPage: OpenPage; /** Reads the whole home page again. */ onAgain: () => void };

/** One row per question split from the topic, in three lanes. A row with a page opens it. */
export function QuestionList({ data, readPage, onPage, onAgain }: Props) {
  const topic = data.questions.find(question => question.id === data.topic.id), questions = splitFrom(data);
  // An answer makes its row taller, so the rows are drawn once all of their pages are here.
  const pages = usePages(readPage, [...topic ? [topic] : [], ...questions].flatMap(({ pageRef }) => pageRef?.objectId ?? []));
  if (pages.state !== 'read') return <Waiting reading={pages} what="小题" />;
  if (!topic && !questions.length) return <p className="dm-kind" role="status"><Lack why={data.lacks.questions ?? 'closed'} what="小题" again={onAgain} /></p>;
  const came = pages.result, lost = [...came.values()].flatMap(its => 'why' in its && (its.why === 'failed' || its.why === 'expired' || its.why === 'barred') ? [its.why] : []);
  return <section className="dm-list dm-questions" aria-label="小题">
    {lost.length > 0 && <p className="dm-kind" role="status"><Lack why={lost.find(why => why !== 'failed') ?? 'failed'} what={`有 ${lost.length} 张页`} again={pages.again} /></p>}
    <p className="dm-heads-row" aria-hidden="true"><span /><span>现在的答案</span><span>把握，来源</span><span>还缺什么</span><span>走到哪了</span></p>
    {topic && <ul className="dm-lane" data-topic><Row {...{ data, came, onPage }} question={topic} place={null} /></ul>}
    {LANES.map(lane => { const rows = laneOf(questions, lane), Icon = LANE_ICON[lane], queue = rows.filter(question => question.state === 'waiting'); return rows.length > 0 &&
      <section key={lane} className="dm-lane-block" aria-label={LANE[lane]}>
        <h2><Icon size={24} strokeWidth={2.2} aria-hidden="true" />{LANE[lane]}</h2>
        <ul className="dm-lane">{rows.map(question => <Row key={question.id} {...{ data, came, onPage, question }} place={queue.includes(question) ? queue.indexOf(question) + 1 : null} />)}</ul>
      </section>; })}
  </section>;
}

type RowProps = Pick<Props, 'data' | 'onPage'> & { /** The pages of the rows, by id. */ came: ReadonlyMap<string, Came<Page>>; question: Question; /** Its place in the lane's queue. */ place: number | null };
function Row(props: RowProps) {
  const { question: { pageRef }, came, onPage } = props;
  if (!pageRef) return <li><div className="dm-ask"><Cells {...props} page={null} /></div></li>;
  const its = came.get(pageRef.objectId)!, cells = 'why' in its ? <Cells {...props} page={null} note={lackWord(its.why, '它的页')} /> : <Cells {...props} page={its.result} />;
  return <li><button type="button" className="dm-ask" data-focus={`page:${pageRef.objectId}`} onClick={() => onPage(pageRef)}>{cells}</button></li>;
}
function Cells({ data, question, place, page, note }: RowProps & { page: Page | null; note?: string }) {
  const claim = claimOf(data, page && page.answer), isNew = data.rounds.at(-1)?.changes.some(change => change.kind === 'question_added' && change.questionId === question.id), StateIcon = STATE_ICON[question.state];
  const missing = page ? page.unknowns.map(unknown => unknown.text) : note ? [] : [question.why];
  return <>
    <span className="dm-ask-text"><strong>{question.text}{isNew && <> <b className="dm-mark">新加</b></>}</strong><span>{note ?? (claim ? <>{claim.text} <Tagged claim={claim} /></> : page?.answer ? data.lacks.claims === 'closed' ? '还没有判断' : lackWord(data.lacks.claims ?? 'failed', '答案') : '还没有答案')}</span></span>
    <span className="dm-ask-sure">{claim && <>{claim.forecast ? <Odds claim={claim} /> : <Sure claim={claim} />}<Backing claim={claim} /></>}</span>
    <span className="dm-ask-missing">{missing.length > 0 && <><b>还缺</b><span>{missing[0]}{missing.length > 1 && <em>另有 {missing.length - 1} 样</em>}</span></>}</span>
    <span className="dm-ask-state" data-state={question.state}><StateIcon size={20} strokeWidth={2.4} aria-hidden="true" /><span>{QUESTION_STATE[question.state]}{place !== null && `，第 ${place} 个`}</span></span>
  </>;
}
