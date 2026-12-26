import { DriverMapSchema, MAP_MAX_LOOPS, MAP_MAX_NODES, type Claim, type DriverMap, type Endpoint, type MapEdge, type MapNode, type Question, type Rules } from './schema.js';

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
  staleBasis: Rules['staleBasis'];
}

/** Code-unit order: the same on every machine, unlike localeCompare. */
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const nameKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const version = (claim: Claim) => `${claim.id}/${claim.version}`;
type Drive = Claim & { drives: NonNullable<Claim['drives']> };

function drawable(claims: readonly Claim[], staleBasis: Rules['staleBasis']): Drive[] {
  const newest = new Map<string, Drive>();
  for (const claim of claims) {
    if (claim.kind !== 'drives' || !claim.drives || claim.supports.length === 0) continue;
    if (claim.state !== 'standing' && claim.state !== 'contested' && !(claim.state === 'needs_review' && staleBasis === 'mark')) continue;
    const seen = newest.get(claim.id);
    if (!seen || (Date.parse(claim.times.learned) - Date.parse(seen.times.learned) || order(claim.version, seen.version)) > 0) newest.set(claim.id, claim as Drive);
  }
  return [...newest.values()].sort((a, b) => order(version(a), version(b)));
}
const isOpenGap = (question: Question) => (question.from === 'unknown' || question.from === 'empty_cell') && question.state !== 'answered' && question.state !== 'parked';

/**
 * Who is driving the topic. Pure: the same claims give the same map, whatever order they arrive in.
 *
 * Walks the claims backwards from the topic, so a node's layer is its shortest distance to it. Things that move together
 * have no direction and are walked both ways; what merely comes before is walked like a driver but never makes a loop. When more than fourteen nodes qualify, the ones kept are those with the
 * largest impact × closeness, and a node is only kept if something nearer the topic that it touches is kept too.
 */
export function buildDriverMap(input: DriverMapInput): DriverMap {
  const topicId = `question:${input.question.id}`;
  const claims = drawable(input.claims, input.staleBasis), before = input.previous ? drawable(input.previous.claims, input.staleBasis) : null;

  // A bare name is the same thing as a page of that name, unless two pages share it.
  const pagesByName = new Map<string, Set<string>>();
  const learnName = (endpoint: Endpoint) => {
    if (!endpoint.page) return;
    const key = nameKey(endpoint.name);
    pagesByName.set(key, (pagesByName.get(key) ?? new Set()).add(endpoint.page.objectId));
  };
  const questions = [input.question, ...input.questions, ...(input.previous?.questions ?? [])];
  for (const claim of [...claims, ...(before ?? [])]) { learnName(claim.drives.from); learnName(claim.drives.to); }
  for (const question of questions) question.about.forEach(learnName);
  const plainId = (endpoint: Endpoint) => {
    const pages = pagesByName.get(nameKey(endpoint.name));
    const page = endpoint.page?.objectId ?? (pages?.size === 1 ? [...pages][0] : undefined);
    return page ? `page:${page}` : `name:${nameKey(endpoint.name)}`;
  };
  const topicAliases = new Set(input.question.about.map(plainId));
  if (input.question.page) topicAliases.add(`page:${input.question.page.objectId}`);
  const nodeId = (endpoint: Endpoint) => { const id = plainId(endpoint); return topicAliases.has(id) ? topicId : id; };

  const link = (claim: Drive) => ({ claim, from: nodeId(claim.drives.from), to: nodeId(claim.drives.to) });
  const links = claims.map(link).filter(item => item.from !== item.to);

  // Shortest distance to the topic.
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
    const newer = !seen || (Number(endpoint.page !== null) - Number(seen.endpoint.page !== null) || at - seen.at || order(version(claim), seen.by)) > 0;
    if (newer) labels.set(id, { endpoint, at, by: version(claim) });
  }
  const linksBefore = before?.map(link);
  const nodesBefore = linksBefore && new Set([...linksBefore.flatMap(item => [item.from, item.to]), ...input.previous!.questions.map(item => `question:${item.id}`)]);
  const versionsBefore = before && new Set(before.map(version));

  const nodes = [...kept].map(([id, item]): MapNode => {
    if (!item) return { id, name: input.question.text, pageRef: input.question.page, layer: 0, kind: 'topic', questionId: null, near: null, changed: false };
    const changed = nodesBefore ? !nodesBefore.has(id) : false;
    if (item.question) return { id, name: item.question.text, pageRef: null, layer: item.layer, kind: 'unknown', questionId: item.question.id, near: item.anchors[0]!, changed };
    const { endpoint } = labels.get(id)!;
    return { id, name: endpoint.name, pageRef: endpoint.page, layer: item.layer, kind: 'thing', questionId: null, near: null, changed };
  }).sort((a, b) => a.layer - b.layer || (kept.get(b.id)?.impact ?? 0) - (kept.get(a.id)?.impact ?? 0) || order(a.id, b.id));
  const edges = links.filter(item => kept.has(item.from) && kept.has(item.to)).map(({ claim, from, to }): MapEdge => ({
    claim: { id: claim.id, version: claim.version }, from, to, direction: claim.drives.direction, weight: claim.drives.weight,
    solid: claim.state !== 'needs_review' && (claim.confidence === 'medium' || claim.confidence === 'high'),
    changed: versionsBefore ? !versionsBefore.has(version(claim)) : false,
  })).sort((a, b) => order(a.from, b.from) || order(a.to, b.to) || order(a.claim.id, b.claim.id));

  return DriverMapSchema.parse({
    question: { id: input.question.id, text: input.question.text }, asOf: input.asOf, round: input.round,
    nodes, edges, loops: shortestLoops(edges), hidden: candidates.length - (kept.size - 1),
  });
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
