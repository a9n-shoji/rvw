# Architecture decisions

## 2026-12-21 — Comment on selected text in GitHub reports and uploads

Keep the report identity and hash check for both whole-document and selection comments. Migration
032 adds an optional selection to the existing target. The viewer records the view, UTF-16 text
offset and exact quote so it can distinguish repeated phrases. Only matching text at that offset
receives a marker. A replaced report retains its original quotes and threads. The server treats the
quote as user-supplied text and never downloads an attachment to verify it. Socket protocol 12
prevents earlier clients with strict target schemas from decoding the new field.

A parent document cannot read the selection of an opaque frame. Standalone GitHub HTML now uses
the same scriptless `allow-same-origin` sandbox as Walkthrough. Sanitization and the frame CSP
still prohibit scripts, navigation, form submission and external resources. The viewer owns the
controls and highlights. A file embedded in a Markdown report has no independent position in that
report's text, so its frame remains opaque. The compact header scrolls with the document and
holds the source switch for standalone HTML. The tab strip stays visible.

## 2026-12-19 — Preserve completed replies and validate current evidence on delivery

Retrying a batch used to restore the acknowledgement body. A crash after the comment edit and
before the queue commit could erase a delivered answer. Recovery now reuses only an intact
acknowledgement. A missing, edited or completed post retires that operation, leaving other work
eligible. The same rule applies if an idempotent reply is replayed before its ID was recorded.

The original target hash describes the document at comment creation. It cannot distinguish two
later versions. A digest of the synchronized PR and the current target accompanies each
investigation, including the current Artifact summary or Walkthrough where applicable. The write
transaction checks this digest and the previously observed prefix of post IDs and versions.
This closes the interval between the last CLI read and the edit without retaining document bodies
in the queue. Older servers without this digest use parent review.

Several investigations can overlap in one thread. Only delivery is serialized there. A confirmed
edit advances the expected version of that exact acknowledgement for pending siblings whose
history still matches. The original history stays unchanged when deciding whether a worker can
answer a follow-up from its prior context. A worker may never have seen its sibling's answer.

## 2026-12-19 — Continue a verified conversation in the comment watcher

Investigating even a small clarification used to require a new worker and another parent turn
after the answer was ready. Polling faster alone saves little of that time. A separate model
client would add credentials and an agent runtime to the product.

The external watch Skill keeps one worker per active lease. It may resume the previous idle
investigator for a verified continuation in the same thread. This supersedes the requirement
for a fresh investigation worker on every lease. The driver keeps a bounded history of lease IDs
and post fingerprints in memory. Workers check the evidence in depth and answer the current
question briefly. One optional local read after submission may prepare for a related question.
It consumes the current agent's budget and must never delay the answer or occupy another slot.

For one read-only investigation the driver can apply the worker's atomic result file directly.
This replaces the parent's final model turn with a guarded CLI edit. It preserves shared watcher
authority, the active local lease and the original acknowledgement. A changed request or uncertain
write needs parent review. The parent still handles changes, local Artifact writes, multiple threads
and older CLIs. Neither rvw nor the driver starts an agent.

The 100 ms intake interval adds local reads. A private directory beside the external task database
contains the request and result only until delivery, handback or shutdown. A crash can leave files
there. Restart uses a new private directory and ignores abandoned results. The task database keeps
no comment bodies or source. No separate model API, new comment state or in-app chat is involved.

### Local timing observations

We compared v0.19.0 with this change using separate temporary databases, one available worker
and a running watcher. The same three questions targeted `src/cli/main.ts` lines 1456–1465 at
`8b1ae92`. They asked why `hasMore` skips the delay, whether 100 events cost 100 seconds, and
whether the next poll keeps the same cursor. We ran the sequence twice per version, reversing
the order for the second run. Each cell is time in seconds from posting to the saved answer.

| Codex trial         | Initial | 100 events | Cursor |
| ------------------- | ------: | ---------: | -----: |
| v0.19.0, first run  |   24.92 |      19.65 |  19.54 |
| Updated, first run  |   17.16 |       9.44 |   8.37 |
| Updated, second run |   17.41 |      14.22 |   8.58 |
| v0.19.0, second run |   20.68 |      21.88 |  20.78 |

The harness dispatched real Codex workers with scripted instructions. It used a fresh worker and
parent-triggered validation and delivery for each baseline answer. The updated driver handled
delivery and the same worker answered both follow-ups from verified context. These small samples
include scheduling and tool time. They exclude viewer refresh, startup and contention. We did
not measure Claude Code. Run `pnpm build` and `pnpm exec playwright test test/e2e/comment-watch-latency.spec.ts`
for the independent local delivery check with deterministic answers and no model calls.

## 2026-12-19 — Retire Structure and make review explanations optional

This decision supersedes the Structure contracts and the mandatory PR file map recorded below.
Those entries document earlier versions.

A reviewer can check responsibility, ownership and dependencies in an HTML Walkthrough with
source links, ask a question on that explanation, or read the code directly. Requiring a separate
graph even for a one-file change adds an explanation to reconcile with the code. A whole PR may
therefore need zero Walkthroughs. A relationship question can use a table or diagram with evidence
without inventing a sequence. Do not substitute a required overview for the old map.

We give up file-to-graph lookup, interactive neighborhood exploration, edge navigation and graph
export. No replacement index or generic artifact model is added. Existing Walkthroughs, including
Markdown and Mermaid, keep their source resolution, comments and retained Git commits.

Protocol 9 removes the Structure commands, capabilities, URIs, response fields, HTTP routes and
bundled producer. Socket protocol 11 prevents an old server from handling the new commands.
Forward migration 031 drops the four private graph tables and their revision key. It does not try
to convert a graph to prose. Skill installation leaves unmanaged directories untouched, including
previously installed copies of the retired producer.

## 2026-12-18 — Read GitHub pull request artifacts in the document workspace

### Problem

A reviewer needs to compare a published report, screenshot, or PDF with the code. The
[GitHub PR artifacts API](https://docs.github.com/en/rest/pulls/artifacts) returns Markdown and
HTML reports. Ordinary uploads linked in the PR description can also contain the evidence.
Requiring the preview API during Git synchronization would make PR reading depend on an optional
GitHub feature.

### Choice

The viewer refreshes the PR's reports independently through authenticated `gh api`. A successful
response replaces the PR's current report cache atomically. Selecting `commit_oid=all` includes
reports about earlier commits. The header identifies their association. GitHub owns report
identities and content. Walkthrough and Structure keep their existing publishing and source rules.

The viewer derives uploads from synchronized PR Markdown. A separate, same-origin attachment endpoint
checks membership in the selected report or PR body and accepts only canonical GitHub upload URLs.
It extends support to named files in addition to UUID assets and allows larger video downloads.
The original image endpoint retains its existing limits. Binary responses are inert downloads.
HTML runs in a scriptless opaque sandbox after sanitization. PDF.js and its worker load locally on demand.

The same PDF viewer displays Git blobs at an exact commit, including both sides of a change.
The server checks the extension, file mode, size and PDF signature. The browser renders nearby
pages on a continuous scroll surface. The viewer CSP allows same-origin workers for PDF.js and
blob URLs for audio and video. Preview frames retain their stricter policy.

Keep the PDF.js CMaps, font fallbacks and JavaScript image decoders in one Brotli archive.
The server expands the archive on first access and serves entries by exact name. This preserves
the existing CSP and the 6 MiB compressed and 28 MiB unpacked package limits. Both Node source
maps retain mappings and rvw source text while omitting duplicate dependency source text.

Keep the 16 megapixel image limit. PDF.js 6.5.438 can resolve a render after the worker has
reported an error or returned a missing image. Pin and patch the display module to reject these
renders so the viewer can show a page error. CMaps still need system fonts for unembedded
Japanese text. Report visible kana or Han glyphs that measure zero ink height, while allowing
invisible OCR layers. Run Chromium with its Japanese font dependency in CI.
Recheck the patch on upgrade against the Japanese,
CCITT, failed decoder and oversized scan tests. Save page-relative positions and zoom by pane
and document revision, releasing the underlying PDF when the tab is inactive.

The new target changes the closed union in existing comment responses. Advance the public CLI
protocol to 8 and the private socket protocol to 10. Reject incompatible peers before dispatch
so an older CLI cannot attempt to decode a mixed list of comments.

### Trade-offs

The cache contains potentially sensitive report text and no report history. Linked binary uploads
require a connection. Script-driven HTML loses interactivity, and embedded PDF pages have no text
selection. A local thread records the PR-scoped document identity, display name, and content fingerprint.
The viewer can mark a thread outdated after replacement or removal without retaining the previous body.
Comments apply to the entire report or PR upload. They do not alter GitHub.

## 2026-10-14: Recheck owner tokens when releasing or reclaiming locks

Owner request matching already uses a per-runtime UUID, but inode-only lock cleanup could remove a
replacement owner after stale-lock reclamation reused the same inode. Use one owner-specific cleanup
helper for stale stop, stale startup, acquisition rollback, and normal release. Re-read the token and
observed PID as well as the device/inode before unlinking; keep socket-file cleanup separate. Matching
dead legacy records without a token remain reclaimable, while a replacement token or PID is preserved.

This narrows stale-observation/ABA races but does not provide atomic compare-and-unlink. Another
process can still replace a path after its final check; filesystem-level serialization would be needed
for that stronger guarantee. Deterministic tests cover replacement before the cleanup recheck, including
concurrent stale-lock recovery and same-inode/different-token owners.

## 2026-10-14: Keep the runtime alive until explicit stop

### Problem

Browser-tab lifetime is an unreliable boundary for a local review server. Closing the last tab,
missing polls, or a suspended browser must not discard an otherwise usable runtime. Waiting for an
initial browser heartbeat also makes a successful server and OS browser launch depend on page loading.
Users need a direct, database-scoped way to stop the server when they are finished.

### Alternatives

- Keep tab leases and lengthen the last-tab grace or missing-heartbeat timeout.
- Keep every launch terminal-attached and require Ctrl+C.
- Keep the database-scoped runtime alive independently of browser tabs and add explicit stop.

### Choice

Choose explicit runtime ownership. Ordinary `rvw` and `rvw open` start a background worker only when
no owner exists, then return after readiness and successful OS browser launch. Browser connection is
not part of that handshake. Subsequent opens reuse the same runtime and HTTP origin. Remove viewer
IDs, leases, startup reservations, close notifications, and browser-liveness shutdown timers. Keep
change-sequence polling solely for UI data updates.

Add `rvw stop [--json]` through the existing private socket as internal `runtime.stop`. It targets the
currently configured database, does not initialize SQLite or create a database, and never signals a
recorded PID or kills a process by port. No runtime is an idempotent success, including an explicitly
selected socket that is absent with no live owner. Permissions, database identity, malformed or
incompatible protocol, and unresponsive live owners fail closed. Dead-owner artifacts may be reclaimed
only after exact-inode checks, plus token and PID rechecks for owner locks.

Each owner lock carries a fresh UUID instance token alongside its PID. Stop pins both the token and
file identity in its request, acknowledgement, and completion checks, so inode reuse cannot target a
replacement runtime. Live legacy or malformed owners without a valid token fail closed; dead legacy
locks remain recoverable.

The stop command waits for acknowledgement and release of the original owner lock. Shutdown stops
request acceptance, drains accepted socket requests and HTTP application work even after client
disconnects, closes Runtime/SQLite, and then removes
the socket and lock. A timeout is an error, not a claim that shutdown completed. The JSON result is
`{ ok: true, stopped: boolean, databasePath: string }`; `stopped: false` denotes no active runtime.
SIGINT/SIGTERM and process exit remain shutdown paths.

Keep `--foreground` terminal-attached and reject an existing owner. `--no-open` starts a
terminal-attached, signal-managed runtime only when none exists; reuse prints the URL and exits without
a lease. Preserve default port 43117, explicit-port conflicts, custom database isolation, and single-owner
startup. A new worker is cleaned up on initial startup or browser-launch failure; failure to launch a
browser for an existing owner leaves that runtime running.

Advance the private socket protocol from 7 to 8 so a new CLI cannot silently reuse the old
browser-owned lifecycle. Old runtimes must first stop using their previous tab-close or Ctrl+C behavior.
Public Agent protocol 6 and its advertised capabilities do not change. Stop is an explicit CLI lifecycle
operation, not an Agent-session or browser-control capability.

This supersedes the lifecycle choices in “Stop an automatically opened server with its last viewer
tab” (2026-08-08), “Return the terminal after the first viewer connects” (2026-08-13), and the retained
viewer-release cleanup in “Let browser navigation leave rvw without confirmation” (2026-09-01).
It also replaces the lease-based lifetime in “Own one browser-managed runtime per database” and
the index heartbeat ownership in “Use a SQLite-only workspace index for saved Pull Requests”
(both 2026-08-28), while preserving single-owner and index-data behavior.
The browser-lease reference in “Launch the saved PR list with bare rvw” (2026-10-10) is historical;
list and PR targets now share the persistent lifecycle described here.

### Trade-offs

- Browser close, reload, crashes, and missing polls cannot terminate a usable server.
- The background process and SQLite connection remain until explicitly stopped or the process exits;
  users must use `rvw stop` when they want to release them.
- Successful OS browser launch does not prove that the page loaded. The printed URL remains available
  for manual use, and startup errors still fail explicitly.
- No OS service manager, automatic login startup, or persistent Agent session is introduced.

## 2026-10-10: Launch the saved PR list with bare rvw

The root CLI action opens the existing user-global PR list without resolving a repository or PR.
Keep `rvw open [PR]` as the explicit current-branch or PR entry point. Both targets share startup,
runtime ownership, browser leases, ports, and shutdown behavior. No new persisted workspace or
GitHub discovery is introduced. The internal socket protocol advances to 7 for the list target and
nullable result PR ID; public Agent protocol 6 and its capabilities remain unchanged.

## 2026-10-02: Store PR archives as local list organization

Archive state belongs to a saved Pull Request in the local database, independently of GitHub state and
comment resolution. A nullable timestamp records the current archive state; no review entity, user
identity, archive history, or automatic policy is introduced. Sync and reset preserve the state.

The viewer offers manual list actions, and additive CLI/socket capabilities let custom user Skills set
an explicit state and enumerate saved PRs. Bundled Skills do not decide when to archive or restore.
Existing detail access and status-refresh eligibility remain unchanged. This intentionally extends the
previous list-only read interface with local organization writes, without adding Agent browser control.

## 2026-09-21: Remove browser notifications

Browser Notifications did not provide reliable delivery in actual use. Remove the menu, permission
requests, test notifications, post scanning/fingerprints and localStorage preference access. Old stored
preferences are inert. Comment polling, invalidation, acknowledgement-to-final-post edits, event cursors,
watch/Monitor intake, idempotency, runtime reuse and ports remain unchanged. Keep `lastModifiedBy` as
public comment write-channel provenance and preserve the watcher’s independent acknowledgement text.
No replacement notification surface is introduced. This supersedes earlier browser notification decisions.

## 2026-09-21: Remove Structure Regions (protocol 6)

Regions did not deliver sufficient readability or practical value. Remove their public schema,
validation, dedicated retired IDs, layout packing, overview, drill-down, export, session state and
producer instructions. Keep the factual Graph, exact source anchors, Node/Edge identities and tombstones,
thesis/start/backbone, Guide, selection, navigation, local exploration, manual placement and Graph export.
No grouping replacement is introduced. Earlier Region decisions below remain historical records.

Migration 023 removes only the saved `presentation.regions` field and dedicated tombstone table. No other durable
store contains serialized Structure output: publish idempotency stores a request hash and Structure ID;
HTTP/query and reading-history caches are browser-local. Public and internal socket protocols advance
from 5 to 6. Old input is rejected rather than accepted by a weaker schema. Existing publication keys
retain their original hash and identity; retrieve/update the existing URI rather than replay a changed payload.

Removing packing intentionally changes initial geometry for formerly grouped graphs. The remaining
topology and backbone algorithms are retained. Routing tests that relied on former packing use fixed
reviewer coordinates to preserve the same collision, label, route-complexity and export regression checks;
current canonical layouts remain covered for determinism and non-overlap, and Viewer performance gates remain.

## 2026-09-08: Require a PR-scoped file map and make Walkthrough visuals question-shaped

### Status

Accepted. This decision narrows two earlier choices without replacing their safety and product
boundaries. It supersedes the part of “Separate PR-wide review composition from single-Artifact
production” that allowed a whole-Pull-Request composition to contain no Structure, and the part of
“Add Structure as a separate exact-source relationship space” that limited all Structure authoring to
one runtime-oriented behavior entrypoint. It also supersedes the older Walkthrough default of offering
no diagram-selection guidance. The no-fixed-template, no-generic-inventory, exact-source,
single-Artifact producer, passive-publication, and reviewer-session separations remain in force.

### Problem

The adaptive composer could legitimately choose zero Artifacts for a local question, but applying the
same economy rule to a whole Pull Request left reviewers without a stable answer to a basic orientation
question: which repository files carry the changed software's relevant responsibilities, and which
concrete file-to-file dependencies connect them? A changed-file list is too shallow, while a repository
architecture inventory is too broad. Neither helps a reviewer return from a local code check and place
what they learned back into the physical implementation.

Walkthroughs had a complementary problem. The authoring contract preferred causal or conceptual order
but treated Mermaid as an optional embellishment without saying when a diagram should carry the
relationship, state, interaction, or branch model. Producers could therefore turn an async race or
lifecycle into paragraphs that the reviewer had to reconstruct mentally, or put one large overview
diagram before any concrete code. Both outcomes work against incremental, source-verifiable
understanding.

### Choice

For a composition covering a whole Pull Request, require the composition to contain at least one
PR-scoped file-map Structure. “Contain” is authority-sensitive: a recommendation-only request returns
an unproduced file-map brief; an authorized production request reuses or updates a valid same-subject
map when discoverable and otherwise publishes one through `rvw-structure`. Transport, capability,
source, or authority failure leaves this requirement explicitly unmet rather than authorizing a bypass
or fabricated URI. An explicitly bounded local review subject may still choose zero Artifacts.

A file map uses the existing Structure type. Each Node represents exactly one repository file, carries
a file-level anchor at the Structure's single `sourceOid`, has a label that identifies the path, and
briefly states that file's responsibility for understanding this Pull Request. It may acknowledge
mixed responsibilities rather than idealizing the file. Each Edge states one concrete,
source-verifiable file relationship and carries specific evidence for that predicate. Import syntax
establishes an import, not automatically a runtime call, ownership relation, execution order, or data
flow. Changed and unchanged callers, consumers, contracts, state owners, wiring, configuration, tests,
migrations, and documents may be included when they lower comprehension cost; changed-file completeness
and repository-wide import coverage are not goals.

The existing connectedness rule remains. In a file map, `originNodeId` identifies an actual file from
which a reviewer can start verifying this bounded set of file relations; it is not claimed to be a
runtime entrypoint shared by every file. `presentation.startNodeId` remains a separate authorial
attention choice. A meaningful one-file map has one anchored Node and no Edge. Disconnected change
areas become separate file maps when no factual relation joins them; neither a “Pull Request” Node nor
an “in the same PR” Edge may be invented. Existing `presentation`, Regions, and backbone can organize a
larger honest map, but they cannot change file granularity or factual relations. No new Artifact kind,
Node kind, notation, field, database entity, grouping, migration, protocol capability, or Viewer mode is
added.

The mandatory file map is a reusable orientation surface, not required reading or an overview to
memorize. The reviewer may begin with a concrete Walkthrough situation, a normal behavior Structure, a
file, or the file map and return to the map whenever a code check needs to be placed in context. A
Walkthrough remains normally useful for meaningful behavior change, and a normal Structure remains
useful when responsibility, state ownership, contract, side effect, or dependency relationships answer
an independent question. Artifact count and reading order stay adaptive; only the PR-wide file-map
presence is invariant.

Walkthrough defaults now build understanding in small source-verifiable increments: start with a
concrete situation or question and the first code entry, explain only enough to establish one local
model, let the reviewer verify or refute it in committed source, state what that check changes in the
model, and expose the next useful question. This is an authoring discipline, not five required headings
or a persisted progress model.

Mermaid becomes the standard explanatory medium when several actors, states, conditions, branches,
ordering constraints, or lifecycle transitions would otherwise have to be reconstructed from prose.
Select notation by the question: `flowchart` for control/data branching, `stateDiagram-v2` for real or
explicitly labeled explanatory state and transitions, `sequenceDiagram` for actor interaction and time
order, and ER/class/other supported diagrams for their corresponding relationships. A small local
condition or wording change can still be clearer without a diagram. Each diagram should answer one
central question at the point where it becomes useful; a giant architecture preface and diagram-count
targets are rejected.

Every diagram element, arrow, state, order, guard, and endpoint is an implementation claim. Producers
verify them against committed source, distinguish a representative async case from guaranteed order,
distinguish explanatory aggregate state from a code enum, and do not erase the race or failure that
makes the change important. `diagramBindings` continues to target only supported node-like elements.
Messages, transitions, and other edge-like claims remain passive and receive nearby Markdown
`rvw-ref:` evidence. Because bindings are Walkthrough-global, different sources across multiple fences
use distinct source IDs; intentional reuse keeps the same reference.

### Trade-offs

- A whole-PR composition always spends one Structure on physical orientation, even for a tiny change.
  The singleton form keeps that cost bounded and forbids decorative dependencies.
- File-map semantics are authoring rules rather than a stored mode flag, so the CLI cannot mechanically
  prove one-file-per-Node or semantic Edge precision. Contract tests and exact-source examples provide
  regression evidence while producer evaluation remains necessary.
- The sole runtime adjustment is diagnostic wording: the existing zero-outgoing-origin warning now
  names a role-neutral source-verification start and explains the behavior/file-map distinction. The
  warning condition, graph model, schema, persistence, projection, and rendering remain unchanged;
  Skill text alone could not make the behavior-specific CLI message truthful for singleton file maps.
- More active diagram guidance can encourage unnecessary visuals. The no-diagram counterexample,
  one-question scope, and source-claim checks constrain that pressure without making existing prose-only
  Walkthroughs invalid.
- Existing discovery can enumerate Structures but not all Walkthroughs. The composer reports that
  uncertainty and does not claim duplicate-free coverage beyond available capabilities.

## 2026-09-06: Separate the authored explanation backbone from the reviewer's active lens

### Status

Accepted as the normative change contract for the Structure presentation work in protocol v5. This
decision supersedes the linear-primary-spine, ordered-region, simultaneous-full-map, and always-expanded overview
parts of “Add authorial spatial presentation to Structure,” and the interactive two-line Edge-label clamp
from “Export Structure from the browser presentation session.” It retains those decisions' factual graph,
authorial presentation, reviewer session, exact-source, bounded-subject, and no-authored-coordinate
separations.

### Problem

The first presentation model improved Structure by adding a thesis, an attention start, one exact-Edge
linear spine, and comprehension regions. Dogfood exposed three distinct failures that should not be
solved as unrelated styling defects.

First, a single path cannot represent a coherent core that branches or converges. The author must omit
an equally important relation, manufacture a route through the graph, or set the spine to `null` and
lose exact primary-relation emphasis. Adding several paths would instead introduce competing authored
orders, repeated prefixes and suffixes, and a temporal model that overlaps Walkthrough.

Second, requiring the complete graph to remain legible in one viewport conflates artifact coverage
with simultaneous visibility. In the full presentation dogfood fixture the canonical presentation map
is substantially wider than the topology-only map, so Fit makes Nodes and labels unreadable. Regions
help working-memory chunking but fixed packing radii separate those chunks enough to obscure their
relationship.

Third, the current fixed Bezier routes and bounded label-offset search can cross unrelated Nodes and
eventually place labels over Node boxes. Recomputing placement only for the currently displayed label
subset also lets a label jump when focus changes. Those results are not merely unattractive: they make
the factual relation ambiguous.

Fourth, an ordinal Region legend names chunks without explaining their responsibility or showing how
they relate. Meanwhile, listing every exact backbone Edge in the Guide duplicates the graph and spends
scarce viewport height without answering a concrete navigation question. A one-dimensional Region
array order is also too weak to express fan-out, convergence, reciprocal boundaries, or unassigned
bridge Nodes and creates a sequence-looking signal that has no reading semantics.

### Product definition and boundaries

A Structure is a source-grounded, bounded spatial explanation of the exact responsibilities and
relations needed to understand one PR-relevant behavior or review question. It is not a repository-wide
knowledge graph, architecture inventory, completeness claim, execution trace, or authored tour.

“Bounded and sufficient” applies to artifact content: within the declared subject, the factual graph
must contain the responsibilities and relations needed to evaluate the thesis. It does not require the
Viewer to show every Node, Edge, and label at full detail at the same time. Local projection is valid
only when the Viewer exposes the visible/total extent and provides an immediate, deterministic route
back to the authored overview and complete graph.

Walkthrough remains the representation whose prose, transitions, and required order carry the
explanation. Structure may provide an initial attention anchor and a primary relation subgraph, but
reviewer traversal remains free and session-derived.

### Normative layer separation

Keep four layers distinct.

1. The factual graph consists of `originNodeId`, Nodes, Edges, and source anchors. Edge identity,
   direction, predicate, parallel multiplicity, and reciprocal relations remain factual truth.
2. Authorial presentation consists only of `thesis`, `startNodeId`, one optional
   `primaryBackbone`, and identified comprehension `regions` with concise responsibility summaries. It
   says what claim to orient around, where to begin, which exact relations form its compact core, and
   how to chunk the surrounding responsibilities.
3. Derived rendering includes canonical coordinates, distance from the backbone, ranks, routes, label
   slots, collision avoidance, semantic zoom, region bounds, and minimap geometry. None is artifact
   truth.
4. Reviewer session includes the Graph / Regions view mode, active focus, focus-hop depth, the
   currently framed Region, navigation history, selected relation, guide disclosure, pan, zoom,
   viewport, and manual Node positions. None is producer-controlled or persisted in the Structure.

Do not combine authorial importance and reviewer attention into one stored score. Backbone membership
is stable authorial salience. Hop distance from the current focus is transient reviewer relevance. A
non-backbone Node may become the strongest visual object while focused without becoming part of the
authored core.

Regions are a third, non-ranking concern: exact comprehension chunks and navigation landmarks. Region
membership does not imply importance, execution phase, architecture tier, or focus.

### Domain and protocol contract

Protocol-v5 Structure content uses:

```ts
type StructurePresentation = {
  thesis: string;
  startNodeId: string;
  primaryBackbone: {
    edgeIds: string[];
  } | null;
  regions: Array<{
    id: string;
    label: string;
    summary: string;
    nodeIds: string[];
  }>;
};
```

`primaryBackbone.edgeIds` is an unordered exact-membership set, not a path or priority list. Node
membership is derived from the selected Edge endpoints and is not duplicated in the payload. A path,
star, fan-out, convergence diamond, reciprocal pair, and a small cyclic skeleton are all valid shapes.

A non-null backbone must satisfy all of the following:

- contain 1–16 unique current Edge IDs and derive 2–12 unique current Node IDs;
- contain `startNodeId` among those derived Nodes;
- form one weakly connected simple graph after ignoring factual direction, parallel multiplicity, and
  self-loops;
- preserve every selected Edge's factual direction and identity; and
- use self-loops only in addition to a connected multi-Node skeleton, never as the sole connection.

Array order has no semantics. Validation and canonical payload processing normalize it by stable Edge
ID so an order-only retry is the same content. Parallel or reciprocal Edges may each be selected when
each exact relation is part of the core.

`presentation: null` and start-only presentation remain valid first-class forms. Start-only is
`primaryBackbone: null` with no regions and carries a thesis and initial attention anchor without
inventing a spatial organizer. A presentation may also contain regions with no backbone.

Regions are an unordered set of 0–12 authorial comprehension chunks. Each Region has a stable unique
ID, a short label, a nonblank responsibility summary, and exact unordered Node membership. The summary
states what the grouped responsibilities collectively contribute to this Structure's thesis; it is not
generic subsystem ownership, a review conclusion, or a replacement for factual Edge predicates.
Canonical input processing sorts Regions by ID and members by Node ID, so reordering either array does
not change content or geometry. Membership remains disjoint but need not cover every Node or induce a
connected subgraph. A shared boundary can be its own Region or an unassigned bridge rather than
belonging to overlapping chunks. A backbone Node may be ungrouped or belong to one Region.

Region ID is artifact identity, not a renderer key. It is also referenced by the reviewer's framed lens and
navigation history, so an ID removed from a Structure may not later identify another chunk. Persist retired
Region IDs beside the existing Node / Edge tombstones and reject their reintroduction. This protects a client
that missed intermediate whole-value updates from treating a new chunk as a surviving frame. Tombstones do
not attempt semantic diffing: label, summary, membership, anchor, and endpoint edits are valid for a genuinely
surviving identity, so avoiding an in-place semantic repurpose remains part of the producer contract.

Because protocol v5 is introduced only by the unmerged presentation branch, replace
`primarySpine` with `primaryBackbone` inside v5 rather than supporting both names or advancing to v6.
Legacy stored data from protocol v4 has no presentation and continues to normalize to
`presentation: null`. Persisted malformed or obsolete `primarySpine` presentation data is rejected as
invalid current content rather than silently assigned new semantics.

### Canonical projection contract

When Regions exist, the canonical map places each complete Region membership as one compound spatial
unit before placing unassigned context. Direct cross-Region facts shape adjacency between those units;
backbone relations receive stronger weight, but may bend between chunks rather than pulling their
members into a global backbone band. Within a small Region, deterministic cell assignment minimizes
internal crossings and span and puts multi-boundary Nodes toward the adjacent chunks. Every cell of the
derived grid is a candidate, including an empty corner in a non-full grid. These cells and empty space
are renderer choices, not authored positions or implied missing members.

When a backbone exists without Regions, it remains one connected skeleton rooted for layout at
`startNodeId`. Visual ranks or bands are derived deterministically from undirected backbone distance,
crossing reduction, and finally stable IDs. Factual direction remains visible on Edge arrows but does
not become authorial reading direction or change backbone rank. Those bands are renderer output and
never an authored `layers` or `stages` field.

When a long sequence of derived bands would collapse the map into a thin horizontal strip, the
renderer may fold contiguous bands into a deterministic multi-row, serpentine surface. Row turns keep
neighboring bands close, and packing must account for the padded envelopes of declared regions rather
than leaving otherwise usable vertical space empty. The folding threshold, target aspect ratio,
candidate score, and exact row breaks are replaceable projection heuristics: they do not add order to
`primaryBackbone.edgeIds`, and they are not Structure protocol semantics.

Region-external Nodes are partitioned into maximal connected components of the induced factual
topology. The projector treats each as a temporary Context compound: internal facts derive rank bands,
long bands fold into a bounded serpentine surface, and the compound moves only by rigid translation
after authored Region envelopes are placed. All compounds share global packing candidates on every
side of those envelopes; this lets many independent leaves surround a hub instead of accumulating in
one lower-right quadrant. Region-to-Region relative geometry remains fixed, while final normalization
may translate the whole map. Candidate translations balance exact boundary-relation span, straight boundary obstruction through existing Nodes, total extent, and area. Short Context
sequences may stay linear; the threshold and score remain replaceable renderer heuristics. This keeps
partial Region membership honest without producing a 12- or 50-Node vertical remainder, and keeps an
explicit cross-Region bridge visible rather than synthesizing Region adjacency.

The Context component, its entry rank, derived bands, and collision envelope are not artifact
semantics and are never persisted as a pseudo-Region. They are the Graph-layout counterpart of the
neutral Context components derived in Regions mode from current exact facts. Region packing uses
measured member envelopes instead of theoretical empty radii and weights cross-region adjacency so
chunks remain visually connected. A Region without a backbone member remains compactly placed relative
to its actual graph attachments. Start-only and null presentation continue to use the same
topology-derived canonical geometry.

Projection must be deterministic under input Node, Edge, backbone Edge, Region, and region-member array
permutations. Nodes may not overlap. Layout must remain bounded for the 50-Node/12-region limits and
must not make a one-dimensional strip the only representation of a branching backbone.

The renderer also derives a coarse Region relationship graph from direct factual Edges. It groups
cross-Region Edges by the unordered pair of Region IDs while retaining exact forward, reverse,
undirected, and backbone-member Edge IDs. This aggregate is a view of the factual graph, not another
artifact graph. It never invents a transitive Region connection. Every connected component of
unassigned Nodes remains explicit neutral Context in this view, including an unassigned authorial
start, backbone segment, bridge, or isolated context. Its exact direct Region boundaries remain
directional and inspectable; no component is silently assigned to an “Other” Region.

### Viewer navigation and information hierarchy

The Viewer provides a stable authored map plus a movable active lens.

- **Graph mode** is the detailed factual Node / Edge surface. It owns focus-hop filtering, the
  graph camera, manual Node positions, exact relation selection, and source navigation.
- **Regions mode** is a full-body, derived comprehension map rather than header content. It gives
  every declared Region a responsibility rectangle and connects those rectangles with arrows
  aggregated only from direct factual cross-Region Edges. Direction, reciprocal/undirected shape,
  multiplicity, and backbone membership remain inspectable. Unassigned Nodes remain explicit
  context instead of being silently forced into a Region. Switching modes does not alter graph
  focus, depth, camera, or manual positions. Regions owns a separate pane-local camera: first view and
  Reset keep the Start landmark at a readable scale, Fit frames the entire derived map, and zoom plus
  wheel/drag pan support local reading without compacting canonical card geometry.
- A Region/Context aggregate relation is a keyboard- and pointer-accessible index into its current
  exact factual Edges, not a tooltip-only summary. Selecting it discloses each stable Edge ID,
  exact predicate, endpoint pair, and visible source locator; any listed Edge can be selected and framed in Graph.
  Selecting a neutral Context card frames that derived component's exact member Nodes without
  inventing a representative focus or persisting Context as artifact semantics. Back returns to the
  prior Regions camera for both actions. This inspector is ephemeral reviewer disclosure; the
  aggregate and Context identities remain derived from the current graph.

- **Home** activates the All lens, focuses the authorial start (or the factual origin for
  `presentation: null`), and frames that Node plus its exact factual 1-hop neighbors. Backbone
  membership remains stable visual emphasis but never expands the Home camera extent. Home is an
  artifact-derived camera target, not a persisted producer viewport.
- Selecting a Node makes it the active reviewer focus, records the previous focus/depth/camera state in
  pane-local history, and animates the camera to a readable frame around the selected 1-hop context.
  The reviewer may explicitly choose 1-hop, 2-hop, or All without changing the authored core.
- A repository-file backlink is a cross-document locator rather than that local exploration gesture. It
  reuses the existing pane session, clears relation selection, changes only the focus, and centers the
  exact target at the current zoom without changing depth, fitting the 1-hop context, or remounting the
  Structure.
- **Back** restores the prior reviewer focus/depth/framed-Region/camera state. It is navigation history,
  not an authored reading path and not Structure data.
- Selecting a Region rectangle in Regions mode records the overview as the prior navigation state,
  switches to Graph mode, activates the All lens, and frames the Region's exact member geometry. Its
  full label, responsibility summary, member count, and internal-relation count remain visible in a
  compact canvas lens while its member Nodes and internal relations receive full visual relevance. Stable
  IDs remain machine identity and are not exposed as abbreviations the reviewer must decode. Factual focus distance
  remains unchanged. It does not manufacture a representative Node, change focus or membership, or
  reclassify the chunk as selected factual content. Back returns to the Regions overview; Home, local
  Node focus, or an explicit depth change clears the chunk lens. Direct Graph / Regions mode toggles
  do not add navigation-history noise.
- Region drill history snapshots the Regions camera as well as the Graph camera. Back therefore
  returns to the exact overview location from which the Region was opened, even across repeated
  pan → drill → Back cycles. Direct mode toggles preserve both cameras without adding history.
- Regions camera reconciliation has its own canonical derived-map basis. Serialization-only reorder
  and thesis/summary prose edits retain it; changes to Region identity/label/membership, Context
  composition, factual boundary routing, or relation-label geometry reset it to the readable
  Start-oriented Home projection. Only explicit Fit frames the complete map. This key and both
  cameras are reviewer session state, never protocol or artifact fields.
- **All** exposes the complete graph and visible/total counts. At a scale where labels cannot be read,
  semantic zoom may reduce secondary detail, but it must retain explicit affordances to inspect every
  hidden label and must never imply that omitted display detail is absent from the artifact.
- The minimap always exposes the complete canonical extent, authored backbone, region landmarks,
  current viewport, and current focus. It is the global orientation channel while the canvas shows
  local detail.

Use distinct visual channels: persistent line/marker treatment for backbone membership, opacity and
detail for focus-hop relevance, and a named lens plus member/background emphasis for regions. Do not reuse one highlight
color to make these three meanings indistinguishable. A distant backbone remains an orientation
skeleton or minimap landmark through its line/marker treatment, but backbone membership never restores
opacity removed by focus distance. A focused non-backbone Node and its local relations receive full detail
without becoming authored core. A relation follows its farther endpoint's hop layer, so the boundary
from a 1-hop Node to a 2-hop Node is contextual rather than visually merging the two layers. An active
exact-relation selection or active Region lens may override distance because it is the reviewer's
explicit current target; artifact-derived core or chunk membership alone may not.

The compact Guide contains only the authorial start and a separately disclosable thesis. A new session
exposes enough of it to establish the claim and start, and later thesis disclosure remains pane-local
session state. Do not duplicate every backbone Edge or the Region relationship map in the header.
Backbone membership remains visible on the exact Graph relations and may use one compact legend key or
count. Region labels, responsibility summaries, coverage, and derived factual relationships belong to
the full-height Regions mode, where they have enough space to act as an overview rather than compressing
both overview and detailed graph.

### Edge routing and semantic-zoom contract

Viewer and export use one shared, deterministic route model computed before label visibility is
filtered. Every non-self Edge's visible route, including its directional marker, meets an attachment
port on the exact source and target Node boundaries. Clearance may keep geometry out of a Node interior,
but must not leave a visible gap that makes either endpoint ambiguous. Routes avoid every non-endpoint
Node box. Distinct visible relations whose routes would otherwise share or nearly share a substantive
corridor receive stable separate lanes; parallel and reciprocal exact Edges are required examples.
Separating only a short endpoint stub before collapsing onto the same path is insufficient. Self-loops
retain a stable loop. Primary-backbone routes prefer reserved corridors,
while branch and cross-region routes may use deterministic gutters.

Label placement consumes the final route geometry and remains stable when focus/depth changes. At normal
detail, every displayed relation label is present, does not intersect a Node, and does not overlap any
other displayed label. If no collision-free inline slot exists, use a deterministic displaced slot with
an association leader; overlapping text and silent omission are not normal-detail fallbacks. Below normal
detail, semantic zoom may omit a label only with an explicit inspect affordance. Label backgrounds
separate text from crossing routes.

Focus-hop and zoom determine detail, not truth. The active Node and incident relations are fully
legible; 1-hop is normal detail; 2-hop is contextual; farther non-backbone content may be dimmed or
summarized. Backbone geometry remains identifiable at every zoom through its independent treatment and
the minimap, but its distance opacity is the same as other content in the same hop layer and distant
backbone labels need not remain rendered as unreadable text.

### Session reconciliation and export

The layout basis contains organizer presence, the canonical projection revision applicable to that
organizer, `startNodeId` when an organizer exists, normalized backbone simple adjacency, and Region
identity/membership. The Region-first projection revision applies only to Region-bearing presentations;
topology/start-only and backbone-only presentations retain their prior basis. A change to start,
backbone endpoint adjacency, Region identity/membership, or the applicable projection revision rebases
canonical geometry. Reordering Regions or members and changing only thesis, Region labels, summaries, or the
exact Edge ID between the same backbone endpoints preserves manual geometry while immediately updating
semantic emphasis. Adding or removing parallel backbone relations without changing endpoint adjacency
also preserves geometry.

Reconciliation preserves a surviving view mode, focus, depth, selected Edge, Guide disclosure, and
navigation history entries whose targets still exist. Regions mode reconciles to Graph only when the
current artifact has no Regions. Region framing and Region history use stable Region IDs,
not array indexes. A surviving framed Region may therefore remain selected and refit its current exact
members after a membership rebase; a removed Region ID is pruned. Reconciliation translates the
rebased viewport to keep the surviving focus at the same screen point when possible. Removed Node and
Edge targets are pruned rather than replaced by the origin.

Standalone SVG/PNG export remains a deterministic complete-artifact representation using canonical or
current pane Node positions as explicitly selected by the existing export contract. It includes the
thesis, start, compact backbone legend, Region responsibilities and derived connections, all factual
Nodes and Edges, and shared routes. It uses compact non-ordinal landmarks derived from stable Region
IDs, and does not export view mode, active focus, hop filtering, history, Guide disclosure, camera, or semantic-zoom
omissions. Exporting a current local lens would require a future explicitly named export mode.

### Authoring contract

The producer first establishes the factual graph without reference to desired geometry. It then asks:

1. Is there a source-consistent thesis and meaningful first attention Node? If not, use
   `presentation: null`.
2. What is the smallest connected set of exact factual relations that a reviewer must grasp to orient
   to that thesis? Select it as `primaryBackbone`, or use `null` when no such privileged set exists.
3. Do named, disjoint chunks materially reduce working-memory load, and can each chunk's contribution
   to the thesis be stated without generic filler? Add only those Regions, give each a stable ID and
   concise responsibility summary, and leave unrelated or bridging Nodes unassigned. Do not use Regions
   as an architecture inventory or as a substitute for a missing factual relation.

The producer never changes Edge direction, label predicate, identity, or graph membership to improve
the projection. It does not classify every Node into an importance layer, create multiple routes,
encode execution stages, or expand the Structure toward repository completeness. If transition prose
or a required sequence is essential, it rejects Structure in favor of Walkthrough. If the graph cannot
remain one bounded coherent behavior, it narrows or rejects the subject.

### Acceptance contract

The change is complete only when automated tests and the full dogfood fixture establish all of the
following:

- path, hub/fan-out, convergence, reciprocal/parallel, region-only, start-only, and null presentation
  shapes validate and render without manufacturing order;
- missing, duplicate, disconnected, start-excluding, oversized, and obsolete-spine backbone payloads
  fail explicitly at schema, service, and persisted-read boundaries;
- permutations of non-semantic arrays, including the outer Region array, produce identical normalized
  presentation/layout output;
- changing backbone adjacency rebases layout, while an exact parallel-Edge substitution with unchanged
  adjacency preserves manual geometry and viewport orientation;
- Home frames the authored start (or null-presentation origin) plus exact 1-hop Node bounds independent
  of backbone extent, while Node focus, Back, Region frame, 1-hop, 2-hop, and All preserve explicit
  visible/total context and never mutate artifact semantics;
- the Guide remains a compact start / thesis surface and does not duplicate a full backbone list or
  Region map; Graph / Regions is keyboard accessible, Regions uses the full Structure body, and a
  Region drill-down can return to that overview with Back;
- the derived Region overview preserves direct cross-Region direction, parallel/reciprocal exact
  relations, backbone membership, and explicit unassigned context without authoring a second graph;
- every non-self visible Edge attaches to source and target boundary ports without an ambiguous clearance
  gap, and no rendered Edge crosses a non-endpoint Node;
- distinct visible relations retain independently traceable substantive lane segments whenever their
  routes would otherwise share or nearly share a corridor; parallel and reciprocal exact relations are
  required examples, and merely different endpoint stubs over an otherwise collapsed route are
  insufficient;
- at normal detail all displayed relation labels, and in complete export all relation labels, are
  pairwise non-overlapping and Node-disjoint; forced inline conflicts use leader-associated displaced
  slots, and common label positions do not jump when focus/depth changes;
- compact presentation layout materially improves the full fixture's readable fit without introducing
  Node or region overlap, and narrow panes retain usable canvas height; and
- Viewer and SVG/PNG export share route geometry and exact core-relation membership.

### Alternatives considered

- Keep one linear path and rely only on focus navigation: rejected because focus helps later exploration
  but does not state which parallel branches or convergence relations are equally central in the first
  authorial frame.
- Add `primarySpines[]`: rejected because shared prefixes/suffixes and competing orders make traversal
  semantics ambiguous and pull Structure toward Walkthrough.
- Add authored `layers` or `stages`: rejected because architecture tiers, reading stages, and visual
  graph ranks are different concepts. Visual ranks are derived; explicit ordered stages belong in
  Walkthrough.
- Add free-form authored Region relations: rejected because they create a second graph whose predicate,
  direction, provenance, and lifecycle can disagree with the exact factual Edges. The Viewer instead
  aggregates direct cross-Region factual Edges and exposes their stable IDs, predicates, source
  locators, and Graph selection on demand.
- Keep the Region relationship map inside the Guide: rejected because a useful coarse map needs the
  same scarce vertical and horizontal space as the detailed graph. Treating it as a first-class view
  mode makes the macro/micro distinction explicit while preserving one artifact and one factual graph.
- Allow overlapping or require exhaustive Regions: rejected because overlap makes framing and
  Region-relation projection ambiguous, while exhaustive membership encourages a decorative “Other”
  chunk. Regions are disjoint, intentionally partial explanation chunks.
- Copy TheBrain's unbounded knowledge-base and force-layout model: rejected because rvw needs a bounded
  review subject, exact factual predicates, deterministic export, and stable orientation. The useful
  borrowed principle is recoverable focus-relative exploration, not repository-wide completeness.
- Keep showing the complete graph at full detail: rejected because simultaneous existence does not
  imply simultaneous legibility. Explicit local detail plus recoverable global context better supports
  both working memory and free exploration.

### Trade-offs

- Backbone validation and deterministic layout/routing are more complex than a single path, but they
  remove pressure to distort factual graphs and let one semantic model cover the shapes Structure is
  intended to explain.
- A local lens can hide detail temporarily. Visible/total counts, minimap landmarks, Home, Back, and All
  are therefore required parts of the interaction rather than optional polish.
- Binary backbone membership deliberately avoids false precision. If repeated dogfood later proves
  that authored, named relation facets are needed, they can be considered as unordered, non-exclusive
  exact Edge sets without retrofitting layers or paths into this contract.

## 2026-09-05: Add authorial spatial presentation to Structure

Status: Historical. Superseded for presentation schema, Region semantics, layout reconciliation, and
Guide behavior by “Separate the authored explanation backbone from the reviewer's active lens.” Only
the factual/presentation/session separation, required nullable presentation, exact-source boundary,
and bounded-subject rationale remain normative; do not implement the obsolete schema below.

### Problem

The original Structure contract made canonical placement a function only of graph topology, factual
Edge direction, the entrypoint, and stable IDs. That preserved reviewer control, but it also made an
author encode the intended explanation indirectly through labels, Edge direction, or graph shape. A
correct relationship graph can have several equally plausible projections, and topology alone cannot
say which connected backbone or conceptual regions make this particular PR change understandable.

Using raw coordinates would solve a renderer problem by making pixel layout durable artifact data.
Turning the map into a sequence of cards would instead duplicate Walkthrough and surrender the
simultaneous, freely explorable view that makes Structure useful.

### Choice

Add this required nullable field to the complete Structure content:

```ts
presentation: {
  thesis: string;
  startNodeId: string;
  primarySpine: {
    nodeIds: string[];
    edgeIds: string[];
  } | null;
  regions: Array<{ label: string; nodeIds: string[] }>;
} | null;
```

Treat `originNodeId`, Nodes, Edges, and source anchors as the factual graph; `presentation` as authorial
spatial semantics; and focus, depth, camera, drag positions, and viewport as ephemeral reviewer session
state. Coordinates, focus, viewport, and manual positions never enter the artifact. A missing field in
legacy `graph_json` normalizes to `null` on read, so this change needs no SQL migration.

For a non-null value, require a 1–1000-character thesis and a current `startNodeId` that declares the
first authorial attention anchor independently of the factual entrypoint. The exact start-only shape
(`primarySpine: null`, `regions: []`) is valid: it carries the thesis and start cue without claiming a
spatial organizer. An author may additionally declare one optional `primarySpine`, one or more regions,
or both. When present, the spine contains 2–12 unique current Node IDs and exactly one current Edge ID
for each adjacent Node pair. Each chosen Edge must join its corresponding pair in either factual
direction, and the first spine Node must equal `startNodeId`. This makes the emphasized relation exact
even for parallel or reciprocal Edges, without making authorial reading order a factual direction
claim.

The 12-Node cap is deliberately smaller than the 50-Node graph cap. A primary spine is the compact
backbone a reviewer should be able to grasp first, not an authored tour that tries to account for every
Node. A longer candidate must choose the actually explanatory backbone, use regions for spatial
chunking, narrow the Structure's behavior boundary, or move to a Walkthrough when transitions and
ordered stops carry the meaning. Consequently a spine contains at most 11 exact Edge IDs.

Allow 0–12 ordered comprehension/spatial regions with 1–100-character labels and one or more current
Node IDs. A Node may appear in the spine and one region, but it cannot appear in multiple regions.
`nodeIds` is an exact membership set; its internal array order has no meaning. `startNodeId` need not
belong to the first region or to any region. The spine members of each region must occupy one contiguous
interval, and those intervals must follow region array order. This is a spatial-coherence constraint
that prevents one chunk from being interleaved across the displayed backbone, not a reading sequence.
The outer region order is canonical spatial input and legend order only. It never asserts reviewer
reading priority, temporal sequence, runtime or causal flow, or architectural importance. A renderer
may wrap a region-only layout into a bounded grid while preserving that spatial/legend order. A
renderer must expose exact membership independently of session geometry, and a session-derived
enclosing rectangle must not imply that a dragged non-member joined the region. The current Viewer and
export use an R-number legend plus member badges and a row-major grid; those visual primitives and
packing constants remain implementation details rather than protocol semantics.

Use a declared spine and/or regions as spatial organizers for canonical placement and visual emphasis.
Start-only presentation deliberately uses the same topology-derived canonical geometry as
`presentation: null`, because it declares no spatial organizer. It still renders the thesis and start
cue, includes them in export, and starts a new session at `startNodeId`; that default is derived from the
current artifact, not persisted or remotely controlled reviewer state. `presentation: null` instead
starts at the factual `originNodeId`. Keep `originNodeId` visible as the distinct factual entrypoint in
both cases. Retain every Node and Edge, preserve factual Edge direction, and keep focus, source
verification, pan, zoom, drag, and unrestricted exploration available.

Treat the spatial-organizer identity—organizer presence, start while an organizer exists, spine Node
identities/order, and region membership/outer order—as part of the canonical base-map identity. Adding,
removing, or changing that identity for the same Structure URI rebases pane-local Node geometry to the
new canonical projection instead of letting surviving manual coordinates contradict the new spatial
explanation. Preserve reviewer focus, depth, selected relation, and zoom; translate the rebased viewport
so the focused surviving Node stays at the same screen point. `presentation: null` and start-only share
one topology layout basis, so transitions between them and edits to the thesis and/or start while the
presentation remains start-only preserve surviving manual geometry. Thesis-only,
exact-primary-Edge-only, or region-label-only edits do not reflow, and factual graph-only updates with
unchanged spatial organizer continue to reconcile surviving manual positions. Explicit layout reset
uses the same rebase behavior. This gives artifact semantics priority only when the author changes
spatial meaning, while retaining reviewer state in all other updates.

Advance the public and internal machine contract to protocol version 5 and advertise
`structure.presentation`. Version-5 preview, publish, and update payloads must include the field even
when it is `null`; unsupported consumers fail through the existing version/capability preflight.

This decision supersedes the topology-only input, origin-only initial-focus/orientation, and blanket
no-group parts of “Add Structure as a separate exact-source relationship space.” It permits only
authorial presentation regions, not factual graph groups. The stable factual graph, no raw coordinates,
human session control, bounded subject, exact-source, and whole-value update choices remain.

Apply the Structure / Walkthrough boundary by what carries the explanation, not by whether any order
exists. A request → service → repository main flow can be a Structure when the simultaneously visible
relations are sufficient, but belongs in a Walkthrough when prose between transitions or a required
ending carries the meaning. Hub fan-out and later convergence are strong Structure shapes and may use
regions with no spine. A non-execution A/B/C first-grasp backbone may use one spine. Generic architecture
inventory remains neither: send the reviewer to bounded Structures or direct code reading instead.

The semantic contract fixed by this decision is the layer separation, the independent authorial start,
valid start-only presentation, at most one exact-relation backbone, spatially ordered exact region
membership, explicit nullable fallback, and session rebase rule for spatial-organizer changes. It does
not fix pixel coordinates, column or row counts, packing distances, enclosure shapes, badge styling,
overview height, truncation, minimap appearance, or other renderer mechanics. Those may evolve while
preserving deterministic placement, canonical spatial/legend order, exact membership, factual
direction, unrestricted exploration, and the session precedence above.

### Alternatives considered

- Keep topology-only projection: rejected because it cannot distinguish the explanation the author
  intends from other valid layouts of the same facts.
- Require a spatial organizer for every non-null presentation: rejected because a thesis plus explicit
  attention start is useful even when topology is the most honest geometry. Start-only presentation
  keeps that topology basis without manufacturing a spine or decorative regions.
- Add multiple authored routes: rejected because competing orders are hard to validate and move
  Structure toward a stepper. At most one exact primary spine plus spatially ordered regions can expose
  branches without prescribing a complete traversal.
- Require a spine for every presentation: rejected because a hub, fan-out, convergence, or reciprocal
  relationship space may have an honest start and useful chunks without one privileged linear
  backbone. Making the spine optional prevents authors from distorting factual claims merely to satisfy
  presentation shape.
- Persist coordinates or generic layout hints: rejected because they couple artifacts to one renderer
  and make producer layout override durable reviewer state.

### Trade-offs

- Producers now make one more substantive judgment, and protocol v5 is intentionally breaking even
  though the persisted JSON remains backward readable.
- A single optional spine cannot express every possible tour. It is the visual backbone when the author
  can defend one, not a claim that every Node belongs to one linear execution path.
- Region labels and thesis can become vague decoration or review conclusions. Producer guidance and
  dogfood evaluation therefore require source-consistent explanatory language, exact Edge-selected spine pairs,
  non-inventory regions, and verification that no content or exploration path disappears.
- Presentation-aware layout adds renderer complexity, but `null` remains a deterministic baseline and
  an explicit comparison case for evaluation.

## 2026-09-05: Keep the default viewer origin stable

### Problem

`rvw open` previously passed port `0` by default, so each new browser-managed runtime could receive a
different loopback port. Browser Notification permission and the explicit
`rvw.agentNotifications` preference are both origin-scoped, and the port is part of that origin. Closing
the final viewer and opening rvw again could therefore make a previously enabled notification setup look
reset even though both sessions used `127.0.0.1`.

The Agent notification path also combined browser/OS permission failures with comment revision polling,
filtering, and Notification construction. Without a direct test action, a user could not distinguish
those layers from the viewer UI.

### Choice

Start a new runtime on `127.0.0.1:43117` when `--port` is omitted. Keep an omitted port as a wildcard only
when discovering an already active database runtime, so a custom or ephemeral active origin is reused
instead of rejected. Make automatic port assignment an explicit `--port 0` choice, preserve explicit
nonzero port conflict behavior, and fail clearly with custom-port and `--port 0` guidance when the stable
default is occupied. Separate database runtimes that must coexist use distinct explicit ports or opt into
an ephemeral port.

Show the browser Notification permission state in the existing notification menu and add a direct test
notification that does not depend on comments, Agent labels, or revision polling. Keep the production
notification filter unchanged. Cover the direct test and the existing acknowledgement-to-final-edit path
with the browser Notification stub, including the comments domain revision refetch.

### Trade-offs

- Normal rvw restarts retain one origin, so Chrome permission and the local notification preference need
  to be granted only once after this change.
- A process already using port 43117 now produces an actionable startup error instead of silently changing
  origin. `--port 0` restores the former convenience when origin persistence is not required.
- Multiple database runtimes need explicit port coordination. A deterministic hash-derived port was not
  chosen because collisions still require fallback and would make the user-visible origin less obvious.
- Existing permissions on past random-port origins cannot be migrated by the browser and must be granted
  once on the new stable origin.

## 2026-09-05: Separate PR-wide review composition from single-Artifact production

### Problem

`rvw-walkthrough` and `rvw-structure` each need local judgment about whether their own representation
fits a subject, but they had also accumulated parts of the decision about how an entire Pull Request
should be divided and whether both representations were needed. For changes with several state,
lifecycle, asynchronous, and responsibility boundaries, that can produce one overloaded Artifact or a
large Walkthrough-plus-Structure pair whose duplicated mental model costs more to join than it saves.

A fixed set of overview, state, flow, error, test, and structure documents would make simple changes
worse and hide coupling behind tidy categories. Persisting those categories as a Review Set would also
turn an authoring strategy into a new product entity before its value or Viewer discoverability needs
have been demonstrated.

### Choice

Add `rvw-review-compose` as the fifth capability-named bundled Skill shared unchanged by Codex and Claude
Code. It investigates one Pull Request or explicit review subject, identifies its main comprehension
difficulties and coupling, and chooses the composition with the lowest total comprehension cost rather
than the fewest Artifacts. It chooses the useful surface for each bounded question: a
Walkthrough for ordered causality or lifecycle, a Structure for relationships around a factual code
entrypoint, or direct code reading when another external representation would not lower comprehension
cost. It never requires a Walkthrough and Structure pair or a fixed overview/template.

Candidate understanding units and Artifact briefs remain session-local authoring context. Before each
selected Artifact, the composer supplies one subject, review question, scope with inclusions and
exclusions, candidate `mustEstablish` claims, and optional emphasis. Subject, review question, purpose or
behavior boundary, scope, and emphasis are authority over what the producer investigates; they are not
proof of an implementation answer. `mustEstablish`, suggested origin, relationship, invariant, and any
other factual assertion are verification targets. Each producer independently verifies them from
committed source and tests, because a valid anchor establishes location rather than the semantic truth of
its attached prose, Node, or Edge. `rvw-walkthrough` and `rvw-structure` each produce at most one bounded
Artifact and do not expand back into PR-wide coverage or publish companion Artifacts. Each producer
retains its representation rejection, source exactness, identity, passive-publication, update, and
deletion contracts; Structure also retains canonical preview and optimistic concurrency. A
representation rejection or essential unsupported / contradicted claim returns to composition for a
revised brief, another surface, or direct code reading. Producer handoffs are sequential: every result,
including a successful source-supported refinement, triggers re-evaluation of the remaining unpublished
briefs before another mutation. New Structure briefs describe intended relationship and comprehension
chunks semantically; exact Node / Edge / Region identity and normalization remain owned by the Structure
producer. Existing IDs may be referenced only after reading the current Artifact, and retired IDs are
never reassigned.

Re-evaluate the complete composition for detailed overlap, terminology drift, missing and cross-boundary
risk, and over-fragmentation before finishing. Return the rationale, a non-mandatory recommended entry,
created or updated Walkthrough / Structure URIs, and deliberately code-only topics in the normal Agent
response. That response is orientation, not a persistent review plan or a claim that review is complete.

Recommendation and production are separate authority levels. Assess / recommend / plan / audit requests
return unproduced briefs without mutation. Only an explicit create / publish / produce / update request
invokes a producer; an existing URI authorizes reading but not updating by itself.

Do not add a Review Set or Review Plan entity, persistent Slice, group ID, typed Artifact link, Artifact
kind, URI, database row, migration, CLI capability, HTTP API, Viewer grouping, or generic runtime
sub-Skill invocation framework. The composer uses the existing protocol-version-5 operations. When an
Artifact URI is explicitly supplied it reads the current value and prefers a same-subject update;
existing `structure list` remains available, while the absence of a general Walkthrough list is reported
honestly rather than bypassed through SQLite or a new discovery protocol.

Activate each installed producer by canonical name through the current host's native Skill mechanism
and load its full contract before any Artifact operation. Codex and Claude Code may expose different
user-facing invocation syntax, so no `$name`, `/name`, or other sigil becomes a cross-host protocol. If
the producer is unavailable or disabled in that session, fail closed instead of copying a partial
producer workflow into the composer.

### Trade-offs

- Existing direct requests for one Walkthrough or Structure keep working, while PR-wide decomposition
  has one explicit owner.
- There is no durable grouping or Viewer-level composition discovery; reviewers receive recommended
  entry and URIs in ordinary Agent output and remain free to start from code or another Artifact.
- Duplicate avoidance is exact for an explicitly supplied URI and bounded by existing CLI discovery
  otherwise, especially for Walkthroughs.
- The composer and producers share contracts through bundled instructions rather than a new invocation
  runtime, so contract tests and documentation must prevent those responsibilities from drifting.

## 2026-08-30: Resolve supported Mermaid node-like bindings through diagram adapters

### Problem

Walkthrough Mermaid rendering accepted many diagram types, but interactive code bindings depended on one
broad SVG query and substring matching inside generated element IDs. That happened to cover flowchart
nodes and classDiagram classes, while also mixing Mermaid-specific DOM interpretation into the
Walkthrough interaction component. Extending that query would make edge-like elements and unstable DOM
details increasingly difficult to distinguish from source-authored IDs.

### Choice

Keep the external `diagramBindings` contract as `Mermaid source element ID -> Walkthrough reference ID`.
Move SVG interpretation into a diagram-specific resolver covering flowchart nodes, classDiagram classes,
sequenceDiagram participants/actors, stateDiagram-v2 states, erDiagram entities, and architecture-beta
services. For Mermaid 11.16.1, read flowchart, class, state, and ER IDs from the typed segment of the
generated group ID; read sequence participant/actor IDs from the top rendering's
`g[data-et="participant"][data-id]` semantic metadata; and read architecture service IDs from
`g.architecture-service` generated IDs.

The `diagramBindings` map is Walkthrough-global. Reusing one source ID in multiple Mermaid fences binds
every matching element to the same reference. Authors use distinct source IDs when visually similar
elements in separate diagrams need different references; fence identity is not added to the schema until
that distinction is required by a concrete use case.

Validate the same source-authored element kinds during Walkthrough publish/update. Do not accept sequence
messages, state transitions, ER relationships, architecture edges/groups, or other edge-like elements as
binding keys. Do not bind the duplicated lower sequence participant/actor rendering because Mermaid does
not retain the source ID on those groups; label or DOM-order matching would turn a display alias or layout
detail into an unstable identity.

### Trade-offs

- The Walkthrough interaction component now applies shared linked-state and navigation behavior without
  knowing Mermaid selectors or generated-ID formats.
- Adding another node-like diagram requires one resolver adapter and matching source validation, without
  introducing a generic Mermaid framework.
- A Mermaid upgrade can still change generated-ID markers, classes, or sequence semantic metadata. The
  six diagram-type E2E fixture is the compatibility alarm for those DOM dependencies.
- Only the source-identified top sequence participant/actor is interactive; the visually duplicated lower
  rendering remains passive rather than receiving a guessed identity.

## 2026-08-30: Add Structure as a separate exact-source relationship space

Status: The topology-only canonical-input, origin-only initial-session, and blanket no-group choices are
superseded by “Add authorial spatial presentation to Structure.” Only authorial presentation regions are
added; the factual-graph, no-coordinate, and reviewer-session choices remain in force.

### Problem

Walkthrough gives a reviewer a deliberately ordered reading path, while repository files and search
leave the reviewer to reconstruct every relationship independently. The Phase 0 graph UX spike showed
that a bounded, code-centered subject can benefit from a spatial map, but its temporary renderer,
fixture-only data, custom layout experiment, and optional notation did not establish a production
artifact contract. Promoting the spike wholesale would mix an interaction probe with durable domain,
persistence, CLI, Skill, and update semantics.

### Choice

Add `Structure` as its own production document and Agent capability rather than a generic Artifact
framework or a Walkthrough rendering mode. A Structure declares a title, bounded PR-relevant behavior,
exact `sourceOid`, behavior entrypoint in `originNodeId`, stable-ID nodes, and stable-ID edges. Nodes carry zero or one
source anchor; edges carry zero or more. Every anchor is a repository-relative UTF-8 path with either
both inclusive line bounds or neither, and every anchor is validated at the one exact source commit.
At least one and at most 400 anchors must exist across the graph.
The graph is a producer claim about the responsibilities, dependencies, contracts, and side effects
needed to verify that behavior; Git remains the evidence and history source of truth. A generic static
architecture or responsibility inventory has no PR-review stopping condition and is out of scope.
The write contract requires a source-established origin Node with its own source anchor, and every Node
must participate in the same undirected relation component as that origin. Semantic scope remains the
producer's responsibility; the service enforces only those structural invariants.

Persist one current graph value per stable `rvw://structure/<uuid>` in a dedicated `structures` table.
Store graph content as JSON because nodes and edges are an atomically replaced value and Phase 1 has no
node-level comments, reverse lookup, or partial update query. Publish, get, whole-value update, preview
delete, and confirmed delete use the same application service over CLI direct access or Agent socket.
Ship the complete Structure lifecycle as additive protocol-v4 capabilities. Publication requires a
durable idempotency key and update/delete require the exact `updatedAt` read by the caller, but these
requirements belong only to the newly introduced Structure commands and do not break existing v4
callers. An exact publish retry returns the original stable URI, while key reuse for another payload or
after result deletion fails explicitly. Update/delete compare-and-swap prevents a stale whole-value
writer or delete preview from silently discarding a newer current value. This is optimistic concurrency,
not a Structure revision history or user-facing version selector. `structure list` exposes stable
references for recovery after an uncertain publish response. These commands never navigate the viewer. A different
subject is a new Structure; an update is allowed only for the same subject and must preserve IDs for
surviving claims.
An individual delete keeps its publication result dead so an uncertain retry cannot recreate it, while
`pr reset` removes publication records together with all Structure review state and starts a fresh
idempotency boundary.
Retain only removed Node and Edge IDs in small tombstone tables so a later whole-value update cannot
reuse a stable identity for another claim. This does not retain prior graph values or expose history.

Render Structure as a first-class document tab beside Walkthrough and code. The production base map is
a deterministic behavior projection with direct node drag, pan, zoom, fit, and focus controls. Factual,
unambiguous directed relations starting at the authored entrypoint form left-to-right ranks, while
branches use vertical whitespace and topology-derived ordering. Reciprocal, undirected, parallel-count,
and self relations do not force an axis. This direction bias is a viewer projection of source-established
relation direction, not producer-authored coordinates, temporal order, importance, or a prescribed
reading path. Labels, kinds, descriptions, paths, and inferred semantics do not position content; stable
IDs only break otherwise symmetric choices.

Distinguish canonical and session layout explicitly. The canonical layout is a pure projection of the
current graph facts and entrypoint used for a new session and Reset. Session layout begins there, keeps manual positions for
retained stable IDs across navigation and whole-value updates, and places new Nodes around retained
neighbors without an axis bias. Filtering never reflows Nodes. A new session renders All but centers
the behavior entrypoint vertically at a readable 100% scale and places it near 25% of the canvas width
to leave room for the direction-biased map instead of compressing the whole graph. Reset restores only
canonical Node positions and keeps the reviewer's camera. The
1-hop / 2-hop / All actions filter the visible graph without moving the camera, so even a high-degree
neighborhood is not compressed into an unreadable overview. Only the explicit Fit action compresses
the visible graph. Poll updates preserve the camera. No coordinates enter SQLite or the Agent protocol.

Keep the spike's reading aids that do not expand the artifact contract: curved perimeter-to-perimeter
edges with visible arrowheads, stable lanes for parallel and reciprocal relations, curve-adjacent edge
labels, relation selection that highlights the corresponding line and endpoints, separate Node source
identity and source action placement, non-ellipsized identifiers, a minimap, and visible
focus/count/zoom state. Relation source actions live beside their labels; one anchor opens directly and
multiple anchors use a compact local chooser instead of taking graph width with a persistent inspector.
Keep Structure-specific chrome subordinate to the map: title and exact source use one compact row,
scope remains available from a non-modal popover, and the single-row reading controls float over the
canvas instead of permanently consuming its height. Narrow panes scroll that control row horizontally
rather than wrapping it into multiple rows.
Zoom scales the same
Node cards and relation labels without hiding description or source identity; the minimap and explicit
Fit action provide optional overview without changing the information contract. These are renderer
behavior over the production Node, Edge, source anchor, and change-file data; none become producer hints
or persisted graph semantics.

The canvas consumes trackpad input with a non-passive native listener: plain wheel movement pans,
pinch-style Ctrl/Meta wheel input zooms around the pointer, and neither chains into the containing page
or browser zoom while the gesture remains over the map. Trackpad pinch (`ctrlKey`) uses a higher
sensitivity than explicit Cmd+wheel so small finger movement remains responsive without making mouse
wheel zoom abrupt.

Use 1-hop, 2-hop, and All neighborhoods. 1-hop and 2-hop require a focus; All always shows every Node
and Edge. While a Node is focused, canvas labels stay local to its incident relations even in All; the
complete labels are available by clearing focus. This is label disclosure, never relation collapse.
`originNodeId` seeds the canonical behavior projection and is visually retained as the behavior origin.
A new human reading session begins focused there, but reviewer focus is separate session state; a
producer update never reflows retained positions or transfers focus to another
Node. The human can clear focus explicitly. Do not automatically
collapse relations: lexical ID ordering is content-neutral but still
makes producer naming determine what a reviewer notices. Keep the MVP bounded to 50 Nodes and 200
Edges, and split a subject instead of treating a large dense graph as a renderer problem.
Split when another independently triggered behavior introduces a different origin, not merely when a
Node count threshold is reached. This is the producer stopping condition that prevents Structure from
expanding into a static subsystem inventory.

Retain the spike's small controlled notation vocabulary (`plain`, `class`, `database`, `interface`,
`component`, `external`, and `concept`) as an optional producer-selected scanning aid. Notation affects
only Node rendering; it does not affect layout, relation semantics, or identity, and the viewer never
infers it from the open-ended factual `kind` badge. Existing values without notation render as `plain`.
Do not add comments, groups, AI inference, semantic graph extraction, durable coordinates, or reverse
source lookup.

### Alternatives considered

- Promote the Phase 0 temporary renderer and fixture format: rejected because it had no production
  lifecycle, persistence, transport, exact-source validation, or stable update contract.
- Express Structure as Mermaid inside Walkthrough: rejected because a Walkthrough is a path and its
  diagram belongs to prose, while Structure is an independently explorable relationship space.
- Introduce a generic Artifact table and viewer dispatch: rejected because there is only one new domain
  with distinct invariants and no demonstrated shared abstraction.
- Add a graph layout dependency immediately: rejected because the bounded Phase 1 interaction needs are
  met by the smaller behavior-oriented layout; a dependency can be reconsidered if measured graph scale or
  quality makes it necessary.

### Trade-offs and unresolved questions

The small fixed-iteration layout is predictable and preserves context but will not optimize every dense
topology or every Edge-label crossing. It intentionally favors a stable base map and manual correction
over automatic reflow after each interaction.
Session continuity ends at reload, is independent for each pane, and Structure has no independent
revision history; Git commits remain the way to compare code history.
Producer evaluation must continue to test scope, granularity, concept-node restraint, relationship
labels, and whether explicit notation improves scanning without becoming an ontology. Grouping or a
larger-scale layout can be considered only after real use. The
initial evaluation and three generated exact-commit examples are recorded in
`docs/structure-producer-evaluation.md`.

## 2026-08-29: Resolve Walkthrough code references against the latest Pull Request head

### Problem

Walkthrough references stored one `sourceOid`, path, and line range and always opened that historical
snapshot. After new commits reached a Pull Request, the explanation remained verifiable but no longer
helped the reviewer see the corresponding current code without manually changing commits. Treating
`sourceOid` as both an anchor and the display revision also made current review and historical evidence
the same concern.

### Choice

Treat `sourceOid + path + line range` as the coordinate where the reference is guaranteed to have
existed. Resolve a clicked reference lazily and directly from that anchor to the saved Pull Request's
latest head. Follow a rename only when the direct Git comparison detects it. Keep line coordinates when
the complete source and destination documents are identical; otherwise map a range only when every
selected line survives unchanged and contiguously and the selected range is unique in both source and
destination. Prefer the original path while it still exists. If it disappeared, use one
copy-aware direct Git comparison and follow a successor only when exactly one rename/copy candidate
originates from the anchor path. Open the latest target when that succeeds. Otherwise open the anchor
snapshot, identify it as reference-time code, state neutrally that the current location could not be
resolved with confidence, and offer a line-unanchored latest-file action when the same or renamed file is
available. That action uses the global Diff comparison only when its selected end is the target latest
head; a historical selection opens the exact latest snapshot instead.

Do not inspect intermediate commits or search for a latest-valid revision. Keep Full versus Diff and
stacked versus split as user display settings. Full shows the resolved latest snapshot. For a latest
outcome, Diff remains the globally selected review comparison instead of silently substituting the
latest commit's first-parent comparison, but only when that global comparison ends at the resolved
latest head. A historical global range cannot safely use a path or line mapped at latest, so that pane
shows the resolved latest full text and explains why. An anchor fallback keeps its explicit source
comparison. Keep the result and a canonical fingerprint of `sourceOid + path + line range` in
browser-session state only. Do not add database columns, reference versions, resolved OIDs, or latest
flags. If the Pull Request head advances or the stable Walkthrough ID now exposes a different reference
fingerprint, identify the open resolution as stale and offer an explicit re-resolution action rather
than silently changing a document under review. While stale, retain the factual anchor snapshot
currently displayed, but suppress cached fallback claims and latest-file actions.

### Trade-offs

- Normal review navigation reaches current code while the anchor still guarantees a truthful fallback.
- Conservative mapping intentionally falls back for edited or ambiguous code instead of guessing.
- A direct source-to-head comparison keeps click cost independent of Pull Request commit count, but a
  fallback can be older than an intermediate commit where the range still happened to exist.
- Re-resolution is user-triggered so an explicit GitHub refresh does not unexpectedly replace an open
  document or line position; until then the stale resolved head is visibly identified.
- The latest-file action preserves access after a changed range, but deliberately makes no line-location
  promise.

## 2026-08-28: Own one browser-managed runtime per database

### Problem

The detached viewer model returned the terminal promptly, but every ordinary `rvw open` created a new
Runtime, SQLite connection, HTTP listener, and worker even when the same database already had a healthy
viewer. The database-derived Agent socket elected only a transport owner; followers remained complete
viewer processes. Concurrent starts could therefore create redundant servers before socket ownership
was known, and long-running usage accumulated unnecessary process and database contention.

### Choice

Use the database-derived Agent socket as the active runtime rendezvous point. Acquire its atomic owner
lock and begin listening before constructing Runtime, opening SQLite, or binding HTTP. The winner starts
one browser-managed runtime. A later `rvw open` sends the private `viewer.open` lifecycle operation with
its reference, cwd, and requested port; the owner resolves the Pull Request and returns a URL on the same
origin. Keep this operation out of the public Agent command schemas and capabilities, while continuing to
serve public Agent operations through the same application service. Advance only the internal socket
protocol version so older running viewers fail with the existing restart guidance.

A simultaneous loser does not initialize Runtime or HTTP and does not remain as a background takeover
follower. It waits for the winner's socket, delegates its open, completes the parent/browser handshake,
and exits. If the owner is draining and no longer accepts requests, the invocation repeats ownership
election until either it delegates to a healthy owner or wins the lock after the old Runtime fully closes.
After a crash, a new invocation may recover only a dead-PID owner lock and the exact stale socket inode.
Different database paths retain different socket identities and can run independently.

Keep ownership for the complete Runtime lifetime. Shutdown stops accepting Agent requests first, then
drains HTTP, closes Runtime/SQLite, removes the socket, and releases the owner lock last. Listener state
and ownership state are separate so a new starter cannot construct a Runtime while the old one drains.

Keep ViewerLifecycle as the runtime lifetime authority: every browser document, including the index, has
an ephemeral lease, and the runtime exits after the final tab's grace period. Each `viewer.open` first
creates an operation reservation without a startup deadline while Pull Request resolution is in flight.
After resolution it becomes a bounded startup reservation; the first heartbeat transfers it to the new
browser document, while an unused startup reservation expires. This remains a transient
browser-owned process, not a login daemon or persistent service. `--foreground` is an explicit
terminal-attached owner and conflicts with an existing runtime. `--no-open` suppresses browser launch
only, reusing an active runtime or starting a signal-managed one. When reusing a browser-managed runtime,
its CLI holds and heartbeats the reserved lease until Ctrl+C. A nonzero `--port` must match an active runtime
or return a conflict.

This supersedes the per-viewer-worker and no-cross-session-registry parts of the 2026-08-13 terminal
return decision, and the viewer-follower takeover behavior in the 2026-08-13 Agent socket decision. Its
fail-closed transport, lock safety, and stale inode rules remain unchanged.

### Trade-offs

- Repeated opens share process and SQLite state while still allowing any number of tabs and Pull Requests.
- The socket now coordinates process lifecycle as well as Agent transport, but the lifecycle operation
  stays private and database-local.
- A Closed/Merged tab does not keep historical processes alive; only current browser leases do.
- Foreground diagnostics cannot silently attach to an existing background process, so users must stop the
  owner before requesting terminal ownership or another explicit port.
- The runtime is still intentionally absent when no viewer tabs or signal-managed command own it.
- A slow Pull Request lookup can keep the runtime alive for the operation, but its GitHub and socket layers
  retain their existing timeouts and a completed lookup still has only the bounded browser startup window.

## 2026-08-28: Keep Pull Request CI on the fast Linux path

### Problem

The ordinary CI workflow waited for macOS, Linux, and Windows package-smoke jobs on every Pull
Request. Recent successful runs showed that the Linux quality, unit, and E2E gate completed in about
three minutes, while a Windows runner occasionally spent several additional minutes in runner setup
and checkout before the package smoke itself began. Repeated pushes could also leave superseded runs
executing.

### Choice

Run the Linux package smoke on every Pull Request and keep the macOS, Linux, and Windows matrix on
every push to `main`. The manually dispatched release workflow continues to run the complete release
gate before staging a package. Cancel an older in-progress ordinary CI run when a newer commit for the
same Pull Request or branch arrives.

Use only standard GitHub-hosted runners. Do not add a paid larger runner, external cache, or artifact
storage dependency.

### Trade-offs

- Pull Requests receive their normal result when the Linux test and package gates finish instead of
  waiting for variable Windows or macOS startup latency.
- A platform-specific package regression can reach `main`, where the full matrix still blocks a green
  main build; the release workflow independently reruns all required gates before staging.
- Superseded runs stop consuming runner capacity, but their partial results are intentionally replaced
  by the newest commit's run.

## 2026-08-28: Cache GitHub Pull Request status separately from local review availability

### Problem

The workspace index could not distinguish Open, Draft, Closed, and Merged Pull Requests. GitHub already
returned `state` and `isDraft`, but rvw discarded both before persistence and rejected every refresh once
a saved Pull Request became Closed or Merged. Looking up every row while rendering the index would break
its offline and bounded-read guarantees.

### Choice

Cache nullable `github_state` and `github_is_draft` columns on each successful synchronization and expose
them through the SQLite summary read model. Keep GitHub's two-field meaning: Draft is `OPEN` plus
`isDraft`, while Closed and Merged are values of `state`. Derive one display badge with Merged/Closed
taking precedence over Draft/Open.

Continue accepting only Open or Draft Pull Requests for a new registration. Once a Pull Request is saved,
allow refresh, sync, live inspection, and reset to read Closed or Merged metadata so the cache can advance
without making the review workspace unavailable. The index never performs a GitHub lookup. Its default
filter hides only rows whose cached state is explicitly Closed or Merged; legacy rows with no cached state
remain visible without a badge until a normal synchronization fills both nullable columns.

### Trade-offs

- Status remains available offline but represents the last successful synchronization, not guaranteed live
  GitHub state.
- Legacy rows omit the badge until a normal synchronization fills both nullable columns, but remain visible
  under the default Closed / Merged filter.
- Closed and Merged Pull Requests remain readable from cached Git objects and review data.
- Keeping `state` and `isDraft` separate avoids inventing a GitHub state that its API does not provide.
- The filter value is ephemeral UI state rather than URL history state. Back/Forward still restores the
  paginated offset, but restoring an earlier filter value is deferred to a separate navigation change.

## 2026-08-28: Use a SQLite-only workspace index for saved Pull Requests

### Problem

Opening the viewer without a `pullRequestId` produced a fatal state even though rvw stores Pull Requests
in one user-global database. Returning to a recent review required knowing its URL or invoking the CLI
again. Reusing the full Pull Request view would read commit history from every repository and make the
index depend on available Git objects.

### Choice

Use the parameterless viewer URL as a paginated workspace index. Read one page of PR metadata and then
aggregate comment and Walkthrough counts for only those rows entirely from SQLite, ordered by cached GitHub `updatedAt` with
a persistent-ID tie-breaker. Cache GitHub `createdAt` in a nullable migrated column; do not substitute
rvw's local registration timestamp for legacy rows and do not backfill the index with GitHub requests.

Keep routing dependency-free. The React root selects the index or existing review screen from the URL,
and uses the History API for pagination, row selection, and the return link. The current list offset stays
in the URL so Back, Forward, reload, and modifier-click preserve the selected page. A popstate traversal
back into a review restores the retained reading destination, while a fresh row selection starts the normal
initial workspace. Flush the current reading position before returning to the index, and keep the browser
close guard at the root so a draft retained across that transition cannot be discarded without warning.
Keep the viewer heartbeat above both screens so an index-only tab continues owning the browser-managed worker.

### Trade-offs

- The index remains available offline and does not perform per-PR Git or GitHub work.
- Offset pagination is simple for a local database; concurrent synchronization can move rows between
  pages because GitHub update time is the intended ordering key.
- Legacy rows show an unknown creation time until their next explicit synchronization.
- Navigation state remains ephemeral and URL-based without adding a routing framework.

## 2026-08-21: Parallelize investigate-only leases within one Pull Request

### Problem

The watch task serialized every lease for a Pull Request until completion. That protected code writes,
but also delayed later read-only investigations even when worker capacity was available. Investigation
workers never modify the repository, and batch-scoped status posts already give concurrent replies
independent edit targets.

### Choice

When the task's immutable policy is `investigate-and-reply`, allow a newly arrived event to form and
claim a second batch while another lease for the same Pull Request is active. Keep the driver's
`max-in-flight` worker-capacity bound, but do not reduce it because leases share a Pull Request or
repository. Target eight reserved workers and `max-in-flight=8` when the runtime can guarantee that
capacity; otherwise use the largest guaranteed positive capacity, falling back to one only when
parallel capacity cannot be guaranteed. Reject repository write reservations under this read-only
policy.

When the task policy permits `fix-and-push`, retain one active lease per Pull Request and the unique
head-repository write reservation across Pull Requests. This keeps potentially overlapping code work
serialized without imposing that restriction on tasks that cannot write code.

### Trade-offs

- Later review feedback can be acknowledged, investigated, and answered without waiting for an older
  read-only investigation.
- Two investigations may finish out of order, but each updates only its own batch status post and reads
  the thread again before the final edit.
- A fix-enabled task remains conservative even for an individual lease that ultimately falls back to
  investigation because author and live-head classification happens after acknowledgement.

## 2026-08-21: Proxy only modern GitHub attachments and render repository images separately

### Problem

PR Markdown is untrusted input. Letting its image URLs load directly would disclose browser network
activity and turn rvw into an arbitrary external-image client; proxying arbitrary URLs would add an
SSRF and credential-forwarding boundary. Private GitHub attachments need authentication, while their
modern URLs have no file extension. Repository images have a different problem: they are intentionally
classified as binary by the UTF-8 document reader, so sending them through the text or diff API makes
them unavailable and encourages weakening the existing binary boundary.

### Choice

Allow only canonical `https://github.com/user-attachments/assets/<uuid>` URLs in PR Markdown. Validate
the exact scheme, hostname, empty credentials/port/query/fragment, and complete UUID path in shared
browser-safe code, then rewrite the source to a PR-scoped localhost endpoint. Revalidate server-side
and in the GitHub client before invoking `gh api` with an argument array. Let GitHub CLI own existing
authentication and redirect behavior; never extract a token or construct an authorization header.
Reject cross-site Fetch Metadata (and require a matching Origin when present), bound the binary process at
30 seconds, 10 MiB stdout, and 64 KiB stderr, and map failures without returning the private URL or stderr.

Detect PNG, JPEG, GIF, WebP, and AVIF from complete binary signatures. Accept SVG only when fatal UTF-8
decoding and the optional BOM/whitespace/XML declaration plus safe leading comments lead directly to an
`svg` root. Serve detected images with `nosniff`, same-origin CORP, private immutable caching, and the
existing sandbox CSP for SVG. Keep legacy GitHub image hosts and every other external source as
placeholders until a separately verified safe fetch contract exists.

Treat supported repository image extensions as a dedicated viewer path. Fetch the existing 5 MiB
exact-commit asset endpoint, use a HEAD check to distinguish too-large/unsupported states before the
browser loads the exact URL, and never call the text document or diff endpoint. Full view uses only the
active path to select the image viewer. Changes view constructs both old/new refs even when one side is
not a supported image, then renders a simple two-column Split with explicit empty sides. This preserves
the correct new-side target for image-to-text renames and the old-side target for deletions. Attach only
file-level comments and preserve exact old/new comment placement.

### Trade-offs

- A repository image does one local metadata HEAD followed by its image GET; this avoids buffering a
  blob in application JavaScript and keeps the displayed `src` immutable and inspectable.
- GitHub attachments are not persisted, so an offline viewer can still read cached PR text but cannot
  newly load an uncached private attachment.
- Legacy `user-images` and `private-user-images` URLs, extensionless repository images, image zoom/pan,
  pixel diffs, and image-coordinate comments remain unsupported.
- SVG is displayed only as an image response under the sandbox policy and is never inserted as inline HTML.

## 2026-08-21: Delegate every acknowledged watch batch immediately

### Problem

The watch Skill allowed the parent task to investigate a small `investigate-and-reply` batch directly.
That work kept the batch lease in flight in the same task that owned intake. Because task state permits
only one in-flight batch per PR, later events for that PR remained durable but ineligible, and could
wait indefinitely for another event or driver reconnect even after the first lease was released.

### Choice

Limit the parent watch task to intake, dispatch, durable state, final status-post edits, and lease
release. Delegate every acknowledged lease, including one-comment and no-code batches, to exactly one
fresh subagent in the same parent scheduling turn. Perform no investigation, mode classification, or
live-head lookup before dispatch. If a subagent cannot accept the lease promptly, fail it retryably;
never substitute parent execution. This supersedes the small-batch parent-processing exception in the
2026-08-20 watch-task decision.

Keep one lease per subagent and collect the final result only through an atomically written absolute
JSON path. Reserve subagent capacity before intake and pass that number as the driver's in-flight
limit. Have the driver poll task state and claim only below that limit. Its pump automatically claims
same-PR follow-ups after lease release and retryable batches after `nextAttemptAt`, without a new watch
event or reconnect. Preserve the process-owner lock so only one pump controls a task database.

### Trade-offs

- Intake stays responsive and an acknowledged lease never competes with parent-side investigation.
- Even trivial batches pay subagent startup and file-handoff cost.
- The parent must preserve the capacity declared to the driver; uncertain runtimes use a conservative
  limit of one.
- The driver performs a small read-only task-state poll about four times per second while auto-ack is
  enabled.
- A temporary lack of subagent capacity becomes a visible retry instead of silently delaying work or
  changing execution ownership.

## 2026-08-21: Use deterministic pane destinations and per-pane document identity

### Problem

The two-pane workspace treated a document path as globally unique, so opening a reference in the
opposite pane moved the existing tab instead of opening a second reading position. In particular, a
reviewer reading a file in the left pane could not Cmd/Ctrl+click a code reference in a comment and
inspect another range of that same file in the right pane while preserving the original context.
The focused-pane and opposite-pane rules also made a file-opening action depend on UI state the
reviewer had to remember, so the same click could replace a different reading surface each time.

### Choice

Keep path-based document identity, but enforce uniqueness within each pane instead of across the whole
workspace. The same document may be open once in the left pane and once in the right pane; repeated
opens in one pane continue to reuse that pane's tab. Opening a document in one pane creates or updates
that destination-pane copy without removing the other pane's copy.

Give every document-opening interaction one deterministic destination: an ordinary click opens in the
left pane, while Cmd/Ctrl+click opens in the right pane. This applies to Explorer rows, search results,
Quick Open (Enter opens left), comment targets and references, repository links, and Walkthrough
references or diagram nodes. The focused or originating pane does not affect the destination. Tab
activation still uses the tab's own pane, in-document heading links stay in their current pane, and
history restores its recorded pane.

Track active tabs, scroll positions, line-navigation requests, unsent comment drafts, closing, and
history restoration by pane plus document identity. When both panes contain a document, history uses
its recorded pane. Tab move remains a move: it removes the source copy and merges with an existing
destination copy when necessary. The workspace still has at most two panes and remains ephemeral
browser state.

This supersedes both the global one-document-identity ownership rule and the focused/opposite-pane
document-opening rules in the 2026-08-09 two-pane decision.

### Trade-offs

- A reviewer can compare two locations or retained sources of the same file without losing either
  reading position.
- Duplicate-looking tab labels can appear across panes, but never twice within one pane.
- The left pane has a clear primary-reading role and the right pane a clear modifier-open role; opening
  a link normally from content in the right pane therefore navigates the left pane.
- Pane-local scroll and navigation state add a small amount of workspace bookkeeping without creating
  persistent editor groups or expanding beyond two panes.

## 2026-08-20: Consolidate review navigation into Explorer and Comments

### Problem

Four independently expanded Files, Search, Comments, and Walkthrough stacks made an ordinary monitor
feel vertically crowded. PR Markdown and Walkthroughs are review documents that participate in the
same working set as repository files, but separate top-level stacks made them look like unrelated
tools. Keeping Changed Files and All Files as peer tabs also gave a secondary file-scope choice more
visual weight than file navigation itself.

### Choice

Use two top-level sidebar stacks: Explorer and Comments. Explorer starts with compact virtual rows for
`Pull Request.md` and a collapsible Walkthrough folder, followed by file-name filtering, one
`Show unchanged files` checkbox, and the repository tree. Walkthrough rows use the same selection
language as repository files; opening one keeps its folder expanded. Keep the single-line rows compact
and expose author plus abbreviated source commit in the native title tooltip rather than a permanent
second metadata line.

Move full-text search behind an action in the Explorer header. Explorer and Search are alternate visible
views, but both remain mounted in separate scroll bodies so directory expansion, Walkthrough expansion,
search-result expansion, and each view's scroll position survive switching. `Cmd+Shift+F` /
`Ctrl+Shift+F` opens and focuses Search, and the header action returns to Explorer without changing the
global review display mode.

Comments starts collapsed. It opens only through an explicit user action or comment-target navigation;
viewport height and unresolved-count changes do not change its expansion state automatically.

This supersedes only the independent sidebar-stack placement in the 2026-08-09 full-text-search and
document-tab decisions. Search semantics, passive document navigation, comment behavior, document tabs,
and the maximum-two-pane workspace remain unchanged.

### Trade-offs

- File navigation and full-text results are no longer visible simultaneously, but switching preserves
  both views' transient state.
- Review documents become easier to reach without consuming additional stack headers, while their
  provenance moves from a persistent second line to a tooltip.
- Comments no longer reveal themselves merely because unresolved data arrives; their count remains
  visible in the collapsed header.

## 2026-08-19: Make browser history a focused reading trail

### Problem

The document workspace keeps multiple temporary tabs and up to two panes, but every navigation was
held only in React state. A reviewer following a search result, comment, Markdown link, or Walkthrough
reference therefore could not use the browser's Back action to return to the code or explanation they
had been reading. Serializing the whole workspace into each browser entry would make Back behave like
layout undo: it could close useful tabs, move documents between panes, and restore an obsolete commit
range even though review scope is intentionally independent from document navigation.

### Choice

Treat same-page browser history as a chronological trail of the focused pane's reading destination.
Each versioned entry contains the Pull Request, active document, pane hint, line range or pane-local
scroll position. Explicit document activation, line navigation, and in-document Markdown heading
navigation push an entry. A line jump remains a semantic line locator while it is still anchored at the
applied position; once the reviewer scrolls away, the same entry becomes the actual pane scroll position.
Presentation changes, transient comment hover/focus, tab closing or movement, review-scope controls,
and automatic data refresh do not add entries.

Back and Forward activate only the recorded reading destination. If its document remains open, its
current pane ownership wins; otherwise it reopens in the recorded pane. The other pane, open-tab set,
pane sizing, and current global commit range and display controls remain untouched. Repository paths
without an exact source continue to follow the current selected commit, while exact-source and
selected-range reference policies remain part of their document target. Use manual restoration because
the reading surfaces scroll inside panes rather than the browser window. Keep the page URL limited to
the existing Pull Request route and store the ephemeral destination in namespaced, runtime-validated
`history.state`.

A full reload starts a fresh ephemeral workspace and replaces the retained current entry with that
default reading target. This preserves the established reload boundary for tab and pane placement;
Back remains the explicit action for revisiting earlier same-origin reading entries.

### Trade-offs

- Back follows the reviewer's reading order across both panes without turning browser history into a
  second workspace or review-scope model.
- A closed historical destination can reopen when explicitly revisited, but unrelated closed tabs and
  earlier pane layouts are not resurrected.
- Same-origin history entries are not independently shareable URLs. A future deep-link contract can
  project the same reading target into the URL without serializing the complete workspace.
- Raw pane scroll is less stable than a source anchor when content changes; explicit search, comment,
  reference, and Markdown heading jumps retain line locators until manual reading continues, after which
  ordinary reading falls back to the captured scroll.

## 2026-08-21: Give each comment-watch batch its own acknowledgement post

### Problem

The initial watch lifecycle stored one acknowledgement post per comment URI. When a reviewer replied
again after an Agent had completed an answer, the new batch edited that earlier answer back to
`🔎 確認中です…`. This erased useful conversation history and made the old answer appear to belong to
the new request until processing finished.

### Choice

Scope the acknowledgement idempotency key and status post ID to one batch operation for one comment
URI. Retries of that batch retain and restore the same acknowledgement, but a later batch triggered by
another reply creates a new acknowledgement. Completion and terminal failure edit only the current
batch's post, leaving every earlier final answer intact. Migrate an unfinished legacy thread-scoped
mapping into its active batch so restart safety is preserved across the change.

This supersedes only the per-thread status-post reuse in the 2026-08-20 comment-watch decision. Cursor,
batching, suppression, authorization, and one final edit per claimed operation remain unchanged.

### Trade-offs

- A long conversation now keeps one Agent outcome per interaction instead of collapsing all outcomes
  into one post.
- Threads accumulate more replies, but each pending marker and answer has an unambiguous place in the
  conversation.
- Task databases need a local schema migration, while the rvw comment protocol itself is unchanged.

## 2026-08-21: Preserve reply drafts across synchronized comment redraws

### Problem

The viewer polls a database-wide change sequence so an Agent reply appears without a page reload. In
Markdown Preview, refreshing one comment rebuilds the mapped Markdown subtree and can remount another
inline thread. A human typing in that other thread then lost the unsent reply and focus even though the
underlying comment had not changed.

### Choice

Keep thread reply drafts in a Pull Request-scoped in-memory external store, keyed separately for inline
and sidebar surfaces. Treat the body and focused state as one snapshot so a remounted thread restores
both. Use the existing review-draft revision boundary to reject stale writes after reset. Successful
submission, local thread deletion, and review reset clear the applicable draft; page reload remains the
durability boundary.

### Trade-offs

- Agent and other external comment updates no longer interrupt an in-progress human reply.
- Inline and sidebar composers stay independent, while the same inline thread can survive Preview,
  source, and document remounts.
- A small application-memory subscription is required, but no draft enters SQLite or the comment
  protocol.

## 2026-08-20: Let an external Agent task watch new rvw comment posts with a task-owned cursor

### Problem

The comment CLI supports explicit discovery and handling, but a long-lived Agent task cannot learn
about new root comments or replies without repeatedly listing every saved Pull Request. Offset-based
thread lists are not a durable event boundary, edits reorder threads, and retrying a reply after an
uncertain transport result can create duplicates. The watcher must cover all saved PRs while keeping
the existing boundary that rvw neither starts nor manages Codex or Claude sessions. It must also keep
write permission for another author's PR strictly narrower than permission for the authenticated
user's own PR.

### Choice

Add an append-only `comment_post_events` sequence for newly created root posts and replies. Migration
does not backfill existing posts, so a cursorless `rvw comment watch --json-seq` anchors at the current
position and intentionally skips existing unresolved comments. A database-scoped opaque cursor allows
replay after restart. Event rows retain only post/comment/PR identifiers and survive comment deletion;
watch marks a missing post as deleted instead of losing the sequence. The command polls every 10
seconds by default and uses RFC 7464 framing because a persistent stream cannot satisfy the ordinary
one-JSON-value stdout contract.

The external Agent task owns its cursor, pending queue, retry state, and created post IDs in a separate
task database managed by the bundled Skill's deterministic state script. Ingesting an event and
advancing its cursor is one transaction. Batch leases preserve idempotency keys across restart. After
a claim and initial thread read, create `🔎 確認中です…` immediately as one normal idempotent reply per
comment URI, record that status post ID, and suppress its own event in one task-state transaction.
Reuse the same status post for later replies in that thread. Completion or terminal failure replaces
its body instead of adding another reply. Separate tasks use separate state databases; rvw does not
impose a database-global consumer lock or store Agent execution state.

Bundle deterministic orchestration around that state machine: one aggregate preflight, one driver
that derives its cursor and ingests RFC 7464 frames, one pending-transition waiter, and one auto-ack
command that performs claim, thread reads, idempotent reply/edit, and state acknowledgement. The
driver's normal auto-ack mode keeps the human-visible marker off the LLM control path. It reconnects
from the committed cursor with bounded backoff and uses distinct exit codes for watch, framing,
ingestion, and acknowledgement failures. An auto-ack claim can reserve the verified head repository
later, preserving the existing single-writer rule without delaying the marker for live GitHub checks.

The 2026-08-21 mandatory-delegation decision supersedes the original exception that allowed the parent
to investigate a focused batch of one or two comments directly. For every delegated batch, make an
absolute, atomically replaced JSON file the result channel; an idle or completion notification is only
a readiness signal. This prevents Agent-harness message relay from becoming part of the durable
workflow.

Cache the latest GitHub PR author login and head repository owner/name, and expose them in comment
context. Watch events remain minimal triggers that require a fresh comment read. The watcher
task may receive explicit startup authorization for the predicate "live PR author equals the recorded
authenticated GitHub login". Matching PRs may use `fix-and-push`; every non-matching, missing, or
conflicting identity is `investigate-and-reply`, with code and GitHub writes forbidden. A live author
and current authenticated login check is required immediately before a write. A write also requires
an exact live head repository, branch, and OID match so a fork PR cannot target the base repository by
mistake. rvw does not enforce this Agent policy or perform Git writes; the bundled Skill does.

Add optional per-reply idempotency keys to standalone replies and sync updates. A durable ledger stores
the key hash, caller-payload hash, and result post ID independently of the deletable post. The sync
fingerprint excludes its derived current head OID, so the same caller input still finds the original
reply after a concurrent head advance. Reuse for another caller payload fails; retry after result
deletion reports a permanent deleted-result error instead of recreating it. Edits, deletes, and
resolve/reopen changes do not create watch events. Add an exact post-replacement `comment.edit`
capability so the task can safely retry an uncertain edit and optionally update the related commit.
Keep protocol version 2 because both `comment.watch` and `comment.edit` are additive commands.

### Trade-offs

- The event log grows with created posts and has no Phase 2 retention policy; local comment volume is
  expected to be modest, and premature compaction would complicate cursor guarantees.
- A task that loses its separate task database cannot reconstruct skipped startup work automatically.
  This is deliberate: Agent execution state does not enter the rvw product database.
- PR author cache is null until an old saved PR is synchronized again. The policy fails closed and can
  use the live comment read before considering a write.
- Multiple independent tasks can consume the same rvw event log. A single task database serializes
  same-PR claims and repository writers when fixes are permitted; the newer investigate-only decision
  allows read-only claims to overlap. Users should not intentionally start competing automation tasks
  with overlapping responsibility.
- Replacing the status post keeps a thread quiet but rvw does not retain the acknowledgement or an
  earlier Agent outcome as post history; the current result and Git commits remain the intended record.
- RFC 7464 requires a stream-aware consumer; ordinary CLI commands retain their single JSON response.

## 2026-08-17: Use an annotated initial release tag without fabricating a signing identity

### Problem

The first npm release needs an immutable Git tag on the reviewed `main` commit, but the maintainer
machine has no configured GPG or SSH signing identity. npm does not require a signed Git tag, and
creating an automation-only signing key during release would not prove the maintainer identity that a
signature is meant to establish.

### Choice

Create `v0.1.0` as an annotated tag on the exact remote `main` commit. Keep the existing fail-closed
release check that requires the tag to point at `HEAD`, requires `HEAD` to be reachable from
`origin/main`, and rejects a dirty checkout. Do not generate or store an ad hoc signing key. A future
maintainer signing setup may switch release tags from `git tag -a` to `git tag -s` without changing the
npm package contract.

### Trade-offs

- The initial Git tag records the release message and tagger but does not cryptographically attest the
  maintainer identity.
- Reviewed GitHub history, the exact-tag release checks, npm account 2FA, and the one-time interactive
  publish remain the independent controls for `0.1.0`.
- Future staged releases gain npm OIDC provenance; Git tag signing remains an optional, separately
  managed maintainer control.

## 2026-08-17: Publish a scoped package through reviewed staged releases

### Problem

Phase 1 intentionally kept `rvw` private while package smoke established the distribution boundary.
Moving to Phase 2 needs a package name that cannot collide with the unrelated unscoped `rvw` package,
cross-platform evidence for the installed CLI, and a release path that does not place a reusable npm
write credential in GitHub. The registry also requires a package to exist before either a Trusted
Publisher relationship or staged publishing can be configured, so an OIDC-only first publication is
not possible.

### Choice

Use the available `@a9n-shoji/rvw` package name, with control of the matching npm user or organization
scope as an external gate before the first publish. Include CHANGELOG and SECURITY alongside the
existing release contents, and run package smoke on macOS, Linux, and Windows.

Pin npm 11.19.0 as a development release tool. Keep ordinary CI read-only. A separate, manually
dispatched `publish.yml` checks out an explicit stable version tag, requires approval through the
`npm-production` GitHub Environment, verifies the package name/version/tag/CHANGELOG contract, runs all
gates, retains the exact package-smoke tarball, and sends that tarball through OIDC to `npm stage
publish`. Configure the npm trust relationship with stage-only permission; a maintainer inspects and
approves the staged artifact with 2FA.

Bootstrap only `0.1.0` by publishing the same smoke-tested tarball interactively with 2FA from a clean
tag checkout. Do not create a long-lived automation token. Immediately configure the stage-only
Trusted Publisher and disallow traditional publish tokens. Document the exact operator sequence and
forward-fix policy in `docs/releasing.md`.

### Trade-offs

- The first release lacks OIDC provenance because npm cannot trust a package before it exists. A
  temporary CI publish token would add provenance but would weaken the no-reusable-write-secret
  boundary during the most sensitive release.
- Manual workflow dispatch and staged approval add two deliberate human actions to each release.
- Stable releases are supported by the initial workflow; prereleases need an explicit future decision
  about their dist-tag instead of silently moving `latest`.
- The scoped package installs as `@a9n-shoji/rvw`, while its executable remains the short `rvw` command.

## 2026-08-18: Let an authorized Agent create ordinary rvw comment threads

### Problem

The Agent comment protocol could discover, read, reply to, resolve, and reopen existing feedback, but
only the browser could create a root thread. An Agent explicitly asked to review a committed snapshot
therefore had no durable way to record a newly discovered concern in the same rvw reading context. A
Walkthrough was not an appropriate substitute: it is an implementation explanation, not review
feedback, and publishing one would give the finding the wrong lifecycle and presentation.

### Choice

Add the single-item `rvw comment create --stdin --json` command and advertise the additive
`comment.create` capability without advancing protocol version 2. The command resolves a registered
Pull Request, accepts the existing PR, PR-Markdown, exact repository document, or Walkthrough target
shapes, and delegates to the same application-level validation used by browser comment creation.

An Agent-created comment is an ordinary unresolved thread with an optional accurate `authorLabel`.
It has no Agent-only state, priority, category, automatic resolution, or hidden session link. Creation
is passive with respect to the viewer and is not batched. The bundled Skill permits it only when the
user explicitly asks the Agent to record review findings. Because creation is not idempotent, an
uncertain outcome must be checked through `comment list` before retrying.

### Trade-offs

- Findings from an authorized Agent can enter the same durable review loop as human findings without
  adding an in-app Agent runtime or chat surface.
- The display label communicates authorship but is not an authenticated identity; rvw continues to
  rely on the local caller's authorization boundary.
- Single-item creation is more verbose for large reviews, but it avoids a partial-success batch
  contract and makes every durable thread intentional.
- A poor review request can still produce noisy comments. Skill instructions constrain when to
  create them, while the data model deliberately does not classify or suppress Agent feedback.

## 2026-08-13: Anchor ranges beginning at the first PR commit to the comparison base

### Problem

The Web viewer received the synchronized comparison-base OID but discarded it when deriving the old
side of a commit range. It always used the first parent of the earliest selected commit. After a feature
branch merges the current base branch, `git merge-base` advances to the merged base tip and
`comparisonBase..head` starts with the merge commit. The merge commit's first parent is still the older
feature tip, so using it makes a PR-wide diff show the base-branch changes while omitting feature changes
that predate the merge. The result can be much larger than GitHub's PR diff and answer a different
question.

An intermediate merge commit initially appears to have the same problem. However, a merge of history
reachable from the current base necessarily advances the comparison base to at least that merged base
commit, placing the merge at the beginning of the current PR commit list or before it. A merge that
remains in the middle therefore brings in history absent from the current synchronized base; hiding that
side would incorrectly remove changes that are part of the PR.

### Alternatives

- Continue using the earliest selected commit's first parent for every range.
- Use the second parent of every merge commit as the old side.
- Use the synchronized comparison base when selection starts at the first current PR commit, and retain
  first-parent semantics for later range starts.

### Choice

When the earliest selected commit is `commits[0]`, the viewer uses `comparisonBaseOid` as the old OID.
This applies both to the PR-wide shortcut and to a shorter range that begins at the first listed commit.
For a range beginning later in the list, the viewer continues to use the earliest selected commit's
first parent, including for an intermediate merge.

Cover the boundary with a browser regression and real-Git integration histories. One history merges the
current base into the feature and verifies that base-only changes do not enter the PR-wide diff. A
diverged-current-base history leaves the old merge in the middle and verifies that its first-parent
delta remains visible.

This supersedes the unconditional first-parent conversion in the 2026-08-09 inclusive commit-range
decision; the picker and its inclusive selection model otherwise remain unchanged.

### Trade-offs

- PR-wide changed files and document diffs now match the synchronized GitHub comparison even when the
  first listed commit is a merge-back commit.
- A custom selection starting at the first listed commit uses a boundary that may not be that commit's
  first parent, but it consistently represents the beginning of the current PR history.
- Intermediate merges can still produce a large delta when they contain history absent from the current
  base. That size is intentional because those changes are part of the selected commit and current PR.

## 2026-08-11: Start public protocol compatibility at version 1

### Problem

The machine protocol advanced through several breaking revisions while rvw had one user and remained
private and unpublished. Those internal numbers reached version 9, but no npm release, public
repository consumer, installed bundled Skill, or `rvw` executable on the user's PATH depended on them.
Carrying the internal number into the first public release would make the compatibility history appear
older than the public contract it represents.

### Choice

Label the current machine contract as protocol version 1 before creating the public repository or
publishing a package. This is a compatibility-epoch reset, not a rollback to the schema that happened
to use version 1 during private development. Treat every pre-public protocol number as an unsupported
internal draft, and update the executable, bundled Skills, contract tests, and public documentation
together.

After the first public release, protocol versions increase monotonically for breaking changes and are
never reset or reused. Capabilities remain independently required so consumers reject a version that
does not provide the operations they need.

### Trade-offs

- Historical private commits and design notes can mention versions 2 through 9; they are not public
  compatibility promises.
- Any forgotten pre-public consumer would reject the new CLI until updated, but the local executable
  and both supported Skill locations were checked before this reset and contained no installed client.
- The first public package can use package version 0.1.0 and protocol version 1 without implying that
  package and protocol versions advance together.

## 2026-08-11: Bundle npm runtime dependencies into the CLI artifact

### Problem

Switching maintainers and CI to pnpm protects the development install, but the published package still
declared a runtime dependency tree. Every `npm install --global` would independently resolve and fetch
that tree under npm's lifecycle-script and release-selection behavior, so the distributed CLI did not
inherit the reviewed pnpm lockfile or its supply-chain policies.

### Choice

Bundle every non-Node runtime module into `dist/cli.mjs`. Fail the build if esbuild leaves any external
import other than a Node built-in. The web assets were already bundled, so move all direct packages to
`devDependencies` and publish no runtime `dependencies`. Generate separate CLI and web third-party
notices from their actual module graphs.

Strengthen package smoke to create the tarball with `pnpm pack`, install that exact local artifact with
`npm install --global --offline` using an empty cache and temporary prefix, verify that the installed
package has no nested runtime dependency tree, and run `rvw doctor` from the global binary.

### Trade-offs

- The tarball and source map grow because CLI dependencies are embedded, but installation no longer
  resolves mutable runtime packages.
- A dependency security fix requires rebuilding and releasing rvw; consumers cannot receive a patched
  transitive dependency without an rvw release.
- Native dependencies would need a separate cross-platform artifact decision. The current runtime graph
  is JavaScript-only, and the build gate prevents silently externalizing a future package.

## 2026-08-11: Use pnpm with fail-closed dependency installation

### Problem

The development and CI dependency install trusted every dependency lifecycle script by default. A
compromised direct or transitive package could therefore execute code immediately during install, and
the repository had no policy for newly published versions, trust-evidence downgrade, exotic transitive
sources, or a lockfile proposed under weaker settings. Those defaults are too permissive for a CLI that
will later be distributed through the public npm registry.

### Choice

Use pnpm 11 as the development package manager, pinned with an exact version and registry integrity in
`package.json`. Commit `pnpm-lock.yaml` and keep the single root package; `pnpm-workspace.yaml` is the
project security configuration, not a monorepo boundary.

Dependency installation fails for every unreviewed build script. Approvals are version-specific, with
only the currently required esbuild version approved initially. Resolution rejects versions published
within the last 72 hours, missing publication time, trust-evidence downgrade, and exotic transitive
sources. CI re-applies these checks to lockfile entries rather than treating a contributor-edited
lockfile as trusted. Running a project script with stale dependencies fails instead of silently
installing. The migration detected that `@pierre/theme@2.0.0`, required by the currently used
`@pierre/diffs@1.3.5` API, had lost the provenance evidence present on earlier theme releases. The
1.2.x diffs API does not contain the active-line and reveal methods used by the viewer. Keep both
versions exact and add a trust-policy exclusion for theme 2.0.0 only. The reviewed npm artifact has
registry signatures and its manifest matches theme 2.0.0 in upstream's `diffs-v1.3.5` tag; the lockfile
pins its integrity. A future version remains blocked unless it restores trust evidence or receives its
own reviewed exception.

Create the release-shaped tarball with `pnpm pack`, then install that exact artifact with
`npm install --global` into a temporary empty prefix and run `rvw doctor` from the installed binary.
Keep the npm CLI for that consumer-facing install and the future OIDC trusted-publishing job. Pin every
GitHub Action to a full commit SHA. The separate distribution decision will determine whether runtime
dependencies can be bundled so package consumers do not resolve an independent dependency tree during
install.

### Trade-offs

- A legitimate release can be selected only after the waiting period; an urgent exact-version
  exception requires an intentional reviewed change.
- Adding or updating a package with a build script fails until its exact version is reviewed and
  approved.
- pnpm's stricter dependency layout can reveal undeclared dependency access that npm hoisting had
  hidden; the full test and package-smoke suites are the compatibility gate.
- Contributors need the pinned pnpm major. The committed package-manager metadata and CI bootstrap keep
  its version deterministic.
- pnpm secures maintainer and CI installation, but does not by itself secure the dependency tree
  installed by an npm consumer; bundling and trusted publishing remain separate controls.

## 2026-08-11: Map rendered Markdown selection to source-line comments

### Problem

Repository Markdown and Walkthroughs are primarily read in rendered form, but line comments were only
available in source/code views and Walkthrough feedback could only target the whole document. Persisting
browser ranges, DOM paths, or Mermaid SVG elements would make anchors depend on renderer output. Requiring
stable block IDs in authored Markdown would avoid that dependency, but would also impose a new document
syntax and would not match the existing PR-body policy for mutable, revisionless text.

### Choice

Use Markdown parser source positions as a one-way mapping from native browser text selection to an
inclusive source-line range. Decorate rendered leaf text with its source line, keep native selection and
copy behavior, and show a nearby comment action after selection. Store only the normal document identity
and source range; never store a DOM path, visual line, browser range, generated HTML, or SVG node.

For immutable repository Markdown, the target remains the exact Git document and source lines. For the
latest PR body and mutable Walkthrough body, store a normalized document hash and the exact quoted lines.
When the hash changes, re-anchor only if those quoted lines occur exactly once as a contiguous range in
the current document; otherwise report Outdated and retain the original quote. Whole-document comments
continue to target the stable document identity and never become Outdated. A Mermaid comment targets the
entire original fenced code block, not a node or the generated SVG.

This supersedes the whole-Walkthrough-only and mandatory stable-AST-block-ID parts of the 2026-08-09
Walkthrough publication decision. Walkthroughs still have one current value and no version selector or
retained full revision; their stable ID, passive Agent boundary, exact code references, and explicit
delete authorization remain unchanged. Because Walkthrough comment targets now expose source hash,
quoted text, and nullable line fields, the strict JSON protocol advances to version 9.

### Trade-offs

- A reviewer can comment where they read without introducing renderer-specific persisted state.
- Source-line granularity can include Markdown punctuation or adjacent source content represented by one
  rendered node; the visible affordance labels the resulting source range explicitly.
- Quote matching conservatively refuses ambiguous or edited text and exposes that loss as Outdated.
- Mermaid feedback is block-level in Phase 1; node-level feedback would need a separate stable authored ID
  contract rather than generated SVG identity.
- Mutable documents retain only a bounded quote and hash, not a hidden revision history.

## 2026-08-10: Keep review scope independent from document navigation

### Problem

Walkthrough references, repository Markdown links, and code-comment targets can identify an exact
source commit, but opening them previously replaced the global commit range with that single commit.
A reviewer reading the full Pull Request could therefore lose their review scope merely by following
evidence or reopening a comment target. Those navigation paths also changed global display and tree
modes even though the controls describe the repository-wide review context, not one tab.

### Choice

Treat document navigation as passive with respect to review scope. A Walkthrough reference is resolved
against its retained exact `sourceOid + path` before changing the document workspace; repository
Markdown links and code-comment targets likewise open their exact-source document identity without
changing the selected commit range, full/diff mode, diff style, or file-tree mode. A Walkthrough source
renders its fixed snapshot in global full mode and uses the selected global comparison in diff mode, so
it remains switchable between stacked and split. Repository Markdown links and code-comment targets
instead retain exact-source full text within their pane even when the global control remains in diff
mode. When that source differs from the selected destination commit, the viewer shows both short OIDs.

If the exact document cannot be fetched or is no longer displayable, leave the current tabs and panes
untouched and show a short-lived status chip in the originating Walkthrough. Missing commits and paths
are reported as broken links; transport and unexpected failures are reported as load failures. Resolve
concurrent requests independently per target pane, and discard a delayed result if newer navigation has
already changed that pane. Publication still validates and retains every reference, so broken links are
an explicit recovery path for inconsistent or externally damaged local Git state.

### Trade-offs

- Following evidence or reopening a comment target no longer destroys the reviewer’s PR-wide or
  multi-commit context.
- Walkthrough diff mode intentionally applies the current review range as a lens over its referenced
  path; Markdown and comment navigation preserve exact historical content without moving global scope.
- Reference navigation performs one document availability read before opening the tab; full mode then
  reuses that cached exact document.
- Broken and temporarily unavailable references are distinguished in place and do not silently open a
  different commit or path.

## 2026-08-10: Return complete review context through the Agent comment CLI

### Problem

The copied-comment workflow let an Agent read a known URI, but could not discover unresolved feedback.
The read response also omitted the cached PR intent, branch metadata, rvw's conservative latest
placement, and the target source text. Consumers therefore needed extra Git/GitHub calls and could
incorrectly approximate Outdated by comparing creation and head OIDs. The bundled Skill also left the
state of a resolved thread after a reply implicit.

### Alternatives

- Keep URI-only handoff and require the user to copy every desired thread.
- Return complete repository files with every comment.
- Add discovery plus bounded, exact context while keeping source expansion explicit.

### Choice

Protocol v8 adds `comment.list`. It takes a registered PR reference, defaults to unresolved threads,
and can explicitly select resolved or all threads. Results are paginated with a default of 50 and a
maximum of 100. Each item contains a target summary, post count, a 512-byte root-post preview, and
rvw's service-derived latest placement. The query does not load replies, exact target evidence, or
source excerpts. Agents call `comment get` for each thread they inspect or address.

`comment get` returns the latest cached PR title, base/head branches and OIDs, comparison base,
timestamps, local repository path, latest placement, and an exact-source excerpt for repository-file
targets. The default response and `comment list` omit the PR body; `comment get --include-pr-body`
adds the latest cached body when the review task needs PR-level intent. Excerpts include the selected
range with up to 20 surrounding lines, or the beginning of a file-level target, capped at 200 lines
and 64 KiB with explicit truncation fields. The exact OID/path remains available for reading the
complete surrounding repository. Outdated remains derived by rvw; consumers never infer it from OID
inequality.

Replies remain independent of resolution state. Resolved threads accept replies and stay resolved
until an explicit reopen. The Skill documents that behavior and shows `authorLabel` in its standalone
reply example.

### Trade-offs

- An Agent can start from a PR-level request without a manually copied URI list.
- Cached PR intent can be requested together with placement and target evidence without network
  access, while routine reads avoid attaching the full body.
- List placement may run Git mapping for up to the requested page size and is intentionally richer
  than a raw DB query.
- Pagination keeps discovery complete while bounding one response and its placement work. Concurrent
  comment updates can reorder an offset-based page, so Agents should re-list before final resolution.
- Bounded excerpts avoid unbounded JSON/token cost but still require a repository read for truncated
  files and broader architectural context.
- Protocol v8 consumers must adopt the new capability and response fields together.

## 2026-08-10: Let Walkthrough references target a file or an inclusive line range

### Problem

Requiring every Walkthrough reference to carry a line range makes file-wide architecture and
composition claims pretend to have a precise line anchor. At the same time, navigation only emphasized
the first line of a valid multi-line reference, which made the existing range contract look like a
single-line locator and encouraged Agents to publish overly narrow references.

### Choice

A Walkthrough reference always identifies an exact `sourceOid + path` and may additionally identify an
inclusive line range. `startLine` and `endLine` are either both present or both absent. Equal values mean
one line; different values mean the complete inclusive range; absent values mean the file as a whole.
The viewer highlights the full supplied range and does not select a line for a file-level reference.

The bundled `rvw-walkthrough` Skill asks Agents to prefer the smallest meaningful multi-line block for
code-flow claims, reserve single-line ranges for genuinely line-local claims, and use file-level
references for file-wide structure. Commit and UTF-8 document validation remains mandatory in all cases,
and supplied line ranges must still exist in the exact snapshot.

This supersedes the mandatory line-range and first-line-only highlighting parts of the 2026-08-09
Walkthrough publication decision. Its commit fixation, passive publication, and human-controlled
navigation boundaries remain in force. Because saved Walkthrough references can now return nullable
line fields, the JSON protocol advances to version 6.

### Trade-offs

- References now express their real evidence granularity instead of inventing a line anchor.
- Existing range-based publications remain valid and migrate without changes.
- Consumers must handle nullable line fields and distinguish opening a file from jumping to a range.
- File-level references verify a document boundary, not a stable symbol or block within that document.

## 2026-08-10: Persist the UI theme outside the viewer origin

### Problem

Each `rvw open` viewer binds to an automatically assigned localhost port. Browser storage is scoped by
origin, so a theme selected for one Pull Request is not available when another viewer starts on a
different port.

### Alternatives

- Use only browser storage and require the user to select a theme for every port.
- Reuse one fixed port and long-running server for every viewer.
- Store the preference in rvw's existing OS-user-scoped SQLite database.

### Choice

Store one `light`, `dark`, or `system` theme preference in the existing SQLite `app_meta` table and
expose it through the local same-origin HTTP API. A new viewer reads this setting before rendering the
React application, regardless of its Pull Request or port. Per-origin browser storage remains a fast
initial-paint cache and a temporary fallback when the shared setting cannot be read; SQLite is the
source of truth.

Theme selection applies immediately in the current viewer and then writes the shared preference. A
write failure is shown through the existing error notice instead of claiming cross-viewer persistence.
The preference is global presentation state, is not part of a Pull Request, and does not advance the
review change sequence.

### Trade-offs

- Theme selection follows the OS user across repositories, Pull Requests, and automatically assigned
  viewer ports.
- Viewer startup performs one small local request before the application renders.
- Already-open viewers do not automatically change when another viewer selects a theme; newly opened
  viewers and reloads use the latest successful setting.
- If the shared DB is temporarily unavailable, the current origin can still render from its browser
  cache and reports the API failure after the application loads.

## 2026-08-10: Keep one current Walkthrough per stable ID

### Problem

Immutable Walkthrough publications force an Agent to create a second artifact whenever reviewer
feedback reveals that an explanation is unclear. The old and revised copies then remain side by side,
the reviewer must decide which one is current, and whole-document feedback stays attached to the less
useful copy. This is especially awkward for the intended loop where an Agent reads a reaction and
improves how it explains the same implementation.

Walkthrough comments do not target Markdown lines, rendered blocks, or Mermaid elements. Their anchor is
already the Walkthrough as a whole, so preserving every body and reference revision does not protect a
finer-grained comment location. Unnecessary or duplicate artifacts also need a deliberate removal path.

### Alternatives

- Keep publications immutable and ask Agents to publish a new copy for every revision.
- Add Walkthrough revisions, history, diffing, and a version selector.
- Replace the current value in place under a stable ID without storing history.
- Permit deletion only when no comments exist, leaving cleanup of reviewed duplicates cumbersome.
- Confirm associated feedback counts and delete the Walkthrough, references, comments, and posts
  together.

### Choice

A Walkthrough has one current title, body, source commit, reference set, diagram-binding set, and author
label under one stable `rvw://walkthrough/<uuid>`. The Agent protocol can read that current object and
replace it completely after applying feedback. The ID, URI, `createdAt`, and whole-document comment
targets remain stable; rvw stores no previous value, update sequence, or Walkthrough version selector.
Publish and update validate the same commit, path, line, Markdown-link, and diagram-binding invariants
and remain passive with respect to browser state.

Deletion requires an explicit confirmation. The preview reports reference, comment, and post counts;
the confirmed operation deletes them with the Walkthrough in one SQLite transaction. The viewer uses a
native confirmation, and the Agent CLI requires `--yes` plus explicit user authorization. Retained Git
commit refs are not removed individually because another Walkthrough or comment may share the commit;
reset remains their cleanup boundary.

This supersedes the immutability and no-update/delete parts of the 2026-08-09 Walkthrough decisions.
Their stable whole-document anchor, passive publication, exact source validation, and human-controlled
navigation choices remain in force.

### Trade-offs

- Feedback can improve the same explanation without cluttering the sidebar with artificial revisions.
- A Walkthrough comment always resolves with the current explanation, not a historical body that the
  commenter originally saw.
- Update is a full replacement, so Agents must read the current artifact and resubmit every reference;
  CLI validation prevents partial reference drift.
- With no revision history, a mistaken update cannot be restored by rvw. Git still preserves code, but
  not prior explanatory prose.
- Confirmed deletion invalidates copied Walkthrough and attached comment URIs and is intentionally
  irreversible.

## 2026-08-10: Name bundled Skills by capability, not Agent host

### Problem

The first installer shipped separate `rvw-codex` and `rvw-claude` definitions. Their protocol and
workflow constraints were almost identical, while Walkthrough publication was embedded beside comment
handling and synchronization. That made the Agent host look like a product capability, duplicated
instructions, and loaded publication details into ordinary comment work.

Moving Walkthrough publication into its own Skill creates another risk: prescribing headings,
explanation order, or diagram choice in the Skill would override the current session's understanding of
the user's request and repository context.

### Alternatives

- Keep separate Codex and Claude Code Skills and duplicate the Walkthrough section in both.
- Keep one platform-specific Skill per Agent host but move detailed publication guidance to shared docs.
- Install the same capability-named Skills on both hosts, separating comment work from Walkthrough
  publication and constraining only the artifact contract.
- Put all CLI operations in one shared `rvw` Skill.

### Choice

Ship two platform-independent Skill directories: `rvw` for reading and addressing comments and
synchronizing pushed state, and `rvw-walkthrough` for publishing commit-fixed explanations. Codex and
Claude Code use the exact same contents under their respective Skill roots; the install platform selects
only the destination directory. Optional author labels are supplied accurately by the running Agent
rather than hardcoded in the Skill.

The Walkthrough Skill defines source-commit, reference, binding, validation, immutability, and passive
navigation requirements. It deliberately does not define a document template, required sections,
explanation order, or preferred diagram. Those choices remain with the current session and user request.

### Trade-offs

- One source of Skill instructions prevents platform drift and makes capability triggers clearer.
- Ordinary comment work does not load the Walkthrough publication contract.
- Installer status now reports two Skills per selected platform, and an install manages both together.
- Host-specific guidance cannot be added by casually forking Skill contents; genuine host differences
  must remain packaging concerns or be documented as an explicit exception.
- Existing `rvw-codex` or `rvw-claude` directories are not silently deleted because they may contain
  local changes; users upgrading an earlier development install must remove those legacy directories
  after reviewing them.

## 2026-08-09: Anchor Walkthrough comments to the immutable document

### Problem

A rendered Walkthrough is useful precisely because Markdown and Mermaid are transformed into a richer
reading surface. That transformation means a visual row, DOM node, or SVG element is not a stable
comment anchor. Source line numbers would also make the reviewer reason about Markdown syntax while
reading Preview.

### Alternatives

- Do not allow comments on Walkthroughs.
- Store rendered DOM or Mermaid SVG positions.
- Reuse Markdown source line numbers in Preview.
- Start with whole-Walkthrough comments, and require explicit stable AST block IDs before adding
  paragraph-level comments.

### Choice

Phase 1 comments may target an immutable Walkthrough ID as a whole document. The viewer places the
composer and its threads beside the rendered explanation, without claiming that a rendered paragraph
maps to a source line. `rvw comment get` includes the complete target Walkthrough so an external Agent
receives the exact body, source commit, diagram bindings, and code references under discussion.

Rendered positions are never persisted. Paragraph-level comments remain possible only after the
publication format gains explicit stable block IDs derived from the Markdown AST.

### Trade-offs

- Comments remain stable across theme, width, Mermaid renderer, and browser changes.
- The first interaction is sufficient for requests about the explanation as a whole.
- Reviewers cannot yet attach a thread to one rendered paragraph or diagram edge.
- The comment protocol adds a Walkthrough target and advances to version 4.

## 2026-08-09: Keep one document identity while allowing two reading panes

### Problem

Walkthrough references make cross-file navigation fast, but replacing the explanation with each source
forces repeated tab switching. The same friction appears when comparing a caller with its definition or
reading a Markdown design document beside its implementation. Duplicating arbitrary editors or making
pane layout persistent review state would add a larger workspace model than the reading task needs.

### Alternatives

- Keep one viewer pane and rely on tabs.
- Allow an unlimited number of editor groups with independently duplicated documents.
- Always force Walkthrough references into a fixed second pane.
- Allow at most two panes, keep one tab identity per document, and let the human choose placement.

### Choice

The 2026-08-21 deterministic-pane decision above supersedes the identity and click-destination rules
in this choice; the remaining two-pane and ephemeral-state boundaries still apply.

The browser owns an ephemeral workspace with one pane by default and at most two horizontal panes.
Every open document identity belongs to exactly one pane. A tab can move by drag and drop or the pane
header's `...` menu; sidebar `Cmd` / `Ctrl`+click targets the right pane, while the same interaction
within a document targets the opposite pane. A normal click reuses the document's current pane or the
focused pane for a new document. The second pane disappears when it has no tabs.

Pane assignment, focus, drag state, and Markdown Source / Preview choice are presentation state only.
They are not stored in SQLite, included in comments, or exposed through the Agent CLI. Repository
Markdown preview renders the exact fetched Git text without raw HTML, resolves heading links, and loads
relative images from the same commit through a size-limited endpoint. It does not replace the source view
needed for line comments.

The sidebar boundary and the divider between two document panes are pointer-resizable with minimum
reading widths. Divider positions remain ephemeral browser state, support keyboard adjustment, and
reset to their defaults on double click or reload.

### Trade-offs

- Walkthrough and source, caller and definition, or Markdown and code can remain visible together.
- One identity prevents confusing duplicate tabs that show the same commit and path in both panes.
- Two panes preserve usable width for code and diagrams; more complex comparison layouts remain out of
  scope.
- Resizable boundaries let the human give a diagram, prose, or wide source file the space it needs
  without turning layout into durable review state.
- Reload clears pane placement and preview selection, matching the existing ephemeral tab model.
- Line comments require Source mode because rendered Markdown no longer has a stable one-to-one visual
  line surface; file comments remain available in Preview.

## 2026-08-09: Let Agents publish explanations, but let only humans navigate them

### Problem

An Agent can explain an implementation with file paths and line numbers, but plain chat references
are awkward to verify against a large repository. Automatically opening every cited file would be
equally disruptive: it would let the Agent control the reviewer's tabs and reading order, turn an
explanation into live session state, and make it difficult to keep the explanation visible while
checking only the claims that matter.

Language-server-backed symbol graphs could generate some relationships automatically, but they do not
capture why an implementation was structured a certain way, require substantial language-specific
infrastructure, and would expand Phase 1 beyond repository reading.

### Alternatives

- Keep Agent explanations in chat and make humans copy paths into rvw.
- Let the Agent drive the active rvw browser tab while it explains.
- Add an in-app Ask/chat surface that opens references from its responses.
- Generate all explanations and graphs inside rvw through LSP or semantic indexing.
- Accept a commit-fixed explanation artifact through the existing Skill and CLI boundary, then make
  every navigation action explicitly human-controlled.

### Choice

An external Agent may publish a Markdown Walkthrough containing typed code references and Mermaid
node bindings. The artifact is fixed to one available Git commit; rvw validates every path, line range,
and parsed `rvw-ref:` link against that exact snapshot. The list endpoint returns only display metadata;
the immutable body and references are loaded when its tab is opened. The viewer renders the explanation
in an ordinary document tab with an inline-reference treatment, a reference index, and diagrams whose
bound nodes are selectable.

Publishing is passive. It never opens a browser, activates a tab, changes the selected commit, or
scrolls a viewer. Only a human click or keyboard action opens an exact source document and highlights
the referenced line. That source opens in rvw's document workspace, so the Walkthrough and previously
opened code remain available and the human may place them side by side. The explanation and diagram are Agent claims; committed code is the
inspectable source of truth.

The protocol is CLI + Skill only (`rvw walkthrough publish --stdin --json`). There is no write HTTP
endpoint, in-app prompt, Agent launch, or browser-state protocol. Markdown raw HTML is not rendered;
Mermaid uses strict security settings and only validated node-to-reference bindings become actions.

### Trade-offs

- Humans can sample and verify an Agent explanation without surrendering their reading order.
- Walkthroughs make cross-file architecture explanations much easier to inspect while remaining
  independent of an Agent session.
- Agents must provide exact commit, path, and line data, and stale or malformed references are rejected
  at publication time.
- Diagrams describe the Agent's interpretation rather than a mechanically complete call graph.
- Phase 1 stores immutable publications and does not provide update/delete, semantic indexing, LSP, or
  automatically generated symbol usage graphs.

## 2026-08-09: Treat the resulting repository as the review surface

### Problem

Code review tools commonly make the changed-file diff the boundary of the review. That is efficient
for locating edits, but an AI-generated change can be locally plausible while conflicting with an
unchanged caller, test, configuration file, document, or architectural convention. Showing a better
diff does not by itself help the human reconstruct the software that exists after the change.

At the other extreme, an Agent IDE can expose the whole repository while coupling code reading to an
AI chat, editable worktree, and live Agent session. That makes the Agent the center of the workflow and
turns human review state into session context.

### Alternatives

- Limit rvw to changed files and expandable diff context.
- Add repository context only to prompts so the Agent can review its own change more accurately.
- Become an Agent IDE with chat, editing, execution, and session management beside the diff.
- Treat the selected commit's repository as the primary human reading surface and keep Agent execution
  behind the Skill and CLI boundary.

### Choice

The review object is the software produced by the selected commit, together with the latest Pull
Request intent and the commits that produced it. Full files, all files, fixed-string search, document
tabs, and comments on unchanged code are core review capabilities. Changed files and commit-range diffs
locate edits inside that repository; they do not restrict where the user may navigate or comment.

The human owns understanding and judgment. An external Agent performs authorized implementation work
and receives the resulting comments through stable `rvw://comment/<uuid>` references and the JSON CLI
protocol. rvw does not add AI chat, launch an Agent, edit code, or use the live worktree as its reading
model.

### Trade-offs

- Reviewers can inspect effects outside the patch and preserve a coherent reading set across Agent
  iterations.
- rvw needs a repository tree, full-document loading, search, tabs, and exact commit identity in
  addition to a diff renderer.
- Phase 1 asks the human to discover relationships through paths and fixed-string search; it does not
  add semantic search, LSP, or a code graph.
- Handoff is less immediate than an embedded chat, but review records remain independent of a model,
  Agent session, and mutable worktree.

## 2026-08-09: Use one path-aware VS Code icon resolver across document surfaces

### Problem

The file tree, search groups, document tabs, and rendered-file headers each showed a generic file
glyph. Replacing only one surface would make the same path look unrelated as users move through the
review workflow, while copying filename rules into each component would let them drift.

### Choice

Use the MIT-licensed `@pierre/vscode-icons` source SVGs and Complete-tier filename/extension
associations behind one browser-side resolver. Exact filenames take precedence over the longest
matching extension suffix. File tree rows, search groups, document tabs, and viewer headers all use
the resolver; folders use the matching closed/open icons. Unknown extensions, symlinks, and
submodules retain explicit fallbacks. SVG source is bundled locally and checked before trusted inline
rendering, so the UI does not depend on a CDN.

### Trade-offs

- A path now has the same language or tooling icon throughout the UI, including light and dark themes.
- The package adds a small pinned runtime dependency and roughly 100 KiB of unpacked source assets.
- Updating the icon package can change associations and colors, so resolver and representative UI
  tests guard the intended precedence and placements.
- Inline SVG preserves the icon set's duo-tone styling, but requires treating the pinned package as a
  trusted build input and rejecting active SVG content.

## 2026-08-09: Make full-text search a realtime collapsible sidebar tool

### Problem

The existing full-text search was a submit form at the bottom of Files. Results were a flat list,
opening one forced Full mode, and there was no way to control case, whole-word matching, group large
result sets, or navigate to the matching line. File-name filtering and repository-content search also
looked like one tool despite having different scope and semantics.

### Choice

Search becomes a third independent collapsible sidebar stack beside Files and Comments. A 250 ms
debounce replaces explicit submit. Fixed-string search remains the only search language, with
case-sensitive and whole-word toggles and VS Code-like case-insensitive substring defaults. The API
returns every match range on each matched line; the 500-result safety limit continues to count lines,
while UI totals and file badges count occurrences. Results group by file and support one global
expand/collapse action.

Opening a result preserves the global Full / Changes and stacked / split state. Full view scrolls to
the line directly; Changes expands collapsed destination-side context before scrolling. Files with no
change continue to use the existing local full-text fallback. `Cmd+Shift+F` / `Ctrl+Shift+F` opens the
Search stack and focuses its input.

### Trade-offs

- Search is clearly separated from file-name filtering and can remain visible with Files and Comments.
- Live search adds requests while typing, bounded by debounce, query/result/stdout limits, and canceled
  stale browser requests.
- Occurrence totals can exceed the 500 matched-line limit; truncated state explicitly says the visible
  total is incomplete.
- Whole-word boundaries use Git filtering for repository files and equivalent Unicode-aware matching
  for returned highlights and `Pull Request.md`; unusual locale-specific case folding may still differ.

## 2026-08-09: Allow post editing and reply deletion while preserving the thread anchor

### Problem

Accidental comments and replies need correction without forcing users to resolve a thread that no
longer represents a real discussion. At the same time, unrestricted root deletion would orphan
replies and invalidate copied `rvw://comment/<uuid>` references without a reliable way to know whether
an Agent still holds them.

### Choice

Root and reply posts may be edited. Reply posts may be physically deleted individually. The root post
remains the thread and URI anchor while any reply exists, so root deletion is rejected until all replies
are removed. A thread containing only its root may be physically deleted, with a confirmation that
copied references will stop resolving. Post identity records `is_root` explicitly so equal timestamps
cannot change which post anchors the thread. Editing and deletion do not introduce another comment
state; the only states remain unresolved and resolved.

### Trade-offs

- Users can correct text and remove individual mistaken replies in the same place they review it.
- Remaining replies always retain a root anchor and stable thread reference.
- Post history is no longer immutable; an Agent holding previously read content can become stale until
  it resolves the comment again.
- A copied reference can become invalid after the final reply is removed and the root thread is then
  deleted; Phase 1 does not persist clipboard history, so the confirmation is the available safeguard.

## 2026-08-09: Expose inclusive commit ranges in the top bar

### Problem

The destination commit was in the application header while the comparison-boundary selector lived in
the document-tab row. Both affected every open repository document, and the boundary commit itself was
not included in the diff, so placement and wording implied a narrower and less intuitive scope than the
actual behavior. A second full-width row would fix the hierarchy but spend scarce vertical space.

### Alternatives

- Put the raw old- and new-OID selectors next to each other.
- Remove range selection and always compare the destination with its first parent.
- Keep multi-commit review, but expose the first included commit instead of the excluded Git boundary.

### Choice

The top bar contains PR identity plus a horizontally compact review-scope group: one inclusive commit
range picker, Full / Changes, and diff style. GitHub sync and local-state rebuild move into a
right-aligned `...` overflow menu. The document-tab row contains document navigation only.

The picker treats selected commits as one contiguous set instead of exposing separate destination and
start selectors. A click selects one commit; dragging across rows or Shift-clicking selects the inclusive
range in one gesture. PR-wide and latest-only shortcuts cover the common presets. Internally rvw converts
the earliest selected commit to its first parent and uses the latest selected commit as the destination
for the existing old-OID/new-OID APIs. The closed picker shows the range summary and count, and gives the
latest-head selection a high-contrast `最新` badge.

### Trade-offs

- One commit remains one click and any contiguous multi-commit range is one drag gesture.
- Users select only commits included in the review; the excluded Git boundary is no longer UI vocabulary.
- Every repository-wide control has one clear home without increasing the header height; at narrow
  widths the PR heading is hidden before controls.
- Merge commits continue to use the first-parent boundary, matching the existing range behavior.

## 2026-08-09: Couple changed files to the global commit range and fall back locally

### Problem

A repository-wide review can open files that are absent from the currently selected diff. Returning an
empty diff makes those files unreadable, while changing the global comparison mode to Full surprises the
user and also changes the context of other open tabs. A separate changed-tree comparison can answer a
different question, but duplicates the global range model in a file-local location.

### Alternatives

- Keep the changed-files tree coupled to the global commit range.
- Change the global comparison mode to Full whenever the active file has no diff.
- Show an unavailable state for files without a diff.
- Keep the two comparison selections independent and derive a per-file effective display mode.

### Choice

The changed-files tree, tab change-status icons, and central viewer all use the one global commit range.
The sidebar has no subordinate comparison selector. Opening a file from the changed-files tree switches
the viewer to Changes without changing the selected range. When the active document has no content
change in that range, it fetches and shows the latest selected commit's full text and labels the header
`差分なし · 全文表示`.
`Pull Request.md` follows the same rule for every non-full mode because it has no historical base-side PR
document; opening or returning to that tab never mutates the global display mode.

The app shell is bounded to the viewport and delegates vertical scrolling to the sidebar and central
viewer. Closing an in-app document tab from its explicit close button does not require confirmation.
The app does not handle `Cmd+W` / `Ctrl+W` because browsers reserve it for closing their own tab, and it
does not introduce a less conventional replacement shortcut. A persistent `beforeunload` guard asks for
browser-native confirmation before the browser tab is actually closed, reloaded, or navigated away.

### Trade-offs

- Review context stays stable while every head-side file remains readable.
- The file list cannot intentionally show a different range from the viewer, but there is one range model
  to understand and no file-local control that affects repository-wide state.
- Closing an in-app document tab requires its visible close button, while `beforeunload` guards the
  browser tab itself.
- Browser vendors control the `beforeunload` message and may suppress it without prior user interaction;
  rvw cannot provide custom alert text.
- The page itself no longer scrolls vertically; users scroll the two work areas independently.

## 2026-08-09: Manage opened documents as tabs and sidebar tools as collapsible stacks

### Problem

The viewer can browse the whole repository, but replacing the central document on every file,
search-result, or comment navigation loses the user's working set. The mutually exclusive Files /
Comments sidebar also forces unnecessary mode switching while reviewing related code and comments.

### Alternatives

- Keep a single replace-in-place document and mutually exclusive sidebar modes.
- Use a continuous multi-file diff stream for all navigation.
- Persist a separate comparison mode and viewer state for every open document tab.
- Keep a browser-local document tab set, while making Files and Comments independently collapsible
  sidebar stacks and keeping comparison mode global.

### Choice

The browser keeps an ephemeral, de-duplicated tab for each document identity (`Pull Request.md` or
repository path). File-tree, file-search, full-text-search, and comment-target navigation all open
or activate the same tab. Tabs can be closed, overflow horizontally, and are also available from a
compact open-tabs list. Files and Comments are rendered together as independently collapsible
sidebar stacks. Tabs use compact labels for navigation, while the embedded code/diff header remains
the source for the exact path, addition/deletion totals, and file-comment action. Global review-scope
and diff-style controls live in the top bar, leaving the tab row for navigation only.

The selected commit remains above the entire tab set. Switching commits preserves open
paths but rebinds them to the selected commit. Comparison mode and split / stacked style remain
shared viewer state; they are intentionally not stored per tab. Tabs and stack expansion are
browser-only UI state and are not exposed to the Agent CLI or persisted as review data.

### Trade-offs

- Repository-wide review keeps a useful working set without adopting a continuous diff stream.
- Comments can remain visible while their target document is opened.
- Commit switching has one clear document world for all tabs.
- A path absent from another commit can remain open and show the normal unavailable state.
- Reloading the viewer clears the tab set and stack expansion state.
- A tab label and file header both identify a document, but intentionally at different levels: the
  tab may truncate for navigation density, while the file header preserves full context and totals.
- The tab strip has less horizontal room for documents, so tabs overflow earlier; the existing
  horizontal scroll and open-tabs menu provide the fallback without consuming more vertical space.

## 2026-08-09: Replace review versions with commits and commit ranges

### Problem

The explicit review-version capture workflow duplicated Git history and required users to decide
when a GitHub state should become a version. In practice this added an extra action, a second naming
system, and a second history selector without enough review value. Commit subjects already describe
the submitted changes, and a contiguous commit range represents the same code comparison more
directly.

Keeping PR title/body history inside those versions also coupled mutable GitHub text to immutable Git
objects. Historical PR-body browsing was judged uncommon compared with the cost it imposed on the
data model and UI.

### Alternatives

- Keep explicit review versions and improve their labels with commit subjects.
- Generate one review version per commit.
- Keep review versions internally but hide them from the UI.
- Use commits for code history, keep only the latest PR title/body, and retain minimal source text on
  PR-body comments for conservative Outdated placement.

### Choice

Git commits are the sole code-history units exposed by rvw. The viewer selects a destination commit
and, for custom diffs, the first commit included in the range. Internally the pair remains
`start.parentOid -> destinationOid`. The UI has no
review-version selector, capture action, sequence, summary, or previous-version comparison.

PR title and body are a latest-only virtual document. A successful open/refresh/sync replaces the
cached values. rvw does not provide PR-body history or bind PR text to commits. PR-body line comments
store the source document hash and selected text, not a full document revision; they are conservatively
repositioned in the latest text or shown as Outdated. GitHub's own edit history remains the escape hatch
for historical PR-text investigation.

Every observed PR head is protected by an immutable `refs/rvw/pr/<number>/commits/oid-<oid>` ref. The
`oid-` prefix keeps the component valid under Git's ref-name rules. This keeps comment source commits
available across server restarts and force-pushes. Reopening a stored PR
is local-first; GitHub synchronization is a separate operation so cached review state remains readable
when the network or PR is unavailable.

The Agent batch command is `rvw pr sync --stdin --json`. It validates GitHub-visible state, protects
the current head, refreshes current PR metadata, applies replies/resolutions, and relates replies to the
current head commit. It is not idempotent in Phase 1.

### Trade-offs

- The user model and repository-document references become substantially smaller.
- Commit messages and ranges are available without duplicated labels or manual capture.
- PR-body changes are not reviewable as a local history and are not part of code comparisons.
- A PR-body comment can lose inline placement after an edit, although its selected source text remains
  visible in the comment target.
- Exact historical PR-wide comparison bases are not preserved as separate versions; the current
  synchronized merge base defines `PR全体`.
- Force-pushed source commits remain readable through rvw refs, but they are not mixed into the current
  PR commit selector.

## 2026-08-08: Stop an automatically opened server with its last viewer tab

### Problem

The original Phase 1 lifecycle kept every `rvw open` process alive until Ctrl+C, even after its
browser tab had been closed. This leaves easy-to-forget local processes and SQLite connections.

### Alternatives

- Keep terminal-only Ctrl+C/SIGTERM management.
- Trust only `beforeunload`/`pagehide` notification from the browser.
- Add a WebSocket or daemon-level server registry.
- Track ephemeral tab leases through the existing change-sequence poll, with a best-effort close
  notification and timeout fallback.

### Choice

Automatically opened viewers use per-document, non-persistent IDs. The existing one-second poll
renews a server-local lease, and `pagehide` sends a best-effort release. The server stops after the
last release plus a reload grace period, or after a longer lease timeout if release was lost.
Multiple tabs are counted independently. Timer lateness consistent with machine suspend renews
leases instead of causing a false shutdown. `--no-open` remains signal-managed, and auto-shutdown
does not start until at least one viewer has connected.

This intentionally replaces the original `Ctrl+C`-only step in section 18.1. The source
specification has been updated to make the new lifecycle normative.

### Trade-offs

- Normal tab close stops the process promptly without a daemon or persistent session model.
- Reload needs a short grace period, so shutdown is not instantaneous.
- Browser crashes and lost beacons are detected only after the longer lease timeout.
- Viewer IDs remain transport-only and do not violate the boundary against live viewer state in
  the review/Agent core.

## 2026-08-11: Delete a root comment as the whole thread

### Problem

Requiring every reply to be deleted before the root comment made accidental or obsolete threads
unnecessarily tedious to remove. The database already owns replies beneath the comment through
foreign-key cascade, so the restriction added UI steps without protecting independent records.

### Choice

Deleting the root comment deletes the complete thread, including every reply, target, and copied
`rvw://comment/<uuid>` anchor. The confirmation explicitly reports when replies will also be removed.
Reply posts remain individually deletable, while attempting to delete the root through the reply-post
endpoint remains invalid. This supersedes the root-preservation restriction in the 2026-08-09 post
editing and reply deletion decision.

### Trade-offs

- One confirmation removes a complete unwanted discussion and all of its dependent records.
- Copied comment references stop resolving immediately after deletion.
- A mistaken root deletion removes useful replies as well, so the action remains destructive and
  explicitly confirmed.

## 2026-08-12: Keep typed Walkthrough links but remove the duplicate Code references index

### Problem

Walkthrough references appeared both where the explanation used them and in a persistent side or
bottom `Code references` list. The duplicated list consumed a large part of narrow and two-pane
layouts even when users navigated only through the explanation itself.

### Choice

Keep the reference model, CLI schema, validation, `rvw-ref:` inline buttons, and bound Mermaid-node
navigation unchanged. Remove only the complete reference index beside/below the Walkthrough and the
reference-count badge in the sidebar. Walkthrough content uses the full reading width.

### Trade-offs

- Links remain contextual and verifiable without a second navigation surface.
- File-level references that an Agent declares but never links in the body are no longer directly
  discoverable in the viewer; Agents should link references that matter to the explanation.
- Protocol v1 and stored Walkthrough data remain compatible.

## 2026-08-12: Route Agent CLI operations through the running rvw process when available

### Problem

Sandboxed Agents can read an explicitly selected SQLite database yet still be unable to reply,
resolve, update a Walkthrough, or change a repository path because the OS user-data directory is not
writable from the sandbox. Requiring broader direct DB access weakens isolation.

### Choice

A normally launched viewer exposes a per-user Unix socket with mode `0600`. CLI commands try this
transport first and dispatch to the same `RvwService` instance used by HTTP; if no socket exists they
retain direct local execution. An explicit `RVW_DATABASE_PATH` is included as the expected database
identity: a matching viewer handles it, while a mismatch is rejected before dispatch and falls back to
direct access. Fallback is limited to failures before request transmission. After transmission, a
timeout, disconnect, or malformed response is reported as an uncertain outcome and is never repeated
automatically. Destructive confirmation and the same Zod command schemas are enforced at socket
dispatch, not only in the CLI presentation layer. Concurrent viewers use one owner and follower
takeover for the shared socket. A `0700` per-user parent directory protects the bind-to-chmod window
before the socket itself reaches `0600`. The socket is a local transport only: it
does not add an Agent session, browser control, prompt exchange, or in-app AI feature.

The default DB directory and file are chmodded only when newly created. Existing paths are checked by
`stat` for exact `0700` / `0600` modes and current-user ownership. A failed chmod on a new path is
accepted only when the resulting stat is already safe; unsafe existing or newly created paths produce
an explicit error. Existing caller-managed `RVW_DATABASE_PATH` values are never chmodded by rvw;
missing components use secure creation modes, and doctor reports actual/recommended metadata without
turning a caller-managed warning into an automatic mutation.

### Trade-offs

- Agent writes can succeed without granting the Agent direct write access to the user-data directory.
- A viewer (or `rvw open --no-open`) must be running for the socket path; direct CLI behavior remains
  the fallback.
- The transport is intentionally local and user-scoped, not a persistent cross-user daemon. A 40 MiB
  frame cap matches accepted batched CLI input, while connection count and idle time remain bounded.

## 2026-08-12: Make PR synchronization worktree-explicit and accept behind-only branches

### Problem

The saved main checkout could contain unrelated untracked nested worktrees while a PR worktree was
clean. Sync rejected the saved checkout without identifying its path or entries. It also rejected a
clean local PR branch that was simply one commit behind an already-updated GitHub head.

### Choice

`pr sync --repository <path>` may select any worktree in the saved Git common directory, and
`pr attach` changes the saved path without launching a viewer. Dirty errors include the inspected path
and all porcelain entries. Tracked changes always block; untracked entries block unless the caller
explicitly passes `--allow-untracked` after inspection. rvw does not special-case directory names.

When the checked-out PR branch differs from GitHub head, rvw fetches the GitHub head into an internal
ref and accepts the state if local HEAD is an ancestor of either the current GitHub head or the last
synchronized GitHub head. The latter permits a force-push without misclassifying the previously
GitHub-visible commit as local-only. It never changes the worktree checkout; commits belonging to
neither GitHub history still block synchronization.

For reads that must distinguish the cached snapshot from current GitHub state,
`comment get --live` performs a read-only lookup and reports an explicit stale comparison without
updating SQLite. The default response reports null live fields rather than implying it contacted
GitHub.

### Trade-offs

- Unrelated untracked files are never silently ignored, while a clean PR worktree can be selected.
- Callers receive enough evidence to choose safely between cleanup, another worktree, and the explicit
  untracked exception.
- Behind-only synchronization reflects GitHub-visible state without updating the developer's branch.

## 2026-08-12: Anchor Markdown selection to source leaves and place composers in document flow

### Problem

Selections inside table cells and nested Markdown could resolve to a parent spanning several source
lines. The absolutely positioned composer could also cover a visually wrapped line that represented
one source line, making the target hard to read while writing a comment.

### Choice

Selection boundaries prefer the nearest parser-decorated source leaf before considering broader
ancestors. Markdown and table cells explicitly preserve native text selection. The action remains near
the selection, but the Markdown transform declaratively inserts a React-owned portal slot after the
selected semantic block and renders the composer in normal flow. Lists and tables receive the slot as
a valid sibling rather than an imperative child/sibling mutation. Code/diff file headers use the renderer's sticky-header support below the tab
strip, and the commit picker shows authored date/time beside the short SHA.

### Trade-offs

- A single nested line remains a single-line target even when its parent spans multiple source lines.
- Opening a composer shifts following content instead of overlaying the selected document.
- Composer placement follows semantic Markdown blocks rather than exact browser-wrapped visual lines.

## 2026-08-12: Distinguish bundled Skill updates from local customization

### Problem

A plain current-bundle versus installed-directory comparison can detect a difference but cannot tell
whether rvw shipped a newer Skill or the user intentionally customized the installed copy. Calling
both cases `updateRequired` encourages an unsafe forced replacement. Recursively hashing an arbitrary
installed tree also allowed an unreadable or symlinked asset to make all of `doctor` fail.

### Choice

Each successful rvw install writes an ignored `.rvw-install.json` marker containing the bundled
digest. Status compares the current bundle, installed content, and recorded digest to report a clean
managed update, local modification, or an unmanaged difference separately. Symlinks are hashed as
links rather than followed, inspection has entry/byte bounds, and an inspection failure is returned as
status instead of aborting every doctor check. Replacement still requires explicit `--force` for any
difference.

### Trade-offs

- Installs made before the marker existed cannot be retroactively classified as updates; they are
  reported honestly as unmanaged differences until reinstalled.
- Local edits remain protected even when a newer bundle also exists.
- The marker is installer metadata, not part of the Skill content digest or Agent instructions.

## 2026-08-13: Require every Walkthrough reference to be reachable

### Problem

After removing the duplicate `Code references` index, a reference declared in a Walkthrough but used
by neither its Markdown body nor a Mermaid binding has no viewer interaction that can open it. The
declaration still reaches an Agent through the CLI, which can make an explanation appear grounded even
though the human cannot discover or verify that reference from the rendered artifact.

### Choice

Require every supplied reference ID to appear in at least one parsed Markdown `rvw-ref:` link or as a
`diagramBindings` value whose key is an actual supported node-like Mermaid element in the Markdown
body. This initially covered flowchart nodes and classDiagram classes; the 2026-08-30 Mermaid adapter
decision extends the same reachability rule to its additional element kinds. Keep the existing inverse
validation that every link and binding names a supplied reference.
Apply the bidirectional rule to both publish and in-place update before persistence; a phantom binding
does not make a reference reachable.

This rejects an input shape accepted by public protocol version 1, so advance the machine protocol and
both bundled Skills to version 2.

### Trade-offs

- Every stored reference is reachable from the Walkthrough surface that gives it explanatory context.
- Agents must remove speculative declarations or add the intended inline link or diagram binding.
- Existing stored Walkthroughs remain readable; only a later complete update must satisfy the stronger
  validation rule.

## 2026-08-13: Return the terminal after the first viewer connects

### Problem

An automatically opened viewer already uses browser-tab leases to decide when its local server should
stop, but the invoking `rvw open` process still occupied the terminal for the entire session. Closing
the browser controlled the useful lifetime, so keeping the shell attached added friction without
providing additional ownership.

### Choice

Make ordinary `rvw open` start a detached, per-viewer worker. The worker reports readiness over a
private parent-child channel; the parent then opens the browser and waits for the first viewer
heartbeat before returning control to the terminal. Browser launch failure, worker failure, or a
30-second initial-heartbeat timeout terminates the worker and remains a foreground error. After the
handshake, the existing viewer leases own shutdown and the worker stops after the last tab closes.

Keep `--foreground` as the explicit terminal-attached form and keep `--no-open` terminal-attached
because it has no browser lease that can establish ownership. Do not add a persistent daemon or a
cross-session process registry.

### Trade-offs

- The normal command frees the shell while browser tabs retain the lifecycle users already observe.
- Waiting for the first heartbeat prevents a silently orphaned worker when the browser cannot load the
  viewer.
- The implementation adds a bounded startup handshake and one short-lived worker process per open
  viewer.
- Users who need terminal-coupled diagnostics or Ctrl+C ownership can select `--foreground`.

## 2026-08-13: Keep the Mermaid comment composer mounted while typing

### Problem

The Mermaid fence renderer was created inside the Walkthrough render path and its composer draft lived
in the parent viewer state. Each character rebuilt the ReactMarkdown custom-renderer subtree, replaced
the textarea DOM, and returned the caret to the start. Typing `aiueo` could therefore produce `oeuia`.

### Choice

Use a module-stable Mermaid `pre` renderer and keep the diagram draft in a dedicated composer component
inside the selected diagram subtree. Pass the submitted body explicitly to the mutation instead of
sharing the selection/header draft. Normal React element identity is sufficient once the renderer type
and draft-owning component are stable, so do not add JSON signatures or callback-ref layers around the
Markdown tree. The E2E contract retains the original textarea DOM reference across input and checks
both the caret position and character order.

### Trade-offs

- Diagram typing no longer redraws Mermaid or loses browser selection state.
- Opening a different diagram intentionally mounts a fresh empty draft; cancelling or successfully
  submitting still removes it.
- The viewer carries a small context boundary for Mermaid rendering, while the Markdown protocol and
  stored comment model remain unchanged.

## 2026-08-13: Make explicit Agent sockets fail closed and elect one process atomically

### Problem

An explicitly configured Agent socket expressed operator intent but a missing, refused, or
database-mismatched connection still opened SQLite directly. Diagnostics did not reveal the selected
transport or fallback reason. Concurrent viewer takeover also relied on probing and unlinking the
socket alone, leaving a race in which separate Node processes could both believe they should own the
same name. Unix permission metadata did not prove that the selected database could accept a write.

### Choice

Supersede the fallback part of the 2026-08-12 Agent transport decision for
`RVW_AGENT_SOCKET_PATH`: explicit configuration is required and returns
`AGENT_SOCKET_UNAVAILABLE` without direct-database fallback. Keep pre-send fallback only for the
implicit database-derived socket. Add `rvw agent ping/status` and include socket path, connection
result, expected and remote database, owner PID, selected transport/database, and fallback reason in
diagnostics. Doctor reports the same transport inspection and a rollback-only write transaction.

Publish a `0600` owner lock with an atomic hard-link operation before probing, unlinking, or binding the
socket. A live or unreadable owner lock blocks takeover; after a dead owner, exact inode checks protect
both stale-lock removal and cleanup. Only the lock holder can listen, and followers retry after release.

### Trade-offs

- A misspelled explicit socket fails visibly instead of silently operating on a database the caller did
  not authorize as a fallback.
- Implicit operation remains convenient when no viewer is running and still exposes why it chose direct
  database access.
- PID liveness is local-process evidence rather than a durable lease, so exact inode identity remains
  necessary for safe stale cleanup.

## 2026-08-18: Render comment posts as context-bound Markdown without structured references

### Problem

Agent-created comments benefit from lists, code, tables, diagrams, and links to the evidence behind a
finding. Rendering post bodies as pre-wrapped plain text discards that structure. Reusing the complete
repository or Walkthrough renderer would also import semantics that comments do not have: Markdown
source-range targets, `rvw-ref:` declarations, interactive Mermaid bindings, and an independent
document identity.

Adding a `plain` / `markdown` format column would preserve the exact appearance of every existing post,
but it would add a migration and permanent dual rendering behavior before public release. Disabling
all context-bound features would keep rendering small but make Agent comments harder to verify against
the committed repository.

### Choice

Treat every existing and new post body as UTF-8 GFM Markdown source without changing the database or
CLI schema. Convert soft line breaks to visible breaks so ordinary historical text retains its current
line structure, sanitize allowlisted raw HTML, and keep editing as the original Markdown source.

Resolve repository links and relative images against an exact commit selected from the post's related
commit, repository target, current Walkthrough source, or thread creation head. Use the target file's
directory as the relative base for repository comments and the repository root for other targets.
Fetch only repository-relative images through the existing size-limited same-origin asset endpoint;
external images remain placeholders.

Extract the strict Mermaid rendering surface shared by Walkthroughs and comments. Comment Mermaid is
display-only, lazy while outside the viewport, and has no node binding or generated-SVG comment target.
Do not add comment-body source mapping or `rvw-ref:` support. Replies continue to target the enclosing
thread, while typed exact code references remain a Walkthrough capability.

### Trade-offs

- Existing posts containing Markdown punctuation may render differently, although ordinary text and
  line breaks remain readable without a data migration.
- Agent comments can carry inspectable repository evidence and compact diagrams without becoming
  standalone Walkthrough documents.
- Walkthrough comments follow the current Walkthrough source commit; a related commit on an individual
  post overrides that moving context.
- Large or numerous diagrams still have a rendering cost, reduced by collapsed-thread behavior,
  viewport deferral, and serialized Mermaid rendering.
- Adding typed references later would require an explicit post-level persistence and edit-validation
  design instead of silently accepting `rvw-ref:` syntax now.

## 2026-08-20: Add post-level typed code references to Agent comments

### Problem

The safe Markdown decision lets an Agent explain a finding or completed change, but a repository link
can only resolve relative to one inferred context and cannot express a validated line range. Reviewers
therefore cannot open the exact evidence behind an Agent-created root post or reply with the same
precision as a Walkthrough. Treating references as thread-wide would make replies at different commits
ambiguous, while reusing the full Walkthrough document model would incorrectly add source mapping,
diagram bindings, and a separate document identity to comments.

### Choice

Supersede only the no-`rvw-ref:` portion of the 2026-08-18 comment Markdown decision. Give each
`comment_posts` row zero or more typed code references and keep one exact `related_commit_oid` as their
snapshot. Reuse the Walkthrough code-reference value shape, limits, Markdown parsing, commit/path/line
validation, inline button, broken-link status, and pane navigation. Persist references in a dedicated
child table so reply deletion and thread reset cascade naturally.

Require every declaration to be used by an `rvw-ref:` link in the same post and every link to resolve
to a declaration. A non-empty reference set requires a non-null related commit, which rvw retains with
its immutable Git ref. Comment references never inherit between posts, bind Mermaid nodes, or create
Markdown source-line targets. `comment create`, `comment reply`, and `comment edit` accept references;
sync replies validate them against the newly synchronized GitHub head. Omitted references on CLI edit
preserve the existing set, while an explicit array completely replaces it. Viewer body-only edits
remove declarations whose links were removed and reject newly invented links.

This adds `references` to the public post shape and accepted command payloads, so advance the machine
contract to protocol version 3 and advertise `comment.codeReferences`.

### Trade-offs

- A post can link evidence from only one commit; evidence spanning commits must be split across posts.
- Exact commit validation and retention add work to comment writes but prevent navigation from silently
  drifting to the current review range.
- Agent callers must keep Markdown links and the complete typed declaration set consistent on edits.
- Comments remain lightweight thread content: they gain direct evidence links without becoming
  Walkthrough documents or an in-app Agent conversation surface.

## 2026-08-24: Record the latest comment-post write channel for notifications

### Problem

Browser notifications must fire for Agent posts without firing for human posts. `authorLabel` cannot
provide that guarantee: it is display text rather than authenticated provenance, and a human may edit
an Agent-labeled post while an Agent may encounter a legacy unlabeled post.

### Choice

Persist nullable `lastModifiedBy` on each comment post. Viewer HTTP writes set `human`; Agent CLI,
Agent socket, and synchronized Agent replies set `agent`; migrated rows remain null. The field is
derived from rvw's trusted local entry point, is output-only, and is used to gate browser notifications.
It does not identify a person or runtime, authorize a write, add Agent-only lifecycle state, or change
the unresolved/resolved comment model. `authorLabel` remains the optional display name.

### Trade-offs

- Human edits to Agent-labeled posts stay silent, and Agent edits can be recognized without guessing
  from a display label.
- Existing posts stay on the safe side and do not notify until a known entry point modifies them.
- The database gains one small provenance column, but avoids authenticated identities, session links,
  and notification-specific event tables.

## 2026-08-24: Advance protocols for comment-post modifier provenance

### Problem

Adding required nullable `lastModifiedBy` to the strict comment-post output changes both the public
CLI result and Agent socket response. Leaving their versions unchanged would let a newly installed
CLI select an already-running old viewer, or an old CLI call a new viewer, only to fail later while
parsing an otherwise successful `comment get` response.

### Choice

Advance the public machine protocol from 3 to 4 and the Agent socket protocol from 1 to 2. Keep the
socket handshake strict in both directions and include a concrete instruction to restart the viewer
when a stale peer is detected. Update the bundled Skills and preflight requirement with the public
version so incompatibility is rejected before comment processing.

### Trade-offs

- Updating rvw now requires restarting an already-running viewer before Agent commands can use it.
- The explicit break avoids maintaining version-specific post DTOs while the local protocol is still
  evolving.
- Mixed-version tests protect both the old-socket/new-client and new-socket/old-client directions.

## 2026-08-24: Pin the watcher acknowledgement author before mutation

### Problem

Acknowledgement idempotency includes the optional display author in its request hash. The task state
previously persisted the key and returned post ID but not that author, so a process crash after a
successful reply and before recording the post could turn a restart with a different label into an
idempotency conflict.

### Choice

Bind the supplied author label, including an explicit unlabeled choice, as immutable task metadata in
the same transaction that first claims auto-ack work and before any rvw read or write. Reuse the bound
value for every acknowledgement. On restart, compare already-bound metadata before starting the rvw
watch process, even when no batch is pending; also enforce the same invariant during claim. Reject a
changed, added, or removed label before calling rvw.

### Trade-offs

- A long-lived watcher task cannot be relabeled; changing the displayed Agent requires a new task
  state.
- Existing task databases bind lazily on their first auto-ack claim, so no migration guess is needed.
- The retry payload remains identical across the reply-success/state-save crash window.

## 2026-08-31: Publish prereleases through an isolated beta dist-tag

### Problem

The staged npm workflow accepted only stable semantic versions and relied on npm's default `latest`
dist-tag. Structure is ready for external beta use before the complete `0.4.0` stability claim, but
publishing a prerelease through that path could either fail release verification or accidentally move
ordinary installs away from the current stable `0.3.2`.

### Choice

Allow only stable versions and numbered `-beta.<number>` prereleases in release metadata. Require an
explicit npm dist-tag at verification time: stable versions must use `latest`, and beta versions must
use `beta`. Pass that verified tag to `npm stage publish`, retain the exact-tag, clean-main, changelog,
full-test, package-smoke, staged approval, and forward-fix gates, and mark matching GitHub beta releases
as prereleases.

The first Structure package is `0.4.0-beta.0`. Its release commit and annotated tag remain on `main`;
the npm dist-tag, rather than an unpublished release branch, distinguishes stability.

### Trade-offs

- `npm install @a9n-shoji/rvw` continues to select the prior stable while beta users opt in with
  `@beta` or the exact version.
- The workflow adds one explicit operator choice, but release verification rejects the dangerous
  version/tag combinations before registry staging.
- Other prerelease channels such as `rc` require a separate decision instead of silently sharing the
  beta policy.

## 2026-08-31: Keep Structure Node cards compact and disclose complete content on demand

Status: The details-overlay choice is superseded by “Keep Structure Nodes fixed and scroll overflow
in place.” The `kind` deprecation in this decision remains current.

### Problem

Fixed-size Structure Nodes preserve a stable graph layout, but long labels and descriptions were
silently clipped. The source action also reserved a full right-hand column even though it occupied
only the first row, leaving scarce card space unused. The optional `kind` badge consumed another row
without consistently helping reviewers distinguish claims.

### Choice

Keep the graph's fixed Node dimensions and add an explicit details action to every Node. The action
opens a non-modal, scrollable canvas overlay containing the complete label, description, source
identity, and source action. Clamp the card title to two lines and description to three lines. Reserve
right-hand space only on the source-identity row so title and description can use the card width below
the actions. Stop rendering `kind` and tell new producers to omit it, while continuing to accept and
return the field for protocol and persisted-data compatibility.

### Trade-offs

- The stable graph geometry and reviewer layout survive without variable-height Nodes or reflow.
- Full content takes one explicit action to inspect, but the affordance is visible on every Node and
  the overlay remains readable independently of graph zoom.
- `kind` remains temporarily present in the data contract even though it no longer has viewer value;
  removing it can be considered with a future protocol-breaking change.

## 2026-08-31: Expand Structure Nodes in place for complete-content reading

Status: Superseded by “Keep Structure Nodes fixed and scroll overflow in place.”

### Problem

The separate canvas details overlay made complete content readable, but it moved the reviewer's gaze
away from the Node whose relationships they were tracing. Keeping graph context and content in two
different visual locations weakened the spatial reading model.

### Choice

Replace the separate details overlay with temporary in-place Node expansion. The expanded Node keeps
its width and top edge, grows only downward, removes title and description clamping, scrolls its own
content, and sits above every other graph item. It may temporarily overlap Nodes and Relations;
closing it restores the fixed card without changing canonical or session coordinates. The Node keeps
the canvas zoom instead of applying a separate local scale, so opening it does not shift or widen the
item under the reviewer's gaze.

### Trade-offs

- Reviewers keep their eyes on the same graph location and retain immediate relationship context.
- Temporary overlap can obscure nearby graph items, but only while the reviewer explicitly reads the
  expanded Node and the close action restores the map immediately.
- Edge geometry continues to describe the fixed graph card while expanded; the expanded Node covers
  the intersecting portions instead of causing a graph reflow.

## 2026-08-31: Keep Structure Nodes fixed and scroll overflow in place

### Problem

Even downward-only expansion changed the apparent graph shape and temporarily covered more of the
map than needed. The explicit expansion control also competed with the title in an already compact
card.

### Choice

Remove Node expansion and its action. Nodes keep their fixed graph dimensions at all times, render
the complete title and description, and scroll their own content only when it exceeds the card. The
source action stays fixed at the upper right while the text content scrolls beneath it. Wheel input
over an overflowing Node scrolls that Node only for an unmodified, primarily vertical gesture while
the Node can still scroll in that direction. Horizontal wheel input, Ctrl / Meta zoom, and outward
wheel input at the Node's vertical boundaries continue to control the canvas. Canvas wheel pan and
trackpad zoom use twice the prior sensitivity.

### Trade-offs

- The graph geometry never changes and there is no temporary overlap state to dismiss.
- Long content requires scrolling in a small viewport, but it remains inspectable without moving the
  reviewer's gaze or adding a second UI surface.
- The complete title can occupy more than two lines inside the scrollable content; the fixed card
  height, rather than text clamping, remains the compact overview boundary.

## 2026-08-31: Resolve Structure source anchors against the latest PR head

### Problem

Structure source actions opened only the exact authoring commit, while Walkthrough references first
attempted a conservative mapping to the latest PR head. Under the default PR-wide review range this
made otherwise current Structure evidence look historical and prevented it from participating in the
active PR comparison.

### Choice

Resolve a clicked Structure anchor through the same unchanged-range, file-level, and unique-rename
rules used by Walkthrough references. A Node source action sends its stable Node ID; an Edge source
action sends its stable Edge ID and anchor index. The service reads the current Structure and resolves
the anchor currently owned by that locator instead of accepting mutable path and line coordinates as
identity. The code-tab context retains the locator and the last resolved anchor. Stale detection
compares the current locator-owned anchor and fingerprint, so another claim reusing the old range
cannot mask an update; re-resolution reads the current anchor again. A deleted locator is reported as
a removed source claim and cannot offer a re-resolution action.

A successful latest resolution uses the current global comparison when its destination is the
selected commit (including PR-wide review); a historical global range opens the latest exact file. An
uncertain mapping falls back to the Structure's exact source commit and reports that decision without
changing the global review controls. Structure and Walkthrough carry the same source-reference
context into the code tab: fallback reason, anchor SHA, latest-file action, resolving HEAD, and
fingerprint remain available after navigation. A later HEAD or locator-owned source-anchor change
marks that context stale and offers explicit re-resolution. Multiple anchors on one Edge use their
current array index; producers preserve surviving anchor order across same-claim updates rather than
introducing anchor-level identities.

### Trade-offs

- Structure and Walkthrough evidence now agree on what “current source” means.
- Resolution remains click-time and ephemeral; no resolved OID or line is stored in Structure data.
- Stable Node and Edge identities make actual anchor moves re-resolvable without adding persisted
  source-reference records; reordering an Edge's anchors is intentionally not identity-preserving.
- The latest-file action deliberately opens only the known latest file without claiming a mapped line;
  the fallback view continues to preserve the verified anchor.

## 2026-09-01: Export Structure from the browser presentation session

The interactive two-line Edge-label clamp below is historical and superseded by “Separate the authored
explanation backbone from the reviewer's active lens.” The complete-artifact export boundary and the
remaining SVG/PNG choices stay normative.

### Problem

Structure is useful as a spatial review document, but its interactive canvas cannot be shared outside
rvw as one complete image. The production viewer mixes SVG Edge paths with HTML Nodes and relation
labels, and focus intentionally limits which labels are disclosed. Serializing the existing Edge SVG
or capturing the current viewport would therefore omit content and preserve navigation state that is
not part of the Structure document.

### Choice

Extract Structure geometry, source presentation, label collision avoidance, and bounds into a shared
render model. Build export models from the current pane's Node positions while ignoring focus, depth,
selection, viewport, and Node scroll position. Require all Nodes, Edges, and Edge labels before an
export can succeed.

Serialize that model as a standalone SVG made only from SVG primitives, escaped text, resolved theme
colors, and embedded metadata. Give each Edge change presentation an explicit same-color arrow marker
instead of requiring context-dependent SVG paint, and keep the origin cue inside each notation shape.
Keep fixed-size notation-specific Node cards; prioritize Node title content and ellipsize overflow.
Share Edge-label placement and collision handling between the interactive Viewer and export, but give
them explicit text policies: clamp Viewer labels and their geometry to two lines, while wrapping every
exported Edge label without ellipsis and expanding its collision box to retain the complete text. Derive PNG
only by rasterizing the same SVG at a preferred 2x scale, with conservative dimension and pixel
budgets. Place the Export menu between the existing reference and delete actions because it operates
on the complete Structure document. Do not add a backend endpoint, database state, CLI capability, or
dependency.

### Trade-offs

- SVG Nodes are a close primitive-based representation of the HTML cards rather than a DOM snapshot,
  so small font-metric differences can remain across systems that open the SVG.
- Fixed-size exported Nodes cannot expose arbitrary description length; a future explicit expanded
  mode would need a separate layout contract.
- Dense graphs keep every Edge label and mark unavoidable collisions instead of changing Node
  positions or silently removing claims.
- PNG may be downscaled or rejected for extremely sparse manual layouts; SVG remains the lossless
  fallback.

## 2026-09-01: Let browser navigation leave rvw without confirmation

### Problem

The persistent `beforeunload` guard interrupted every close, reload, and external navigation from a
Pull Request review, even though review state is reconstructed from local application state. It also
continued to interrupt navigation from the Pull Request list when an in-memory comment draft existed.
The browser-owned warning therefore added friction to ordinary viewer navigation and could not explain
which state, if any, motivated the warning.

### Choice

Do not register a `beforeunload` guard. Browser-tab close, reload, and navigation leave rvw without a
confirmation dialog, including while a comment draft exists. Keep the independent `pagehide` viewer
release notification and heartbeat timeout used to stop automatically opened servers; lifecycle cleanup
does not require blocking browser navigation.

This supersedes the browser-tab confirmation portion of the 2026-08-09 document-tabs decision.

### Trade-offs

- Closing or reloading a tab with a comment draft no longer receives a last-moment browser warning.
- Navigation is predictable and remains under browser control without a generic interruption.
- Best-effort viewer release and timeout fallback continue to clean up automatically opened servers.

## 2026-09-01: Bound viewer work by destinations and domain revisions

### Problem

Comment placement was fetched once per comment and destination. A two-sided document could therefore
issue two HTTP requests and repeat commit validation, changed-file discovery, and document reads for
every comment. The collapsed comment sidebar still mounted all cards and started another request per
thread. Structure backlinks repeated a tree and copy-aware diff for each opened file. Finally, one
global change sequence invalidated PR documents, comments, Walkthroughs, Structures, search, and
placement together; a reply could re-run immutable Git reads and reconstruct unrelated viewer state.

### Choice

Make placement a bounded application operation. One batch accepts ordered comment IDs and up to four
document, commit, or Walkthrough destinations. It preserves first-seen comment order, reports missing
IDs, accepts the complete comment set held by the viewer without a 500-item product limit, uses a
fixed comment concurrency of four, and shares request-scoped Promise caches for commit
availability, changed-file pairs, and documents. Document panes send new and old destinations
together and include only repository-file or Pull Request Markdown targets matching the pane kind.
An expanded sidebar sends the stable set of all non-PR targets independently of its unresolved /
resolved presentation filter, and the browser no longer uses the compatible single-comment endpoint.
Placement query identity contains comment ID plus target,
destination identity, and the relevant mutable-document fingerprint or revision; post timestamps are deliberately
excluded. Batch input is sorted by stable comment ID so `updatedAt` display reordering does not change
placement identity, and current comment content is joined after placement lookup.

Keep the Comments shell mounted while collapsed so PR-level composer text, filter, and selection
state survive a temporary collapse. Gate the expensive thread list and placement query on expansion.
PR-wide comments are excluded from both placement batches because they have no document annotation.

Compute Structure backlinks as one source-OID reverse index keyed by the current Structure
ID/`updatedAt` fingerprint. The index returns before Git work when there are no Structures, reads the
target tree once, and runs one copy-aware comparison per distinct Structure source/target pair. The
path endpoint remains a compatibility projection of the same index. Wait for the Structure summary
list before enabling the browser query, and let fingerprint changes be its only refresh trigger; the
domain poll and successful Structure deletion do not also invalidate the old fingerprint query.

Keep the global change sequence for compatibility and add independent Pull Request metadata,
Pull Request title/body content, comment, Walkthrough, and Structure revisions. Initialize them from
the existing sequence during migration and advance only the domains changed by each logical
transaction. No-op synchronization advances neither Pull Request revision, and status-only changes do
not discard PR Markdown or search. Location changes do not discard PR Markdown, while repository search
is handled with the other Git-backed queries below. Viewer polling invalidates only queries owned by
changed domains. After a Pull Request refetch, compare the saved local repository path and Git common directory;
only an actual location change invalidates that PR's Git-backed tree, changed-file, repository-document,
diff, search, Structure-index, Mermaid-peek, and repository-file placement queries. This repairs cached
missing/object availability without putting the broad Pull Request revision into every immutable query
key or making status changes repeat Git work. Comment mutations cancel the exact in-flight query and
propagate its abort signal to HTTP, then update the stable Pull-Request comment cache from the canonical
thread. The updater preserves
unrelated object identities, restores `updatedAt DESC` order, and seeds a cache that was not yet loaded.
Immediately after that local update, start but do not await a comments-query invalidation as a cheap
consistency barrier. Errors invalidate the same query. Do not infer causality from a client-side local
revision credit: the barrier recovers the complete initial list, external writes, reversed concurrent
mutation responses, and server ordering from the canonical server snapshot. Walkthrough comment labels
derive their mutable title from the current summary by stable Walkthrough ID. Immutable OID/path/range
queries use infinite freshness only when their complete identity is in the key. Placement batch queries
also propagate cancellation through their HTTP request. Delay the stable comments query until the
initial domain-revision snapshot exists so an external write cannot be swallowed by baseline adoption.
Read the global change sequence and all domain revisions in one SQL snapshot. Pull Request views read
their row and revision vector in one short transaction before Git commit enumeration. Refresh responses
therefore never combine an older row with a newer revision vector. Before adopting a refresh, cancel the
stable PR and heartbeat queries and reject a response older than the already observed sequence. Keep the
PR query infinitely fresh so focus does not repeat commit enumeration.

Use a SHA-256 fingerprint of the exact `Pull Request.md` title/body text as the per-PR content token.
PR Markdown document, search, and placement requests send the expected fingerprint and responses identify
the fingerprint actually read; the server rejects a mismatch with `STALE_CONTENT`. They do not retain
document or placement data across that fingerprint boundary, while placement continuity remains available
for comment-set changes inside one content epoch. Sidebar
placement includes the Walkthrough revision only when a Walkthrough target participates. Batch sync
advances the comments revision only when a reply was newly inserted or resolution actually changed;
an idempotent retry reuses its post without producing revision churn. When a document placement key
changes with the current target set, retain the previous response while loading and join only comment IDs
still present in the current comment list, keeping surviving annotations visible without resurrecting a
deleted thread.

Take the initial domain-revision snapshot before enabling Pull Request metadata, comments,
Walkthrough, or Structure queries. When a later revision or repository-location change invalidates a
stable query key, cancel its current fetch before invalidating it. This creates a new fetch generation
even when the old query has no cached data, so completion of an older initial request cannot clear the
newer invalidation. Propagate the query abort signal through mutable and Git-backed HTTP reads where
available.

Treat batch placement failures according to their scope. Validate repository-backed destinations once
before comment workers begin, and keep destination or unexpected internal failures batch-wide. Convert
an expected unavailable source commit discovered while resolving one comment into a destination-scoped
failure on that comment's result. The sidebar renders that error with the affected thread, including
only when its resolved/unresolved filter makes that thread visible, while healthy placements and
annotations remain usable. Expose an affected-thread retry and, after successful refresh, invalidate only
placement queries whose cached result contains item failures. End optimistic annotation state once the
canonical batch settles even if its result is outdated or failed.

### Trade-offs

- A placement response is larger than one old per-comment response, but request count and Git work are
  constant with respect to comments sharing the same sources and destinations.
- Request-scoped caches intentionally do not become process-global caches, so separate HTTP requests
  still revalidate their own Git inputs and cannot leak state across repositories or PRs.
- Domain revisions add write-path bookkeeping and migration state, but preserve the existing polling
  and global sequence contract without introducing WebSockets or another synchronization model.
- Separating PR content from other metadata adds one revision, but prevents status churn and
  no-op refreshes from rebuilding PR Markdown, search, or placement.
- Repository location is deliberately handled by value comparison after the scoped PR metadata refetch
  instead of another persisted revision. A location change invalidates all cached Git availability for
  that PR once; ordinary metadata changes do not.
- The Structure index may contain entries for files not currently open. It avoids repeated tree/diff
  processes and is shared across panes, while remaining derived and non-persistent.
- Local canonical cache updates make UI mutations immediate. Each mutation starts one immediate,
  lightweight comments consistency GET, but no document, search, or placement work; the subsequent
  domain poll may revalidate comments again after observing the same server revision. This replaces
  stateful causal bookkeeping with an explicit consistency boundary. External writers are also
  observed on the existing one-second poll and reconciled through the same domain-specific query.
- Cancel-before-invalidate adds a second explicit cache operation at mutable generation boundaries,
  but prevents a no-data in-flight Promise from being reused as the refetch for a newer revision.
- Per-comment placement failures make the batch response slightly richer and can leave one thread
  without derived location, but they avoid expanding a recoverable source-ref problem into a complete
  sidebar or document-placement outage.

## 2026-09-05: Fence logical comment watchers and revalidate historical events

### Problem

The durable watch cursor lived only in a task-private SQLite database, and the driver lock was scoped
to that state path. Starting a newer task with another state database therefore did not revoke an older
task. Accidentally resuming the old cursor replayed historical post events as pending work. Auto-ack
already re-read each thread, but ignored its current resolved state, so replay could create or restore
acknowledgements and dispatch many fresh workers for work that was no longer actionable.

### Choice

Keep cursor and retry state task-private, but add a small rvw-database table that assigns each logical
watch task ID a monotonic generation and records when it is superseded. A new task explicitly activates
once; repeated activation of that same active task is idempotent, while resume only verifies the stored
task ID and generation. Retaining superseded registrations is necessary to distinguish a crashed
activation retry from an old task attempting to reclaim ownership. Legacy task states without a bound
generation fail closed.

Verify authority before driver startup, reconnect, and pending-work pumps. Move repository writer
reservations into the rvw database and combine active-generation verification with shared-key
acquisition in one immediate transaction, while retaining only a recovery mirror in task-private
state. Activation leaves prior-generation reservations intact. Completion, failure, and recovery may
release an exact task/generation/lease reservation even after supersession. Carry the same fence into
acknowledgement reply/edit transactions so a concurrent activation cannot race a successful
verification. Keep the opaque watch cursor unchanged as only the event-stream position.

Treat each post event as a historical fact. Auto-ack uses the fresh thread as authoritative current
state, durably marks resolved or missing operations skipped, and filters them from the actionable event
and operation payload. A mixed batch continues with its unresolved operations. After the final skip in
an all-non-actionable batch, auto-ack completes the lease through the same shared-release boundary and
produces only a non-dispatchable diagnostic. A crash between skip and completion leaves no actionable
operation and recovery can safely finish the empty lease.

### Trade-offs

- The rvw database retains one short registration row per activated logical watcher, which is the
  minimum history needed for idempotent activation without allowing a superseded task to reactivate.
- Drivers perform periodic authority reads and acknowledgement writes include a fence check, adding
  small local SQLite/CLI overhead in exchange for revocation across independent task-state paths.
- Shared writer rows add one rvw CLI round trip at reservation and release boundaries. This is the
  authoritative cross-state exclusion point; the task-local unique index remains defensive only.
- Existing task state remains inspectable for recovery diagnostics, but cannot resume automatically;
  the safe migration path is to initialize and explicitly activate a new logical task.
- Supersession prevents new claims, acknowledgements, delegation, and write reservations, but is not
  distributed cancellation for a lease already delegated and write-reserved before activation; that
  in-flight work may reach a safe boundary.

## 2026-09-06: Put Structure destinations on the browser reading trail

### Problem

Structure kept focus, Region drill, mode, and camera in a pane-local session stack while documents and
source references used browser history. After Regions → Graph → source, browser Back could reopen the
Structure tab but could not restore the spatial destination that motivated the source check. Keeping
both stacks would also make Structure Back and browser Back disagree after mode, hop, or camera changes.

### Choice

Use the existing namespaced browser reading entry as the only navigation stack for explicit Structure
destinations. A runtime-validated Structure locator records Graph / Regions mode, focus and hop lens,
framed Region, exact Edge selection, both cameras, their surface sizes, artifact revision, and
graph/Regions geometry basis. Stable semantic Node and Region camera frames are reprojected on current
geometry. Renderer-derived Fit bounds are reused only when artifact revision and exact Node geometry
still match. A raw manual viewport is restored only when its layout basis and exact manual positions
still match; pane-size changes preserve its world center.
Stale Node, Edge, Region, or camera-frame IDs are reconciled against the current artifact rather than
reviving removed facts.

Opening or activating a Structure, focusing a Node, a changed Home destination, and Region / Context /
exact-Edge drill-down push entries. Graph / Regions toggles, hop changes, pan, zoom, Fit, center, drag,
layout reset, Guide disclosure, transient relation selection, and poll reconciliation replace the
current snapshot only. Before a Structure source action pushes a file destination, the current snapshot
is synchronized atomically. Applying Back or Forward invalidates source/reference resolutions started
from an older destination, so a delayed response cannot overwrite the restored reading state. The
Structure Back control delegates to browser Back.

Store the latest snapshot per pane and Structure so generic document navigation can snapshot an active
Structure instead of degrading it to a scroll locator. Moving a Structure transfers this snapshot with
its pane session. An unfocused pane may update its own stored snapshot but must not replace the global
current history entry. Restoring an older entry resolves its identity to the latest open Structure tab,
or to the latest fetched Structure summary when reopening a closed tab, so historical title/source
metadata cannot overwrite the current document object.

### Trade-offs

- Back can cross from a Structure to the preceding document, which makes it consistent with the rest of
  the reading workspace rather than a private graph-only undo control.
- `history.state` is session-only and intentionally not a shareable Structure deep link.
- Camera snapshots add bounded state to each explicit reading entry, but coordinates, focus, and manual
  layout remain reviewer state and never enter the Structure protocol or database.

## 2026-09-08: Separate Structure Node selection from camera navigation

### Problem

Graph Node activation selected the claim and immediately fit its 1-hop neighborhood. Repeatedly
selecting Nodes therefore panned or zoomed the camera on every click and destroyed the reviewer's
spatial memory. Selection state and navigation intent were represented by one handler even though
initial Home and cross-document navigation still need explicit camera positioning.

### Choice

Treat a Node single click, pointer tap, or keyboard activation as passive selection. It updates the
focus/highlight lens, clears conflicting transient selection, and replaces the current reading snapshot
without changing the viewport. Do not delay selection or introduce click-disambiguation timers.

Treat a Node double click as a one-shot navigation command. After normal selection has occurred, frame
the clicked Node and its exact factual 1-hop neighborhood with the existing renderer-derived bounds,
padding, animation, and shared local-frame maximum zoom. Push only that camera destination into browser
reading history. This creates no persistent focus mode and does not constrain later pan or zoom. Keep
initial Home framing and file-to-Structure backlink centering unchanged because those operations locate
targets whose graph position is not yet known to the reviewer.

### Trade-offs

- Double click is less discoverable than automatic camera motion, so each Node exposes a concise hover
  hint without adding toolbar or mode UI.
- Back after a double click restores the pre-navigation camera while retaining the selection established
  by the preceding click; a passive selection alone does not add a history step.
- The existing local-frame scale cap also prevents a one-Node neighborhood from zooming excessively,
  avoiding a separate isolated-Node policy.

## 2026-09-08: Derive compact local Structure maps without mutating the full map

### Problem

The first selection/navigation split stopped single-click camera jumps, but `focusId` still served as
both the selected claim and the center of hop filtering. In 1-hop or 2-hop view, selecting another
visible Node therefore changed membership implicitly. Hop filtering also reused full-map coordinates,
routing obstacles, and label slots, leaving large holes where hidden Nodes had been and allowing
invisible facts to displace visible relations. The one shared position map meant a local drag could
silently change later All/export geometry.

Dense relation labels exposed a related ordering defect: the planner exhausted distant candidates at
the normal width before trying a nearby complete wrap. Displaced association guides avoided cards but
could run alongside their own or another Edge for a long distance, and the final exhausted path could
drop a label without an observable diagnostic. Large Region member grids also stopped relation-aware
ordering early enough that stable Node IDs could place a hub at a corner.

### Choice

Keep selected Node and local center as separate reviewer state. Single click, tap, or keyboard
activation changes only selection and detail emphasis. An explicit 1-hop/2-hop choice derives the
local center from the selected Node; selecting the already active depth is a no-op. In All, double
click (and its explicit keyboard/touch action) selects and frames factual 1-hop without leaving All or
changing full geometry. In a local view, that action selects, recenters at the same depth, derives one
new local layout, and frames 1-hop.

Treat the full layout/manual positions and All camera as the persistent orientation map. A local view
contains only Nodes within undirected factual distance and all real induced Edges. It owns a bounded,
separate position map derived from full-map directions and ordering while compacting hidden-space
gaps. Hidden elements do not participate in routes, labels, collision obstacles, or bounds. Local drag
and Reset update only local positions. Returning to All restores its positions and camera exactly;
export always rebuilds the complete graph from full positions. History snapshots include selection,
local center, active/local geometry identity, and both camera states, while the parser continues to
accept legacy snapshots that only contained `focusId` and one geometry key.

Rank, branch, convergence, backbone, and Region projection use factual adjacency as the semantic
score; stable IDs resolve only remaining symmetry. Region member optimization remains bounded but no
longer abandons relation-aware placement solely because a Region crosses the former small-grid limit.

Compare complete normal and compact label boxes in one finite proximity-first candidate set. Rank a
candidate by the actual rectangle-to-own-route distance before wrap and secondary route costs, and
prefer moving along the Edge before increasing perpendicular displacement. A displaced guide begins
with a short lateral departure and strongly penalizes long collinear or near-parallel overlap with any
Edge or prior guide; an isolated point crossing is allowed when it keeps the association shorter and
clearer. Exhaustion produces a stable visible fallback plus diagnostics, never a missing label.
Automatic layout may respond to spacing pressure with at most two bounded retries, moving only the
x/y bands implicated by unhealthy labels while preserving the chosen anchor exactly; manual positions
are never moved by that feedback. Keep the diagnostic payload machine-readable (`edgeDistance`,
`leaderLength`, `maxParallelOverlap`, `crossingCount`, `usedCompactWidth`, `spacingPressure`, and
`fallbackReason`) so fixtures can distinguish a healthy nearby placement from a visible last-resort
fallback without inspecting pixels.

Geometry changes are computed once per intent. Nodes and labels transition with the route layer over
the same 200–300 ms window, reduced-motion applies the final state immediately, and a newer interaction
invalidates older animation intent.

### Trade-offs

- Local and full geometry consume two bounded position maps in session/history state, but Structure is
  already capped and no unbounded center/depth cache is retained.
- A local map is intentionally not a crop of All, so exact screen coordinates differ; preserving
  direction, order, the center's screen position, the minimap, and exact All restoration provides the
  stronger mental-map contract.
- Evaluating guide overlap and both wrap widths adds bounded planner work. Finite candidate tables,
  diagnostics, and performance fixtures keep that cost visible rather than disabling correctness at a
  hidden Edge-count threshold.
- A manually arranged obstacle wall can make every obstacle-safe association guide topologically
  impossible. The emergency shelf keeps the label visible and emits the least-conflicting direct
  guide with `fallbackReason: emergency`; automatic maps first receive bounded spacing retries, while
  reviewer-owned manual positions are never moved to conceal the condition.

## 2026-09-11: Discover Walkthroughs through a bounded local CLI list

### Problem

Walkthrough get/update/delete required a stable URI, but an Agent that knew only a registered Pull
Request could not discover those URIs through the public CLI. Remembered conversation state or direct
SQLite inspection was therefore the only way to find existing explanations, making duplicate
publication likely. The earlier review-composition decision explicitly documented that limitation.

### Choice

Add the additive `walkthrough.list` capability and
`rvw walkthrough list <PULL_REQUEST> --json [--limit <N>] [--offset <N>]` without changing protocol
version 5. Resolve only already registered PR URLs or globally unique numbers through the same
application policy as comment list. Query a lightweight page directly from saved metadata, ordered by
`created_at DESC, id DESC`; include historical source OIDs and return canonical existing refs. The
response contains cached PR identity, `id`, `ref`, `title`, `sourceOid`, nullable `authorLabel`,
`createdAt`, and comment-list-shaped page metadata. Body, references, diagram bindings, source
resolution, GitHub sync, Viewer state, and mutations remain outside discovery.

Route the operation through both direct database fallback and the running-runtime Agent socket using
one service and input schema. Skills page through list when an exhaustive existence decision matters,
then get plausible candidates before choosing reuse or an authorized in-place update. A known exact URI
does not require list, a title is not identity evidence, list/get do not form a fixed snapshot, and reads
do not grant mutation authority. This supersedes only the earlier statement that general Walkthrough
discovery was unavailable; the composer and single-Artifact producer boundaries remain unchanged.

### Trade-offs

- Offset pagination is consistent with comment list and simple for local, static discovery, but callers
  must collect required pages before concurrent mutations if they need a complete set.
- A count query plus bounded metadata query avoids loading full bodies and references; no migration or
  new stored summary fields are needed. The existing PR/created-time index supports the primary order,
  while stable ID is the deterministic tie-break.
- Historical source OIDs can describe stale or still-useful explanations. The list reports them without
  deciding validity; only get plus source inspection can establish whether the subject should be reused.

## 2026-09-13: Cache the current Pull Request approval count for the workspace index

### Problem

The workspace index showed local review artifacts and GitHub lifecycle status, but not whether a Pull
Request already had approving GitHub reviews. Fetching reviews while rendering each row would violate
the index's offline and bounded-read guarantees, while counting every historical `APPROVED` review would
over-count reviewers whose latest review changed.

### Choice

Request GitHub CLI's `latestReviews` field during normal Pull Request synchronization and the existing
explicit bulk status refresh. Count entries whose latest state is `APPROVED`, cache the non-negative count
in nullable `pull_requests.github_approval_count`, and expose it through the SQLite-only summary model.
Existing rows remain `NULL` until a successful synchronization. The index renders a green
`<count> Approved` badge immediately after the lifecycle badge only when the cached count is greater than
zero.

### Trade-offs

- Approval counts remain available offline but describe the last successful synchronization.
- Zero approvals and not-yet-synchronized legacy rows intentionally have the same absence of a badge.
- The bulk status refresh retrieves one additional bounded GitHub field but preserves its existing
  candidate set and maximum concurrency of four.

## 2026-09-14: Count the latest opinionated review instead of the latest review event

### Problem

GitHub exposes both `latestReviews` and `latestOpinionatedReviews`. The former returns each reviewer's
latest review event, so a `COMMENTED` review submitted after an `APPROVED` review replaces the approval
in that connection even though GitHub still considers the Pull Request approved. Counting
`APPROVED` entries in `latestReviews` could therefore cache zero for a currently approved Pull Request.

### Choice

Resolve the Pull Request through `gh pr view` as before, request its node ID, and use authenticated
`gh api graphql --hostname github.com` calls to read every page of `latestOpinionatedReviews`. The
explicit hostname keeps `GH_HOST` for a GitHub Enterprise account from redirecting the follow-up
request away from the github.com Pull Request. Count entries whose state is
`APPROVED` and use that count for normal synchronization and explicit bulk status refresh. Reject a
missing node, malformed response, or invalid pagination cursor instead of caching a partial count.

This supersedes the `latestReviews` field choice in “Cache the current Pull Request approval count for
the workspace index.” The nullable SQLite cache, synchronization triggers, bulk candidate set,
maximum concurrency, and badge presentation remain unchanged.

### Trade-offs

- Each synchronized Pull Request requires at least one additional `gh api graphql` process, but this
  preserves `gh pr view` reference resolution, including repository redirects, while using GitHub's
  purpose-built current-opinion connection.
- Pagination removes the previous implicit 100-reviewer ceiling at the cost of additional calls for
  unusually large review sets.
- Comment-only and pending reviews no longer erase a current approval from the cached count; dismissed
  or superseded opinions continue to follow GitHub's own connection semantics.

## 2026-09-20: Preserve one case from composition through explanation

### Problem

The composer already minimized joins and passed bounded questions, but its brief could omit the
reader's missing context and the input or event to follow. The Walkthrough guide could accept a
sequence of individually concrete questions without explaining how the output at one stop reaches
the next. Earlier evaluations checked planning, exact anchors, and diagrams; these do not establish
that a first-time reader can follow the case or predict a changed condition.

### Choice

Choose local entry context, a case with starting conditions, essential handoffs, and a meaningful
endpoint before splitting a behavioral subject. Pass those decisions to the producer as flexible
internal authoring notes. Proposed conditions and paths still require independent source verification.
Follow the same case across requests, saved state, callbacks, and later reads; describe important
variants as changes to its conditions. A failure or conflict may be the main case. Explain design
choices with concrete effects on callers, checks, consumers, or saved data.

Use the existing body, scope, descriptions, references, and diagrams. No Artifact type, public field,
DB model, CLI/API, or Viewer behavior changes. PR-wide file maps, contextual-read authority, explicit
production intent, sequential recomposition, source exactness, and producer rejection remain intact.
A relation question can remain a Structure and a local change direct code. This refines the existing
Skill strategy, not the product architecture.

### Validation and trade-offs

Compare content candidates from old and revised instructions at the same committed target and reader
assumptions, including fresh-context reading before source audit. Record generation, reader judgments,
schema/source/render checks, and native-host publication separately in
[the evaluation record](review-composition-evaluation.md). Additional context can increase length;
check the connections it adds rather than treating length or vocabulary as quality. Do not add a
fixed introduction or mandatory execution narrative. Reader navigation after opening source remains
a Viewer concern and is not resolved by these authoring instructions.

## 2026-09-20: Complete Agent pushes with PR synchronization

### Problem

The CLI already supported `pr sync`, and the viewer already polled local domain revisions to follow
new heads. The watcher mentioned synchronization after push but did not include synchronization in
its worker result contract, and its fix instructions ambiguously assigned final status-post editing
to the worker.

### Choice

Reuse `pr sync` without adding CLI fields, capabilities, or another GitHub polling loop. Make
synchronization part of completing an authorized rvw fix in both the general Skill and watcher.
The worker records the actual pushed commit as `pushedHeadOid`, synchronizes without comment updates,
and verifies `git merge-base --is-ancestor <pushedHeadOid> <returnedHeadOid>` exits 0. It then returns
the verified response head as `synchronizedHeadOid`; the parent independently checks inclusion before
posting success. This closes the stale-head success path for differently named and detached worktrees,
where the generic sync service does not compare local HEAD to the PR branch. Only the
parent edits posts. A transient failure retries synchronization with bounded backoff and preserves
the already-pushed work. Workers retain the pushed OID even in failure results and pass it into retry
handoffs. A successful push followed by failed synchronization or containment verification remains
incomplete. Retry transient sync failures or visibility lag up to three times per worker invocation,
waiting 2 seconds then 5 seconds. Completion replies use a verified exact commit through reply/edit;
the unchecked atomic sync-with-comment-updates path is not used for post-push completion.

The viewer keeps its existing behavior: latest selections follow the new head, historical selections
remain fixed, and document tabs stay open. Real CLI-to-viewer tests cover the existing socket, service,
Git, SQLite, and browser path without a manual reload.

### Trade-offs

- Synchronization takes the latest GitHub snapshot returned by the existing command. Final references
  use that response's head and must be verified against its source. Descendants of the pushed commit
  are accepted; exact OID equality is not required. Divergent histories and missing objects cannot
  count as successful completion.
- The automatic call belongs to the Agent Skill workflow; rvw does not observe arbitrary pushes made
  outside that workflow or start an Agent itself.

## 2026-09-22: Search-based code navigation

レビュー中の識別子から周辺実装へ辿るため、Tree-sitter WASMを同梱し、Gitのexact source commitに対する定義候補の探索を採用する。
外部LSPや言語環境のsetupを要求せず、既存repository-file、左右pane、reading historyへ接続する。候補をsemanticな確定結果とは扱わない。

- Ruby / JS / TS / JSX / TSXを標準対応する。言語設定と構文queryは内部dataとして共有する。公開plugin APIは設けない。
- local scopeの代入・引数と相対named import（別名を含む）を限定的な候補選択・順位付けに使う。型、実行順、Rails magic、完全なmodule resolutionは対象外。
- local heuristicの不完全さで通常定義を失わないよう、local候補だけで早期returnせず、commit指定のgit grepで候補fileを絞り、Tree-sitterで定義を確認する。解析結果は言語ID + blob OIDでcacheし、commitのpath配置とは分離する。
- 全commit索引は保持しない。snapshot方式は多数の同名宣言を繰り返し探索する場合に速いが、先行解析と索引cache・build queue・容量制御が増える。通常の探索を必要なblobへ限定する方式を、初回応答と保守の単純さから採用する。
- parserはisolated workerで実行する。入力・探索・cacheにresource budgetを設け、不完全結果は明示する。worker障害は実行中のfileだけを失敗させ、未実行のjobはfresh workerで継続する。
- 配布はNode/OS別native binaryを増やさず、CLI側へruntime・grammar・query・licenseを同梱する。browserへparserは配らない。

精度、cache、failureとresource budgetの詳細は[code-navigation.md](code-navigation.md)を参照する。

## 2026-10-05: Read cross-PR conversations in an expanded, PR-grouped feed

### Problem

Reviewers need to read and answer conversations across saved PRs without opening each PR or expanding
individual thread summaries. Live replies and resolving a thread must not unexpectedly move the reading position.

### Choice

Add a Comments view beside the existing PR index. All root posts and replies are expanded by default,
grouped by PR, with group/thread/global collapse controls. A SQLite-only filtered index returns ordered
thread IDs and PR metadata; only displayed PR groups load full conversations through the existing comment API.
Groups are progressively loaded in units of 20, without splitting a PR, up to 1000 PRs before requiring narrower filters.
Order and filter membership are a reading snapshot, explicitly reapplied, while canonical comment bodies and
state update independently. Reuse the existing comment mutations and reply draft keys rather than a second comment model.

Comment links identify the PR and thread, restore its exact source or current-document mapping, and expose
resolved threads in the sidebar. Initial deep-link navigation replaces the viewer's initial history entry,
so Back returns directly to the feed. Keep the visited feed mounted but inactive during PR review to retain
scroll, expansion, and input state. The viewer's existing reading history and commit scope remain independent.

### Trade-offs

Full conversation readability takes priority over virtualizing individual posts. A single unusually large
PR can therefore load many posts; the API bounds PR groups rather than splitting a conversation.
The index does not compute Git-backed Outdated status; placement is resolved when opening the PR.
Explicit reapplication delays new group/thread visibility and filter removals, with a visible update action,
to preserve the reviewer's reading context. This extends the PR-only workspace entrance in section 10;
no new comment state, GitHub synchronization, agent runtime, or persistent workspace entity is introduced.

## 2026-10-05: Keep initial comment navigation and deleted reply drafts independent of refreshes

Initial comment links are consumed once per mounted route, with a separate attempt for an explicit retry after failure. Background query recovery must not reopen the link or replace the user's reading history. History replacement is an argument to that navigation, not shared mutable state. Feed code targets open their exact source commit; ordinary sidebar target mapping retains its existing behavior.

Reply drafts remain in the existing store after external thread deletion. An app-level recovery panel observes complete comment lists for PRs with nonempty reply drafts, independent of feed filters and mounted groups. It offers readable text, clipboard copy, and explicit per-draft discard. This adds polling only for PRs with unsent replies and avoids silently discarding text or leaving inaccessible drafts behind the unload guard.

## 2026-10-31: Clear dependency advisories with bounded compatibility overrides

### Problem

The default branch had nine open Dependabot alerts. A full `pnpm audit` also found advisories absent
from that open-alert list, for fourteen total across DOMPurify, KaTeX, Vitest's mocker,
brace-expansion, Zod, the Hono Node adapter, and minimatch. Bundled runtime dependencies make a source
update and a rebuilt rvw release necessary for consumers to receive runtime fixes.

### Choice

Update DOMPurify to 3.4.17, Vitest to 4.1.12, brace-expansion to 5.0.12, Zod to 4.6.7, and
`@hono/node-server` to 2.1.5. Keep Mermaid 11's renderer and binding contracts, but override only its
KaTeX dependency to 0.18.2: Mermaid 11 still requests the vulnerable 0.16 line, while the
[KaTeX advisory](https://github.com/advisories/GHSA-238p-pmpm-9mq7) requires at least 0.18.2. Exercise
fraction rendering in both inline and expanded Mermaid diagrams in the browser suite. Remove this
override when a separately validated Mermaid upgrade requests a fixed KaTeX version itself.

Override minimatch versions below 11.0.1 to exactly 11.0.1 because ESLint and typescript-eslint still
request 10.x, and the [globparts advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) has no
patched 10.x release. The repository's full lint and test gates validate those consumers. Remove the
override once their dependency ranges select a fixed minimatch without it.

Retain the 72-hour release wait, provenance downgrade checks, lockfile revalidation, and exact build
approvals. The selected versions meet these policies without new exclusions. Run `pnpm audit` for all
severities in the main CI test job and before release staging so advisories fail explicitly rather
than relying only on GitHub's open-alert list.

Enable GitHub-managed CodeQL default setup for Actions, JavaScript/TypeScript, and Python, and enable
Dependabot Malware alerts in repository settings. Keep those scans managed by GitHub rather than
adding a second CodeQL workflow. Secret scanning and push protection are already enabled.

### Trade-offs

The two overrides deliberately cross upstream dependency ranges and need compatibility checks when
their consumers change. Audit gates require the npm advisory service and may block an otherwise
unrelated change when a new advisory is published or the service is unavailable. Existing published
rvw bundles remain affected until a new release is built and approved through the release workflow.

## HTML Walkthrough authoring and precise comments

New Walkthroughs use one static `html-preview` fence; the existing body and reference protocol stays compatible. No comment mode is added. HTML comments store DOM paths and optional text endpoints in a nullable target field, plus the existing document hash. Paths are only resolved against the unchanged document. Any body change makes these anchors Outdated; we do not guess a new target or retain historical bodies. Legacy line comments keep their existing mapping. This supersedes the line-only HTML anchor rule in section 5.4.

HTML comments use the exact browser text selection across cells and rows, without a cell/row/table chooser or automatic expansion to a larger element. Hover comments remain available for visual elements and empty cells. The preview uses warm neutral surfaces, restrained borders, and readable typography inspired by document artifacts; authored CSS still takes precedence over baseline typography.

HTML preview layout stays author-owned: the viewer adds no inner wrapper padding or paragraph/table/blockquote/pre spacing. Shared CSS retains theme colors, basic typography, reference chips, and interaction styles. This avoids compounding viewer padding with authored page padding and heading margins.

## Static artifacts own their design and local assets

This supersedes the earlier warm-neutral artifact styling and fragment-only/font-prohibition rules. rvw provides a viewport and review UI, not a report design system. Defaults have low specificity; authored document typography/palette/layout remain intact. HTML-only documents use pane width; Markdown widths stay unchanged.

Keep Walkthrough and html-preview as the model/storage envelope. Accept parsed standalone documents without stripping html/head/body. Add optional bounded asset envelopes over the existing CLI/socket protocol and store decoded bytes in a per-Walkthrough SQLite BLOB table, transactionally with content. No files need to enter Git, and no filesystem paths reach the server. Omitted assets preserve; explicit assets replace; cascade deletion cleans up. Immutable existing paths require changed resources to use new names, making content changes explicit. Hash-checked, PR-scoped reads prevent mixing a stale document with new asset bytes.

Use css-tree AST parsing instead of regex relaxation. Permit only bundled raster images and WOFF2 in CSS resource positions; no external URL, import, local font lookup, executable function, or unparsed syntax. SVG continues inline under the existing allowlist; uploaded SVG and external stylesheets remain unsupported. Font headers and declared size bounds are validated, with browser font decoding as a final boundary. Parent resolves bytes into data URLs; CSP permits data fonts/images but continues denying scripts/network/frames/forms. No generic hosting or runtime is introduced.

## 2026-11-01: Shard E2E across isolated CI runners

The PR #116 baseline spent 6m23s of its 8m04s critical job in serial build/E2E. Run quality/unit checks
and four file-level Playwright shards concurrently. Each shard owns its servers and runner; retain
one worker and file-local order because the fixtures are mutable. Reuse the required `test` name as
an always-running aggregate that fails unless quality and every shard succeed, including on skipped
or cancelled dependencies. Keep all existing tests and platform/security checks. GitHub-native
failure artifacts preserve debugging evidence for seven days. This increases runner setup/build
minutes but avoids a worker-isolation rewrite or a cache correctness dependency; see `ci.md`.

## 2026-11-01: Balance eight E2E shards by file duration

The first four-shard run reduced CI to 3m19s, but the largest shard took 3m15s and serial quality/unit
checks took 2m10s. Native eight-way sharding produced an empty shard and a 68-test shard. Replace it
in CI with deterministic longest-file-first assignment using committed timing hints and automatic
filesystem discovery. Unknown files receive a conservative default estimate and are always included;
stale hints cannot select removed files. Preserve file order and one worker per isolated runner.
Split quality and unit/integration into independent jobs; require both plus all E2E shards at the
existing `test` gate. Download only Chromium's headless shell. More runner setup work is acceptable
for shorter feedback on this public repository; no tests or platform/security gates are removed.

## 2026-11-01: Allow initial registration of closed and merged PRs

Post-merge walkthroughs and retrospective reading need the same registration path as active reviews.
Remove the open-only GitHub metadata guard and its allowClosed option; preserve the actual GitHub
state on initial registration. Existing cached opens, refresh behavior, comparison-base semantics,
and the default closed/merged list filter remain unchanged. This supersedes the Phase 1 open/draft-only
registration restriction.

## 2026-11-01: Render Walkthrough HTML as a document surface

A full HTML Walkthrough is a reading surface, not a card embedded inside another document card.
Use the pane width with a 1200px content maximum, remove the preview frame, toolbar and injected
inner padding, and leave authored layout intact. Mixed Markdown/HTML remains supported. Keep the
sandbox and source-line comment/reference contract unchanged; a visual is not a separate domain
entity or mandatory authoring unit. Text uses a selection cursor, while links retain their action
cursor. Comment affordances are compact and contextual, with keyboard focus and touch access.

## 2026-11-01: Share code reference chip styling across Markdown and HTML

Recognized rvw-ref anchors in sandboxed HTML receive the same chip CSS as Markdown references,
with bundled file icons, source location labels and focus affordances. Ordinary links and document
layout remain authored. Decorate attributes and pseudo-elements only in the parent-controlled load path so
selection comments and Pane Find keep their source mapping. No authored scripts or extra network
resources are enabled.

## 2026-11-01: Per-post change permission and PR-associated watch workers

Replace task-wide mode selection with a human-controlled `allowChanges` attribute on each post,
including replies. The checkbox grants scope; it never expresses edit intent. Agent commands cannot
set it. Keep comment resolution binary and independent. Record permission changes in the durable
post event log (preserving old sequences), re-read live permission before writes, and never roll back
already completed work merely because permission was revoked.

Split task-local batching into investigation and change-permitted lanes. Serialize the latter by PR
and retain the same PR worker across completed leases. Independent investigations read immutable
commits and reserve one runtime slot whenever at least two slots exist. Different PRs use separate
worktrees; shared head branches still share a writer reservation. Branch key normalization preserves
branch case and URL-encodes slash-containing names. Older repository-wide reservations block all
branches until released, including across watcher generations. Legacy task states remain readable for recovery and releasing reservations but cannot claim new work.
New watcher startup uses per-post permission; the removed mode option is rejected.

This supersedes the former task-wide same-PR blocking, repository-wide writer serialization, and
fresh-worker requirement for every change lease. rvw still never launches or manages an Agent.

Advance the public protocol to 7 and the private socket protocol to 9. Every bundled Skill requires
7 so an older watcher cannot silently interpret task-wide authorization as per-post permission.
Forward migration defaults old posts to false and preserves event sequences; install the updated
Skills and restart an old runtime before using the new workflow.

## 2026-11-01: Harden the personal local viewer boundary

Keep the personal-machine trust model without adding HTTP authentication. Reject framing of the
viewer, constrain scripts and connections to its own origin, and forbid inline scripts, eval,
workers, plugins, base changes and form submission. Allow inline styles for existing React and
Mermaid rendering, data/blob images for previews and exports, and bundled data-URL fonts. The srcdoc preview inherits the
parent CSP and retains its stricter script-free policy and sandbox. SVG responses retain their
separate sandbox CSP. Apply the production headers to browser fixtures so rendering tests exercise
the same constraints.

Limit API request bodies to 8 MiB before JSON parsing, including requests without Content-Length.
This leaves room for UTF-8 and JSON escaping of valid comment references while bounding buffering.
Apply the existing 200-reference domain limit at the HTTP schema boundary too. These changes extend
the security specification; shared-machine user isolation remains outside the product scope.

## 2026-12-06: Drop the minimatch override once ESLint selects a patched release

ESLint 10.16 requests minimatch `^11.0.5` and cross-spawn `^7.0.6`. typescript-eslint 8.74 requests
minimatch `^11.0.1`. Resolving those ranges selects minimatch 11.0.10 and cross-spawn 7.1.2, which clear
the advisories that 11.0.1 and 7.0.6 do not. This removes the `minimatch@<11.0.1` override recorded on
2026-10-31. That override pinned the vulnerable 11.0.1 line, and these consumers no longer need it. Keep
the Mermaid 11 KaTeX override. Mermaid 11.16.1 still requests DOMPurify `^3.3.3`; the lockfile resolves
that range to 3.5.1, which covers the later DOMPurify advisories, so no DOMPurify override is added.
