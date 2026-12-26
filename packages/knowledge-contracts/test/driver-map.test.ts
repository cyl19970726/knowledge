import assert from 'node:assert/strict';
import test from 'node:test';
import { ClaimSchema, DriverMapSchema, MAP_MAX_NODES, PageSchema, buildDriverMap, driveIsBacked, type Claim, type DriverMapInput, type Endpoint, type Question } from '../src/v2/index.js';
import { DEMO_SCOPE, createDemo } from '../src/v2/demo.js';

const demo = createDemo();
const uuid = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-9000-${String(index).padStart(12, '0')}`;
const template = demo.claims.find(claim => claim.kind === 'drives')!;
const named = (name: string): Endpoint => ({ name, page: null });
const paged = (name: string, page: number): Endpoint => ({ name, page: { ...DEMO_SCOPE, domain: 'knowledge', objectId: uuid(1, page), versionId: uuid(2, page), contentDigest: null } });
let serial = 0;
function drive(from: Endpoint, to: Endpoint, change: Partial<Claim> = {}, direction: 'pushes' | 'holds_back' | 'moves_together' | 'comes_before' = 'pushes', weight: 1 | 2 | 3 = 2): Claim {
  serial++;
  return { ...template, id: uuid(3, serial), version: uuid(4, serial), replaces: null, drives: { from, to, direction, weight, statedIn: template.supports[0]! }, ...change };
}
const topic: Question = { ...demo.question, page: null, about: [named('topic')] };
const build = (claims: Claim[], change: Partial<DriverMapInput> = {}) => buildDriverMap({ question: topic, claims, questions: [], asOf: demo.now, round: 1, staleBasis: 'hide', ...change });
const names = (map: ReturnType<typeof build>) => new Map(map.nodes.map(node => [node.id, node.name]));
/** Small seeded shuffle, so a failure can be repeated. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const copy = [...items]; let state = seed;
  for (let index = copy.length - 1; index > 0; index--) { state = (state * 48271) % 2147483647; const other = state % (index + 1); [copy[index], copy[other]] = [copy[other]!, copy[index]!]; }
  return copy;
}

test('the synthetic home map has the layers, lines, loop and changes it was designed with', () => {
  const { map } = demo, name = names(map);
  const layer = (at: number) => map.nodes.filter(node => node.layer === at).map(node => node.name).sort();
  assert.deepEqual(layer(0), ['AI 产业往哪走']);
  assert.deepEqual(layer(1), ['两国竞争', '模型技术', '用的人', '算力'].sort());
  assert.deepEqual(layer(2), ['HBM', '中国对美国的经营', '出口管制', '开源', '投的钱', '电'].sort());
  assert.deepEqual(layer(3), ['一位芯片公司老板最近的动向', '是什么在决定明年投多少钱？'].sort());
  assert.equal(map.edges.length, 14); assert.equal(map.hidden, 0);
  assert.deepEqual(map.loops.map(loop => loop.map(id => name.get(id))), [['算力', '模型技术', '用的人', '投的钱']]);
  assert.deepEqual(map.edges.filter(edge => edge.changed).map(edge => name.get(edge.from)).sort(), ['HBM', '电'].sort());
  assert.deepEqual(map.edges.filter(edge => !edge.solid).map(edge => name.get(edge.from)), ['一位芯片公司老板最近的动向']);
  const gap = map.nodes.find(node => node.kind === 'unknown')!;
  assert.equal(name.get(gap.near!), '投的钱');
  assert.equal(map.edges.some(edge => edge.from === gap.id || edge.to === gap.id), false, 'no line without a passage behind it');
});

test('the same claims give the same map, byte for byte, in any order', () => {
  const input = { question: demo.question, asOf: demo.now, round: 2, staleBasis: 'hide' as const };
  const before = { claims: demo.claimsBefore, questions: demo.questions };
  const expected = JSON.stringify(buildDriverMap({ ...input, claims: demo.claims, questions: demo.questions, previous: before }));
  for (let seed = 1; seed <= 50; seed++) assert.equal(JSON.stringify(buildDriverMap({ ...input, claims: shuffled(demo.claims, seed), questions: shuffled(demo.questions, seed),
    previous: { claims: shuffled(before.claims, seed), questions: shuffled(before.questions, seed) } })), expected);
  const crowd = Array.from({ length: 60 }, (_, index) => drive(named(`n${index % 30}`), named(index % 4 ? `n${(index * 7) % 30}` : 'topic'), {}, 'pushes', (index % 3 + 1) as 1 | 2 | 3))
    .filter(claim => claim.drives!.from.name !== claim.drives!.to.name);
  const crowded = JSON.stringify(build(crowd));
  for (let seed = 1; seed <= 50; seed++) assert.equal(JSON.stringify(build(shuffled(crowd, seed))), crowded);
});

test('a crowded map keeps fourteen connected nodes, the strongest and nearest first, and counts the rest', () => {
  const near = Array.from({ length: 20 }, (_, index) => drive(named(`near${index}`), named('topic'), {}, 'pushes', index < 5 ? 3 : 1));
  const far = drive(named('far'), named('near19'), {}, 'pushes', 3);
  const map = build([...near, far]), name = names(map);
  assert.equal(map.nodes.length, MAP_MAX_NODES);
  assert.equal(map.hidden, 21 - (MAP_MAX_NODES - 1));
  for (let index = 0; index < 5; index++) assert.ok([...name.values()].includes(`near${index}`));
  for (const node of map.nodes) if (node.layer > 0) assert.ok(map.edges.some(edge => edge.from === node.id), `${node.name} is attached`);
  assert.equal([...name.values()].includes('far') && ![...name.values()].includes('near19'), false);
});

test('a node sits at its shortest distance, and anything past the third layer is only counted', () => {
  const chain = ['a', 'b', 'c', 'd'].map((from, index, all) => drive(named(from), named(index ? all[index - 1]! : 'topic')));
  const map = build([...chain, drive(named('c'), named('a'))]);
  assert.deepEqual(map.nodes.map(node => [node.name, node.layer]), [[topic.text, 0], ['a', 1], ['b', 2], ['c', 2], ['d', 3]]);
  const longer = build([...chain]);
  assert.deepEqual(longer.nodes.map(node => node.name), [topic.text, 'a', 'b', 'c']);
  assert.equal(longer.hidden, 1);
  assert.equal(build([drive(named('topic'), named('effect'))]).nodes.length, 1, 'what the topic drives is not a driver');
});

test('no supporting passage, no line; and a claim that fell is not drawn', () => {
  const a = named('a'), to = named('topic');
  assert.equal(build([drive(a, to, { supports: [] })]).edges.length, 0);
  for (const state of ['replaced', 'withdrawn', 'came_false'] as const) assert.equal(build([drive(a, to, { state })]).edges.length, 0);
  assert.equal(build([drive(a, to, { state: 'contested' })]).edges.length, 1);
});

test('a claim that needs another look is hidden by default and only dashed when the space says so', () => {
  const claim = drive(named('a'), named('topic'), { state: 'needs_review', confidence: 'high' });
  assert.equal(build([claim]).edges.length, 0);
  const marked = build([claim], { staleBasis: 'mark' });
  assert.equal(marked.edges.length, 1); assert.equal(marked.edges[0]!.solid, false);
});

test('loops are pushes only, shortest first, at most three, and a long ring ends', () => {
  const ring = (ids: string[], direction: 'pushes' | 'holds_back' | 'comes_before' = 'pushes') => ids.map((id, index) => drive(named(id), named(ids[(index + 1) % ids.length]!), {}, direction));
  const into = drive(named('a'), named('topic'));
  const loops = (claims: Claim[]) => { const map = build(claims), name = names(map); return map.loops.map(loop => loop.map(id => name.get(id))); };
  assert.deepEqual(loops([into, ...ring(['a', 'b', 'c']), ...ring(['a', 'd'])]), [['a', 'd'], ['a', 'b', 'c']]);
  assert.deepEqual(loops([into, ...ring(['a', 'b'], 'holds_back')]), []);
  assert.deepEqual(loops([into, ...ring(['a', 'b'], 'comes_before')]), [], 'order in time is not a cause');
  assert.equal(loops([into, ...ring(['a', 'b']), ...ring(['a', 'c']), ...ring(['a', 'd']), ...ring(['a', 'e'])]).length, 3);
  assert.deepEqual(loops([into, ...ring(Array.from({ length: 400 }, (_, index) => index ? `x${index}` : 'a'))]), [], 'a ring that does not fit is not shown as one');
});

test('a bare name is the page of that name, unless two pages share it', () => {
  const one = build([drive(paged('Power', 1), named('topic')), drive(named(' power '), named('topic'))]);
  assert.equal(one.nodes.length, 2); assert.equal(one.edges.length, 2);
  assert.equal(one.nodes[1]!.pageRef?.objectId, uuid(1, 1));
  assert.equal(build([drive(named('\uFDFA'.repeat(300)), named('topic'))]).nodes.length, 2, 'a name that grows when normalized still fits');
  assert.equal(build([drive(paged('Power', 1), named('topic')), drive(paged('power', 2), named('topic')), drive(named('power'), named('topic'))]).nodes.length, 4);
});

test('things that move together are joined whichever way round they were written', () => {
  const base = drive(named('a'), named('topic'));
  for (const claim of [drive(named('a'), named('b'), {}, 'moves_together'), drive(named('b'), named('a'), {}, 'moves_together')])
    assert.deepEqual(build([base, claim]).nodes.map(node => [node.name, node.layer]), [[topic.text, 0], ['a', 1], ['b', 2]]);
});

test('only gaps nobody has answered hang on the map, next to something that is shown', () => {
  const claims = [drive(named('a'), named('topic'))];
  const gap = (change: Partial<Question>): Question => ({ ...demo.questions[1]!, about: [named('a')], ...change });
  assert.equal(build(claims, { questions: [gap({})] }).nodes.filter(node => node.kind === 'unknown').length, 1);
  for (const change of [{ state: 'answered' }, { state: 'parked' }, { from: 'disputed' }, { about: [named('elsewhere')] }] as Partial<Question>[])
    assert.equal(build(claims, { questions: [gap(change)] }).nodes.some(node => node.kind === 'unknown'), false);
});

test('a claim that drops from two sources to one after publishing still reads, and so do its page and the map', () => {
  const drives = new Map(demo.claims.filter(claim => claim.kind === 'drives').map(claim => [claim.id, claim]));
  const page = demo.pages.find(item => item.sentences.some(sentence => drives.has(sentence.claim?.id ?? '')))!;
  const sentence = page.sentences.find(item => drives.has(item.claim?.id ?? ''))!, base = drives.get(sentence.claim!.id)!;
  const published: Claim = { ...base, drives: { ...base.drives!, direction: 'pushes', statedIn: null }, independent: 2 };
  const dropped: Claim = { ...published, independent: 1, confidence: 'low', state: 'needs_review' };
  assert.deepEqual([driveIsBacked(published, 2), driveIsBacked(dropped, 1)], [true, false], 'the gate would not let it in today');
  ClaimSchema.parse(dropped);
  PageSchema.parse({ ...page, needsReview: [sentence.id] });
  const claims = demo.claims.map(claim => claim.id === dropped.id ? dropped : claim);
  const lines = (staleBasis: 'hide' | 'mark') => DriverMapSchema.parse(buildDriverMap({ question: demo.question, claims, questions: demo.questions, asOf: demo.now, round: 2, staleBasis })).edges.filter(edge => edge.claim.id === dropped.id).map(edge => edge.solid);
  assert.deepEqual([lines('hide'), lines('mark')], [[], [false]]);
});
