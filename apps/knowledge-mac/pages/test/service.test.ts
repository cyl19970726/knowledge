import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { V2_BASE_PATH, V2_PORTS } from '@commerce/knowledge-contracts/v2';
import { whyOf, type Why } from '../src/library.ts';
import { readTopic, topicsIn } from '../src/reads.ts';
import { sampleLibrary } from '../src/sample/index.ts';
import { serviceLibrary, type Port, type Send } from '../src/service.ts';
import { shellOf, type Shell, type Told } from '../src/shell.ts';
import { asBefore, closed, refuse, reply, service, SPACE } from './samples/service.ts';

const sample = sampleLibrary(), [topic] = topicsIn(await sample.questions()), why = (read: Promise<unknown>): Promise<Why | 'read'> => read.then(() => 'read', whyOf);

test('a service gives the same library as the sample it plays, every list to its end', async () => {
  const played = service(sample), library = serviceLibrary(SPACE, played.send);
  assert.deepEqual(await library.questions(), await sample.questions()); assert.deepEqual(await library.claims(), await sample.claims()); assert.deepEqual(await library.sources(), await sample.sources());
  assert.deepEqual(await library.map({ questionId: topic!.id }), await sample.map({ questionId: topic!.id })); assert.deepEqual(await library.rounds({ questionId: topic!.id }), await sample.rounds({ questionId: topic!.id }));
  assert.ok(played.asked.filter(({ port }) => port === 'claims').length > 1);
  const [answered, plain] = topicsIn(await sample.questions()); assert.ok(await library.conclusion({ questionId: answered!.id })); assert.deepEqual(await library.conclusion({ questionId: answered!.id }), await sample.conclusion({ questionId: answered!.id })); assert.deepEqual(await library.chain({ questionId: answered!.id }), await sample.chain({ questionId: answered!.id })); assert.equal(await library.chain({ questionId: plain!.id }), null); assert.equal(await library.conclusion({ questionId: plain!.id }), null, 'one that is not there is left out');
});
test('a refusal says why, so that not being let in never looks like there being nothing', async () => {
  const told = async (instead: () => { status: number; body: string }, port: Port = 'claims') => { const library = serviceLibrary(SPACE, service(sample, { [port]: instead }).send); return why(library.claims()); };
  assert.equal(await told(() => refuse(401, 'UNAUTHENTICATED')), 'barred'); assert.equal(await told(() => refuse(403, 'SCOPE_FORBIDDEN')), 'barred'); assert.equal(await told(() => refuse(403, 'POLICY_DENIED')), 'refused');
  assert.equal(await told(closed), 'closed'); assert.equal(await told(() => refuse(501, 'NOT_IMPLEMENTED')), 'closed'); assert.equal(await told(() => refuse(404, 'NOT_FOUND')), 'missing'); assert.equal(await told(() => refuse(500, 'INTERNAL_ERROR')), 'failed');
  assert.equal(await told(() => ({ status: 200, body: '{}' })), 'failed'); assert.equal(await told(() => reply({ claims: [], nextCursor: null }, { projectId: 'other', spaceId: 'other' })), 'failed', 'an answer about another library');
  assert.equal(await why(serviceLibrary(SPACE, async () => { throw new Error('unplugged'); }).questions()), 'failed');
});
test('a token that was good before has run out', async () => {
  let good = true;
  const played = service(sample), send: Send = (port, body) => good ? played.send(port, body) : Promise.resolve(refuse(401, 'UNAUTHENTICATED')), library = serviceLibrary(SPACE, send);
  await library.questions(); good = false;
  assert.equal(await why(library.claims()), 'expired');
});
test('a service that does not list its sources yet still opens the ones a claim quotes', async () => {
  const data = await readTopic(serviceLibrary(SPACE, service(sample, { sources: closed }).send), topic!.id), whole = await readTopic(sample, topic!.id);
  assert.equal(data.lacks.sources, 'closed'); assert.deepEqual(data.sources.map(line => line.title).sort(), whole.sources.map(line => line.title).sort());
});
test('a service that knows nothing yet of where a line lands still has its map drawn', async () => {
  const rooftops = topicsIn(await sample.questions())[1]!, map = await sample.map({ questionId: rooftops.id }), data = await readTopic(serviceLibrary(SPACE, service(sample, { map: () => reply(asBefore(map)) }).send), rooftops.id);
  assert.deepEqual(data.lacks, {}); assert.ok(data.arrows.length > 10 && data.arrows.every(arrow => arrow.what === null)); assert.deepEqual(data.unplaced, []);
});
test('a topic is drawn from what came, and says what did not', async () => {
  const data = await readTopic(serviceLibrary(SPACE, service(sample, { map: () => refuse(500, 'INTERNAL_ERROR') }).send), topic!.id);
  assert.deepEqual(data.lacks, { map: 'failed' }); assert.ok(data.claims.length > 0); assert.equal(data.topic.text, topic!.text);
  assert.equal(await why(readTopic(serviceLibrary(SPACE, async () => refuse(401, 'UNAUTHENTICATED')), topic!.id)), 'barred');
  assert.equal(await why(readTopic(sample, '00000000-0000-4000-8000-000000000000')), 'missing');
});

/** What both sides agreed to say. The tests of the Mac app read the same file. */
const bridge = JSON.parse(readFileSync(new URL('../../bridge.json', import.meta.url), 'utf8'));
function shellIn(answer: (message: any) => unknown): { shell: Shell; said: any[]; window: any } {
  const said: any[] = [], window: any = { webkit: { messageHandlers: { shell: { postMessage: async (message: any) => { said.push(message); return answer(message); } } } } };
  return { shell: shellOf(window)!, said, window };
}
test('the app asks the ports the contract has, at the paths it has them', () => {
  assert.equal(bridge.base, V2_BASE_PATH);
  for (const [port, { path, purposeInAddress }] of Object.entries<{ path: string; purposeInAddress: boolean }>(bridge.ports)) {
    const { path: agreed, request } = V2_PORTS[port as Port];
    assert.equal(path, agreed); assert.equal(purposeInAddress, !('purpose' in (request as unknown as { shape: object }).shape), port);
  }
});
test('the page says to the app exactly what was agreed', async () => {
  const { shell, said } = shellIn(({ do: what }) => bridge.answers[what] ?? null), { toShell, answers } = bridge;
  assert.deepEqual(await shell.begin(), answers.begin);
  assert.deepEqual(await shell.read(toShell.read.port, JSON.parse(toShell.read.body)), answers.read);
  const { do: _, ...around } = toShell.show;
  shell.show(around); shell.web(toShell.web.address); shell.connect();
  assert.deepEqual(said, ['begin', 'read', 'show', 'web', 'connect'].map(what => toShell[what]));
});
test('the page hears the app only while it listens', () => {
  const { shell, window } = shellIn(() => null), heard: Told[] = [], stop = shell.listen(what => heard.push(what));
  for (const what of Object.values(bridge.toPage)) window.deepResearch.tell(what);
  assert.deepEqual(heard, Object.values(bridge.toPage)); stop();
  assert.equal(window.deepResearch, undefined);
});
test('in a browser there is no app', () => { assert.equal(shellOf({} as Window), null); });
