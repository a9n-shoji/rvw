# Review composition contract

Use this contract to choose Walkthroughs and direct code reading for one Pull Request or an explicitly
requested review subject. Either scope may need zero Walkthroughs. The `rvw-walkthrough` Skill governs
the content and lifecycle of an individual explanation.

## Optimize total comprehension cost

Minimize the reviewer's total comprehension cost while reducing the number of concepts they must
internalize at one time. Include the complexity inside a surface, the cost of joining surfaces, and the
cost of coupling hidden by a false decomposition. More Artifacts, fewer Artifacts, more coverage, and
more polish are not quality by themselves.

The target is an iterative loop of small, verifiable mental models: understand the local situation, inspect one case or
relationship, verify it in committed code, connect the result to its callers and consumers, and follow
the next question back into source. A concrete question alone may still assume unfamiliar context. The target is not a complete explanation
set, a substitute for code reading, or a route that guarantees review completion.

Use the following guidelines to keep the explanation focused.

- Give each Walkthrough one central question. Reconsider the scope if the question is hard to state.
- Do not put multiple independent behaviors into one Walkthrough.
- Reuse source evidence across explanations only when it answers genuinely different questions.
- Prefer direct code reading whenever it answers the question more clearly.
- Count the joins between surfaces as part of the reviewer's working-memory cost.

## Establish scope

A request to understand the whole Pull Request covers all relevant change areas. A request naming
one behavior, file-local condition, or narrow question stays bounded even if it supplies a PR URL.
Do not imply a dependency between independent changes merely because they share a Pull Request.
Preserve real shared contracts when deciding how to split a large change.

When the question concerns the location of responsibilities or dependencies, inspect the files that
define, read, write, or consume the relevant data. Include unchanged callers, tests, and wiring when
they help verify the answer. Distinguish imports, type use, runtime calls, registration, callback
invocation, configuration, and test verification. Show meaningful intermediate steps in an indirect
dependency. Never infer a runtime call from an import alone.

Use one exact committed `sourceOid` for each Walkthrough. Check every proposed path at that commit.
Use the name that exists there after a rename. A deleted file cannot be anchored as if present at HEAD.

## Separate recommendation from production authority

Classify the requested composition outcome before choosing an Artifact operation. Here, read-only
describes the absence of side effects; it does not prohibit an authorized contextual read:

- A request to assess, recommend, plan, audit, or explain a composition is read-only. Return proposed
  surfaces, unproduced briefs, and direct-code entrypoints without publishing or updating Artifacts. A
  matching producer may perform the normal read operation for an explicitly supplied existing URI.
  When existing Walkthroughs affect the decision, `rvw-walkthrough` may page through `walkthrough list`
  and read plausible candidates.
- A request to create, publish, produce, or update the selected Artifacts authorizes the corresponding
  producer handoffs, subject to the producer's full identity and mutation contract.
- An explicitly supplied Artifact URI authorizes reading it as composition context, not updating it.
  An update still needs explicit production intent and must keep the same subject.

The contextual-read permission applies only after the main Skill's transport preflight succeeds. If
transport is unavailable, its diagnostic takes precedence: do not read the URI or infer its current
contents, although a clearly labeled source-only recommendation may still be possible.
Before each producer invocation, including this contextual read, require only the capability that
invocation uses. A contextual read may precede composition selection; do not require publish or update
capabilities until the composition selects and authorizes that operation.

When intent is ambiguous, recommend without mutation. A read-only result must say that its proposals
are unproduced and must not fabricate Artifact URIs.

## Investigate the subject

Start from the explicit subject and authoring directions supplied by the user, caller, and Pull Request body.
Inspect the committed diff and enough surrounding source, tests, contracts, configuration, wiring, and
documentation to understand the resulting behavior and where it lives. Do not use changed files as the
review boundary.

Identify the subject-specific comprehension difficulties. They may involve state authority,
lifecycle, asynchronous boundaries, failure or rollback, persistence, side effects, contracts, or
cross-boundary interaction, but these are prompts for investigation rather than fixed categories or
required sections.

Also identify important coupling between those difficulties. In complex changes, a boundary may be
more important than either side in isolation.

## Design the entry and the case before splitting

Assume the reader understands programming and the stack, but has not read the PR body,
another Artifact, or local documentation. Investigate missing context in source and available PR
information first. Do not invent business intent when neither supplies it. The recommended first
surface must stand on its own: before its first code link, the reader should be able to say what
mechanism this is, what situation is being considered, and why that code is worth checking. Supply
only the context needed for that check; introduce internal terms when first needed, not in a long
glossary. For direct code, give a short situation and verification question.

For behavior or data-flow subjects, choose one operation, input, record, event, or concrete failure to
follow. Establish its starting conditions and the outcome that is enough to understand the question.
Investigate how that case reaches each important stop: what is received or read, which condition or
transformation matters, what state or output changes, and how the next consumer obtains it. The same
case may become a request, a stored record, then a later read; preserve that correspondence rather than
requiring one object identity. Follow relevant events, jobs, persistence, re-fetches, or callbacks,
including unchanged code. Stop at a meaningful endpoint; a complete UI-to-database-to-UI tour is not a
requirement. A list of controller, service, and storage descriptions does not establish this chain.

Treat an important variant as a changed condition of the case: identify the common prefix, divergence,
skipped or replacement effect, and rejoin or termination. The main case can be a conflict or failure;
there is no success-first rule. Keep only variants that change the model. Tie a test to the case or
branch it asserts, not to a separate testing tour.

Do not equate topic categories with independently useful surfaces. If async handling and cleanup are
needed to explain where this one request ends, splitting them adds reconstruction work. Conversely,
independent questions need not share a large Walkthrough. When splitting, carry consistent names and
assumptions, identify shared context in the briefs, and give each surface the short local footing it
needs. Avoid repeating a long introduction across explanations.

Reading order is not execution order. A representative trace is not an always-valid schedule. Keep
concurrency, waiting, retries, and unresolved ordering visible. Label illustrative values as examples,
not observed IDs or test results. Distinguish source evidence, a test assertion, an executed result,
inference, and unknowns. Proposed cases and handoffs remain producer verification candidates.

Explain with concrete actions and data, not abstract module labels. For example, “reads the selected
items, rejects an ineligible status, then saves the updated status” gives the reader something to
verify. A design recommendation needs a concrete change scenario: which callers or consumers change,
which check would be duplicated, or which data could disagree. Defer the recommendation if that
support is missing. Once the case is established, summarize the common rule or dependency it supports;
there is no need to paraphrase every line of code.

## Form bounded understanding units only when useful

A candidate unit should answer one central review question, for example where a particular state gets
its authority or how one session is created and cleaned up. Derive questions from the actual subject;
do not reuse a fixed list.

"Slice" may be used as private shorthand during reasoning, but it is not an Artifact, entity, group,
identifier, URI, CLI field, or user-visible requirement.

Do not force a clean decomposition when it would hide coupling. Keep a concern together, or explicitly
leave its boundary for direct code reading, when facts such as these make independent Artifacts
misleading:

- writers of the same state are distributed across boundaries;
- lifecycle and network behavior are inseparable;
- multiple sources of truth update each other;
- one component starts work that another must cancel or release; or
- understanding one behavior would require several Artifacts to remain open at the same time.

Treat difficulty of decomposition as a meaningful property of the implementation. Do not create a
tidy but false separation.

## Choose the surface per unit

Choose by the shape of the review question, not by a desired Artifact mix.

### Walkthrough

For a meaningful behavior change, begin with a core Walkthrough as the default candidate. It should
answer what changed and which concrete source path lets the reviewer verify the mechanism. Omit it when
the relevant code is already clearer or when another explanation already answers the question.

For causal chains, lifecycles, and transitions, show how one input reaches its outcome. For questions
about contracts, responsibilities, or shared state, consider a static HTML table or diagram with
`rvw-ref:` links beside each important relationship. A relationship can be the entire subject of a
Walkthrough without a chronological sequence. Choose the format that lets readers check the answer in
committed code with the least reconstruction.

### Direct code reading

Choose direct code reading when the question is a local branch, guard, calculation, error detail,
isolated test assertion, or implementation detail that gains little from an external representation.
An important topic does not automatically deserve an additional Artifact. Record useful exact
entrypoints in the final response. Direct reading alone can cover a whole Pull Request.

### No duplicate surface

Orientation-level overlap and shared source evidence are acceptable when they help a reader locate a
related surface. Detailed duplication is not. Compare the questions and explanations rather than path
strings alone. If the reviewer would load the same claim or flow twice in different notation, keep the
clearer explanation.

Use these examples to check a decision. They do not prescribe a template.

- For a guard changed in one function, point to that condition and its test. This can be the whole
  response even for a PR-wide request.
- For a draft restored on redraw but cleared on reset, a table can show which component saves,
  restores, and clears the draft. Link each action to its implementation, even outside the diff.
  Do not turn these alternatives into a sequence.
- For concurrent requests, show how a late response is handled. Keep cleanup and the relevant ordering
  checks together if correctness depends on them. A second explanation needs its own question.

## Prepare an internal Artifact brief

Create a brief before handing a unit to a producer. A brief is temporary authoring context; do not send
it as a new CLI schema, persist it, publish it, or imply that rvw understands it.

Use a flexible note, not a public form. Each brief identifies a central question, scope and exclusions,
claims to verify, shared facts and terminology, and any explanation another surface already owns.
The example below illustrates the handoff. Omit irrelevant detail and add subject-specific context
when it helps enforce the boundary. Pass reader assumptions and missing entry context to the producer.
For a behavioral subject also carry the case, starting
conditions, indispensable handoffs, intended endpoint, and important conditions to vary. Omit these
case notes for a local or relationship question when they add no explanatory value. They are not new
fields in a published Artifact or a requirement to print a form. Keep
`mustEstablish` limited to candidate claims needed for the central review question rather than using it
as a coverage checklist for the Pull Request.

Keep these three parts of a brief distinct.

- **Authoring authority:** the subject, review question, purpose or behavior boundary, scope,
  inclusions, exclusions, and emphasis decide what the producer investigates and how it presents the answer.
- **Claims to verify:** `mustEstablish`, a suggested relationship, invariant, case conditions, handoffs, and any other
  assertion about the implementation are candidates the producer must independently verify in
  committed source, tests, or source-controlled contracts before presenting them as facts.
- **Composition coordination:** pass the source-supported facts and terminology established so far, plus
  the question or explanation another Artifact owns. Shared context prevents vocabulary drift and
  duplication, but it does not exempt a producer from verifying a claim it will publish.

Authority over the question is not proof of its answer. A factual assumption embedded in a scope or
purpose is still a claim to verify. Explicit user-provided product intent or an off-repository
constraint may control the authoring goal, but attribute it as external context; never present it as
behavior established by committed code. The composer's prior inspection may identify useful candidate
claims, but it is not evidence the producer may simply reuse. Independent verification here is an
epistemic boundary, not a requirement to start another Agent or runtime.

`mustEstablish` means claims the producer must attempt to verify and establish from committed source.
It is not a list of facts the producer may assume or conclusions it must force. Verifying that an
anchor exists and its range is valid does not by itself verify the semantic claim attached to it. If
source supports a different answer without changing the central question or scope, the producer should
state that source-supported answer. If an essential target is unsupported or contradicted such that
the question or boundary must change, it must not publish the claim; it returns the conflict to the
composer for recomposition.

A Walkthrough brief can include the following details when relevant.

```text
subject: one bounded implementation subject
reviewQuestion: the question the explanation helps the reviewer answer
purpose: why this explanation helps the reader verify the answer in code
scope.include: facts and paths needed for that question
scope.exclude: adjacent concerns the producer must not absorb
readerContext: known stack concepts, unfamiliar local terms, and the situation to establish at the entry
case: chosen input or event, starting conditions, essential handoffs to verify, and meaningful endpoint
variants: important condition changes and proposed divergence or rejoin points to verify
mustEstablish: candidate claims the producer must independently verify and ground in source
diagramQuestion: optional relationship, state, ordering, interaction, or branch question that a diagram could make easier to answer
diagramCandidate: optional promising diagram family, never a requirement or an assertion that its participants, states, transitions, branches, or ordering exist
shared: source-supported facts and terminology to keep consistent
doNotDuplicate: question or explanation another surface already owns
emphasis: optional user-requested format, detail, or risk emphasis
existingArtifact: optional explicitly supplied URI for the same subject
```

A dependency brief can name the state owner, readers, writers, or relevant callers to investigate.
The producer must verify each claim and return any conflict that requires changing scope. Revise the
brief or point directly to the source if a Walkthrough adds no useful explanation.

## Re-evaluate the whole composition

Apply these checks to the proposed briefs and any available bodies before finalizing, and again after
producer feedback. A brief check does not establish the readability of an unproduced explanation.

These checks may discard or rescope an unpublished candidate. They never authorize deletion of a
published Artifact, including one created during the current composition; use the matching producer's
deletion preview and require explicit user authorization.

In an authorized production run, hand off one brief at a time. Begin with an independently useful
Artifact whose verified answer most constrains the other candidates.
After every producer result—including a successful publication that refines a claim—replace
the composer's hypothesis with the actual source-supported answer and terminology, then run the checks
below over all remaining unpublished briefs. Drop or revise them before the next handoff. Never publish
one surface only because a later surface is expected to make it useful.
The reviewer can read explanations in any order.

### Entry, continuity, and transfer

For a recommendation-only surface with no body, inspect the brief: does it carry the reader's needed
entry context and, for a behavioral path, the chosen case, initial conditions, essential connections,
endpoint, and useful condition changes? Preserve these in the proposed handoff and report body
readability as unverified. Do not generate a content candidate merely to satisfy this check. This is
also the completion path for a source-only recommendation when transport is unavailable: report the
transport diagnostic and that existing Artifacts were not evaluated, without trying to read them.

For a produced body or an existing body readable under the preflight and contextual-read rules,
inspect the actual explanation, not just the composition plan. Read its opening without other
Artifacts: can a newcomer explain the situation and the first code check? For a dependency question,
verify that each relationship is clear and has nearby evidence. For behavior, at each important handoff,
identify what the same case has become, what changed, and how it reaches the next stop. Check whether
changing one condition lets the reader name the likely divergence and code to inspect; a generic
“explore errors next” does not do this. If needed facts appear only in the brief, repair an unpublished
draft within the authorized production scope. For existing Artifacts, report the gap and recommend a
correction unless the user has authorized that update; inspection itself never grants update authority.
Compare alternative wording at similar length where useful: more prose is not evidence of a better
connection. Contract wording, valid anchors, diagrams, and a tidy brief do not measure understanding.

For a separate evaluation of generation quality, use the same target commit and reader assumptions for old and new instructions, retain
at least one complete content candidate, and separate first-reading assessment from source checking.
A fresh reader context should see only the candidate and stated prior knowledge before source audit.
Record whether judgments came from an Agent or a human; neither schema checks nor Agent judgments
establish measured human comprehension. Keep content-only evaluation distinct from publication and
native-host handoff acceptance.

### Detailed overlap

Compare the central questions and explanations across Artifacts. Shared source anchors may support
different claims. Remove repeated explanations and keep only the context needed to reveal a connection.

### Terminology consistency

Use the same name for the same state, operation, and concept across all Artifacts and
the final response. When the explanatory name differs from the code identifier, state the mapping.
Avoid making the reviewer remember a separate vocabulary for every surface.

### Missing important boundaries

Reconsider state authority, lifecycle, async behavior, failure or rollback, persistence, side effects,
contracts, and cross-boundary interaction when the subject makes them relevant. This is not a coverage
checklist and does not require an Artifact for each item. A direct-code entrypoint is a valid treatment.
Check whether a major changed area, unchanged caller or consumer,
contract owner, state owner, wiring, configuration, migration, documentation, or test is necessary to
locate the implementation. Include it only when source establishes that relevance, and report major
deliberate exclusions rather than implying exhaustive impact coverage.

### Over-fragmentation

Small Artifacts are not useful if the reviewer must constantly move among five or six of them to answer
one question. Merge closely coupled candidates, cut scope differently, or replace them with one surface
plus direct code reading. If two Artifacts must always be viewed simultaneously, question whether they
are independent units at all.

### Cross-boundary risk

For every major connection, examine the output or state produced on one side against the input,
authority, or lifecycle on the other. Do not make each unit internally tidy while omitting the coupling
that determines behavior. Put the boundary into an existing Artifact only when it belongs to that
Artifact's central question; otherwise name an exact direct-code check in the final response.

## Existing-Artifact boundary

When an existing URI is explicitly supplied and transport is available, read its current value through
the matching producer and skip an unnecessary list. When no Walkthrough URI is supplied and existing
work affects the decision, have `rvw-walkthrough` page through `walkthrough list`, following `hasMore`
and `nextOffset` for exhaustive discovery, and read each plausible candidate with `walkthrough get`.
Never choose a same-subject update by title alone. Reuse a valid current Artifact. In an authorized production run,
update a stale same-subject Artifact in place; publish a new one only when no verified candidate fits or
the subject is genuinely different. List and get are separate reads rather than a fixed snapshot, and
neither grants mutation authority. If transport is unavailable, the main Skill's preflight diagnostic
wins and the read cannot occur. Never rewrite an Artifact into a different subject or delete one merely
because the new composition omits it; normal preview and explicit deletion authorization still apply.
Use only public list/get commands, never SQLite, internal file paths, remembered URIs, or invented
identity.

## Completion response

Recommend an entry without prescribing an itinerary or claiming review completion. Explain which
questions deserve a Walkthrough, any deliberate exclusions, and where direct code is clearer.
For a code-only composition, give exact locations and the questions they answer. Report reused,
created, and updated URIs, or say that no publication occurred. Distinguish a recommendation,
a code-only decision, and a failed operation. Explain any blocker without inventing an anchor
or URI. Keep this response in the conversation.
