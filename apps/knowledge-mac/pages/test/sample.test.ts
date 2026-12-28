import assert from 'node:assert/strict';
import test from 'node:test';
import { ChainSchema, ClaimSchema, ConclusionSchema, DriverMapSchema, QuestionSchema, RoundSchema, SourceLineSchema, SourceSchema, UnfinishedSchema, type ClaimRef } from '@commerce/knowledge-contracts/v2';
import { sampleLibrary } from '../src/sample/index.ts';
import { claimKey, topicsIn } from '../src/reads.ts';

const library = sampleLibrary(), questions = await library.questions(), { claims, foundFor } = await library.claims();
test('the sample keeps to the contract', async () => {
  for (const question of questions) { QuestionSchema.parse(question); assert.deepEqual(DriverMapSchema.parse(await library.map({ questionId: question.id })), await library.map({ questionId: question.id })); }
  for (const claim of claims) ClaimSchema.parse(claim);
  for (const { id } of topicsIn(questions)) { const { rounds, unfinished } = await library.rounds({ questionId: id }); for (const round of rounds) RoundSchema.parse(round); UnfinishedSchema.parse(unfinished); }
  for (const line of await library.sources()) { SourceLineSchema.parse(line); SourceSchema.parse(await library.readSource({ sourceRef: line.sourceRef })); }
});
test('the chain of the topic with an answer keeps to the contract and names only claims in force; the other has none', async () => {
  const [answered, plain] = topicsIn(questions), chain = ChainSchema.parse(await library.chain({ questionId: answered!.id })), held = (ref: ClaimRef) => claims.find(claim => claimKey(claim) === claimKey(ref));
  for (const ref of [...chain.things.flatMap(thing => thing.from), ...chain.lines.flatMap(line => line.because), ...chain.sentences]) assert.equal(held(ref)?.replacedBy, null);
  for (const ref of chain.sentences) assert.ok(held(ref)!.reasoning && held(ref)!.independent >= 2); assert.equal(await library.chain({ questionId: plain!.id }), null);
});
test('it says of every claim for which question it was found, and tells each question only what changed for that one', async () => {
  assert.deepEqual(foundFor!.map(line => claimKey(line.claim)), claims.map(claimKey)); let small = 0;
  for (const { id, parent } of questions) for (const { claim, questionId } of (await library.rounds({ questionId: id })).rounds.flatMap(round => round.changes)) if (claim) {
    assert.equal(questionId, id); assert.equal(foundFor!.find(line => claimKey(line.claim) === claimKey(claim))!.questionId, id); if (parent) small += 1;
  }
  assert.ok(small > 0, 'some are written down under a smaller question');
});
test('it holds one topic with an answer and one without', async () => {
  const [answered, plain, ...more] = topicsIn(questions);
  assert.equal(more.length, 0);
  const said = await library.conclusion({ questionId: answered!.id }), named = (ref: ClaimRef) => claims.find(claim => claimKey(claim) === claimKey(ref))!;
  assert.deepEqual(ConclusionSchema.parse(said), said); assert.equal(said!.columns.length, 3); assert.equal(await library.conclusion({ questionId: plain!.id }), null);
  for (const ref of [...said!.because, ...said!.columns.flatMap(column => column.claims.map(item => item.claim))]) assert.ok(named(ref) && named(ref).state !== 'replaced', 'the answer rests on what is in force');
  // What a service works out is what it would work out.
  assert.equal(said!.confidence, ['low', 'medium', 'high'].find(level => said!.because.some(ref => (named(ref).confidence ?? 'low') === level)));
  for (const { claim, contested } of said!.columns.flatMap(column => column.claims)) assert.equal(contested, named(claim).state === 'contested');
});
test('it holds every kind of thing a page has to tell apart', async () => {
  const [answered, plain] = topicsIn(questions), placed = await library.map({ questionId: answered!.id }), bare = await library.map({ questionId: plain!.id });
  assert.ok(claims.some(claim => claim.state === 'contested') && claims.some(claim => claim.kind === 'view') && claims.some(claim => claim.state === 'replaced') && claims.some(claim => claim.kind === 'forecast'));
  assert.ok(placed.edges.every(edge => edge.what), 'every line of one topic is placed');
  // Of the other only two are, one of them in no part of the topic but all of it.
  const ends = bare.edges.filter(edge => edge.what).map(edge => bare.nodes.find(node => node.id === edge.to)!.kind);
  assert.deepEqual(ends.sort(), ['place', 'topic']); assert.ok(bare.edges.length > 10); assert.ok(placed.nodes.some(node => node.spot && node.name === '霜汀一处') && placed.nodes.some(node => node.kind === 'place' && !node.spot));
  assert.ok(placed.unplaced.length > 0 && placed.unplaced.every(ref => claims.some(claim => claim.id === ref.id && claim.version === ref.version && claim.kind === 'drives' && claim.state !== 'replaced') && !placed.edges.some(edge => edge.claim.id === ref.id)), 'a line that hangs nowhere');
  for (const question of questions) if (question.parent) assert.deepEqual((await library.map({ questionId: question.id })).unplaced, [], 'every line was found for the topic above');
});
test('every quote is in its source, and a source knows who leans on it', async () => {
  for (const claim of claims) for (const { sourceRef, passage } of [...claim.supports, ...claim.opposes, ...claim.view ? [claim.view.saidIn] : []]) {
    const found = (await library.readSource({ sourceRef, passages: [passage] })).passages;
    assert.equal(found.length, 1);
    if (claim.state !== 'replaced' && claim.supports.some(cite => cite.sourceRef === sourceRef && cite.passage === passage)) assert.ok(found[0]!.leanedOnBy.some(ref => ref.id === claim.id));
  }
});
