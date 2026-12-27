import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { V2_PORTS } from '@commerce/knowledge-contracts/v2';
import { createDemo, DEMO_SCOPE } from '@commerce/knowledge-contracts/v2/demo';
import { COMMANDS, run, USAGE, type Outcome } from '../src/command.js';

/** Synthetic throughout: the data is the invented rooftop garden of the contract's own demo, and the library is a server in this file. */
const demo = createDemo(), TOKEN = `synthetic-${randomUUID()}`, purpose = 'exploration_reading', page = demo.pages[0]!, source = demo.sources[0]!, question = demo.questions.find(item => item.state === 'waiting') ?? demo.question;
const text = '屋顶上的水，由顶楼的住户轮流接。\n\n上一次漏水以后，物业加了一层防水。';
const lease = { id: randomUUID(), takenBy: 'finder', expiresAt: '2099-12-28T09:00:00+08:00' };
const putSource = { what: 'source', title: '楼顶接水的告示', questionId: question.id, leaseId: lease.id, features: { publisher: '合成物业', publishedAt: '2026-12-01' }, source: {
  externalIdentity: { adapterId: 'manual', externalObjectId: 'notice-1', externalVersion: '1' }, expectedSourceHead: null, sourceSchemaVersion: 'document-text@1', custody: { mode: 'managed_copy', text }, sourceKind: 'document',
  author: null, publisher: '合成物业', acquirer: 'finder', publishedAt: null, obtainedAt: '2026-12-27T09:00:00+08:00', assertionKind: 'source_claim', sourceGroups: [], anchors: [], actualCoverage: [], limitations: ['Synthetic'], rightsPolicyRef: 'synthetic-local-only' } };
const cost = { modelCalls: { state: 'known', value: 1 }, tokens: { state: 'known', value: 10 }, money: { state: 'unknown', reason: 'Synthetic' } };
/** One good exchange for each command. */
const GOOD: Record<string, { request: object; data: object }> = {
  'ask': { request: { question: question.text, purpose }, data: { id: randomUUID(), question: question.text, state: 'unanswered', asOf: demo.now, statements: [], missing: ['没有人说过谁来接水'], questionDrafts: [], cost } },
  'read-page': { request: { pageId: page.pageRef.objectId, purpose }, data: page },
  'read-source': { request: { sourceRef: source.record.ref, purpose }, data: source },
  'search': { request: { text: '接水', limit: 5, purpose }, data: { passages: [{ cite: { sourceRef: source.record.ref, passage: source.passages[0]!.id }, title: source.title, text: source.passages[0]!.text }], sentences: [] } },
  'claims': { request: { purpose, limit: 20 }, data: { claims: [demo.claims[0]!], nextCursor: null } },
  'read-draft': { request: { draftId: question.id, purpose }, data: { draftId: question.id, gate: 'rejected', pageRef: null, reason: '有一句对不上原文', refused: [{ sentence: 's2', why: '原文没有这么说' }] } },
  'put-back': { request: putSource, data: { what: 'source', sourceRef: source.record.ref, job: null } },
  'put-question': { request: { text: '楼顶的水，冬天谁来接？', parent: null, about: [], from: 'unknown', why: '告示只写到秋天', wrongClaim: null }, data: { question, merged: false } },
  'take-question': { request: { taker: 'finder', can: ['find_sources'], leaseSeconds: 600 }, data: { assignment: { question, lease, known: [], missing: [question.text], lookFor: [], tried: [] } } },
};

interface Heard { path: string; headers: IncomingHttpHeaders; body: any }
type Answer = (heard: Heard, reply: ServerResponse) => void;
const enveloped = (data: unknown, over: object = {}) => JSON.stringify({ contractVersion: '2.0.0', requestId: 'synthetic-request', effectiveScope: DEMO_SCOPE, observedAt: demo.now, data, warnings: ['synthetic'], ...over });
const refuse = (status: number, code: string, message: string, over: object = {}): Answer => (_heard, reply) =>
  void reply.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ requestId: 'synthetic-request', code, message, retryable: false, commitStatus: 'not_committed', ...over }));
const good: Answer = ({ path }, reply) => void reply.writeHead(200, { 'content-type': 'application/json' }).end(enveloped(GOOD[path.split('/').at(-1)!]!.data));

type Bench = { heard: Heard[]; said: string[]; folder: string; env: Record<string, string>; answer: Answer; out: string;
  go(command: string, request?: unknown, more?: { out?: string; env?: Record<string, string>; waitMs?: number }): Promise<{ code: number; result: Outcome & Record<string, any> }> };
async function atBench(work: (bench: Bench) => Promise<void>): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'library-command-')), heard: Heard[] = [], said: string[] = [];
  const server = createServer((request, reply) => {
    const parts: Buffer[] = [];
    request.on('data', part => parts.push(part)).on('end', () => { const one = { path: request.url!, headers: request.headers, body: JSON.parse(Buffer.concat(parts).toString('utf8')) }; heard.push(one); try { bench.answer(one, reply); } catch { reply.destroy(); } });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const env = { KNOWLEDGE_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, KNOWLEDGE_API_PROJECT_ID: DEMO_SCOPE.projectId, KNOWLEDGE_API_SPACE_ID: DEMO_SCOPE.spaceId, KNOWLEDGE_API_TOKEN: TOKEN };
  const bench: Bench = { heard, said, folder, env, answer: good, out: join(folder, 'out.json'), async go(command, request = GOOD[command]!.request, more = {}) {
    const from = join(folder, 'in.json');
    writeFileSync(from, typeof request === 'string' ? request : JSON.stringify(request));
    const out = more.out ? join(folder, more.out) : bench.out, code = await run([command, '--in', from, '--out', out], { ...env, ...more.env }, line => said.push(line), more.waitMs);
    return { code, result: JSON.parse(readFileSync(out, 'utf8')) };
  } };
  try { await work(bench); } finally { server.closeAllConnections(); await new Promise(done => server.close(done)); rmSync(folder, { recursive: true, force: true }); }
}

test('each of the nine commands goes to its own port with what the contract asks for, and its answer lands in the file', () => atBench(async bench => {
  assert.deepEqual([...COMMANDS.keys()].sort(), Object.keys(GOOD).sort());
  for (const [command, name] of COMMANDS) {
    const { code, result } = await bench.go(command, undefined, { out: `${command}.json` }), { path, headers, body } = bench.heard.at(-1)!;
    assert.equal(code, 0, bench.said.join('\n'));
    assert.deepEqual([result.ok, result.command, result.data, result.warnings], [true, command, JSON.parse(JSON.stringify(GOOD[command]!.data)), ['synthetic']]);
    assert.equal(path, `/api/v2/projects/${DEMO_SCOPE.projectId}/spaces/${DEMO_SCOPE.spaceId}/knowledge${V2_PORTS[name].path}`);
    assert.ok(V2_PORTS[name].request.safeParse(body).success);
    assert.equal(headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(headers['idempotency-key'], result.key ?? undefined);
    assert.equal(result.key === null, ['read-page', 'read-source', 'search', 'claims', 'read-draft'].includes(command), 'only what changes something has a key');
  }
  assert.deepEqual(readdirSync(bench.folder).sort(), [...COMMANDS.keys(), 'in'].sort().map(name => `${name}.json`), 'nothing half written is left behind');
}));

test('a wrong request is not sent, and every wrong cell is named with its reason', () => atBench(async bench => {
  await bench.go('search');
  const { code, result } = await bench.go('put-back', { ...putSource, title: ' ', source: { ...putSource.source, publishedAt: '2026-12-01', custody: { mode: 'copy' } } });
  assert.equal(code, 1);
  assert.deepEqual([result.ok, result.command, result.error.code, result.error.commitStatus], [false, 'put-back', 'REQUEST_WRONG', 'not_committed'], 'the older result is gone');
  assert.deepEqual(result.error.cells.map((cell: { at: string }) => cell.at).sort(), ['source.contentDigest', 'source.custody.mode', 'source.publishedAt', 'title']);
  assert.match(bench.said.at(-1)!, /source\.custody\.mode: .*'managed_copy'/);
  const unknown = await bench.go('take-question', { ...GOOD['take-question']!.request, purpose });
  assert.deepEqual(unknown.result.error.cells, [{ at: '(the whole file)', why: 'Unrecognized key: "purpose"' }]);
  assert.match((await bench.go('search', '{"text": "谁来"接"水", "limit": 5}')).result.error.message, /not JSON: .*line 1 column 14/);
  assert.equal(bench.heard.length, 1);
}));

test('what the library refuses comes back in its own words, cell by cell where it names cells', () => atBench(async bench => {
  const message = V2_PORTS.search.request.safeParse({ text: '', limit: 0, purpose }).error!.message;
  bench.answer = refuse(400, 'INVALID_REQUEST', message);
  const wrong = await bench.go('search');
  assert.equal(wrong.code, 1);
  assert.deepEqual([wrong.result.error.code, wrong.result.error.message, wrong.result.error.httpStatus, wrong.result.error.requestId], ['INVALID_REQUEST', message, 400, 'synthetic-request']);
  assert.deepEqual(wrong.result.error.cells.map((cell: { at: string }) => cell.at), ['text', 'limit']);
  assert.match(bench.said.at(-1)!, /\n {2}limit: Too small/);

  bench.answer = refuse(409, 'QUESTION_LEASE_INVALID', 'This lease does not hold the question, or has ended', { retryable: true });
  const late = await bench.go('put-back');
  assert.deepEqual([late.code, late.result.error.message, late.result.error.cells], [1, 'This lease does not hold the question, or has ended', []]);
  assert.match(late.result.error.next, /get that first/, 'the same request again would only clash again');

  bench.answer = refuse(409, 'IDEMPOTENCY_CONFLICT', 'Same key has different input');
  assert.deepEqual([(await bench.go('put-back')).code, JSON.parse(readFileSync(bench.out, 'utf8')).error.commitStatus], [2, 'unknown'], 'its key comes from what it says, so it was stored before');
  rmSync(bench.out);

  bench.answer = refuse(409, 'KNOWLEDGE_WRITER_REVOKED', 'This writer is shut out');
  assert.match((await bench.go('put-back')).result.error.next, /Nothing is wrong with the request/);

  bench.answer = refuse(503, 'PUT_BACK_UNFINISHED', 'The source is stored, but not what follows from it', { retryable: true, commitStatus: 'committed' });
  const half = await bench.go('put-back');
  assert.deepEqual([half.code, half.result.error.commitStatus], [2, 'committed']);
  assert.match(half.result.error.next, /^It is stored, .* Run the same command again/);

  bench.answer = (_heard, reply) => void reply.writeHead(413, { 'content-type': 'text/html' }).end('<pre>request entity too large</pre>');
  const large = await bench.go('put-back', undefined, { out: 'large.json' });
  assert.deepEqual([large.code, large.result.error.code, large.result.error.message, large.result.error.commitStatus], [1, 'HTTP_413', '<pre>request entity too large</pre>', 'not_committed']);
  bench.answer = (_heard, reply) => void reply.writeHead(404, { 'content-type': 'text/html' }).end('<!DOCTYPE html><pre>Cannot POST</pre>');
  assert.equal((await bench.go('search', undefined, { out: 'closed.json' })).result.error.code, 'PORT_NOT_OPEN');
  bench.answer = refuse(404, 'NOT_FOUND', 'There is no such source to read here');
  assert.equal((await bench.go('read-source', undefined, { out: 'none.json' })).result.error.message, 'There is no such source to read here');
  bench.answer = (_heard, reply) => void reply.writeHead(502).end();
  assert.deepEqual([(await bench.go('put-back', undefined, { out: 'bad.json' })).result.error.commitStatus, (await bench.go('search', undefined, { out: 'bad-read.json' })).result.error.commitStatus], ['unknown', 'not_committed']);
}));

test('the same file put back again carries the same key; asking and taking get a new one each time', () => atBench(async bench => {
  let files = 0;
  const keyOf = async (command: string, request?: unknown) => { const { result } = await bench.go(command, request, { out: `${files++}.json` }); assert.ok(result.key); assert.equal(bench.heard.at(-1)!.headers['idempotency-key'], result.key); return result.key; };
  const { source: sent, ...rest } = putSource, first = await keyOf('put-back');
  assert.equal(await keyOf('put-back', { source: sent, ...rest }), first, 'the order of the cells does not matter');
  assert.notEqual(await keyOf('put-back', { ...putSource, title: '另一张告示' }), first);
  for (const command of ['ask', 'take-question', 'put-question']) assert.notEqual(await keyOf(command), await keyOf(command));
}));

test('what is done already is not sent anew, and its answer is not wiped out; what only reads is read anew', () => atBench(async bench => {
  for (const command of ['take-question', 'ask', 'put-question', 'put-back']) {
    const out = `${command}.json`, first = await bench.go(command, undefined, { out }), sent = bench.heard.length;
    const again = await bench.go(command, undefined, { out });
    assert.deepEqual([again.code, again.result, bench.heard.length], [0, first.result, sent], command);
    assert.match(bench.said.at(-1)!, command.startsWith('put') ? /already done.* would only get the same answer/ : /already done.* name another result file/);
    assert.doesNotMatch(bench.said.at(-1)!, /lease/);
    for (const [name, wrong] of [['KNOWLEDGE_API_TOKEN', ''], ['KNOWLEDGE_API_URL', 'http://example.com']] as const) {
      const { code, result } = await bench.go(command, undefined, { out, env: { [name]: wrong } });
      assert.deepEqual([code, result], [1, first.result], 'whoever has no token does not lose the answer');
    }
    for (const other of ['search', 'put-back']) {
      const { code, result } = await bench.go(other, other === 'search' ? undefined : { ...putSource, title: '另一张告示' }, { out });
      assert.deepEqual([code, result, bench.heard.length], [1, first.result, sent], 'nor does another request wipe it out');
      assert.match(bench.said.at(-1)!, /EARLIER_ANSWER_KEPT[^]*name another file/);
    }
  }
  for (const command of ['search', 'read-page', 'read-source']) { const sent = bench.heard.length; await bench.go(command); await bench.go(command); assert.equal(bench.heard.length, sent + 2); }
}));

test('"no question now" is asked again, and a lease that has ended is not passed off as good', () => atBench(async bench => {
  const taken = (assignment: unknown): Answer => (_heard, reply) => void reply.writeHead(200, { 'content-type': 'application/json' }).end(enveloped({ assignment }));
  bench.answer = taken(null);
  assert.deepEqual((await bench.go('take-question')).result.data, { assignment: null });
  const { assignment } = GOOD['take-question']!.data as any;
  bench.answer = taken({ ...assignment, lease: { ...lease, expiresAt: '2020-01-01T09:00:00+08:00' } });
  const { result } = await bench.go('take-question');
  assert.deepEqual([bench.heard.length, result.data.assignment.lease.id], [2, lease.id], 'a question that came later is found');
  assert.notEqual(bench.heard[0]!.headers['idempotency-key'], bench.heard[1]!.headers['idempotency-key'], 'with the old key it would hear the old answer');
  assert.equal((await bench.go('take-question')).code, 0);
  assert.equal(bench.heard.length, 2);
  assert.match(bench.said.at(-1)!, /the lease in it has ended.* name another result file/);
}));

test('an answer or a key from one library is not taken for one from another', () => atBench(async bench => {
  const other = { KNOWLEDGE_API_URL: 'http://127.0.0.1:1' };
  const done = (await bench.go('put-back')).result;
  bench.answer = (_heard, reply) => void reply.destroy();
  const open = (await bench.go('take-question', undefined, { out: 'lost.json' })).result;
  for (const [command, out, before] of [['put-back', 'out.json', done], ['take-question', 'lost.json', open]] as const) {
    const { code, result } = await bench.go(command, undefined, { out, env: other });
    assert.notEqual(code, 0);
    assert.deepEqual(result, before);
    assert.match(bench.said.at(-1)!, new RegExp(`ANOTHER_LIBRARY[^]*${bench.env.KNOWLEDGE_API_URL}`));
  }
  assert.equal(bench.heard.length, 2);
}));

test('an answer that cannot be written is not lost: the same command gets it again', { skip: process.getuid?.() === 0 }, () => atBench(async bench => {
  const answer = bench.answer;
  bench.answer = (heard, reply) => { chmodSync(bench.folder, 0o500); answer(heard, reply); };
  const from = join(bench.folder, 'in.json'), args = ['take-question', '--in', from, '--out', bench.out], say = (line: string) => void bench.said.push(line);
  writeFileSync(from, JSON.stringify(GOOD['take-question']!.request));
  assert.equal(await run(args, bench.env, say), 2);
  chmodSync(bench.folder, 0o700);
  assert.match(bench.said.at(-1)!, /it was done, but the answer could not be written.* Run the same command again/);
  bench.answer = answer;
  assert.equal(await run(args, bench.env, say), 0);
  assert.equal(new Set(bench.heard.map(({ headers }) => headers['idempotency-key'])).size, 1);
  assert.equal(JSON.parse(readFileSync(bench.out, 'utf8')).data.assignment.lease.id, lease.id);
  writeFileSync(from, JSON.stringify(GOOD['ask']!.request)); chmodSync(bench.folder, 0o300);
  const asked = await run(['ask', '--in', from, '--out', join(bench.folder, 'ask.json')], bench.env, say);
  chmodSync(bench.folder, 0o700);
  assert.equal(asked, 0, 'a folder that cannot be opened for the last step is still written to');
}));

test('after a lost answer the same command goes on with the same key, however often it takes', () => atBench(async bench => {
  let before: any;
  const wrongToken = { KNOWLEDGE_API_TOKEN: '' }, nobodyThere = { KNOWLEDGE_API_URL: 'http://127.0.0.1:1' }, held = () => { const { key, error } = JSON.parse(readFileSync(bench.out, 'utf8')); return [key, error.commitStatus]; };
  bench.answer = (_heard, reply) => { before = JSON.parse(readFileSync(bench.out, 'utf8')); reply.destroy(); };
  const lost = await bench.go('take-question'), key = lost.result.key;
  assert.deepEqual([before.ok, before.error.code, before.error.commitStatus, before.key], [false, 'NO_REPLY_YET', 'unknown', key], 'written down before the answer is due');
  assert.deepEqual([lost.code, lost.result.error.code, lost.result.error.commitStatus], [2, 'REPLY_LOST', 'unknown']);
  assert.match(lost.result.error.next, /Run the same command again/);

  for (const env of [wrongToken, nobodyThere]) {
    assert.equal((await bench.go('take-question', undefined, { env })).code, 2, 'not getting through settles nothing');
    assert.deepEqual(held(), [key, 'unknown']);
  }
  for (const answer of [refuse(401, 'UNAUTHORIZED', 'Authenticated token required'), refuse(409, 'KNOWLEDGE_WRITER_REVOKED', 'This writer is shut out'), refuse(503, 'BUSY', 'Come back later', { retryable: true })]) {
    bench.answer = answer;
    const { code, result } = await bench.go('take-question');
    assert.deepEqual([code, held()], [2, [key, 'unknown']]);
    assert.match(result.error.next, /[Rr]un the same command again/);
    assert.doesNotMatch(result.error.next, /Nothing was stored/);
  }

  bench.answer = refuse(409, 'IDEMPOTENCY_CONFLICT', 'Same key has different input');
  const clash = await bench.go('take-question');
  assert.deepEqual([clash.code, held()], [2, [key, 'unknown']], 'a key that is taken tells that something was done');
  assert.match(clash.result.error.next, /^Something was done under this key before.* tell whoever runs the library/);

  const sent = bench.heard.length, other = await bench.go('take-question', { ...GOOD['take-question']!.request, leaseSeconds: 60 });
  assert.equal(other.code, 2);
  assert.match(bench.said.at(-1)!, /EARLIER_STILL_OPEN/);
  assert.deepEqual([held(), bench.heard.length], [[key, 'unknown'], sent], 'another request does not wipe it out');
  assert.equal(await run(['take-question', '--in', join(bench.folder, 'in.json'), '--out', bench.out, '--wait'], bench.env, line => bench.said.push(line)), 2);
  assert.deepEqual(held(), [key, 'unknown']);

  bench.answer = good;
  const done = await bench.go('take-question');
  assert.deepEqual([done.code, done.result.ok, done.result.key], [0, true, key]);
  assert.ok(bench.heard.every(({ headers }) => headers['idempotency-key'] === key));

  bench.answer = (_heard, reply) => void reply.destroy();
  const slept = await bench.go('take-question', undefined, { out: 'slept.json' });
  bench.answer = refuse(409, 'QUESTION_LEASE_INVALID', 'This lease has ended; take again with a new key', { retryable: true });
  const ended = await bench.go('take-question', undefined, { out: 'slept.json' });
  assert.deepEqual([ended.code, ended.result.key], [1, slept.result.key]);
  assert.match(ended.result.error.next, /^A question was taken, but its lease has ended .* Run the same command again to take the next one/);
  bench.answer = good;
  assert.notEqual((await bench.go('take-question', undefined, { out: 'slept.json' })).result.key, slept.result.key);

  bench.answer = (_heard, reply) => void reply.destroy();
  await bench.go('put-back', undefined, { out: 'late.json' });
  bench.answer = refuse(409, 'QUESTION_LEASE_INVALID', 'This lease does not hold the question, or has ended', { retryable: true });
  const late = await bench.go('put-back', undefined, { out: 'late.json' });
  assert.deepEqual([late.code, late.result.error.commitStatus], [1, 'not_committed'], 'the library looked, so it is settled');
}));

test('a fault inside the library is not taken for its word that nothing was done', () => atBench(async bench => {
  for (const [status, code] of [[500, 'INTERNAL_ERROR'], [503, 'SOURCE_OWNER_UNCONNECTED']] as const) {
    const out = `${status}.json`;
    bench.answer = refuse(status, code, 'The page beside the question could not be read');
    const taken = await bench.go('take-question', undefined, { out });
    assert.deepEqual([taken.code, taken.result.error.commitStatus], [2, 'unknown'], 'a question may have been taken before it broke');
    bench.answer = good;
    assert.equal((await bench.go('take-question', undefined, { out })).result.key, taken.result.key);
  }
  bench.answer = refuse(501, 'PUT_BACK_KIND_UNSUPPORTED', 'This library does not take a report yet');
  assert.equal((await bench.go('put-back')).code, 1);
}));

test('what broke on the way is told apart', () => atBench(async bench => {
  bench.answer = (_heard, reply) => { reply.writeHead(200).write('{"half":'); setImmediate(() => reply.destroy()); };
  assert.equal((await bench.go('put-back', undefined, { out: 'half.json' })).result.error.code, 'REPLY_LOST');
  bench.answer = () => {};
  const slow = await bench.go('ask', undefined, { waitMs: 50, out: 'slow.json' });
  assert.deepEqual([slow.code, slow.result.error.message], [2, 'No reply within 0.05 seconds']);
  const nobody = await bench.go('put-back', undefined, { env: { KNOWLEDGE_API_URL: 'http://127.0.0.1:1' }, out: 'nobody.json' });
  assert.deepEqual([nobody.code, nobody.result.error.code, nobody.result.error.commitStatus], [1, 'LIBRARY_NOT_RUNNING', 'not_committed']);
}));

test('an answer out of shape, or about another space, is not taken for one', () => atBench(async bench => {
  bench.answer = (_heard, reply) => void reply.end(enveloped({ passages: [], sentences: 'none' }));
  const odd = await bench.go('search');
  assert.deepEqual([odd.code, odd.result.error.code, odd.result.error.cells[0].at], [1, 'REPLY_NOT_UNDERSTOOD', 'data.sentences']);
  const newer = { assignment: { question, lease: { ...lease, id: undefined }, known: [], missing: [], lookFor: [], tried: [] } };
  bench.answer = (_heard, reply) => void reply.end(enveloped(newer));
  const taken = await bench.go('take-question', undefined, { out: 'taken.json' });
  assert.deepEqual([taken.code, taken.result.error.reply.data.assignment.question.id], [2, question.id], 'what was taken is not lost with it');
  bench.answer = (_heard, reply) => void reply.end(enveloped(GOOD['put-back']!.data, { effectiveScope: { ...DEMO_SCOPE, spaceId: 'another' } }));
  const other = await bench.go('put-back');
  assert.deepEqual([other.code, other.result.error.commitStatus], [2, 'unknown']);
}));

test('the digest of the text is filled in when it is left out, and never put right when it is wrong', () => atBench(async bench => {
  await bench.go('put-back');
  assert.equal(bench.heard.at(-1)!.body.source.contentDigest, createHash('sha256').update(text).digest('hex'));
  await bench.go('put-back', { ...putSource, source: { ...putSource.source, contentDigest: 'a'.repeat(64) } }, { out: 'given.json' });
  assert.equal(bench.heard.at(-1)!.body.source.contentDigest, 'a'.repeat(64));
}));

test('the token is never repeated: not from the command line, not from its file, not when the library echoes it', () => atBench(async bench => {
  const file = join(bench.folder, 'token'), written = () => `${bench.said.join('\n')}\n${readFileSync(bench.out, 'utf8')}`;
  bench.answer = refuse(401, 'UNAUTHORIZED', `Who is Bearer ${TOKEN}?`);
  const echoed = await bench.go('search');
  assert.equal(echoed.result.error.message, 'Who is Bearer [token]?');
  for (const status of [200, 302, 400, 500]) {
    bench.answer = (_heard, reply) => void reply.writeHead(status, { 'content-type': 'text/html' }).end(`${'x'.repeat(980)}${TOKEN}`);
    await bench.go('search');
    assert.ok(!written().includes(TOKEN.slice(0, 15)), `nor half of it, where a long answer is cut short: ${status}`);
  }
  assert.equal(await run(['search', '--token', TOKEN, '--in', 'a', '--out', bench.out], bench.env, line => bench.said.push(line)), 1);
  assert.ok(bench.said.at(-1)!.includes(USAGE));
  writeFileSync(file, `${TOKEN}\n`); chmodSync(file, 0o644);
  const fromFile = { KNOWLEDGE_API_TOKEN: '', KNOWLEDGE_API_TOKEN_FILE: file }, sent = bench.heard.length;
  assert.match((await bench.go('search', undefined, { env: fromFile })).result.error.message, /chmod 600/);
  assert.match((await bench.go('search', TOKEN)).result.error.message, /is not JSON$/, 'the token file named by mistake');
  for (const token of ['', 'short', `${TOKEN} ${TOKEN}`, `${TOKEN}\r\nx-more: 1`]) assert.equal((await bench.go('search', undefined, { env: { KNOWLEDGE_API_TOKEN: token } })).result.error.code, 'SETTINGS_WRONG');
  assert.equal((await bench.go('search', undefined, { env: { KNOWLEDGE_API_TOKEN_FILE: file } })).result.error.code, 'SETTINGS_WRONG', 'two tokens are one too many');
  assert.equal(bench.heard.length, sent);
  chmodSync(file, 0o600); bench.answer = good;
  assert.equal((await bench.go('search', undefined, { env: fromFile })).code, 0);
  assert.equal(bench.heard.at(-1)!.headers.authorization, `Bearer ${TOKEN}`);
  for (const args of [['search', '--in', join(bench.folder, 'in.json')], ['search']]) assert.equal(await run([...args, '--out', file], { ...bench.env, ...fromFile }, line => bench.said.push(line)), 1);
  assert.equal(readFileSync(file, 'utf8'), `${TOKEN}\n`, 'the token file is not written over');
  assert.ok(!written().includes(TOKEN));
}));

test('it talks to this machine only, and follows nobody elsewhere', () => atBench(async bench => {
  const port = new URL(bench.env.KNOWLEDGE_API_URL!).port;
  for (const url of ['', 'library', 'https://127.0.0.1:1', 'http://example.com', `http://127.0.0.1.example.com:${port}`, `http://0.0.0.0:${port}`, 'http://10.0.0.1', `http://someone:secret-word@127.0.0.1:${port}`, `http://127.0.0.1:${port}/elsewhere`]) {
    const { code, result } = await bench.go('search', undefined, { env: { KNOWLEDGE_API_URL: url } });
    assert.deepEqual([code, ['SETTINGS_WRONG', 'ADDRESS_NOT_LOCAL'].includes(result.error.code)], [1, true], url);
  }
  assert.ok(!bench.said.join('\n').includes('secret-word'));
  assert.equal(bench.heard.length, 0);
  bench.answer = (_heard, reply) => void reply.writeHead(307, { location: `${bench.env.KNOWLEDGE_API_URL}/elsewhere` }).end();
  assert.equal((await bench.go('search')).result.error.code, 'HTTP_307');
  assert.equal(bench.heard.length, 1);
}));

test('what it is not told clearly, it does not guess', () => atBench(async bench => {
  const from = join(bench.folder, 'in.json'), say = (line: string) => void bench.said.push(line);
  writeFileSync(from, JSON.stringify(GOOD['search']!.request));
  for (const args of [[], ['search'], ['search', '--in', from]]) assert.equal(await run(args, bench.env, say), 1, args.join(' '));
  for (const args of [['map', '--in', from], ['search', 'ask', '--in', from], ['search', '--in', from, '--wait'], ['search']]) {
    writeFileSync(bench.out, JSON.stringify({ command: 'search', library: null, key: null, request: 'older', ok: true, data: {} }));
    assert.equal(await run([...args, '--out', bench.out], bench.env, say), 1, args.join(' '));
    assert.equal(JSON.parse(readFileSync(bench.out, 'utf8')).error.code, 'ARGUMENTS_WRONG', 'the older result is gone');
  }
  assert.ok(bench.said.every(line => line.includes(USAGE)));
  for (const asked of [from, join(bench.folder, 'not-there.json')]) {
    assert.equal(await run(['search', '--in', asked, '--out', from], bench.env, say), 1);
    assert.match(bench.said.at(-1)!, /holds something that is not a result/);
  }
  assert.equal(await run(['search', '--in', from, '--out', join(bench.folder, 'missing', 'out.json')], bench.env, say), 1);
  assert.match(bench.said.at(-1)!, /cannot be written/);
  assert.deepEqual(JSON.parse(readFileSync(from, 'utf8')), GOOD['search']!.request);
  assert.equal(bench.heard.length, 0);
}));

test('as a program of its own it does the same, whatever proxy the environment names', () => atBench(async bench => {
  const from = join(bench.folder, 'in.json'), program = fileURLToPath(new URL('../src/command.ts', import.meta.url));
  writeFileSync(from, JSON.stringify(GOOD['take-question']!.request));
  const start = (args: string[]) => new Promise<{ code: number | null; words: string }>(done => {
    const child = spawn(process.execPath, ['--import', 'tsx', program, ...args], { env: { ...process.env, ...bench.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://127.0.0.1:1', http_proxy: 'http://127.0.0.1:1', NO_PROXY: '', no_proxy: '' } });
    let words = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { words += part; });
    child.on('close', code => done({ code, words }));
  });
  assert.deepEqual(await start(['take-question', '--in', from, '--out', bench.out]), { code: 0, words: 'take-question: done. The answer is in the file named by --out.\n' });
  assert.equal(JSON.parse(readFileSync(bench.out, 'utf8')).data.assignment.lease.id, lease.id);
  assert.equal((await start(['--help'])).code, 1);
}));
