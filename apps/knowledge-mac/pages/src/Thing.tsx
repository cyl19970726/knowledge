// One thing in the middle: what has become of it, what reaches it, which sentences name it, and what is still asked about it.
import { Lost, Sentence, Sure, Text, type Ways } from './bits.tsx';
import { Around, pickedOf } from './drawings.tsx';
import { Ask } from './Front.tsx';
import { fellWord, isShaken, leansOf } from './leans.ts';
import type { TopicData } from './reads.ts';
import { thingPage } from './thing.ts';
import { after, isGraded, sureWord, yearsAgo } from './words.ts';

export function Thing({ data, id, ways, onAgain }: { data: TopicData; id: string; ways: Ways; onAgain: () => void }) {
  const page = thingPage(data, id);
  if (!page) return data.lacks.map ? <Lost why={data.lacks.map} what="图" onAgain={onAgain} /> : <p className="nothing">图上已经没有它了</p>;
  const { thing, it, what, by, into, out, says, asks } = page, old = by && yearsAgo(by.times.published, data.asOf), { lacks } = data, unsure = lacks.claims ?? data.unsure, fell = by && fellWord(leansOf(data.versions, by.because));
  return <article className="page thing">
    <h1><Text>{it.name}</Text>{it.called && <span className="own"><Text>{it.called}</Text></span>}</h1>
    {what ? <p className="what"><Text>{what}</Text></p> : thing.long && <p className="what"><Text>{thing.long}</Text></p>}
    {by && <div className="under"><span className="grade">{isGraded(by) && <>{isShaken(data.versions, by) ? '原来把握' : '把握'}<Sure level={by.confidence} /></>}<Text>{`${sureWord(by, data.asOf)}${old ? `，资料是${old}的` : ''}`}</Text></span>{fell && <span>{fell}</span>}</div>}
    <hr className="thick" />
    {(into.length > 0 || out.length > 0) && <><Around it={it} into={into} out={out} picked={pickedOf(ways.panel)} onLine={key => ways.onOpen({ kind: 'claim', id: key })} onThing={(to, name) => ways.onGo({ page: 'thing', topic: data.topic.id, id: to }, name)} /><hr /></>}
    <div className="columns">
      <section aria-labelledby="says"><h2 id="says">{says.length ? after('说到它的', says.length, '句') : unsure ? '说到它的' : '还没有哪句说到它'}</h2>{unsure && <Lost why={unsure} what="说到它的话" some={says.length > 0} onAgain={onAgain} />}<ul className="claims">{says.map(claim => <Sentence key={claim.id} {...{ data, claim, ways }} />)}</ul></section>
      <section aria-labelledby="asks"><h2 id="asks">{asks.length ? after('还在问它的', asks.length, '道') : lacks.questions ? '还在问它的' : '没有在问它的题'}</h2>{lacks.questions && <Lost why={lacks.questions} what="小题" onAgain={onAgain} />}<ul className="asks">{asks.map(question => <Ask key={question.id} {...{ data, question, ways }} />)}</ul></section>
    </div>
  </article>;
}
