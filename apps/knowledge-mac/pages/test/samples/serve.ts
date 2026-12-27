// The sample as a running service, for trying the app against: it answers over HTTP on this machine alone, and only to the token it makes up when it starts.
//   node --import tsx pages/test/samples/serve.ts <file> [answer]     writes the connection file to pick in the app, and serves until it is stopped
// `answer` puts one of the conclusions in answers.ts on the harbour instead of its own: two, three, four, bare, full, review, unsaid.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { V2_BASE_PATH, V2_PORTS } from '@commerce/knowledge-contracts/v2';
import { sampleLibrary } from '../../src/sample/index.ts';
import type { Port } from '../../src/service.ts';
import { answers } from './answers.ts';
import { closed, refuse, service, SPACE } from './service.ts';

const [, , file, answer] = process.argv, token = randomBytes(24).toString('hex'), other = answer === undefined ? () => ({}) : answers[answer as keyof typeof answers];
if (!file || !other) { console.error(file ? `There is no answer called ${answer}` : 'Say where to write the connection file'); process.exit(1); }
const { send } = service({ ...sampleLibrary(), ...other() });
const base = V2_BASE_PATH.replace(':projectId', SPACE.projectId).replace(':spaceId', SPACE.spaceId), ports = new Map(Object.entries(V2_PORTS).map(([name, { path }]) => [base + path, name as Port]));
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1'), port = ports.get(url.pathname), parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  const body = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}, known = request.headers.authorization === `Bearer ${token}`;
  const reply = !known ? refuse(401, 'UNAUTHENTICATED') : !port ? closed() : (body.purpose ?? url.searchParams.get('purpose')) !== SPACE.purpose ? refuse(403, 'POLICY_DENIED') : await send(port, body);
  console.log(`${request.method} ${url.pathname.slice(base.length)} ${reply.status}`);
  response.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body);
});
server.listen(0, '127.0.0.1', () => {
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  writeFileSync(file, JSON.stringify({ baseUrl: address, ...SPACE, token }), { mode: 0o600 });
  console.log(`${address} → ${file}`);
});
