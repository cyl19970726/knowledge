import type { Cite, DriverMap, Page, Source } from '@commerce/knowledge-contracts/v2';
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { DriverMapHome } from '../src/driver-map/DriverMapHome.tsx';
import { layoutMap, lineId } from '../src/driver-map/layout.ts';
import { changeWord, sinceThen, stopsOf } from '../src/driver-map/past.ts';
import { HOME, opened, readView, writeView, type View } from '../src/driver-map/picked.ts';
import { wantedDays } from '../src/driver-map/days.ts';
import { demoHome } from '../src/driver-map/demo.ts';
import { letterOf } from '../src/driver-map/letters.ts';
import { linkedPages, markOf, spotOf } from '../src/driver-map/PageView.tsx';
import { laneOf, LANES, splitFrom } from '../src/driver-map/questions.ts';
import { leanCount } from '../src/driver-map/SourceList.tsx';
import { cachedReads } from '../src/driver-map/sources.ts';
import { passageOf } from '../src/driver-map/SourceView.tsx';
import { named, nearestPlace, placesOf } from '../src/driver-map/TimeRail.tsx';
import type { PageRow, SourceRow } from '../src/driver-map/types.ts';
import { step, type Spot } from '../src/driver-map/walk.ts';
import { backingOf, claimOf, loopsWith, momentWord, oddsWord, questionOf, relationOf, sentenceOf, topicOf } from '../src/driver-map/words.ts';
import { syntheticHomes } from './driver-map-samples/index.ts';

const SIZE = { width: 1030, height: 610 }, samples = Object.values(syntheticHomes), sample = syntheticHomes['rooftop-gardens'], home = sample.data, maps = sample.maps, now = home.now, demo = demoHome();
/** A view with at most one page or source open: `said` is what is picked in it. */
type Shown = Partial<View> & { page?: string | null; source?: string; said?: string };
const viewOf = ({ page, source, said, ...view }: Shown): View => ({ ...HOME, ...view, ...(page && { open: [{ kind: 'page', id: page, said: said ?? null }] }), ...(source && { open: [{ kind: 'source', id: `${source}/v1`, said: said ?? null }] }) });
const draw = (view: Shown = {}, wide = true, { data, readMap, readPage, readSource, listPages, listSources }: typeof demo = sample) => renderToStaticMarkup(<DriverMapHome {...{ data, readMap, readPage, readSource, listPages, listSources }} initial={viewOf(view)} wide={wide} mapSize={SIZE} />);
const asideOf = (markup: string) => markup.slice(markup.indexOf('<aside'));
const edgeOf = (id: string) => now.edges.find(edge => edge.claim.id === id)!, mapOn = (day: string) => maps.find(map => map.asOf === day)!;
const pageOf = (pageId: string, asOf?: string) => sample.readPage({ pageId, asOf }) as Page;
const keyOf = (cite: Cite) => `${cite.sourceRef.objectId}#${cite.passage}`;

test('the samples keep the contract rules', () => {
  for (const { data, maps, readSource } of samples) for (const map of maps) {
    const ids = new Set(map.nodes.map(node => node.id));
    assert.ok(map.nodes.length <= 14 && map.loops.length <= 3);
    for (const edge of map.edges) {
      const claim = claimOf(data, edge.claim);
      assert.ok(ids.has(edge.from) && ids.has(edge.to));
      assert.ok(claim.supports.length > 0, 'a line needs a passage behind it');
      for (const cite of [...claim.supports, ...claim.opposes]) assert.equal((readSource({ sourceRef: cite.sourceRef, passages: [cite.passage] }) as Source).passages[0].id, cite.passage);
    }
    for (const node of map.nodes) {
      if (node.kind === 'unknown') { assert.ok(ids.has(node.near!)); assert.ok(questionOf(data, node)); continue; }
      const nearest = Math.min(...map.edges.filter(edge => edge.from === node.id).map(edge => map.nodes.find(other => other.id === edge.to)!.layer));
      assert.equal(node.layer, node.kind === 'topic' ? 0 : nearest + 1);
    }
    for (const loop of map.loops) loop.forEach((id, i) => assert.ok(map.edges.some(edge => edge.from === id && edge.to === loop[(i + 1) % loop.length] && edge.direction === 'pushes')));
  }
});

test('the sample claims and pages keep the contract rules', () => {
  for (const { data, maps, readSource, readPage } of samples) {
    for (const claim of data.claims) {
      const leaning = claim.kind === 'explanation' || claim.kind === 'forecast';
      assert.ok(leaning ? claim.because.length > 0 : claim.supports.length > 0, claim.id);
      for (const ref of claim.because) assert.ok(data.claims.some(other => lineId({ claim: other }) === lineId({ claim: ref })), claim.id);
      for (const kind of ['drives', 'forecast', 'number', 'view'] as const) assert.equal(claim.kind === kind, claim[kind] !== undefined, claim.id);
      assert.equal(claim.kind === 'forecast', claim.times.due !== null);
      if (claim.kind === 'forecast' || claim.kind === 'view') assert.equal(claim.confidence, null);
      const stated = claim.drives?.statedIn ?? [];
      assert.ok(stated.length <= 2 && stated.every(cite => claim.supports.some(other => keyOf(other) === keyOf(cite))), claim.id);
      for (const cite of [...claim.supports, ...claim.opposes]) assert.equal((readSource({ sourceRef: cite.sourceRef, passages: [cite.passage] }) as Source).passages[0]?.id, cite.passage);
    }
    for (const map of maps) for (const node of map.nodes) if (node.pageRef) {
      const page = readPage({ pageId: node.pageRef.objectId, asOf: map.asOf }) as Page, ids = page.sentences.map(sentence => sentence.id);
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(page.now.length > 0 && [...page.now, ...page.needsReview].every(id => ids.includes(id)), page.title);
      for (const sentence of page.sentences) {
        assert.ok(sentence.claim !== null || sentence.cites.length > 0, 'a sentence needs a passage or a claim behind it');
        if (sentence.claim) assert.ok(claimOf(data, sentence.claim).times.learned <= map.asOf, 'a past page knows nothing newer');
      }
    }
  }
});

test('arrow keys alone reach every node and every line from the topic', () => {
  for (const { maps } of samples) for (const map of maps) {
    const layout = layoutMap(map, SIZE, { frames: [maps.at(-1)!, map] }), first: Spot = { kind: 'node', id: topicOf(map).id }, seen = new Map([[`node:${first.id}`, first]]);
    for (const spot of seen.values()) for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home']) {
      const next = step(map, layout, spot, key);
      if (next && !seen.has(`${next.kind}:${next.id}`)) seen.set(`${next.kind}:${next.id}`, next);
    }
    for (const node of map.nodes) assert.ok(seen.has(`node:${node.id}`), node.id);
    for (const edge of map.edges) assert.ok(seen.has(`line:${lineId(edge)}`), lineId(edge));
  }
});

test('every line has a sentence: both ends, the claim, the impact and whether it is confirmed', () => {
  assert.equal(sentenceOf(now, edgeOf('seal-roof-2'), claimOf(home, edgeOf('seal-roof-2').claim)), '防水层拦着能用的屋顶。防水排不上，拦着屋顶开工。影响大。这一圈新变的。');
  assert.match(sentenceOf(now, edgeOf('star-money'), claimOf(home, edgeOf('star-money').claim)), /还没坐实/);
  assert.match(sentenceOf(now, edgeOf('growers-money'), claimOf(home, edgeOf('growers-money').claim)), /在自己推自己的圈里/);
  assert.equal(relationOf(now, edgeOf('balcony-money')), '先有上一轮阳台种菜热，后有改造的钱');
  assert.doesNotMatch(sentenceOf(now, edgeOf('balcony-money'), claimOf(home, edgeOf('balcony-money').claim)), /影响/);
  const markup = draw();
  for (const edge of now.edges) assert.ok(markup.includes(`aria-label="${sentenceOf(now, edge, claimOf(home, edge.claim))}"`));
  assert.equal(markup.match(/tabindex="0"[^>]*data-spot|data-spot="[^"]*"[^>]*tabindex="0"/g)?.length, 1, 'the map is a single tab stop');
});

test('opposing sources are not counted as support', () => {
  assert.equal(backingOf(claimOf(home, edgeOf('seal-roof-2').claim)).text, '2 个来源支持，1 个反对');
  assert.equal(backingOf(claimOf(home, edgeOf('water-roof').claim)).text, '2 个来源支持');
});

test('order and holding back never belong to a loop', () => {
  for (const edge of now.edges) if (edge.direction !== 'pushes') assert.deepEqual(loopsWith(now, edge), []);
});

test('a selected line shows the claim, confidence, scope and the passages for and against', () => {
  const markup = draw({ picked: { kind: 'line', id: 'seal-roof-2/v1' } });
  for (const text of ['防水排不上，拦着屋顶开工。', '把握中', '管全城', '2 个来源支持，1 个反对', '今年能排的工，已经排满了。', '再带出两支工队，防水很快就不用排。', '防水有点排队，稍微拖慢屋顶开工。', '打开「防水层」这张页']) assert.ok(markup.includes(text), text);
});

test('when two passages state a line, both are shown together, first, and marked', () => {
  const markup = draw({ picked: { kind: 'line', id: 'seal-roof-2/v1' } });
  assert.match(markup, /<blockquote>“今年能排的工，已经排满了。”<\/blockquote><blockquote>“没排上的，屋顶只好先不开工。”<\/blockquote><p>10 月 14 日，第 3、4 段<em>原文明说<\/em><button[^>]*>看原件<\/button>/);
  assert.equal(markup.match(/<figure/g)?.length, 3);
  assert.equal(markup.match(/原文明说/g)?.length, 1);
});

test('an open node shows the question it became, and a node leads to its page', () => {
  assert.match(draw({ picked: { kind: 'node', id: 'question:water-who' } }), /楼顶的水谁来接？<\/h2>[\s\S]*没有一份说谁来接、要等多久[\s\S]*排着/);
  assert.match(draw({ picked: { kind: 'node', id: 'page:能用的屋顶' } }), /打开「能用的屋顶」这张页/);
  assert.match(draw({ page: '能用的屋顶' }), /回到图[\s\S]*<h2>能用的屋顶<\/h2>/);
});

test('a past date says what was wrong and what had not been seen', () => {
  const then = mapOn('2025-06-05'), since = sinceThen(then, now, home), kinds = (kind: string) => since.filter(item => item.kind === kind).map(item => (item.then ?? item.now!).claim.id);
  assert.deepEqual(kinds('wrong'), ['money-harvest', 'boxes-harvest']);
  assert.deepEqual(kinds('moved'), ['roof-harvest-1', 'harvest-topic-1']);
  assert.ok(kinds('unseen').includes('seal-roof-2') && !kinds('unseen').includes('money-roof'));
  assert.equal(sinceThen(now, now, home).length, 0);
  const markup = draw({ at: then.asOf });
  assert.match(markup, /那时以为收成推得最重，现在看是能用的屋顶。/);
  assert.match(markup, /aria-valuetext="去年 6 月"/);
});

test('a past date hides what just changed and shows the round of that date', () => {
  for (const wide of [true, false]) {
    assert.match(draw({}, wide), /第 15 圈<\/strong><span>走到判断[\s\S]*这一圈变了 5 处/);
    const then = draw({ at: '2025-06-05' }, wide);
    assert.match(then, /第 2 圈/);
    assert.doesNotMatch(then, /这一圈|走到判断/);
  }
});

test('the timeline comes from the current map alone, ends now, and offers no day twice', () => {
  for (const { data, maps } of [...samples, { ...demo, maps: [demo.data.now] }]) assert.deepEqual(stopsOf(data.now), [...data.now.goBackTo.slice(0, -1), { asOf: data.now.asOf, round: data.now.round }], maps[0].question.text);
  assert.deepEqual(stopsOf(now).map(stop => stop.asOf), maps.map(map => map.asOf));
  assert.deepEqual(stopsOf({ ...now, asOf: '2026-12-30' }).map(stop => stop.asOf), [...maps.slice(0, -1).map(map => map.asOf), '2026-12-30'], 'the last change already looks like now');
  assert.equal(stopsOf({ ...now, goBackTo: [] }).length, 1);
  assert.doesNotMatch(draw({}, true, { ...sample, data: { ...home, now: { ...now, goBackTo: [] } } }), /dm-time/);
});

test('only the day in view and the ones beside it are asked for, and a day still coming is said to be', () => {
  const stops = stopsOf(now), asked: (string | undefined)[] = [];
  assert.deepEqual(wantedDays(stops, stops.length - 1), ['2026-12-27', '2026-12-20']);
  assert.deepEqual(wantedDays(stops, 1), ['2025-06-05', '2025-05-20', '2025-10-08']);
  const readMap = (request: { asOf?: string }) => { asked.push(request.asOf); return new Promise<never>(() => {}); };
  assert.doesNotMatch(draw({}, true, { ...sample, readMap }), /正在取/);
  assert.deepEqual(asked, [], 'the current map is already here');
  for (const wide of [true, false]) assert.match(draw({ at: '2025-06-05' }, wide, { ...sample, readMap }), /aria-busy="true"[\s\S]*inert=""[\s\S]*正在取这一天的图/);
  assert.deepEqual([...new Set(asked)], ['2025-06-05']);
  assert.match(draw({ at: '2025-06-05' }), /那时以为收成推得最重/);
});

test('timeline dots follow real time but never lie on top of each other', () => {
  const along = placesOf(maps, 0.026);
  assert.deepEqual([along[0], along.at(-1)].map(place => Math.round(place! * 1000)), [0, 1000]);
  along.slice(1).forEach((place, i) => assert.ok(place - along[i] >= 0.026 - 1e-6));
  assert.ok(along[2] - along[1] > 0.15, 'four quiet months still look long');
  along.forEach((place, i) => assert.equal(nearestPlace(along, Math.round(place * 1000) / 1000), i));
  const crowded = placesOf(maps, 0.5);
  crowded.forEach((place, i) => assert.ok(Math.abs(place - i / (maps.length - 1)) < 1e-3));
});

test('model calls are counted against the daily limit, and money is not mentioned', () => {
  assert.match(draw(), /今天调了 <b>47<\/b> 次[\s\S]*width:23\.5%[\s\S]*上限 200/);
  assert.doesNotMatch(draw(), /¥|花了/);
  const unknown = { ...home, rounds: home.rounds.map(round => ({ ...round, spent: { ...round.spent, modelCalls: { state: 'unknown' as const, reason: 'synthetic' } } })) };
  assert.doesNotMatch(draw({}, true, { ...sample, data: unknown }), /调了/);
});

test('a page reads sentence by sentence, and the picked one shows its passages', () => {
  const page = pageOf('防水层'), markup = draw({ page: '防水层' });
  for (const sentence of page.sentences) assert.ok(markup.includes(sentence.text), sentence.text);
  assert.equal(spotOf(page, null, true), page.now[0]);
  assert.equal(spotOf(page, null, false), null);
  assert.equal(spotOf(page, 'crew-march/v1', false), 's2');
  assert.equal(spotOf(page, 'u7', true), page.now[0]);
  assert.match(markup, /aria-pressed="true"[^>]*data-mark="改了"/);
  assert.match(draw({ page: '防水层', said: 'crew-march/v1' }), /<aside[\s\S]*新工队已经跟着干了两个月，还是说三月开工。[\s\S]*新工队的材料还没订到，开工要拖到明年夏天。/);
  assert.match(draw({ page: '防水层', said: 's3' }), /<aside[\s\S]*新开的活，多数是几户凑钱先付了定金。/);
  assert.doesNotMatch(draw({ page: '防水层' }, false), /<dialog|<aside/);
  assert.match(draw({ page: '防水层', said: 's3' }, false), /<dialog[\s\S]*新开的活，多数是几户凑钱先付了定金。/);
});

test('an explanation and a forecast open the claims they lean on', () => {
  const why = draw({ page: '能用的屋顶', said: 'roof-why/v1' }), wait = draw({ page: '防水层', said: 'wait-june/v1' });
  assert.match(why, /它靠这 2 句[\s\S]*<details open="">[\s\S]*防水排不上，拦着屋顶开工。[\s\S]*今年能排的工，已经排满了。[\s\S]*<details>[\s\S]*水接不上去，屋顶就用不起来。/);
  assert.match(wait, /2027 年 6 月 30 日[\s\S]*平均等满 30 天[\s\S]*平均不到 30 天[\s\S]*街坊报乙说七成[\s\S]*我们估六成/);
  assert.doesNotMatch(wait.slice(wait.indexOf('<aside'), wait.indexOf('dm-quotes', wait.indexOf('<aside'))), /把握/, 'a forecast has odds, not confidence');
  assert.deepEqual([0, 0.05, 0.6, 0.65, 1].map(oddsWord), ['不到半成', '半成', '六成', '六成五', '十成']);
});

test('a page marks what this round changed, what is being reviewed and what nobody knows', () => {
  const page = pageOf('防水层');
  assert.deepEqual(page.sentences.map(sentence => markOf(home, sentence)), ['改了', null, null, null, null, null, '新加']);
  assert.match(draw({ page: '防水层' }), /这一圈改了 1 句，新加 1 句/);
  assert.match(draw({ page: '收成' }), /鸟来得勤，收成就少一点。 <b[^>]*>待重看/);
  assert.match(draw({ page: '楼顶的水', said: 'u0' }), /<aside[\s\S]*没有一份说谁来接、要等多久/);
  assert.deepEqual(linkedPages(home, pageOf('能用的屋顶')).map(link => link.name), ['防水层', '楼顶的水', '改造的钱', '收成', '楼板承重']);
});

test('a page on a past date reads as it did then', () => {
  const then = pageOf('能用的屋顶', '2025-12-04'), markup = draw({ page: '能用的屋顶', at: '2025-12-04' });
  assert.deepEqual(then.sentences.map(sentence => sentence.claim?.id ?? null), ['roof-topic-1', 'load-roof', null, 'roof-harvest-1']);
  assert.match(markup, /去年 12 月以为的[\s\S]*有没有屋顶用，开始决定菜园开不开得成。/);
  assert.doesNotMatch(markup, /这一圈|防水/);
});

test('a page that is still loading, or failed, says so and keeps the way back', async () => {
  assert.match(draw({ page: '防水层' }, true, { ...sample, readPage: async request => sample.readPage(request) }), /回到图[\s\S]*<h2>防水层<\/h2>[\s\S]*正在取这张页/);
  let calls = 0;
  const { readPage: read } = cachedReads({ ...sample, readPage: async request => { calls += 1; if (calls === 1) throw new Error('offline'); return sample.readPage(request); } });
  await assert.rejects(async () => read({ pageId: '防水层' }));
  assert.equal((await read({ pageId: '防水层' })).title, '防水层');
  assert.ok(!(read({ pageId: '防水层' }) instanceof Promise), 'what has come is there at once');
  await read({ pageId: '防水层', asOf: '2026-05-28' });
  assert.equal(calls, 3, 'another date is another page');
});

test('a page written before sentences were kept apart still reads', () => {
  const old: Page = { ...pageOf('防水层'), sentences: [], now: [], needsReview: [], unknowns: [], legacy: { body: '从前写的一整段。', conditions: [], counterexamples: [], citations: [] } };
  for (const wide of [true, false]) {
    const markup = draw({ page: '防水层' }, wide, { ...sample, readPage: () => old });
    assert.match(markup, /<h2>防水层<\/h2>[\s\S]*从前写的一整段。/);
    assert.doesNotMatch(markup, /<aside|dm-says|连着/);
  }
});

test('a change that is not on the map opens the page it is on', () => {
  const markup = draw({ picked: { kind: 'changes' } }), changes = home.rounds.at(-1)!.changes;
  assert.equal(asideOf(markup).match(/<button type="button" class="dm-row"/g)?.length, changes.length);
});

test('a new version without a replacement pointer is still the same claim, even when the old version is missing', () => {
  const edge = edgeOf('seal-roof-2'), old = { ...edge, claim: { ...edge.claim, version: 'v0' }, weight: 2 as const }, then = { ...now, edges: now.edges.map(item => item === edge ? old : item) };
  const oldClaim = { ...claimOf(home, edge.claim), version: 'v0', replacedBy: null };
  for (const data of [{ ...home, claims: [...home.claims, oldClaim] }, home]) assert.deepEqual(sinceThen(then, now, data).map(item => item.kind), ['moved']);
  assert.equal(changeWord(old, edge, { ...home, claims: [...home.claims, oldClaim] }), '那时影响中等，现在影响大。');
});

test('timeline dates gain the day or hour only when needed, and close labels do not overlap', () => {
  const dates = ['2025-06-30', '2026-11-22T09:00:00+08:00', '2026-12-03T09:00:00+08:00', '2026-12-03T18:00:00+08:00', '2026-12-27'].map(asOf => ({ asOf }));
  assert.deepEqual(dates.map(date => momentWord(date.asOf, dates)), ['去年 6 月', '今年 11 月', '12 月 3 日 9 点', '12 月 3 日 18 点', '现在']);
  const zones = ['2026-12-26T18:30:00Z', '2026-12-27T01:00:00-01:00', '2026-12-28T00:10:00+08:00'].map(asOf => ({ asOf }));
  assert.deepEqual(zones.map(map => momentWord(map.asOf, zones)), ['12 月 27 日 2 点', '12 月 27 日 10 点', '现在'], 'moments are read in Beijing time on any machine');
  assert.deepEqual([...named([0, 0.5, 0.95, 1], 3, 0.1)].sort(), [0, 1, 3]);
  assert.deepEqual([...named([0, 0.5, 0.95, 1], 2, 0.1)].sort(), [0, 1, 2]);
});

test('claims under review are left off the map, counted beside it, and listed on request', () => {
  assert.deepEqual(maps.filter(map => map.underReview > 0).map(map => map.asOf), ['2026-12-20', '2026-12-27']);
  const before = mapOn('2026-06-10');
  assert.ok(!now.nodes.some(node => node.name === '鸟来啄') && before.nodes.some(node => node.name === '鸟来啄'));
  for (const wide of [true, false]) assert.match(draw({}, wide), /1 条在重看，先没画/);
  assert.match(draw({ picked: { kind: 'review' } }), /<h2>1 条在重看，先没画<\/h2>[\s\S]*鸟来得勤，收成就少一点。/);
  assert.deepEqual(sinceThen(before, now, home).filter(item => item.kind === 'review').map(item => item.then!.claim.id), ['birds-harvest']);
});

test('each passage is read once, and a failed read can be tried again', async () => {
  let calls = 0, broken = true;
  const { readSource: read } = cachedReads({ ...sample, readSource: async request => { calls += 1; if (broken) throw new Error('offline'); return sample.readSource(request); } });
  const cite = claimOf(home, edgeOf('seal-roof-2').claim).supports[0], request = { sourceRef: cite.sourceRef, passages: [cite.passage] };
  await assert.rejects(async () => read(request));
  broken = false;
  assert.equal((await read(request)).passages[0].text, '今年能排的工，已经排满了。');
  await read(request);
  assert.equal(calls, 2);
  assert.match(draw({ picked: { kind: 'line', id: 'seal-roof-2/v1' } }, true, { ...sample, readSource: async request => sample.readSource(request) }), /正在取原文/);
});

test('the phone lists direct drivers only and marks a path that returns', () => {
  const first = draw({}, false);
  assert.ok(!first.includes('dm-stage') && first.includes('往后看，谁在推能用的屋顶') && !first.includes('往后看，谁在推防水层'));
  const loop = draw({ trail: ['page:能用的屋顶', 'page:改造的钱', 'page:种菜的人', 'page:收成'] }, false);
  assert.match(loop, /绕回来了/);
});

test('the tag for two accounts follows the state of the claim and nothing else', () => {
  for (const { data, listPages, readPage } of [sample, demo]) for (const row of listPages() as PageRow[]) {
    const page = readPage({ pageId: row.pageRef.objectId }) as Page, markup = draw({ page: row.pageRef.objectId }, false, { ...(data === home ? sample : demo) }), rows = markup.split('class="dm-sentence"').slice(1);
    for (const sentence of page.sentences) {
      const claim = sentence.claim && claimOf(data, sentence.claim), drawn = rows.find(text => text.includes(sentence.text))!;
      assert.equal(drawn.slice(0, drawn.indexOf('</li>')).includes('两种说法'), claim?.state === 'contested', sentence.text);
    }
  }
  for (const id of ['seal-roof-2', 'crew-march']) assert.match(asideOf(draw({ page: '防水层', said: `${id}/v1` })), /两种说法[\s\S]*2 个来源支持，1 个反对/);
});

test('three ways in: the map stays home, and each list is one tap away', () => {
  for (const wide of [true, false]) {
    const markup = draw({}, wide), nav = markup.slice(markup.indexOf('<nav class="dm-nav"'), markup.indexOf('</nav>'));
    assert.deepEqual([...nav.matchAll(/<\/svg>([^<]+)<\/button>/g)].map(match => match[1]), ['题', '页', '原件']);
    assert.match(nav, /aria-current="true"[^>]*>(?:(?!<\/button>).)*题/);
    assert.match(markup, /aria-pressed="true">图<\/button><button type="button" aria-pressed="false">小题 8/);
  }
  assert.match(draw({ list: 'questions', page: '是什么卡住了屋顶？' }), /回到小题/);
  assert.match(draw({ list: 'sources', source: 'a-notice-1014' }), /回到原件/);
  assert.match(draw({ open: [{ kind: 'page', id: '防水层', said: null }, { kind: 'source', id: 'a-notice-1014/v1', said: 'p3' }] }), /回到上一张页/);
});

test('questions stand in three lanes, the ones under way first, then the queue in the order the contract gives', () => {
  const questions = splitFrom(home);
  assert.deepEqual(LANES.map(lane => laneOf(questions, lane).map(question => question.id)), [['seal-when', 'birds-still'], ['first-timers', 'gate-shut', 'roof-stuck'], ['water-who', 'roof-short', 'winter-money']]);
  const waiting = [[3, 3, 9], [1, 1, 1], [3, 1, 1]].map(([impact, uncertainty, costEstimate], i) => ({ ...questions[1], id: `q${i}`, impact, uncertainty, costEstimate } as typeof questions[number]));
  assert.deepEqual(laneOf(waiting, 'fix').map(question => question.id), ['q2', 'q0', 'q1'], 'impact × uncertainty ÷ cost');
  assert.ok(!splitFrom({ ...home, questions: [...home.questions, { ...questions[0], id: 'elsewhere', parent: 'another-topic' }] }).some(question => question.id === 'elsewhere'));
});

test('a question row says the answer, how sure, how many sources, what is missing and how far it is', () => {
  for (const wide of [true, false]) {
    const markup = draw({ list: 'questions' }, wide), row = (text: string) => markup.slice(markup.lastIndexOf('<li>', markup.indexOf(`<strong>${text}`)), markup.indexOf('</li>', markup.indexOf(`<strong>${text}`)));
    for (const text of ['改错的', '人问的', '自己想的']) assert.match(markup, new RegExp(`<section[^>]*aria-label="${text}"`));
    assert.match(row('防水要排到什么时候？'), /<button[\s\S]*新报名的，防水要排到明年春天。[\s\S]*两种说法[\s\S]*把握中[\s\S]*2 个来源支持，1 个反对[\s\S]*第三家说的，新工队哪天开工[\s\S]*在查/);
    assert.match(row('楼顶的水谁来接？'), /新加[\s\S]*还没有答案[\s\S]*没有一份说谁来接[\s\S]*排着，第 1 个/);
    assert.doesNotMatch(row('楼顶的水谁来接？'), /<button|把握/, 'without a page there is nothing to open');
  }
});

test('pages are found by the round that changed them or by the first letter, sources by day or by publisher', () => {
  const titles = (markup: string) => [...markup.matchAll(/<h2 tabindex="-1">([^<]+)/g)].map(match => match[1]);
  assert.deepEqual(titles(draw({ list: 'pages' })).slice(0, 2), ['第 15 圈', '第 13 圈']);
  assert.match(draw({ list: 'pages' }), /<strong>防水层<\/strong>[\s\S]*?data-now="true">15<\/b>[\s\S]*?圈改过/);
  assert.deepEqual(['防水层', '能用的屋顶', '收成', '种菜的人', '改造的钱', '物业的顾虑', '「一轮」', '安全', '座位', 'HBO', '3 月'].map(letterOf), ['F', 'N', 'S', 'Z', 'G', 'W', 'Y', 'A', 'Z', 'H', '#']);
  const edges = { A: '阿奥', B: '八部', C: '擦错', D: '搭多', E: '鹅二', F: '发复', G: '嘎过', H: '哈或', J: '几军', K: '卡阔', L: '拉楼漏落', M: '妈木', N: '拿诺', O: '哦藕', P: '趴普', Q: '七群', R: '然弱', S: '撒所', T: '他拓', W: '挖物', X: '西训', Y: '压运', Z: '杂坐' };
  for (const [letter, words] of Object.entries(edges)) for (const word of words) assert.equal(letterOf(word), letter, word);
  const letters = titles(draw({ list: 'pages', by: 'name' }));
  assert.deepEqual(letters, [...letters].sort());
  assert.equal(titles(draw({ list: 'sources' }))[0], '12 月');
  assert.ok(titles(draw({ list: 'sources', by: 'who' })).includes('防水工队甲'));
  const narrowed = draw({ list: 'sources', only: 'data' });
  assert.equal(narrowed.match(/class="dm-entry"/g)?.length, 3);
  assert.equal(draw({ list: 'sources', only: 'gone' }).match(/class="dm-entry"/g)?.length, 16, 'a kind that is not there narrows nothing');
  for (const list of ['pages', 'sources'] as const) assert.match(draw({ list }, true, { ...sample, listPages: async () => [], listSources: async () => [] }), /正在取(页|原件)的单子/);
});

test('a source reads passage by passage, and marks the ones something leans on', () => {
  const rows = sample.listSources() as SourceRow[], notice = rows.find(row => row.ref.objectId === 'a-notice-1014')!, markup = draw({ source: 'a-notice-1014' });
  const items = markup.slice(markup.indexOf('<ol'), markup.indexOf('</ol>')).split('<li>').slice(1);
  assert.equal(items.length, 9, 'every passage, not only the quoted ones');
  items.forEach((item, i) => assert.equal(item.includes('data-leaned'), notice.leans.some(lean => lean.passage === `p${i + 1}`), item));
  assert.match(asideOf(markup), /谁靠着第 3 段[\s\S]*防水排不上，拦着屋顶开工。[\s\S]*在「防水层」/);
  assert.match(asideOf(draw({ source: 'c-brief-1120', said: 'p2' })), /第 2 段反对谁[\s\S]*它反对这句/);
  assert.match(draw({ source: 'k-blog-0808' }), /没有话靠它/);
  assert.doesNotMatch(draw({ source: 'k-blog-0808' }), /<aside/);
  assert.match(draw({ source: 'gone' }), /这份原件找不到了/);
  const source = sample.readSource({ sourceRef: notice.ref }) as Source;
  assert.equal(passageOf(source, notice.leans, null, false), null, 'a phone opens nothing by itself');
  assert.deepEqual(leanCount(notice.leans.filter(lean => lean.said === 'seal-roof-2/v1')), { supports: 1, opposes: 0 }, 'one sentence on two passages counts once');
  for (const lean of rows.flatMap(row => row.leans)) if (lean.page) assert.notEqual(spotOf(pageOf(lean.page.ref.objectId), lean.said, false), null, lean.text);
});

test('every view of the contract demo draws', () => {
  const ids = demo.data.now.goBackTo.map(stop => stop.asOf), pages = demo.listPages() as PageRow[], sources = demo.listSources() as SourceRow[];
  for (const wide of [true, false]) {
    const views: Shown[] = [{}, { picked: { kind: 'changes' } }, { picked: { kind: 'review' } }, ...ids.map(at => ({ at })), { list: 'questions' }, { list: 'pages' }, { list: 'pages', by: 'name' }, { list: 'sources' }, { list: 'sources', by: 'who' },
      ...demo.data.now.nodes.map((node): Shown => ({ picked: { kind: 'node', id: node.id } })), ...demo.data.now.edges.map((edge): Shown => ({ picked: { kind: 'line', id: lineId(edge) } })),
      ...pages.map(({ pageRef }) => ({ page: pageRef.objectId })), ...sources.map(({ ref }): Shown => ({ open: [{ kind: 'source', id: `${ref.objectId}/${ref.versionId}`, said: null }] }))];
    for (const view of views) { const markup = draw(view, wide, demo); assert.match(markup, /示例，内容是编的/); assert.doesNotMatch(markup, /undefined|NaN|\[object|找不到了|没取到/); }
  }
  for (const { asOf } of demo.data.now.goBackTo) for (const { name, pageRef } of (demo.readMap({ questionId: demo.data.now.question.id, asOf }) as DriverMap).nodes) if (pageRef) {
    const page = demo.readPage({ pageId: pageRef.objectId, asOf }) as Page;
    assert.equal(page.title, name, asOf);
    assert.ok(page.sentences.every(sentence => !sentence.claim || Date.parse(claimOf(demo.data, sentence.claim).times.learned) <= Date.parse(asOf)), `${name} on ${asOf} says nothing learned later`);
    assert.doesNotMatch(draw({ at: asOf, page: pageRef.objectId }, true, demo), /undefined|NaN|没取到/);
  }
});

test('nothing asks for typing and no value is left blank', () => {
  for (const each of samples) for (const wide of [true, false]) for (const view of [...[null, ...each.data.now.nodes.flatMap(node => node.pageRef?.objectId ?? [])].map(page => ({ page })), ...(['questions', 'pages', 'sources'] as const).map(list => ({ list }))]) {
    const markup = draw(view, wide, each);
    assert.doesNotMatch(markup, /<textarea|<input(?![^>]*type="range")|undefined|NaN|\[object/);
    assert.match(markup, /示例，内容是编的/);
  }
});

test('the address keeps the whole view and reads back the same', () => {
  const page = (id: string, said: string | null = null) => ({ kind: 'page' as const, id, said }), source = (id: string, said: string | null = null) => ({ kind: 'source' as const, id, said });
  for (const change of [{}, { picked: { kind: 'changes' } }, { picked: { kind: 'review' } }, { at: '2025-06-05', picked: { kind: 'line', id: 'seal-roof-2/v1' } }, { trail: ['page:能用的屋顶', 'page:楼顶的水'], open: [page('能用的屋顶', 'roof-why/v1')] },
    { list: 'pages', by: 'name', only: 'question', open: [page('防水层', 's3'), source('a-notice-1014/v1', 'p5'), page('改造的钱')] }] as Partial<View>[]) assert.deepEqual(readView(writeView({ ...HOME, ...change })), { ...HOME, ...change });
  assert.deepEqual(opened([page('甲'), source('乙'), page('丙')], source('乙', 'p2')), [page('甲'), source('乙', 'p2')], 'opening what is already open goes back to it');
  assert.equal([...'一二三四五六七八'].reduce<View['open']>((open, id) => opened(open, page(id)), []).length, 6);
});
