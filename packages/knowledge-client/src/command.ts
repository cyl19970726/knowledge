import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { CommitStatusSchema, ScopeSchema, type ApiError, type Scope } from '@commerce/knowledge-contracts';
import { EnvelopeV2Schema, V2_BASE_PATH, V2_PORTS } from '@commerce/knowledge-contracts/v2';

/**
 * The hand with which an agent outside reaches the library: one subcommand per port, a JSON file in, a JSON file out.
 * It checks both against the contract, passes on what the library says, and knows nothing about any subject.
 */
type PortName = keyof typeof V2_PORTS;
/** The five ports, plus the reads that work outside needs. */
const OPEN = ['ask', 'readPage', 'readSource', 'search', 'claims', 'readDraft', 'putBack', 'putQuestion', 'takeQuestion'] as const satisfies readonly PortName[];
export const COMMANDS: ReadonlyMap<string, PortName> = new Map(OPEN.map(name => [V2_PORTS[name].path.slice(1), name]));
/** These start or change something, so they carry a key: the same key again gives the same answer and never does it twice. */
const KEYED: ReadonlySet<PortName> = new Set(['ask', 'putBack', 'putQuestion', 'takeQuestion']);
const WAIT_MS = 10 * 60_000;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '[::1]', 'localhost']);

export const USAGE = `Usage: <command> --in request.json --out result.json
One result file for each request. When in doubt, run the same command again: what is done already is not done twice.
Commands: ${[...COMMANDS.keys()].join(', ')}
Settings, all from the environment: KNOWLEDGE_API_URL (this machine only), KNOWLEDGE_API_PROJECT_ID, KNOWLEDGE_API_SPACE_ID,
and the token in KNOWLEDGE_API_TOKEN_FILE or KNOWLEDGE_API_TOKEN, never on the command line.`;

/** One cell that is wrong, and why. */
export interface Cell { at: string; why: string }
export interface Refusal {
  code: string; message: string; cells: Cell[];
  /** `unknown` means that it may have been stored. */
  commitStatus: ApiError['commitStatus'];
  /** What to do now, in words. */
  next: string;
  httpStatus?: number; requestId?: string;
  /** What came back, when it does not keep to the contract, so that nothing in it is lost. */
  reply?: unknown;
}
/**
 * What `--out` holds. It is written before the request goes out and again when it is over.
 * `command` is null when none was named, `library` as long as no address was read, `key` for what only reads, `request` as long as there is no request to speak of.
 */
export type Outcome = { command: string | null; library: string | null; key: string | null; request: string | null } & ({ ok: true; observedAt: string; warnings: string[]; data: unknown } | { ok: false; error: Refusal });

class Refused extends Error {
  constructor(readonly refusal: Refusal) { super(refusal.message); }
}
const notSent = (code: string, message: string, cells: Cell[] = []) =>
  new Refused({ code, message, cells, commitStatus: 'not_committed', next: 'Nothing was sent. Put this right and run it again.' });

type Issue = { path: PropertyKey[]; message: string; errors?: Issue[][] };
/** An alternative that fits nowhere says so for each of its forms. */
const cellsOf = (issues: readonly Issue[], above: readonly PropertyKey[] = []): Cell[] => issues.flatMap(({ path, message, errors }) =>
  errors?.length ? errors.flatMap(form => cellsOf(form, [...above, ...path])) : [{ at: [...above, ...path].map(String).join('.') || '(the whole file)', why: message }]);

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}
/** The parser quotes what it stumbled over. That helps with a broken request, and would give away a token file named by mistake. */
function readRequest(file: string): unknown {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { throw notSent('REQUEST_UNREADABLE', 'The file named by --in cannot be read'); }
  text = text.replace(/^\uFEFF/, '').trim();
  try { return JSON.parse(text); } catch (error) {
    throw notSent('REQUEST_NOT_JSON', `The file named by --in is not JSON${text.startsWith('{') && error instanceof Error ? `: ${error.message}` : ''}`);
  }
}

function readToken(env: NodeJS.ProcessEnv): string {
  const file = env.KNOWLEDGE_API_TOKEN_FILE?.trim(), given = env.KNOWLEDGE_API_TOKEN?.trim();
  if (!file === !given) throw notSent('SETTINGS_WRONG', 'Set either KNOWLEDGE_API_TOKEN_FILE or KNOWLEDGE_API_TOKEN, and only one of them');
  let token = given;
  if (file) try {
    if (process.platform !== 'win32' && (statSync(file).mode & 0o077) !== 0) throw notSent('SETTINGS_WRONG', 'Others can read the token file: run chmod 600 on it');
    token = readFileSync(file, 'utf8').trim();
  } catch (error) { throw error instanceof Refused ? error : notSent('SETTINGS_WRONG', 'The file named by KNOWLEDGE_API_TOKEN_FILE cannot be read'); }
  if (!token || !/^[\w.~+/=-]{24,}$/.test(token)) throw notSent('SETTINGS_WRONG', 'The token must be one word of at least 24 letters, digits or any of - . _ ~ + / =');
  return token;
}
/** None of these messages repeats the address, because an address can hold a password. */
function readAddress(env: NodeJS.ProcessEnv): URL {
  const given = env.KNOWLEDGE_API_URL?.trim() ?? '';
  if (!URL.canParse(given)) throw notSent('SETTINGS_WRONG', 'KNOWLEDGE_API_URL is missing or is no address, such as http://127.0.0.1:4311');
  const url = new URL(given);
  if (url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname)) throw notSent('ADDRESS_NOT_LOCAL', 'KNOWLEDGE_API_URL must be http on this machine: 127.0.0.1, [::1] or localhost');
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw notSent('SETTINGS_WRONG', 'KNOWLEDGE_API_URL takes a host and a port, nothing more');
  return url;
}
function readScope(env: NodeJS.ProcessEnv): Scope {
  const scope = ScopeSchema.safeParse({ projectId: env.KNOWLEDGE_API_PROJECT_ID, spaceId: env.KNOWLEDGE_API_SPACE_ID });
  if (!scope.success) throw notSent('SETTINGS_WRONG', 'KNOWLEDGE_API_PROJECT_ID or KNOWLEDGE_API_SPACE_ID is missing or wrong', cellsOf(scope.error.issues as Issue[]));
  return scope.data;
}

/** The one cell nobody can fill in by hand. A digest that is given is left alone, and the library checks it. */
function withDigest(input: unknown): unknown {
  const read = z.looseObject({ what: z.literal('source'), source: z.looseObject({ contentDigest: z.undefined().optional(), custody: z.looseObject({ text: z.string() }) }) }).safeParse(input);
  if (!read.success) return input;
  const { source } = read.data;
  return { ...read.data, source: { ...source, contentDigest: sha256(source.custody.text) } };
}
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** No proxy and no redirect: `node:http` follows none, and an agent of its own takes none from the environment. */
const post = (url: URL, headers: Record<string, string>, body: string, waitMs: number) => new Promise<{ status: number; text: string }>((done, fail) => {
  const call = request(url, { method: 'POST', agent: false, headers, signal: AbortSignal.timeout(waitMs) }, reply => {
    const parts: Buffer[] = [];
    reply.on('data', (part: Buffer) => parts.push(part)).on('error', fail).on('end', () => done({ status: reply.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }));
  });
  call.on('error', fail).end(body);
});

/** The library marks every clash as worth another try, but a lease that has ended or a version that has moved on stays that way. */
const CLASH = 'Nothing was stored. This clashes with what the library holds now, such as a lease that has ended or a newer version: get that first, then send a corrected request.';
/** Asked again with its old key, the library no longer hands out a lease that has ended. By then someone else may hold the question. */
const EXPIRED = 'A question was taken, but its lease has ended since and it went back in line. Run the same command again to take the next one.';
/** The library's own right to write is gone. It says so before it looks at the key or at the request. */
const SHUT_OUT = 'KNOWLEDGE_WRITER_REVOKED';
/** Only said of a key under which something was done before, so it never means that nothing was stored. */
const KEY_TAKEN = 'IDEMPOTENCY_CONFLICT';
const AGAIN = 'Run the same command again: it is never done twice.';
function whatNext(commitStatus: ApiError['commitStatus'], retryable: boolean): string {
  if (commitStatus === 'unknown') return `Nobody knows whether it was done. ${AGAIN} If it goes on failing, tell whoever runs the library.`;
  if (commitStatus === 'committed') return `It is stored, but what follows from it is not finished. ${AGAIN}`;
  return retryable ? `Nothing was stored. Wait a little. ${AGAIN}` : 'Nothing was stored. The same request would be refused again: change what is named here first.';
}
/** Looser than the contract, because a refusal that is slightly out of shape still has to be heard. */
const RefusalSchema = z.looseObject({ code: z.string(), message: z.string(), retryable: z.boolean().catch(false), commitStatus: CommitStatusSchema.optional(), requestId: z.string().optional() });
const IssuesSchema = z.array(z.looseObject({ path: z.array(z.union([z.string(), z.number()])), message: z.string() })).min(1);
function refusalOf(name: PortName, status: number, text: string): Refusal {
  const keyed = KEYED.has(name), said = RefusalSchema.safeParse(parseJson(text)), unclear = keyed && (status < 400 || status >= 500) ? 'unknown' : 'not_committed';
  if (!said.success && status === 404) return { code: 'PORT_NOT_OPEN', message: 'This library does not open this port', cells: [], commitStatus: 'not_committed', next: 'Nothing was done. Go on without it, and tell whoever runs the library.', httpStatus: status };
  if (!said.success) return { code: `HTTP_${status}`, message: text.trim().slice(0, 1000) || 'The library answered without a word', cells: [], commitStatus: unclear, next: whatNext(unclear, false), httpStatus: status };
  const { code, message, retryable, requestId } = said.data;
  // The library says `not_committed` for every fault that names nothing else, also for one that came after a question was already taken.
  const claimed = said.data.commitStatus ?? unclear, commitStatus = keyed && status >= 500 && status !== 501 && claimed === 'not_committed' || code === KEY_TAKEN ? 'unknown' : claimed, issues = IssuesSchema.safeParse(parseJson(message));
  return { code, message, cells: issues.success ? cellsOf(issues.data as Issue[]) : [], commitStatus, next: code === SHUT_OUT ? 'Nothing was stored. Nothing is wrong with the request: the library itself may not write now. Tell whoever runs it.' : code === KEY_TAKEN ? 'Something was done under this key before, and the library takes this request for another one. Leave it as it is and tell whoever runs the library.' : name === 'takeQuestion' && code === 'QUESTION_LEASE_INVALID' ? EXPIRED : status === 409 && commitStatus === 'not_committed' ? CLASH : whatNext(commitStatus, retryable), httpStatus: status, requestId };
}

async function send(name: PortName, settings: { url: URL; scope: Scope; token: string; waitMs: number }, input: unknown, key: string | null): Promise<{ ok: true; observedAt: string; warnings: string[]; data: unknown }> {
  const { url, scope, token, waitMs } = settings, command = V2_PORTS[name].path.slice(1);
  const path = V2_BASE_PATH.replace(':projectId', () => encodeURIComponent(scope.projectId)).replace(':spaceId', () => encodeURIComponent(scope.spaceId));
  const { status, text } = await post(new URL(`${path}/${command}`, url), { accept: 'application/json', 'content-type': 'application/json',
    authorization: `Bearer ${token}`, ...key === null ? {} : { 'idempotency-key': key } }, JSON.stringify(input), waitMs)
    // The token is hidden before anything is cut short, or half of it could stay.
    .then(reply => ({ ...reply, text: reply.text.replaceAll(token, '[token]') })).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ECONNREFUSED') throw new Refused({ code: 'LIBRARY_NOT_RUNNING', message: 'Nothing answers at KNOWLEDGE_API_URL', cells: [], commitStatus: 'not_committed', next: `Nothing was sent. Start the library first. ${AGAIN}` });
    const commitStatus = key === null ? 'not_committed' as const : 'unknown' as const;
    throw new Refused({ code: 'REPLY_LOST', message: error.code === 'ABORT_ERR' ? `No reply within ${waitMs / 1000} seconds` : `The connection broke before the reply was in (${error.code ?? error.name})`, cells: [], commitStatus, next: whatNext(commitStatus, true) });
  });
  if (status !== 200) throw new Refused(refusalOf(name, status, text));
  const heard = parseJson(text), read = EnvelopeV2Schema<z.ZodTypeAny>(V2_PORTS[name].result).safeParse(heard), theirs = read.data?.effectiveScope;
  if (!read.success || theirs?.projectId !== scope.projectId || theirs.spaceId !== scope.spaceId)
    throw new Refused({ code: 'REPLY_NOT_UNDERSTOOD', message: read.success ? 'The reply is about another project or space' : 'The reply does not keep to the contract this command was built with',
      cells: read.success ? [] : cellsOf(read.error.issues as Issue[]).slice(0, 20), commitStatus: key === null ? 'not_committed' : 'unknown', httpStatus: status, ...read.success ? {} : { reply: heard ?? text.slice(0, 1000) },
      next: `The library did answer, so sending it again will not help. Tell whoever runs it: the two may not be the same version.` });
  const { observedAt, warnings, data } = read.data;
  return { ok: true, observedAt, warnings, data };
}

const OPTIONS = { in: { type: 'string' }, out: { type: 'string' } } as const;
function readArguments(argv: readonly string[]) {
  const { values, positionals } = parseArgs({ args: [...argv], strict: false, options: OPTIONS }), given = (value: unknown) => typeof value === 'string' && value ? value : null;
  return { name: positionals.length === 1 ? COMMANDS.get(positionals[0]!) ?? null : null, from: given(values.in), out: given(values.out), clear: Object.entries(values).every(([option, value]) => Object.hasOwn(OPTIONS, option) && given(value)) };
}

const HeldSchema = z.looseObject({ ok: z.boolean(), command: z.string().nullable(), library: z.string().nullable(), key: z.string().regex(/^[\x21-\x7e]{1,200}$/).nullable(), request: z.string().nullable(),
  data: z.unknown().optional(), error: z.looseObject({ commitStatus: CommitStatusSchema }).optional() });
const TakenSchema = z.looseObject({ assignment: z.looseObject({ lease: z.looseObject({ expiresAt: z.string() }) }).nullable() });
interface Kept { key: string; request: string; library: string | null; done: boolean; leaseEnded: boolean }
/**
 * What the file named by `--out` holds already. `free`: nothing, or a result of this command; anything else, such as the request or the token, is never written over.
 * `kept`: a request with a key that was done, or that went out and was never settled. The first is not sent again, the second goes on with its key, and
 * no other request may wipe either out: with it would go the key, or the only lease on a question. "There is no question now" is not kept: it holds
 * nothing to lose, and it has to be asked again.
 */
function readHeld(out: string | null): { free: boolean; kept: Kept | null } {
  let text = '';
  try { text = out ? readFileSync(out, 'utf8') : ''; } catch (error) { return { free: (error as NodeJS.ErrnoException).code === 'ENOENT', kept: null }; }
  const held = HeldSchema.safeParse(parseJson(text)).data, free = !text.trim() || held !== undefined;
  if (!held?.key || !held.request) return { free, kept: null };
  const { key, request, library, ok: done, error, data, command } = held, taken = done && command === 'take-question' ? TakenSchema.safeParse(data).data : undefined;
  if (done ? taken?.assignment === null : !error || error.commitStatus === 'not_committed') return { free, kept: null };
  return { free, kept: { key, request, library, done, leaseEnded: Date.parse(taken?.assignment?.lease.expiresAt ?? '') <= Date.now() } };
}
/**
 * What is put back is known by what it says, so the same file is the same sending even when the result file is gone; the contract has already put
 * its cells in order. Asking and taking get a new key each time, or the library would repeat an old answer; a question it already has it merges itself.
 */
const newKey = (name: PortName, request: string) => !KEYED.has(name) ? null : name === 'putBack' ? `put-back-${request}` : `${V2_PORTS[name].path.slice(1)}-${randomUUID()}`;

/** What is put back or proposed twice stays one, whatever file it is sent from. */
const ONCE_MORE: Partial<Record<PortName, string>> = { ask: 'To ask once more, name another result file.', takeQuestion: 'To take another question, name another result file.' };

/** 0: done. 1: not done, and nothing was stored. 2: it may have been done, or only half. After 1 and 2 the result says what to do next. */
export async function run(argv: readonly string[], env: NodeJS.ProcessEnv, say: (line: string) => void, waitMs = WAIT_MS): Promise<0 | 1 | 2> {
  const { name, from, out, clear } = readArguments(argv), command = name && V2_PORTS[name].path.slice(1), { free, kept } = readHeld(out), open = kept && !kept.done;
  let token: string | null = null, library: string | null = null, key: string | null = null, request: string | null = null;
  const hide = (text: string) => token === null ? text : text.replaceAll(token, '[token]');
  const write = (outcome: { ok: true; observedAt: string; warnings: string[]; data: unknown } | { ok: false; error: Refusal }) => {
    if (!out || !free) return;
    const part = `${out}.${process.pid}.part`;
    try { writeFileSync(part, hide(`${JSON.stringify({ command, library, key, request, ...outcome } satisfies Outcome, null, 2)}\n`), { flush: true }); renameSync(part, out); } catch (error) { rmSync(part, { force: true }); throw error; }
    // The key has to outlive a power cut as well, and so does the name of the file that holds it. Not every system lets a folder be opened for that; the file is written all the same.
    try { const folder = openSync(dirname(out), 'r'); try { fsyncSync(folder); } finally { closeSync(folder); } } catch { /* as good as it gets here */ }
  };
  const refuse = ({ ...error }: Refusal): 1 | 2 => {
    // Only a library that looked the key up settles an earlier try. It does so before it finds a clash or a cell it cannot follow, but not before it finds its own writer shut out.
    if (open && error.commitStatus === 'not_committed' && !([409, 422].includes(error.httpStatus ?? 0) && error.code !== SHUT_OUT)) Object.assign(error, { commitStatus: 'unknown', next: key === null
      ? 'Nothing was sent. The file named by --out holds a request that went out before and is not settled: put right what is named here and run that one again, or name another file.'
      : 'This request went out before, and this answer does not settle whether it was done. Leave the request as it is, put right what is named here, and run the same command again. If it goes on failing, tell whoever runs the library.' });
    if (kept?.done) error.next = 'Nothing was sent. The file named by --out keeps the answer it already holds: put right what is named here, or name another file.';
    say(hide([`${command ?? 'library'}: ${error.code}`, ...error.cells.length ? error.cells.map(({ at, why }) => `  ${at}: ${why}`) : [`  ${error.message}`], error.next].join('\n')));
    // What is kept stays as it is until the same request has gone out again.
    if (!kept || key !== null) try { write({ ok: false, error }); } catch { say('The file named by --out cannot be written.'); }
    return error.commitStatus === 'not_committed' ? 1 : 2;
  };
  if (!name || !from || !out || !clear) return refuse(notSent('ARGUMENTS_WRONG', USAGE).refusal);
  if (!free) return refuse(notSent('RESULT_UNWRITABLE', 'The file named by --out cannot be read, or holds something that is not a result of this command. It is left as it is').refusal);
  try {
    token = readToken(env);
    const url = readAddress(env); library = url.origin;
    const scope = readScope(env), input = V2_PORTS[name].request.safeParse(withDigest(readRequest(from)));
    if (!input.success) throw notSent('REQUEST_WRONG', 'The request does not keep to the contract', cellsOf(input.error.issues as Issue[]));
    const wanted = sha256(JSON.stringify({ command, scope, input: input.data }));
    if (kept && kept.library !== library) throw notSent('ANOTHER_LIBRARY', `The file named by --out is about the library at ${kept.library}, and KNOWLEDGE_API_URL names another one`);
    if (kept && kept.request !== wanted) throw notSent(kept.done ? 'EARLIER_ANSWER_KEPT' : 'EARLIER_STILL_OPEN', 'The file named by --out holds another request');
    if (kept?.done) { say(`${command}: already done, and nothing was sent. The answer is in the file named by --out.${kept.leaseEnded ? ' By the clock of this machine, the lease in it has ended.' : ''} ${ONCE_MORE[name] ?? 'The same request would only get the same answer.'}`); return 0; }
    request = wanted; key = kept?.key ?? newKey(name, wanted);
    const commitStatus = key === null ? 'not_committed' as const : 'unknown' as const;
    try { write({ ok: false, error: { code: 'NO_REPLY_YET', message: 'The request went out and no reply has come in yet', cells: [], commitStatus, next: whatNext(commitStatus, true) } });
    } catch { throw notSent('RESULT_UNWRITABLE', 'Nothing was sent, because the result could not be kept'); }
    const answer = await send(name, { url, scope, token, waitMs }, input.data, key);
    try { write(answer); } catch { say(`${command}: it was done, but the answer could not be written to the file named by --out. ${AGAIN}`); return 2; }
    say(`${command}: done. The answer is in the file named by --out.`);
    return 0;
  } catch (error) {
    if (error instanceof Refused) return refuse(error.refusal);
    const commitStatus = key === null ? 'not_committed' as const : 'unknown' as const;
    return refuse({ code: 'COMMAND_BROKE', message: `This command has a fault: ${error instanceof Error ? error.message : 'no reason given'}`, cells: [], commitStatus, next: whatNext(commitStatus, true) });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  process.exitCode = await run(process.argv.slice(2), process.env, line => process.stderr.write(`${line}\n`));
