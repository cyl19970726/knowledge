// How the home page reads its library: over HTTP from a played service, with ports that are slow, broken, empty or not there.
import type { DriverMap, Question, Round } from '@commerce/knowledge-contracts/v2';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { accessFrom, wantedIn } from '../src/driver-map/access.ts';
import { demoLibrary } from '../src/driver-map/demo.ts';
import { ChangesDetail } from '../src/driver-map/DetailPanel.tsx';
import { DriverMapHome } from '../src/driver-map/DriverMapHome.tsx';
import { Choose, Entry } from '../src/driver-map/Entry.tsx';
import { byKey, follows, landing, MADE_BY, settle, stay } from '../src/driver-map/focus.ts';
import { homeOf } from '../src/driver-map/home.ts';
import { lineId } from '../src/driver-map/layout.ts';
import { NotRead, whyOf, type Library } from '../src/driver-map/library.ts';
import { HOME, readView, writeView, type View } from '../src/driver-map/picked.ts';
import { Again, Rejoin, Words, type Said } from '../src/driver-map/Reader.tsx';
import { firstTopic, readHome, readsOf } from '../src/driver-map/reads.ts';
import { serviceLibrary } from '../src/driver-map/service.ts';
import { Sheet } from '../src/driver-map/Sheet.tsx';
import { claimsOn } from '../src/driver-map/things.ts';
import type { Reads } from '../src/driver-map/types.ts';
import { topicOf } from '../src/driver-map/words.ts';
import { ACCESS, closed, refuse, reply, service, type Instead } from './driver-map-samples/service.ts';

const demo = demoLibrary(), first = await readHome(demo, null), now = first.now!, SIZE = { width: 1030, height: 610 };
type Played = NonNullable<Parameters<typeof service>[1]>;
const over = (instead: Played = {}, library: Library = demo) => { const { send, asked } = service(library, instead); return { library: serviceLibrary(ACCESS, { send }), asked }; };
const never: Instead = () => new Promise<Response>(() => {});

/** What the entry adds where another connection file is a way on. */
const ask = '<button type="button">选连接文件</button>', rejoin = (it: Said) => <><Words {...it} /><button type="button">选连接文件</button></>;
/** Draws, waits for what that asked for, and draws again until nothing more is asked: what a reader ends up seeing. `waiting` keeps what was drawn on the way. */
async function settled(library: Library, view: Partial<View> = {}, wide = true) {
  const { readHome, ...rest } = readsOf(library), home = homeOf(readHome, view.topic ?? null), had = new Map<string, { result: unknown } | { error: unknown }>(), waiting: string[] = [];
  let coming: Promise<unknown>[] = [];
  const reads = Object.fromEntries(Object.entries(rest).map(([name, read]) => [name, (request: any) => {
    const key = name + JSON.stringify({ ...request, data: null }), before = had.get(key);
    if (before) { if ('error' in before) throw before.error; return before.result; }
    const got = (read as (request: unknown) => unknown)(request);
    if (got instanceof Promise) coming.push(got.then(result => had.set(key, { result }), error => had.set(key, { error })));
    return got;
  }])) as Omit<Reads, 'readHome'>;
  const draw = () => renderToStaticMarkup(<Rejoin.Provider value={rejoin}><DriverMapHome {...{ home, wide }} {...reads} initial={{ ...HOME, ...view }} mapSize={SIZE} /></Rejoin.Provider>);
  for (;;) {
    coming = home.get().state === 'reading' ? [new Promise<void>(done => { const stop = home.watch(() => { stop(); done(); }); })] : [];
    const markup = draw();
    if (!coming.length) return { markup, waiting, home, had };
    waiting.push(markup);
    await Promise.all(coming);
  }
}
const main = (markup: string) => markup.slice(markup.indexOf('<div class="dm-main"'));
/** The words of the demo: none of them may show when the service does not have them. */
const made = [...first.claims.map(claim => claim.text), ...now.nodes.filter(node => node.kind !== 'topic').map(node => node.name)];

test('over HTTP the page shows what the library holds, and the token travels in the header alone', async () => {
  const { library, asked } = over(), page = now.nodes.find(node => node.pageRef)!.pageRef!.objectId;
  for (const view of [{}, { list: 'questions' }, { list: 'pages' }, { list: 'sources' }, { open: [{ kind: 'page', id: page, said: null }] }, { at: now.goBackTo[0]!.asOf }] satisfies Partial<View>[]) {
    const [here, there] = [await settled(demo, view), await settled(library, view)];
    assert.equal(there.markup, here.markup.replace('<span class="dm-synthetic">示例，内容是编的</span>', ''), JSON.stringify(view));
    assert.doesNotMatch(there.markup, /made-up-token|没读到|正在读|undefined|NaN/);
  }
  assert.ok(asked.length > 20);
  for (const { url, init, body, port } of asked) {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer made-up-token');
    assert.ok(!url.href.includes('made-up-token') && !JSON.stringify(body).includes('made-up-token'), port);
    assert.equal(url.searchParams.get('purpose') ?? body.purpose, 'exploration_reading', port);
    assert.equal(init.redirect, 'error', 'the token is not carried on to another address');
  }
  const once = over();
  await settled(once.library, { list: 'sources' });
  const pages = once.asked.filter(({ port }) => port === 'read-page').map(({ body }) => JSON.stringify(body));
  assert.ok(pages.length > 0 && new Set(pages).size === pages.length, 'a page is read once');
});

test('while it is being read the page says so, and draws nothing below to press', async () => {
  const { library } = over({ map: never }), home = homeOf(readsOf(library).readHome);
  await new Promise(done => setTimeout(done, 20));
  assert.equal(home.get().state, 'reading', 'the questions have come, the map has not');
  for (const wide of [true, false]) {
    const markup = renderToStaticMarkup(<DriverMapHome {...{ home, wide }} {...readsOf(library)} />);
    assert.match(main(markup), /role="status">正在读题</);
    assert.doesNotMatch(main(markup), /<button|<input/);
  }
});

test('what did not come is named and can be read again, and the rest stands', async () => {
  let broken = true;
  const failing: Instead = () => broken ? refuse(500, 'INTERNAL_ERROR') : null, { library } = over({ rounds: failing, claims: failing });
  const { markup, home } = await settled(library);
  assert.match(markup, /圈和判断没读到<\/strong><button type="button" class="dm-again-read">再读一次<\/button>/);
  assert.ok(markup.includes(`data-spot="node:${topicOf(now).id}"`), 'the map is drawn');
  assert.match(markup, /判断没读到/);
  assert.doesNotMatch(markup, /这条刚变了/, 'a claim that did not come has not changed');
  broken = false;
  await home.refresh();
  assert.deepEqual((home.get() as { result: { lacks: object } }).result.lacks, {});
  // Each of the others on its own.
  assert.match(main((await settled(over({ map: () => refuse(503, 'NOT_READY') }).library)).markup), /图没读到<button[^>]*>再读一次/);
  assert.match(main((await settled(over({ questions: () => { throw new TypeError('offline'); } }).library)).markup), /题没读到<button[^>]*>再读一次/);
  assert.match(main((await settled(over({ pages: () => refuse(500, 'INTERNAL_ERROR') }).library, { list: 'pages' })).markup), /页没读到<button[^>]*>再读一次/);
  assert.match(main((await settled(over({ sources: () => refuse(500, 'INTERNAL_ERROR') }).library, { list: 'sources' })).markup), /原件没读到<button[^>]*>再读一次/);
  const line = now.edges[0]!, view = { picked: { kind: 'line', id: lineId(line) } } as const;
  assert.match(main((await settled(over({ 'read-source': () => refuse(500, 'INTERNAL_ERROR') }).library, view)).markup), /原文没读到<button[^>]*>再读一次/);
});

test('a library with nothing in it says that there is nothing yet, without a button to try again', async () => {
  const bare: DriverMap = { ...now, nodes: [topicOf(now)], edges: [], loops: [], hidden: 0, underReview: 0, goBackTo: [] }, [topic] = first.questions as [Question];
  const empty: Library = { ...demo, questions: async () => [], claims: async () => [], pages: async () => [], sources: async () => [], rounds: async () => ({ rounds: [], limits: { modelCallsPerDay: 200 } }), map: async () => bare };
  const nothing = await settled(over({}, empty).library);
  assert.ok(main(nothing.markup).includes(`role="status">还没有题${ask}</p>`));
  const asked = over({}, { ...empty, questions: async () => [{ ...topic, pageRef: null }] }).library;
  assert.match((await settled(asked)).markup, /还没有圈[\s\S]*还没看到谁在影响它。/);
  assert.match(main((await settled(asked, { list: 'pages' })).markup), /role="status">还没有页<\/p>/);
  assert.match(main((await settled(asked, { list: 'sources' })).markup), /role="status">还没有原件<\/p>/);
  for (const list of [null, 'pages', 'sources'] as const) assert.doesNotMatch((await settled(asked, { list })).markup, /再读一次|没读到|正在读/);
});

test('without a topic named, the page is about what a person asked, also where the library had asked something by itself before', async () => {
  const [topic] = first.questions, own = { ...topic, id: '00000009-0000-4000-8000-000000000001', from: 'unknown' as const, lane: 'self' as const }, wrong = { ...topic, id: 'wrong', lane: 'fix' as const, wrongClaim: { id: 'c', version: 'c1' } }, reopened = { ...topic, id: 'reopened', lane: 'fix' as const }, later = { ...topic, id: 'later' }, again = { ...topic, id: 'again', cameFrom: { claim: { id: 'c', version: 'c1' }, sourceRef: topic.pageRef! } }, under = { ...topic, id: 'under', parent: topic.id };
  for (const [listed, id] of [[[own, wrong, under, topic, later], topic.id], [[own, reopened, later], 'reopened'], [[again, topic], topic.id], [[own, again], 'again'], [[own, wrong], own.id], [[under], undefined], [[], undefined]] as const) assert.equal(firstTopic([...listed])?.id, id);
  const { library } = over({}, { ...demo, questions: async () => [own, ...first.questions] });
  assert.deepEqual((await readHome(library, null)).topic, first.topic);
  assert.equal((await readHome(library, own.id)).topic.id, own.id, 'one that is named is read all the same');
});

test('a port that is not open yet is told apart, and nothing of the sample stands in for it', async () => {
  for (const shut of [closed, () => refuse(501, 'NOT_IMPLEMENTED')]) {
    const { library } = over({ map: shut, pages: shut, 'read-page': shut, sources: shut });
    assert.deepEqual((await readHome(library, null)).lacks, { map: 'closed' });
    const { markup } = await settled(library);
    assert.match(main(markup), /第 \d+ 圈[\s\S]*role="status">还没有图<\/p>/);
    for (const text of made) assert.ok(!markup.includes(text), text);
    assert.match(main((await settled(library, { list: 'pages' })).markup), /还没有页<\/p>/);
    assert.match(main((await settled(library, { list: 'sources' })).markup), /还没有原件<\/p>/);
    const questions = (await settled(library, { list: 'questions' })).markup;
    for (const question of first.questions) assert.ok(questions.includes(question.text), question.text);
    // A source opens from the claims, whatever the list of sources does.
    const cite = first.claims.find(claim => claim.replacedBy === null)!.supports[0]!, source = await settled(library, { open: [{ kind: 'source', id: `${cite.sourceRef.objectId}/${cite.sourceRef.versionId}`, said: cite.passage }] });
    assert.match(source.markup, /data-leaned="true" aria-pressed="true"/);
    assert.doesNotMatch(source.markup, /没读到/);
  }
  // With a code of the library's own, it is the thing that is not there, not the port.
  await assert.rejects(over({ 'read-page': () => refuse(404, 'NOT_FOUND') }).library.readPage({ pageId: now.nodes.find(node => node.pageRef)!.pageRef!.objectId }), (error: unknown) => whyOf(error) === 'missing');
});

test('a topic in the address of a library that opens nothing yet is not there yet, and is not a failure', async () => {
  const topic = now.question.id, shut = { questions: closed, map: closed, rounds: closed, claims: closed, pages: closed, 'read-page': closed, sources: closed, 'read-source': closed };
  const none = `role="status">还没有题${ask}</p>`, questions = () => reply({ questions: [], turnedDown: [], noWord: [], nextCursor: null });
  assert.ok(main((await settled(over(shut).library, { topic })).markup).includes(none));
  assert.ok(main((await settled(over(shut).library)).markup).includes(none));
  // It opens its questions, and has none.
  assert.ok(main((await settled(over({ ...shut, questions }).library, { topic })).markup).includes(none));
  // One of the two that could name it may still come; or it was asked for by name and is not there.
  assert.match(main((await settled(over({ ...shut, map: () => refuse(500, 'INTERNAL_ERROR') }).library, { topic })).markup), /题没读到<button[^>]*>再读一次/);
  assert.match(main((await settled(over({ ...shut, map: () => refuse(404, 'NOT_FOUND') }).library, { topic })).markup), /role="status">题找不到了<button/);
});

test('without a map, what this round changed still opens what is known of it, and what leads nowhere is no button', async () => {
  const changes = first.rounds.at(-1)!.changes, unpaged: Library = { ...demo, rounds: async request => { const { rounds, limits } = await demo.rounds(request); return { rounds: rounds.map((round): Round => ({ ...round, changes: round.changes.map(change => ({ ...change, pageRef: null })) })), limits }; } };
  assert.ok(changes.some(change => change.claim) && changes.some(change => !change.claim));
  for (const map of [closed, () => refuse(500, 'INTERNAL_ERROR')]) for (const library of [demo, unpaged]) for (const wide of [true, false]) {
    const { markup } = await settled(over({ map }, library).library, { picked: { kind: 'changes' } }, wide), panel = markup.slice(markup.indexOf(wide ? '<aside' : '<dialog'));
    assert.match(markup, /<button[^>]*class="dm-changes"[^>]*aria-pressed="true"/);
    assert.match(panel, new RegExp(`<h2>这一圈变了 ${changes.length} 处</h2>`));
    const rows = [...panel.matchAll(/<li>(<button[^>]*data-focus="(page|thing):([^"]+)"[^>]*>|<div)[\s\S]*?<\/li>/g)];
    assert.equal(rows.length, changes.length);
    for (const [index, change] of changes.entries()) {
      const [text, , kind, id] = rows[index]!;
      assert.ok(text.includes(change.text));
      if (!change.claim) { assert.equal(kind, undefined, 'a question has nowhere to go'); continue; }
      assert.equal(kind, library === demo ? 'page' : 'thing');
      const opened = (await settled(over({ map, 'read-page': closed }, library).library, { open: [{ kind: kind as 'page' | 'thing', id: id!, said: lineId({ claim: change.claim }) }] }, wide)).markup, claim = first.claims.find(item => lineId({ claim: item }) === lineId({ claim: change.claim! }))!;
      assert.match(opened, new RegExp(`aria-pressed="true"[^>]*>(?:(?!</button>)[\\s\\S])*${claim.text}`), 'it opens at the claim that changed');
    }
  }
});

test('pressing a change goes to the claim that changed, and one that no longer stands leads nowhere', () => {
  const round = first.rounds.at(-1)!, went: unknown[][] = [], go = (kind: string) => (...to: any[]) => { went.push([kind, ...to]); };
  const press = (each: typeof round, claims = first.claims) => {
    went.length = 0;
    const walk = (node: any): void => { if (Array.isArray(node)) node.forEach(walk); else if (node?.props) { node.props.onClick?.(); walk(node.props.children); } };
    walk(ChangesDetail({ data: { ...first, claims }, map: null, round: each, onPick: go('pick'), onPage: go('page'), onThing: go('thing') }));
    return went;
  };
  const changes = round.changes.filter(change => change.claim), unpaged = { ...round, changes: round.changes.map(change => ({ ...change, pageRef: null })) };
  assert.deepEqual(press(round), changes.map(change => ['page', change.pageRef, lineId({ claim: change.claim! })]));
  assert.deepEqual(press(unpaged).map(([kind, , said]) => [kind, said]), changes.map(change => ['thing', lineId({ claim: change.claim! })]));
  assert.deepEqual(press(unpaged, first.claims.map(claim => ({ ...claim, state: 'withdrawn' as const }))), []);
  assert.deepEqual(press(unpaged, []), []);
});

test('a reader who may not see a part is told that everywhere, and is not asked to try again', async () => {
  const forbid = () => refuse(403, 'CAPABILITY_FORBIDDEN'), { library } = over({ claims: forbid }), page = now.nodes.find(node => node.pageRef)!.pageRef!.objectId, line = lineId(now.edges[0]!);
  for (const wide of [true, false]) for (const view of [{}, { picked: { kind: 'line', id: line } }, { list: 'questions' }, { open: [{ kind: 'page', id: page, said: line }], raised: true }, { open: [{ kind: 'thing', id: `page:${page}`, said: null }] }] satisfies Partial<View>[]) {
    const { markup } = await settled(library, view, wide);
    assert.match(markup, /判断不给看/);
    assert.doesNotMatch(markup, /没读到|再读一次|这条刚变了|正在重读|正在读判断/, `${wide} ${JSON.stringify(view)}`);
  }
  assert.ok((await settled(library)).markup.split('判断不给看').length > now.edges.length, 'on every line, not only at the top');
  // A past day, the body of a page, and reading again.
  const day = now.goBackTo[0]!.asOf, then = (map: Instead) => settled(over({ map: asked => asked.body.asOf ? map(asked) : null }).library, { at: day });
  assert.match((await then(forbid)).markup, /role="status">这一天的图不给看<\/p>/);
  assert.match((await then(() => refuse(500, 'INTERNAL_ERROR'))).markup, /这一天的图没读到<button[^>]*>再读一次/);
  assert.match((await then(() => refuse(404, 'QUESTION_UNKNOWN'))).markup, /role="status">那时还没有这道题<\/p>/);
  // The map takes the right to the claims and to the questions. Without the first there is still the rest of the home page; without the second there is no topic to show.
  const mapless = main((await settled(over({ map: forbid, claims: forbid }).library)).markup);
  assert.match(mapless, /判断不给看[\s\S]*role="status">图不给看<\/p>/);
  assert.match(mapless, /class="dm-changes"/);
  for (const topic of [null, now.question.id]) assert.match(main((await settled(over({ map: forbid, questions: forbid }).library, { topic })).markup), /role="status">题不给看<button type="button">选连接文件<\/button><\/p>/);
  const list = (await settled(over({ 'read-page': forbid }).library, { list: 'pages' })).markup;
  assert.match(list, /这张页不给看/);
  assert.doesNotMatch(list, /没读到/);
  let shut = false;
  const { home } = await settled(over({ claims: () => shut ? forbid() : null }).library);
  shut = true;
  await assert.rejects(home.refresh(), (error: unknown) => whyOf(error) === 'refused');
});

test('while the claims are not open, a source says how many lean on it, as the list does, and that it is not known which', async () => {
  const { library } = over({ claims: closed }), lines = await demo.sources(), list = (await settled(library, { list: 'sources' })).markup;
  assert.ok(lines.some(line => line.leaningClaims > 1));
  for (const { sourceRef, leaningClaims } of lines) {
    const id = `${sourceRef.objectId}/${sourceRef.versionId}`, row = list.slice(list.indexOf(`data-focus="source:${id}"`)), said = row.match(/<span class="dm-lean">([^<]*)<\/span>/)![1]!;
    assert.equal(said, leaningClaims ? `${leaningClaims} 条判断靠它` : '没有判断靠它');
    const { markup } = await settled(library, { open: [{ kind: 'source', id, said: null }] });
    assert.match(markup, new RegExp(`class="dm-lean" role="status">${said}${leaningClaims ? `，不知道是哪${leaningClaims > 1 ? '几' : ''}条` : ''}</span>`));
    assert.doesNotMatch(markup, /还没有谁|没有话靠它|再读一次/);
  }
});

test('a token that runs out halfway: the way to hand over a new file stands where the reading stopped, and the rest stays', async () => {
  const out = () => refuse(401, 'UNAUTHORIZED'), page = now.nodes.find(node => node.pageRef)!.pageRef!.objectId;
  const opened = await settled(over({ 'read-page': out }).library, { open: [{ kind: 'page', id: page, said: null }] });
  assert.ok(opened.markup.includes(`连接过期了，这张页没读到${ask}`));
  assert.equal(opened.home.get().state, 'read');
  const passages = (await settled(over({ 'read-source': out }).library, { picked: { kind: 'line', id: lineId(now.edges[0]!) } })).markup;
  assert.ok(passages.includes(`连接过期了，原文没读到${ask}`) && passages.includes('class="dm-stage"'));
  const list = (await settled(over({ 'read-page': out }).library, { list: 'questions' })).markup;
  assert.match(list, /连接过期了，有 \d+ 张页没读到<button/);
  // The home page itself, read again after that.
  let over401 = false;
  const { library } = over({ questions: () => over401 ? out() : null, map: () => over401 ? out() : null }), { home } = await settled(library), { readHome: _, ...reads } = readsOf(library);
  over401 = true; home.open(null);
  await new Promise(done => setTimeout(done, 20));
  const again = renderToStaticMarkup(<Rejoin.Provider value={rejoin}><DriverMapHome {...{ home }} {...reads} refused="不是这一句" wide /></Rejoin.Provider>);
  assert.ok(again.includes(`连接过期了，题没读到${ask}`));
  for (const markup of [opened.markup, passages, list, again]) assert.doesNotMatch(markup, /再读一次|不给看|不是这一句/);
  assert.match(renderToStaticMarkup(<Choose wanted={{}} saved={{}} here={ACCESS.service} said="连接过期了" onLibrary={() => {}} />), /^连接过期了<button[^>]*>选连接文件<\/button>\s*<input type="file"[^>]*hidden=""/);
});

test('turning to another topic halfway: what the first one still answers never covers the second', async () => {
  const [one, two] = first.questions as [Question, Question], held = new Map<string, () => void>();
  // Both maps wait until they are let go, so they can come in the wrong order.
  const { library } = over({ map: async ({ body }) => { await new Promise<void>(go => held.set(body.questionId, go)); return reply({ ...now, question: { id: body.questionId, text: `关于 ${body.questionId}` } }); } });
  const home = homeOf(readsOf(library).readHome, one.id), seen: string[] = [], come = async (id: string) => { while (!held.has(id)) await new Promise(done => setTimeout(done, 1)); held.get(id)!(); await new Promise(done => setTimeout(done, 20)); };
  home.watch(() => { const shown = home.get(); seen.push(`${shown.topic === one.id ? 'one' : 'two'} ${shown.state === 'read' ? shown.result.topic.id === one.id ? 'one' : 'two' : shown.state}`); });
  home.open(two.id);
  await come(two.id);
  await come(one.id);
  assert.deepEqual(seen, ['two reading', 'two two']);
  // The page shows a topic only under its own address, also between turning and reading.
  const shown = renderToStaticMarkup(<DriverMapHome home={home} {...readsOf(library)} initial={{ ...HOME, topic: one.id }} wide />);
  assert.match(main(shown), /正在读题/);
  assert.equal(readView(writeView({ ...HOME, topic: two.id, list: 'pages' })).topic, two.id);
});

test('reading again keeps what is on the page when less comes than before', async () => {
  let broken = false;
  const { library } = over({ claims: () => broken ? refuse(500, 'INTERNAL_ERROR') : null }), { home } = await settled(library), before = home.get();
  broken = true;
  await assert.rejects(home.refresh());
  assert.equal(home.get(), before);
});

test('something on the map without a page opens the claims that name it and their passages, and is not made into a page', async () => {
  const node = now.nodes.find(item => item.kind === 'thing' && item.pageRef === null)!, line = now.edges.find(edge => edge.from === node.id || edge.to === node.id)!, claim = first.claims.find(item => lineId({ claim: item }) === lineId(line))!;
  assert.ok(node && claim);
  for (const wide of [true, false]) {
    const panel = (await settled(demo, { picked: { kind: 'node', id: node.id } }, wide)).markup;
    assert.ok(panel.includes(`data-focus="thing:${node.id}"`));
    const { markup, had } = await settled(over().library, { open: [{ kind: 'thing', id: node.id, said: lineId(line) }], raised: !wide }, wide);
    assert.ok(markup.includes(`<h2>${node.name}</h2>`) && markup.includes('还没有它的页') && markup.includes(claim.text));
    const passage = (await demo.readSource({ sourceRef: claim.supports[0]!.sourceRef, passages: [claim.supports[0]!.passage] })).passages[0]!;
    assert.ok(markup.includes(`“${passage.text}”`), 'the passage behind it');
    assert.doesNotMatch(markup, /概念页|主体页|写的</);
    assert.ok(![...had.keys()].some(key => key.startsWith('readPage')), 'no page is asked for');
  }
  // The same when the thing has a page and the library does not open its pages yet.
  const named = now.nodes.find(item => item.kind === 'thing' && item.pageRef)!, { markup } = await settled(over({ 'read-page': closed }).library, { open: [{ kind: 'page', id: named.pageRef!.objectId, said: null }] });
  assert.ok(markup.includes(`<h2>${named.name}</h2>`) && markup.includes('还没有它的页'));
  for (const each of claimsOn(first, first.claims.filter(item => item.state !== 'replaced'), named.id)) assert.ok(markup.includes(each.text), each.text);
  // Everything drawn on a line of the map is found under both of its ends. No claim names a place: it was said apart where the line lands.
  for (const edge of now.edges) for (const id of [edge.from, edge.to]) if (now.nodes.find(item => item.id === id)!.kind === 'thing') assert.ok(claimsOn(first, first.claims, id).some(item => lineId({ claim: item }) === lineId(edge)), id);
  assert.deepEqual(readView(writeView({ ...HOME, open: [{ kind: 'thing', id: node.id, said: lineId(line) }] })).open, [{ kind: 'thing', id: node.id, said: lineId(line) }]);
});

test('what can be pressed is drawn only once everything above it has come', async () => {
  const line = now.edges.find(edge => now.nodes.find(node => node.id === edge.from)!.pageRef)!, aside = (markup: string) => markup.slice(markup.indexOf('<aside'), markup.indexOf('</aside>'));
  const picked = await settled(over().library, { picked: { kind: 'line', id: lineId(line) } }), during = picked.waiting.filter(markup => markup.includes('正在读原文'));
  assert.ok(during.length > 0);
  for (const markup of during) assert.doesNotMatch(aside(markup), /dm-go|dm-loop-go|看原件/);
  assert.match(aside(picked.markup), /看原件[\s\S]*dm-go/);
  const list = await settled(over().library, { list: 'questions' }), loading = list.waiting.filter(markup => markup.includes('正在读小题'));
  assert.ok(loading.length > 0);
  for (const markup of loading) assert.doesNotMatch(markup, /dm-ask/);
  assert.match(list.markup, /dm-ask/);
});

test('going back with a key leaves the focus on the slider instead of pulling it to the title of the panel', () => {
  const picked: View = { ...HOME, picked: { kind: 'line', id: lineId(now.edges[0]!) } }, earlier: View = { ...HOME, at: now.goBackTo[0]!.asOf };
  // A line is picked, the slider is moved with a key, which lets go of the line, and then a key asks the browser to go back.
  const slider = { tagName: 'INPUT' }, title = { tagName: 'H2', tabIndex: 0, focus: () => { page.activeElement = title; } };
  const page: any = { body: {}, activeElement: slider, querySelector: (css: string) => css === '.dm-detail > h2' ? title : null, querySelectorAll: () => [] };
  const after = (events: { type: string; detail?: number }[]) => events.filter(event => (MADE_BY as readonly string[]).includes(event.type)).reduce((before, event) => byKey(event, before), false);
  const back = after([{ type: 'keydown' }, { type: 'popstate' }]);
  settle(page, landing(earlier, picked), follows(earlier, picked, back, false), () => {});
  assert.equal(page.activeElement, slider);
  settle(page, landing(HOME, picked), follows(HOME, picked, after([{ type: 'keydown' }]), false), () => {});
  assert.equal(page.activeElement, title, 'picking with a key still moves the focus into the panel');
});

test('reading again takes the pressed button away, and the focus stays in that part of the page', () => {
  type Fake = { name: string; isConnected: boolean; tabIndex?: number; inside: Record<string, Fake>; matches: (css: string) => boolean; querySelector: (css: string) => Fake | null; focus: () => void };
  const page: any = { body: { name: 'body' }, activeElement: null }, put = (name: string, is = '', inside: Record<string, Fake> = {}): Fake => { const it: Fake = { name, isConnected: true, inside, matches: css => css.split(', ').includes(is), querySelector: css => it.inside[css] ?? null, focus: () => { page.activeElement = it; } }; return it; };
  const waiting: (() => void)[] = [], tick = () => waiting.splice(0).forEach(run => run()), gone = (item: Fake) => { item.isConnected = false; if (page.activeElement === item) page.activeElement = page.body; };
  const press = () => { const button = put('again', 'button'), line = put('line'), part = put('part', '', {}), root = put('root'); page.activeElement = button; waiting.length = 0; stay(page, [button, line, part, root] as unknown as HTMLElement[], run => waiting.push(run), () => left); return { button, line, part, root }; };
  let left = false;
  // It is read, and comes: the words that say so, then the title of what came.
  const one = press(), title = put('title');
  tick();
  assert.equal(page.activeElement, one.button, 'nothing has moved yet');
  gone(one.button); one.line.matches = css => css === '[data-reading]'; tick();
  assert.equal(page.activeElement, one.line);
  assert.equal(one.line.tabIndex, -1);
  gone(one.line); one.part.inside = { h2: title }; tick();
  assert.equal(page.activeElement, title);
  assert.equal(waiting.length, 0, 'and that is the end of it');
  // It does not come again: the new button.
  const two = press(), anew = put('anew', 'button');
  gone(two.button); two.line.inside = { '.dm-again-read': anew }; tick();
  assert.equal(page.activeElement, anew);
  assert.equal(anew.tabIndex, undefined);
  // The whole page is drawn anew.
  const three = press(), map = put('map', '[tabindex]');
  for (const item of [three.button, three.line, three.part]) gone(item);
  three.root.inside = { '[data-spot][tabindex="0"], .dm-focus': map, button: put('nav', 'button') }; tick();
  assert.equal(page.activeElement, map);
  // The reader went elsewhere meanwhile.
  const four = press(), elsewhere = put('elsewhere');
  gone(four.button); elsewhere.focus(); four.part.inside = { h2: title }; tick();
  assert.equal(page.activeElement, elsewhere);
  assert.equal(waiting.length, 0);
  // Or pressed on nothing at all.
  const five = press();
  gone(five.button); left = true; five.part.inside = { h2: title }; tick();
  assert.equal(page.activeElement, page.body);
  assert.equal(waiting.length, 0);
  // Every such button looks after the focus, and there is no other kind.
  const had = globalThis.document, pressed: string[] = [];
  globalThis.document = { get body() { pressed.push('kept'); return null; }, activeElement: null, addEventListener() {} } as unknown as Document;
  try { Again({ onAgain: () => pressed.push('read') }).props.onClick({ currentTarget: { parentElement: null } }); } finally { globalThis.document = had; }
  assert.deepEqual(pressed, ['kept', 'read']);
  const folder = new URL('../src/driver-map/', import.meta.url);
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.tsx') && readFileSync(new URL(name, folder), 'utf8').includes('className="dm-again-read"')), ['Entry.tsx', 'Reader.tsx']);
});

test('the way out of a sheet has a row of its own under what scrolls: it never lies on the words, and stays where it is while the sheet grows', () => {
  const css = readFileSync(new URL('../src/driver-map/driver-map.css', import.meta.url), 'utf8');
  const rule = (name: string) => { const found = [...css.matchAll(/^([^{}\n]+) \{([^}]*)\}/gm)].filter(([, names]) => names!.split(', ').includes(name)); assert.equal(found.length, 1, name); return found[0]![2]!; };
  assert.match(renderToStaticMarkup(<Sheet onClose={() => {}}><p>原文</p></Sheet>), /^<dialog class="dm-sheet"[^>]*><div class="dm-sheet-foot"><button[^>]*aria-label="收起"[^>]*>(?:(?!<\/button>).)*<\/button><\/div><div class="dm-detail"><p>原文<\/p><\/div><\/dialog>$/);
  assert.match(rule('.dm-sheet'), /max-height: 82dvh; margin: auto 0 0;/, 'the foot of the sheet is the foot of the screen');
  assert.match(rule('.dm-sheet[open]'), /display: flex; flex-direction: column;/);
  // The words give way and scroll; the row does not.
  assert.match(rule('.dm-sheet .dm-detail'), /flex: 0 1 auto; min-height: 0;/);
  assert.match(rule('.dm-detail'), /overflow-y: auto;/);
  assert.match(rule('.dm-sheet-foot'), /order: 1; flex: none;/);
  assert.match(rule('.dm-sheet .dm-close'), /position: static; width: 48px; height: 48px;/);
  assert.doesNotMatch(css, /\.dm-sheet[^{]*\{[^}]*(position: (?:absolute|fixed|sticky)|margin[^:]*: [^;]*-\d)/);
});

test('while a day is read, another day can still be picked: on a phone the map runs on under the time bar, so what waits lies under the bar too', () => {
  const css = readFileSync(new URL('../src/driver-map/driver-map.css', import.meta.url), 'utf8');
  const layers = (name: string) => [...css.matchAll(/^([^{}\n]+) \{([^}]*)\}/gm)].filter(([, names]) => names!.split(', ').some(one => one.endsWith(name))).flatMap(([, , body]) => [...body!.matchAll(/z-index: (-?\d+)/g)].map(found => Number(found[1])));
  const [waits, bar] = [layers('.dm-wait'), layers('.dm-time')];
  assert.ok(waits.length > 0 && bar.length > 0);
  assert.ok(Math.max(...waits) < Math.min(...bar), `${waits} under ${bar}`);
  assert.deepEqual(layers('.dm-day'), [], 'what holds the map has no layer of its own to lift all of it over the bar');
  // The word about waiting stays on the screen, however long the map is.
  assert.match(css, /^\.dm:not\(\[data-wide\]\) \.dm-wait \{ place-items: start center; \}$/m);
  assert.match(css, /^\.dm:not\(\[data-wide\]\) \.dm-wait \.dm-kind \{ position: sticky; top: 40dvh; \}$/m);
});

test('a list is followed to its end, and an answer about something else is not taken', async () => {
  const { library, asked } = over();
  assert.equal((await library.claims({})).length, first.claims.length);
  assert.ok(asked.length > 1 && asked[1]!.body.cursor);
  const failed = (error: unknown) => whyOf(error) === 'failed';
  await assert.rejects(over({ claims: () => reply({ claims: [], nextCursor: 'same' }) }).library.claims({}), failed, 'a list that never ends');
  await assert.rejects(over({ map: () => reply(now, { projectId: 'another', spaceId: 'one' }) }).library.map({ questionId: now.question.id }), failed, 'another space');
  await assert.rejects(over({ map: () => reply({ ...now, nodes: 'none' }) }).library.map({ questionId: now.question.id }), failed, 'out of shape');
  await assert.rejects(serviceLibrary(ACCESS, { send: (_, init) => new Promise((_, no) => init!.signal!.addEventListener('abort', () => no(init!.signal!.reason))), waitMs: 5 }).map({ questionId: now.question.id }), failed, 'no answer in time');
  for (const [status, code, why] of [[401, 'UNAUTHORIZED', 'barred'], [403, 'SCOPE_FORBIDDEN', 'barred'], [403, 'CAPABILITY_FORBIDDEN', 'refused'], [404, 'QUESTION_UNKNOWN', 'missing']] as const)
    await assert.rejects(over({ map: () => refuse(status, code) }).library.map({ questionId: now.question.id }), (error: unknown) => error instanceof NotRead && error.why === why && !error.message.includes(ACCESS.token), code);
});

test('which library: the sample unless the address asks for a service, and then only with the connection file', async () => {
  const here = ACCESS.service, file = (change = {}) => JSON.stringify({ baseUrl: 'http://127.0.0.1:4311', projectId: 'p', spaceId: 's', purpose: 'reading', token: 't', ...change });
  assert.equal(wantedIn(''), null);
  assert.deepEqual(accessFrom(file(), wantedIn('?service')!, {}, here), { service: here, projectId: 'p', spaceId: 's', purpose: 'reading', token: 't' });
  assert.deepEqual(accessFrom(file({ projectId: '', purpose: '' }), wantedIn('?space=other')!, { VITE_KNOWLEDGE_PROJECT_ID: 'set' }, here), { service: here, projectId: 'set', spaceId: 'other', purpose: 'exploration_reading', token: 't' });
  assert.equal((accessFrom(file(), wantedIn('?service=http://127.0.0.1:4311')!, {}, here) as { service: string }).service, 'http://127.0.0.1:4311');
  for (const [text, search] of [['nonsense', '?service'], [file({ token: '' }), '?service'], [file({ spaceId: 3 }), '?service'], [file(), '?service=https://elsewhere.example'], [file(), '?service=javascript:0']] as const) assert.equal(typeof accessFrom(text, wantedIn(search)!, {}, here), 'string', search);
  assert.match(renderToStaticMarkup(<Entry search="?service" here={here} saved={{}} />), /还没连上知库<button[^>]*>选连接文件<\/button>/);
  // One that is not let in is asked for the file again.
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [403, 'SCOPE_FORBIDDEN']] as const) {
    const no = () => refuse(status, code), home = homeOf(readsOf(over({ questions: no, map: no, rounds: no, claims: no }).library).readHome);
    await new Promise(done => setTimeout(done, 20));
    assert.equal(renderToStaticMarkup(<DriverMapHome home={home} {...readsOf(demo)} refused="另选一份" wide />), '另选一份', code);
  }
});

test('the page keeps no secret and names no library: only the entry chooses one', () => {
  const folder = new URL('../src/driver-map/', import.meta.url), files = readdirSync(folder).filter(name => /\.tsx?$/.test(name));
  for (const name of files) {
    const text = readFileSync(new URL(name, folder), 'utf8').replace(/^import type .*$/gm, '');
    assert.doesNotMatch(text, /localStorage|sessionStorage|indexedDB|document\.cookie|console\./, name);
    if (name !== 'Entry.tsx') assert.doesNotMatch(text, /from '\.\/(demo|service)\.ts'/, name);
  }
});

test('the list of sources that could not be asked for is not taken for a library that has none', async () => {
  for (const [sources, said] of [[() => refuse(404, 'NOT_FOUND'), '原件找不到了'], [() => refuse(403, 'CAPABILITY_FORBIDDEN'), '原件不给看'], [() => { throw new TypeError('offline'); }, '原件没读到']] as const) {
    const markup = main((await settled(over({ sources }).library, { list: 'sources' })).markup);
    assert.ok(markup.includes(said), said);
    assert.doesNotMatch(markup, /还没有原件/);
  }
});
