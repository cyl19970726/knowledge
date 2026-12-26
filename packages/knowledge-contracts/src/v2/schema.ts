import { z } from 'zod';
import { IdSchema, Sha256Schema, TimestampSchema } from '@commerce/contract-primitives';
import { BudgetSchema, CostSchema, KnowledgeCitationSchema, KnowledgeRefSchema, KnowledgeStatusSchema, ReviewerSchema, ScopeSchema, SourceRecordSchema, SourceUpsertSchema } from '../index.js';

/**
 * Public contract v2: question, source, claim, page and rules, the five ports, the driver map and the rounds.
 * v1 stays untouched beside it. Field names are camelCase, enum values are snake_case, as in v1.
 *
 * Values a program computes (source features, `independent`, `confidence`, `state`) appear only in the read shapes.
 * They are never part of a frozen version, so recomputing one cannot invalidate whatever cites that version.
 */
export const CONTRACT_VERSION_V2 = '2.0.0';

const Text = (max = 2000) => z.string().trim().min(1).max(max);
const List = <T extends z.ZodTypeAny>(item: T, max = 100) => z.array(item).max(max);
const Int = (max: number) => z.int().min(0).max(max);
const issue = (ctx: z.RefinementCtx, path: PropertyKey[], message: string) => ctx.addIssue({ code: 'custom', path, message });
const distinct = (values: readonly string[]) => new Set(values).size === values.length;

/** A calendar day. Use null when the day is unknown; never guess one. */
export const DaySchema = z.iso.date();
/** Whoever proposed or reviewed something: a person, or an agent with its model. */
export const ActorSchema = ReviewerSchema;
export type Actor = z.infer<typeof ActorSchema>;

export const PageRefSchema = KnowledgeRefSchema.refine(ref => ref.domain === 'knowledge', { message: 'A page reference needs the knowledge domain' });
export const SourceRefSchema = KnowledgeRefSchema.refine(ref => ref.domain !== 'knowledge', { message: 'A source reference cannot use the knowledge domain' });
/** One exact version of one claim. A page or another claim leans on this, never on a whole page. */
export const ClaimRefSchema = z.strictObject({ id: IdSchema, version: IdSchema });
export type ClaimRef = z.infer<typeof ClaimRefSchema>;
const claimKey = (ref: ClaimRef) => `${ref.id}/${ref.version}`;
/** A thing named in a claim. `page` is null while no page exists for it. */
export const EndpointSchema = z.strictObject({ name: Text(300), page: PageRefSchema.nullable() });
export type Endpoint = z.infer<typeof EndpointSchema>;

// ---------------------------------------------------------------- source

/** Passage ids are assigned once per exact source version and never move. */
export const PassageIdSchema = z.string().regex(/^p[1-9]\d{0,4}$/, 'Expected a passage id such as p3');
export const PassageSchema = z.strictObject({ id: PassageIdSchema, text: z.string().min(1).max(20_000) });
export type Passage = z.infer<typeof PassageSchema>;
export const CiteSchema = z.strictObject({ sourceRef: SourceRefSchema, passage: PassageIdSchema });
export type Cite = z.infer<typeof CiteSchema>;
const citeKey = (cite: Cite) => `${cite.sourceRef.objectId}/${cite.sourceRef.versionId}#${cite.passage}`;

const FeatureNameSchema = z.enum(['language', 'publishedAt', 'publisher', 'fingerprint', 'heardFrom', 'kind', 'side', 'mentions']);
const FilledBySchema = z.union([z.literal('program'), z.strictObject({ model: Text(200) })]);
/** Derived and replaceable. Kept outside the source version. */
export const SourceFeaturesSchema = z.strictObject({
  language: Text(35).nullable(),
  publishedAt: DaySchema.nullable(),
  publisher: Text(300).nullable(),
  /** Equal fingerprints mean one copied the other. */
  fingerprint: Sha256Schema,
  /** Who this source heard it from. Null means it cites nobody. */
  heardFrom: z.strictObject({ source: z.union([SourceRefSchema, Text(300)]).nullable(), passage: PassageIdSchema.nullable() }).nullable(),
  kind: z.enum(['original_document', 'report', 'commentary', 'conversation', 'data', 'unknown']),
  /** What the publisher stands to gain. */
  side: Text(500).nullable(),
  mentions: List(EndpointSchema, 100),
  by: z.partialRecord(FeatureNameSchema, FilledBySchema),
});
export type SourceFeatures = z.infer<typeof SourceFeaturesSchema>;
export const SourceSchema = z.strictObject({ record: SourceRecordSchema, title: Text(500), features: SourceFeaturesSchema, passages: List(PassageSchema, 5000) })
  .superRefine((source, ctx) => {
    if (!distinct(source.passages.map(item => item.id))) issue(ctx, ['passages'], 'Passage ids must be distinct');
  });
export type Source = z.infer<typeof SourceSchema>;

// ---------------------------------------------------------------- claim

export const ClaimKindSchema = z.enum(['drives', 'forecast', 'disputed', 'load_bearing', 'number', 'view']);
export const DriveDirectionSchema = z.enum(['pushes', 'holds_back', 'moves_together']);
export const WeightSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type Weight = z.infer<typeof WeightSchema>;
export const DrivesSchema = z.strictObject({
  from: EndpointSchema, to: EndpointSchema, direction: DriveDirectionSchema, weight: WeightSchema,
  /** The supporting passage that says outright that one drives the other. Null when no single passage does. */
  statedIn: CiteSchema.nullable(),
});
/** Written before the outcome is known, so nobody can later argue about what counted. The day it is due is `times.due`. */
export const ForecastSchema = z.strictObject({ lookAt: Text(), where: Text(), countsAsTrue: Text(), countsAsFalse: Text(), odds: z.number().min(0).max(1), saidBy: Text(300) });
export const NumberSchema = z.strictObject({ value: z.number().finite(), unit: Text(100), of: Text(500), on: DaySchema });
/** "They think …". `saidIn` is the source where they said it, a chat included. */
export const ViewSchema = z.strictObject({ saidBy: Text(300), saidIn: CiteSchema });

const claimBody = {
  text: Text(),
  kind: ClaimKindSchema,
  drives: DrivesSchema.optional(), forecast: ForecastSchema.optional(), number: NumberSchema.optional(), view: ViewSchema.optional(),
  times: z.strictObject({
    happened: z.strictObject({ from: DaySchema, to: DaySchema }).nullable(),
    published: DaySchema.nullable(), learned: TimestampSchema, due: DaySchema.nullable(),
  }),
  supports: List(CiteSchema, 50), opposes: List(CiteSchema, 50),
  because: List(ClaimRefSchema, 50),
  angles: List(PageRefSchema, 20),
  replaces: ClaimRefSchema.nullable(),
  proposedBy: ActorSchema,
};
type ClaimBody = z.infer<z.ZodObject<typeof claimBody>>;
function checkClaimBody(claim: ClaimBody, ctx: z.RefinementCtx): void {
  for (const kind of ['drives', 'forecast', 'number', 'view'] as const)
    if ((claim.kind === kind) !== (claim[kind] !== undefined)) issue(ctx, [kind], `Only a ${kind} claim carries ${kind}, and it must`);
  if (claim.kind !== 'view' && claim.supports.length === 0) issue(ctx, ['supports'], 'A claim without a supporting passage cannot be stored');
  if (claim.kind === 'forecast' && claim.because.length === 0) issue(ctx, ['because'], 'A forecast must name the claims it leans on');
  if (claim.kind === 'forecast' && claim.times.due === null) issue(ctx, ['times', 'due'], 'A forecast needs the day it is checked');
  if (!distinct(claim.supports.map(citeKey))) issue(ctx, ['supports'], 'Supporting passages must be distinct');
  if (!distinct(claim.opposes.map(citeKey))) issue(ctx, ['opposes'], 'Opposing passages must be distinct');
  if (!distinct(claim.because.map(claimKey))) issue(ctx, ['because'], 'Claims leaned on must be distinct');
  const happened = claim.times.happened;
  if (happened && happened.from > happened.to) issue(ctx, ['times', 'happened'], 'The first day cannot follow the last');
  const drives = claim.drives;
  if (!drives) return;
  if (drives.from.page && drives.to.page ? drives.from.page.objectId === drives.to.page.objectId : drives.from.name === drives.to.name)
    issue(ctx, ['drives'], 'A thing cannot drive itself');
  const stated = drives.statedIn;
  if (stated && !claim.supports.some(cite => citeKey(cite) === citeKey(stated))) issue(ctx, ['drives', 'statedIn'], 'The passage that states it must be one of the supports');
}
/** What a proposer writes. Frozen once published. */
export const ClaimDraftSchema = z.strictObject(claimBody).superRefine(checkClaimBody);
export type ClaimDraft = z.infer<typeof ClaimDraftSchema>;

export const ConfidenceSchema = z.enum(['low', 'medium', 'high']);
export const ClaimStateSchema = z.enum(['standing', 'contested', 'needs_review', 'replaced', 'withdrawn', 'came_true', 'came_false']);
/** What a reader gets: the frozen words plus everything a program worked out about them today. */
export const ClaimSchema = z.strictObject({
  id: IdSchema, version: IdSchema, ...claimBody,
  /**
   * Independent originals behind `supports`. One fingerprint, or one `heardFrom`, counts once.
   * A cited report counts through the originals it cites, never as itself.
   */
  independent: Int(1000),
  confidence: ConfidenceSchema.nullable(),
  state: ClaimStateSchema,
  replacedBy: ClaimRefSchema.nullable(),
  reviewedBy: ActorSchema.nullable(),
}).superRefine((claim, ctx) => {
  checkClaimBody(claim, ctx);
  if ((claim.kind === 'forecast' || claim.kind === 'view') && claim.confidence !== null) issue(ctx, ['confidence'], 'Forecasts and views carry no confidence');
  if ((claim.state === 'came_true' || claim.state === 'came_false') && claim.kind !== 'forecast') issue(ctx, ['state'], 'Only a forecast comes true or false');
  if ((claim.state === 'replaced') !== (claim.replacedBy !== null)) issue(ctx, ['replacedBy'], 'A replaced claim, and only that, names its replacement');
  if (claim.drives && claim.drives.direction !== 'moves_together' && claim.drives.statedIn === null && claim.independent < 2)
    issue(ctx, ['drives', 'direction'], 'Without a passage that says so, or two independent sources, this can only be moves_together');
});
export type Claim = z.infer<typeof ClaimSchema>;

// ---------------------------------------------------------------- page

export const PageKindSchema = z.enum(['entity', 'concept', 'question', 'practice', 'report']);
export type PageKind = z.infer<typeof PageKindSchema>;
/** Stored v1 profile ids keep their values; this is how a v2 reader names them. */
export const PAGE_KIND_OF_V1_PROFILE: Readonly<Record<string, PageKind>> = Object.freeze({ entity: 'entity', concept: 'concept', question: 'question', method: 'practice', synthesis: 'report' });
export const SentenceIdSchema = z.string().regex(/^s[1-9]\d{0,4}$/, 'Expected a sentence id such as s3');
export const SentenceSchema = z.strictObject({ id: SentenceIdSchema, text: Text(), cites: List(CiteSchema, 20), claim: ClaimRefSchema.nullable() });
export type Sentence = z.infer<typeof SentenceSchema>;
export const PageUnknownSchema = z.strictObject({ text: Text(1000), questionId: IdSchema.nullable() });
const pageBody = {
  kind: PageKindSchema, title: Text(500),
  identity: z.strictObject({ key: Text(300), aliases: List(Text(300), 30) }),
  /** The current view, named by the sentences that state it, so it cannot say more than the page supports. */
  now: List(SentenceIdSchema, 5),
  sentences: List(SentenceSchema, 1000),
  unknowns: List(PageUnknownSchema, 100),
};
type PageBody = z.infer<z.ZodObject<typeof pageBody>>;
function checkPageBody(page: PageBody, ctx: z.RefinementCtx): void {
  const ids = page.sentences.map(item => item.id);
  if (!distinct(ids)) issue(ctx, ['sentences'], 'Sentence ids must be distinct');
  page.sentences.forEach((sentence, index) => {
    if (sentence.cites.length === 0 && sentence.claim === null) issue(ctx, ['sentences', index], 'A sentence needs a passage or a claim behind it');
  });
  page.now.forEach((id, index) => { if (!ids.includes(id)) issue(ctx, ['now', index], 'The current view must point at a sentence on this page'); });
}
/** A page before the gate, written inside or, for a report, outside. */
export const PageDraftSchema = z.strictObject(pageBody).superRefine((page, ctx) => {
  checkPageBody(page, ctx);
  if (page.sentences.length === 0) issue(ctx, ['sentences'], 'A draft needs at least one sentence');
  if (page.now.length === 0) issue(ctx, ['now'], 'A draft must say which sentences are the current view');
});
export type PageDraft = z.infer<typeof PageDraftSchema>;
export const PageSchema = z.strictObject({
  ref: PageRefSchema, ...pageBody,
  /** Sentences whose claim moved on since this version was published. */
  needsReview: List(SentenceIdSchema, 1000),
  /** A page published before v2: one body with page-level citations and no sentences. */
  legacy: z.strictObject({ body: z.string().max(100_000), citations: List(KnowledgeCitationSchema, 100) }).nullable(),
  status: KnowledgeStatusSchema, publishedAt: TimestampSchema.nullable(), asOf: TimestampSchema.nullable(),
}).superRefine((page, ctx) => {
  checkPageBody(page, ctx);
  if ((page.legacy !== null) !== (page.sentences.length === 0)) issue(ctx, ['legacy'], 'A page has either sentences or a legacy body');
  page.needsReview.forEach((id, index) => { if (!page.sentences.some(item => item.id === id)) issue(ctx, ['needsReview', index], 'Unknown sentence'); });
});
export type Page = z.infer<typeof PageSchema>;

// ---------------------------------------------------------------- question

export const QuestionOriginSchema = z.enum(['person', 'chat', 'unknown', 'disputed', 'expired', 'forecast_due', 'empty_cell']);
export const LaneSchema = z.enum(['fix', 'person', 'self']);
export const LeaseSchema = z.strictObject({ id: IdSchema, takenBy: Text(200), expiresAt: TimestampSchema });
export type Lease = z.infer<typeof LeaseSchema>;
export const QuestionSchema = z.strictObject({
  id: IdSchema, text: Text(), parent: IdSchema.nullable(), page: PageRefSchema.nullable(),
  /** The things this question is about; the driver map hangs an unanswered question next to the first one it shows. */
  about: List(EndpointSchema, 10),
  from: QuestionOriginSchema, lane: LaneSchema,
  impact: WeightSchema,
  uncertainty: z.number().min(0).max(1),
  /** Expected model calls. Within a lane the order is impact × uncertainty ÷ costEstimate. */
  costEstimate: z.int().min(1).max(100_000),
  state: z.enum(['waiting', 'taken', 'digesting', 'answered', 'parked']),
  why: Text(1000), proposedBy: ActorSchema, reviewedBy: ActorSchema.nullable(), lease: LeaseSchema.nullable(), createdAt: TimestampSchema,
}).superRefine((question, ctx) => {
  if ((question.state === 'taken') !== (question.lease !== null)) issue(ctx, ['lease'], 'A taken question, and only that, holds a lease');
  if ((question.lane === 'person') !== (question.from === 'person' || question.from === 'chat'))
    issue(ctx, ['lane'], 'The person lane is for questions a person asked, and only those');
});
export type Question = z.infer<typeof QuestionSchema>;

// ---------------------------------------------------------------- rules

const ConfidenceRuleSchema = z.strictObject({ minIndependent: z.int().min(1).max(100), needsOriginalDocument: z.boolean(), allowsUnresolvedOpposition: z.boolean() });
/** One per space. Data, versioned like everything else, not code. */
export const RulesSchema = z.strictObject({
  version: Int(1_000_000),
  angles: List(z.strictObject({ id: Text(100), name: Text(300), values: List(EndpointSchema, 100) }), 20),
  reviewAfterDays: z.int().min(1).max(3650),
  confidence: z.strictObject({ medium: ConfidenceRuleSchema, high: ConfidenceRuleSchema }),
  limits: z.strictObject({
    selfQuestionsPerRound: Int(100), roundsPerDay: Int(100),
    modelCallsPerRound: Int(10_000), modelCallsPerDay: Int(100_000), secondsPerCall: z.int().min(1).max(3600),
    moneyPerDay: BudgetSchema.shape.maxMoney,
    /** Part of the day's budget kept for questions a person asked. */
    personShare: z.number().min(0).max(1),
  }),
  /** Both switches relax a check. The strict value is the default, and only the owner of the space may change it. */
  conflicts: z.enum(['escalate', 'publish_both']).default('escalate'),
  staleBasis: z.enum(['hide', 'mark']).default('hide'),
});
export type Rules = z.infer<typeof RulesSchema>;
export const DEFAULT_RULES: Rules = Object.freeze(RulesSchema.parse({
  version: 0, angles: [], reviewAfterDays: 90,
  confidence: {
    medium: { minIndependent: 2, needsOriginalDocument: false, allowsUnresolvedOpposition: true },
    high: { minIndependent: 3, needsOriginalDocument: true, allowsUnresolvedOpposition: false },
  },
  limits: { selfQuestionsPerRound: 3, roundsPerDay: 5, modelCallsPerRound: 40, modelCallsPerDay: 200, secondsPerCall: 180, moneyPerDay: null, personShare: 0.5 },
}));

// ---------------------------------------------------------------- driver map

/** `page:…`, `name:…` or `question:…`. Long enough for a name whose normalized form grows. */
const NodeIdSchema = Text(10_000);
export const MapNodeSchema = z.strictObject({
  id: NodeIdSchema, name: Text(2000), pageRef: PageRefSchema.nullable(), layer: z.int().min(0).max(3),
  kind: z.enum(['topic', 'thing', 'unknown']),
  /** Only for `unknown`: the question nobody has answered, and the node it hangs next to. There is no edge, because no passage backs one. */
  questionId: IdSchema.nullable(), near: NodeIdSchema.nullable(),
  changed: z.boolean(),
});
export type MapNode = z.infer<typeof MapNodeSchema>;
export const MapEdgeSchema = z.strictObject({ claim: ClaimRefSchema, from: NodeIdSchema, to: NodeIdSchema, direction: DriveDirectionSchema, weight: WeightSchema, solid: z.boolean(), changed: z.boolean() });
export type MapEdge = z.infer<typeof MapEdgeSchema>;
export const MAP_MAX_NODES = 14;
export const MAP_MAX_LOOPS = 3;
/** Computed on request and never stored. */
export const DriverMapSchema = z.strictObject({
  question: z.strictObject({ id: IdSchema, text: Text() }), asOf: TimestampSchema, round: Int(1_000_000),
  nodes: List(MapNodeSchema, MAP_MAX_NODES), edges: List(MapEdgeSchema, 10_000),
  loops: List(z.array(NodeIdSchema).min(2).max(MAP_MAX_NODES), MAP_MAX_LOOPS),
  /** How many more drivers and open questions did not fit. */
  hidden: Int(100_000),
}).superRefine((map, ctx) => {
  const ids = new Set(map.nodes.map(node => node.id));
  if (ids.size !== map.nodes.length) issue(ctx, ['nodes'], 'Node ids must be distinct');
  map.edges.forEach((edge, index) => { if (!ids.has(edge.from) || !ids.has(edge.to)) issue(ctx, ['edges', index], 'An edge must join two shown nodes'); });
  map.loops.forEach((loop, index) => { if (loop.some(id => !ids.has(id))) issue(ctx, ['loops', index], 'A loop must run through shown nodes'); });
});
export type DriverMap = z.infer<typeof DriverMapSchema>;

export const RoundStepSchema = z.enum(['split', 'find', 'ingest', 'judge', 'write', 'next']);
export const RoundChangeSchema = z.strictObject({
  kind: z.enum(['claim_added', 'claim_changed', 'claim_needs_review', 'claim_withdrawn', 'page_published', 'question_added', 'question_answered']),
  text: Text(), why: Text(1000), claim: ClaimRefSchema.nullable(), page: PageRefSchema.nullable(), questionId: IdSchema.nullable(),
});
export const RoundSchema = z.strictObject({
  round: z.int().min(1).max(1_000_000), startedAt: TimestampSchema, endedAt: TimestampSchema.nullable(),
  /** Where a running round has got to; null once it has ended. */
  step: RoundStepSchema.nullable(),
  spent: CostSchema, changes: List(RoundChangeSchema, 500),
}).superRefine((round, ctx) => { if ((round.endedAt === null) !== (round.step !== null)) issue(ctx, ['step'], 'A running round, and only that, has a step'); });
export type Round = z.infer<typeof RoundSchema>;

// ---------------------------------------------------------------- the five ports, plus two reads for the web

const Purpose = Text(100);
export const QuestionDraftSchema = z.strictObject({ text: Text(), parent: IdSchema.nullable(), about: List(EndpointSchema, 10), from: z.enum(['person', 'chat', 'unknown']), why: Text(1000) });
export type QuestionDraft = z.infer<typeof QuestionDraftSchema>;

export const AskRequestV2Schema = z.strictObject({ question: Text(), purpose: Purpose, conversationId: IdSchema.optional(), asOf: TimestampSchema.optional(), budget: BudgetSchema.optional() });
export const AnswerStatementSchema = z.strictObject({ text: Text(5000), cites: List(CiteSchema, 20), claim: ClaimRefSchema.nullable() })
  .refine(statement => statement.cites.length > 0 || statement.claim !== null, { message: 'A statement needs a passage or a claim behind it' });
export const AnswerSchema = z.strictObject({
  id: IdSchema, question: Text(), state: z.enum(['answered', 'partial', 'unanswered']), asOf: TimestampSchema.nullable(),
  statements: List(AnswerStatementSchema, 50), missing: List(Text(1000), 50),
  /** Ready to send to `putQuestion` as they are. */
  questionDrafts: List(QuestionDraftSchema, 20), cost: CostSchema,
}).superRefine((answer, ctx) => {
  if ((answer.state === 'unanswered') !== (answer.statements.length === 0)) issue(ctx, ['statements'], 'Only an unanswered question has no statements');
  if ((answer.state === 'answered') !== (answer.missing.length === 0)) issue(ctx, ['missing'], 'Anything short of a full answer must say what is missing');
});
export type Answer = z.infer<typeof AnswerSchema>;

export const ReadPageRequestSchema = z.strictObject({ pageId: IdSchema, versionId: IdSchema.optional(), asOf: TimestampSchema.optional(), purpose: Purpose })
  .refine(request => request.versionId === undefined || request.asOf === undefined, { message: 'Name a version or a time, not both' });

/** What the sender already knows. Anything left out is worked out later. */
export const KnownFeaturesSchema = SourceFeaturesSchema.pick({ language: true, publishedAt: true, publisher: true, heardFrom: true, kind: true, side: true, mentions: true }).partial();
const handedBack = { questionId: IdSchema.nullable(), leaseId: IdSchema.nullable() };
export const PutBackRequestSchema = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('source'), title: Text(500), source: SourceUpsertSchema, features: KnownFeaturesSchema, ...handedBack }),
  z.strictObject({ what: z.literal('report'), report: PageDraftSchema, ...handedBack }),
]).superRefine((request, ctx) => {
  if (request.what === 'report' && request.report.kind !== 'report') issue(ctx, ['report', 'kind'], 'Only a report is written outside');
  if (request.leaseId !== null && request.questionId === null) issue(ctx, ['questionId'], 'A lease belongs to a question');
});
export type PutBackRequest = z.infer<typeof PutBackRequestSchema>;
export const PutBackResultSchema = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('source'), sourceRef: SourceRefSchema, job: z.strictObject({ id: IdSchema, state: z.enum(['queued', 'running', 'done', 'failed']) }).nullable() }),
  z.strictObject({ what: z.literal('report'), draftId: IdSchema, gate: z.enum(['waiting', 'published', 'rejected']), page: PageRefSchema.nullable(), reason: Text(5000).nullable() }),
]);
export type PutBackResult = z.infer<typeof PutBackResultSchema>;

/** `merged` means the library already had this question, and `question` is that one. */
export const PutQuestionResultSchema = z.strictObject({ question: QuestionSchema, merged: z.boolean() });
export const TakeQuestionRequestSchema = z.strictObject({ taker: Text(200), can: z.array(z.enum(['find_sources', 'write_report', 'try_it'])).min(1).max(3), leaseSeconds: z.int().min(60).max(86_400) });
export const AssignmentSchema = z.strictObject({
  question: QuestionSchema, lease: LeaseSchema,
  known: List(z.strictObject({ text: Text(), claim: ClaimRefSchema.nullable(), page: PageRefSchema.nullable() }), 50),
  missing: List(Text(1000), 50), lookFor: List(Text(1000), 50),
});
export type Assignment = z.infer<typeof AssignmentSchema>;
/** Null when nothing is waiting that this taker can do. */
export const TakeQuestionResultSchema = z.strictObject({ assignment: AssignmentSchema.nullable() });

export const MapRequestSchema = z.strictObject({ questionId: IdSchema, asOf: TimestampSchema.optional() });
export const RoundsRequestSchema = z.strictObject({ questionId: IdSchema, limit: z.int().min(1).max(100) });
export const RoundsResultSchema = z.strictObject({ rounds: List(RoundSchema, 100), limits: RulesSchema.shape.limits });

export const V2_BASE_PATH = '/api/v2/projects/:projectId/spaces/:spaceId/knowledge';
/** One table for both transports: the key is the client method, `tool` is the MCP tool name. */
export const V2_PORTS = Object.freeze({
  ask: { tool: 'ask', path: '/ask', request: AskRequestV2Schema, result: AnswerSchema },
  readPage: { tool: 'read_page', path: '/read-page', request: ReadPageRequestSchema, result: PageSchema },
  putBack: { tool: 'put_back', path: '/put-back', request: PutBackRequestSchema, result: PutBackResultSchema },
  putQuestion: { tool: 'put_question', path: '/put-question', request: QuestionDraftSchema, result: PutQuestionResultSchema },
  takeQuestion: { tool: 'take_question', path: '/take-question', request: TakeQuestionRequestSchema, result: TakeQuestionResultSchema },
  map: { tool: 'map', path: '/map', request: MapRequestSchema, result: DriverMapSchema },
  rounds: { tool: 'rounds', path: '/rounds', request: RoundsRequestSchema, result: RoundsResultSchema },
} as const);

export const EnvelopeV2Schema = <T extends z.ZodTypeAny>(data: T) => z.strictObject({ contractVersion: z.literal(CONTRACT_VERSION_V2), requestId: Text(200), effectiveScope: ScopeSchema, observedAt: TimestampSchema, data, warnings: List(Text(500), 30) });
