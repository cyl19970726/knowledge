# Knowledge public contract v1

This package is the sole public knowledge DTO and runtime validation authority. It imports only the browser-safe canonical primitives from `@commerce/contract-primitives`, never the broad legacy contracts index. `KnowledgeRef` preserves the existing stored `{objectId,versionId}`; `toVersionRef` drops only transport provenance. A null `contentDigest` means that the exact source owner's digest has not been verified, not that a new content identity was computed.

Every success is `EnvelopeSchema(DataSchema)` with contract version `1.0.0` and effective project/space scope. Every failure is a bare `ApiErrorSchema` with explicit `commitStatus`. `unknown` requires operation lookup or manual reconciliation, never a fresh idempotency key retry. The server binds principal and client installation through authentication; request bodies do not assert them. Purpose is explicit on relevant reads and mutations and must be checked by the server.

A read receipt records exact ordered items, page fingerprints, scope, principal, policy, purpose and coverage. The request discriminant distinguishes query, catalog, exact and history reads. Source readability separates metadata visibility, actual content access and anchor resolution. `read_time_only` assurance does not establish a publication lease. Research outcomes are `candidate`, `no_change` and `needs_evidence`; a result may have no publication. None of these schemas establishes cognitive correctness or business impact.

The schemas bound text, arrays, cursors, bytes and graph depth. The application layer remains responsible for cross-field authorization, source lease validation, idempotency reservation, publication fencing and persistence.

## Contract v2 (`@commerce/knowledge-contracts/v2`)

v2 names five things: question, source, claim, page and rules. It adds the five ports (`ask`, `read_page`, `put_back`, `put_question`, `take_question`), ten reads (`read_source`, `search`, `read_draft`, `map`, `rounds`, `claims`, `questions`, `changes`, `pages`, `sources`) and pure functions that both the server and the browser can call, above all `buildDriverMap`, `confidenceOf` and `claimsToReview`. **These are types and algorithms. No server route, table or MCP tool implements v2 yet**, and v1 keeps its version, shapes and stored values.

- A frozen claim or page holds only what its author wrote. `independent`, `confidence`, `state`, source features and passages are computed, appear only in the read shapes, and can be recomputed without publishing a new version.
- A page leans on an exact claim version, never on a whole page. A sentence without a passage or a claim is refused.
- `pushes` and `holds_back` need a passage that says so, or two independent sources. Anything less can only be `moves_together`. This is checked at the gate (`driveIsBacked`); a published claim that later loses a source becomes `needs_review` and still reads.
- An explanation or a forecast may stand on other claims alone. Everything else needs a passage. Its independent sources are counted all the way down `because`, and an explanation is never surer than the weakest claim it leans on.
- A replacement says why: `was_wrong`, `has_changed`, `more_support`, `more_opposition` or `less_support`. Only `more_support` leaves the claims above it alone, so the gate must check it with `saysTheSame`: the same words and cells, no support lost, the opposition and `because` untouched, and for a forecast the same proposer with the same model. `more_opposition` is the same words with more against them, whether or not more speaks for them too (`saysTheSameAgainstMore`). `less_support` is the same words after a source was taken back, with at least one passage left and none new (`saysTheSameWithLess`). What leans on either is looked at again. Less against it is `has_changed`.
- `claimsToReview` says which claims must be looked at again. It judges what a claim leans on by the latest version reached through `more_support` (`latestSame`), so a claim that leans on version 1 is still found when version 3 overturns version 2.
- A claim that is `standing`, `contested` or `needs_review` has no replacement. What a person asked goes into the `person` or the `fix` lane, never into `self`. A person who says that one claim is wrong names it in `wrongClaim`, and the question goes into `fix`.
- `heardFrom` names the speaker even when a source speaks for itself. Null means that the passage cannot be traced.
- `countIndependent` is the one way to count independent sources. It follows a passage from hand to hand to whoever said it first: when A has it from B, and B has it from C, both count as C. Whatever is not certain counts as untraced: it may say too few, never too many. `independentCounter` is the same count for many claims over one set of sources.
- When claims disagree and the rules send that to a person, `claims` still lists both sides as `contested`; only the pages leave them out.
- `rounds` tells whether the library is at work. Nothing is in hand when the latest round has ended and no question is left that the library may take now. A round that stopped at a limit has ended too, but leaves the rest in line. What a newly stored source sets off is in a round before `put_back` answers.
- `pages` and `sources` list everything the caller may read, one line each. A source says how many claims lean on it (`leaningClaims`), and `read_source` says which, passage by passage (`leanedOnBy`).
- How two claims that spoke against each other were settled is told by `changes`: the line of the one that falls names the one that stands in `because`.
- An unknown day is null and is never compared; `isComparable` says whether a number may be set beside another one.
- Nothing is `high` until someone has searched for the opposite (`searchedAgainst`).
- A page published before v2 reads with its text, conditions and counterexamples in `legacy`. A stored `synthesis` reads as `report`.
- Every field that points at a page is called `pageRef`.
- `conflicts`, `staleBasis`, `doubtful` and `reviewerModel` default to the strict value. The reviewer is always another principal than the writer; that is not a setting.
- The driver map is computed from claims and never stored. A line without a supporting passage is not drawn, so an unanswered question appears as a node with `near`, not as a line. Two numbers say what is left out: `hidden` things did not fit, `underReview` claims are being looked at again. Things that reach the topic only through a claim under review are left out too, and no number counts them. Loops are rings of `pushes`; `comes_before` is only order in time.

`@commerce/knowledge-contracts/v2/demo` exports `createDemo()`, a fully invented data set for tests and for building the web. `moments` shows it as it stood after each of its four rounds. Every source in it is marked synthetic; do not load it as knowledge.
