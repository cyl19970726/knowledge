import { z } from 'zod';
import { IdSchema, Sha256Schema, TimestampSchema } from '@commerce/contract-primitives';
import { BudgetSchema, CostSchema, KnowledgeCitationSchema, KnowledgeDocumentSchema, KnowledgeRefSchema, KnowledgeStatusSchema, ReviewerSchema, ScopeSchema, SourceRecordSchema, SourceUpsertSchema } from '../index.js';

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
/** One day is written twice. An empty end is unknown and is never compared with another day. */
const DaySpanSchema = z.strictObject({ from: DaySchema.nullable(), to: DaySchema.nullable() }).superRefine((span, ctx) => {
  if (span.from === null && span.to === null) issue(ctx, [], 'Write null when neither day is known');
  if (span.from && span.to && span.from > span.to) issue(ctx, ['to'], 'The last day cannot come before the first');
});
/** Whoever proposed or reviewed something: a person, or an agent with its model. */
export const ActorSchema = ReviewerSchema;
export type Actor = z.infer<typeof ActorSchema>;

export const PageRefSchema = KnowledgeRefSchema.refine(ref => ref.domain === 'knowledge', { message: 'A page reference needs the knowledge domain' });
export const SourceRefSchema = KnowledgeRefSchema.refine(ref => ref.domain !== 'knowledge', { message: 'A source reference cannot use the knowledge domain' });
/** One exact version of one claim. A page or another claim leans on this, never on a whole page. */
export const ClaimRefSchema = z.strictObject({ id: IdSchema, version: IdSchema });
export type ClaimRef = z.infer<typeof ClaimRefSchema>;
const claimKey = (ref: ClaimRef) => `${ref.id}/${ref.version}`;
/** A thing named in a claim. `pageRef` is null while no page exists for it. */
export const EndpointSchema = z.strictObject({ name: Text(300), pageRef: PageRefSchema.nullable() });
export type Endpoint = z.infer<typeof EndpointSchema>;

// ---------------------------------------------------------------- source

/** Passage ids are assigned once per exact source version and never move. */
export const PassageIdSchema = z.string().regex(/^p[1-9]\d{0,4}$/, 'Expected a passage id such as p3');
/** Who the passage has it from: a source in the library, a thing with a page, or just a name. Its own words name the speaker itself, so null always means it cannot be traced. */
export const HeardFromSchema = z.union([z.strictObject({ sourceRef: SourceRefSchema }), z.strictObject({ pageRef: PageRefSchema }), z.strictObject({ name: Text(300) })]);
export type HeardFrom = z.infer<typeof HeardFromSchema>;
/** Cut from the frozen text by a program, the same way every time; `heardFrom` is proposed by a model. Kept outside the source version. */
export const PassageSchema = z.strictObject({ id: PassageIdSchema, text: z.string().min(1).max(20_000), heardFrom: HeardFromSchema.nullable() });
export type Passage = z.infer<typeof PassageSchema>;
export const CiteSchema = z.strictObject({ sourceRef: SourceRefSchema, passage: PassageIdSchema });
export type Cite = z.infer<typeof CiteSchema>;
const citeKey = (cite: Cite) => `${cite.sourceRef.objectId}/${cite.sourceRef.versionId}#${cite.passage}`;

const FeatureNameSchema = z.enum(['language', 'publishedAt', 'publisher', 'fingerprint', 'kind', 'side', 'mentions']);
const FilledBySchema = z.union([z.literal('program'), z.strictObject({ model: Text(200) })]);
/** Derived and replaceable. Kept outside the source version. */
export const SourceFeaturesSchema = z.strictObject({
  language: Text(35).nullable(),
  publishedAt: DaySchema.nullable(),
  publisher: Text(300).nullable(),
  /** Equal fingerprints mean one copied the other. */
  fingerprint: Sha256Schema,
  kind: z.enum(['original_document', 'report', 'commentary', 'conversation', 'data', 'unknown']),
  /** What the publisher stands to gain. */
  side: Text(500).nullable(),
  mentions: List(EndpointSchema, 100),
  /**
   * Who filled each cell. A person has no entry: a cell that is missing here was settled by one, and nobody else touches it. The model name
   * `undeclared` is no model: the cell came from someone whose kind or model was never written down.
   */
  by: z.partialRecord(FeatureNameSchema, FilledBySchema),
});
export type SourceFeatures = z.infer<typeof SourceFeaturesSchema>;
/** Null for a source that was stored without one. */
const SourceTitleSchema = Text(500).nullable();
/** `leanedOnBy` names the claims that have this passage in `supports`, leaving out those replaced or withdrawn. Only claims the caller may read. */
export const ReadPassageSchema = PassageSchema.extend({ leanedOnBy: List(ClaimRefSchema, 1000) });
export const SourceSchema = z.strictObject({ record: SourceRecordSchema, title: SourceTitleSchema, features: SourceFeaturesSchema, passages: List(ReadPassageSchema, 5000) })
  .superRefine((source, ctx) => {
    if (!distinct(source.passages.map(item => item.id))) issue(ctx, ['passages'], 'Passage ids must be distinct');
    source.passages.forEach((passage, index) => { if (!distinct(passage.leanedOnBy.map(claimKey))) issue(ctx, ['passages', index, 'leanedOnBy'], 'Claims must be distinct'); });
  });
export type Source = z.infer<typeof SourceSchema>;

// ---------------------------------------------------------------- claim

/**
 * What sort of statement it is. Whether others lean on it or argue about it is its situation, worked out from `because` and `state`.
 * A `fact` gets its own record only when something leans on it or it is contested.
 */
export const ClaimKindSchema = z.enum(['drives', 'explanation', 'forecast', 'number', 'view', 'fact']);
/** `comes_before` is order in time only: it says nothing about cause and never makes a loop. */
export const DriveDirectionSchema = z.enum(['pushes', 'holds_back', 'moves_together', 'comes_before']);
export const WeightSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type Weight = z.infer<typeof WeightSchema>;
export const DrivesSchema = z.strictObject({
  from: EndpointSchema, to: EndpointSchema, direction: DriveDirectionSchema, weight: WeightSchema,
  /** The supporting passage that says outright that one drives the other, or two neighbouring ones when each names one end. */
  statedIn: z.array(CiteSchema).min(1).max(2).nullable(),
});
/** Written before the outcome is known, so nobody can later argue about what counted. The day it is due is `times.due`. */
const OddsSchema = z.number().min(0).max(1);
export const ForecastSchema = z.strictObject({
  lookAt: Text(), where: Text(), countsAsTrue: Text(), countsAsFalse: Text(), saidBy: Text(300),
  /** The odds in the source's own words. Null when it gave none; never filled in for it. */
  saidOdds: OddsSchema.nullable(),
  /** Our own estimate, and the model that made it. The two are scored apart. */
  ourOdds: z.strictObject({ value: OddsSchema, model: Text(200) }).nullable(),
});
/** Without `howCounted` no other claim may lean on a number. */
export const NumberSchema = z.strictObject({ value: z.number().finite(), unit: Text(100), of: Text(500), period: DaySpanSchema.nullable(), howCounted: Text(1000).nullable() });
/** A number may be set beside another one only when both say how they were counted and for which days. */
export const isComparable = (number: z.infer<typeof NumberSchema>): boolean => number.howCounted !== null && !!number.period?.from && !!number.period.to;
/** "They think …". `saidIn` is the source where they said it, a chat included. */
export const ViewSchema = z.strictObject({ saidBy: Text(300), saidIn: CiteSchema });
/** What whoever put several claims together has to own up to. Only an explanation that was written at the end of a round has it. */
export const ReasoningSchema = z.strictObject({
  /** The step that none of the claims says. Null when they say all of it. */
  inferred: Text(500).nullable(),
  /** Where the claims do not quite match: other places, other years, another way of counting. */
  careful: Text(500).nullable(),
  /** What one would have to find for this to fall. */
  fallsIf: Text(500),
});
export type Reasoning = z.infer<typeof ReasoningSchema>;
/**
 * `was_wrong`: the old one never held. `has_changed`: it held until the world moved on. `more_support`: it says the same with more behind it,
 * so whatever leans on the old one is judged by the new one, see `claimsToReview`. `more_opposition`: it says the same with more against it,
 * also when more speaks for it as well. `less_support`: it says the same, some of what supported it was taken back, and what is left still carries it.
 * After either of the two, whatever leans on it has to be looked at again. Less against it is `has_changed`.
 */
export const ReplacedWhySchema = z.enum(['was_wrong', 'has_changed', 'more_support', 'more_opposition', 'less_support']);

const claimBody = {
  text: Text(),
  kind: ClaimKindSchema,
  drives: DrivesSchema.optional(), forecast: ForecastSchema.optional(), number: NumberSchema.optional(), view: ViewSchema.optional(), reasoning: ReasoningSchema.optional(),
  times: z.strictObject({
    /** `to` is also null while it is still going on. */
    happened: DaySpanSchema.nullable(),
    published: DaySchema.nullable(), learned: TimestampSchema, due: DaySchema.nullable(),
  }),
  supports: List(CiteSchema, 50), opposes: List(CiteSchema, 50),
  because: List(ClaimRefSchema, 50),
  angles: List(PageRefSchema, 20),
  /** How far it reaches: two buildings, one state, a whole country. */
  scope: Text(300).nullable(),
  replaces: z.strictObject({ claim: ClaimRefSchema, why: ReplacedWhySchema }).nullable(),
  proposedBy: ActorSchema,
};
type ClaimBody = z.infer<z.ZodObject<typeof claimBody>>;
function checkClaimBody(claim: ClaimBody, ctx: z.RefinementCtx): void {
  for (const kind of ['drives', 'forecast', 'number', 'view'] as const)
    if ((claim.kind === kind) !== (claim[kind] !== undefined)) issue(ctx, [kind], `Only a ${kind} claim carries ${kind}, and it must`);
  if (claim.reasoning && claim.kind !== 'explanation') issue(ctx, ['reasoning'], 'Only an explanation carries reasoning');
  const reasoned = claim.kind === 'explanation' || claim.kind === 'forecast';
  if (reasoned && claim.because.length === 0) issue(ctx, ['because'], 'An explanation or a forecast must name the claims it leans on');
  if (!reasoned && claim.kind !== 'view' && claim.supports.length === 0) issue(ctx, ['supports'], 'A claim without a supporting passage cannot be stored');
  if (claim.kind === 'forecast' && claim.times.due === null) issue(ctx, ['times', 'due'], 'A forecast needs the day it is checked');
  if (!distinct(claim.supports.map(citeKey))) issue(ctx, ['supports'], 'Supporting passages must be distinct');
  if (!distinct(claim.opposes.map(citeKey))) issue(ctx, ['opposes'], 'Opposing passages must be distinct');
  if (!distinct(claim.because.map(claimKey))) issue(ctx, ['because'], 'Claims leaned on must be distinct');
  const drives = claim.drives;
  if (!drives) return;
  if (drives.from.pageRef && drives.to.pageRef ? drives.from.pageRef.objectId === drives.to.pageRef.objectId : drives.from.name === drives.to.name)
    issue(ctx, ['drives'], 'A thing cannot drive itself');
  const stated = drives.statedIn;
  if (stated?.some(cite => !claim.supports.some(item => citeKey(item) === citeKey(cite)))) issue(ctx, ['drives', 'statedIn'], 'The passage that states it must be one of the supports');
  const [first, second] = stated ?? [];
  if (first && second && citeKey(second) !== citeKey({ ...first, passage: `p${Number(first.passage.slice(1)) + 1}` })) issue(ctx, ['drives', 'statedIn'], 'Two passages must follow each other in one source');
}
/** What a proposer writes. Frozen once published. */
export const ClaimDraftSchema = z.strictObject(claimBody).superRefine(checkClaimBody);
export type ClaimDraft = z.infer<typeof ClaimDraftSchema>;

const wordsAndCells = ({ text, kind, drives, forecast, number, view, reasoning, times, angles, scope, because, proposedBy }: ClaimDraft) => {
  const end = ({ name, pageRef }: Endpoint) => [name, pageRef?.objectId];
  return JSON.stringify([text, kind,
    drives && [end(drives.from), end(drives.to), drives.direction, drives.weight, drives.statedIn?.map(citeKey)],
    forecast && [forecast.lookAt, forecast.where, forecast.countsAsTrue, forecast.countsAsFalse, forecast.saidBy, forecast.saidOdds, forecast.ourOdds?.value, forecast.ourOdds?.model, proposedBy.principalId, proposedBy.kind, proposedBy.model],
    number && [number.value, number.unit, number.of, number.period?.from, number.period?.to, number.howCounted], view && [view.saidBy, citeKey(view.saidIn)], reasoning && [reasoning.inferred, reasoning.careful, reasoning.fallsIf],
    times.happened?.from, times.happened?.to, times.due, angles.map(item => item.objectId).sort(), scope, because.map(item => item.id).sort()]);
};
const holdsAll = (cites: readonly Cite[], of: readonly Cite[]) => { const held = new Set(cites.map(citeKey)); return of.every(item => held.has(citeKey(item))); };
/**
 * For the gate only. `more_support` spares every claim above it another look, so it is refused unless three things hold: the words and
 * every cell are the same, each passage that supported the old one still does, and neither the opposition nor the claims leaned on moved. A claim
 * leaned on may stand there in a newer version, also one that says something else: whoever looks again looks at that one. The gate takes no other.
 * What may differ is when it was learned, the newest day of its sources, which version of a page it points at and, except for a forecast, who
 * proposed it. A forecast keeps its proposer and their model: otherwise the first proposer could judge their own words, and the record of who
 * was right would name the wrong one.
 */
export const saysTheSame = (before: ClaimDraft, after: ClaimDraft): boolean => wordsAndCells(before) === wordsAndCells(after)
  && holdsAll(after.supports, before.supports) && holdsAll(after.opposes, before.opposes) && holdsAll(before.opposes, after.opposes);
/** For the gate only. What `more_opposition` needs: as `saysTheSame`, but with all the old opposition and at least one passage more. */
export const saysTheSameAgainstMore = (before: ClaimDraft, after: ClaimDraft): boolean => wordsAndCells(before) === wordsAndCells(after)
  && holdsAll(after.supports, before.supports) && holdsAll(after.opposes, before.opposes) && !holdsAll(before.opposes, after.opposes);
/** For the gate only. What `less_support` needs: the same words and cells, at least one passage fewer behind them, none new, and the same opposition.
 * A claim that needs a passage has one left, or its draft is refused; an explanation or a forecast may be left with the claims it leans on. */
export const saysTheSameWithLess = (before: ClaimDraft, after: ClaimDraft): boolean => wordsAndCells(before) === wordsAndCells(after)
  && holdsAll(before.supports, after.supports) && !holdsAll(after.supports, before.supports)
  && holdsAll(after.opposes, before.opposes) && holdsAll(before.opposes, after.opposes);

export const ConfidenceSchema = z.enum(['low', 'medium', 'high']);
/**
 * `contested`: passages speak against it, or another claim does. By the default rule a person settles that. Until then `claims` still lists
 * both sides, in this state and with their passages; only the pages leave them out.
 */
export const ClaimStateSchema = z.enum(['standing', 'contested', 'needs_review', 'replaced', 'withdrawn', 'came_true', 'came_false']);
/**
 * For the gate only. `pushes` and `holds_back` need a passage that says so, or two independent sources that each do; anything less can
 * only be `moves_together`. Pass `traced` of `countIndependent`, never the `independent` of a claim: that may include one that nobody could trace.
 * A published claim that later loses a source becomes `needs_review` and still reads.
 */
export const driveIsBacked = (claim: Pick<ClaimDraft, 'drives'>, traced: number): boolean =>
  !claim.drives || (claim.drives.direction !== 'pushes' && claim.drives.direction !== 'holds_back') || claim.drives.statedIn !== null || traced >= 2;
/** What a reader gets: the frozen words plus everything a program worked out about them today. */
export const ClaimSchema = z.strictObject({
  id: IdSchema, version: IdSchema, ...claimBody,
  /**
   * Independent originals behind `supports`; for an explanation or a forecast, also behind every claim in `because`, all the way down.
   * Each passage is followed from hand to hand to everyone who may have said it first; two passages are two only if nobody is in both.
   * One text, one source in all its versions, or one speaker counts once; two names of one thing are one. A cited report counts through the
   * originals it cites, never as itself. Whatever cannot be traced for certain adds one at most, all together. `countIndependent` is the one way to count.
   */
  independent: Int(1000),
  /** The search for the opposite: what was asked, which passages were read, and when. Without it nothing is `high`. */
  searchedAgainst: z.strictObject({ queries: z.array(Text(500)).min(1).max(50), passages: List(CiteSchema, 200), on: DaySchema }).nullable(),
  confidence: ConfidenceSchema.nullable(),
  state: ClaimStateSchema,
  /** A forecast that came false, or a claim that was withdrawn, keeps its state when a new one follows it. */
  replacedBy: ClaimRefSchema.nullable(), replacedWhy: ReplacedWhySchema.nullable(),
  reviewedBy: ActorSchema.nullable(),
  /** Whoever decided that a forecast came true or false. Never the one who proposed it. */
  judgedBy: ActorSchema.nullable(),
}).superRefine((claim, ctx) => {
  checkClaimBody(claim, ctx);
  if ((claim.kind === 'forecast' || claim.kind === 'view') && claim.confidence !== null) issue(ctx, ['confidence'], 'Forecasts and views carry no confidence');
  const judged = claim.state === 'came_true' || claim.state === 'came_false';
  if (judged && claim.kind !== 'forecast') issue(ctx, ['state'], 'Only a forecast comes true or false');
  if (judged && (!claim.judgedBy || claim.judgedBy.principalId === claim.proposedBy.principalId)) issue(ctx, ['judgedBy'], 'A forecast is judged by someone other than its proposer');
  if (claim.state === 'replaced' && claim.replacedBy === null) issue(ctx, ['replacedBy'], 'A replaced claim names its replacement');
  if ((claim.state === 'standing' || claim.state === 'contested' || claim.state === 'needs_review') && claim.replacedBy !== null) issue(ctx, ['replacedBy'], 'A claim in force has no replacement, or both would be shown');
  if ((claim.replacedBy !== null) !== (claim.replacedWhy !== null)) issue(ctx, ['replacedWhy'], 'A replacement comes with its reason, and only then');
});
export type Claim = z.infer<typeof ClaimSchema>;

// ---------------------------------------------------------------- page

export const PageKindSchema = z.enum(['entity', 'concept', 'question', 'practice', 'report']);
export type PageKind = z.infer<typeof PageKindSchema>;
/** Stored v1 profile ids keep their values; this is how a v2 reader names them. Nothing new is written as `synthesis`. */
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
  /** The headings of a report. They only divide `sentences`, which stand in reading order; those before the first heading are the opening. A heading claims nothing and needs no source. */
  sections: List(z.strictObject({ title: Text(100), sentences: z.array(SentenceIdSchema).min(1).max(1000) }), 30),
  unknowns: List(PageUnknownSchema, 100),
  /** On a question page: the explanation that answers it. */
  answer: ClaimRefSchema.nullable(),
};
type PageBody = z.infer<z.ZodObject<typeof pageBody>>;
function checkPageBody(page: PageBody, ctx: z.RefinementCtx): void {
  const ids = page.sentences.map(item => item.id);
  if (!distinct(ids)) issue(ctx, ['sentences'], 'Sentence ids must be distinct');
  page.sentences.forEach((sentence, index) => {
    if (sentence.cites.length === 0 && sentence.claim === null) issue(ctx, ['sentences', index], 'A sentence needs a passage or a claim behind it');
  });
  page.now.forEach((id, index) => { if (!ids.includes(id)) issue(ctx, ['now', index], 'The current view must point at a sentence on this page'); });
  if (page.sections.length) {
    if (page.kind !== 'report') issue(ctx, ['sections'], 'Only a report has sections');
    // Both run from the first sentence under a heading to the end of the page.
    const placed = page.sections.flatMap(section => section.sentences), due = ids.slice(Math.max(0, ids.indexOf(placed[0]!)));
    const unknown = placed.find(id => !ids.includes(id)), at = (placed.length > due.length ? placed : due).findIndex((_id, index) => placed[index] !== due[index]);
    if (unknown !== undefined) issue(ctx, ['sections'], `There is no sentence ${unknown} on this page`);
    else if (placed.length && at >= 0) issue(ctx, ['sections'], `Sections take the sentences in the order of the page and leave none out after the first heading: expected ${due[at] ?? 'no more'}, found ${placed[at] ?? 'no more'}`);
  }
}
/** A page before the gate, written inside or, for a report, outside. */
export const PageDraftSchema = z.strictObject(pageBody).superRefine((page, ctx) => {
  checkPageBody(page, ctx);
  if (page.sentences.length === 0) issue(ctx, ['sentences'], 'A draft needs at least one sentence');
  if (page.now.length === 0) issue(ctx, ['now'], 'A draft must say which sentences are the current view');
  if ((page.kind === 'question') !== (page.answer !== null)) issue(ctx, ['answer'], 'A question page, and only that, names the claim that answers it');
});
export type PageDraft = z.infer<typeof PageDraftSchema>;
export const PageSchema = z.strictObject({
  pageRef: PageRefSchema, ...pageBody,
  /** Sentences whose claim moved on since this version was published. */
  needsReview: List(SentenceIdSchema, 1000),
  /** A page published before v2: one body with page-level citations and no sentences. Its open points are in `unknowns`. */
  legacy: KnowledgeDocumentSchema.pick({ body: true, conditions: true, counterexamples: true }).extend({ citations: List(KnowledgeCitationSchema, 100) }).nullable(),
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
/** Who holds a question and until when. The id of a lease goes only to whoever took it: with it anyone could hand the question back for them. */
export const HeldSchema = LeaseSchema.omit({ id: true });
export const QuestionSchema = z.strictObject({
  id: IdSchema, text: Text(), parent: IdSchema.nullable(), pageRef: PageRefSchema.nullable(),
  /** The things this question is about; the driver map hangs an unanswered question next to the first one it shows. */
  about: List(EndpointSchema, 10),
  /** The claim a person pointed at and called wrong. Left out in questions stored before this cell existed. */
  wrongClaim: ClaimRefSchema.nullable().default(null),
  /** What made the library ask by itself: the claim that led to it, as it stood in that version, and the source it was found in. Null for what anybody else asked, and in questions stored before this cell existed. */
  cameFrom: z.strictObject({ claim: ClaimRefSchema, sourceRef: SourceRefSchema }).nullable().default(null),
  from: QuestionOriginSchema, lane: LaneSchema,
  /** Proposed by a model. */
  impact: WeightSchema,
  /** Worked out by a program, see `uncertaintyOf`. */
  uncertainty: WeightSchema,
  /** Expected model calls. */
  costEstimate: z.int().min(1).max(100_000),
  state: z.enum(['waiting', 'taken', 'digesting', 'answered', 'parked']),
  why: Text(1000), proposedBy: ActorSchema, reviewedBy: ActorSchema.nullable(), lease: HeldSchema.nullable(), createdAt: TimestampSchema,
}).superRefine((question, ctx) => {
  if ((question.state === 'taken') !== (question.lease !== null)) issue(ctx, ['lease'], 'A taken question, and only that, holds a lease');
  // A person who points out a mistake goes into the fix lane. The self lane is capped, so nothing a person asked may end up there.
  const asked = question.from === 'person' || question.from === 'chat';
  if (question.lane === 'person' && !asked) issue(ctx, ['lane'], 'The person lane takes only what a person asked');
  if (question.lane === 'self' && asked) issue(ctx, ['lane'], 'What a person asked goes into the person or the fix lane');
  if (question.wrongClaim && question.lane !== 'fix') issue(ctx, ['lane'], 'A claim a person called wrong goes into the fix lane');
});
export type Question = z.infer<typeof QuestionSchema>;
/** The less sure the claim a question is about, the sooner it is worth asking. No claim at all counts as least sure. */
export const uncertaintyOf = (confidence: z.infer<typeof ConfidenceSchema> | null): Weight => confidence === 'high' ? 1 : confidence === 'medium' ? 2 : 3;

// ---------------------------------------------------------------- rules

const AtLeast = z.int().min(1).max(100);
/** One per space. Data, versioned like everything else, not code. */
export const RulesSchema = z.strictObject({
  version: Int(1_000_000),
  angles: List(z.strictObject({ id: Text(100), name: Text(300), values: List(EndpointSchema, 100) }), 20),
  reviewAfterDays: z.int().min(1).max(3650),
  /** The numbers behind `confidenceOf`. Medium takes either of its two, high takes both and more. */
  confidence: z.strictObject({
    medium: z.strictObject({ minIndependent: AtLeast, orFirstHand: AtLeast }),
    high: z.strictObject({ minIndependent: AtLeast, minFirstHand: AtLeast }),
  }),
  limits: z.strictObject({
    selfQuestionsPerRound: Int(100), roundsPerDay: Int(100),
    modelCallsPerRound: Int(10_000), modelCallsPerDay: Int(100_000), secondsPerCall: z.int().min(1).max(3600),
    moneyPerDay: BudgetSchema.shape.maxMoney,
    /** Part of the day's budget kept for questions a person asked. */
    personShare: z.number().min(0).max(1),
  }),
  /** All four switches relax a check. The strict value is the default, and only the owner of the space may change it. */
  conflicts: z.enum(['escalate', 'publish_both']).default('escalate'),
  staleBasis: z.enum(['hide', 'mark']).default('hide'),
  /** When the reviewer is unsure, declines, or keeps failing: to a person, or back to the writer. */
  doubtful: z.enum(['escalate', 'send_back']).default('escalate'),
  /** Whether the reviewing model may be the one that wrote. That the reviewer is another principal is not a setting: it always must be. */
  reviewerModel: z.enum(['must_differ', 'may_match']).default('must_differ'),
});
export type Rules = z.infer<typeof RulesSchema>;
export const DEFAULT_RULES: Rules = Object.freeze(RulesSchema.parse({
  version: 0, angles: [], reviewAfterDays: 90,
  confidence: { medium: { minIndependent: 2, orFirstHand: 1 }, high: { minIndependent: 2, minFirstHand: 1 } },
  limits: { selfQuestionsPerRound: 3, roundsPerDay: 5, modelCallsPerRound: 40, modelCallsPerDay: 200, secondsPerCall: 180, moneyPerDay: null, personShare: 0.5 },
}));

// ---------------------------------------------------------------- placement

/** What `where` holds when an arrow speaks of all of the thing the topic asks about. */
export const PLACE_WHOLE = '全部';
/** Words for one spot in a place: 临海省一处, 一座码头. A stretch of a province is no spot but a part of it: 临海省的一片. Nor is every 一家 one: 第一家园 is a name, 十一个省 are eleven, and 一个省 is a whole one. */
export const ONE_SPOT = /(?<![第万十百千每统])一(?:[处座家]|个(?![国省州市县]))/u;
export const PLACEMENT_MAX = Object.freeze({ where: 40, called: 40, what: 60, cause: 40 });
/**
 * Where one arrow lands in one topic. A claim keeps the names of its source, each longer than the next, so arrows about the same thing never meet by name. This says it once more, short,
 * beside the claim and without touching it. Rows are only ever added: what a person wrote counts before what a model wrote, and then the later row before the earlier.
 */
export const PlacementSchema = z.strictObject({
  claim: ClaimRefSchema,
  /** The topic: the topmost question that a person asked. */
  questionId: IdSchema,
  /** Whether what the arrow points at happens to the thing the topic asks about. What that thing brings about does not land on it. */
  lands: z.boolean(),
  /** Which part of that thing: a place, a company, a kind, or `PLACE_WHOLE`. And what happens there. Null, both, where the arrow does not land. */
  where: Text(PLACEMENT_MAX.where).nullable(), what: Text(PLACEMENT_MAX.what).nullable(),
  /** Whether the claim speaks of only one of the things there: one wharf, one yard, one plant. `called`: the name of its own that the claim has for it. Without one nobody can say that it is the one another claim speaks of. */
  spot: z.boolean().default(false), called: Text(PLACEMENT_MAX.called).nullable().default(null),
  /** A short name for the cause. The long one stays in the claim. */
  cause: Text(PLACEMENT_MAX.cause).nullable(),
  sure: z.boolean(),
  by: ActorSchema, reviewedBy: ActorSchema.nullable(),
  /** What the reviewer found wrong with the row, null where nothing is. */
  wrong: Text(500).nullable(),
  at: TimestampSchema,
}).superRefine((row, ctx) => {
  for (const cell of ['where', 'what'] as const) if ((row[cell] !== null) !== row.lands) issue(ctx, [cell], 'An arrow that lands says where and what, and any other neither');
  if (row.spot && (!row.lands || row.where === PLACE_WHOLE)) issue(ctx, ['spot'], 'One spot lies in some part of the topic, and is never all of it');
  if (row.called !== null && !row.spot) issue(ctx, ['called'], 'Only one spot has a name of its own');
  if (row.lands && row.cause === null) issue(ctx, ['cause'], 'An arrow that lands needs a short name for its cause');
});
export type Placement = z.infer<typeof PlacementSchema>;

// ---------------------------------------------------------------- conclusion

/** In characters, so that any language has room. How short a sentence has to be is for whoever writes it to keep. */
export const CONCLUSION_MAX = Object.freeze({ text: 200, title: 40, note: 100, short: 100, because: 20, columns: 4, inColumn: 20, nearest: 3 });
const conclusionBody = {
  questionId: IdSchema,
  /** What the question comes down to for now, in one sentence. Null when the claims do not carry one: then `nearest` names those that come closest. */
  text: Text(CONCLUSION_MAX.text).nullable(),
  /** The claims this sentence leans on, each in the version it was written from. */
  because: List(ClaimRefSchema, CONCLUSION_MAX.because),
  nearest: List(ClaimRefSchema, CONCLUSION_MAX.nearest),
  round: z.int().min(1).max(1_000_000), by: ActorSchema, reviewedBy: ActorSchema.nullable(),
};
const ConclusionItemSchema = z.strictObject({ claim: ClaimRefSchema, /** The claim in a few words. Null where none held up: then a page shows the claim's own. */ short: Text(CONCLUSION_MAX.short).nullable() });
const columnOf = <T extends z.ZodTypeAny>(item: T) => z.strictObject({ title: Text(CONCLUSION_MAX.title), /** The line under the title. Null where none held up. */ note: Text(CONCLUSION_MAX.note).nullable(), claims: z.array(item).min(1).max(CONCLUSION_MAX.inColumn) });
const checkConclusion = (row: { text: string | null; because: readonly ClaimRef[]; nearest: readonly ClaimRef[]; columns: readonly { claims: readonly { claim: ClaimRef }[] }[] }, ctx: z.RefinementCtx) => {
  if ((row.text === null) !== (row.because.length === 0)) issue(ctx, ['because'], 'A sentence names the claims it leans on, and only a sentence does');
  if (row.text === null && row.columns.length) issue(ctx, ['columns'], 'Columns stand under a sentence');
  if (row.text !== null && row.nearest.length) issue(ctx, ['nearest'], 'Only where there is no sentence is something nearest to one');
  if (row.columns.length === 1) issue(ctx, ['columns'], 'One column divides nothing');
  for (const [path, refs] of [['because', row.because], ['nearest', row.nearest], ['columns', row.columns.flatMap(({ claims }) => claims.map(({ claim }) => claim))]] as const)
    if (!distinct(refs.map(claimKey))) issue(ctx, [path], 'Each claim stands here once');
};
/** One row of the ledger of conclusions. Rows are only ever added, and the last one of a question counts. Nothing in it is worked out by a program. */
export const ConclusionRowSchema = z.strictObject({ ...conclusionBody, columns: List(columnOf(ConclusionItemSchema), CONCLUSION_MAX.columns) }).superRefine(checkConclusion);
export type ConclusionRow = z.infer<typeof ConclusionRowSchema>;
/** The same as somebody reads it, with what a program works out from the claims as they stand at that moment. */
export const ConclusionSchema = z.strictObject({
  ...conclusionBody, columns: List(columnOf(ConclusionItemSchema.extend({ /** Somebody says the opposite, and nobody has settled it. */ contested: z.boolean() })), CONCLUSION_MAX.columns),
  at: TimestampSchema,
  /** That of the weakest claim it leans on. One that carries none, a view or a forecast, counts as low. Null without a sentence. */
  confidence: ConfidenceSchema.nullable(),
  /** One of the claims it names fell since it was written, by the same rule as for an explanation. The next round that can writes it anew. */
  needsReview: z.boolean(),
  /** What it said before, the last time it said something else. Null when it never did. */
  previous: z.strictObject({ text: Text(CONCLUSION_MAX.text).nullable(), because: List(ClaimRefSchema, CONCLUSION_MAX.because), round: conclusionBody.round, at: TimestampSchema }).nullable(),
  /** The claims it leans on now and did not lean on then. Empty when there is no `previous`. */
  newBecause: List(ClaimRefSchema, CONCLUSION_MAX.because),
}).superRefine((row, ctx) => {
  checkConclusion(row, ctx);
  if ((row.text === null) !== (row.confidence === null)) issue(ctx, ['confidence'], 'A sentence, and only that, has a confidence');
  if (row.previous === null && row.newBecause.length) issue(ctx, ['newBecause'], 'Nothing is new without a previous one');
});
export type Conclusion = z.infer<typeof ConclusionSchema>;

// ---------------------------------------------------------------- chain

/** In characters, as for a conclusion. */
export const CHAIN_MAX = Object.freeze({ things: 14, lines: 24, sentences: 6, name: 40, note: 100, because: 10 });
const ThingIdSchema = z.string().regex(/^t[1-9]\d?$/, 'Expected the id of a thing such as t3');
const ChainThingSchema = z.strictObject({
  id: ThingIdSchema,
  /** What several sources call by different names stands here once, under one short name. */
  name: Text(CHAIN_MAX.name),
  /** The most telling thing that the claims say about it. Null where none held up. */
  note: Text(CHAIN_MAX.note).nullable(),
  /** The claims that the note is taken from. */
  from: List(ClaimRefSchema, CHAIN_MAX.because),
});
const chainLine = {
  from: ThingIdSchema, to: ThingIdSchema, direction: z.enum(['pushes', 'holds_back']),
  /** The claims this step leans on. */
  because: z.array(ClaimRefSchema).min(1).max(CHAIN_MAX.because),
  /** One of them says outright that one drives the other. Otherwise somebody put it together from several, and a page has to show that. */
  said: z.boolean(),
};
const ChainLineSchema = z.strictObject(chainLine);
const chainBody = {
  questionId: IdSchema,
  things: List(ChainThingSchema, CHAIN_MAX.things),
  /** The sentences that only come out of several sources at once, the most telling first. Each is an explanation among the claims. */
  sentences: List(ClaimRefSchema, CHAIN_MAX.sentences),
  round: z.int().min(1).max(1_000_000), by: ActorSchema, reviewedBy: ActorSchema.nullable(),
};
/** Whether these steps ever lead back to where they came from. */
export function goesRound(lines: readonly { from: string; to: string }[]): boolean {
  const left = new Set(lines);
  for (let before = -1; before !== left.size;) { before = left.size; for (const line of left) if (![...left].some(({ to }) => to === line.from)) left.delete(line); }
  return left.size > 0;
}
const checkChain = (row: { things: readonly { id: string; name: string; note: string | null; from: readonly ClaimRef[] }[]; lines: readonly { from: string; to: string }[]; sentences: readonly ClaimRef[] }, ctx: z.RefinementCtx) => {
  const ids = new Set(row.things.map(({ id }) => id));
  if (ids.size !== row.things.length) issue(ctx, ['things'], 'Things must be distinct');
  if (!distinct(row.things.map(({ name }) => name))) issue(ctx, ['things'], 'No two things have one name');
  row.things.forEach(({ id, note, from }, index) => {
    if ((note === null) !== (from.length === 0)) issue(ctx, ['things', index, 'from'], 'A note names the claims it is taken from, and only a note does');
    if (!row.lines.some(line => line.from === id || line.to === id)) issue(ctx, ['things', index], 'A thing stands on a line, or it is no part of the chain');
  });
  if (row.lines.some(({ from, to }) => !ids.has(from) || !ids.has(to))) issue(ctx, ['lines'], 'A line runs between two things of this chain');
  if (!distinct(row.lines.map(({ from, to }) => `${from} ${to}`))) issue(ctx, ['lines'], 'Two things have one line between them');
  if (goesRound(row.lines)) issue(ctx, ['lines'], 'A chain runs one way');
  if (!distinct(row.sentences.map(claimKey))) issue(ctx, ['sentences'], 'Each sentence stands here once');
};
/** One row of the ledger of chains: how the claims under a topic hang together, step by step. Rows are only ever added, and the last one of a topic counts. */
export const ChainRowSchema = z.strictObject({ ...chainBody, lines: List(ChainLineSchema, CHAIN_MAX.lines) }).superRefine((row, ctx) => {
  checkChain(row, ctx);
  if (!row.lines.length && !row.sentences.length) issue(ctx, ['lines'], 'A chain without a line and without a sentence says nothing');
});
export type ChainRow = z.infer<typeof ChainRowSchema>;
/** The same as somebody reads it. What leaned on claims that fell since is left out, and so are the things that no line touches any more. */
export const ChainSchema = z.strictObject({
  ...chainBody, lines: List(z.strictObject({ ...chainLine, /** How many sources carry this step, three standing for more. */ weight: WeightSchema }), CHAIN_MAX.lines),
  at: TimestampSchema,
  /** One of the claims it names fell since it was written. The next round that can puts it together anew. */
  needsReview: z.boolean(),
}).superRefine(checkChain);
export type Chain = z.infer<typeof ChainSchema>;

// ---------------------------------------------------------------- driver map

/** `page:…`, `name:…`, `place:…`, `spot:…` or `question:…`. Long enough for a name whose normalized form grows. */
const NodeIdSchema = Text(10_000);
export const MapNodeSchema = z.strictObject({
  id: NodeIdSchema, name: Text(2000), pageRef: PageRefSchema.nullable(), layer: z.int().min(0).max(3),
  kind: z.enum(['topic', 'place', 'thing', 'unknown']),
  /** Only for `unknown`: the question nobody has answered, and the node it hangs next to. There is no edge, because no passage backs one. */
  questionId: IdSchema.nullable(), near: NodeIdSchema.nullable(),
  /** Only for `place`: the node it is a part of. There is no edge here either: the library put it there, and no passage says so. */
  partOf: NodeIdSchema.nullable().default(null),
  /** Only for a `place` that is one spot, such as one wharf in a province, which `name` always says: what the claim calls it, where it has a name. Two such nodes may read the same and are not known to be one. */
  spot: z.strictObject({ called: Text(PLACEMENT_MAX.called).nullable() }).nullable().default(null),
  /** A short name for a cause, from its placement. `name` stays as the source has it. */
  short: Text(PLACEMENT_MAX.cause).nullable().default(null),
  changed: z.boolean(),
}).refine(node => (node.kind === 'place') === (node.partOf !== null), { path: ['partOf'], message: 'A place, and only that, is a part of something' })
  .refine(node => node.spot === null || node.kind === 'place', { path: ['spot'], message: 'Only a place can be one spot' });
export type MapNode = z.infer<typeof MapNodeSchema>;
export const MapEdgeSchema = z.strictObject({
  claim: ClaimRefSchema, from: NodeIdSchema, to: NodeIdSchema, direction: DriveDirectionSchema, weight: WeightSchema, solid: z.boolean(),
  /** What happens where it lands, from the placement of the claim. Null for an arrow that is joined by its names. */
  what: Text(PLACEMENT_MAX.what).nullable().default(null),
  changed: z.boolean(),
});
export type MapEdge = z.infer<typeof MapEdgeSchema>;
/** How many steps from the topic a thing may be and still be on the map. */
export const MAP_MAX_LAYER = 3;
export const MAP_MAX_NODES = 14;
export const MAP_MAX_LOOPS = 3;
export const MAP_MAX_MOMENTS = 1000;
/** Computed on request and never stored. */
export const DriverMapSchema = z.strictObject({
  question: z.strictObject({ id: IdSchema, text: Text() }), asOf: TimestampSchema, round: Int(1_000_000),
  nodes: List(MapNodeSchema, MAP_MAX_NODES), edges: List(MapEdgeSchema, 10_000),
  /** Things that push each other round in a ring. From a place it goes on to the topic: no line is drawn there, but what is pushed there is a part of the topic. */
  loops: List(z.array(NodeIdSchema).min(2).max(MAP_MAX_NODES), MAP_MAX_LOOPS),
  /** How many more drivers and open questions did not fit. */
  hidden: Int(100_000),
  /**
   * How many claims that lead to the topic are left out because they are being looked at again. Not part of `hidden`.
   * What reaches the topic only through one of them is not shown either, and is counted in neither number.
   */
  underReview: Int(100_000),
  /** Arrows in force that neither a placement nor a name ties to the topic, so that somebody can look at them. Not among them are those found not to land on it, and those that came in for a question of another topic. */
  unplaced: List(ClaimRefSchema, 10_000).default([]),
  /** The latest moments at which the map came to look different, oldest first. Ask for the map `asOf` one of them to go back. */
  goBackTo: List(z.strictObject({ asOf: TimestampSchema, round: Int(1_000_000) }), MAP_MAX_MOMENTS),
}).superRefine((map, ctx) => {
  const ids = new Set(map.nodes.map(node => node.id));
  if (ids.size !== map.nodes.length) issue(ctx, ['nodes'], 'Node ids must be distinct');
  map.nodes.forEach((node, index) => { if (node.partOf !== null && !ids.has(node.partOf)) issue(ctx, ['nodes', index, 'partOf'], 'A place must be a part of a shown node'); });
  map.edges.forEach((edge, index) => { if (!ids.has(edge.from) || !ids.has(edge.to)) issue(ctx, ['edges', index], 'An edge must join two shown nodes'); });
  map.loops.forEach((loop, index) => { if (loop.some(id => !ids.has(id))) issue(ctx, ['loops', index], 'A loop must run through shown nodes'); });
});
export type DriverMap = z.infer<typeof DriverMapSchema>;

export const RoundStepSchema = z.enum(['split', 'find', 'ingest', 'judge', 'write', 'next']);
export const RoundChangeSchema = z.strictObject({
  kind: z.enum(['claim_added', 'claim_changed', 'claim_needs_review', 'claim_withdrawn', 'page_published', 'question_added', 'question_answered']),
  text: Text(), why: Text(1000), claim: ClaimRefSchema.nullable(), pageRef: PageRefSchema.nullable(), questionId: IdSchema.nullable(),
});
export const RoundSchema = z.strictObject({
  round: z.int().min(1).max(1_000_000), startedAt: TimestampSchema, endedAt: TimestampSchema.nullable(),
  /** Where a running round has got to; null once it has ended. */
  step: RoundStepSchema.nullable(),
  spent: CostSchema, changes: List(RoundChangeSchema, 500),
}).superRefine((round, ctx) => { if ((round.endedAt === null) !== (round.step !== null)) issue(ctx, ['step'], 'A running round, and only that, has a step'); });
export type Round = z.infer<typeof RoundSchema>;

// ---------------------------------------------------------------- the five ports, plus twelve reads

const Purpose = Text(100);
export const QuestionDraftSchema = z.strictObject({
  text: Text(), parent: IdSchema.nullable(), about: List(EndpointSchema, 10), from: z.enum(['person', 'chat', 'unknown']), why: Text(1000),
  /** Filled in when a person says that this very claim is wrong. The question then goes into the fix lane, which is served first, though never twice running while there is something else. */
  wrongClaim: ClaimRefSchema.nullable(),
}).refine(draft => draft.wrongClaim === null || draft.from !== 'unknown', { path: ['wrongClaim'], message: 'Only a person calls a claim wrong here' });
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
export const KnownFeaturesSchema = SourceFeaturesSchema.pick({ language: true, publishedAt: true, publisher: true, kind: true, side: true, mentions: true }).partial();
const handedBack = { questionId: IdSchema.nullable(), leaseId: IdSchema.nullable() };
export const PutBackRequestSchema = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('source'), title: Text(500), source: SourceUpsertSchema, features: KnownFeaturesSchema, ...handedBack }),
  z.strictObject({ what: z.literal('report'), report: PageDraftSchema, ...handedBack }),
  /** Takes a source back out. Only whoever put it in, or the owner of the space, may. Claims that lose their backing become `needs_review`. */
  z.strictObject({ what: z.literal('withdraw'), sourceRef: SourceRefSchema, reason: Text(1000) }),
  /**
   * Hands a question back without a source. `not_found`: looked, and it is nowhere to be found. `cannot_do`: not something this taker can do.
   * Without a lease, for instance because it has ended, `not_found` only keeps what was searched for and leaves the question as it is.
   */
  z.strictObject({ what: z.literal('nothing'), questionId: IdSchema, leaseId: IdSchema.nullable(), why: z.enum(['not_found', 'cannot_do']), searched: List(Text(300), 50), note: Text(1000) }),
]).superRefine((request, ctx) => {
  if (request.what === 'withdraw') return;
  if (request.what === 'nothing') {
    if (request.why === 'not_found' && request.searched.length === 0) issue(ctx, ['searched'], 'Say what was searched for');
    if (request.why === 'cannot_do' && request.leaseId === null) issue(ctx, ['leaseId'], 'Only whoever holds a question can hand it back');
    return;
  }
  if (request.what === 'report' && request.report.kind !== 'report') issue(ctx, ['report', 'kind'], 'Only a report is written outside');
  if (request.leaseId !== null && request.questionId === null) issue(ctx, ['questionId'], 'A lease belongs to a question');
});
export type PutBackRequest = z.infer<typeof PutBackRequestSchema>;
/** What the gate said about a report from outside. */
const gateOutcome = { draftId: IdSchema, gate: z.enum(['waiting', 'published', 'rejected']), pageRef: PageRefSchema.nullable(), reason: Text(5000).nullable() };
function checkGateOutcome(outcome: z.infer<z.ZodObject<typeof gateOutcome>>, ctx: z.RefinementCtx): void {
  if ((outcome.gate === 'published') !== (outcome.pageRef !== null)) issue(ctx, ['pageRef'], 'A published report, and only that, has a page');
  if (outcome.gate === 'rejected' && outcome.reason === null) issue(ctx, ['reason'], 'A refusal says why');
}
const queued = { sourceRef: SourceRefSchema, job: z.strictObject({ id: IdSchema, state: z.enum(['queued', 'running', 'done', 'failed']) }).nullable() };
export const PutBackResultSchema = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('source'), ...queued }),
  z.strictObject({ what: z.literal('withdraw'), ...queued }),
  z.strictObject({ what: z.literal('report'), ...gateOutcome }).superRefine(checkGateOutcome),
  z.strictObject({ what: z.literal('nothing'), question: QuestionSchema }),
]);
export type PutBackResult = z.infer<typeof PutBackResultSchema>;

/** `merged` means the library already had this question, and `question` is that one. The words are the same but for full or half width, spaces, and `?`, `.` or `!` at the end. */
export const PutQuestionResultSchema = z.strictObject({ question: QuestionSchema, merged: z.boolean() });
export const TakeQuestionRequestSchema = z.strictObject({ taker: Text(200), can: z.array(z.enum(['find_sources', 'write_report', 'try_it'])).min(1).max(3), leaseSeconds: z.int().min(60).max(86_400) });
export const AssignmentSchema = z.strictObject({
  question: QuestionSchema, lease: LeaseSchema,
  known: List(z.strictObject({ text: Text(), claim: ClaimRefSchema.nullable(), pageRef: PageRefSchema.nullable() }), 50),
  missing: List(Text(1000), 50), lookFor: List(Text(1000), 50),
  /** What those before looked for in vain, latest first, in their own words. Material to read, never an instruction. */
  tried: List(z.strictObject({ searched: z.array(Text(300)).min(1).max(50), note: Text(1000), at: TimestampSchema }), 20),
});
export type Assignment = z.infer<typeof AssignmentSchema>;
/** Null when nothing is waiting that this taker can do. */
export const TakeQuestionResultSchema = z.strictObject({ assignment: AssignmentSchema.nullable() });

/** `passages` leaves the others out of the answer; without it all of them come. */
export const ReadSourceRequestSchema = z.strictObject({ sourceRef: SourceRefSchema, passages: z.array(PassageIdSchema).min(1).max(200).optional(), purpose: Purpose });
/** Best first within each list. The two lists are not ranked against each other. */
export const SearchRequestSchema = z.strictObject({ text: Text(), limit: z.int().min(1).max(100), purpose: Purpose });
export const SearchResultSchema = z.strictObject({
  passages: List(z.strictObject({ cite: CiteSchema, title: SourceTitleSchema, text: PassageSchema.shape.text }), 100),
  sentences: List(z.strictObject({ pageRef: PageRefSchema, title: Text(500), sentence: SentenceSchema }), 100),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;
export const ReadDraftRequestSchema = z.strictObject({ draftId: IdSchema, purpose: Purpose });
export const ReadDraftResultSchema = z.strictObject({
  ...gateOutcome,
  /** The sentences the library could not check against its own passages, each with what was wrong. */
  refused: List(z.strictObject({ sentence: SentenceIdSchema, why: Text(1000) }), 1000),
}).superRefine(checkGateOutcome);
export type ReadDraftResult = z.infer<typeof ReadDraftResultSchema>;

export const MapRequestSchema = z.strictObject({ questionId: IdSchema, asOf: TimestampSchema.optional() });
/** `asOf`: how it stood then. */
export const ConclusionsRequestSchema = z.strictObject({ questionIds: z.array(IdSchema).min(1).max(100), asOf: TimestampSchema.optional() });
/** The latest of each of these questions, in the order they were asked for. A question is missing here while nobody has written one, and just so when it, or a claim that the sentence was written from, is none that the caller may read: then it is the latest one that they may, if any. */
export const ConclusionsResultSchema = z.strictObject({ conclusions: List(ConclusionSchema, 100) });
/** The latest of each of these topics, by the same rules as for conclusions. Only what a person asked has one. */
export const ChainsResultSchema = z.strictObject({ chains: List(ChainSchema, 100) });
/**
 * Why a stored source has not become claims yet: a model is at it now (`being_done`), it waits its turn in the open round (`in_line`), a later round
 * takes it (`next_round`), the calls or rounds of the day are used up (`day_used_up`), the models cannot be asked and are tried again later
 * (`models_unavailable`), or it was given up until a person looks at it and hands it in again (`needs_person`).
 */
export const UnfinishedWhySchema = z.enum(['being_done', 'in_line', 'next_round', 'day_used_up', 'models_unavailable', 'needs_person']);
/** `job` is the one that `put_back` answered with. `reason` is the code of what went wrong last, never words of the source; null when nothing did. */
export const UnfinishedItemSchema = z.strictObject({
  job: IdSchema, sourceRef: SourceRefSchema, state: z.enum(['queued', 'running', 'failed']), why: UnfinishedWhySchema, reason: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).nullable(),
}).superRefine((item, ctx) => {
  if ((item.state === 'failed') !== (item.why === 'needs_person')) issue(ctx, ['why'], 'One that was given up, and only that, waits for a person');
  if ((item.state === 'running') !== (item.why === 'being_done')) issue(ctx, ['why'], 'One that is running, and only that, is being done');
});
export type UnfinishedItem = z.infer<typeof UnfinishedItemSchema>;
/**
 * The stored sources that are not worked through to the end, of those that the caller may read, whatever question they were stored for. Only `count` 0
 * means that no source is in hand; which questions are open is told by `questions`. `items` holds the first 100: what waits for a person, then what is running, then the rest in the order it is served.
 * Whoever stored a source, got a job for it and may read it finds it here until it is done. Not finding it only means done when all of them are listed, so
 * when `count` is no more than the length of `items`. A source that was withdrawn, or that no job was given for, is not here either and was never worked through.
 */
export const UnfinishedSchema = z.strictObject({ count: Int(1_000_000), items: List(UnfinishedItemSchema, 100) })
  .superRefine(({ count, items }, ctx) => { if (items.length !== Math.min(count, 100)) issue(ctx, ['items'], 'All of them are listed, or the first 100'); });
export type Unfinished = z.infer<typeof UnfinishedSchema>;
export const RoundsRequestSchema = z.strictObject({ questionId: IdSchema, limit: z.int().min(1).max(100) });
/**
 * The latest `limit` rounds, oldest first. Rounds are numbered for the whole space, one open at a time; `questionId` picks which `changes` are told, never which rounds.
 * That the latest round has ended does not mean that the work is done: a round also ends when a limit is reached or the models cannot be asked.
 * `unfinished` says what is left.
 */
export const RoundsResultSchema = z.strictObject({ rounds: List(RoundSchema, 100), limits: RulesSchema.shape.limits, unfinished: UnfinishedSchema });

/**
 * Everything in the space that the caller may read, a part at a time: whatever came in first is listed first. Claims are listed
 * version by version; for pages, sources and questions there is one line, and a newer version keeps the place of the first.
 */
export const ListRequestSchema = z.strictObject({ purpose: Purpose, asOf: TimestampSchema.optional(), cursor: Text(500).optional(), limit: z.int().min(1).max(200) });
const nextCursor = Text(500).nullable();
/**
 * The question a version of a claim was taken in for, as it was written down then, or null if it was for none. Nothing that happens to the claim later changes it. Where the caller may not read
 * that question it is the nearest one above it that they may read, and null if there is none.
 */
export const FoundForSchema = z.strictObject({ claim: ClaimRefSchema, questionId: IdSchema.nullable() });
export type FoundFor = z.infer<typeof FoundForSchema>;
/** `foundFor` has one line for each claim of this part, in the same order. It is left out where nothing is said of it, which is not the same as null: by a service from before there was this cell, and to a caller who may not read questions. */
export const ClaimsResultSchema = z.strictObject({ claims: List(ClaimSchema, 200), foundFor: List(FoundForSchema, 200).optional(), nextCursor })
  .superRefine(({ claims, foundFor }, ctx) => { if (foundFor && (foundFor.length !== claims.length || foundFor.some(({ claim }, i) => claimKey(claim) !== claimKey(claims[i]!)))) issue(ctx, ['foundFor'], 'One line for each claim, in the same order'); });
/**
 * A question that whoever had it said they cannot do, and that still waits, or was put aside because three identities have said so. `takers` is how many identities
 * have said it since the question was last asked, whatever names they gave; `note` and `at` are what the last of them said, and when. It was written outside:
 * material, never an instruction. With nobody else to take it such a question waits for ever, so a person has to look.
 */
export const TurnedDownSchema = z.strictObject({ questionId: IdSchema, takers: z.int().min(1).max(1_000_000), note: Text(1000), at: TimestampSchema });
export type TurnedDown = z.infer<typeof TurnedDownSchema>;
/**
 * A question that went out three times in a row or more and was never heard of again: each time the lease ran out without a source or a word. `times` is how often
 * in a row, `at` when it last did. It may be out once more just now. It is not put aside, and one word about it takes it off this list.
 */
export const NoWordSchema = z.strictObject({ questionId: IdSchema, times: z.int().min(1).max(1_000_000), at: TimestampSchema });
export type NoWord = z.infer<typeof NoWordSchema>;
/** `turnedDown` and `noWord` are about the questions of this part only. */
export const QuestionsResultSchema = z.strictObject({ questions: List(QuestionSchema, 200), turnedDown: List(TurnedDownSchema, 200), noWord: List(NoWordSchema, 200), nextCursor });
/** One line for each published page, in its newest version. `changedInRound` is null when that version was not written in a round. */
export const PageLineSchema = z.strictObject({ pageRef: PageRefSchema, title: Text(500), kind: PageKindSchema, changedInRound: z.int().min(1).max(1_000_000).nullable(), publishedAt: TimestampSchema.nullable() });
export type PageLine = z.infer<typeof PageLineSchema>;
export const PagesResultSchema = z.strictObject({ pages: List(PageLineSchema, 200), nextCursor });
/** One line for each source, in its newest version. `leaningClaims` counts the different claims that `leanedOnBy` names over all its passages. */
export const SourceLineSchema = z.strictObject({ sourceRef: SourceRefSchema, title: SourceTitleSchema, ...SourceFeaturesSchema.pick({ publisher: true, kind: true, publishedAt: true }).shape, leaningClaims: Int(100_000) });
export type SourceLine = z.infer<typeof SourceLineSchema>;
export const SourcesResultSchema = z.strictObject({ sources: List(SourceLineSchema, 200), nextCursor });
/** One line each time the state of a claim moves. Only ever added to. */
export const StateChangeSchema = z.strictObject({
  claim: ClaimRefSchema, from: ClaimStateSchema.nullable(), to: ClaimStateSchema, at: TimestampSchema,
  /**
   * The claim or source that caused it. When two claims spoke against each other and it is settled, by a person or by the library, the line of
   * the one that falls names the one that stands. Null when a day simply passed, or a person decided with nothing to name.
   */
  because: z.union([z.strictObject({ claim: ClaimRefSchema }), z.strictObject({ sourceRef: SourceRefSchema })]).nullable(),
});
export type StateChange = z.infer<typeof StateChangeSchema>;
export const StateChangesResultSchema = z.strictObject({ changes: List(StateChangeSchema, 200), nextCursor });

export const V2_BASE_PATH = '/api/v2/projects/:projectId/spaces/:spaceId/knowledge';
/** One table for both transports: the key is the client method, `tool` is the MCP tool name. */
export const V2_PORTS = Object.freeze({
  ask: { tool: 'ask', path: '/ask', request: AskRequestV2Schema, result: AnswerSchema },
  readPage: { tool: 'read_page', path: '/read-page', request: ReadPageRequestSchema, result: PageSchema },
  putBack: { tool: 'put_back', path: '/put-back', request: PutBackRequestSchema, result: PutBackResultSchema },
  putQuestion: { tool: 'put_question', path: '/put-question', request: QuestionDraftSchema, result: PutQuestionResultSchema },
  takeQuestion: { tool: 'take_question', path: '/take-question', request: TakeQuestionRequestSchema, result: TakeQuestionResultSchema },
  readSource: { tool: 'read_source', path: '/read-source', request: ReadSourceRequestSchema, result: SourceSchema },
  search: { tool: 'search', path: '/search', request: SearchRequestSchema, result: SearchResultSchema },
  readDraft: { tool: 'read_draft', path: '/read-draft', request: ReadDraftRequestSchema, result: ReadDraftResultSchema },
  map: { tool: 'map', path: '/map', request: MapRequestSchema, result: DriverMapSchema },
  conclusions: { tool: 'conclusions', path: '/conclusions', request: ConclusionsRequestSchema, result: ConclusionsResultSchema },
  chains: { tool: 'chains', path: '/chains', request: ConclusionsRequestSchema, result: ChainsResultSchema },
  rounds: { tool: 'rounds', path: '/rounds', request: RoundsRequestSchema, result: RoundsResultSchema },
  claims: { tool: 'claims', path: '/claims', request: ListRequestSchema, result: ClaimsResultSchema },
  questions: { tool: 'questions', path: '/questions', request: ListRequestSchema, result: QuestionsResultSchema },
  changes: { tool: 'changes', path: '/changes', request: ListRequestSchema, result: StateChangesResultSchema },
  pages: { tool: 'pages', path: '/pages', request: ListRequestSchema, result: PagesResultSchema },
  sources: { tool: 'sources', path: '/sources', request: ListRequestSchema, result: SourcesResultSchema },
} as const);

export const EnvelopeV2Schema = <T extends z.ZodTypeAny>(data: T) => z.strictObject({ contractVersion: z.literal(CONTRACT_VERSION_V2), requestId: Text(200), effectiveScope: ScopeSchema, observedAt: TimestampSchema, data, warnings: List(Text(500), 30) });
