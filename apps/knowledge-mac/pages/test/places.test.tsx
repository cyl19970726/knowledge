// Where in the topic a line lands, when several places read the same.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDriverMap, DEFAULT_RULES, DriverMapSchema, type Claim, type Placement } from '@commerce/knowledge-contracts/v2';
import { claimKey, readTopic, topicsIn, type TopicLine } from '../src/reads.ts';
import { sampleLibrary } from '../src/sample/index.ts';
import { thingPage } from '../src/thing.ts';
import { all, App, called, held, key, one, press, sample, seen, show, text } from './samples/window.tsx';

const whole = sampleLibrary(), questions = await whole.questions(), { claims } = await whole.claims(), [harbour, rooftops] = topicsIn(questions) as [TopicLine, TopicLine], question = questions.find(item => item.id === harbour.id)!;
const inIce = claims.find(claim => claim.text.startsWith('霜汀村口'))!;
/** A line of its own at one landing. The sources of all of these call the landing the same. */
const at = (i: number, text: string, from: string, more: Partial<Claim> = {}): Claim => ({ ...inIce, id: `0000009${i}-0000-4000-8000-000000000001`, version: `0000099${i}-0000-4000-8000-000000000001`, text, state: 'standing', opposes: [], times: { ...inIce.times, learned: '2026-12-26T09:50:00+08:00' }, drives: { ...inIce.drives!, from: { name: from, pageRef: null }, to: { name: '渡口的一处码头', pageRef: null } }, ...more });
const crowd = at(1, '东湾的鸥嘴码头夏天停满渔船，渡船要等位子。', '渔船占了位子'), sand = at(2, '东湾的苇滩码头前面淤了沙，渡船退潮时进不来。', '码头前面淤沙'), dark = at(3, '东湾有一处码头夜里没有灯，天黑就不开船。', '夜里没有灯'), more = [crowd, sand, dark];
const lands = (claim: Claim, own: string | null, what: string, cause: string): Placement => ({ claim: { id: claim.id, version: claim.version }, questionId: harbour.id, lands: true, where: '东湾', spot: true, called: own, what, cause, sure: true, by: { principalId: 'w', kind: 'agent', model: 'a' }, reviewedBy: { principalId: 'r', kind: 'agent', model: 'b' }, wrong: null, at: claim.times.learned });
const placements = [lands(crowd, '鸥嘴码头', '渡船要等位子', '渔船占了位子'), lands(sand, '苇滩码头', '退潮时进不来', '淤了沙'), lands(dark, null, '天黑就不开', '没有灯')];
const mapWith = (claims: Claim[]) => buildDriverMap({ question, claims, placements, questions: [], asOf: question.createdAt, round: 3, goBackTo: [], staleBasis: DEFAULT_RULES.staleBasis });
const library = (...extra: Claim[]) => sample({ claims: async () => held([...claims, ...more, ...extra], harbour.id), map: async request => request.questionId === harbour.id ? mapWith([...more, ...extra]) : whole.map(request), conclusion: async () => null });
const under = () => all('.place').map(place => place.childNodes.map(item => item.childNodes.map(line => line.textContent).join('/')).join('|'));

test('two landings that read the same are two, and the own name stands under the one that has it; where there is none, none is made up', async () => {
  await show(<App library={library()} seen={() => null} />);
  assert.deepEqual(all('.place .name').map(item => item.getAttribute('aria-label')).sort(), ['东湾一处', '东湾一处（苇滩码头）', '东湾一处（鸥嘴码头）']);
  assert.deepEqual(under().sort(), ['东湾一处/苇滩码头|退潮时进不来', '东湾一处/鸥嘴码头|渡船要等位子', '东湾一处|天黑就不开']); assert.equal(all('.stroke').length, 3);
});
test('wherever there is one line for the name, the own name goes with it', async () => {
  await show(<App library={library()} seen={seen} />);
  assert.match(text('.fresh'), /东湾一处（(鸥嘴|苇滩)码头）(渡船要等位子|退潮时进不来)/);
  await press(called('东湾一处（鸥嘴码头）', '.stroke')); assert.equal(text('.because h3'), '渔船占了位子，东湾一处（鸥嘴码头）渡船要等位子'); await key('Escape');
  await press(called('没有灯', '.stroke')); assert.equal(text('.because h3'), '没有灯，东湾一处天黑就不开'); await key('Escape');
  await press(called('淤了沙', '.cause')); assert.deepEqual(all('.beside').map(item => item.getAttribute('aria-label')), ['东湾一处（苇滩码头）']);
  await press(one('.beside')); assert.equal(text('.page h1'), '东湾一处苇滩码头'); assert.equal(text('.page h1 .own'), '苇滩码头'); assert.equal(text('.middle .own'), '苇滩码头'); assert.match(text('.drawing'), /是其中一处青石港的渡船/);
});
test('the page of one landing holds nothing of another, though their sources and the map call them the same', async () => {
  for (const [name, says] of [['东湾一处（鸥嘴码头）', crowd], ['东湾一处（苇滩码头）', sand], ['没有灯', dark]] as const) {
    await show(<App library={library()} seen={seen} />);
    if (name === '没有灯') { await press(called(name, '.cause')); await press(one('.beside')); assert.equal(text('.page h1'), '东湾一处'); } else await press(called(name, '.place .name'));
    assert.deepEqual(all('.claims .sentence').map(item => item.textContent), [says.text]);
  }
});
test('a line that is not drawn is not taken for one that is, though its source calls the place the same', async () => {
  // Two of the three are being looked at again, so the map draws only the one, and nothing on it tells that there are others of that name.
  const again = [crowd, sand].map((claim): Claim => ({ ...claim, state: 'needs_review' })), listed = held([...claims, dark, ...again], harbour.id), map = mapWith([dark, ...again]); assert.deepEqual([map.edges.length, map.underReview], [1, 2]);
  const having = (more: object = {}) => sample({ claims: async () => listed, map: async request => request.questionId === harbour.id ? map : whole.map(request), conclusion: async () => null, ...more });
  await show(<App library={having()} seen={seen} />); await press(called('没有灯', '.cause')); await press(one('.beside')); assert.equal(text('.page h1'), '东湾一处'); assert.deepEqual(all('.claims .sentence').map(item => item.textContent), [dark.text]); assert.match(text('.thing'), /没有在问它的题/);
  // What came up from its own line is asked about it, and what the sources call it says nothing of that.
  const raised = (i: number, claim: Claim) => ({ ...questions.find(item => item.parent === harbour.id && item.state === 'waiting')!, id: `0000009${i}-0000-4000-8000-000000000001`, text: `${claim.drives!.from.name}，谁来管？`, about: [claim.drives!.to], cameFrom: { claim: { id: claim.id, version: claim.version }, sourceRef: claim.supports[0]!.sourceRef } });
  await show(<App library={having({ questions: async () => [...questions, raised(1, crowd), raised(3, dark)] })} seen={seen} />); await press(called('没有灯', '.cause')); await press(one('.beside')); assert.deepEqual(all('.thing .ask').map(item => item.textContent), ['夜里没有灯，谁来管？']);
  // Nor does it when no other line of that name is in force any more.
  await show(<App library={having({ claims: async () => held([...claims, dark, ...[crowd, sand].map((claim): Claim => ({ ...claim, state: 'withdrawn' }))], harbour.id), questions: async () => [...questions, raised(1, crowd)] })} seen={seen} />); await press(called('没有灯', '.cause')); await press(one('.beside')); assert.equal(all('.thing .ask').length, 0);
});
test('a whole place goes by what its lines alone call it, so what is asked under that name is asked about it', async () => {
  await show(<App library={sample()} seen={seen} />); await press(called('东湾', '.place .name')); assert.equal(text('.page h1'), '东湾'); assert.deepEqual(all('.thing .ask').map(item => item.textContent), ['东湾退掉的早票，后来补了多少？']);
});
test('neither are two whole places that the sources call the same, by name or by page', async () => {
  const page = claims.find(claim => claim.kind === 'view' && claim.angles.length)!.angles[0]!, by = (i: number, where: string, name: string, pageRef: typeof page | null, more: Partial<Claim> = {}) => { const claim = at(i, `${where}的头班船，等人等到九点。`, `${where}在等人`, more); return { ...claim, drives: { ...claim.drives!, to: { name, pageRef } } }; };
  for (const [names, pageRef] of [[['头班船', '头班船'], null], [['北边的头班船', '东边的头班船'], page]] as const) for (const state of ['standing', 'needs_review'] as const) {
    const north = by(7, '北滩', names[0], pageRef), east = by(8, '东湾', names[1], pageRef, { state }), placed = [north, east].map((claim, i): Placement => ({ ...lands(claim, null, '等到九点', '在等人'), where: ['北滩', '东湾'][i]!, spot: false }));
    const map = buildDriverMap({ question, claims: [north, east], placements: placed, questions: [], asOf: question.createdAt, round: 3, goBackTo: [], staleBasis: DEFAULT_RULES.staleBasis }), data = await readTopic(sample({ claims: async () => held([...claims.filter(claim => claim.id === inIce.id), north, east], harbour.id), map: async () => map, conclusion: async () => null }), harbour.id);
    const place = [...data.things.values()].find(thing => thing.name === '北滩')!; assert.deepEqual(thingPage(data, place.id)!.says.map(claim => claim.text), [north.text], `${names} ${state}`);
  }
});
test('what a landing is called tells which other sentences are about it', async () => {
  const other = at(4, '鸥嘴码头的渔船，十月以后都走了。', '渔船十月走了', { kind: 'fact', drives: undefined, angles: [] }), named = at(5, '鸥嘴码头修好以后，票价会涨。', '鸥嘴码头', { drives: { ...inIce.drives!, from: { name: '鸥嘴码头', pageRef: null }, to: { name: '明年的票价', pageRef: null } } });
  await show(<App library={library(other, named)} seen={seen} />); await press(called('东湾一处（鸥嘴码头）', '.place .name'));
  assert.deepEqual(all('.claims .sentence').map(item => item.textContent), [crowd.text, named.text]);
});
test('a line that the map says hangs nowhere belongs to the topic of that map, and to no other', async () => {
  // Nothing else ties it to the topic: no round names it, and no name or page of it is known there.
  const loose = at(6, '南坞的吊机停用了半年，新船下不了水。', '吊机停用', { drives: { ...inIce.drives!, to: { name: '南坞的新船', pageRef: null } } }), hangs = DriverMapSchema.parse({ ...await whole.map({ questionId: rooftops.id }), unplaced: [{ id: loose.id, version: loose.version }] });
  const having = sample({ claims: async () => held([...claims, loose]), map: async request => request.questionId === rooftops.id ? hangs : whole.map(request) }), has = async (id: string) => (await readTopic(having, id)).claims.some(claim => claimKey(claim) === claimKey(loose));
  assert.deepEqual([await has(rooftops.id), await has(harbour.id)], [true, false]);
  await show(<App library={having} seen={seen} />); await press(called('屋顶菜园', '.topics button')); assert.doesNotMatch(text('.under'), /没归/); await press(called('一句没挂上图')); assert.match(text('.because'), /南坞的吊机停用了半年/);
});
test('a line on the whole of a topic says what became of it, under the name of what the topic is about', async () => {
  await show(<App library={sample()} seen={seen} />); await press(called('屋顶菜园', '.topics button'));
  assert.ok(under().some(place => /^屋顶菜园\|(.*\|)?更多楼开不了/.test(place)), under().join(' ')); assert.ok(all('.cause').some(item => item.textContent === '物业怕出事'), 'the short name of a cause');
});
