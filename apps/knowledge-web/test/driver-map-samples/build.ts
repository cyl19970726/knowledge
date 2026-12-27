// SYNTHETIC: turns made-up claims into maps and pages. Used by the tests only; the page itself shows the contract's own demo.
// Ids are readable words here, which `buildDriverMap` refuses, so the map is put together by the same rules below.
import type { Claim, ClaimRef, DriverMap, Endpoint, MapEdge, MapNode, Page, PageKind, Question, Round, Sentence, Source, Weight } from '@commerce/knowledge-contracts/v2';
import { held } from '../../src/driver-map/demo.ts';
import type { Library } from '../../src/driver-map/library.ts';
import type { Ref } from '../../src/driver-map/types.ts';
import { ready, type Served } from './ready.ts';

type Common = {
  id: string; text: string; learned: string; scope: string | null; supports: string[]; opposes?: string[];
  replaces?: string; why?: NonNullable<Claim['replacedWhy']>;
  /** From this day on it is being reviewed, so the map leaves it out. */
  reviewFrom?: string;
};
export type Draft = Common & { from: string; to: string; direction?: MapEdge['direction']; weight: Weight; /** Passages that say it outright. */ statedIn?: string[] };
/** Claims that are not lines on the map. They only appear on pages. */
export type Said = Common & { because?: string[] } & ({ kind: 'explanation' | 'fact' } | { kind: 'forecast'; due: string; forecast: NonNullable<Claim['forecast']> } | { kind: 'number'; number: NonNullable<Claim['number']> } | { kind: 'view'; saidBy: string });
/** A page in reading order: a claim's id, or a plain sentence followed by the passages behind it. */
type PageScript = { kind?: PageKind; now: string[]; says: (string | [text: string, ...cites: string[]])[]; unknowns?: string[]; /** Only on a question page: the claim that answers it. */ answer?: string };
/** page: the name of the page that answers it, usually its own text. */
type QuestionScript = Pick<Question, 'id' | 'text' | 'why' | 'from' | 'impact' | 'state'> & Partial<Pick<Question, 'uncertainty' | 'costEstimate'>> & { about: string; learned: string; page?: string };
export type Script = {
  topic: string; claims: Draft[]; said?: Said[]; now: string; round: Pick<Round, 'startedAt' | 'step' | 'changes'> & { modelCalls: number }; modelCallsPerDay: number;
  sources: Record<string, [publisher: string, date: string, kind: Source['features']['kind'], passages: Record<string, string>, title?: string]>;
  questions: QuestionScript[];
  /** Anything not written here gets a page listing the claims that name it. */
  pages?: Record<string, PageScript>;
};
export type Sample = Served & { library: Library; /** The map of every date on the timeline, oldest first. */ maps: DriverMap[] };

const LIMIT = 14;
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const ref = (domain: Ref['domain'], objectId: string, versionId = 'v1'): Ref => ({ projectId: 'synthetic', spaceId: 'synthetic', domain, objectId, versionId, contentDigest: 'synthetic' });
export const claimRef = (id: string): ClaimRef => ({ id, version: 'v1' });
export const pageRef = (name: string): Ref => ref('knowledge', name);
const thing = (script: Script, name: string): Endpoint => ({ name, pageRef: name === script.topic ? null : pageRef(name) });
const nodeId = (script: Script, name: string) => name === script.topic ? 'question:topic' : `page:${name}`;
const cite = (value: string) => { const [id, passage] = value.split('#'); return { sourceRef: ref('source', id), passage }; };

const LANE_OF: Record<Question['from'], Question['lane']> = { person: 'person', chat: 'person', disputed: 'fix', expired: 'fix', forecast_due: 'fix', unknown: 'self', empty_cell: 'self' };
/** Something nobody has looked into. Only these are drawn on the map. */
const isGap = (question: QuestionScript) => (question.from === 'unknown' || question.from === 'empty_cell') && question.state !== 'answered' && question.state !== 'parked';

const agent = (principalId: string) => ({ principalId, kind: 'agent' as const, model: 'synthetic' }), writer = agent('writer');
export async function buildHome(script: Script): Promise<Sample> {
  const sources = Object.entries(script.sources).map(([id, [publisher, publishedAt, kind, passages, title = null]]): Source => ({
    title, passages: Object.entries(passages).map(([key, text]) => ({ id: key, text, heardFrom: { name: publisher }, leanedOnBy: [] })), features: { language: 'zh', publisher, publishedAt, kind, fingerprint: id, side: null, mentions: [], by: {} },
    record: { ref: ref('source', id), head: null, sourceSchemaVersion: 'synthetic', sourceKind: 'synthetic', assertionKind: 'source_claim', sourceGroups: [], supersedes: null, receiptId: id, actualCoverage: [], limitations: [],
      readability: { metadataVisible: true, contentReadable: true, anchorResolved: true, assurance: 'local_transaction', reasons: [] } },
  }));
  const claims = claimsOf(script), maps = mapsOf(script, claims), common = { wrongClaim: null, cameFrom: null, proposedBy: writer, reviewedBy: null, lease: null, createdAt: script.now };
  const topic: Question = { ...common, id: 'topic', text: script.topic, why: '你给的选题', about: [thing(script, script.topic)], parent: null, pageRef: script.pages?.[script.topic] ? pageRef(script.topic) : null, from: 'person', lane: 'person', impact: 3, uncertainty: 2, costEstimate: 40, state: 'digesting' };
  const questions = [topic, ...script.questions.map(({ learned, about, page, uncertainty = 2, costEstimate = 8, ...question }): Question => ({
    ...common, ...question, about: [thing(script, about)], parent: topic.id, pageRef: page ? pageRef(page) : null, lane: LANE_OF[question.from], uncertainty, costEstimate, createdAt: learned,
    lease: question.state === 'taken' ? { takenBy: writer.principalId, expiresAt: script.now } : null }))];
  const { modelCalls, ...round } = script.round, unknown = { state: 'unknown' as const, reason: 'synthetic' };
  const library = held({
    maps, claims, claimsAt: asOf => claims.filter(claim => claim.times.learned <= asOf && (claim.replacedBy === null || claims.find(next => next.id === claim.replacedBy!.id)!.times.learned > asOf))
      // Nobody knew yet that it would be replaced.
      .map(claim => claim.replacedBy ? { ...claim, state: 'standing' as const, replacedBy: null, replacedWhy: null } : claim), questions, sources, limits: { modelCallsPerDay: script.modelCallsPerDay }, pageIds: pageNames(script, claims), pageAt: (name, asOf) => pageOf(script, claims, name, asOf ?? script.now),
    rounds: [{ ...round, round: maps.at(-1)!.round, endedAt: null, spent: { modelCalls: { state: 'known', value: modelCalls }, tokens: unknown, money: unknown } }],
  });
  return { maps, library, ...await ready(library) };
}
/** Everything with a page: written ones first, then each thing a claim names. */
const pageNames = (script: Script, claims: Claim[]): string[] => [...new Set([...Object.keys(script.pages ?? {}), ...claims.filter(claim => claim.drives && !claim.replacedBy).flatMap(({ drives }) => [drives!.from, drives!.to]).flatMap(end => end.pageRef ? [end.name] : [])])];

function claimsOf(script: Script): Claim[] {
  const drafts = [...script.claims, ...script.said ?? []], find = (id: string) => drafts.find(draft => draft.id === id)!;
  /** Originals behind a claim, followed through whatever it leans on. */
  const publishers = (draft: Draft | Said): string[] => [...draft.supports.map(value => script.sources[value.split('#')[0]][0]), ...('because' in draft ? draft.because ?? [] : []).flatMap(id => publishers(find(id)))];
  const sureness = (draft: Draft | Said): number => {
    const independent = new Set(publishers(draft)).size, own = independent >= 3 && !draft.opposes?.length ? 3 : independent >= 2 ? 2 : 1;
    // An explanation is never surer than the weakest claim it leans on.
    return Math.min(own, ...('because' in draft ? draft.because ?? [] : []).map(id => sureness(find(id))));
  };
  return drafts.map((draft): Claim => {
    const next = drafts.find(other => other.replaces === draft.id), kind = 'kind' in draft ? draft.kind : 'drives';
    return {
      ...claimRef(draft.id), text: draft.text, kind, scope: draft.scope, supports: draft.supports.map(cite), opposes: (draft.opposes ?? []).map(cite),
      times: { happened: null, published: draft.supports.map(value => script.sources[value.split('#')[0]][1]).sort().at(-1) ?? null, learned: draft.learned, due: 'due' in draft ? draft.due : null }, angles: [], searchedAgainst: null, proposedBy: writer, reviewedBy: null, judgedBy: null, because: ('because' in draft ? draft.because ?? [] : []).map(claimRef),
      ...'from' in draft && { drives: { from: thing(script, draft.from), to: thing(script, draft.to), direction: draft.direction ?? 'pushes', weight: draft.weight, statedIn: draft.statedIn?.map(cite) ?? null } },
      ...'forecast' in draft && { forecast: draft.forecast }, ...'number' in draft && { number: draft.number }, ...'saidBy' in draft && { view: { saidBy: draft.saidBy, saidIn: cite(draft.supports[0]) } },
      independent: new Set(publishers(draft)).size, confidence: kind === 'forecast' || kind === 'view' ? null : (['low', 'medium', 'high'] as const)[sureness(draft) - 1],
      state: next ? 'replaced' : draft.reviewFrom ? 'needs_review' : draft.opposes?.length ? 'contested' : 'standing',
      replaces: draft.replaces ? { claim: claimRef(draft.replaces), why: draft.why ?? 'has_changed' } : null, replacedBy: next ? claimRef(next.id) : null, replacedWhy: next ? next.why ?? 'has_changed' : null,
    };
  });
}

/** One map for every day on which it changed, then the current one. */
function mapsOf(script: Script, claims: Claim[]): DriverMap[] {
  const days = [...new Set([...script.claims.flatMap(draft => [draft.learned, draft.reviewFrom ?? draft.learned]), ...script.questions.filter(isGap).map(question => question.learned)])].filter(day => day <= script.now).sort();
  const maps: DriverMap[] = [], pictureOf = ({ nodes, edges, loops, hidden, underReview }: DriverMap) => JSON.stringify([nodes, edges, loops, hidden, underReview], (key, value) => key === 'changed' ? undefined : value);
  for (const day of days) {
    const map = mapAsOf(script, claims, day);
    if (!maps.length || pictureOf(maps.at(-1)!) !== pictureOf(map)) maps.push({ ...map, round: maps.length + 1 });
  }
  const goBackTo = maps.map(({ asOf, round }) => ({ asOf, round }));
  if (maps.at(-1)!.asOf !== script.now) maps.push({ ...mapAsOf(script, claims, script.now), round: maps.length });
  return maps.map(map => ({ ...map, goBackTo }));
}

function mapAsOf(script: Script, claims: Claim[], asOf: string): DriverMap {
  const drives = claims.filter(claim => claim.drives), learned = new Map(claims.map(claim => [claim.id, claim.times.learned]));
  const isNew = (day: string) => asOf === script.now && day >= script.round.startedAt;
  const reviewed = new Set(script.claims.filter(draft => draft.reviewFrom && draft.reviewFrom <= asOf).map(draft => draft.id));
  const inForce = drives.filter(claim => claim.times.learned <= asOf && (claim.replacedBy === null || learned.get(claim.replacedBy.id)! > asOf));
  const all = inForce.filter(claim => !reviewed.has(claim.id)).map((claim): MapEdge => {
    const { from, to, direction, weight } = claim.drives!;
    return { claim: { id: claim.id, version: claim.version }, from: nodeId(script, from.name), to: nodeId(script, to.name), direction, weight, solid: claim.confidence !== 'low', what: null, changed: isNew(claim.times.learned) };
  });
  const gaps = script.questions.filter(isGap), topic = nodeId(script, script.topic), layers = new Map([[topic, 0]]);
  for (const id of layers.keys()) for (const edge of all) if (edge.to === id && !layers.has(edge.from)) layers.set(edge.from, layers.get(id)! + 1);
  const nodes = [...layers].map(([id, layer]): MapNode => layer === 0
    ? { id, name: script.topic, pageRef: null, layer, kind: 'topic', questionId: null, near: null, partOf: null, spot: null, short: null, changed: false }
    : { id, name: id.slice(5), pageRef: pageRef(id.slice(5)), layer, kind: 'thing', questionId: null, near: null, partOf: null, spot: null, short: null, changed: false });
  for (const question of gaps) {
    const near = nodeId(script, question.about), layer = layers.get(near);
    if (question.learned <= asOf && layer !== undefined) nodes.push({ id: `question:${question.id}`, name: question.text, pageRef: null, layer: Math.min(3, layer + 1), kind: 'unknown', questionId: question.id, near, partOf: null, spot: null, short: null, changed: isNew(question.learned) });
  }
  // Impact times closeness to the topic; the top fourteen stay.
  const impact = (node: MapNode) => Math.max(0, ...all.filter(edge => edge.from === node.id).map(edge => edge.weight), gaps.find(question => question.id === node.questionId)?.impact ?? 0);
  const score = (node: MapNode) => node.layer === 0 ? Infinity : impact(node) * (4 - node.layer);
  const kept = nodes.filter(node => node.layer <= 3).sort((a, b) => score(b) - score(a) || a.layer - b.layer || byText(a.id, b.id)).slice(0, LIMIT), ids = new Set(kept.map(node => node.id));
  const edges = all.filter(edge => ids.has(edge.from) && ids.has(edge.to));
  return { question: { id: 'topic', text: script.topic }, asOf, round: 0, nodes: kept, edges, loops: shortestLoops(edges), hidden: nodes.length - kept.length, underReview: inForce.filter(claim => reviewed.has(claim.id)).length, unplaced: [], goBackTo: [] };
}

/** The page as it was on a day: each claim in the wording it had then, and plain sentences once their source existed. */
function pageOf(script: Script, claims: Claim[], name: string, asOf: string): Page | null {
  const byId = new Map(claims.map(claim => [claim.id, claim])), isQuestion = script.pages?.[name]?.kind === 'question', names = (claim: Claim) => isQuestion || !claim.drives || claim.drives.from.name === name || claim.drives.to.name === name;
  const inForce = (claim: Claim) => claim.times.learned <= asOf && (claim.replacedBy === null || byId.get(claim.replacedBy.id)!.times.learned > asOf);
  const then = (id: string): Claim | null => { let claim = byId.get(id); while (claim && claim.times.learned > asOf) claim = claim.replaces ? byId.get(claim.replaces.claim.id) : undefined; return claim && names(claim) ? claim : null; };
  const heavierOut = claims.filter(claim => claim.drives && names(claim) && inForce(claim)).sort((a, b) => Number(b.drives!.from.name === name) - Number(a.drives!.from.name === name) || b.drives!.weight - a.drives!.weight || byText(a.id, b.id)).map(claim => claim.id);
  const written = script.pages?.[name], says = written?.says ?? heavierOut, dates: string[] = [], now: string[] = [], needsReview: string[] = [];
  const sentences = says.flatMap((said, i): Sentence[] => {
    const id = `s${i + 1}`;
    if (typeof said !== 'string') {
      const [text, ...cites] = said, day = cites.map(value => script.sources[value.split('#')[0]][1]).sort().at(-1)!;
      if (day > asOf) return [];
      dates.push(day);
      return [{ id, text, cites: cites.map(cite), claim: null }];
    }
    const claim = then(said);
    if (!claim) return [];
    dates.push(claim.times.learned);
    if (written ? written.now.includes(said) : i === 0) now.push(id);
    if (script.claims.some(draft => draft.id === claim.id && draft.reviewFrom && draft.reviewFrom <= asOf)) needsReview.push(id);
    return [{ id, text: claim.text, cites: [], claim: claimRef(claim.id) }];
  });
  if (!sentences.length) return null;
  const asked = script.questions.filter(question => question.about === name && question.learned <= asOf && (question.from === 'unknown' || question.from === 'empty_cell') && question.state !== 'answered').map(question => ({ text: question.text, questionId: question.id }));
  const publishedAt = dates.sort().at(-1)!;
  const status = { current: true, currentRef: ref('knowledge', name, publishedAt), published: true, reviewDecision: null, policyVersion: null, validity: { valid: true, issues: [], checkedAt: asOf, reviewDueAt: null }, purpose: { requested: 'exploration_reading', admitted: true, reasons: [] }, contentSupported: true, historicalAt: null };
  return { pageRef: ref('knowledge', name, publishedAt), identity: { key: name, aliases: [] }, status, asOf, legacy: null, kind: written?.kind ?? 'concept', title: name, now: now.length ? now : [sentences[0].id], sentences, sections: [], needsReview, publishedAt, answer: written?.answer ? claimRef(written.answer) : null,
    unknowns: [...asked, ...(asOf === script.now ? written?.unknowns ?? [] : []).map(text => ({ text, questionId: null }))] };
}

/** Loops made only of pushes, shortest first, three at most. */
function shortestLoops(edges: MapEdge[]): string[][] {
  const pushes = edges.filter(edge => edge.direction === 'pushes'), found = new Map<string, string[]>();
  for (const start of pushes) {
    const trail = new Map<string, string | null>([[start.to, null]]);
    for (const id of trail.keys()) for (const edge of pushes) if (edge.from === id && !trail.has(edge.to)) trail.set(edge.to, id);
    if (!trail.has(start.from)) continue;
    const loop: string[] = [];
    for (let id: string | null = start.from; id !== null; id = trail.get(id)!) loop.unshift(id);
    const first = loop.indexOf([...loop].sort(byText)[0]), turned = [...loop.slice(first), ...loop.slice(0, first)];
    found.set(turned.join('→'), turned);
  }
  return [...found.values()].sort((a, b) => a.length - b.length || byText(a.join(), b.join())).slice(0, 3);
}
