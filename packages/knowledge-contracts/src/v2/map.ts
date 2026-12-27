import { DriverMapSchema, MAP_MAX_LOOPS, MAP_MAX_MOMENTS, MAP_MAX_NODES, type Claim, type DriverMap, type Endpoint, type MapEdge, type MapNode, type Question, type Rules } from './schema.js';

export interface DriverMapInput {
  /** The topic. Every endpoint that names its page, or something it is `about`, is the topic node. */
  question: Question;
  /** One version per claim: the one in force at `asOf`. */
  claims: readonly Claim[];
  /** Every open question of the space; those nobody has answered become dashed nodes. */
  questions: readonly Question[];
  /** What the round before saw. Without it nothing is marked as changed. */
  previous?: { claims: readonly Claim[]; questions: readonly Question[] } | null;
  asOf: string;
  round: number;
  /** From `momentsOfChange` over the maps of the rounds so far. */
  goBackTo: DriverMap['goBackTo'];
  staleBasis: Rules['staleBasis'];
}

/** Code-unit order: the same on every machine, unlike localeCompare. */
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** One name, however it is spaced, cased or set in full width. */
export const nameKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const version = (claim: Claim) => `${claim.id}/${claim.version}`;
type Drive = Claim & { drives: NonNullable<Claim['drives']> };

const drawnStates = (staleBasis: Rules['staleBasis']): readonly Claim['state'][] => staleBasis === 'mark' ? ['standing', 'contested', 'needs_review'] : ['standing', 'contested'];
function driveClaims(claims: readonly Claim[], states: readonly Claim['state'][]): Drive[] {
  const newest = new Map<string, Drive>();
  for (const claim of claims) {
    if (claim.kind !== 'drives' || !claim.drives || claim.supports.length === 0 || !states.includes(claim.state)) continue;
    const seen = newest.get(claim.id);
    if (!seen || (Date.parse(claim.times.learned) - Date.parse(seen.times.learned) || order(claim.version, seen.version)) > 0) newest.set(claim.id, claim as Drive);
  }
  return [...newest.values()].sort((a, b) => order(version(a), version(b)));
}
const isOpenGap = (question: Question) => (question.from === 'unknown' || question.from === 'empty_cell') && question.state !== 'answered' && question.state !== 'parked';

/** Names every thing these claims and questions mention. A bare name is the same thing as a page of that name, unless two pages share it. */
function naming(claims: readonly Drive[], questions: readonly Question[]): (endpoint: Endpoint) => string {
  const pages = new Map<string, Set<string>>(), bare = new Map<string, string>();
  for (const { name, pageRef } of [...claims.flatMap(claim => [claim.drives.from, claim.drives.to]), ...questions.flatMap(question => question.about)])
    if (pageRef) pages.set(nameKey(name), (pages.get(nameKey(name)) ?? new Set()).add(pageRef.objectId));
  return ({ name, pageRef }) => {
    if (pageRef) return `page:${pageRef.objectId}`;
    // Many claims share a name, and bringing a name into its plain form is most of the work of a map.
    let id = bare.get(name);
    if (id === undefined) { const key = nameKey(name), known = pages.get(key); id = known?.size === 1 ? `page:${[...known][0]}` : `name:${key}`; bare.set(name, id); }
    return id;
  };
}

/** Every line with its two ends, the topic under its own id, and how far each thing is from the topic. */
function trace(topic: Question, topicId: string, claims: readonly Drive[], idOf: (endpoint: Endpoint) => string) {
  const aliases = new Set(topic.about.map(idOf));
  if (topic.pageRef) aliases.add(`page:${topic.pageRef.objectId}`);
  const nodeId = (endpoint: Endpoint) => { const id = idOf(endpoint); return aliases.has(id) ? topicId : id; };
  const links = claims.map(claim => ({ claim, from: nodeId(claim.drives.from), to: nodeId(claim.drives.to) })).filter(item => item.from !== item.to);
  const towards = new Map<string, { id: string; weight: number }[]>();
  const connect = (near: string, far: string, weight: number) => { const list = towards.get(near) ?? []; list.push({ id: far, weight }); towards.set(near, list); };
  for (const { claim, from, to } of links) {
    connect(to, from, claim.drives.weight);
    if (claim.drives.direction === 'moves_together') connect(from, to, claim.drives.weight);
  }
  const distance = new Map([[topicId, 0]]);
  for (let ring = [topicId]; ring.length;) {
    const next: string[] = [];
    for (const near of ring) for (const far of towards.get(near) ?? []) if (!distance.has(far.id)) { distance.set(far.id, distance.get(near)! + 1); next.push(far.id); }
    ring = next;
  }
  return { nodeId, links, towards, distance };
}

/** Under which ids this round would show what the round before saw. A thing that has gained or lost its page since is not a new thing. */
function idsSeen(claims: readonly Drive[], questions: readonly Question[], idNow: (endpoint: Endpoint) => string): Set<string> {
  const idThen = naming(claims, questions), seen = new Set(questions.map(question => `question:${question.id}`));
  for (const endpoint of claims.flatMap(claim => [claim.drives.from, claim.drives.to])) {
    seen.add(idNow(endpoint));
    if (idThen({ name: endpoint.name, pageRef: null }) === idThen(endpoint)) seen.add(`name:${nameKey(endpoint.name)}`);
  }
  return seen;
}

/**
 * Who is driving the topic. Pure: the same claims give the same map, whatever order they arrive in.
 *
 * Walks the claims backwards from the topic, so a node's layer is its shortest distance to it. Things that move together
 * have no direction and are walked both ways; what merely comes before is walked like a driver but never makes a loop.
 * When more than fourteen nodes qualify, the ones kept are those with the largest impact × closeness, and a node is only kept if
 * something nearer the topic that it touches is kept too. The round before decides what is marked as changed and nothing else.
 */
export function buildDriverMap(input: DriverMapInput): DriverMap {
  const topicId = `question:${input.question.id}`;
  const states = drawnStates(input.staleBasis), questions = [input.question, ...input.questions];
  const claims = driveClaims(input.claims, states);
  const { nodeId, links, towards, distance } = trace(input.question, topicId, claims, naming(claims, questions));

  // Claims that are being looked at again and would lead to the topic if they were drawn.
  const waiting = states.includes('needs_review') ? [] : driveClaims(input.claims, ['needs_review']), all = [...claims, ...waiting];
  const whole = trace(input.question, topicId, all, naming(all, questions));
  const underReview = whole.links.filter(({ claim, to }) => waiting.includes(claim) && whole.distance.has(to)).length;

  interface Candidate { id: string; layer: number; impact: number; anchors: string[]; question: Question | null }
  const things = new Map<string, Candidate>();
  for (const [near, layer] of distance) for (const far of towards.get(near) ?? []) {
    if (distance.get(far.id) !== layer + 1) continue;
    const seen = things.get(far.id);
    if (seen) { seen.impact = Math.max(seen.impact, far.weight); seen.anchors.push(near); }
    else things.set(far.id, { id: far.id, layer: layer + 1, impact: far.weight, anchors: [near], question: null });
  }
  const candidates = [...things.values()];
  for (const question of new Map(input.questions.filter(isOpenGap).map(item => [item.id, item])).values()) {
    const near = question.about.map(nodeId).find(id => distance.has(id));
    if (question.id === input.question.id || near === undefined) continue;
    const at = distance.get(near)!;
    candidates.push({ id: `question:${question.id}`, layer: at < 3 ? at + 1 : at, impact: question.impact, anchors: [near], question });
  }
  const score = (item: Candidate) => item.impact * (4 - item.layer);
  candidates.sort((a, b) => score(b) - score(a) || a.layer - b.layer || order(a.id, b.id));
  const kept = new Map<string, Candidate | null>([[topicId, null]]);
  while (kept.size < MAP_MAX_NODES) {
    const best = candidates.find(item => item.layer <= 3 && !kept.has(item.id) && item.anchors.some(id => kept.has(id)));
    if (!best) break;
    kept.set(best.id, best);
  }

  // The newest claim that mentions a thing decides how it is called and which page version it opens.
  const labels = new Map<string, { endpoint: Endpoint; at: number; by: string }>();
  for (const { claim, from, to } of links) for (const [id, endpoint] of [[from, claim.drives.from], [to, claim.drives.to]] as const) {
    const at = Date.parse(claim.times.learned), seen = labels.get(id);
    const newer = !seen || (Number(endpoint.pageRef !== null) - Number(seen.endpoint.pageRef !== null) || at - seen.at || order(version(claim), seen.by)) > 0;
    if (newer) labels.set(id, { endpoint, at, by: version(claim) });
  }
  const before = input.previous ? driveClaims(input.previous.claims, states) : null;
  const nodesBefore = before && idsSeen(before, input.previous!.questions, nodeId);
  const versionsBefore = before && new Set(before.map(version));

  const nodes = [...kept].map(([id, item]): MapNode => {
    if (!item) return { id, name: input.question.text, pageRef: input.question.pageRef, layer: 0, kind: 'topic', questionId: null, near: null, changed: false };
    const changed = nodesBefore ? !nodesBefore.has(id) : false;
    if (item.question) return { id, name: item.question.text, pageRef: null, layer: item.layer, kind: 'unknown', questionId: item.question.id, near: item.anchors[0]!, changed };
    const { endpoint } = labels.get(id)!;
    return { id, name: endpoint.name, pageRef: endpoint.pageRef, layer: item.layer, kind: 'thing', questionId: null, near: null, changed };
  }).sort((a, b) => a.layer - b.layer || (kept.get(b.id)?.impact ?? 0) - (kept.get(a.id)?.impact ?? 0) || order(a.id, b.id));
  const edges = links.filter(item => kept.has(item.from) && kept.has(item.to)).map(({ claim, from, to }): MapEdge => ({
    claim: { id: claim.id, version: claim.version }, from, to, direction: claim.drives.direction, weight: claim.drives.weight,
    solid: claim.state !== 'needs_review' && (claim.confidence === 'medium' || claim.confidence === 'high'),
    changed: versionsBefore ? !versionsBefore.has(version(claim)) : false,
  })).sort((a, b) => order(a.from, b.from) || order(a.to, b.to) || order(a.claim.id, b.claim.id));

  return DriverMapSchema.parse({
    question: { id: input.question.id, text: input.question.text }, asOf: input.asOf, round: input.round,
    nodes, edges, loops: shortestLoops(edges), hidden: candidates.length - (kept.size - 1), underReview, goBackTo: [...input.goBackTo],
  });
}

/** Which of these maps, oldest first, differ from the one before in anything they show. What is only marked as changed does not count. */
export function momentsOfChange(maps: readonly DriverMap[]): DriverMap['goBackTo'] {
  const shown = ({ nodes, edges, loops, hidden, underReview }: DriverMap) => JSON.stringify([nodes, edges, loops, hidden, underReview], (key, value) => key === 'changed' ? undefined : value);
  return maps.filter((map, index) => index === 0 || shown(map) !== shown(maps[index - 1]!)).map(({ asOf, round }) => ({ asOf, round })).slice(-MAP_MAX_MOMENTS);
}

/** Rings where each thing pushes the next, shortest first. Each is listed once, starting from its smallest id. */
function shortestLoops(edges: readonly MapEdge[]): string[][] {
  const next = new Map<string, string[]>();
  for (const edge of edges) if (edge.direction === 'pushes') next.set(edge.from, [...new Set([...(next.get(edge.from) ?? []), edge.to])].sort(order));
  const starts = [...next.keys()].sort(order), loops: string[][] = [];
  const walk = (path: string[], length: number): void => {
    for (const id of next.get(path[path.length - 1]!) ?? []) {
      if (loops.length === MAP_MAX_LOOPS) return;
      if (path.length === length) { if (id === path[0]) loops.push([...path]); }
      else if (id > path[0]! && !path.includes(id)) walk([...path, id], length);
    }
  };
  for (let length = 2; length <= starts.length && loops.length < MAP_MAX_LOOPS; length++) for (const start of starts) walk([start], length);
  return loops;
}
