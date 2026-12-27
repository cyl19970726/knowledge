// What a library says a question comes down to: the sentence, how sure it is, its columns, and the three ways in which there is none.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Claim, Conclusion } from '@commerce/knowledge-contracts/v2';
import { fitting } from '../src/figure.ts';
import { columnsOf } from '../src/front.ts';
import type { Library } from '../src/library.ts';
import { claimKey, readTopic, topicsIn } from '../src/reads.ts';
import { sampleLibrary } from '../src/sample/index.ts';
import { serviceLibrary } from '../src/service.ts';
import { answers, concluded, type Said } from './samples/answers.ts';
import { closed, refuse, reply, service, SPACE } from './samples/service.ts';
import { all, App, called, fails, key, lost, one, press, sample, show, text } from './samples/window.tsx';

const whole = sampleLibrary(), questions = await whole.questions(), harbour = topicsIn(questions)[0]!;
const open = async (library: Partial<Library>) => { await show(<App library={sample(library)} seen={() => null} />); };
const columns = async (library: Partial<Library>) => columnsOf(await readTopic(sample(library), harbour.id)), sections = () => all('.columns > section').map(item => item.textContent);
const line = (place: string, more: object = {}): Said => [`${place}晚了`, `${place}的船晚开。`, { line: ['雾散得晚', place, '晚了'], ...more }], share = (percent: number, short = '等雾的'): Said => [short, `晚开的班次里，${percent}% 在等雾。`, { percent }], plain = (words: string): Said => [words, `${words}，簿子上这么写。`];
/** One column with these, beside another one that nobody looks at. */
const beside = (...says: Said[]) => concluded([{ title: '开晚了', note: null, says }, { title: '别的', note: null, says: [plain('别的话')] }]);

test('a column has one picture: its lines from two on, otherwise a share, otherwise its one line; whatever is not in the picture is a sentence', async () => {
  const drawn = async (...says: Said[]) => { const [{ lines, share, says: words }] = await columns(beside(...says)) as [Awaited<ReturnType<typeof columns>>[number]]; return [lines.length, share?.percent ?? null, words.map(say => say.text)]; };
  assert.deepEqual(await drawn(line('东湾'), share(70), line('北滩'), plain('雾多在清晨')), [2, null, ['等雾的', '雾多在清晨']]);
  assert.deepEqual(await drawn(line('东湾'), plain('雾多在清晨'), share(70), share(20, '等灯的')), [0, 70, ['东湾晚了', '雾多在清晨', '等灯的']]);
  assert.deepEqual(await drawn(plain('雾多在清晨'), line('东湾')), [1, null, ['雾多在清晨']]); assert.deepEqual(await drawn(plain('雾多在清晨'), plain('午后很少')), [0, null, ['雾多在清晨', '午后很少']]);
  // Only a part of a hundred can be counted out in cells.
  assert.deepEqual(await drawn(share(140), plain('雾多在清晨')), [0, null, ['等雾的', '雾多在清晨']]);
});
test('every claim a column names stands there once, whatever the column mixes, with a map and without', async () => {
  for (const [name, of] of Object.entries(answers)) for (const without of [{}, { map: lost }]) for (const column of await columns({ ...of(), ...without })) {
    const { found } = of(), short = (id: string) => found.find(claim => claim.id === id)!, there = [...column.lines.map(({ key }) => key.split('/')[0]!), ...[column.share ?? [], column.says].flat().map(say => say.ref.id)];
    assert.deepEqual([...there].sort(), column.refs.map(ref => ref.id).sort(), name); assert.equal(new Set(there).size, column.refs.length); assert.ok(there.every(short)); if ('map' in without) assert.equal(column.lines.length, 0);
  }
});
test('four columns of all sorts: lines, a share, sentences, the line under a title only where there is one', async () => {
  const { found } = answers.four(); await open(answers.four());
  assert.deepEqual(all('.columns h2').map(item => item.textContent), ['开晚了', '停下了', '还没说定', '照样在开']); assert.deepEqual(all('.columns .note').map(item => item.textContent), ['四处，都是因为天气', '今年多停的班次', '年底前的船票']); assert.equal(one('.columns').getAttribute('data-count'), '4');
  const [late, stopped, unsettled, sailing] = sections() as [string, string, string, string];
  assert.equal(all('.stroke').length, 4); assert.match(late, /等雾的占晚开的 70%等灯的没有分开记有争雾多在清晨$/); assert.equal(all('.stroke[data-contested]').length, 1); assert.match(late, /石桥分批放船有人不同意/);
  assert.match(stopped, /60%因为船坏了没人修六条船等一位师傅两位学徒都走了/); assert.equal(all('.cells[data-held] [data-full]').length, 6); assert.match(sailing, /85%已经卖出去有争来坐船的人多了一成午后的班次都准点$/);
  // One without short words says it in its own, and what is a view or a forecast does not pass for more.
  assert.match(unsettled, /^还没说定渡口看来也可以因为航标灯不够亮，把船再往后推。看法明年雾还会更多预测/); assert.ok(unsettled.includes(found.find(claim => claim.text.startsWith('四处渡口记晚开'))!.text));
  await press(called('夜里没人值班', '.say')); assert.equal(text('.because h3'), '船坞夜里没有人值班。'); assert.equal(called('夜里没人值班', '.say').getAttribute('aria-pressed'), 'true'); await press(one('.share')); assert.match(text('.because h3'), /10 班里 6 班/);
});
test('two columns and three are drawn the same way, and so is as much as the contract lets into every cell', async () => {
  for (const [name, count] of [['two', 2], ['three', 3]] as const) { await open(answers[name]()); assert.equal(all('.columns > section').length, count); assert.equal(all('.columns > section .stroke, .columns > section .cells').length > 0, true); }
  const { said } = answers.full(); await open(answers.full());
  assert.equal(text('.page h1'), said.text); assert.deepEqual(all('.columns h2').map(item => item.textContent), said.columns.map(column => column.title)); assert.deepEqual(all('.columns .note').map(item => item.textContent), said.columns.map(column => column.note)); assert.ok(said.columns.every(column => column.title.length === 40 && column.note!.length === 100));
});
test('a share that says its own number has it shown large in the middle of its words, and never twice', async () => {
  const said = async (short: string | null, percent: number, own = '这一句，簿子上另有说法。') => { await open(beside([short, own, { percent }], plain('雾多在清晨'))); return [text('.share'), text('.share strong'), one('.share .cells').getAttribute('aria-label')]; };
  assert.deepEqual(await said('85% 的票已经卖出去了', 85), ['85%的票已经卖出去了', '85%', '85% 的票已经卖出去了']);
  assert.deepEqual(await said('今年多停的，70%，都怪雾', 70), ['今年多停的70%都怪雾', '70%', '今年多停的，70%，都怪雾']); assert.deepEqual(await said('多停的七成因为雾', 70), ['多停的七成因为雾', '七成', '多停的七成因为雾']);
  assert.deepEqual(await said('不到 40％', 40), ['不到40%', '40%', '不到 40％']); assert.deepEqual(await said('70%', 70), ['70%', '70%', '70%']); assert.deepEqual(await said(null, 12.5, '改走公路的占 12.5%。'), ['改走公路的占12.5%', '12.5%', '改走公路的占 12.5%。']);
  assert.deepEqual(await said('多停的 7 成因为雾', 70), ['多停的7成因为雾', '7成', '多停的 7 成因为雾']); assert.deepEqual(await said('这 5 成的票里，夜班占 50%', 50), ['这 5 成的票里，夜班占50%', '50%', '这 5 成的票里，夜班占 50%']); assert.deepEqual(await said('卖出 7 成本地票', 70), ['卖出7成本地票', '7成', '卖出 7 成本地票']);
  // Another number in it is not the share, however alike they look.
  for (const [short, percent] of [['185% 的票', 85], ['3.5% 的票', 5], ['七成五的票', 70], ['年底前的船票（85%）卖完了', 85], ['两三成的票', 30], ['5 成员国的票', 50], ['3 成本项', 30], ['一成七成的票', 80], ['去年是 60%', 85], ['票卖得快', 85]] as const) assert.deepEqual(await said(short, percent), [`${percent}%${short}`, `${percent}%`, `${percent}% ${short}`]);
});
test('that somebody disagrees is said by the conclusion, and is shown though the claims do not say it yet', async () => {
  const { said, ...rest } = beside(line('东湾'), line('北滩'), plain('雾多在清晨')), [first, second] = said.columns as [Conclusion['columns'][number], Conclusion['columns'][number]];
  await open(rest); assert.doesNotMatch(text('.columns'), /有争|不同意/);
  await open({ ...rest, conclusion: async () => ({ ...said, columns: [{ ...first, claims: first.claims.map((item, i) => ({ ...item, contested: i !== 1 })) }, second] }) }); assert.equal(all('.stroke[data-contested]').length, 1); assert.match(text('.columns'), /东湾晚了有人不同意北滩晚了雾多在清晨有争/);
});
test('what does not fit is counted, and opens with everything the column names', async () => {
  const says = Array.from({ length: 20 }, (_, i) => plain(`第 ${i + 1} 句`)); await open(beside(...says));
  const some = all('.columns > section')[0]!, count = says.length - Number(some.textContent.match(/还有 ?(\d+) 句$/)?.[1]); assert.ok(count >= 3 && count < 19, `${count}`); assert.match(some.textContent, new RegExp(`第 ${count} 句还有`));
  await press(called('还有', '.shorts .link')); assert.match(text('.because'), /^这一栏的开晚了一共 20 句第 1 句，簿子上这么写。/); assert.equal(all('.because .claims .sentence').length, 20); assert.equal(all('.shorts .link[aria-pressed="true"]').length, 1); await key('Escape');
  await open(beside(...says.slice(0, 3))); assert.doesNotMatch(text('.columns'), /还有.*句/);
});
test('how many sentences fit depends on the room, never fewer than a few, and none is held back alone', () => {
  const says = Array.from({ length: 10 }, () => '一句短话'), each = 42;
  assert.equal(fitting(says, 300, 10 * each, 3), 10); assert.equal(fitting(says, 300, 10 * each - 1, 3), 10, 'one alone'); assert.equal(fitting(says, 300, 6 * each + 40, 3), 6, 'and room to say that there are more'); assert.equal(fitting(says, 300, 6 * each + 39, 3), 5);
  assert.equal(fitting(says, 300, 0, 3), 3); assert.equal(fitting(says, 300, -500, 3), 3); assert.equal(fitting(says.slice(0, 4), 300, 0, 3), 4); assert.equal(fitting(says.map(say => say.repeat(12)), 300, 420, 1), 4, 'three lines each');
});
test('a claim that no longer says what it said is not drawn: it stands in words with what became of it, and the conclusion has to be looked at again', async () => {
  await open(answers.review()); assert.match(text('.under'), /^把握低要重看靠的话里，一句后来改了，一句撤下了靠这 3 句/);
  assert.deepEqual(all('.place .name').map(item => item.textContent), ['石桥', '霜汀']); assert.match(sections()[0]!, /东湾一度停卖早票后来改了等雾的占晚开的 70%北滩头班晚 2 小时撤下了/);
  await press(called('东湾一度停卖早票', '.say')); assert.match(text('.because'), /后来改了现在说的是东湾渡口的早票已经恢复了。/);
  await press(called('靠这 3 句')); assert.match(text('.because .grade'), /^把握低要重看$/); assert.equal(text('.because .fell'), '靠的话里，一句后来改了，一句撤下了'); assert.match(text('.because .claims'), /停卖过早票。.*后来改了现在说的是东湾渡口的早票已经恢复了。/);
  // The library may be the only one to know, or something fell that is only named in a column.
  const { said, ...rest } = answers.two(); await open({ ...rest, conclusion: async () => ({ ...said, needsReview: true }) }); assert.match(text('.under'), /^把握低要重看靠这 3 句/);
  await open(rest); assert.match(text('.under'), /^把握低靠这 3 句/); assert.doesNotMatch(text('.page'), /要重看|原来/);
});
test('a share that was taken back is not counted out, and a line that is being looked at again is said, for a drawing cannot say that', async () => {
  const { found, claims, ...rest } = beside(share(70), line('东湾'), line('北滩')), changed = (index: number, state: Claim['state']) => ({ ...rest, claims: async () => { const { claims: all, foundFor } = await claims(); return { claims: all.map(claim => claim.id === found[index]!.id ? { ...claim, state } : claim), foundFor }; } });
  const at = async (index: number, state: Claim['state']) => { const [{ lines, share, says }] = await columns(changed(index, state)) as [Awaited<ReturnType<typeof columns>>[number]]; return [lines.length, share?.percent ?? null, says.map(say => [say.text, ...say.marks].join())]; };
  assert.deepEqual(await at(1, 'needs_review'), [0, 70, ['东湾晚了,在重看', '北滩晚了']]); assert.deepEqual(await at(0, 'needs_review'), [2, null, ['等雾的,在重看']]);
  const { found: two, claims: read, ...left } = beside(share(70), plain('雾多在清晨')); assert.equal((await columns({ ...left, claims: read }))[0]!.share!.percent, 70);
  const [gone] = await columns({ ...left, claims: async () => { const { claims: all, foundFor } = await read(); return { claims: all.map(claim => claim.id === two[0]!.id ? { ...claim, state: 'withdrawn' as const } : claim), foundFor }; } }); assert.equal(gone!.share, null); assert.deepEqual(gone!.says[0]!.marks, ['撤下了']);
});
test('what only a column names belongs to the question, whatever it was found for', async () => {
  const { found, claims, ...rest } = beside(...['雾多在清晨', '午后很少', '等灯的不多', '夜里没有灯'].map(plain)), last = found[3]!, stray: Partial<Library> = { ...rest, claims: async () => { const { claims: all, foundFor } = await claims(); return { claims: all, foundFor: foundFor!.map(item => item.claim.id === last.id ? { ...item, questionId: null } : item) }; } };
  assert.ok((await readTopic(sample(stray), harbour.id)).claims.some(claim => claim.id === last.id)); await open(stray); assert.doesNotMatch(text('.under'), /没归/);
});
test('the same words with more behind them are the same claim: still drawn, and not marked', async () => {
  const { found, claims, map, ...rest } = answers.two(), [first] = found as [Claim], now: Claim = { ...first, version: '00002102-0000-4000-8000-000000000001', independent: 2, replaces: { claim: { id: first.id, version: first.version }, why: 'more_support' } };
  const held = async () => { const { claims: all, foundFor } = await claims(); return { claims: [...all.map(claim => claimKey(claim) === claimKey(first) ? { ...claim, state: 'replaced' as const, replacedBy: { id: now.id, version: now.version }, replacedWhy: 'more_support' as const } : claim), now], foundFor: [...foundFor!, { claim: { id: now.id, version: now.version }, questionId: harbour.id }] }; };
  await open({ ...rest, claims: held, map: async request => { const drawn = await map!(request); return { ...drawn, edges: drawn.edges.map(edge => edge.claim.id === now.id ? { ...edge, claim: { id: now.id, version: now.version } } : edge) }; } });
  assert.equal(all('.stroke').length, 4); assert.doesNotMatch(text('.page'), /后来改了|要重看|原来/); await press(called('靠这 3 句')); assert.doesNotMatch(text('.because'), /后来改了|现在说的是/); assert.equal(all('.because .claims .sentence').length, 3);
});
test('a claim that did not come leaves its short words standing, and says that it is not there', async () => {
  const { found, claims, ...rest } = beside(plain('雾多在清晨'), [null, '午后很少有雾。'], plain('等灯的不多')), gone = new Set(found.slice(0, 2).map(claim => claim.id));
  await open({ ...rest, claims: async () => { const { claims: all, foundFor } = await claims(); return { claims: all.filter(claim => !gone.has(claim.id)), foundFor: foundFor!.filter(line => !gone.has(line.claim.id)) }; } });
  assert.equal(sections()[0], '开晚了雾多在清晨找不到了原来那句找不到了等灯的不多'); assert.equal(all('.columns > section')[0]!.querySelectorAll('button').length, 1, 'nothing opens where there is nothing');
});
test('no such port, not read, and nobody has written one are three things; a conclusion without a sentence is none', async () => {
  const at = async (instead: Parameters<typeof service>[1], library: Library = whole) => { await show(<App library={serviceLibrary(SPACE, service(library, instead).send)} seen={() => null} />); return { says: one('.under').childNodes[0]!.textContent, title: text('.page h1'), again: all('.under .push').length }; };
  assert.deepEqual(await at({ conclusions: closed }), { says: '这个库还给不出答案', title: harbour.text, again: 0 }); assert.deepEqual(await at({ conclusions: () => refuse(501, 'NOT_IMPLEMENTED') }), { says: '这个库还给不出答案', title: harbour.text, again: 0 });
  assert.match(text('.columns'), /收下的 \d+ 句/); assert.doesNotMatch(text('.page'), /没读全|没读到/, 'a library without conclusions has none that names a claim');
  assert.deepEqual(await at({ conclusions: () => refuse(500, 'INTERNAL_ERROR') }), { says: '答案没读到再读一次', title: harbour.text, again: 1 }); assert.deepEqual(await at({ conclusions: () => reply({ conclusions: [] }) }), { says: '还没有答案', title: harbour.text, again: 0 });
  assert.deepEqual(await at({}, sample(answers.unsaid())), { says: '还没有答案', title: harbour.text, again: 0 }); assert.equal(all('.asked').length, 0); assert.match(text('.columns'), /收下的 \d+ 句/); assert.deepEqual((await at({}, sample(answers.two()))).says, '把握低');
  await open({ conclusion: fails('refused') }); assert.match(text('.under'), /^答案不给看/);
});
test('the row that is read is the one of the question that was asked for', async () => {
  const { said } = answers.two(), played = service(whole, { conclusions: () => reply({ conclusions: [{ ...said, questionId: questions[1]!.id }] }) }), library = serviceLibrary(SPACE, played.send);
  assert.equal(await library.conclusion({ questionId: harbour.id }), null); assert.deepEqual(played.asked, [{ port: 'conclusions', body: { questionIds: [harbour.id] } }]); assert.equal((await library.conclusion({ questionId: questions[1]!.id }))!.text, said.text);
});
test('one sentence without columns stands above the lines and everything taken in; a smaller question has its own, and nobody is said to have asked it who did not', async () => {
  await open(answers.bare()); assert.match(text('.asked'), /^你问的：是不是天气/); assert.match(text('.page h1'), /^天气在拦/); assert.match(text('.under'), /^把握低靠这 1 句/); assert.deepEqual(all('.columns h2').map(item => item.textContent), ['谁拦着谁', '收下的 10 句']); assert.ok(all('.stroke').length > 0);
  const small = questions.find(question => question.text.startsWith('东湾退掉的早票'))!, { said } = answers.bare();
  await open({ conclusion: async ({ questionId }) => questionId === small.id ? { ...said, questionId, text: '补了多少没有写' } : whole.conclusion({ questionId }) }); assert.match(text('.page h1'), /^天气在拦/); await press(called('东湾退掉的早票', '.ask'));
  assert.equal(text('.asked'), `这道题：${small.text}`); assert.equal(text('.page h1'), '补了多少没有写'); assert.match(text('.under'), /^把握低靠这 1 句/); assert.match(text('.columns'), /收下的 2 句/);
});
test('what it said before, what is new under it and what came closest are not on the page yet, but what came closest belongs to the question', async () => {
  const { said, ...rest } = answers.two(), page = async (library: Partial<Library>) => { await open(library); return text('.page'); }, before = await page(rest);
  assert.equal(await page({ ...rest, conclusion: async ({ questionId }) => questionId === harbour.id ? { ...said, previous: { text: '以前说的是另一句', because: said.because.slice(1), round: 1, at: said.at }, newBecause: said.because.slice(0, 1) } : null }), before);
  const { said: none, claims, map, ...left } = answers.unsaid(), near = none.nearest[0]!, stray = async () => { const { claims: all, foundFor } = await claims(); return { claims: all, foundFor: foundFor!.map(line => line.claim.id === near.id ? { ...line, questionId: null } : line) }; }, bare: Partial<Library> = { map: async request => ({ ...await map!(request), edges: [], nodes: [], unplaced: [] }) };
  assert.ok((await readTopic(sample({ ...left, ...bare, claims: stray }), harbour.id)).claims.some(claim => claim.id === near.id)); assert.ok(!(await readTopic(sample({ ...left, ...bare, claims: stray, conclusion: async () => null }), harbour.id)).claims.some(claim => claim.id === near.id));
});
