// What opens on the right: what one sentence, one line or the whole answer stands on. The page beside it does not move.
import type { Cite, Claim, ClaimRef, Question } from '@commerce/knowledge-contracts/v2';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { claimPanel, type Panel } from './because.ts';
import { Icon, Lost, Marks, Origin, Sentence, Since, Tags, Text, Waiting, type Ways } from './bits.tsx';
import { freshOf, looseOf, restsOn } from './front.ts';
import { fellWord, isShaken, leansOf, nowOf, type Lean } from './leans.ts';
import { claimAt, claimKey, claimRefOf, refKey, type Astray, type Book, type TopicData } from './reads.ts';
import { Side } from './Side.tsx';
import { useRead } from './useRead.ts';
import { after, astrayWord, dayWord, DOES_TO, gradeWord, many, more, REPLACED, SURE, writtenWord } from './words.ts';

const HEAD = { claim: '凭什么这么说', answer: '凭什么这么说', fresh: '新收下的', lines: '图上没画的', loose: '没挂上图的', column: '这一栏的', astray: '没归上题的', link: '说到它的', step: '凭什么这么连' } as const;
type Listed = { title: string; /** How sure it is, or how many there are. */ grade?: string | null; /** It has to be looked at again. */ review?: boolean; /** What has become of what it leans on. */ fell?: string | null; head?: string; leans: Lean[] };
type Given = { data: TopicData; book: Book; panel: Panel; ways: Ways; seen: string | null; astray: Astray | null; stage: RefObject<HTMLElement | null>; onClose: () => void; onAgain: () => void };
export function Because({ data, book, panel, ways, seen, astray, stage, onClose, onAgain }: Given) {
  const box = useRef<HTMLElement>(null);
  // Whoever reads with the keyboard goes on in here, and afterwards from where they came.
  useEffect(() => { const before = document.activeElement as HTMLElement | null; return () => before?.focus?.({ preventScroll: true }); }, []);
  useEffect(() => { box.current?.focus?.({ preventScroll: true }); }, [panel]);
  const listed = listOf(panel, { data, seen, astray });
  return <Side {...{ box, stage }}><header><h2 id="because">{panel.kind === 'astray' && astray?.owned ? '题外的' : HEAD[panel.kind]}</h2><button type="button" className="tool" aria-label="收起" onClick={onClose}><Icon of="close" /></button></header>
    <div className="inside" key={JSON.stringify(panel)}>{data.lacks.claims ? <Lost why={data.lacks.claims} what="收下的判断" onAgain={onAgain} />
      : listed ? <><h3><Text>{listed.title}</Text></h3>{listed.grade && <p className="grade">{listed.grade}<Marks of={listed.review ? ['要重看'] : []} /></p>}{listed.fell && <p className="fell">{listed.fell}</p>}<hr className="thick" />{listed.head && <h4>{listed.head}</h4>}<Leans {...{ data, leans: listed.leans, ways }} /></>
      : panel.kind === 'link' || panel.kind === 'step' ? <p className="nothing">图上已经没有它了</p> : panel.kind === 'claim' && <OfClaim key={panel.id} {...{ data, book, id: panel.id, ways, onAgain }} />}</div></Side>;
}
/** The panels that are a list of sentences. */
function listOf(panel: Panel, { data, seen, astray }: Pick<Given, 'data' | 'seen' | 'astray'>): Listed | null {
  const { conclusion, versions } = data, plain = (claims: Claim[]) => leansOf(versions, claims);
  if (panel.kind === 'answer') { const { leans, fell, review } = restsOn(data); return { title: conclusion?.text ?? data.topic.text, grade: conclusion && `把握${SURE[conclusion.confidence]}`, review, fell, head: '靠的是', leans }; }
  if (panel.kind === 'column') return { title: panel.of, grade: after('一共', panel.ids.length, '句'), leans: leansOf(versions, panel.ids.map(claimRefOf)) };
  if (panel.kind === 'fresh') return { title: '你上次看过以后', leans: plain(freshOf(data, seen).map(fresh => fresh.claim)) };
  if (panel.kind === 'lines') return { title: panel.of, grade: more(panel.ids.length, '条'), leans: plain(panel.ids.flatMap(id => claimAt(versions, id) ?? [])) };
  if (panel.kind === 'loose') { const claims = looseOf(data); return { title: `${many(claims.length, '句')}没挂上图`, leans: plain(claims) }; }
  if (panel.kind === 'link' || panel.kind === 'step') return ofChain(panel, data);
  if (panel.kind === 'astray') return { title: `${many(astray?.claims.length ?? 0, '句')}${astrayWord(astray?.owned ?? false)}`, leans: plain(astray?.claims ?? []) };
  return null;
}
/** What one thing on the chain, or one step of it, was taken from. Null once it is not there any more. */
function ofChain(panel: Extract<Panel, { kind: 'link' | 'step' }>, { chain, versions }: TopicData): Listed | null {
  const thing = (name: string) => chain?.things.find(one => one.name === name), distinct = (refs: ClaimRef[]) => leansOf(versions, refs.filter((ref, i) => refs.findIndex(other => claimKey(other) === claimKey(ref)) === i));
  if (panel.kind === 'link') { const it = thing(panel.name); return it ? { title: it.name, grade: it.note, leans: distinct([...it.from, ...chain!.lines.filter(line => line.from === it.id || line.to === it.id).flatMap(line => line.because)]) } : null; }
  const from = thing(panel.from), to = thing(panel.to), line = chain?.lines.find(one => one.from === from?.id && one.to === to?.id);
  return line && from && to ? { title: `${from.name}，${DOES_TO[line.direction]}${to.name}`, grade: line.said ? '有原件直说' : '没有哪份直说，是合起来推的', head: '靠的是', leans: distinct(line.because) } : null;
}
/** The sentences something leans on. One the library no longer has under that wording is said to be gone, not passed over. */
function Leans({ data, leans, ways }: Pick<Given, 'data' | 'ways'> & { leans: Lean[] }) {
  const missing = leans.filter(lean => !lean.claim && !lean.now).length;
  return <>{missing > 0 && <p className="words">{`${after('有', missing, '句')}找不到了`}</p>}<ul className="claims">{leans.map(({ ref, claim, now }) => claim ? <Sentence key={ref.id} {...{ data, claim, ways }} /> : now && <li key={ref.id} className="says"><p className="gone">原来那句找不到了</p><Since {...{ data, now, ways }} /></li>)}</ul></>;
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="part"><h4>{title}</h4>{children}</section>;
function OfClaim({ data, book, id, ways, onAgain }: Pick<Given, 'data' | 'book' | 'ways' | 'onAgain'> & { id: string }) {
  const found = claimPanel(data, id);
  if (!found) return <p className="nothing">这句已经收回了</p>;
  const { claim, title, text, supports, opposes, leans, before, asks } = found, now = nowOf(data.versions, claim), old = claim.state === 'replaced' || claim.state === 'withdrawn', fell = old ? null : fellWord(leans);
  return <><h3><Text>{title}</Text></h3><p className="grade">{gradeWord(claim, data.asOf, old || isShaken(data.versions, claim))}<Tags {...{ data, claim }} /></p>{fell && <p className="fell">{fell}</p>}{now !== undefined && <Since {...{ data, now, ways }} />}<hr className="thick" />
    <Part title="撑它的">{text && <p className="words"><Text>{text}</Text></p>}{supports.length || leans.length ? <><Cites {...{ data, book, cites: supports, ways, quoted: text === null }} />{leans.length > 0 && <Leans {...{ data, leans, ways }} />}</> : <p className="words">还没找到</p>}</Part>
    <Part title="说反话的">{opposes.length ? <Cites {...{ data, book, cites: opposes, ways, quoted: true }} /> : <p className="words">还没找到</p>}</Part>
    {claim.reasoning && <Owned of={claim.reasoning} />}
    {before && <Before {...{ data, claim, before }} />}
    {data.lacks.questions ? <Part title="还没查清的"><Lost why={data.lacks.questions} what="小题" onAgain={onAgain} /></Part> : asks.length > 0 && <Part title="还没查清的"><ul className="asks">{asks.map(question => <Asked key={question.id} {...{ question, ways }} />)}</ul></Part>}
  </>;
}
/** What whoever put it together owns up to. */
const Owned = ({ of: { inferred, careful, fallsIf } }: { of: NonNullable<Claim['reasoning']> }) => <>{([['推出来的一步', inferred], ['要当心', careful], ['什么情况算它倒', fallsIf]] as const).map(([title, words]) => words && <Part key={title} title={title}><p className="words"><Text>{words}</Text></p></Part>)}</>;
const Asked = ({ question, ways }: { question: Question; ways: Ways }) => <li><button type="button" className="words" onClick={() => ways.onGo({ page: 'topic', topic: question.id }, question.text)}><Text>{question.text}</Text></button></li>;
const Before = ({ data, claim, before }: { data: TopicData; claim: Claim; before: Claim }) => <Part title={claim.replaces ? REPLACED[claim.replaces.why] : '以前'}><p className="words" data-gone={claim.replaces?.why === 'was_wrong' || undefined}><Text>{before.text}</Text></p><p className="when">{`${dayWord(claim.times.learned, data.asOf)}换的`}</p></Part>;

/** The passages quoted, by where they are. The words of the passage are read from the source itself. */
function Cites({ data, book, cites, ways, quoted }: Pick<Given, 'data' | 'book' | 'ways'> & { cites: Cite[]; quoted: boolean }) {
  return <ul className="cites" aria-label={many(cites.length, '处')}>{cites.map(cite => <Quote key={`${refKey(cite.sourceRef)}#${cite.passage}`} {...{ data, book, cite, ways, quoted }} />)}</ul>;
}
function Quote({ data, book, cite, ways, quoted }: Pick<Given, 'data' | 'book' | 'ways'> & { cite: Cite; quoted: boolean }) {
  const line = data.named.find(item => item.sourceRef.objectId === cite.sourceRef.objectId), key = `${refKey(cite.sourceRef)}#${cite.passage}`;
  const reading = useRead(async () => quoted ? await book.passages({ sourceRef: cite.sourceRef, passages: [cite.passage] }) : null, `${key} ${quoted}`, book), text = reading.state === 'read' ? reading.result?.passages.find(passage => passage.id === cite.passage)?.text : undefined;
  return <li>{quoted && (reading.state === 'failed' ? <Lost why={reading.why} what="这一段" onAgain={reading.again} /> : text ? <p className="words"><Text>{text}</Text></p> : reading.state === 'read' ? <Lost why="missing" what="这一段" /> : <Waiting what="这一段" />)}<Origin {...{ data, cite, onGo: ways.onGo }}>{line && <span className="when">{writtenWord(line.publishedAt, data.asOf)}</span>}</Origin></li>;
}
