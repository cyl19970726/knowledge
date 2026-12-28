import assert from 'node:assert/strict';
import test from 'node:test';
import { DriverMapSchema } from '@commerce/knowledge-contracts/v2';
import type { Library } from '../src/library.ts';
import { sampleLibrary } from '../src/sample/index.ts';
import type { Around, Shell, Told } from '../src/shell.ts';
import { page } from './samples/browser.ts';
import { all, App, called, does, fails, held, key, lost, one, press, sample, seen, show, text } from './samples/window.tsx';

test('the front of a topic with an answer: the answer, what it rests on, three columns and what is not known', async () => {
  await show(<App library={sample()} seen={seen} />);
  assert.match(text('.page h1'), /^天气在拦，多半是晚开/); assert.match(text('.asked'), /你问的：是不是天气真的在拦着青石港的渡船/); assert.match(text('.under'), /把握低.*靠这 6 句.*读了 8 份原件/);
  assert.deepEqual(all('.columns h2').map(item => item.textContent), ['开晚了', '停下了', '照样在开']);
  assert.deepEqual(all('.place .name').map(item => item.textContent), ['东湾', '北滩', '石桥', '霜汀一处']); assert.deepEqual(all('.cause').map(item => item.textContent), ['雾散得晚', '浪太高', '冬天结冰']);
  assert.equal(all('.stroke[data-direction="holds_back"]').length, 4); assert.equal(all('.stroke[data-contested]').length, 1); assert.match(text('.columns'), /推到明年开春有人不同意/);
  assert.equal(all('.cells[data-held] [data-full]').length, 6); assert.match(text('.columns'), /60%因为船坏了没人修六条船排队/);
  assert.match(text('.fresh'), /你上次看过以后一共六句东湾一度停卖早票北滩头班晚 2 小时/); assert.match(text('.open'), /还没查清东湾退掉的早票.*还有一道/); assert.equal(all('.open .ring').length, 1);
});
test('none of the words of the program are on any page', async () => {
  await show(<App library={sample()} seen={seen} />);
  const said: string[] = [], read = () => said.push(page.body.textContent);
  read(); await press(called('北滩', '.stroke')); read(); await press(one('.because .origin .link')); read(); await press(called('图上的北滩')); read(); await press(called('屋顶菜园', '.topics button')); read(); await press(called('一共')); read();
  for (const words of said) assert.doesNotMatch(words, /0000-4000|undefined|null|NaN|claim|pageRef|sourceRef|versionId|holds_back|synthetic|\bp\d+\b/);
});
test('a name turns to a page of its own, where it stands in the middle', async () => {
  await show(<App library={sample()} seen={seen} />); await press(called('北滩', '.place .name'));
  assert.equal(text('.page h1'), '北滩'); assert.match(text('.thing'), /头班晚 2 小时把握低，只有 1 家说，资料是一年前的/); assert.equal(text('.middle'), '北滩'); assert.match(text('.drawing'), /拦着它雾散得晚.*是其中一处青石港的渡船/);
  assert.match(text('.columns'), /说到它的两句.*看法.*还在问它的两道/);
  await press(called('雾散得晚', '.beside'));
  assert.equal(text('.page h1'), '雾散得晚'); assert.deepEqual(all('.beside').map(item => item.textContent), ['东湾', '北滩']);
  await press(called('回到')); assert.equal(text('.page h1'), '北滩');
});
test('a line opens what it stands on beside the page, and the page does not move', async () => {
  await show(<App library={sample()} seen={seen} />);
  const before = one('.page'), stage = one('.stage');
  stage.scrollTop = 90; await press(called('北滩', '.stroke'));
  assert.equal(one('.page'), before); assert.equal(stage.scrollTop, 90); assert.equal(all('.stroke[data-picked]').length, 1); assert.equal(all('.spot').length, 1);
  assert.match(text('.because'), /^凭什么这么说雾散得晚，北滩头班晚 2 小时把握低，只有 1 家说撑它的北滩渡口 2025 年 3 月写信.*青石港航运年审第 4 段一年前写的说反话的还没找到还没查清的北滩的人/);
  await key('Escape'); assert.equal(all('.because').length, 0);
});
test('a sentence, a share and the answer open there too; a sentence that was put otherwise before says so', async () => {
  await show(<App library={sample()} seen={seen} />);
  await press(one('.share')); assert.match(text('.because h3'), /10 班里 6 班/); assert.match(text('.because'), /撑它的今年停开的班次比去年多.*十月航班月报第 2 段/);
  await press(called('靠这 6 句')); assert.equal(all('.because .claims .sentence').length, 6);
  await press(called('石桥', '.stroke')); assert.match(text('.because'), /以前写错了石桥码头一遇大浪就全停/);
  await press(called('霜汀', '.stroke')); assert.match(text('.because'), /有争.*说反话的老船工不同意/);
});
test('an origin turns to its passage, and what else that source gave stands beside it', async () => {
  await show(<App library={sample()} seen={seen} />); await press(called('北滩', '.stroke')); await press(one('.because .origin .link'));
  assert.equal(text('.paper h1'), '青石港航运年审'); assert.match(text('.passage[data-here]'), /^北滩渡口 2025 年 3 月来信说明/); assert.equal(all('.paper .passage').length, 8); assert.equal(all('.passage[data-leaned]').length, 2); assert.deepEqual(all('.reach-note path').map(line => line.getAttribute('stroke-width')), ['4', '1.5']);
  assert.equal(text('.gave'), '这一份写出了两句'); assert.equal(all('.sources li').length, 8); assert.match(text('.sources [aria-current]'), /青石港航运年审/); assert.equal(all('.because').length, 0);
  await press(called('修船排期表', '.sources button')); assert.equal(text('.paper h1'), '修船排期表'); assert.equal(all('.passage[data-here]').length, 0);
  await press(called('回到')); assert.match(text('.page h1'), /^天气在拦/); assert.match(text('.because'), /雾散得晚/);
});
test('back and forward bring a page back as it was, with what was open beside it and how far down it was', async () => {
  await show(<App library={sample()} seen={seen} />);
  const stage = one('.stage');
  stage.scrollTop = 40; await press(called('北滩', '.stroke')); stage.scrollTop = 130; await press(one('.because .origin .link'));
  await key('[', { metaKey: true }); assert.match(text('.because'), /雾散得晚，北滩/); assert.equal(stage.scrollTop, 130);
  await key('[', { metaKey: true }); assert.equal(all('.because').length, 0); assert.equal(stage.scrollTop, 40); assert.ok(called('后退').hasAttribute('disabled'));
  await key(']', { metaKey: true }); await key(']', { metaKey: true }); assert.equal(text('.paper h1'), '青石港航运年审'); assert.ok(called('前进').hasAttribute('disabled'));
  await key('2', { metaKey: true }); assert.equal(text('.page h1'), '城市屋顶菜园往哪走'); await key('9', { metaKey: true }); assert.equal(text('.page h1'), '城市屋顶菜园往哪走');
});
test('without an answer the topic stands there itself, with its lines and every sentence taken in', async () => {
  await show(<App library={sample()} seen={seen} />); await press(called('屋顶菜园', '.topics button'));
  assert.equal(text('.page h1'), '城市屋顶菜园往哪走'); assert.match(text('.under'), /^还没有答案读了 13 份原件正在读一份，一份没读成$/); assert.equal(all('.asked').length, 0);
  assert.equal(all('.columns .claims li').length, 20); assert.equal(all('.lost').length, 0);
});
test('nothing stands on both sides of a drawing, and what is not drawn is one press away', async () => {
  await show(<App library={sample()} seen={seen} />); await press(called('屋顶菜园', '.topics button'));
  const names = [...all('.cause'), ...all('.place .name')].map(item => item.textContent);
  assert.equal(new Set(names).size, names.length); assert.equal(all('.stroke').length, 8); assert.equal(names.filter(name => name === '能用的屋顶').length, 1); assert.match(text('.columns'), /能用的屋顶有人不同意推着屋顶菜园等两样/);
  await press(called('还有六条')); assert.match(text('.because'), /^图上没画的谁在拦，谁在推还有六条/); assert.equal(all('.because .claims .sentence').length, 6); assert.equal(called('还有六条', '.undrawn button').getAttribute('aria-pressed'), 'true');
  await press(called('决定菜园开得多快', '.because .sentence')); assert.match(text('.because'), /^凭什么这么说能用的屋顶够不够/); await key('Escape');
  await press(called('能用的屋顶', '.place .name')); assert.equal(text('.middle'), '能用的屋顶'); assert.deepEqual(all('.beside').map(item => item.textContent), ['改造的钱', '防水层', '楼顶的水', '楼板承重', '收成', '屋顶菜园']);
});
test('a line that nothing ties to the topic is still found, below the drawing or, where there is none, above the sentences', async () => {
  await show(<App library={sample()} seen={seen} />);
  await press(called('还有一句没挂上图', '.columns .undrawn button')); assert.match(text('.because'), /^没挂上图的一句没挂上图来坐船的人多了一成/);
  const map = await sampleLibrary().map({ questionId: (await sampleLibrary().questions())[0]!.id });
  await show(<App library={sample({ map: async () => ({ ...map, edges: [] }), conclusion: async () => null })} seen={seen} />); assert.equal(text('.undrawn'), '一句没挂上图'); assert.equal(all('.drawing').length, 0);
  await show(<App library={sample({ map: async () => ({ ...map, unplaced: [] }) })} seen={seen} />); assert.equal(all('.undrawn').length, 0);
});
test('whoever looks for the first time is not shown the same sentences twice', async () => {
  await show(<App library={sample()} seen={() => null} />); assert.equal(all('.fresh').length, 0); assert.equal(one('.head').childNodes.length, 1);
  await press(called('屋顶菜园', '.topics button')); assert.equal(all('.fresh').length, 0); assert.equal(all('.columns .claims li').length, 20);
});
test('a map nobody has placed is drawn by the names the sources use', async () => {
  const { topicsIn } = await import('../src/reads.ts'), { asBefore } = await import('./samples/service.ts'), whole = sampleLibrary(), questions = await whole.questions(), id = questions.find(question => question.text === '北滩的人，改走公路了吗？')!.id;
  assert.ok(topicsIn(questions).length === 2);
  await show(<App library={sample({ map: async ({ questionId }) => DriverMapSchema.parse(asBefore(await whole.map({ questionId: questionId === topicsIn(questions)[0]!.id ? id : questionId }))), conclusion: async () => null })} seen={seen} />);
  assert.deepEqual(all('.cause').map(item => item.textContent), ['清晨的雾散得越来越晚']);
});
test('with no line on the map at all, the sentences stand by themselves', async () => {
  const bare = { ...await sampleLibrary().map({ questionId: (await sampleLibrary().questions())[0]!.id }), edges: [] };
  await show(<App library={sample({ map: async () => bare, conclusion: async () => null })} seen={seen} />);
  assert.equal(all('.drawing').length, 0); assert.ok(all('.columns .claims li').length > 0); assert.equal(all('.lost').length, 0);
});
test('what could not be read never looks like what is not there', async () => {
  await show(<App library={sample({ map: lost, conclusion: async () => null })} seen={seen} />); assert.match(text('.columns .lost'), /^图没读到，归这道题的判断也就认不全再读一次$/); assert.ok(all('.columns .claims li').length > 0);
  await show(<App library={sample({ claims: lost })} seen={seen} />); assert.deepEqual(all('.lost').map(item => item.textContent), ['这道题的原件没读到再读一次', '收下的判断没读到再读一次']); assert.equal(all('.nothing').length, 0);
  await show(<App library={sample({ claims: async () => held([]), map: async request => ({ ...await sampleLibrary().map(request), edges: [], nodes: [] }), conclusion: async () => null })} seen={seen} />); assert.equal(text('.nothing'), '还没有收下的判断'); assert.equal(all('.lost').length, 0);
  await show(<App library={sample({ conclusion: lost })} seen={seen} />); assert.match(text('.under'), /答案没读到/); assert.doesNotMatch(text('.under'), /还没有答案/);
  await show(<App library={sample({ questions: async () => [] })} seen={seen} />); assert.equal(text('.stage'), '还没有选题');
  await show(<App library={sample({ questions: fails('barred') })} seen={seen} />); assert.match(text('.stage'), /这份连接进不去，选题没读到/); assert.doesNotMatch(text('.stage'), /还没有选题/);
});
test('reading again after a failure brings what is there by then', async () => {
  let good = false;
  const whole = sampleLibrary();
  await show(<App library={sample({ questions: () => good ? whole.questions() : lost() })} seen={seen} />);
  good = true; await press(called('再读一次')); assert.match(text('.page h1'), /^天气在拦/);
  good = false;
});
test('a source that cannot be read says so on its own page, and the list beside it stays', async () => {
  await show(<App library={sample({ readSource: lost })} seen={seen} />); await press(called('读了 8 份原件')); assert.match(text('.leaf'), /这份原件没读到/); assert.equal(all('.sources li').length, 8);
  await key('[', { metaKey: true }); await press(called('北滩', '.stroke')); assert.match(text('.because'), /撑它的/);
  await press(one('.share')); assert.match(text('.because .lost'), /这一段没读到/);
});

test('inside the app the page draws no list and no toolbar: it tells the app, and does what the app says', async () => {
  let told: ((what: Told) => void) | null = null;
  const shows: Around[] = [], opened: string[] = [], whole = sampleLibrary(), shell: Shell = { begin: async () => ({ library: null }), read: lost, show: around => { shows.push(around); }, web: address => { opened.push(address); }, connect: () => { opened.push('connect'); }, listen: heard => { told = heard; return () => { told = null; }; } };
  const tell = (what: Told) => does(() => told!(what)), now = () => shows.at(-1)!;
  // Whoever brought this source named it by its address.
  const withAddress: Library = sample({ readSource: async request => { const source = await whole.readSource(request); return { ...source, record: { ...source.record, provenance: { externalIdentity: { externalObjectId: 'https://harbour.example/audit' } } as never } }; } });
  await show(<App library={withAddress} seen={seen} shell={shell} />);
  assert.equal(all('.topics').length + all('.toolbar').length, 0); assert.deepEqual(now().topics.map(topic => topic.text), ['是不是天气真的在拦着青石港的渡船？', '城市屋顶菜园往哪走']); assert.deepEqual({ ...now(), topics: [], topic: null }, { topics: [], topic: null, views: [{ id: 'topic', text: '头版' }, { id: 'chain', text: '图谱' }], view: 'topic', back: false, forward: false, label: null, web: null, panel: false, synthetic: true });
  await tell({ do: 'view', id: 'chain' }); assert.equal(all('.link-in').length, 9); assert.deepEqual([now().view, now().back, now().label], ['chain', true, null]); await tell({ do: 'view', id: 'topic' }); assert.equal(now().view, 'topic');
  await press(called('北滩', '.stroke')); assert.deepEqual([now().panel, now().back, now().label], [true, true, null]);
  await press(one('.because .origin .link')); assert.deepEqual([now().panel, now().web, now().label], [false, 'https://harbour.example/audit', '是不是天气真的在拦着青石港的渡船？']); assert.deepEqual([now().views, now().view], [[], null], 'a source has no other page to turn to'); await tell({ do: 'view', id: 'chain' }); assert.equal(now().view, null);
  await tell({ do: 'web' }); assert.deepEqual(opened, ['https://harbour.example/audit']);
  await key('[', { metaKey: true }); assert.equal(text('.paper h1'), '青石港航运年审', 'the app has these keys, so the page leaves them alone');
  await tell({ do: 'back' }); assert.ok(now().panel); await tell({ do: 'close' }); assert.equal(now().panel, false); await tell({ do: 'forward' }); assert.ok(now().panel);
  await tell({ do: 'topic', id: now().topics[1]!.id }); assert.equal(text('.page h1'), '城市屋顶菜园往哪走'); assert.equal(now().topic, now().topics[1]!.id);
  await press(called('楼顶的水谁来接', '.ask')); assert.deepEqual([now().topic, now().label], [now().topics[1]!.id, '城市屋顶菜园往哪走'], 'a question split from a topic belongs to it');
  await tell({ do: 'label' }); assert.equal(text('.page h1'), '城市屋顶菜园往哪走'); await tell({ do: 'again' }); assert.equal(text('.page h1'), '城市屋顶菜园往哪走');
});
test('a connection that does not get in offers another one, inside the app', async () => {
  const opened: string[] = [], shell: Shell = { begin: async () => ({ library: null }), read: lost, show() {}, web() {}, connect: () => { opened.push('connect'); }, listen: () => () => {} };
  await show(<App library={sample({ questions: fails('expired') })} seen={seen} shell={shell} />); assert.match(text('.stage'), /连接过期了/); await press(called('换一份连接')); assert.deepEqual(opened, ['connect']);
});
