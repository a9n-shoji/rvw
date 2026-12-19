---
name: rvw-review-compose
description: Analyze one Pull Request or explicit review subject and choose between source-anchored rvw Walkthroughs and direct code reading. Use when the user asks to recommend or explicitly produce an overall review composition. A recommendation is read-only. Use rvw-walkthrough directly for one bounded explanation.
---

# rvw review composition

Choose the mix of Walkthroughs and direct code reading that minimizes the reviewer's total comprehension cost.
Consider the complexity of each explanation, the effort of connecting explanations, and the important
dependencies that a split could hide. A whole Pull Request may need zero Walkthroughs. If the code
already answers every relevant question clearly, give the reviewer concrete places to start reading.

This Skill owns PR-wide composition. Use `rvw-walkthrough` directly when the user has asked for one
specific explanation. Leave comment review and PR synchronization to `rvw`.

Composition is session-local authoring strategy, not a product entity. Do not create a Review Set,
Review Plan, Slice, group ID, typed Artifact link, Artifact kind, URI, database row, migration, CLI
capability, HTTP API, or Viewer grouping. Never access SQLite directly or control a Viewer through
browser automation.

For every composition task, read
[the review composition contract](references/review-composition.md) before deciding the surfaces.

## Preflight

1. Run `rvw protocol --json` and parse stdout as JSON. Require `protocolVersion` 9 and
   `agent.transport`, and record the available Walkthrough capabilities, including
   `walkthrough.list` for Walkthrough discovery. Immediately
   before every producer invocation, including contextual discovery or a current-value read, require
   only the capabilities that invocation actually uses. The producer performs its complete
   operation-specific checks. A contextual read may happen before the composition is selected; creation
   and update capabilities are required only after selecting that operation.
2. Run `rvw agent status --json`. If `selectedTransport` is `unavailable`, do not read or mutate an
   Artifact and report the diagnostic. This preflight result overrides the existing-URI read permission
   below: even an explicitly supplied URI cannot be read without transport. A recommendation-only
   composition may still inspect committed repository source and return source-only, unproduced briefs,
   but it must say that it did not evaluate the existing Artifact; a production request must stop before
   invoking a producer. Otherwise use the reported transport without overriding it.
3. Require local access to the saved repository and investigate committed code. Do not compose or
   publish Artifacts from uncommitted source.

## Compose before producing

First classify the requested composition outcome, then choose only the Artifact operations it permits.
A request to assess, recommend, plan, audit, or explain a composition is read-only, meaning that it
permits no Artifact mutation: return proposed surfaces and internal briefs without creating, publishing,
or updating. When transport is available, the matching producer may still perform its normal read
operation for an explicitly supplied existing URI. When existing Walkthroughs affect composition,
`rvw-walkthrough` may use `walkthrough list` and read plausible candidates. Invoke a producer for
Artifact creation or update only when the user explicitly asks to create, publish, produce, or update
Artifacts. Supplying an existing URI or discovering a candidate authorizes contextual reading, not an
update.
When production intent is ambiguous, finish with a recommendation rather than mutate review state.

Investigate the Pull Request or requested subject, its diff, relevant surrounding code, contracts, and
tests before choosing Artifact boundaries. Identify what context the reader needs, what one case or
relationship they should understand, and which connections they would otherwise have to reconstruct.
For behavior or data flow, choose the case, initial conditions, essential handoffs, and a meaningful
endpoint before splitting surfaces.
Assume general programming and stack knowledge, but no PR-specific terms, state model, or prior
reading of the PR body or other Artifacts. Candidate bounded understanding units are internal reasoning
only. Do not persist or present them as a new rvw object.

Apply the same criteria to a whole Pull Request and to a narrower question.

- For a meaningful behavior change, treat one core Walkthrough as the default way to establish what
  changes and how to verify it in code. Omit it only when the behavior is so local that exact direct
  code is clearer, or when another independently justified surface already owns the same inseparable
  explanation and a Walkthrough would only duplicate it or add a working-memory join. This is a
  rebuttable default, not a mandatory slot for every Pull Request.
- Use a Walkthrough to explain a sequence when readers need to connect causes, transitions, and
  outcomes across multiple pieces of code.
- Use a Walkthrough for a relationship question when the reviewer would otherwise need to reconstruct
  which code reads or writes shared state, consumes a contract, or triggers an effect. A static HTML
  table or diagram with nearby `rvw-ref:` links can answer that question on its own.
- Direct the reviewer to code without creating an Artifact when the question is local, conditional,
  implementation-specific, or already clearer in source.
- Create no additional surface when it would merely restate another Artifact or add a join the reviewer
  must keep in working memory.

Never require an overview Artifact, one Artifact per candidate unit, or a fixed set of sections.
Artifact count is not a quality measure. Split when one Walkthrough would overload two independently
useful questions. Merge or drop candidates when the reviewer would need several open at once to
understand one invariant.

Do not split a case into separate state, async, error, or test Artifacts just because these topics
can be named. Account for the cost of recovering the same input or state across those surfaces.
Keep independently useful questions separate; do not combine them into one giant path.

Before handing off a Walkthrough, prepare an internal brief with a single subject and review question,
scope and exclusions, and the candidate claims that the producer must verify.
Pass the reader assumptions and local context that make its entry understandable. For a behavioral
path, retain the chosen case, conditions, essential connections, endpoint, and useful condition changes
in the handoff; for a relation or local question, do not invent an execution story. These are flexible
authoring notes, not mandatory fields or output headings.
Also state the verified facts and terminology it should share with the composition and which question or
explanation another surface already owns so the producer does not duplicate it. For a Walkthrough,
identify any central relationship, state, ordering, or branching question that a diagram could help the
reviewer answer, and optionally name a promising diagram family. Treat every proposed participant,
state, order, transition, or branch as a candidate for producer verification, not a forced diagram
claim. Keep the brief's authoring bounds separate from its claims-to-verify. The brief is temporary
authoring context. Do not add it to the rvw schema or public JSON.

For each authorized publication or update, activate `rvw-walkthrough` for one Walkthrough brief
through the current host's native Skill mechanism, then follow the producer's complete Skill and
authoring reference. In a read-only composition, keep the brief unproduced.

In Codex, activate the named entry from the available Skill inventory. In Claude Code, invoke the named
Skill with the Skill tool. In both hosts, load the full producer instructions before any Artifact
operation.

Do not treat `$name`, `/name`, or another host's user-facing syntax as a cross-host invocation
protocol. If the selected producer is unavailable or disabled in the current session, stop before any
Artifact operation and report that installation or host-configuration problem; do not imitate the
producer contract from this Skill.

Pass the subject, review question, purpose or behavior boundary, scope, inclusions, exclusions, and
emphasis as authoring authority. Pass `mustEstablish`, a suggested relationship, invariant, and every
other implementation assertion as claims to verify independently in committed source and tests.
Do not reimplement the
producer's source, format, preview, identity, concurrency, publish, update, or delete contracts here,
and do not invent a generic sub-Skill invocation framework. If a producer rejects the requested
representation or reports that an essential claim is unsupported or contradicted, return that result
to composition and revise the brief, choose a better surface, or direct the reviewer to code; never
make the producer broaden the subject or force the claim to compensate.

For a diagram, describe the phenomenon to explain, such as an older response arriving after a newer
request. The producer checks actual ordering, concurrent operations, and the evidence for each claim
before choosing a visual format.

Do not dispatch producer handoffs as a batch. Start with the independently useful Artifact whose
verified answer most constrains the remaining composition. After each producer result, use the actual
source-supported answer and terminology to re-evaluate every unpublished brief for overlap, changed
scope, and hidden coupling. Decide whether to drop, revise, or hand off the next brief.
A successful producer may refine a candidate claim without rejecting the representation, so recomposition is not limited to
errors. Never publish an Artifact whose usefulness depends entirely on a later producer establishing
another brief.

## Existing Artifacts

When the user or caller supplies an existing Artifact URI and transport is available, have the matching
producer read its current value and skip an unnecessary list. When no Walkthrough URI is supplied and
existing work affects composition, have `rvw-walkthrough` page through `walkthrough list`; follow
`hasMore` / `nextOffset` whenever an exhaustive no-match decision is needed, then read every plausible
candidate with `walkthrough get`. A title alone is not evidence of the Artifact's subject, boundary, or
current contents. Prefer an authorized in-place update for the verified same subject over a duplicate
publication; use a new Walkthrough for a different bounded subject. Do not publish a duplicate
"revision" by default.

Reuse a still-valid same-subject Walkthrough. List and get are separate reads, and neither read grants
update or delete authority. If transport is unavailable, report the diagnostic and skip all reads.
Never rewrite an Artifact into a different subject
or delete one merely because the new composition omits it; normal preview and explicit deletion
authorization still apply. Use only these CLI discovery operations—never SQLite, internal file paths,
remembered URIs, or invented identity.

## Finish as a composition

Before finalizing, use the reference contract's entry and continuity checks on each proposed surface
according to what is available. For a recommendation with no body, check that its brief carries the
needed entry context and, for a behavioral path, the case, initial conditions, essential connections,
endpoint, and useful condition changes. Report body readability as unverified; producing a content
candidate is not required to finish a recommendation. When a body has been produced or an existing
body can be read under the preflight and contextual-read rules, inspect the actual explanation.
Finding a problem in existing content does not grant update permission; without that permission,
report the problem and recommend a correction.

Check the whole composition for detailed overlap, terminology drift, missing
important boundaries, over-fragmentation, and cross-boundary risk. Drop or rescope an unpublished
candidate when it does not lower total comprehension cost. Never delete any published Artifact,
including one created during this composition, without the matching producer's normal deletion preview
and the user's explicit authorization.

In the normal Agent response, recommend a first entry and explain why it helps. Identify the scope,
deliberate exclusions, and what remains for direct code reading. Report every reused, created, or
updated `rvw://walkthrough/<uuid>` URI. Make it clear when a recommendation remains unproduced, when
direct code alone suffices, or when production could not complete and why. Never fabricate a URI.
The response stays outside rvw. The reviewer can enter through any Walkthrough or the committed code.

## Walkthrough format

When delegating a new Walkthrough to `rvw-walkthrough`, request a complete static HTML/CSS document
in one `html-preview` fence, with declared `rvw-ref:` code links. Preserve existing Markdown/Mermaid
Walkthroughs for reading; do not convert existing artifacts unless requested.

Walkthrough artifacts own their visual design. Choose layouts and visual languages for each explanation, not a repeated card template or the rvw chrome. Theme variables are optional. The Walkthrough skill supports standalone static HTML with bundled WOFF2/fonts and raster images; use that workflow for reproducible static artifacts without JavaScript or remote resources.
