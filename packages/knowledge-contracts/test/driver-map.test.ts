import assert from 'node:assert/strict';
import test from 'node:test';
import { ClaimSchema, DriverMapSchema, MAP_MAX_NODES, PageSchema, buildDriverMap, driveIsBacked, momentsOfChange, type Claim, type DriverMapInput, type Endpoint, type Question } from '../src/v2/index.js';
import { DEMO_SCOPE, createDemo } from '../src/v2/demo.js';

const demo = createDemo();
const uuid = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-9000-${String(index).padStart(12, '0')}`;
const last = demo.moments.at(-1)!, before = demo.moments.at(-2)!;
const template = last.claims.find(claim => claim.kind === 'drives' && claim.state === 'standing')!;
const named = (name: string): Endpoint => ({ name, pageRef: null });
const paged = (name: string, page: number): Endpoint => ({ name, pageRef: { ...DEMO_SCOPE, domain: 'knowledge', objectId: uuid(1, page), versionId: uuid(2, page), contentDigest: null } });
let serial = 0;
function drive(from: Endpoint, to: Endpoint, change: Partial<Claim> = {}, direction: 'pushes' | 'holds_back' | 'moves_together' | 'comes_before' = 'pushes', weight: 1 | 2 | 3 = 2): Claim {
  serial++;
  return { ...template, id: uuid(3, serial), version: uuid(4, serial), replaces: null, drives: { from, to, direction, weight, statedIn: [template.supports[0]!] }, ...change };
}
const topic: Question = { ...demo.question, pageRef: null, about: [named('topic')] };
const build = (claims: Claim[], change: Partial<DriverMapInput> = {}) => buildDriverMap({ question: topic, claims, questions: [], asOf: demo.now, round: 1, goBackTo: [], staleBasis: 'hide', ...change });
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
  assert.deepEqual(layer(0), ['城市屋顶菜园往哪走']);
  assert.deepEqual(layer(1), ['收成', '种菜的人', '能用的屋顶', '物业的顾虑'].sort());
  assert.deepEqual(layer(2), ['改造的钱', '共享的种植箱', '楼板承重', '漏水的官司', '防水层', '楼顶的水'].sort());
  assert.deepEqual(layer(3), ['上一轮阳台种菜热', '园艺达人的动向', '楼顶的水谁来接？'].sort());
  assert.deepEqual([map.nodes.length, map.edges.length, map.hidden, map.underReview], [14, 15, 0, 1]);
  assert.deepEqual(map.loops.map(loop => loop.map(id => name.get(id))), [['收成', '种菜的人', '改造的钱', '能用的屋顶']]);
  assert.deepEqual(map.edges.filter(edge => edge.changed).map(edge => name.get(edge.from)).sort(), ['防水层', '楼顶的水'].sort());
  assert.deepEqual(map.edges.filter(edge => !edge.solid).map(edge => name.get(edge.from)).sort(), ['上一轮阳台种菜热', '园艺达人的动向'].sort());
  assert.deepEqual(map.nodes.filter(node => node.changed).map(node => node.name).sort(), ['楼顶的水', '楼顶的水谁来接？'].sort());
  const gap = map.nodes.find(node => node.kind === 'unknown')!;
  assert.equal(name.get(gap.near!), '楼顶的水');
  assert.equal(map.edges.some(edge => edge.from === gap.id || edge.to === gap.id), false, 'no line without a passage behind it');
});

test('the demo can be read as it was at each of its four moments', () => {
  assert.deepEqual(demo.moments.map(({ map }) => [map.round, map.nodes.length, map.edges.length, map.loops.length, map.underReview]), [[1, 6, 6, 0, 0], [2, 8, 9, 0, 0], [3, 13, 15, 1, 0], [4, 14, 15, 1, 1]]);
  assert.deepEqual(demo.moments.map(({ map }) => map.goBackTo.map(moment => moment.round)), [[1], [1, 2], [1, 2, 3], [1, 2, 3, 4]]);
  assert.deepEqual(demo.map, last.map);
  assert.deepEqual(demo.map.goBackTo.map(moment => moment.asOf), demo.moments.map(moment => moment.asOf));
  const inForce = new Set(demo.claims.filter(claim => claim.state !== 'replaced').map(claim => claim.version));
  assert.deepEqual(new Set(last.claims.map(claim => claim.version)), inForce);
  assert.ok(before.claims.every(claim => claim.state !== 'replaced') && before.claims.some(claim => !inForce.has(claim.version)), 'a moment shows a claim as it stood then');
});

test('the same claims give the same map, byte for byte, in any order', () => {
  const input = { question: demo.question, asOf: demo.now, round: 2, goBackTo: [], staleBasis: 'hide' as const };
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

test('claims under review are counted apart, and only those that would lead to the topic', () => {
  const again = { state: 'needs_review' } as const, a = drive(named('a'), named('topic'));
  const claims = [a, drive(named('b'), named('a'), again), drive(named('c'), named('b'), again), drive(named('a'), named('d'), again, 'moves_together'), drive(named('x'), named('y'), again), drive(named('topic'), named('effect'), again)];
  const map = build(claims);
  assert.deepEqual([map.nodes.length, map.hidden, map.underReview], [2, 0, 3]);
  assert.equal(build(claims, { staleBasis: 'mark' }).underReview, 0, 'they are drawn');
  assert.equal(build([a]).underReview, 0);
  const paired = build([drive(named('power'), named('topic')), drive(paged('Power', 1), named('topic')), drive(paged('power', 2), named('a'), again)]);
  assert.equal(paired.nodes.length, 2, 'a page only they mention does not split a thing in two');
});

test('the round before marks what is new and never changes what is drawn', () => {
  const claims = [drive(paged('Power', 1), named('topic')), drive(named('power'), named('topic')), drive(named('soil'), named('topic'))];
  const now = build(claims), withPast = (past: Claim[]) => build(claims, { previous: { claims: past, questions: [] } });
  const past = withPast([drive(paged('power', 2), named('topic')), drive(paged('Soil', 3), named('topic'))]);
  const plain = (map: typeof now) => ({ ...map, nodes: map.nodes.map(node => ({ ...node, changed: false })), edges: map.edges.map(edge => ({ ...edge, changed: false })) });
  assert.equal(now.nodes.length, 3); assert.deepEqual(plain(past), plain(now));
  const isNew = (map: typeof now) => map.nodes.filter(node => node.changed).map(node => node.name);
  assert.deepEqual(isNew(past), ['Power'], 'another page of that name is another thing; losing its page makes nothing new');
  assert.deepEqual(isNew(withPast([drive(named('power'), named('topic')), drive(named('soil'), named('topic'))])), [], 'nor does gaining one');
});

test('one can go back to the moments at which the map looked different, and to no other', () => {
  const a = drive(named('a'), named('topic')), b = drive(named('b'), named('topic'));
  const at = (round: number, claims: Claim[], past: Claim[]) => build(claims, { round, asOf: `2026-11-0${round}T00:00:00Z`, previous: { claims: past, questions: [] } });
  const maps = [at(1, [a], []), at(2, [a], [a]), at(3, [a, b], [a]), at(4, [b, a], [a, b]), at(5, [{ ...a, confidence: 'low' }, b], [a, b]), at(6, [{ ...a, state: 'needs_review' }, b], [a, b])];
  assert.deepEqual(momentsOfChange(maps), [1, 3, 5, 6].map(round => ({ asOf: `2026-11-0${round}T00:00:00Z`, round })));
  const many = momentsOfChange(Array.from({ length: 1001 }, (_, round) => ({ ...maps[round % 2 ? 0 : 2]!, round })));
  assert.deepEqual([many.length, many[0]!.round, build([a], { goBackTo: many }).goBackTo.length], [1000, 1, 1000], 'the latest thousand'); assert.deepEqual(momentsOfChange([]), []);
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
  const drives = new Map(last.claims.filter(claim => claim.kind === 'drives').map(claim => [claim.id, claim]));
  const page = demo.pages.find(item => item.sentences.some(sentence => drives.has(sentence.claim?.id ?? '')))!;
  const sentence = page.sentences.find(item => drives.has(item.claim?.id ?? ''))!, base = drives.get(sentence.claim!.id)!;
  const published: Claim = { ...base, drives: { ...base.drives!, direction: 'pushes', statedIn: null }, independent: 2 };
  const dropped: Claim = { ...published, independent: 1, confidence: 'low', state: 'needs_review' };
  assert.deepEqual([driveIsBacked(published, 2), driveIsBacked(dropped, 1)], [true, false], 'the gate would not let it in today');
  ClaimSchema.parse(dropped);
  PageSchema.parse({ ...page, needsReview: [sentence.id] });
  const claims = last.claims.map(claim => claim.id === dropped.id ? dropped : claim);
  const lines = (staleBasis: 'hide' | 'mark') => DriverMapSchema.parse(buildDriverMap({ question: demo.question, claims, questions: demo.questions, asOf: demo.now, round: 2, goBackTo: [], staleBasis })).edges.filter(edge => edge.claim.id === dropped.id).map(edge => edge.solid);
  assert.deepEqual([lines('hide'), lines('mark')], [[], [false]]);
});
