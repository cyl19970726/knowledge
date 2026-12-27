import { DriverMapSchema, MAP_MAX_LAYER, MAP_MAX_LOOPS, MAP_MAX_MOMENTS, MAP_MAX_NODES, ONE_SPOT, PLACE_WHOLE, type Claim, type DriverMap, type Endpoint, type MapEdge, type MapNode, type Placement, type Question, type Rules } from './schema.js';

export interface DriverMapInput {
  /** The topic. Every endpoint that names its page, or something it is `about`, is the topic node. */
  question: Question;
  /** One version per claim: the one in force at `asOf`. */
  claims: readonly Claim[];
  /** Every open question of the space; those nobody has answered become dashed nodes. */
  questions: readonly Question[];
  /** Where these claims land, those of other topics too. */
  placements?: readonly Placement[];
  /** By `id/version`, the claims that came in for a question which is not under this topic. */
  elsewhere?: ReadonlySet<string>;
  /** What the round before saw. Without it nothing is marked as changed. */
  previous?: { claims: readonly Claim[]; questions: readonly Question[]; placements?: readonly Placement[] } | null;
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
/** One place, or several named together, whichever comes first and however they are joined. Every single name has to be the very same: 青石 may be the province or the city of that name, and no program can say which. */
export const placeKey = (where: string) => [...new Set(nameKey(where).split(/[、,;]|(?<=..)(?:以及|[和及与])(?=..)/u).map(name => name.trim()).filter(Boolean))].sort(order).join('、');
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

/** The gate lets a version replace another for one of these reasons only if it has the same words and cells. */
const SAME_WORDS = new Set(['more_support', 'more_opposition', 'less_support']);
/** The versions of a claim with one and the same words: itself, and back to the first that had them. `claims`: whatever versions there are, the replaced ones too; without them only one step back can be taken. */
export function sameWordsFinder(claims: readonly Claim[]): (claim: Claim) => string[] {
  const versions = new Map(claims.map(claim => [version(claim), claim]));
  return claim => {
    const passed = new Set<string>();
    for (let at: Claim | undefined = claim, key = version(claim); !passed.has(key); at = versions.get(key)) {
      passed.add(key);
      if (!at?.replaces || !SAME_WORDS.has(at.replaces.why)) break;
      key = `${at.replaces.claim.id}/${at.replaces.claim.version}`;
    }
    return [...passed];
  };
}
/** A row that was written before there was a cell for it says in its own words that it is about one spot. */
const asRead = (row: Placement): Placement => row.lands && row.where !== PLACE_WHOLE && !row.spot && ONE_SPOT.test(row.where!) ? { ...row, spot: true } : row;
/**
 * The row that counts for a claim in this topic, or null where nobody has placed it yet. A person's word goes before a model's, whichever came first, and then the later row before the earlier.
 * A version with the words of the one before it lies where that one lay.
 */
export function placementFinder(questionId: string, placements: readonly Placement[], claims: readonly Claim[]): (claim: Claim) => Placement | null {
  const sameWords = sameWordsFinder(claims), rows = new Map<string, Placement>();
  const later = (one: Placement, other: Placement) => (Number(one.by.kind === 'human') - Number(other.by.kind === 'human') || Date.parse(one.at) - Date.parse(other.at)) >= 0 ? one : other;
  for (const row of placements.map(asRead)) if (row.questionId === questionId) { const key = `${row.claim.id}/${row.claim.version}`, seen = rows.get(key); rows.set(key, seen ? later(row, seen) : row); }
  return claim => sameWords(claim).flatMap(key => rows.get(key) ?? []).reduce<Placement | null>((found, row) => found ? later(found, row) : row, null);
}
/** Whether a row may move an arrow on the map. What a model placed has to have passed its reviewer, and what somebody was unsure of stays off. */
export const placementHolds = ({ lands, sure, wrong, by, reviewedBy }: Placement): boolean => lands && sure && wrong === null && (by.kind === 'human' || reviewedBy !== null);

/**
 * Every line with its two ends, the topic under its own id, and how far each thing is from the topic. An arrow that was placed points at its place and no longer at what its source calls it; the place is a part of the topic, one step
 * from it. But whatever leads to the topic by its names goes on doing so: an arrow whose right end is the topic itself, or hangs nowhere, moves to its place, and then so does each that this has pushed off the map. What the topic itself drives is never placed: it does
 * not happen to the topic.
 */
function trace(topic: Question, topicId: string, claims: readonly Drive[], idOf: (endpoint: Endpoint) => string, placed: (claim: Claim) => Placement | null) {
  const aliases = new Set(topic.about.map(idOf));
  if (topic.pageRef) aliases.add(`page:${topic.pageRef.objectId}`);
  const nodeId = (endpoint: Endpoint) => { const id = idOf(endpoint); return aliases.has(id) ? topicId : id; };
  // No name holds a full-width sign once it is a key, so the parts of an id cannot run into each other. A spot without a name is known only by its claim, whatever version of it.
  const placeId = ({ where, spot, called }: Placement, { id }: Claim) => spot ? `spot:${placeKey(where!)}${called === null ? `＃${id}` : `｜${nameKey(called)}`}` : where === PLACE_WHOLE || nodeId({ name: where!, pageRef: null }) === topicId ? topicId : `place:${placeKey(where!)}`;
  const named = claims.map(claim => ({ claim, from: nodeId(claim.drives.from), to: nodeId(claim.drives.to), row: null as Placement | null }));
  type Link = typeof named[number];
  const walk = (links: readonly Link[]) => {
    const towards = new Map<string, { id: string; weight: number }[]>();
    const connect = (near: string, far: string, weight: number) => { const list = towards.get(near) ?? []; list.push({ id: far, weight }); towards.set(near, list); };
    for (const { claim, from, to, row } of links) {
      if (row && to !== topicId) connect(topicId, to, claim.drives.weight);
      connect(to, from, claim.drives.weight);
      if (claim.drives.direction === 'moves_together') connect(from, to, claim.drives.weight);
    }
    const distance = new Map([[topicId, 0]]);
    for (let ring = [topicId]; ring.length;) {
      const next: string[] = [];
      for (const near of ring) for (const far of towards.get(near) ?? []) if (!distance.has(far.id)) { distance.set(far.id, distance.get(near)! + 1); next.push(far.id); }
      ring = next;
    }
    return { towards, distance };
  };
  const settle = (links: readonly Link[], stays: (link: Link) => boolean) => links.map((link): Link => {
    const found = link.row || link.from === topicId || stays(link) ? null : placed(link.claim);
    return found && placementHolds(found) ? { ...link, to: placeId(found, link.claim), row: found } : link;
  });
  const byName = walk(named).distance, moved = settle(named, ({ to }) => to !== topicId && byName.has(to));
  // A place takes up a layer, so whatever hangs behind one by its names is a step further off than it was.
  const now = walk(moved).distance, links = settle(moved, ({ from, to }) => now.get(from)! <= MAP_MAX_LAYER && now.get(to)! <= MAP_MAX_LAYER).filter(({ from, to }) => from !== to);
  return { nodeId, links, ...walk(links) };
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
 * something nearer the topic that it touches is kept too; a place comes with one of its causes or not at all. The round before decides what is marked as changed and nothing else.
 */
export function buildDriverMap(input: DriverMapInput): DriverMap {
  const topicId = `question:${input.question.id}`;
  const states = drawnStates(input.staleBasis), questions = [input.question, ...input.questions];
  const claims = driveClaims(input.claims, states);
  const placements = input.placements ?? [], placed = placementFinder(input.question.id, placements, input.claims);
  const idOf = naming(claims, questions), { nodeId, links, towards, distance } = trace(input.question, topicId, claims, idOf, placed);

  // Claims that are being looked at again and would lead to the topic if they were drawn.
  const waiting = states.includes('needs_review') ? [] : driveClaims(input.claims, ['needs_review']), all = [...claims, ...waiting];
  const whole = trace(input.question, topicId, all, naming(all, questions), placed);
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
  // Where the arrows that say this name have landed, so that a question about it still finds its place.
  const landed = new Map<string, string>();
  for (const { claim, to, row } of links) if (row) {
    const its = row.spot ? row.called : row.where;
    for (const name of [nodeId(claim.drives.to), ...its === null ? [] : [nodeId({ name: its, pageRef: null })]]) if (!landed.has(name)) landed.set(name, to);
  }
  for (const question of new Map(input.questions.filter(isOpenGap).map(item => [item.id, item])).values()) {
    const near = question.about.map(nodeId).map(id => distance.has(id) ? id : landed.get(id)).find(id => id !== undefined);
    if (question.id === input.question.id || near === undefined) continue;
    const at = distance.get(near)!;
    candidates.push({ id: `question:${question.id}`, layer: at < MAP_MAX_LAYER ? at + 1 : at, impact: question.impact, anchors: [near], question });
  }
  const score = (item: Candidate) => item.impact * (4 - item.layer);
  candidates.sort((a, b) => score(b) - score(a) || a.layer - b.layer || order(a.id, b.id));
  const kept = new Map<string, Candidate | null>([[topicId, null]]);
  const causes = new Map<string, Set<string>>();
  for (const { from, to, row } of links) if (row && to !== topicId) causes.set(to, (causes.get(to) ?? new Set()).add(from));
  /** A place that nothing kept points at would stand there bare. */
  const bare = (id: string) => causes.has(id) && ![...causes.get(id)!].some(cause => kept.has(cause));
  while (kept.size < MAP_MAX_NODES) {
    const best = candidates.find(item => item.layer <= MAP_MAX_LAYER && !kept.has(item.id) && item.anchors.some(id => kept.has(id)) && !(kept.size === MAP_MAX_NODES - 1 && bare(item.id)));
    if (!best) break;
    const cause = bare(best.id) && candidates.find(item => !kept.has(item.id) && causes.get(best.id)!.has(item.id));
    kept.set(best.id, best); if (cause) kept.set(cause.id, cause);
  }

  // The newest claim that mentions a thing decides how it is called and which page version it opens.
  const labels = new Map<string, { endpoint: Endpoint; at: number; by: string }>();
  for (const { claim, from, to, row } of links) for (const [id, endpoint] of [[from, claim.drives.from], ...row ? [] : [[to, claim.drives.to]]] as [string, Endpoint][]) {
    const at = Date.parse(claim.times.learned), seen = labels.get(id);
    const newer = !seen || (Number(endpoint.pageRef !== null) - Number(seen.endpoint.pageRef !== null) || at - seen.at || order(version(claim), seen.by)) > 0;
    if (newer) labels.set(id, { endpoint, at, by: version(claim) });
  }
  // A place is spelled as whoever wrote of it first did, and a cause is called what the newest claim about it calls it.
  const spelled = new Map<string, Placement>(), short = new Map<string, { claim: Drive; name: string }>();
  for (const { claim, from, to, row } of links) if (row) {
    const first = spelled.get(to), last = short.get(from);
    if (!first || (Date.parse(row.at) - Date.parse(first.at) || order(row.where!, first.where!)) < 0) spelled.set(to, row);
    if (!last || (Date.parse(claim.times.learned) - Date.parse(last.claim.times.learned) || order(version(claim), version(last.claim))) > 0) short.set(from, { claim, name: row.cause! });
  }
  const before = input.previous ? driveClaims(input.previous.claims, states) : null;
  const nodesBefore = before && idsSeen(before, input.previous!.questions, nodeId), linesBefore = before && new Set<string>();
  // An arrow that hangs somewhere else than it did is as new to whoever looks as one that was not there.
  const lineOf = ({ claim, to, row }: typeof links[number]) => `${version(claim)} ${row ? to : ''}`;
  if (before) for (const link of trace(input.question, topicId, before, idOf, placementFinder(input.question.id, input.previous!.placements ?? [], input.previous!.claims)).links) {
    if (link.row) nodesBefore!.add(link.to);
    linesBefore!.add(lineOf(link));
  }

  const nodes = [...kept].map(([id, item]): MapNode => {
    if (!item) return { id, name: input.question.text, pageRef: input.question.pageRef, layer: 0, kind: 'topic', questionId: null, near: null, partOf: null, spot: null, short: null, changed: false };
    const changed = nodesBefore ? !nodesBefore.has(id) : false;
    if (item.question) return { id, name: item.question.text, pageRef: null, layer: item.layer, kind: 'unknown', questionId: item.question.id, near: item.anchors[0]!, partOf: null, spot: null, short: null, changed };
    if (causes.has(id)) {
      const { where, spot, called } = spelled.get(id)!;
      return { id, name: spot && !ONE_SPOT.test(where!) ? `${where}一处` : where!, pageRef: null, layer: item.layer, kind: 'place', questionId: null, near: null, partOf: topicId, spot: spot ? { called } : null, short: null, changed };
    }
    const { endpoint } = labels.get(id)!;
    return { id, name: endpoint.name, pageRef: endpoint.pageRef, layer: item.layer, kind: 'thing', questionId: null, near: null, partOf: null, spot: null, short: short.get(id)?.name ?? null, changed };
  }).sort((a, b) => a.layer - b.layer || (kept.get(b.id)?.impact ?? 0) - (kept.get(a.id)?.impact ?? 0) || order(a.id, b.id));
  const edges = links.filter(item => kept.has(item.from) && kept.has(item.to)).map((link): MapEdge => ({
    claim: { id: link.claim.id, version: link.claim.version }, from: link.from, to: link.to, direction: link.claim.drives.direction, weight: link.claim.drives.weight,
    solid: link.claim.state !== 'needs_review' && (link.claim.confidence === 'medium' || link.claim.confidence === 'high'),
    what: link.row?.what ?? null, changed: linesBefore ? !linesBefore.has(lineOf(link)) : false,
  })).sort((a, b) => order(a.from, b.from) || order(a.to, b.to) || order(a.claim.id, b.claim.id));

  // A claim says for which question it first came in, and more support that is found for another does not take it away from there.
  const sameWords = sameWordsFinder(input.claims), cameForAnother = (claim: Drive) => input.elsewhere !== undefined && sameWords(claim).every(key => input.elsewhere!.has(key));
  const landsNot = (row: Placement | null) => row !== null && !row.lands && row.sure && row.wrong === null;
  const unplaced = links.filter(({ claim, from, to }) => from !== topicId && !distance.has(to) && !cameForAnother(claim) && !landsNot(placed(claim)));

  return DriverMapSchema.parse({
    question: { id: input.question.id, text: input.question.text }, asOf: input.asOf, round: input.round,
    nodes, edges, loops: shortestLoops([...edges.filter(edge => edge.direction === 'pushes'), ...nodes.flatMap(({ id, partOf }) => partOf === null ? [] : [{ from: id, to: partOf }])]), hidden: candidates.length - (kept.size - 1), underReview, unplaced: unplaced.map(({ claim }) => ({ id: claim.id, version: claim.version })), goBackTo: [...input.goBackTo],
  });
}

/** Which of these maps, oldest first, differ from the one before in anything they show. What is only marked as changed, or hangs nowhere, does not count. */
export function momentsOfChange(maps: readonly DriverMap[]): DriverMap['goBackTo'] {
  const shown = ({ nodes, edges, loops, hidden, underReview }: DriverMap) => JSON.stringify([nodes, edges, loops, hidden, underReview], (key, value) => key === 'changed' ? undefined : value);
  return maps.filter((map, index) => index === 0 || shown(map) !== shown(maps[index - 1]!)).map(({ asOf, round }) => ({ asOf, round })).slice(-MAP_MAX_MOMENTS);
}

/** Rings of these steps, shortest first. Each is listed once, starting from its smallest id. */
function shortestLoops(steps: readonly Pick<MapEdge, 'from' | 'to'>[]): string[][] {
  const next = new Map<string, string[]>();
  for (const { from, to } of steps) next.set(from, [...new Set([...(next.get(from) ?? []), to])].sort(order));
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
