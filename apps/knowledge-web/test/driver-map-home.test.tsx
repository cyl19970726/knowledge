import type { Cite, Claim, ClaimRef, DriverMap, Page, Source } from '@commerce/knowledge-contracts/v2';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isValidElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DriverMapHome } from '../src/driver-map/DriverMapHome.tsx';
import { layoutMap, lineId } from '../src/driver-map/layout.ts';
import { changeWord, sinceThen, stopsOf } from '../src/driver-map/past.ts';
import { changed, followed, HOME, nextStep, opened, pickedKey, readView, returned, tapped, useView, writeView, type View } from '../src/driver-map/picked.ts';
import { wantedDays } from '../src/driver-map/days.ts';
import { byKey, find, follows, landing, settle, type Place } from '../src/driver-map/focus.ts';
import { Guard } from '../src/driver-map/Guard.tsx';
import { demoLibrary } from '../src/driver-map/demo.ts';
import { QuestionDetail } from '../src/driver-map/Evidence.tsx';
import { homeOf } from '../src/driver-map/home.ts';
import { letterOf } from '../src/driver-map/letters.ts';
import { linkedPages, spotOf } from '../src/driver-map/PageView.tsx';
import { laneOf, LANES, splitFrom } from '../src/driver-map/questions.ts';
import { leanCount } from '../src/driver-map/SourceList.tsx';
import { readsOf } from '../src/driver-map/reads.ts';
import { markOf } from '../src/driver-map/Sentence.tsx';
import { passageOf } from '../src/driver-map/SourceView.tsx';
import { named, nearestPlace, placesOf } from '../src/driver-map/TimeRail.tsx';
import type { HomeData, MapData, Reads } from '../src/driver-map/types.ts';
import { verdict, verdictThen } from '../src/driver-map/DetailPanel.tsx';
import { step, type Spot } from '../src/driver-map/walk.ts';
import { askedWhere, backingOf, claimOf, loopsWith, momentWord, oddsWord, questionOf, relationOf, sentenceOf, topicOf, underReview, wayTo } from '../src/driver-map/words.ts';
import { syntheticHomes } from './driver-map-samples/index.ts';
import { ready } from './driver-map-samples/ready.ts';

/** The samples hold every claim they draw. */
const sureClaim = (data: HomeData, ref: ClaimRef): Claim => { const claim = claimOf(data, ref); assert.ok(claim, `${ref.id}/${ref.version}`); return claim; };
const SIZE = { width: 1030, height: 610 }, samples = Object.values(syntheticHomes), sample = syntheticHomes['rooftop-gardens'], home = sample.data, maps = sample.maps, now = home.now, demo = await ready(demoLibrary());
/** A view with at most one page or source open: `said` is what is picked in it. */
type Shown = Partial<View> & { page?: string | null; source?: string; said?: string };
const viewOf = ({ page, source, said, ...view }: Shown): View => ({ ...HOME, ...view, ...(page && { open: [{ kind: 'page', id: page, said: said ?? null }] }), ...(source && { open: [{ kind: 'source', id: `${source}/v1`, said: said ?? null }] }) });
const draw = (view: Shown = {}, wide = true, { data, readMap, readPage, readSource, readClaims, readLeans, listPages, listSources }: { data: MapData } & Reads = sample) => renderToStaticMarkup(<DriverMapHome home={homeOf(() => data)} {...{ readMap, readPage, readSource, readClaims, readLeans, listPages, listSources }} initial={viewOf(view)} wide={wide} mapSize={SIZE} />);
const asideOf = (markup: string) => markup.slice(markup.indexOf('<aside'));
const edgeOf = (id: string) => now.edges.find(edge => edge.claim.id === id)!, mapOn = (day: string) => maps.find(map => map.asOf === day)!;
const pageOf = (pageId: string, asOf?: string) => sample.readPage({ pageId, asOf }) as Page;
const keyOf = (cite: Cite) => `${cite.sourceRef.objectId}#${cite.passage}`;

test('the samples keep the contract rules', () => {
  for (const { data, maps, readSource } of samples) for (const map of maps) {
    const ids = new Set(map.nodes.map(node => node.id));
    assert.ok(map.nodes.length <= 14 && map.loops.length <= 3);
    for (const edge of map.edges) {
      const claim = sureClaim(data, edge.claim);
      assert.ok(ids.has(edge.from) && ids.has(edge.to));
      assert.ok(claim.supports.length > 0, 'a line needs a passage behind it');
      for (const cite of [...claim.supports, ...claim.opposes]) assert.equal((readSource({ sourceRef: cite.sourceRef, passages: [cite.passage] }) as Source).passages[0].id, cite.passage);
    }
    for (const node of map.nodes) {
      if (node.kind === 'unknown') { assert.ok(ids.has(node.near!)); assert.ok(questionOf(data, node)); continue; }
      const nearest = Math.min(...map.edges.filter(edge => edge.from === node.id).map(edge => map.nodes.find(other => other.id === edge.to)!.layer));
      assert.equal(node.layer, node.kind === 'topic' ? 0 : nearest + 1);
    }
    for (const loop of map.loops) loop.forEach((id, i) => assert.ok(map.edges.some(edge => edge.from === id && edge.to === loop[(i + 1) % loop.length] && edge.direction === 'pushes') || map.nodes.find(node => node.id === id)!.partOf === loop[(i + 1) % loop.length]));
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
        if (sentence.claim) assert.ok(sureClaim(data, sentence.claim).times.learned <= map.asOf, 'a past page knows nothing newer');
      }
    }
  }
});

test('arrow keys alone reach every node and every line from the topic', () => {
  for (const { maps } of [...samples, { maps: [demo.data.now] }]) for (const map of maps) {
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
  assert.equal(sentenceOf(now, edgeOf('seal-roof-2'), sureClaim(home, edgeOf('seal-roof-2').claim)), '防水层拦着能用的屋顶。防水排不上，拦着屋顶开工。影响大。这一圈新变的。');
  assert.match(sentenceOf(now, edgeOf('star-money'), sureClaim(home, edgeOf('star-money').claim)), /还没坐实/);
  assert.match(sentenceOf(now, edgeOf('growers-money'), sureClaim(home, edgeOf('growers-money').claim)), /在自己推自己的圈里/);
  assert.equal(relationOf(now, edgeOf('balcony-money')), '先有上一轮阳台种菜热，后有改造的钱');
  assert.doesNotMatch(sentenceOf(now, edgeOf('balcony-money'), sureClaim(home, edgeOf('balcony-money').claim)), /影响/);
  const markup = draw();
  for (const edge of now.edges) assert.ok(markup.includes(`aria-label="${sentenceOf(now, edge, sureClaim(home, edge.claim))}"`));
  assert.equal(markup.match(/tabindex="0"[^>]*data-spot|data-spot="[^"]*"[^>]*tabindex="0"/g)?.length, 1, 'the map is a single tab stop');
});

test('opposing sources are not counted as support', () => {
  assert.equal(backingOf(sureClaim(home, edgeOf('seal-roof-2').claim)).text, '2 个来源支持，1 个反对');
  assert.equal(backingOf(sureClaim(home, edgeOf('water-roof').claim)).text, '2 个来源支持');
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
  assert.match(markup, /那时以为影响最大的是收成，现在看是能用的屋顶。/);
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
  assert.doesNotMatch(draw({}, true, { ...sample, readMap }), /正在读/);
  assert.deepEqual(asked, [], 'the current map is already here');
  for (const wide of [true, false]) assert.match(draw({ at: '2025-06-05' }, wide, { ...sample, readMap }), /aria-busy="true"[\s\S]*inert=""[\s\S]*正在读这一天的图/);
  assert.deepEqual([...new Set(asked)], ['2025-06-05']);
  assert.match(draw({ at: '2025-06-05' }), /那时以为影响最大的是收成/);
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
  assert.match(draw({ page: '防水层', said: 's3', raised: true }, false), /<dialog[\s\S]*新开的活，多数是几户凑钱先付了定金。/);
});

test('on a phone, arriving at a sentence or a passage marks it, and only a tap raises its sheet', () => {
  const arrivals = [[{ page: '防水层', said: 'seal-roof-2/v1' }, /aria-pressed="true"[\s\S]{0,400}防水排不上，拦着屋顶开工。/], [{ source: 'a-notice-1014', said: 'p3' }, /data-leaned="true" aria-pressed="true"><span class="dm-no">3</]] as const;
  for (const [shown, marked] of arrivals) {
    const arrived = viewOf(shown), said = arrived.open[0].said!;
    assert.doesNotMatch(draw(shown, false), /<dialog/, 'opening it from a card');
    assert.match(draw(shown, false), marked);
    const raised = tapped(arrived, said, false), other = tapped(arrived, 's2', false);
    assert.match(draw(raised, false), /<dialog/, 'tapping it');
    assert.match(draw(raised, false), marked);
    assert.equal(nextStep(raised, false, writeView(arrived)), null, 'raising a sheet is no step');
    const lowered = changed(raised, {});
    assert.doesNotMatch(draw(lowered, false), /<dialog/, 'closing the sheet');
    assert.match(draw(lowered, false), marked, 'what was picked stays marked');
    assert.equal(nextStep(lowered, false, writeView(raised)), null, 'closing a sheet is no step');
    // Going back and forward, reloading and following a link all read the address.
    for (const view of [arrived, raised, other]) assert.doesNotMatch(draw(readView(writeView(view)), false), /<dialog/, writeView(view));
    const deeper = changed(raised, { open: opened(raised.open, { kind: 'page', id: '收成', said: null }) });
    assert.equal(changed(deeper, { open: deeper.open.slice(0, -1) }).raised, false, 'coming back from something opened in the sheet');
  }
});

test('a tap on a wide screen raises nothing, and a sheet goes down when the window turns wide or narrow', () => {
  // What is on the screen after each step, once it has settled. A server renders again as long as something changes, so no browser is needed.
  const walk = (steps: ((view: ReturnType<typeof useView>, setWide: (wide: boolean) => void) => void)[], start: boolean) => {
    const seen: boolean[] = [];
    const Steps = () => {
      const [wide, setWide] = useState(start), [turn, setTurn] = useState(0), shown = useView(wide, viewOf({ page: '防水层' })), at = Math.floor(turn / 3);
      if (turn % 3 === 1) seen.push(shown.view.raised);
      if (turn % 3 === 2 && at < steps.length) steps[at](shown, setWide);
      if (at <= steps.length) setTurn(turn + 1);
      return null;
    };
    renderToStaticMarkup(<Steps />);
    return seen;
  };
  assert.deepEqual(walk([({ onSay }) => onSay('s2'), (_, setWide) => setWide(false)], true), [false, false, false], 'picked on a wide screen, then made narrow');
  assert.deepEqual(walk([({ onSay }) => onSay('s2'), (_, setWide) => setWide(true), (_, setWide) => setWide(false)], false), [false, true, false, false], 'raised on a phone, turned on its side and back');
  assert.deepEqual(walk([({ onSay }) => onSay('s2'), ({ go }) => go({})], false), [false, true, false], 'closed');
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
  assert.match(draw({ page: '防水层' }, true, { ...sample, readPage: async request => sample.readPage(request) }), /回到图[\s\S]*<h2>防水层<\/h2>[\s\S]*正在读这张页/);
  let calls = 0;
  const { readPage: read } = readsOf({ ...sample.library, readPage: async request => { calls += 1; if (calls === 1) throw new Error('offline'); return sample.readPage(request); } });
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
  const oldClaim = { ...sureClaim(home, edge.claim), version: 'v0', replacedBy: null };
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
  const { readSource: read } = readsOf({ ...sample.library, readSource: async request => { calls += 1; if (broken) throw new Error('offline'); return sample.readSource(request); } });
  const cite = sureClaim(home, edgeOf('seal-roof-2').claim).supports[0], request = { sourceRef: cite.sourceRef, passages: [cite.passage] };
  await assert.rejects(async () => read(request));
  broken = false;
  assert.equal((await read(request)).passages[0].text, '今年能排的工，已经排满了。');
  await read(request);
  assert.equal(calls, 2);
  assert.match(draw({ picked: { kind: 'line', id: 'seal-roof-2/v1' } }, true, { ...sample, readSource: async request => sample.readSource(request) }), /正在读原文/);
});

test('the phone lists direct drivers only and marks a path that returns', () => {
  const first = draw({}, false);
  assert.ok(!first.includes('dm-stage') && first.includes('往后看，谁在推能用的屋顶') && !first.includes('往后看，谁在推防水层'));
  const loop = draw({ trail: ['page:能用的屋顶', 'page:改造的钱', 'page:种菜的人', 'page:收成'] }, false);
  assert.match(loop, /绕回来了/);
});

test('the tag for two accounts follows the state of the claim and nothing else', () => {
  for (const { data, listPages, readPage } of [sample, demo]) for (const row of listPages(data)) {
    const page = readPage({ pageId: row.pageRef.objectId }) as Page, markup = draw({ page: row.pageRef.objectId }, false, { ...(data === home ? sample : demo) }), rows = markup.split('class="dm-sentence"').slice(1);
    for (const sentence of page.sentences) {
      const claim = sentence.claim && sureClaim(data, sentence.claim), drawn = rows.find(text => text.includes(sentence.text))!;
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

test('questions stand in three lanes, the ones under way first, then the queue by impact and by who asked first', () => {
  const questions = splitFrom(home);
  assert.deepEqual(LANES.map(lane => laneOf(questions, lane).map(question => question.id)), [['seal-when', 'birds-still'], ['first-timers', 'roof-stuck', 'gate-shut'], ['water-who', 'roof-short', 'winter-money']]);
  // In the order they were asked, with ids that run the other way.
  const waiting = [[1, 3, 1], [1, 1, 3], [1, 2, 6], [2, 1, 4], [3, 1, 50], [2, 3, 4]].map(([impact, uncertainty, costEstimate], i) => ({ ...questions[1], state: 'waiting', lease: null, id: `q${6 - i}`, impact, uncertainty, costEstimate } as typeof questions[number]));
  assert.deepEqual(laneOf(waiting, 'fix').map(question => question.id), ['q2', 'q3', 'q1', 'q6', 'q5', 'q4'], 'by impact, and of two alike the first asked stands first, whatever it may cost');
  assert.ok(!splitFrom({ ...home, questions: [...home.questions, { ...questions[0], id: 'elsewhere', parent: 'another-topic' }] }).some(question => question.id === 'elsewhere'));
});

test('a question row says the answer, how sure, how many sources, what is missing and how far it is', () => {
  for (const wide of [true, false]) {
    const markup = draw({ list: 'questions' }, wide), row = (text: string) => markup.slice(markup.lastIndexOf('<li>', markup.indexOf(`<strong>${text}`)), markup.indexOf('</li>', markup.indexOf(`<strong>${text}`)));
    for (const text of ['改错的', '人问的', '自己想的']) assert.match(markup, new RegExp(`<section[^>]*aria-label="${text}"`));
    assert.match(row('防水要排到什么时候？'), /<button[\s\S]*新报名的，防水要排到明年春天。[\s\S]*两种说法[\s\S]*把握中[\s\S]*2 个来源支持，1 个反对[\s\S]*第三家说的，新工队哪天开工[\s\S]*在查/);
    assert.match(row('楼顶的水谁来接？'), /新加[\s\S]*还没有答案[\s\S]*没有一份说谁来接[\s\S]*<span>排着<\/span>/, 'which place it has only the service knows');
    assert.doesNotMatch(row('楼顶的水谁来接？'), /<button|把握/, 'without a page there is nothing to open');
  }
});

test('a question that the library came up with while it read a source does not say that a page names it', () => {
  const made = { claim: { id: 'c', version: 'c1' }, sourceRef: home.claims.flatMap(claim => claim.supports)[0].sourceRef };
  assert.equal(askedWhere({ from: 'unknown', cameFrom: null }), '页上写着还不知道');
  assert.equal(askedWhere({ from: 'unknown', cameFrom: made }), '原件里没说清的');
  for (const [from, words] of [['person', '你出的'], ['chat', '聊出来的'], ['forecast_due', '预测到期']] as const) assert.equal(askedWhere({ from, cameFrom: made }), words, 'where else it came from says more');
  const drawn = (cameFrom: typeof made | null) => renderToStaticMarkup(<QuestionDetail question={{ ...home.questions[0], from: 'unknown', cameFrom }} />);
  assert.match(drawn(made), /从哪来<\/dt><dd>原件里没说清的</);
  assert.match(drawn(null), /从哪来<\/dt><dd>页上写着还不知道</);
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
  for (const list of ['pages', 'sources'] as const) assert.match(draw({ list }, true, { ...sample, listPages: async () => [], listSources: async () => [] }), list === 'pages' ? /正在读页</ : /正在读原件</);
});

test('a source reads passage by passage, and marks the ones something leans on', () => {
  const rows = sample.listSources(home), { ref, leans } = rows.find(row => row.ref.objectId === 'a-notice-1014')!, markup = draw({ source: 'a-notice-1014' });
  const items = markup.slice(markup.indexOf('<ol'), markup.indexOf('</ol>')).split('<li>').slice(1);
  assert.equal(items.length, 9, 'every passage, not only the quoted ones');
  items.forEach((item, i) => assert.equal(item.includes('data-leaned'), leans!.some(lean => lean.passage === `p${i + 1}`), item));
  assert.match(asideOf(markup), /谁靠着第 3 段[\s\S]*防水排不上，拦着屋顶开工。[\s\S]*在「防水层」/);
  assert.match(asideOf(draw({ source: 'c-brief-1120', said: 'p2' })), /第 2 段反对谁[\s\S]*它反对这句/);
  assert.match(draw({ source: 'k-blog-0808' }), /没有话靠它/);
  assert.doesNotMatch(draw({ source: 'k-blog-0808' }), /<aside/);
  assert.match(draw({ source: 'gone' }), /这份原件找不到了/);
  const source = sample.readSource({ sourceRef: ref });
  assert.equal(passageOf(source, leans!, null, false), null, 'a phone opens nothing by itself');
  assert.deepEqual(leanCount(leans!.filter(lean => lean.said === 'seal-roof-2/v1')), { supports: 1, opposes: 0 }, 'one sentence on two passages counts once');
  for (const lean of rows.flatMap(row => row.leans!)) if (lean.page) assert.notEqual(spotOf(pageOf(lean.page.ref.objectId), lean.said, false), null, lean.text);
});

test('every view of the contract demo draws', () => {
  const ids = demo.data.now.goBackTo.map(stop => stop.asOf), pages = demo.listPages(demo.data), sources = demo.listSources(demo.data);
  for (const wide of [true, false]) {
    const views: Shown[] = [{}, { picked: { kind: 'changes' } }, { picked: { kind: 'review' } }, ...ids.map(at => ({ at })), { list: 'questions' }, { list: 'pages' }, { list: 'pages', by: 'name' }, { list: 'sources' }, { list: 'sources', by: 'who' },
      ...demo.data.now.nodes.map((node): Shown => ({ picked: { kind: 'node', id: node.id } })), ...demo.data.now.edges.map((edge): Shown => ({ picked: { kind: 'line', id: lineId(edge) } })),
      ...pages.map(({ pageRef }) => ({ page: pageRef.objectId })), ...sources.map(({ ref }): Shown => ({ open: [{ kind: 'source', id: `${ref.objectId}/${ref.versionId}`, said: null }] }))];
    for (const view of views) { const markup = draw(view, wide, demo); assert.match(markup, /示例，内容是编的/); assert.doesNotMatch(markup, /undefined|NaN|\[object|找不到了|没读到/); }
  }
  for (const { asOf } of demo.data.now.goBackTo) for (const { name, pageRef } of (demo.readMap({ questionId: demo.data.now.question.id, asOf }) as DriverMap).nodes) if (pageRef) {
    const page = demo.readPage({ pageId: pageRef.objectId, asOf }) as Page;
    assert.equal(page.title, name, asOf);
    assert.ok(page.sentences.every(sentence => !sentence.claim || Date.parse(sureClaim(demo.data, sentence.claim).times.learned) <= Date.parse(asOf)), `${name} on ${asOf} says nothing learned later`);
    assert.doesNotMatch(draw({ at: asOf, page: pageRef.objectId }, true, demo), /undefined|NaN|没读到/);
  }
});

test('a line that lands in a part of the topic is drawn to that place with what comes of it, and is found from the topic without a line between them', () => {
  const { data } = demo, map = data.now, topic = topicOf(map), place = map.nodes.find(node => node.kind === 'place')!, line = map.edges.find(edge => edge.to === place.id)!, cause = map.nodes.find(node => node.id === line.from)!;
  assert.equal(map.edges.some(edge => edge.from === place.id), false);
  const markup = draw({}, true, demo), box = (id: string) => markup.split('<button').find(part => part.includes(`data-spot="node:${id}"`))!.replaceAll('<wbr/>', '');
  assert.ok(box(place.id).includes('<span>受访的楼</span>') && box(place.id).includes('aria-label="受访的楼，这道题里的一处。1 条线通到它。"'));
  assert.ok(box(cause.id).includes('<span>种的人多了</span><small>更多楼也开起来</small>'), 'the short name, and under it what comes of it');
  assert.equal(relationOf(map, line), '种的人多了推着受访的楼：更多楼也开起来');
  // What lands in a part of the topic counts with what lands in the whole of it.
  assert.ok(asideOf(markup).includes('data-focus="line:' + lineId(line)));
  const opened = asideOf(draw({ picked: { kind: 'node', id: place.id } }, true, demo));
  assert.ok(opened.includes('<h2>受访的楼</h2>') && opened.includes(sureClaim(data, line.claim).text));
  assert.doesNotMatch(opened, /靠什么|这张页/, 'no page and no claim is called by the name of a place');
  assert.ok(asideOf(draw({ picked: { kind: 'node', id: cause.id } }, true, demo)).includes(`<h2>${cause.name}</h2>`), 'the panel has the whole name');
  const phone = draw({}, false, demo);
  assert.ok(phone.includes('<span class="dm-what">受访的楼：更多楼也开起来</span>') && phone.includes('<span class="dm-what">更多楼开不了</span>'), 'the place is said where it is not the whole topic');
  // Nothing hangs on the topic but a place: there is still something to say.
  const only = { ...map, nodes: [topic, place, cause], edges: [line], loops: [] };
  assert.match(verdict(only).join(''), /影响最大的是种的人多了/);
  assert.deepEqual(step(only, layoutMap(only, SIZE), { kind: 'node', id: topic.id }, 'ArrowLeft'), { kind: 'node', id: place.id });
  assert.deepEqual(step(only, layoutMap(only, SIZE), { kind: 'node', id: place.id }, 'ArrowRight'), { kind: 'node', id: topic.id });
  // A loop goes on from the place to the topic. No line is drawn there, and nobody says that the place pushes anything.
  const back = { ...line, claim: map.edges.find(edge => edge !== line)!.claim, from: topic.id, to: cause.id, what: null }, round = { ...demo, data: { ...data, now: { ...only, edges: [line, back], loops: [[cause.id, place.id, topic.id]] } } };
  assert.ok(draw({}, true, round).includes(`aria-label="自己推自己的圈：种的人多了，推着受访的楼，那是${topic.name}的一处，又推着种的人多了"`));
  const ring = asideOf(draw({ picked: { kind: 'loop', id: '0' } }, true, round)); assert.ok(ring.includes(`aria-label="种的人多了，推着受访的楼，那是${topic.name}的一处，又推回种的人多了"`)); assert.equal(ring.split('data-focus="line:').length - 1, 2);
  assert.ok(draw({}, false, round).includes('dm-ring'));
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

test('a claim or a question the lists do not have yet costs its own row, not the page', () => {
  const data = { ...home, claims: home.claims.filter(claim => claim.id !== 'seal-roof-2' && claim.id !== 'roof-topic-2'), questions: home.questions.filter(question => question.id !== 'water-who') }, torn = { ...sample, data };
  assert.ok(data.claims.length < home.claims.length && data.questions.length < home.questions.length);
  const views: Shown[] = [{}, ...now.edges.map((edge): Shown => ({ picked: { kind: 'line', id: lineId(edge) } })), ...now.nodes.map((node): Shown => ({ picked: { kind: 'node', id: node.id } })), ...now.loops.map((_, i): Shown => ({ picked: { kind: 'loop', id: String(i) } })),
    { picked: { kind: 'changes' } }, { picked: { kind: 'asks' } }, { at: '2025-12-04' }, { list: 'questions' }, { page: '防水层' }, { page: '能用的屋顶' }, { source: 'a-notice-1014', said: 'p3' }];
  for (const wide of [true, false]) for (const view of views) assert.doesNotMatch(draw(view, wide, torn), /没画出来|undefined|NaN/, JSON.stringify(view));
  assert.ok(draw({}, true, torn).includes('data-spot="line:seal-roof-2/v1"'), 'the line is still drawn');
  assert.match(draw({}, true, torn), /防水层拦着能用的屋顶。这条刚变了。影响大/);
  for (const wide of [true, false]) for (const picked of [{ kind: 'line', id: 'seal-roof-2/v1' }, { kind: 'node', id: 'question:water-who' }] as const) assert.match(draw({ picked }, wide, torn), /这条刚变了，正在重读/);
});

test('after reading again, a picked line is the newer version of the same claim', () => {
  const next = { ...now, edges: now.edges.map(edge => edge.claim.id === 'seal-roof-2' ? { ...edge, claim: { ...edge.claim, version: 'v2' } } : edge) }, picked = { kind: 'line', id: 'seal-roof-2/v1' } as const;
  assert.equal(followed(now, picked), picked);
  assert.deepEqual(followed(next, picked), { kind: 'line', id: 'seal-roof-2/v2' });
  assert.equal(followed({ ...now, edges: [] }, picked), picked);
});

test('a part that breaks says so in its own place and can be tried again', () => {
  const guard = new Guard({ what: '图', resets: 1, children: 'fine' });
  assert.equal(guard.render(), 'fine');
  guard.state = Guard.getDerivedStateFromError();
  const fallen = guard.render();
  assert.ok(isValidElement(fallen));
  assert.match(renderToStaticMarkup(fallen), /role="alert"[\s\S]*图没画出来<button[^>]*>再试一次/);
});

test('days passed while dragging add nothing to the history, and the one let go on adds one step', () => {
  let here = '';
  const steps: string[] = [], show = (at: string | null, held: boolean) => { const next = nextStep({ ...HOME, at }, held, here); if (next) { assert.equal(next.how, 'push'); steps.push(next.hash); here = next.hash; } };
  for (const map of maps.slice(0, -1).reverse()) show(map.asOf, true);
  assert.deepEqual(steps, []);
  show(maps[0].asOf, false);
  show(maps[0].asOf, false);
  assert.deepEqual(steps, [`#at=${maps[0].asOf}`]);
  show(null, true); show(null, false);
  assert.equal(steps.length, 2, 'dragging back to now is a step too');
});

test('every quotation opens a source with that passage marked, on every day', () => {
  let quotes = 0;
  const unmarked: string[] = [];
  for (const each of [demo, ...samples]) {
    const { data, readMap, readPage, listPages } = each, drawn = new Map<string, string>();
    for (const { asOf } of stopsOf(data.now)) {
      const at = asOf === data.now.asOf ? null : asOf, map = at === null ? data.now : readMap({ questionId: data.now.question.id, asOf }) as DriverMap, cites: Cite[] = [];
      const take = (ref: ClaimRef | null, deep = 0) => { const claim = claimOf(data, ref); if (!claim || deep > 3) return; cites.push(...claim.supports, ...claim.opposes, ...claim.view ? [claim.view.saidIn] : []); for (const under of claim.because) take(under, deep + 1); };
      for (const edge of map.edges) take(edge.claim);
      const ids = new Set([...map.nodes.flatMap(node => node.pageRef?.objectId ?? []), ...at === null ? (listPages(data)).map(row => row.pageRef.objectId) : []]);
      for (const pageId of ids) for (const sentence of (readPage({ pageId, ...at !== null && { asOf } }) as Page).sentences) { cites.push(...sentence.cites); take(sentence.claim); }
      for (const cite of cites) {
        const key = `${asOf} ${keyOf(cite)}`;
        quotes += 1;
        if (!drawn.has(key)) drawn.set(key, draw({ at, open: [{ kind: 'source', id: `${cite.sourceRef.objectId}/${cite.sourceRef.versionId}`, said: cite.passage }] }, true, each));
        const row = drawn.get(key)!.split('<li>').find(item => item.includes('aria-pressed="true"'));
        if (!row?.includes('data-leaned')) unmarked.push(key);
      }
    }
  }
  assert.ok(quotes > 120, `${quotes} quotations`);
  assert.deepEqual([...new Set(unmarked)], []);
});

test('a source opened on a past day shows what leaned on it then', () => {
  const at = '2025-12-04', leans = (asOf?: string) => sample.readLeans({ data: home, asOf });
  assert.ok(leans(at).length > 0 && leans(at).length < leans().length);
  const [lean] = leans(at), markup = draw({ at, source: lean.source, said: lean.passage });
  assert.match(markup, /去年 12 月以为的/);
  assert.ok(asideOf(markup).includes(lean.text));
  assert.doesNotMatch(draw({ source: lean.source }), /以为的/);
});

test('one source still opens when what leans on it is slow, and one that was never there is said to be gone', () => {
  const slow = draw({ source: 'a-notice-1014', said: 'p3' }, true, { ...sample, readLeans: () => new Promise<never>(() => {}) });
  assert.match(slow, /正在读谁靠着它/);
  assert.equal(slow.slice(slow.indexOf('<ol'), slow.indexOf('</ol>')).split('<li>').length - 1, 9, 'every passage is there to read');
  assert.match(slow, /aria-current="true"[\s\S]*今年能排的工，已经排满了。/);
  assert.doesNotMatch(slow, /找不到了/);
  assert.match(draw({ source: 'gone' }, true, { ...sample, listSources: () => new Promise<never>(() => {}) }), /正在读这份原件/);
  assert.match(draw({ source: 'gone' }), /这份原件找不到了/);
});

test('the focus goes where the reader now is', () => {
  const line = { kind: 'line', id: 'seal-roof-2/v1' } as const, page = { kind: 'page', id: '防水层', said: null } as const, picked = { ...HOME, picked: line }, reading = { ...picked, open: [page] };
  assert.equal(pickedKey({ kind: 'changes' }), 'changes');
  assert.deepEqual(landing(picked, HOME)[0], { key: 'line:seal-roof-2/v1' }, 'closing the panel returns to the line it was opened from');
  assert.deepEqual(landing(HOME, picked), [{ css: '.dm-detail > h2' }]);
  assert.deepEqual(landing(picked, reading), [{ css: '.dm-page-head h2' }], 'an opened page starts at its title');
  assert.deepEqual(landing(reading, picked)[0], { key: 'page:防水层' }, 'going back returns to the button that opened it');
  const deeper = { ...reading, open: [page, { kind: 'source', id: 'a-notice-1014/v1', said: 'p3' }] } as View;
  assert.deepEqual(landing(deeper, reading), [{ key: 'source:a-notice-1014/v1' }, { css: '.dm-page-body [aria-pressed="true"]' }, { css: '.dm-page-head h2' }], 'or to the sentence whose sheet held that button');
  assert.deepEqual(landing(HOME, { ...HOME, at: '2025-06-05' }), [], 'moving through the days leaves the focus on the slider');
  // From the sheet of a sentence, "see this line on the map" closes the page too. Often it is the very line the page was opened from.
  for (const id of ['seal-roof-2/v1', 'growers-money/v1']) assert.deepEqual(landing(reading, { ...HOME, picked: { kind: 'line', id } }), [{ css: '.dm-detail > h2' }], 'picking a line in a page is no way back');
  const back = returned(reading, readView(writeView(picked)));
  assert.deepEqual(back, picked);
  assert.deepEqual(landing(reading, back)[0], { key: 'page:防水层' }, 'the back button of the browser is');
  // The places named above are on the page.
  const markup = draw(picked);
  for (const text of ['data-spot="line:seal-roof-2/v1"', 'data-focus="page:防水层"', 'class="dm-pane dm-detail"']) assert.ok(markup.includes(text), text);
  assert.match(draw(reading), /<header class="dm-page-head">[\s\S]*<h2>防水层<\/h2>/);
});

test('a key that opens something takes the focus into the panel, and a pointer leaves it on the map', () => {
  const line = { kind: 'line', id: 'seal-roof-2/v1' } as const, picked: View = { ...HOME, picked: line }, reading: View = { ...picked, open: [{ kind: 'page', id: '防水层', said: null }] };
  // A page just large enough: what is on it, and where the focus is. Focusing an element moves it there.
  const stand = () => {
    const body = { tagName: 'BODY' }, all: { at: string; tagName: string; dataset: Record<string, string>; tabIndex: number; focus: () => void }[] = [], page = { body, activeElement: body as unknown, waiting: [] as (() => void)[],
      put: (tagName: string, at: string, dataset: Record<string, string> = {}) => { const item = { tagName, at, dataset, tabIndex: 0, focus: () => { page.activeElement = item; } }; all.push(item); return item; },
      wait: (times: number) => { for (let i = 0; i < times; i += 1) page.waiting.splice(0).forEach(run => run()); },
      querySelector: (css: string) => all.find(item => item.at === css) ?? null, querySelectorAll: (css: string) => all.filter(item => css.slice(6, -1) in item.dataset) };
    const go = (was: View, is: View, key: boolean, inSheet = false) => settle(page as unknown as Document, landing(was, is), follows(was, is, key, inSheet), run => { page.waiting.push(run); });
    return { page, go };
  };
  for (const key of [true, false]) {
    const { page, go } = stand(), onMap = page.put('g', 'map', { spot: 'line:seal-roof-2/v1' }), title = page.put('H2', '.dm-detail > h2');
    onMap.focus(); go(HOME, picked, key);
    assert.equal(page.activeElement, key ? title : onMap, key ? 'Enter on a line' : 'a click on a line');
    if (!key) {
      go(picked, { ...picked, picked: { ...line } }, false);
      assert.equal(page.activeElement, onMap, 'a click on it again');
      go(picked, { ...picked, picked: { ...line } }, true);
      assert.equal(page.activeElement, title, 'Enter on a line that was clicked before');
    }
    page.activeElement = page.body; go(picked, HOME, key);
    assert.equal(page.activeElement, onMap, 'closing the panel');
  }
  const sheet = stand(), close = sheet.page.put('BUTTON', 'close'), opener = sheet.page.put('BUTTON', 'sheet', { focus: 'page:防水层' });
  close.focus(); sheet.go(reading, picked, false, true);
  assert.equal(sheet.page.activeElement, opener, 'the sheet that came back focused its close button; the one that was used gets it');
  const card = stand(), shut = card.page.put('BUTTON', 'close'), heading = card.page.put('H2', '.dm-detail > h2'); card.page.put('BUTTON', 'sheet', { focus: 'page:防水层' });
  shut.focus(); card.go(reading, { ...HOME, picked: { ...line } }, false, true);
  assert.equal(card.page.activeElement, heading, 'a line seen on the map from a page starts at the title of its card');
  const bar = stand(), tab = bar.page.put('BUTTON', 'bar'); bar.page.put('BUTTON', 'row', { focus: 'page:防水层' });
  tab.focus(); bar.go(reading, { ...HOME, list: 'pages' }, true);
  assert.equal(bar.page.activeElement, tab, 'going somewhere else from the bar leaves the focus on the bar');
  const slider = stand(), day = slider.page.put('INPUT', 'day'); slider.page.put('g', 'map', { spot: 'line:seal-roof-2/v1' });
  day.focus(); slider.go(picked, { ...HOME, at: '2025-06-05' }, true);
  assert.equal(slider.page.activeElement, day, 'moving through the days with the arrow keys keeps the slider');
  const slow = stand(), marked = slow.page.put('BUTTON', '.dm-page-body [aria-pressed="true"]');
  slow.go({ ...reading, open: [...reading.open, { kind: 'source', id: 'x/v1', said: null }] }, reading, false); slow.page.wait(3);
  assert.equal(slow.page.activeElement, slow.page.body, 'the button may still be on its way');
  slow.page.wait(12); assert.equal(slow.page.activeElement, marked);
  assert.deepEqual([byKey({ type: 'keydown' }, false), byKey({ type: 'click', detail: 0 }, true), byKey({ type: 'click', detail: 0 }, false), byKey({ type: 'pointerdown', detail: 0 }, true), byKey({ type: 'click', detail: 1 }, false)], [true, true, true, false, false]);
});

/** The marked elements of drawn markup, enough of a page to look a place up in. Like a browser, it refuses a selector it cannot read. */
function pageFrom(markup: string): Parameters<typeof find>[0] {
  const plain = (text: string) => text.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const marked = (name: 'spot' | 'focus') => [...markup.matchAll(new RegExp(`data-${name}="([^"]*)"`, 'g'))].map(match => ({ dataset: { [name]: plain(match[1]) } }));
  const all = (selector: string) => { assert.match(selector, /^\[data-(spot|focus)\]$/, `a name in the selector: ${selector}`); return marked(selector.slice(6, -1) as 'spot' | 'focus'); };
  return { querySelectorAll: all, querySelector: (selector: string) => all(selector)[0] ?? null } as unknown as Parameters<typeof find>[0];
}

test('a name with quotes, slashes, brackets or a line break still finds its way back', () => {
  for (const name of ['"北楼"工程', "it's", '甲\\乙', '露台[二]', '第一行\n第二行', '东~西', 'a"] , [x="', '百分之 50% & <b>']) {
    const old = 'page:种菜的人', id = `name:${name}`, swap = (value: string) => value === old ? id : value;
    const odd = { ...now, nodes: now.nodes.map(node => node.id === old ? { ...node, id, name, pageRef: null } : node), edges: now.edges.map(edge => ({ ...edge, from: swap(edge.from), to: swap(edge.to) })), loops: now.loops.map(loop => loop.map(swap)) }, torn = { ...sample, data: { ...home, now: odd } };
    const node: View = { ...HOME, picked: { kind: 'node', id } }, further: View = { ...HOME, trail: [id] };
    for (const view of [node, further]) assert.deepEqual(readView(writeView(view)), view, `${name} in the address`);
    const closed = landing(node, HOME), back = landing(further, HOME);
    assert.equal(find(pageFrom(draw({}, true, torn)), closed[0])?.dataset.spot, `node:${id}`, `${name} on the map`);
    assert.equal(find(pageFrom(draw({}, false, torn)), back[0])?.dataset.focus, `further:${id}`, `${name} on the phone`);
    for (const place of [...closed, ...back] satisfies Place[]) if ('css' in place) assert.ok(!place.css.includes(name), 'no name in a selector');
  }
});

test('an address in another spelling is put right in place, and back still leads out', () => {
  // The browser's history: back gives the view the address says, and the page then does what nextStep tells it.
  const visit = (address: string) => {
    const entries = ['elsewhere', address]; let index = 1, view = readView(address);
    const settle = () => { const next = nextStep(view, false, entries[index]); if (next?.how === 'replace') entries[index] = next.hash; else if (next) { entries.splice(index + 1); entries.push(next.hash); index += 1; } };
    settle();
    return { entries, go: (change: Partial<View>) => { view = { ...view, ...change }; settle(); }, back: () => { index -= 1; if (index > 0) { view = readView(entries[index]); settle(); } return entries[index]; } };
  };
  for (const address of ['#line=seal-roof-2/v1', '#node=page:种菜的人', '#at=2025-06-05&line=', '#list=pages&by=name&unknown=1', '#list=nowhere', '#']) {
    const tab = visit(address), clean = writeView(readView(address));
    assert.deepEqual(tab.entries, ['elsewhere', clean], address);
    tab.go({ open: [{ kind: 'page', id: '防水层', said: null }] });
    assert.equal(tab.entries.length, 3, 'a new view is one step');
    assert.equal(tab.back(), clean);
    assert.equal(tab.back(), 'elsewhere', `${address}: twice back is out`);
  }
  assert.deepEqual(nextStep({ ...HOME, at: '2025-06-05' }, true, '#line=seal-roof-2/v1'), null, 'nothing is written while dragging');
});

test('only the claims this topic counts as under review are listed', () => {
  for (const { data } of [demo, ...samples]) assert.equal(underReview(data).length, data.now.underReview);
  const other = sureClaim(home, { id: 'birds-harvest', version: 'v1' }), end = (name: string) => ({ name, pageRef: null }), stray = ['x1', 'x2', 'x3'].map(id => ({ ...other, id, text: `别的题 ${id}`, drives: { ...other.drives!, from: end(`${id} 甲`), to: end(`${id} 乙`) } }));
  const markup = draw({ picked: { kind: 'review' } }, true, { ...sample, data: { ...home, claims: [...home.claims, ...stray] } });
  assert.match(markup, /<h2>1 条在重看，先没画<\/h2>[\s\S]*鸟来得勤，收成就少一点。/);
  assert.doesNotMatch(markup, /别的题/);
});

test('an answer that did not come is not called missing', () => {
  const markup = draw({ list: 'questions' }, true, { ...sample, data: { ...home, claims: home.claims.filter(claim => claim.text !== '新报名的，防水要排到明年春天。') } });
  const row = markup.slice(markup.indexOf('<strong>防水要排到什么时候？'));
  assert.match(row.slice(0, row.indexOf('</li>')), /答案没读到/);
  assert.doesNotMatch(row.slice(0, row.indexOf('</li>')), /还没有答案/);
});

test('the headline says what weighs most and what holds that back, and a day without a cause says so', () => {
  assert.deepEqual(verdict(now), ['影响最大的是能用的屋顶。', '它眼下被防水层和楼顶的水拦着。']);
  const topic = topicOf(now), bare = { ...now, nodes: now.nodes.filter(node => node.id === topic.id), edges: [], loops: [] };
  assert.deepEqual(verdict(bare), []);
  assert.equal(verdictThen(bare, now), '那时还没看到谁在影响它，现在看影响最大的是能用的屋顶。');
  assert.equal(verdictThen(now, bare), '那时以为影响最大的是能用的屋顶，现在不算了。');
  assert.equal(verdictThen(now, now), '影响最大的，那时候就是能用的屋顶。');
  for (const text of [draw(), draw({}, false)]) assert.doesNotMatch(text, /推得最重|直接推它的/);
});

test('the headline names each thing once, and counts them when there are more than three', () => {
  const topic = topicOf(now), base = now.edges[0], thing = now.nodes.find(node => node.kind === 'thing')!;
  /** Two lines from every cause to the topic, and `held` more things holding the first one back. */
  const crowd = (causes: number, held: number, prefix = '', first = 1): DriverMap => {
    const node = (id: string, layer: number) => ({ ...thing, id: `${prefix}${id}`, name: `第 ${id} 样`, pageRef: null, layer: layer as 1 }), ids = Array.from({ length: causes }, (_, i) => String(i + first)), holds = Array.from({ length: held }, (_, i) => String(i + 11));
    const edge = (from: string, to: string, direction: 'pushes' | 'holds_back', i: number) => ({ ...base, claim: { id: `c${from}-${i}`, version: 'v1' }, from: `${prefix}${from}`, to, direction, weight: 3 as const });
    return { ...now, nodes: [topic, ...ids.map(id => node(id, 1)), ...holds.map(id => node(id, 2))], edges: [...ids.flatMap(id => [edge(id, topic.id, 'pushes', 0), edge(id, topic.id, 'pushes', 1)]), ...holds.flatMap((id, i) => [edge(id, `${prefix}1`, 'holds_back', i), edge(id, `${prefix}1`, 'holds_back', i + 50)])], loops: [] };
  };
  assert.deepEqual(verdict(crowd(1, 1)), ['影响最大的是第 1 样。', '它眼下被第 11 样拦着。']);
  assert.deepEqual(verdict(crowd(3, 2)), ['影响最大的是第 1 样、第 2 样和第 3 样。', '第 1 样眼下被第 11 样和第 12 样拦着。']);
  assert.deepEqual(verdict(crowd(6, 2)), ['影响最大的有 6 样。'], 'what holds them back is only said for three or fewer');
  assert.deepEqual(verdict(crowd(1, 4)), ['影响最大的是第 1 样。', '它眼下被 4 样拦着。']);
  assert.equal(verdictThen(crowd(6, 0), crowd(1, 0)), '那时以为影响最大的有 6 样，现在看是第 1 样。');
  assert.equal(verdictThen(crowd(2, 0), crowd(5, 0)), '那时以为影响最大的是第 1 样和第 2 样，现在看有 5 样。');
  assert.equal(verdictThen(crowd(6, 0), crowd(6, 0, 'page:')), '影响最大的，那时候就有这 6 样。', 'the same things, though they have pages by now');
  // Six and six, but not the same six.
  assert.equal(verdictThen(crowd(6, 0), crowd(6, 0, '', 3)), '影响最大的，那时有 6 样，其中 2 样现在不算了，又多了 2 样。');
  assert.equal(verdictThen(crowd(6, 0), crowd(4, 0)), '影响最大的，那时有 6 样，其中 2 样现在不算了。');
  assert.equal(verdictThen(crowd(4, 0), crowd(6, 0)), '影响最大的，那时有 4 样，现在又多了 2 样。');
  assert.equal(verdictThen(crowd(4, 0), crowd(5, 0, '', 5)), '影响最大的，那时有 4 样，现在都不算了，又多了 5 样。');
  // The rows below still name every line.
  const many = crowd(6, 0), markup = asideOf(draw({}, true, { ...sample, data: { ...home, now: many } }));
  assert.match(markup, /影响最大的有 6 样。/);
  assert.equal(markup.match(/<strong>第 \d 样<\/strong>/g)?.length, 12);
});

test('on the phone the first screen shows where nobody has looked, and the legend is one tap away', () => {
  const markup = draw({}, false), first = markup.slice(0, markup.indexOf('dm-lane-card'));
  assert.match(first, /没人查过/);
  assert.match(first, /<button[^>]*>图例<\/button>/);
  assert.ok(wayTo(now, now.nodes.find(node => node.kind === 'unknown')!.near!).length > 0);
  assert.match(markup, /后面有没人查过的/);
});

test('looking back, the count of calls is put away and the legend names a pull that is not yet confirmed', () => {
  assert.match(draw(), /今天调了/);
  assert.doesNotMatch(draw({ at: '2025-06-05' }), /今天调了/);
  const loose = { ...now, edges: [...now.edges, { ...now.edges[0], claim: { id: 'loose', version: 'v1' }, direction: 'moves_together' as const, solid: false }] };
  assert.match(draw({}, true, { ...sample, data: { ...home, now: loose } }), /一起动，还没坐实/);
  assert.doesNotMatch(draw(), /一起动，还没坐实/);
});

test('text is dark and never small: no grey or yellow lines of explanation', () => {
  const css = readFileSync(new URL('../src/driver-map/driver-map.css', import.meta.url), 'utf8'), names = Object.fromEntries([...css.matchAll(/(--dm-[\w-]+):\s*(#[0-9a-f]{3,6})/gi)].map(match => [match[1], match[2]]));
  const colours = new Set([...css.matchAll(/(?<![-\w])color:\s*([^;}]+)/g)].map(match => match[1].trim()).filter(value => value !== 'inherit').map(value => value.replace(/var\((--dm-[\w-]+)\)/, (_, name: string) => names[name] ?? name).toLowerCase()));
  const bright = (hex: string) => { const full = hex.length === 4 ? [...hex.slice(1)].map(digit => digit + digit).join('') : hex.slice(1), part = (i: number) => { const value = parseInt(full.slice(i, i + 2), 16) / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; }; return 0.2126 * part(0) + 0.7152 * part(2) + 0.0722 * part(4); };
  for (const colour of colours) { assert.match(colour, /^#([0-9a-f]{3}|[0-9a-f]{6})$/, colour); const ratio = 1.05 / (bright(colour) + 0.05); assert.ok(ratio >= 5 || ratio < 1.1, `${colour} on white is ${ratio.toFixed(1)}`); }
  for (const [, size] of css.matchAll(/font-size:\s*([\d.]+)px/g)) assert.ok(Number(size) >= 14, `${size}px`);
});
