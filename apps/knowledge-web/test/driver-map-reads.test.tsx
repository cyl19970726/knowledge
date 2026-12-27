// How the home page reads its library: over HTTP from a played service, with ports that are slow, broken, empty or not there.
import type { DriverMap, Question } from '@commerce/knowledge-contracts/v2';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { accessFrom, wantedIn } from '../src/driver-map/access.ts';
import { demoLibrary } from '../src/driver-map/demo.ts';
import { DriverMapHome } from '../src/driver-map/DriverMapHome.tsx';
import { Entry } from '../src/driver-map/Entry.tsx';
import { byKey, follows, landing, MADE_BY, settle } from '../src/driver-map/focus.ts';
import { homeOf } from '../src/driver-map/home.ts';
import { lineId } from '../src/driver-map/layout.ts';
import { NotRead, whyOf, type Library } from '../src/driver-map/library.ts';
import { HOME, readView, writeView, type View } from '../src/driver-map/picked.ts';
import { readHome, readsOf } from '../src/driver-map/reads.ts';
import { serviceLibrary } from '../src/driver-map/service.ts';
import { claimsOn } from '../src/driver-map/things.ts';
import type { Reads } from '../src/driver-map/types.ts';
import { topicOf } from '../src/driver-map/words.ts';
import { ACCESS, closed, refuse, reply, service, type Instead } from './driver-map-samples/service.ts';

const demo = demoLibrary(), first = await readHome(demo, null), now = first.now!, SIZE = { width: 1030, height: 610 };
type Played = NonNullable<Parameters<typeof service>[1]>;
const over = (instead: Played = {}, library: Library = demo) => { const { send, asked } = service(library, instead); return { library: serviceLibrary(ACCESS, { send }), asked }; };
const never: Instead = () => new Promise<Response>(() => {});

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
  const draw = () => renderToStaticMarkup(<DriverMapHome {...{ home, wide }} {...reads} initial={{ ...HOME, ...view }} mapSize={SIZE} />);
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
  assert.match(main(nothing.markup), /role="status">还没有题<\/p>/);
  const asked = over({}, { ...empty, questions: async () => [{ ...topic, pageRef: null }] }).library;
  assert.match((await settled(asked)).markup, /还没有圈[\s\S]*还没看到谁在影响它。/);
  assert.match(main((await settled(asked, { list: 'pages' })).markup), /role="status">还没有页<\/p>/);
  assert.match(main((await settled(asked, { list: 'sources' })).markup), /role="status">还没有原件<\/p>/);
  for (const list of [null, 'pages', 'sources'] as const) assert.doesNotMatch((await settled(asked, { list })).markup, /再读一次|没读到|正在读/);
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
  // Everything drawn on a line of the map is found under both of its ends.
  for (const edge of now.edges) for (const id of [edge.from, edge.to]) if (id !== topicOf(now).id) assert.ok(claimsOn(first, first.claims, id).some(item => lineId({ claim: item }) === lineId(edge)), id);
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

test('a list is followed to its end, and an answer about something else is not taken', async () => {
  const { library, asked } = over();
  assert.equal((await library.claims({})).length, first.claims.length);
  assert.ok(asked.length > 1 && asked[1]!.body.cursor);
  const failed = (error: unknown) => whyOf(error) === 'failed';
  await assert.rejects(over({ claims: () => reply({ claims: [], nextCursor: 'same' }) }).library.claims({}), failed, 'a list that never ends');
  await assert.rejects(over({ map: () => reply(now, { projectId: 'another', spaceId: 'one' }) }).library.map({ questionId: now.question.id }), failed, 'another space');
  await assert.rejects(over({ map: () => reply({ ...now, nodes: 'none' }) }).library.map({ questionId: now.question.id }), failed, 'out of shape');
  await assert.rejects(serviceLibrary(ACCESS, { send: (_, init) => new Promise((_, no) => init!.signal!.addEventListener('abort', () => no(init!.signal!.reason))), waitMs: 5 }).map({ questionId: now.question.id }), failed, 'no answer in time');
  await assert.rejects(over({ map: () => refuse(403, 'SCOPE_FORBIDDEN') }).library.map({ questionId: now.question.id }), (error: unknown) => error instanceof NotRead && error.why === 'refused' && !error.message.includes(ACCESS.token));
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
  const home = homeOf(readsOf(over({ questions: () => refuse(401, 'UNAUTHORIZED') }).library).readHome);
  await new Promise(done => setTimeout(done, 20));
  assert.equal(renderToStaticMarkup(<DriverMapHome home={home} {...readsOf(demo)} refused="另选一份" wide />), '另选一份');
});

test('the page keeps no secret and names no library: only the entry chooses one', () => {
  const folder = new URL('../src/driver-map/', import.meta.url), files = readdirSync(folder).filter(name => /\.tsx?$/.test(name));
  for (const name of files) {
    const text = readFileSync(new URL(name, folder), 'utf8').replace(/^import type .*$/gm, '');
    assert.doesNotMatch(text, /localStorage|sessionStorage|indexedDB|document\.cookie|console\./, name);
    if (name !== 'Entry.tsx') assert.doesNotMatch(text, /from '\.\/(demo|service)\.ts'/, name);
  }
});
