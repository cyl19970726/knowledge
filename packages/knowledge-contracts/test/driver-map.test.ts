import assert from 'node:assert/strict';
import test from 'node:test';
import { ClaimSchema, DriverMapSchema, MAP_MAX_NODES, ONE_SPOT, PageSchema, PlacementSchema, buildDriverMap, driveIsBacked, momentsOfChange, placeKey, type Claim, type DriverMapInput, type Endpoint, type Placement, type Question } from '../src/v2/index.js';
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
  assert.deepEqual(layer(1), ['收成', '能用的屋顶', '物业的顾虑', '受访的楼'].sort());
  assert.deepEqual(layer(2), ['种菜的人', '改造的钱', '楼板承重', '漏水的官司', '防水层', '楼顶的水'].sort());
  assert.deepEqual(layer(3), ['共享的种植箱', '园艺达人的动向', '楼顶的水谁来接？'].sort());
  assert.deepEqual([map.nodes.length, map.edges.length, map.hidden, map.underReview], [14, 14, 1, 1], 'the place took the seat of what mattered least');
  assert.deepEqual(map.edges.filter(edge => edge.what).map(edge => [name.get(edge.from), name.get(edge.to), edge.what, map.nodes.find(node => node.id === edge.from)!.short]).sort(), [['种菜的人', '受访的楼', '更多楼也开起来', '种的人多了'], ['物业的顾虑', '城市屋顶菜园往哪走', '更多楼开不了', '物业怕出事']].sort());
  assert.deepEqual(map.loops.map(loop => loop.map(id => name.get(id))), [['收成', '种菜的人', '改造的钱', '能用的屋顶']]);
  assert.deepEqual(map.edges.filter(edge => edge.changed).map(edge => name.get(edge.from)).sort(), ['防水层', '楼顶的水', '种菜的人'].sort());
  assert.deepEqual(map.edges.filter(edge => !edge.solid).map(edge => name.get(edge.from)), ['园艺达人的动向']);
  assert.deepEqual(map.nodes.filter(node => node.changed).map(node => node.name).sort(), ['受访的楼', '楼顶的水', '楼顶的水谁来接？'].sort());
  const gap = map.nodes.find(node => node.kind === 'unknown')!;
  assert.equal(name.get(gap.near!), '楼顶的水');
  assert.equal(map.edges.some(edge => edge.from === gap.id || edge.to === gap.id), false, 'no line without a passage behind it');
});

test('the demo can be read as it was at each of its four moments', () => {
  assert.deepEqual(demo.moments.map(({ map }) => [map.round, map.nodes.length, map.edges.length, map.loops.length, map.underReview]), [[1, 6, 6, 0, 0], [2, 8, 9, 0, 0], [3, 13, 15, 1, 0], [4, 14, 14, 1, 1]]);
  assert.deepEqual(demo.moments.map(({ map }) => map.goBackTo.map(moment => moment.round)), [[1], [1, 2], [1, 2, 3], [1, 2, 3, 4]]);
  assert.deepEqual(demo.map, last.map);
  assert.deepEqual(demo.map.goBackTo.map(moment => moment.asOf), demo.moments.map(moment => moment.asOf));
  const inForce = new Set(demo.claims.filter(claim => claim.state !== 'replaced').map(claim => claim.version));
  assert.deepEqual(new Set(last.claims.map(claim => claim.version)), inForce);
  assert.ok(before.claims.every(claim => claim.state !== 'replaced') && before.claims.some(claim => !inForce.has(claim.version)), 'a moment shows a claim as it stood then');
});

test('the same claims give the same map, byte for byte, in any order', () => {
  const input = { question: demo.question, asOf: demo.now, round: 2, goBackTo: [], staleBasis: 'hide' as const };
  const expected = JSON.stringify(buildDriverMap({ ...input, claims: demo.claims, placements: last.placements, questions: demo.questions, previous: before }));
  for (let seed = 1; seed <= 50; seed++) assert.equal(JSON.stringify(buildDriverMap({ ...input, claims: shuffled(demo.claims, seed), placements: shuffled(last.placements, seed), questions: shuffled(demo.questions, seed),
    previous: { claims: shuffled(before.claims, seed), placements: shuffled(before.placements, seed), questions: shuffled(before.questions, seed) } })), expected);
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

/** What a model wrote and another one let through, unless `change` says otherwise. */
const place = (claim: Claim, where: string | null, change: Partial<Placement> = {}): Placement => PlacementSchema.parse({ claim: { id: claim.id, version: claim.version }, questionId: topic.id, lands: where !== null, where, what: where && '停工', cause: '缺人手', sure: true,
  by: { principalId: 'writer', kind: 'agent', model: 'small' }, reviewedBy: { principalId: 'reviewer', kind: 'agent', model: 'large' }, wrong: null, at: '2026-12-01T00:00:00Z', ...change });
const byPerson = { by: { principalId: 'someone', kind: 'human', model: null }, reviewedBy: null } as const;
const shown = (map: ReturnType<typeof build>) => map.nodes.slice(1).map(node => [node.name, node.kind, node.layer]);

test('two arrows with no name in common meet where both of them land, and the names of the source stay', () => {
  const a = drive(named('青石省港口建设工人缺口'), named('青石港二期码头浇筑进度'), {}, 'holds_back', 3), b = drive(named('海工队伍返乡潮'), named('青石一带新泊位开工时间'), {}, 'holds_back', 2);
  assert.deepEqual([build([a, b]).nodes.length, build([a, b]).unplaced], [1, [a, b].map(({ id, version }) => ({ id, version }))], 'by name neither of them hangs');
  const map = build([a, b], { placements: [place(a, '青石省', { what: '浇筑停了两个月', cause: '工人不够' }), place(b, '青石省', { what: '开工推迟', cause: '工人返乡' })] }), [, there, ...causes] = map.nodes;
  assert.deepEqual([there!.name, there!.kind, there!.layer, there!.partOf, there!.short], ['青石省', 'place', 1, map.nodes[0]!.id, null]);
  assert.deepEqual(causes.map(node => [node.name, node.short, node.kind, node.layer, node.partOf]), [['青石省港口建设工人缺口', '工人不够', 'thing', 2, null], ['海工队伍返乡潮', '工人返乡', 'thing', 2, null]]);
  assert.deepEqual(map.edges.map(edge => [names(map).get(edge.from), edge.to, edge.direction, edge.what]).sort(), [['海工队伍返乡潮', there!.id, 'holds_back', '开工推迟'], ['青石省港口建设工人缺口', there!.id, 'holds_back', '浇筑停了两个月']]);
  assert.deepEqual([map.edges.some(edge => edge.to === map.nodes[0]!.id || edge.from === there!.id), map.unplaced, map.hidden], [false, [], 0], 'no line from the place to the topic: no passage says so');
  const whole = build([a, b], { placements: [place(a, '全部'), place(b, 'topic')] });
  assert.deepEqual([shown(whole).map(([, kind, layer]) => [kind, layer]), whole.edges.map(edge => [edge.to === whole.nodes[0]!.id, edge.what])], [[['thing', 1], ['thing', 1]], [[true, '停工'], [true, '停工']]], 'what speaks of all of it, or of the topic by its own name, points at the topic');
});

test('an arrow hangs by its place only when it lands, whoever wrote so was sure, and the reviewer let it through', () => {
  const a = drive(named('a'), named('b')), direct = drive(named('c'), named('topic')), ref = { id: a.id, version: a.version };
  for (const [row, unplaced] of [[place(a, null), []], [place(a, '青石省', { sure: false }), [ref]], [place(a, '青石省', { wrong: '原文说的是另一个省' }), [ref]], [place(a, '青石省', { reviewedBy: null }), [ref]], [place(a, null, { wrong: '说的就是它' }), [ref]], [place(a, '青石省', { questionId: uuid(9, 1) }), [ref]]] as const) {
    const map = build([a, direct], { placements: [row] }); assert.deepEqual([shown(map), map.unplaced], [[['c', 'thing', 1]], unplaced], JSON.stringify(row)); }
  const off = build([a, direct], { placements: [place(a, null), place(direct, null)] }); assert.deepEqual(shown(off), [['c', 'thing', 1]], 'whoever hangs by name goes on hanging');
  const effect = drive(named('topic'), named('steel')); assert.deepEqual([shown(build([effect], { placements: [place(effect, '青石省')] })), build([effect]).unplaced], [[], []], 'what the topic drives is not a driver, wherever it is placed');
});

test('an arrow that came in for another topic is no loose end of this one, and more support from elsewhere does not take one away', () => {
  const a = drive(named('a'), named('b')), b = drive(named('c'), named('d')), key = ({ id, version }: Claim) => `${id}/${version}`, loose = (claims: Claim[], elsewhere: Claim[]) => build(claims, { elsewhere: new Set(elsewhere.map(key)) }).unplaced.map(({ version }) => version);
  assert.deepEqual([loose([a, b], [b]), loose([a, b], [a, b]), loose([a, b], [])], [[a.version], [], [a.version, b.version]]);
  const next: Claim = { ...a, version: uuid(5, ++serial), replaces: { claim: { id: a.id, version: a.version }, why: 'more_support' } }, old: Claim = { ...a, state: 'replaced' };
  assert.deepEqual([loose([old, next], [next]), loose([old, next], [a, next]), loose([old, { ...next, replaces: { ...next.replaces!, why: 'has_changed' } }], [next])], [[next.version], [], []]);
  assert.deepEqual(shown(build([drive(named('c'), named('topic'))], { elsewhere: new Set(['any']) })).length, 1); const hung = drive(named('c'), named('topic')); assert.equal(build([hung], { elsewhere: new Set([key(hung)]) }).edges.length, 1, 'whoever hangs here hangs here, whatever it was looked up for');
});

test('two spots in one province are two, unless they have one name of their own, and neither is the province', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(name => drive(named(name), named(`${name} yard`), {}, 'holds_back')) as [Claim, Claim, Claim], spot = (claim: Claim, called: string | null = null, where = '临海省一处') => place(claim, where, { spot: true, called });
  const places = (map: ReturnType<typeof build>) => map.nodes.filter(node => node.kind === 'place').map(node => [node.name, node.spot, map.edges.filter(edge => edge.to === node.id).length]);
  assert.deepEqual(places(build([a, b, c], { placements: [spot(a), spot(b), place(c, '临海省')] })), [['临海省', null, 1], ['临海省一处', { called: null }, 1], ['临海省一处', { called: null }, 1]]);
  assert.deepEqual(places(build([a, b, c], { placements: [spot(a, '海风码头'), spot(b, ' 海风码头'), spot(c, '白沙码头')] })).map(([, its, lines]) => [its, lines]), [[{ called: '海风码头' }, 2], [{ called: '白沙码头' }, 1]]);
  assert.equal(places(build([a, b], { placements: [spot(a, '海风码头'), spot(b, '海风码头', '白沙省一处')] })).length, 2, 'a name that two provinces have is not one spot'); assert.equal(places(build([a, b], { placements: [spot(a, '海风码头'), spot(b)] })).length, 2);
  assert.deepEqual(places(build([a, b], { placements: [spot(a, null, '临海省'), place(b, '临海省')] })), [['临海省', null, 1], ['临海省一处', { called: null }, 1]], 'whoever only looks at the name can tell them apart');
  // Said of the topic by its own name, one spot is still not all of it, and no spelling of a name runs into another part of the id.
  assert.deepEqual(places(build([a, b], { placements: [spot(a, null, 'topic'), place(b, 'topic')] })), [['topic一处', { called: null }, 1]]); assert.equal(places(build([a, b], { placements: [spot(a, 'x', '临海省'), spot(b, null, '临海省｜x')] })).length, 2);
  // The same claim with more behind it lies on the same spot, so nothing there is new but the line.
  const old: Claim = { ...a, state: 'replaced' }, next: Claim = { ...a, version: uuid(5, ++serial), replaces: { claim: { id: a.id, version: a.version }, why: 'more_support' } };
  for (const claims of [[old, next, b], [next, b]]) { const map = build(claims, { placements: [spot(a), spot(b)], previous: { claims: [a, b], questions: [], placements: [spot(a), spot(b)] } }); assert.deepEqual([map.nodes.filter(node => node.changed).length, map.edges.filter(edge => edge.changed).length, places(map).length], [0, 1, 2]); }
  const gap = { ...demo.questions[1]!, about: [named('海风码头')] }, map = build([a, b], { placements: [spot(a, '海风码头'), spot(b)], questions: [gap] }); assert.deepEqual(map.nodes.find(node => node.id === map.nodes.find(({ kind }) => kind === 'unknown')!.near)!.spot, { called: '海风码头' });
});

test('one spot is told by the words for it, also in a row from before there was a cell for that, and a stretch of land is none', () => {
  for (const where of ['临海省一处', '临海省的一座码头', '临海省一个园区', '临海省一家厂', '白沙市唯一一家船厂']) assert.ok(ONE_SPOT.test(where), where);
  for (const where of ['临海省一片', '临海省的一片', '第一家园集团', '万一家具厂', '十一个省', '一个省', '每一处', '统一处理区', '临海省']) assert.ok(!ONE_SPOT.test(where), where);
  const [a, b, c] = ['a', 'b', 'c'].map(name => drive(named(name), named(`${name} yard`))) as [Claim, Claim, Claim], places = (map: ReturnType<typeof build>) => map.nodes.filter(node => node.kind === 'place').map(node => [node.name, node.spot]);
  assert.deepEqual(places(build([a, b, c], { placements: [a, b, c].map(claim => place(claim, '临海省一处')) })), Array.from({ length: 3 }, () => ['临海省一处', { called: null }]), 'each on a spot of its own');
  assert.deepEqual(places(build([a, b, c], { placements: [a, b, c].map(claim => place(claim, '临海省的一片')) })), [['临海省的一片', null]]);
  assert.deepEqual(shown(build([a], { placements: [place(a, null), place(a, '全部', { at: '2026-12-02T00:00:00Z' })] })), [['a', 'thing', 1]]);
});

test('places are one only where every name is the very same, and several named together whichever way they are joined', () => {
  const same = (...names: string[]) => new Set(names.map(placeKey)).size === 1;
  for (const names of [['青石省、白沙省和东湾省', '东湾省，青石省,白沙省', '白沙省与青石省以及东湾省', '青石省；东湾省；白沙省'], [' ＡＢ 省', 'ab 省'], ['青石省、青石省', '青石省']]) assert.ok(same(...names), names.join(' | '));
  for (const names of [['青石', '青石省'], ['青石省', '青石市'], ['青石省一处', '青石省'], ['青石、白沙', '青石省、白沙省'], ['青石省、白沙省', '青石省、白沙省、东湾省'], ['和平县', '平县'], ['青石省、白沙省等三省', '青石省、白沙省']]) assert.ok(!same(...names), names.join(' | '));
  const [a, b, c] = ['a', 'b', 'c'].map(name => drive(named(name), named(`${name} yard`))) as [Claim, Claim, Claim], map = build([a, b, c], { placements: [place(a, '青石省、白沙省'), place(b, '白沙省和青石省', { at: '2026-12-02T00:00:00Z' }), place(c, '青石、白沙')] });
  assert.deepEqual(shown(map).filter(([, kind]) => kind === 'place').map(([name]) => name).sort(), ['青石、白沙', '青石省、白沙省'], 'called as whoever wrote of it first called it');
});

test('what leads to the topic by its names goes on doing so when it is placed, unless that would push it off the map', () => {
  const a = drive(named('a'), named('m')), m = drive(named('m'), named('topic')), n = drive(named('n'), named('a')), rows = [place(a, '青石省'), place(m, '白沙省'), place(n, '赤岭省')];
  const map = build([a, m, n], { placements: rows }), name = names(map);
  assert.deepEqual(shown(build([a, m, n])), [['m', 'thing', 1], ['a', 'thing', 2], ['n', 'thing', 3]]);
  assert.deepEqual([shown(map).sort(), map.edges.map(edge => [name.get(edge.from), name.get(edge.to), edge.what]).sort(), map.hidden], [[['a', 'thing', 3], ['m', 'thing', 2], ['n', 'thing', 2], ['白沙省', 'place', 1], ['赤岭省', 'place', 1]], [['a', 'm', null], ['m', '白沙省', '停工'], ['n', '赤岭省', '停工']], 0], 'the place of m takes a layer, so n goes to its own');
  assert.deepEqual([shown(build([a, m, n], { placements: rows.slice(0, 2) })).map(([it]) => it), build([a, m, n], { placements: rows.slice(0, 2) }).hidden], [['白沙省', 'm', 'a'], 1], 'without one it stays where it is, a step too far');
  // One that was too far by its names already goes to its place as well, and a line whose two ends are both on the map stays, however far out they are.
  const far = drive(named('f'), named('n')); assert.ok(shown(build([a, m, n, far], { placements: [place(far, '青石省')] })).some(([it]) => it === 'f'));
  const along = drive(named('a'), named('z'), {}, 'moves_together'), both = build([a, m, along], { placements: [rows[1]!, place(along, '青石省')] }); assert.deepEqual([shown(both).map(([it]) => it), both.hidden], [['白沙省', '青石省', 'a', 'm'], 0]);
  const beside = drive(named('q'), named('topic')), across = drive(named('q'), named('a')), kept = build([a, m, beside, across], { placements: [rows[1]!, place(across, '青石省')] }), called = names(kept); assert.ok(kept.edges.some(edge => called.get(edge.from) === 'q' && called.get(edge.to) === 'a'));
  // Once somebody finds what the middle thing does to the topic, the arrow into it leaves its place, and that is new.
  const then = { claims: [a], questions: [], placements: rows }, now = build([a, m], { placements: rows, previous: then }); assert.deepEqual([shown(build([a], { placements: rows })).map(([it]) => it), now.edges.filter(edge => edge.changed).length], [['青石省', 'a'], 2]);
  assert.equal(build([a, m], { placements: rows, previous: { ...then, claims: [a, m] } }).edges.filter(edge => edge.changed).length, 0);
});

test('a ring that runs through a place runs on to the topic', () => {
  const out = drive(named('topic'), named('a')), back = drive(named('a'), named('topic')), ring = (map: ReturnType<typeof build>) => map.loops.map(loop => loop.map(id => names(map).get(id)));
  assert.deepEqual([ring(build([out, back])), ring(build([out, back], { placements: [place(back, '青石省')] }))], [[['a', 'topic']], [['a', '青石省', 'topic']]].map(loops => loops.map(loop => loop.map(id => id === 'topic' ? topic.text : id))));
  assert.deepEqual(build([out, { ...back, drives: { ...back.drives!, direction: 'holds_back' } }], { placements: [place(back, '青石省')] }).loops, []);
});

test('a place that is chosen brings one of its causes along, before anything else has a seat', () => {
  const near = Array.from({ length: 13 }, (_, index) => drive(named(`near${index}`), named('topic'), {}, 'pushes', 2)), a = drive(named('a'), named('x'), {}, 'pushes', 3), map = build([...near, a], { placements: [place(a, '青石省')] });
  assert.deepEqual([map.nodes.length, shown(map).filter(([name]) => name === 'a' || name === '青石省')], [14, [['青石省', 'place', 1], ['a', 'thing', 2]]]);
});

test('of several rows a person’s counts, then the last one, and a version with the same words lies where the one before it lay', () => {
  const a = drive(named('a'), named('b')), at = (day: number) => ({ at: `2026-12-0${day}T00:00:00Z` }), where = (claims: Claim[], placements: Placement[]) => build(claims, { placements }).nodes.find(node => node.kind === 'place')?.name ?? null;
  assert.equal(where([a], [place(a, '青石省', at(1)), place(a, '白沙省', at(2))]), '白沙省'); assert.equal(where([a], [place(a, '白沙省', at(2)), place(a, '青石省', at(1))]), '白沙省');
  assert.equal(where([a], [place(a, '赤岭省', { ...byPerson, ...at(1) }), place(a, '白沙省', at(2))]), '赤岭省'); assert.equal(where([a], [place(a, '青石省', at(1)), place(a, null, { ...byPerson, ...at(2) })]), null);
  const next = (before: Claim, why: NonNullable<Claim['replaces']>['why']): Claim => ({ ...before, version: uuid(5, ++serial), replaces: { claim: { id: before.id, version: before.version }, why } }), gone = (claim: Claim): Claim => ({ ...claim, state: 'replaced' });
  const b = next(a, 'more_support'), c = next(b, 'more_opposition');
  assert.equal(where([gone(a), gone(b), c], [place(a, '青石省')]), '青石省'); assert.equal(where([gone(a), gone(b), c], [place(a, '青石省', { ...byPerson, ...at(1) }), place(c, '白沙省', at(3))]), '青石省', 'the words are the same, so what a person said still holds');
  assert.equal(where([gone(a), next(a, 'has_changed')], [place(a, '青石省')]), null, 'new words are looked at anew');
});

test('a place takes no seat without a cause of its own, and every order gives the same map', () => {
  const near = Array.from({ length: 11 }, (_, index) => drive(named(`near${index}`), named('topic'), {}, 'pushes', 3)), a = drive(named('a'), named('x'), {}, 'pushes', 2), b = drive(named('b'), named('y'), {}, 'pushes', 1), rows = [place(a, '青石省'), place(b, '白沙省')];
  const map = build([...near, a, b], { placements: rows }); assert.deepEqual([map.nodes.length, shown(map).slice(11), map.hidden], [14, [['青石省', 'place', 1], ['a', 'thing', 2]], 2]);
  const full = build([...near, drive(named('near11'), named('topic'), {}, 'pushes', 3), a], { placements: rows }); assert.deepEqual([full.nodes.length, full.nodes.some(node => node.kind === 'place'), full.hidden], [13, false, 2], 'one seat is not enough for the two of them');
  const crowd = Array.from({ length: 40 }, (_, index) => drive(named(`n${index % 20}`), named(`m${index}`), {}, 'holds_back', (index % 3 + 1) as 1 | 2 | 3)), placements = crowd.map((claim, index) => place(claim, index % 5 ? `p${index % 7}` : '全部', { what: `w${index}`, cause: `c${index}`, at: `2026-12-01T00:00:${String(index).padStart(2, '0')}Z` }));
  const expected = JSON.stringify(build(crowd, { placements })); for (let seed = 1; seed <= 50; seed++) assert.equal(JSON.stringify(build(shuffled(crowd, seed), { placements: shuffled(placements, seed) })), expected);
});

test('a line that has moved to another place is new, a question about the old name hangs next to the place, and a waiting arrow still counts', () => {
  const a = drive(named('a'), named('long name')), b = drive(named('b'), named('other name')), now = [place(a, '青石省'), place(b, '青石省')], past = (placements: Placement[]) => build([a, b], { placements: now, previous: { claims: [a, b], questions: [], placements } });
  const isNew = (map: ReturnType<typeof build>) => [map.nodes.filter(node => node.changed).map(node => node.name), map.edges.filter(edge => edge.changed).length];
  assert.deepEqual([isNew(past(now)), isNew(past([])), isNew(past([place(a, '青石省'), place(b, '白沙省')]))], [[[], 0], [['青石省'], 2], [[], 1]]);
  const gap = { ...demo.questions[1]!, about: [named('long name')] }, map = build([a, b], { placements: now, questions: [gap] }); assert.equal(names(map).get(map.nodes.find(node => node.kind === 'unknown')!.near!), '青石省');
  assert.equal(build([a, { ...b, state: 'needs_review' }], { placements: now }).underReview, 1);
  const maps = [[], now].map((placements, index) => build([a, b], { placements, round: index + 1, asOf: `2026-12-0${index + 1}T00:00:00Z` })); assert.deepEqual(momentsOfChange(maps).map(({ round }) => round), [1, 2]);
});

test('a placement says where and what of an arrow that lands, and neither of one that does not', () => {
  const a = drive(named('a'), named('b')), row = place(a, '青石省'), off = place(a, null), fits = (change: Partial<Placement>, of = row) => PlacementSchema.safeParse({ ...of, ...change }).success;
  assert.deepEqual([fits({}), fits({}, off), fits({ cause: null }, off)], [true, true, true]);
  for (const change of [{ where: null }, { what: null }, { cause: null }, { where: '' }, { where: '省'.repeat(41) }, { what: '停'.repeat(61) }, { cause: '缺'.repeat(41) }]) assert.equal(fits(change), false, JSON.stringify(change));
  for (const change of [{ where: '青石省' }, { what: '停工' }]) assert.equal(fits(change, off), false, JSON.stringify(change));
  assert.deepEqual([{ spot: true }, { spot: true, called: '海风码头' }, { called: '海风码头' }, { spot: true, called: '海'.repeat(41) }, { spot: true, where: '全部' }].map(change => fits(change)), [true, true, false, false, false]); assert.equal(fits({ spot: true }, off), false);
  const { spot: _spot, called: _called, ...before } = row; assert.deepEqual(PlacementSchema.parse(before), row, 'a row from before these cells still reads');
  const map = build([a], { placements: [row] }); for (const [kind, partOf] of [['place', null], ['thing', map.nodes[0]!.id], ['place', 'nowhere']] as const) assert.equal(DriverMapSchema.safeParse({ ...map, nodes: map.nodes.map((node, index) => index === 1 ? { ...node, kind, partOf } : node) }).success, false);
  const { unplaced: _unplaced, ...old } = build([drive(named('a'), named('topic'))]), without = { ...old, nodes: old.nodes.map(({ partOf: _partOf, spot: _spot, short: _short, ...node }) => node), edges: old.edges.map(({ what: _what, ...edge }) => edge) };
  assert.deepEqual(DriverMapSchema.parse(without), { ...old, unplaced: [] }, 'a map from before these cells still reads');
});
