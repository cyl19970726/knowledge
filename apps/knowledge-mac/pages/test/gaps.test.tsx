// What did not come, what is not finished, and what has changed since. Each of them is said, and none looks like there being nothing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Claim, ClaimRef } from '@commerce/knowledge-contracts/v2';
import type { Library } from '../src/library.ts';
import { claimKey, readTopic, topicsIn } from '../src/reads.ts';
import { sampleLibrary } from '../src/sample/index.ts';
import type { Shell, Told } from '../src/shell.ts';
import { service, SPACE } from './samples/service.ts';
import { all, App, called, does, fails, held, key, later, lost, one, press, sample, seen, show, Start, text } from './samples/window.tsx';

const whole = sampleLibrary(), questions = await whole.questions(), { claims, foundFor } = await whole.claims(), harbour = topicsIn(questions)[0]!, rooftops = topicsIn(questions)[1]!, ROOFTOPS = '城市屋顶菜园往哪走';
const toRooftops = () => press(called('屋顶菜园', '.topics button')), losts = () => all('.lost').map(item => item.textContent), claim = (words: string) => claims.find(one => one.text.includes(words))!;
/** The library with nothing but the second topic in it. */
const alone: Partial<Library> = { questions: async () => questions.filter(question => question.id !== harbour.id && question.parent !== harbour.id) };
/** The app around the page, of which only the menu item that reads again is used. */
function around(): { shell: Shell; again: () => Promise<void> } {
  let tell: ((what: Told) => void) | null = null;
  return { shell: { begin: async () => ({ library: null }), read: lost, show() {}, web() {}, connect() {}, listen: heard => { tell = heard; return () => { tell = null; }; } }, again: () => does(() => tell!({ do: 'again' })) };
}
/** Every version, with some of them put otherwise. */
const having = (...changed: (Partial<Claim> & ClaimRef)[]) => async () => held([...claims.map(one => ({ ...one, ...changed.find(next => claimKey(next) === claimKey(one)) })), ...changed.filter(next => !claims.some(one => claimKey(one) === claimKey(next))) as Claim[]]);

/** A library that lists its claims and does not say for which question each was found. */
const untold: Partial<Library> = { claims: async () => ({ claims, foundFor: null }) };
const has = async (library: Partial<Library>, id: string) => { const { claims: of, unsure } = await readTopic(sample(library), id); return { ids: new Set(of.map(one => one.id)), unsure }; };

test('a claim belongs to the topic it was found for, or a smaller question of that one, and nothing has to name it there', async () => {
  const fog = claim('近三年清晨的雾'), gap = questions.find(question => question.parent === rooftops.id)!, fresh = (i: number, text: string): Claim => ({ ...fog, id: `0000009${i}-0000-4000-8000-000000000001`, version: `0000099${i}-0000-4000-8000-000000000001`, text });
  // In the sample no map, no answer and no round of the topic tells of this one.
  const { changes } = (await whole.rounds({ questionId: harbour.id })).rounds[1]!; assert.ok(!changes.some(change => change.claim?.id === fog.id)); assert.ok((await has({}, harbour.id)).ids.has(fog.id)); assert.ok(!(await has({}, rooftops.id)).ids.has(fog.id));
  const deep = { ...gap, id: '00000006-0000-4000-8000-000000000009', parent: gap.id, text: '谁家的水泵能借？' }, [first, second, third] = [fresh(1, '隔壁楼的水泵空着。'), fresh(2, '泵房的钥匙在物业。'), fresh(3, '去年换过一次水表。')], lines = [[first, deep.id], [second, gap.id], [third, null]] as const;
  const library: Partial<Library> = { questions: async () => [...questions, deep], claims: async () => ({ claims: [...claims, first, second, third], foundFor: [...foundFor!, ...lines.map(([{ id, version }, questionId]) => ({ claim: { id, version }, questionId }))] }) };
  const [here, there, below] = [await has(library, rooftops.id), await has(library, harbour.id), await has(library, gap.id)];
  assert.deepEqual([first, second, third].map(one => [here.ids.has(one.id), there.ids.has(one.id), below.ids.has(one.id)]), [[true, false, true], [true, false, true], [false, false, false]]); assert.deepEqual([here.unsure, there.unsure, below.unsure], [null, null, null]);
  await show(<App library={sample(library)} seen={seen} />); await press(called('有一句没归到哪道题')); assert.deepEqual(all('.because .sentence').map(item => item.textContent), [third.text]);
});
test('another wording of a claim, found while something else was looked into, does not take it away from its topic', async () => {
  const fog = claim('近三年清晨的雾'), now: Claim = { ...fog, version: '00001399-0000-4000-8000-000000000001', text: '近五年清晨的雾，散得一年比一年晚。', replaces: { claim: { id: fog.id, version: fog.version }, why: 'has_changed' } }, old = { ...fog, state: 'replaced' as const, replacedBy: { id: now.id, version: now.version }, replacedWhy: 'has_changed' as const };
  const library = (questionId: string | null): Partial<Library> => ({ claims: async () => ({ claims: [...claims.map(one => one === fog ? old : one), now], foundFor: [...foundFor!, { claim: { id: now.id, version: now.version }, questionId }] }) });
  for (const questionId of [rooftops.id, null]) {
    assert.deepEqual([(await has(library(questionId), harbour.id)).ids.has(fog.id), (await has(library(questionId), rooftops.id)).ids.has(fog.id)], [true, questionId === rooftops.id]);
    await show(<App library={sample(library(questionId))} seen={seen} />); assert.doesNotMatch(text('.under'), /没归/);
  }
});
test('what the map or the answer names belongs to the topic as well, whatever it was found for', async () => {
  const [sold, price] = [claim('85% 已经卖出去'), claim('票价下个月涨')], library: Partial<Library> = { claims: async () => ({ claims, foundFor: foundFor!.map(line => line.claim.id === sold.id || line.claim.id === price.id ? { ...line, questionId: line.claim.id === sold.id ? null : rooftops.id } : line) }) };
  assert.ok((await has(library, harbour.id)).ids.has(sold.id), 'the answer names it'); assert.ok((await has(library, harbour.id)).ids.has(price.id), 'the map names it'); assert.ok((await has(library, rooftops.id)).ids.has(price.id));
});
test('a library that does not say for which question a claim was found is not taken to say that it was for none', async () => {
  await show(<App library={sample(untold)} seen={seen} />); assert.match(text('.under'), /归这道题的判断没读全$/); assert.doesNotMatch(text('.page'), /没归|再读一次/);
  await toRooftops(); assert.match(text('.columns'), /找到的 \d+ 句归这道题的判断没读全/); assert.match(text('.under'), /找到 \d+ 份原件/); assert.doesNotMatch(text('.page'), /收下的 \d+ 句|读了|还没有收下|没归|再读一次/, 'and to read it again would not help');
  // Nothing but the map would have named one of these.
  const bare: Partial<Library> = { map: async request => ({ ...await whole.map(request), nodes: [], edges: [], unplaced: [], hidden: 0, underReview: 0 }) };
  await show(<App library={sample({ ...untold, ...bare })} seen={seen} />); await toRooftops(); assert.match(text('.columns'), /^收下的判断归这道题的判断没读全$/); assert.match(text('.under'), /这道题的原件没读全/); assert.doesNotMatch(text('.page'), /还没有收下|还没有原件/);
  // One line that is left out is as good as none, and where there is one topic, everything belongs to it, whatever is said of it.
  assert.equal((await has({ claims: async () => ({ claims, foundFor: foundFor!.slice(1) }) }, harbour.id)).unsure, null, 'the map names that one'); assert.equal((await has({ claims: async () => ({ claims, foundFor: foundFor!.filter(line => line.claim.id !== claim('近三年清晨的雾').id) }) }, harbour.id)).unsure, 'untold');
  await show(<App library={sample({ ...alone, ...untold })} seen={seen} />); assert.equal(text('.page h1'), ROOFTOPS); assert.match(text('.columns'), /收下的 \d+ 句/); assert.doesNotMatch(text('.page'), /没读全/);
  // An empty library leaves nothing unsaid.
  await show(<App library={sample({ claims: async () => ({ claims: [], foundFor: null }), map: bare.map!, conclusion: async () => null })} seen={seen} />); assert.equal(text('.nothing'), '还没有收下的判断');
  await show(<App library={sample({ claims: async () => held([]), map: lost, conclusion: async () => null })} seen={seen} />); assert.match(text('.columns'), /^还没有收下的判断图没读到再读一次$/, 'the map cannot name one of none');
});
test('what an older service leaves out reaches the page as not said, though one part of its list had it', async () => {
  const { serviceLibrary } = await import('../src/service.ts'), { reply } = await import('./samples/service.ts'); let part = 0;
  const { claims: some, foundFor: said } = await serviceLibrary(SPACE, service(whole, { claims: () => reply(part++ ? { claims: claims.slice(2, 4), nextCursor: null } : { claims: claims.slice(0, 2), foundFor: foundFor!.slice(0, 2), nextCursor: '2' }) }).send).claims();
  assert.deepEqual([some.length, said], [4, null]);
});
test('a question that is not on the list yet may be one of the topic, so nothing found for it is said to be astray', async () => {
  const fog = claim('近三年清晨的雾'), late: Partial<Library> = { claims: async () => ({ claims, foundFor: foundFor!.map(line => line.claim.id === fog.id ? { ...line, questionId: '00000099-0000-4000-8000-000000000009' } : line) }) };
  assert.equal((await has(late, harbour.id)).unsure, 'failed'); await show(<App library={sample(late)} seen={seen} />); assert.match(text('.under'), /归这道题的判断没读全再读一次$/); assert.doesNotMatch(text('.under'), /没归/);
});
test('what was found for a question that hangs under no topic is not said to be for none', async () => {
  const fog = claim('近三年清晨的雾'), own = { ...questions.find(question => question.parent === harbour.id)!, id: '00000016-0000-4000-8000-000000000009', parent: null, text: '灯塔归谁管？' };
  await show(<App library={sample({ questions: async () => [...questions, own], claims: async () => ({ claims, foundFor: foundFor!.map(line => line.claim.id === fog.id ? { ...line, questionId: own.id } : line) }) })} seen={seen} />);
  await press(called('有一句不在这几道题里')); assert.match(text('.because'), /^题外的一句不在这几道题里近三年清晨的雾/); assert.doesNotMatch(text('.page'), /没归/);
});
test('where the rounds did not come it is known all the same which claims a topic has', async () => {
  const count = async (library: Partial<Library>) => { await show(<App library={sample(library)} seen={seen} />); await toRooftops(); return text('.columns').match(/(收下|找到)的 \d+ 句/)![0]; }, known = await count({});
  assert.match(known, /^收下/); assert.equal(await count({ rounds: lost }), known); assert.match(text('.under'), /查的进度没读到再读一次$/); assert.equal(all('.lost').length, 1);
});
test('how far a round has come is not drawn when nobody said', async () => {
  await show(<App library={sample()} seen={seen} />); assert.equal(all('.open .ring path').length, 6); assert.equal(all('.open .ring [data-on]').length, 1);
  await show(<App library={sample({ rounds: lost })} seen={seen} />); assert.equal(all('.open .ring').length, 1); assert.equal(all('.open .ring path').length, 0);
});
test('that there is none, that the library cannot give it, and that it did not come are three things', async () => {
  const none = { claims: async () => held([]), sources: async () => [], map: async (request: { questionId: string }) => ({ ...await whole.map(request), nodes: [], edges: [], unplaced: [], hidden: 0, underReview: 0 }), conclusion: async () => null, questions: async () => questions.filter(question => question.id === harbour.id) };
  await show(<App library={sample(none)} seen={seen} />);
  assert.match(text('.under'), /还没有原件/); assert.equal(text('.columns, .nothing'), '还没有收下的判断'); assert.equal(text('.open'), '还没有小题'); assert.equal(all('.lost').length, 0);
  for (const [why, says] of [['closed', (what: string) => `这个库还给不出${what}再读一次`], ['failed', (what: string) => `${what}没读到再读一次`]] as const) {
    await show(<App library={sample({ ...none, sources: fails(why), claims: fails(why) })} seen={seen} />); assert.deepEqual(losts(), [says('原件单子'), says('收下的判断')]); assert.doesNotMatch(text('.page'), /还没有(收下|原件)/);
    await show(<App library={sample({ ...none, questions: fails(why) })} seen={seen} />); assert.equal(text('.stage'), says('选题'));
  }
});
test('that the smaller questions did not come is said wherever they would stand', async () => {
  let asked = 0;
  // The list of topics came, and the reading of the page after it did not.
  const { question } = await whole.map({ questionId: harbour.id });
  const data = await readTopic(sample({ questions: lost }), harbour.id); assert.equal(data.topic.text, question.text); assert.equal(data.lacks.questions, 'failed');
  const { Front } = await import('../src/Front.tsx'), { Because } = await import('../src/Because.tsx'), { Thing } = await import('../src/Thing.tsx'), { bookOf } = await import('../src/reads.ts');
  const ways = { panel: null, unfolded: false, onGo() {}, onOpen() {}, onUnfold() {} }, again = () => { asked += 1; };
  await show(<Front {...{ data, ways }} seen={null} astray={null} onAgain={again} />); assert.equal(text('.open'), '小题没读到再读一次'); await press(called('再读一次', '.open button')); assert.equal(asked, 1);
  await show(<Because {...{ data, ways }} book={bookOf(sample())} panel={{ kind: 'claim', id: claimKey(claim('北滩渡口 2025')) }} seen={null} astray={null} stage={{ current: null }} onClose={() => {}} onAgain={again} />); assert.match(text('.because'), /还没查清的小题没读到再读一次/);
  await show(<Thing {...{ data, ways }} id={data.arrows[0]!.to} onAgain={again} />); assert.match(text('.thing'), /还在问它的小题没读到再读一次/); assert.doesNotMatch(text('.thing'), /没有在问它/);
});
test('a list of sources that did not come is not counted, and one source that did not open is not one without a name', async () => {
  const bad = claim('北滩渡口 2025').supports[0]!.sourceRef.objectId;
  await show(<App library={sample({ sources: lost, readSource: async request => request.sourceRef.objectId === bad ? lost() : whole.readSource(request) })} seen={seen} />);
  assert.match(text('.under'), /原件单子没读到再读一次引到的 \d 份/); assert.doesNotMatch(text('.under'), /读了/);
  await press(called('北滩', '.stroke')); assert.equal(text('.because .origin .cut'), '这份没读到');
  await press(called('东湾', '.stroke')); assert.equal(text('.because .origin .cut'), '早票停卖公告');
  await press(called('引到的')); assert.match(text('.sources'), /^原件原件单子没读到再读一次/);
});
test('closing what is open leaves the page where it is by now', async () => {
  await show(<App library={sample()} seen={seen} />);
  const stage = one('.stage');
  stage.scrollTop = 40; await press(called('北滩', '.stroke')); stage.scrollTop = 130; await press(called('东湾', '.stroke')); stage.scrollTop = 210; await key('Escape');
  assert.equal(all('.because').length, 0); assert.equal(stage.scrollTop, 210);
  // A source is opened at its passage once. After that it is where the reader left it, at the very top too.
  await press(called('北滩', '.stroke')); await press(one('.because .origin .link'));
  const paper = one('.stage'), passage = one('[data-here]'), high = passage.getBoundingClientRect;
  passage.getBoundingClientRect = () => ({ ...high.call(passage), top: 900 }); paper.clientHeight = 300; paper.scrollTop = 0;
  await press(one('.notes .sentence')); await key('Escape'); assert.equal(paper.scrollTop, 0);
});
test('a claim something leans on that was changed or taken back is marked, with what it says now, and how sure that made one is no longer said as if nothing had happened', async () => {
  const forecast = claims.find(one => one.because.length === 3)!, [first, second, third] = forecast.because.map(ref => claims.find(one => claimKey(one) === claimKey(ref))!) as [Claim, Claim, Claim], now: Claim = { ...first, version: '00001399-0000-4000-8000-000000000001', text: '眼下看，屋顶是够的。', replaces: { claim: { id: first.id, version: first.version }, why: 'was_wrong' } };
  const changed: Partial<Library> = { claims: having({ ...first, state: 'replaced', replacedBy: { id: now.id, version: now.version }, replacedWhy: 'was_wrong' }, { ...second, state: 'withdrawn' }, now) };
  const open = async (library: Partial<Library>) => { await show(<App library={sample({ ...alone, ...library })} seen={seen} />); await press(called(forecast.text.slice(0, 12), '.columns .sentence')); };
  await open({}); assert.doesNotMatch(text('.because'), /后来改了|撤下了|原来|靠的话里/); assert.match(text('.because .grade'), /^把握/);
  await open(changed);
  assert.match(text('.because .grade'), /^原来把握/); assert.match(text('.because .grade'), /要重看/); assert.equal(text('.because .fell'), '靠的话里，一句后来改了，一句撤下了');
  const leans = all('.because .claims .says'); assert.equal(leans.length, 3);
  assert.ok(leans[0]!.textContent.startsWith(first.text)); assert.match(leans[0]!.textContent, /后来改了现在说的是眼下看，屋顶是够的。$/); assert.match(leans[1]!.textContent, /撤下了$/); assert.ok(leans[2]!.textContent.startsWith(third.text)); assert.doesNotMatch(leans[2]!.textContent, /后来改了|撤下了/);
  await press(one('.because .says .sentence')); assert.match(text('.because .grade'), /^原来把握.*后来改了/); assert.match(text('.because .since'), /现在说的是眼下看/);
  await press(one('.because .since .sentence')); assert.equal(text('.because h3'), '眼下看，屋顶是够的。'); assert.equal(all('.because .since').length, 0); assert.match(text('.because'), /以前写错了/);
  // The same words with more behind them carry what they carried.
  await open({ claims: having({ ...first, state: 'replaced', replacedBy: { id: now.id, version: now.version }, replacedWhy: 'more_support' }, { ...now, text: first.text, replaces: { claim: { id: first.id, version: first.version }, why: 'more_support' } }) });
  assert.match(text('.because .grade'), /^把握/); assert.equal(all('.because .fell').length, 0); assert.doesNotMatch(text('.because .claims'), /后来改了|现在说的是/); assert.equal(all('.because .claims .sentence').filter(item => item.textContent === first.text).length, 1, 'and stand there once, in the newer version');
});
test('what a claim says now is the last wording of it, and where that one did not come it is said, not left at that it changed', async () => {
  const forecast = claims.find(one => one.because.length === 3)!, first = claims.find(one => claimKey(one) === claimKey(forecast.because[0]!))!, ref = (one: Claim) => ({ id: one.id, version: one.version });
  const [second, third] = [1, 2].map(i => ({ ...first, version: `0000139${i}-0000-4000-8000-000000000001`, text: `第 ${i + 1} 种说法。` })) as [Claim, Claim], replaced = (one: Claim, by: Claim): Claim => ({ ...one, state: 'replaced', replacedBy: ref(by), replacedWhy: 'was_wrong' });
  const open = async (...changed: Claim[]) => { await show(<App library={sample({ ...alone, claims: having(...changed) })} seen={seen} />); await press(called(forecast.text.slice(0, 12), '.columns .sentence')); return all('.because .claims .says')[0]!.textContent; };
  assert.match(await open(replaced(first, second), replaced(second, third), third), /后来改了现在说的是第 3 种说法。$/, 'two steps on');
  await press(one('.because .says .sentence')); assert.match(text('.because .since'), /^现在说的是第 3 种说法。/);
  for (const changed of [[replaced(first, second)], [replaced(first, second), replaced(second, third)]]) {
    const says = await open(...changed); assert.ok(says.startsWith(first.text)); assert.match(says, /后来改了现在那句没读到$/); assert.doesNotMatch(text('.because'), /第 2 种说法/);
    await press(one('.because .says .sentence')); assert.equal(text('.because .since'), '现在那句没读到'); assert.match(text('.because .grade'), /后来改了/);
  }
});
test('a claim something leans on that itself leans on what has changed is marked to be looked at again', async () => {
  const forecast = claims.find(one => one.because.length === 3)!, [middle] = forecast.because.map(ref => claims.find(one => claimKey(one) === claimKey(ref))!) as [Claim], base = claims.find(one => one.kind === 'fact' && one.state === 'standing' && !forecast.because.some(ref => ref.id === one.id))!, leans = { ...middle, because: [{ id: base.id, version: base.version }] };
  const open = async (...changed: Claim[]) => { await show(<App library={sample({ ...alone, claims: having(...changed) })} seen={seen} />); await press(called(forecast.text.slice(0, 12), '.columns .sentence')); return all('.because .claims .says')[0]!.textContent; };
  assert.doesNotMatch(await open(leans), /要重看/); assert.equal(all('.because .fell').length, 0);
  assert.match(await open(leans, { ...base, state: 'withdrawn' }), /要重看$/); assert.equal(text('.because .fell'), '靠的话里，一句要重看');
});
test('what could not be read once is read when it is asked for again', async () => {
  let good = false;
  await show(<App library={sample({ readSource: request => good ? whole.readSource(request) : lost() })} seen={seen} />); await press(one('.share')); assert.match(text('.because .cites'), /这一段没读到再读一次/);
  await press(called('再读一次', '.cites button')); assert.match(text('.because .cites'), /这一段没读到再读一次/); good = true;
  await press(called('再读一次', '.cites button')); assert.doesNotMatch(text('.because .cites'), /没读到/); assert.ok(text('.because .cites .words').length > 10);
});
test('an answer that rests on something changed says so beside how sure it is', async () => {
  const beitan = claim('北滩渡口 2025');
  await show(<App library={sample({ claims: having({ ...beitan, state: 'withdrawn' }) })} seen={seen} />);
  assert.match(text('.under'), /^原来把握低要重看靠的话里，一句撤下了靠这 6 句/); assert.match(text('.columns'), /北滩头班晚 2 小时撤下了/); assert.equal(all('.stroke').length, 3, 'what no longer holds is said, not drawn');
  await press(called('靠这 6 句')); assert.match(text('.because .grade'), /^原来把握低要重看$/); assert.equal(text('.because .fell'), '靠的话里，一句撤下了'); assert.equal(all('.because .claims .says').length, 6);
  // The claims may have come from before one of them was written.
  await show(<App library={sample({ claims: async () => held(claims.filter(one => one.id !== beitan.id)) })} seen={seen} />); assert.match(text('.under'), /^把握低靠的话里，一句找不到了/, 'which says nothing against it'); assert.match(text('.columns'), /北滩头班晚 2 小时找不到了/); await press(called('靠这 6 句')); assert.match(text('.because'), /有一句找不到了/);
});
test('what the map had no room for, and what it left off to be looked at again, stand with what the drawing left out', async () => {
  const map = (more: object) => async (request: { questionId: string }) => ({ ...await whole.map(request), hidden: 0, underReview: 0, ...more });
  await show(<App library={sample({ map: map({ hidden: 12, underReview: 3 }) })} seen={seen} />); assert.equal(all('.undrawn').length, 1); assert.deepEqual(one('.undrawn').childNodes.map(item => item.textContent), ['还有一句没挂上图', '12 样没放下', '三条在重看没画']);
  await toRooftops(); assert.equal(all('.undrawn').length, 1); assert.deepEqual(one('.undrawn').childNodes.map(item => item.textContent), ['还有六条', '12 样没放下', '三条在重看没画']);
  await show(<App library={sample({ ...alone, map: map({ hidden: 1, edges: [] }) })} seen={seen} />); assert.equal(text('.undrawn'), '一样没放下');
  await show(<App library={sample({ ...alone, map: map({}) })} seen={seen} />); assert.equal(text('.undrawn'), '还有六条');
});
test('a claim that belongs to no topic is found from any of them, and where that cannot be told it is said', async () => {
  const stray: Claim = { ...claim('北滩渡口 2025'), id: '00000099-0000-4000-8000-000000000001', version: '00000999-0000-4000-8000-000000000001', text: '鸥岛的灯塔去年换过灯。', kind: 'fact', drives: undefined };
  await show(<App library={sample()} seen={seen} />); assert.doesNotMatch(text('.under'), /没归/);
  await show(<App library={sample({ claims: having(stray) })} seen={seen} />); await press(called('有一句没归到哪道题')); assert.match(text('.because'), /^没归上题的一句没归到哪道题鸥岛的灯塔去年换过灯。青石港航运年审第 4 段$/);
  await press(one('.because .sentence')); assert.equal(text('.because h3'), stray.text); await toRooftops(); assert.ok(called('有一句没归到哪道题'));
  const many = Array.from({ length: 12 }, (_, i) => ({ ...stray, id: stray.id.replace(/1$/, String(i + 100)), text: `第 ${i + 1} 座灯塔。` })); await show(<App library={sample({ claims: having(...many) })} seen={seen} />); await press(called('有 12 句没归到哪道题')); assert.equal(text('.because h3'), '12 句没归到哪道题');
  // The other topic did not come whole, so what looks lost may be one of its own.
  await show(<App library={sample({ claims: having(stray), map: async request => request.questionId === rooftops.id ? lost() : whole.map(request) })} seen={seen} />); assert.match(text('.under'), /没归上题的判断没读到再读一次/); assert.equal(all('.under .link').some(item => item.textContent.includes('没归到')), false);
  await show(<App library={sample({ ...alone, claims: having(stray) })} seen={seen} />); assert.doesNotMatch(text('.under'), /没归/);
});
test('only a source that is read to the end counts as read', async () => {
  const { rounds, unfinished } = await whole.rounds({ questionId: rooftops.id }), refs = (await whole.sources()).slice(-5).map(line => line.sourceRef), item = (state: 'queued' | 'running' | 'failed', i: number) => ({ job: `0000009${i}-0000-4000-8000-000000000001`, sourceRef: refs[i]!, state, why: ({ queued: 'in_line', running: 'being_done', failed: 'needs_person' } as const)[state], reason: null });
  assert.equal(unfinished.count, 2);
  const under = async (left: typeof unfinished) => { await show(<App library={sample({ ...alone, rounds: async () => ({ rounds, unfinished: left }) })} seen={seen} />); return text('.under'); }, count = (await whole.sources()).length;
  assert.match(await under({ count: 0, items: [] }), new RegExp(`读了 ${count} 份原件$`));
  assert.match(await under({ count: 4, items: [item('failed', 0), item('running', 1), item('queued', 2), item('queued', 3)] }), new RegExp(`读了 ${count - 4} 份原件正在读一份，两份还没轮到，一份没读成$`));
  assert.match(await under({ count: 12, items: Array.from({ length: 12 }, (_, i) => ({ ...item('running', i % 5), job: `000009${String(i).padStart(2, '0')}-0000-4000-8000-000000000001` })) }), /正在读 12 份$/);
  // The library names a hundred at the most, so of the rest it cannot be told which they are.
  assert.match(await under({ count: 130, items: [item('queued', 0)] }), new RegExp(`有 ${count} 份原件一份还没轮到，另有 129 份没读完$`));
  await press(called('份原件')); assert.match(text('.sources'), /，还没轮到/);
  // What a service says of it gets as far as the page.
  const { serviceLibrary } = await import('../src/service.ts'); assert.deepEqual((await serviceLibrary(SPACE, service(whole).send).rounds({ questionId: rooftops.id })).unfinished, unfinished);
});
test('it says that it is reading, and never shows an empty page', async () => {
  const topics = later<typeof questions>(), map = later<Awaited<ReturnType<Library['map']>>>(), source = later<Awaited<ReturnType<Library['readSource']>>>();
  await show(<App library={sample({ questions: topics.read, map: map.read, readSource: source.read })} seen={seen} />);
  assert.equal(text('.stage'), '正在读选题'); await topics.come(questions); assert.equal(text('.stage'), '正在读这道题'); await map.come(await whole.map({ questionId: harbour.id })); assert.match(text('.page h1'), /^天气在拦/);
  await press(one('.share')); assert.match(text('.because .cites'), /^正在读这一段/); await press(one('.because .origin .link')); assert.equal(text('.leaf'), '正在读这份原件');
});
test('a page that could not be read again stays as it was, and says so above', async () => {
  let good = true;
  const either = <Request extends unknown[], Result>(read: (...request: Request) => Promise<Result>) => (...request: Request) => good ? read(...request) : lost(), { shell, again } = around();
  await show(<App library={sample({ map: either(whole.map) })} {...{ seen, shell }} />); const page = text('.page');
  good = false; await again(); assert.equal(text('.page'), page); assert.equal(text('.notice'), '图没读到，下面还是刚才读到的再读一次'); assert.equal(all('.lost').length, 1);
  good = true; await press(called('再读一次')); assert.equal(text('.page'), page); assert.equal(all('.notice').length, 0);
  // When nothing at all comes.
  await show(<App library={sample({ map: either(whole.map), questions: either(whole.questions), claims: either(whole.claims) })} {...{ seen, shell }} />);
  good = false; await again(); assert.equal(text('.page'), page); assert.equal(text('.notice'), '这道题没读到，下面还是刚才读到的再读一次');
});
test('while it is read again the page stays, and that it is being read is said', async () => {
  const slow = later<Awaited<ReturnType<Library['map']>>>(), map = await whole.map({ questionId: harbour.id }), { shell, again } = around();
  let first = true;
  await show(<App library={sample({ map: async request => request.questionId !== harbour.id ? whole.map(request) : first ? map : slow.read() })} {...{ seen, shell }} />);
  const page = text('.page');
  first = false; await again(); assert.equal(text('.page'), page); assert.equal(text('.busy'), '正在再读一遍'); await slow.come(map); assert.equal(all('.busy').length, 0);
});
test('who asks for it again and again gets one reading at a time, and the one before it goes no further', async () => {
  const { shell, again } = around(), asked: string[] = [], third = { ...questions.find(question => question.id === harbour.id)!, id: '00000016-0000-4000-8000-000000000008', text: '再一道题' }; let slow = later<void>(), before = slow, waits: string | null = null;
  const library = sample({ questions: async () => [...questions, third], map: async request => { asked.push(request.questionId); if (request.questionId === waits) await slow.read(); return request.questionId === third.id ? { ...await whole.map({ questionId: harbour.id }), question: { id: third.id, text: third.text } } : whole.map(request); } });
  const count = (id: string) => asked.filter(one => one === id).length;
  await show(<App library={library} {...{ seen, shell }} />); assert.deepEqual([harbour.id, rooftops.id, third.id].map(count), [1, 1, 1]);
  waits = harbour.id; await again(); await again(); await again(); assert.equal(text('.busy'), '正在再读一遍'); assert.equal(count(harbour.id), 2, 'it waits for what is being read');
  // The page has come and the topics beside it are still being read: another reading may begin, and that one is over.
  waits = rooftops.id; slow = later<void>(); await before.come(); assert.equal(all('.busy').length, 0); assert.deepEqual([count(rooftops.id), count(third.id)], [2, 1]);
  before = slow; waits = null; await again(); assert.deepEqual([harbour.id, rooftops.id, third.id].map(count), [3, 3, 2]); await before.come(); assert.deepEqual([harbour.id, rooftops.id, third.id].map(count), [3, 3, 2]);
});
test('what was opened out stays open for whoever comes back', async () => {
  await show(<App library={sample()} seen={seen} />); assert.equal(all('.open .ask').length, 3);
  await press(called('还有一道')); assert.equal(all('.open .ask').length, 4); await press(called('2024 年底停航', '.ask')); await key('[', { metaKey: true }); assert.equal(all('.open .ask').length, 4);
  // Opened out while something stood beside the page, it is so when that is closed.
  await show(<App library={sample()} seen={seen} />); await press(called('北滩', '.stroke')); await press(called('还有一道')); await key('Escape'); assert.equal(all('.open .ask').length, 4);
});

test('an answer that comes late, for something else by now, is dropped', async () => {
  const slow = later<Awaited<ReturnType<Library['map']>>>();
  await show(<App library={sample({ map: request => request.questionId === harbour.id ? slow.read() : whole.map(request) })} seen={seen} />);
  assert.equal(text('.stage'), '正在读这道题'); await toRooftops(); assert.equal(text('.page h1'), ROOFTOPS);
  await slow.come(await whole.map({ questionId: harbour.id })); assert.equal(text('.page h1'), ROOFTOPS); assert.equal(all('.busy').length, 0); assert.equal(all('.topics [aria-current]').length, 1); assert.match(text('.topics [aria-current]'), /屋顶菜园/);
});
test('nothing of the last topic is left on the next while that is read, or when it does not come', async () => {
  const slow = later<Awaited<ReturnType<Library['map']>>>();
  await show(<App library={sample({ map: request => request.questionId === rooftops.id ? slow.read() : whole.map(request) })} seen={seen} />); await toRooftops();
  assert.equal(text('.stage'), '正在读这道题'); assert.equal(all('.because, .notice, .busy').length, 0);
  await slow.come(await whole.map({ questionId: rooftops.id })); assert.equal(text('.page h1'), ROOFTOPS);
  const gone = '00000000-0000-4000-8000-000000000000';
  await show(<App library={sample({ questions: async () => [...questions, { ...questions[0]!, id: gone, text: '另一道题' }], map: request => request.questionId === gone ? lost() : whole.map(request) })} seen={seen} />);
  await press(called('另一道题', '.topics button')); assert.equal(text('.page h1'), '另一道题'); assert.doesNotMatch(text('.stage'), /天气在拦/);
});
test('a claim taken back or replaced is not one that was taken in', async () => {
  const taken = claims.filter(one => one.state !== 'replaced').find(one => one.text.includes('楼顶'))!, count = async (library: Partial<Library>) => { await show(<App library={sample({ ...alone, ...library })} seen={seen} />); return Number(text('.columns').match(/收下的 (\d+) 句/)![1]); }, before = await count({});
  assert.equal(await count({ claims: having({ ...taken, state: 'withdrawn' }) }), before - 1); assert.ok(!all('.columns .claims .sentence').some(item => item.textContent === taken.text));
  assert.equal((await readTopic(sample({ ...alone, claims: having({ ...taken, state: 'withdrawn' }) }), rooftops.id)).claims.some(one => one.id === taken.id), false);
});
test('a forecast is not something to be sure of, and one that did not come true says so', async () => {
  const forecast = claims.find(one => one.kind === 'forecast')!, open = async (more: Partial<Claim>) => { await show(<App library={sample({ ...alone, claims: having({ ...forecast, ...more }) })} seen={seen} />); await press(called(forecast.text.slice(0, 14), '.columns .sentence')); };
  await open({ confidence: 'high' }); assert.match(text('.because .grade'), /^预测，到 .*看预测$/); assert.doesNotMatch(text('.because .grade'), /把握|家说|高/);
  await open({ state: 'came_false' }); assert.match(text('.because .grade'), /没说中$/); assert.match(called(forecast.text.slice(0, 14), '.columns .says').textContent, /没说中/);
  await open({ state: 'came_true' }); assert.match(text('.because .grade'), /[^没]说中了$/);
});
test('as many say it as are counted, and no more', async () => {
  const beitan = claim('北滩渡口 2025');
  for (const [independent, says] of [[1, '只有 1 家说'], [2, '2 家说'], [5, '5 家说']] as const) { await show(<App library={sample({ claims: having({ ...beitan, independent }) })} seen={seen} />); await press(called('北滩', '.stroke')); assert.equal(text('.because .grade'), `把握低，${says}`); }
});
test('a note stands beside the very version of a source it was taken from', async () => {
  const beitan = claim('北滩渡口 2025'), cite = beitan.supports[0]!, newer = { ...cite.sourceRef, versionId: '00001299-0000-4000-8000-000000000001' };
  const lines = (await whole.sources()).map(line => line.sourceRef.objectId === newer.objectId ? { ...line, sourceRef: newer } : line);
  const library = sample({ sources: async () => lines, readSource: async request => { const source = await whole.readSource({ ...request, sourceRef: { ...request.sourceRef, versionId: cite.sourceRef.versionId } }); return { ...source, record: { ...source.record, ref: request.sourceRef } }; } });
  await show(<App library={library} seen={seen} />); await press(called('份原件')); await press(called('青石港航运年审', '.sources button')); assert.equal(text('.gave'), '这一份还没写出哪句'); assert.equal(all('[data-notes]').length, 0);
  await key('[', { metaKey: true }); await key('[', { metaKey: true }); await press(called('北滩', '.stroke')); await press(one('.because .origin .link')); assert.equal(text('.gave'), '这一份写出了两句');
});
test('who is not let in gets nothing of the topic, only why', async () => {
  for (const [why, says] of [['barred', '这份连接进不去'], ['expired', '连接过期了']] as const) {
    const library = sample({ claims: fails(why) });
    await assert.rejects(readTopic(library, harbour.id), { why });
    await show(<App library={library} seen={seen} />); assert.equal(text('.stage'), `${says}，这道题没读到再读一次`); assert.equal(all('.columns, .open, .drawing').length, 0);
  }
});
test('only a page on the web is offered as one', async () => {
  const { webPageOf } = await import('../src/original.ts'), of = (name: string) => webPageOf({ record: { provenance: { externalIdentity: { externalObjectId: name } } } });
  assert.equal(of('https://harbour.example/notice'), 'https://harbour.example/notice'); assert.equal(of('http://harbour.example/notice'), 'http://harbour.example/notice');
  for (const name of ['smb://harbour.example/x', 'file:///etc/hosts', 'javascript:alert(1)', 'ftp://harbour.example/x', 'data:text/html,x', 'vnc://harbour.example', '早票停卖公告', '']) assert.equal(of(name), null, name);
});

test('a connection that was not read is said to be so, and is not taken for none', async () => {
  const { answers: { beginRefused, beginBroken, beginWithNone } } = JSON.parse(readFileSync(new URL('../../bridge.json', import.meta.url), 'utf8'));
  const connected: string[] = [], played = service(whole), seens = { library: seen, sample: seen }, answers: (() => Promise<unknown>)[] = [];
  const shell = { begin: () => answers.shift()!(), read: played.send, show() {}, web() {}, connect: () => { connected.push('connect'); }, listen: () => () => {} } as unknown as Shell, start = () => show(<Start shell={shell} sample={sampleLibrary} seen={seens} />);
  const wait = later<unknown>();
  answers.push(wait.read); await start(); assert.equal(text('.stage'), '正在读连接'); await wait.come(beginRefused);
  assert.equal(text('.stage'), '连接没读出来再试一次换一份连接'); assert.equal(played.asked.length, 0); await press(called('换一份连接')); assert.deepEqual(connected, ['connect']);
  answers.push(async () => ({ library: SPACE })); await press(called('再试一次')); assert.match(text('.page h1'), /^天气在拦/); assert.ok(played.asked.length > 0, 'and it is the one of the service');
  answers.push(async () => beginBroken); await start(); assert.match(text('.stage'), /^连接没读出来/);
  answers.push(lost); await start(); assert.match(text('.stage'), /^连接没读出来/);
  answers.push(async () => beginWithNone); await start(); assert.match(text('.page h1'), /^天气在拦/);
  await show(<Start shell={null} sample={sampleLibrary} seen={seens} />); assert.match(text('.page h1'), /^天气在拦/);
});
