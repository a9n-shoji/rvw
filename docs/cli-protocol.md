# CLI protocol v8

この文書はAgentと自動化の実装者向けです。初めて使う方は[利用ガイド](usage.md)で、PRの登録とSkillの準備を先に行ってください。

Version 1 is the first public compatibility contract. Pre-public internal version numbers were not
released or supported; after the first public release, protocol versions only increase for breaking
changes and are never reused. Version 2 added the invariant that every declared Walkthrough reference
must be reachable from its Markdown body or Mermaid bindings. Version 3 adds post-level typed code
references to comment create, reply, edit, get, and synchronized replies, and advertises
`comment.codeReferences`. It also keeps the additive
`agent.transport`, `comment.create`, `comment.watch`, `comment.watchOwnership`, and `comment.edit`
capabilities. Optional
idempotency keys are additive fields and do not change existing callers. Version 4 adds required
nullable `lastModifiedBy` provenance to comment-post output so consumers can distinguish trusted
Agent and human write channels. Structure read, list, canonical preview, idempotent publish,
compare-and-swap update, and compare-and-swap delete are additive version-4 capabilities and do not
change existing command schemas. Version 5 makes nullable Structure `presentation` a required input and
output field and advertises `structure.presentation`; legacy saved graph JSON without the field reads as
`null`. Version 6 removes `presentation.regions` from public input and output. Old CLI payloads containing
that field fail strict validation; forward migration of saved data is separate from input compatibility.
Version 7 adds per-post `allowChanges` and events for permission changes. Version 8 adds
`github-artifact` to the closed union of targets returned by `comment get` and `comment list`.
An older consumer can encounter this variant while reading a PR even if it never creates artifact
comments. Upgrade consumers and all five bundled Skills together. They require version 8.

This protocol carries human review decisions from rvw's repository reading surface to an external
Agent, lets an explicitly authorized Agent record review findings, and lets that Agent publish a
source-anchored explanation or relationship map back to the human. It is not an
Agent-session, prompt, or browser-control protocol: the viewer stores durable review artifacts while
all navigation remains a human action.

Machine consumers always pass `--json` or JSON over stdin. Commands using `--stdin` read the single
JSON value until EOF; a trailing newline does not terminate input. Process callers must close stdin
after writing, and shell callers should use a pipe, quoted heredoc, or input redirection instead of
typing JSON into an already-running interactive command. A value that is not JSON is `INVALID_INPUT`
with `details.parse` set to the parser message. A value that parses but does not match the command
schema is a separate `INVALID_INPUT`. Successful commands emit one JSON value to
stdout. The long-running `comment watch` command is the only exception: it requires `--json-seq` and
emits RFC 7464 JSON text sequences. Progress and diagnostics go to stderr. Errors use:

```json
{
  "ok": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "suggestions": []
  }
}
```

The authoritative schemas live beside the CLI commands in `src/cli` and are covered by contract
tests. This document describes the same public contract so consumers do not need to inspect the
implementation.

The protocol exposes `pullRequest.sync` instead of review-version submission. The Agent batch
command is:

```bash
rvw pr sync --stdin --json [--repository <PATH>] [--allow-untracked]
```

Its stdin value is:

```json
{
  "pullRequest": "https://github.com/owner/repository/pull/123",
  "commentUpdates": [
    {
      "commentRef": "rvw://comment/00000000-0000-4000-8000-000000000000",
      "reply": "対応内容は [the handler](rvw-ref:handler) で確認できます。",
      "resolve": false,
      "references": [
        {
          "id": "handler",
          "label": "RequestHandler.execute",
          "path": "src/request-handler.ts",
          "startLine": 10,
          "endLine": 24,
          "description": null
        }
      ],
      "idempotencyKey": "stable-key-for-this-exact-update"
    }
  ]
}
```

`pullRequest` is required. `commentUpdates` is optional and contains at most 500 items. Every item
requires `commentRef`, `reply`, and `resolve`; optional `references` holds post-level code references,
and optional `idempotencyKey` is 1–200 characters. At least
a non-blank reply or `resolve: true` is required. Reply text is UTF-8 GFM Markdown source and at most
64 KiB.

A successful sync refreshes the latest GitHub PR metadata and commit head, protects that head with
an rvw ref, validates every reply reference against that exact synchronized head, and applies all
comment updates in one SQLite transaction. Created replies and their references are linked to the
synchronized head commit. A successful response includes the current pull request, comparison
base, head OID, commit summaries, and `commentUpdatesApplied`.
An open viewer detects the update through local change-sequence polling without a reload. Latest-head selections
follow the new head, historical selections remain fixed, and open document tabs remain in place.
For post-push completion, Skills first sync without comment updates and require
`git merge-base --is-ancestor <pushedOid> <returnedHeadOid>` to exit 0 in the same repository. A sync
may successfully return a pre-push head, especially with a differently named or detached worktree.
The check accepts descendants as well as equality; non-inclusion or command failure is incomplete.
Only then may commit-fixed reply/edit report completion. Completion updates must not be sent inside
an unchecked batch sync. Transient failure or visibility lag gets at most three sync attempts per
worker invocation with 2-second and 5-second waits, without repeating the push.

An exact retry of an update carrying the same idempotency key returns its existing reply. Reusing the
key for another comment or caller payload fails. The derived synchronized head is not part of that
caller payload, so a concurrent head advance does not invalidate an exact retry. If the original post
was deleted, retry fails without recreating it. An update without a key remains non-idempotent; after
an uncertain result, re-read the affected comment before retrying.

By default sync inspects the saved `localRepositoryPath`. `--repository <PATH>` selects another
worktree from the same Git common directory without first changing the saved path. Tracked dirty
entries always block sync. Untracked entries block it unless the caller has inspected them and
explicitly passes `--allow-untracked`; the error contains the inspected repository path and complete
porcelain status entries. A clean PR branch that is simply behind the GitHub head is accepted: rvw
fetches the PR head into an internal ref without changing the worktree checkout. A head on the last
synchronized GitHub history is also accepted after a force-push. A local-only commit that belongs to
neither the current nor last synchronized GitHub history is rejected.

To update only the saved worktree without launching a viewer, use:

```bash
rvw pr attach <PULL_REQUEST> --repository <PATH> --json
```

## Comment commands

```bash
rvw comment create --stdin --json
rvw comment list <PULL_REQUEST> --state unresolved --limit 50 --offset 0 --json
rvw comment watch [--after <CURSOR>] [--interval 10] --json-seq
rvw comment watch-task activate --task-id <UUID> --json
rvw comment watch-task verify --task-id <UUID> --generation <N> --json
rvw comment watch-task reserve-write --task-id <UUID> --generation <N> --lease-id <UUID> --write-key <OWNER/REPOSITORY[#ENCODED_BRANCH]> --json
rvw comment watch-task release-write --task-id <UUID> --generation <N> --lease-id <UUID> --json
rvw comment get <COMMENT_URI> --json
rvw comment get <COMMENT_URI> --include-pr-body --json
rvw comment get <COMMENT_URI> --live --json
rvw comment reply <COMMENT_URI> --stdin --json
rvw comment edit <COMMENT_URI> --post <POST_ID> --stdin --json
rvw comment resolve <COMMENT_URI> --json
rvw comment reopen <COMMENT_URI> --json
```

`reserve-write` accepts `owner/repository` or `owner/repository#percent-encoded-branch`. The repository name is lowercased. The branch keeps its case, and its percent-encoding is decoded and re-encoded, so `%2F` and `%2f` name the same branch.

`comment create` records one new unresolved thread for a registered Pull Request. Its stdin value is:

```json
{
  "pullRequest": "https://github.com/owner/repository/pull/123",
  "target": {
    "kind": "document",
    "documentKind": "repository-file",
    "sourceOid": "0123456789abcdef0123456789abcdef01234567",
    "path": "src/request-handler.ts",
    "startLine": 18,
    "endLine": 24
  },
  "body": "This branch drops the failure result before it reaches [the caller](rvw-ref:caller).",
  "relatedCommitOid": "0123456789abcdef0123456789abcdef01234567",
  "references": [
    {
      "id": "caller",
      "label": "Request caller",
      "path": "src/request-caller.ts",
      "startLine": 30,
      "endLine": 38,
      "description": "The caller that loses the result"
    }
  ],
  "authorLabel": "Agent name"
}
```

`pullRequest`, `target`, and `body` are required. `authorLabel`, `relatedCommitOid`, and `references`
are optional. `authorLabel` and `relatedCommitOid` may be `null`.
`pullRequest` is a saved PR's full URL or a number that is unique across saved PRs. `body` is non-blank
UTF-8 GFM Markdown source of at most 64 KiB. The viewer sanitizes raw HTML, preserves soft line
breaks, and supports repository-relative links and images plus display-only Mermaid. A comment post
may use `rvw-ref:<referenceId>` links backed by its own typed `references`; Mermaid node bindings and
Markdown source-range targets remain Walkthrough-only. The target is one of:

```json
{
  "kind": "pull-request"
}
```

```json
{
  "kind": "document",
  "documentKind": "pull-request-markdown",
  "startLine": 2,
  "endLine": 4
}
```

```json
{
  "kind": "document",
  "documentKind": "repository-file",
  "sourceOid": "0123456789abcdef0123456789abcdef01234567",
  "path": "src/request-handler.ts",
  "startLine": 18,
  "endLine": 24
}
```

```json
{
  "kind": "walkthrough",
  "walkthroughId": "00000000-0000-4000-8000-000000000000",
  "startLine": 5,
  "endLine": 8
}
```

Protocol 8 advertises `comment.githubArtifact` for comments on a whole GitHub PR artifact or
PR body upload.

```json
{
  "kind": "github-artifact",
  "artifactId": "pr-7",
  "sourceDocumentHash": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
}
```

Use an observed ID and hash for that PR. A removed or stale target is rejected.
`pr-<number>` identifies a GitHub report and `file-<sha256>` identifies a canonical PR upload URL.
The service supplies `artifactName`. This target does not accept line fields.

Omitting both line fields creates a whole-document target and normalizes both values to `null`.
Supplying only one line, reversing the range, selecting a line outside the document, naming an
unavailable commit or path, or selecting a Walkthrough from another PR is rejected. File-wide
comments are accepted for binary and oversized entries, but line comments require displayable text.
PR-Markdown hashes and quoted lines, Walkthrough titles and quoted lines, and the creation head are
derived by the same application service used by the viewer; callers do not supply those persisted
values.

Comment references reuse the Walkthrough reference shape: an ID, label, repository-relative path,
nullable description, and either both ends of an inclusive line range or neither for a file-level
reference. A post may declare at most 200 references. Every declared reference must be linked from
that post's Markdown body, and every `rvw-ref:` link must name a declaration. Paths and line ranges are
validated as displayable UTF-8 documents at `relatedCommitOid`; therefore a non-empty `references`
array requires a non-null related commit. The commit is retained by rvw. References belong to one
post, not its thread, and do not inherit from another root or reply.

Success returns `{ "ok": true, "comment": ... }`, including the root post and stable
`rvw://comment/<uuid>` reference. Creation is passive: it does not open or navigate a viewer. The
operation is not idempotent. After an uncertain result, list the PR's comments and verify whether the
same target and body already exist before retrying.

`comment list` discovers saved threads for one registered PR. `--state` accepts `unresolved`,
`resolved`, or `all` and defaults to `unresolved`. `--limit` defaults to 50 and accepts 1 through 100;
`--offset` defaults to 0. The response page contains `offset`, `limit`, `returned`, `total`, `hasMore`,
and nullable `nextOffset`. Consumers continue with `--offset <nextOffset>` while `hasMore` is true.
They collect all desired URIs before mutating thread state because replies and state changes can
reorder or remove entries from later offset pages.

Each list item has the common `{ comment, latestPlacement }` shape. Its `comment` is a bounded summary:
URI, resolved value, timestamps, a target summary, post count, and the root post's first 512 UTF-8
bytes with `bodyTruncated`. Repository target summaries omit the source OID, and PR-Markdown summaries
omit the source hash and quoted text. The list does not load or return replies or source excerpts;
consumers read every URI they inspect or address with `comment get`.

Both list and get return the latest successfully synchronized PR URL, owner, repository, number,
nullable author login, title, base branch/OID, comparison base OID, head branch/OID, GitHub update/fetch times, and local
repository path. This metadata is cached and does not require a GitHub refresh. Neither the list nor
the default get response contains `pullRequest.body`. A consumer that needs the latest successfully
synchronized PR body requests it with `comment get --include-pr-body`; only that response adds the
`pullRequest.body` string.

`comment get` returns the same top-level `comment` and `latestPlacement` keys with the complete comment
target and posts, `createdHeadOid`, and the PR's `latestHeadOid`. Each complete post includes its
`relatedCommitOid`, `references`, and nullable `lastModifiedBy` (`human` or `agent`). The value records
the trusted local entry point of the latest write and is output-only; callers do not supply it.
`latestPlacement` is rvw's
authoritative derived placement at the latest head. Consumers must not treat unequal creation/latest
OIDs as Outdated: rvw accounts for unchanged lines, renames, deletion, and PR-Markdown quoted-text
placement.

`comment get --live` performs a read-only GitHub lookup without updating the SQLite snapshot. Its
`githubState` contains `liveCheckedAt`, `staleAgainstGitHub`, and current live metadata including the
author login. Without
`--live`, all three values are `null`, making it explicit that the response only reflects the last
successful synchronization. `--include-pr-body` controls both cached and live body inclusion.

For repository targets, `exactSource` contains the exact source OID, path, availability, and a bounded
excerpt. A line/range target receives up to 20 context lines on either side; a file target starts at
line 1. Excerpts are capped at 200 lines and 64 KiB and expose `truncatedBefore`, `truncatedAfter`, and
`truncatedByBytes`. Consumers use the local repository path and exact OID to read more context when a
truncation flag is true or the task needs broader context. `availability` has exactly these values:

- `available`: the exact entry can be represented as text (a submodule is represented by its OID),
  and `excerpt` is present.
- `binary`: the entry contains a NUL byte or is not valid UTF-8; `excerpt` is `null`.
- `too-large`: the entry exceeds the 1 MiB text-document limit; `excerpt` is `null`.
- `missing`: the path does not exist at the exact source OID; `excerpt` is `null`.

`exactSource` is `null` for PR, PR-Markdown, GitHub artifact, and Walkthrough targets. PR-Markdown targets contain a
source document hash and optional quoted text; rvw does not retain the full historical PR body.
Walkthrough targets include the complete current Walkthrough separately.
For GitHub artifacts, list and get return the saved ID, name, and hash. The CLI omits report bodies
and uploaded files. `latestPlacement.outdated` compares the current cached artifact with its target.
A live PR metadata check does not refresh artifacts.

A standalone reply accepts:

```json
{
  "body": "調査結果または対応内容",
  "authorLabel": "Agent name",
  "relatedCommitOid": null,
  "idempotencyKey": "stable-key-for-this-exact-reply"
}
```

`body` is required, non-empty UTF-8 GFM Markdown source of at most 64 KiB. `authorLabel` and
`relatedCommitOid` are optional and may be null. `idempotencyKey` is optional and 1–200 characters.
A non-null related OID must be a 40–64 digit hex commit available to the PR. An exact retry with the
same key returns the existing post; reuse for another payload fails. Without a key, re-read the
comment before retrying an uncertain result.

Replies accept the same optional `references` array as creation. When references are present,
`relatedCommitOid` must be non-null and the body, declarations, commit, paths, and lines must satisfy
the shared validation above. References are part of the idempotent caller payload.

`comment edit` replaces one existing post identified within its thread:

```json
{
  "body": "✅ 対応しました\n\n変更内容と検証結果。",
  "relatedCommitOid": "0123456789abcdef0123456789abcdef01234567",
  "references": []
}
```

`body` has the same 64 KiB GFM contract as a reply. Omitting `relatedCommitOid` preserves the post's
current association, null clears it, and a non-null value must be an available commit for the PR.
Omitting `references` preserves the current set; supplying it replaces the complete set. The resulting
body, related commit, and reference set are validated together, so clearing a related commit also
requires removing all `rvw-ref:` links and supplying an empty reference array.
The operation is an exact replacement: retrying the same edit may advance `updatedAt` again but does
not create another post. Success returns `{ "ok": true, "post": ... }`.

Resolved threads accept replies. A standalone or synchronized reply does not reopen a resolved
thread; state changes remain explicit. `comment reopen` reopens it, while `comment resolve` or a sync
update with `resolve: true` resolves it.
The bundled watcher supplies an optional `{taskId,generation}` `watchTask` fence on acknowledgement
reply/edit requests. Only those fenced mutations require the task to remain the active logical watcher,
and they atomically reject resolved threads with `COMMENT_NOT_ACTIONABLE`.

### Continuous watch

`rvw comment watch --json-seq` watches new root comments and replies across all PRs saved in the
selected rvw database. A cursorless invocation emits a `ready` frame anchored at the current event
position and does not replay existing unresolved comments. Each subsequent `comment-posted` frame
contains an opaque database-scoped cursor plus `sequence`, `postId`, `commentRef`, `pullRequestUrl`,
`createdAt`, and `deleted`. It is a minimal trigger; consumers must
run `comment get` for complete context. Edits, deletions, resolve, and reopen do not create new events.
An existing event survives post deletion and is then returned with `deleted: true`.

Persist the `ready` or event cursor outside the reviewed repository. Resume with `--after <CURSOR>`;
a cursor from another database, beyond the current event sequence, or otherwise invalid fails. The default poll interval is 10 seconds
and accepts 1 through 300 seconds. `--once` drains the currently available page and exits, primarily
for protocol tests and recovery tools. Independent tasks may consume the log with separate cursors.

`comment watch-task activate` is separate from event streaming. It registers a new UUID as the sole
active logical watcher in the selected rvw database and returns its monotonically increasing
generation plus `databaseId`. Repeating activation for that same still-active task is idempotent and
returns the same generation. Activating a different task supersedes the previous generation; a later
activation or verification by the superseded task fails with `WATCH_TASK_SUPERSEDED`.
`comment watch-task verify` never changes ownership. The cursor remains only an event-stream position
and never contains or grants consumer authority.
`comment watch-task reserve-write` verifies the supplied task generation and acquires the normalized
head-branch writer key (`owner/repo#` plus `encodeURIComponent(headRefName)`) in the same rvw SQLite transaction.
Repository identity is case-insensitive; branch identity is case-sensitive. Different branches can
reserve concurrently. Legacy `owner/repo` reservations conflict with every branch of that repository. The lease ID makes an exact retry
idempotent. Reservations survive activation of a newer generation, so the new task cannot overlap an
older in-flight writer. `comment watch-task release-write` is scoped to the exact task, generation,
and lease but deliberately does not require that generation to remain active; this lets superseded
in-flight work release its reservation. An absent exact reservation is an idempotent success.

rvw does not start an Agent, store its queue, or authorize code changes. The external task owns
batching, retries, and self-event suppression. The bundled `rvw-watch-comments` Skill supplies a
task-local SQLite state tool for atomic cursor ingestion, batch leases, and one status post per affected
comment URI in each batch. The state is task-private, while rvw's watch-task generation is shared
authority across every state path using that rvw database. After a claim and successful unresolved
thread read, it immediately creates
`🔎 確認中です…`, suppresses that reply's watch event, and edits the same post to the final outcome.
A fresh resolved or missing thread is durably skipped before acknowledgement. Mixed batches delegate
only their actionable operations, and an all-skipped batch emits no dispatchable acknowledgement.
A retry of the same batch restores that post; a later batch for the same thread creates a new one and
leaves the earlier outcome unchanged. Each returned post exposes `allowChanges` (default false).
Human UI submissions may set it; Agent create/reply/edit inputs cannot grant it. The UI permission
endpoint emits another `comment-posted` envelope with the same post ID, new sequence, and
`kind: "permission-changed"`; creation events use `kind: "posted"`. Events carry `allowChanges` as
historical routing context; a fresh post read remains authoritative before writes. Permission is
never an instruction: determine intent from the body, and do not change anything unnecessarily.
The Skill requires the triggering post's current permission before code/GitHub changes, and verifies
the live head repository, branch, and OID so fork PRs cannot target the base repository accidentally.
Requested rvw-local Walkthrough/Structure creation and updates, including bundled assets, do not
require `allowChanges`; another or unknown author remains code/GitHub read-only. The bundled
`watch-state.mjs reserve-write --purpose artifact` checks current post/thread actionability and
acquires the same shared branch reservation as code writes, including for investigation leases.
The default purpose is `code`, which still requires the change lane and fresh code permission.
An Artifact reservation never upgrades a lease's code permission. Artifact deletion still requires
separate explicit authorization. This is a Skill policy and additive task-script option; public CLI
and socket request schemas are unchanged.

The Skill also bundles one aggregate preflight, a cursor-resolving RFC 7464 driver, an empty-to-non-empty
pending waiter, and an auto-ack command. The normal driver polls once per second and invokes auto-ack
immediately after durable ingestion, so the status marker needs no Agent shell round trip. Unexpected
watch exits reconnect from the state cursor with bounded exponential backoff; protocol frames, ingest,
and acknowledgement failures have distinct nonzero driver exits. These helpers remain external Skill
processes and do not move Agent runtime or task state into rvw. Before an initial connection or
reconnect, the driver drains eligible pending work left between a durable ingest and an interrupted
acknowledgement. Auto-ack is capped by the subagent capacity reserved by the parent, and a short-period
task-state pump drains per-PR change follow-ups after lease release and retryable batches after their due time.
Investigations have a separate lane, independent of the same PR's change worker; when capacity is at
least two, one slot is reserved for them. Change workers retain PR context across leases and use
separate worktrees. One-slot runtimes explicitly cannot guarantee parallel investigations. Work resumes
without waiting for another watch event or reconnect. Before spawning rvw, the driver atomically acquires
one process-owner lock beside the canonical task-state path. A concurrent driver for that state exits
without starting another watcher. The lock is released on graceful shutdown, and a later driver reclaims
it only when the recorded owner process no longer exists.
The driver verifies shared authority before startup, reconnect, and each pending-work pump. A later authority loss still cannot write: auto-ack and watch-state return it as `domain: "authority"`, and the driver classifies that as its state-verification exit rather than an acknowledgement failure. Writer reservation
combines that authority check with shared-key acquisition in one rvw transaction; task-local
`write_key` is only a recovery mirror. Completion, failure, and recovery release the shared lease
before clearing that mirror. A prior generation's reservation continues blocking the same write target
until release. Acknowledgement writes carry their fence into the same rvw transaction. Legacy task
state without a generation fails closed instead of claiming current ownership.

## Walkthrough lifecycle

Walkthroughs expose one current value under a stable URI. rvw does not keep Walkthrough revisions or
provide a version selector. Whole-document comments target the stable Walkthrough ID and therefore stay
attached when its current content is replaced. Source-line comments keep their original exact quote and
rvw reports them at the unique matching range in the current body, or as Outdated when no unique range exists.

Discover saved Walkthroughs for a registered Pull Request before selecting one to read:

```bash
rvw walkthrough list <PULL_REQUEST> --json
rvw walkthrough list <PULL_REQUEST> --limit 50 --offset 0 --json
rvw walkthrough get <LIST_RESULT_REF> --json
```

The Pull Request selector is a saved PR's full URL or a number unique across all saved PRs. The list is
local-only: it does not register or synchronize a PR, contact GitHub, resolve code references, render
Mermaid, open a Viewer, or mutate review state. Invalid, unknown, and ambiguous selectors fail rather
than returning an empty list. A valid PR with no Walkthroughs returns an empty array and a consistent
page.

The successful response is `{ "ok": true, "pullRequest": ..., "walkthroughs": [...], "page": ... }`.
Each item contains exactly `id`, canonical `ref`, `title`, `sourceOid`, nullable `authorLabel`, and
`createdAt`. It omits the body, references, diagram bindings, and code excerpts; pass a selected `ref`
unchanged to the existing get/update/delete commands, reading it with `walkthrough get` before any
authorized mutation. Old `sourceOid` values remain discoverable and two
items with the same title remain distinct by ID/ref. Results use `createdAt` descending and `id`
descending as a deterministic tie-break. `limit` defaults to 50 and accepts 1 through 100; `offset`
defaults to 0. `page` contains `offset`, `limit`, `returned`, `total`, `hasMore`, and nullable
`nextOffset`. Continue at `nextOffset` while `hasMore` is true when exhaustive discovery is required.
An offset at or beyond `total` returns an empty page. List/get are not a snapshot transaction or
mutation authorization; a later get can report that the selected item was updated or deleted.

Read an existing Walkthrough before updating or deleting it:

```bash
rvw walkthrough get <WALKTHROUGH_URI> --json
```

The response contains the complete current Walkthrough and its Pull Request, including the local
repository path needed to inspect referenced code.

### Publish

```bash
rvw walkthrough publish --stdin --json
```

The stdin value is:

```json
{
  "pullRequest": "https://github.com/owner/repository/pull/123",
  "sourceOid": "0123456789abcdef0123456789abcdef01234567",
  "title": "Request flow",
  "body": "Start at [the handler](rvw-ref:handler), then inspect the [composition root](rvw-ref:composition).",
  "authorLabel": "Agent name",
  "diagramBindings": {
    "Handler": "handler",
    "Store": "repository"
  },
  "references": [
    {
      "id": "handler",
      "label": "RequestHandler.execute",
      "path": "src/request-handler.ts",
      "startLine": 10,
      "endLine": 24,
      "description": "Application orchestration boundary"
    },
    {
      "id": "repository",
      "label": "PostgresRequestRepository.insert",
      "path": "src/postgres-request-repository.ts",
      "startLine": 18,
      "endLine": 31,
      "description": null
    },
    {
      "id": "composition",
      "label": "Application composition root",
      "path": "src/application.ts",
      "description": "File-wide dependency wiring"
    }
  ]
}
```

`pullRequest`, `sourceOid`, `title`, `body`, and one or more references are required. `sourceOid`
must be a 40–64 digit hex commit available to the saved pull request. Uppercase and lowercase hex name the same commit. It is the coordinate where every
declared path and line range is guaranteed to exist and the fallback revision when current-head mapping
is not certain; it is not necessarily the revision the viewer will display. Reference IDs and Mermaid node
IDs use `[A-Za-z][A-Za-z0-9_-]{0,63}`. Every repository-relative path must be an available UTF-8
document at that commit. A reference may omit both `startLine` and `endLine` to target the whole file;
otherwise both are required and define an existing inclusive single-line or multi-line range. Omitted
input fields are normalized to `null`, and saved references always return both fields as numbers or `null`. Markdown uses
`rvw-ref:<referenceId>` links. Every `diagramBindings` value must name a supplied reference, and its
key must identify an actual flowchart node, classDiagram class, sequenceDiagram participant/actor,
stateDiagram-v2 state, erDiagram entity, or architecture-beta service in a Mermaid fence. Keys use the
explicit source ID rather than a display alias; messages, transitions, relationships, architecture
edges/groups, and other edge-like elements are not valid binding targets. `diagramBindings` applies to
the whole Walkthrough, so the same source ID in multiple Mermaid fences always resolves to the same
reference. Every
supplied reference must be used by at least one Markdown or HTML `rvw-ref:` link or valid diagram binding. Unused or
phantom-bound references are rejected because the viewer has no separate reference index.

A fenced code block whose language is exactly `html-preview` is rendered as a static HTML/CSS visual.
HTML previews remain part of the Markdown `body`; no alternate Walkthrough kind is added. Optional
owned assets are stored separately from that body. They may contain `rvw-ref:<referenceId>` links, which participate in the same declared/used
reference validation as Markdown links. Repository images use repository-root-relative paths fixed to
`sourceOid`. JavaScript, event handlers, frames, forms, external resources, network-capable CSS, and
internal `data-rvw-source-*` attributes are rejected with a Walkthrough line number. Consumers must
require the additive `walkthrough.htmlPreview` capability before publishing this fence syntax.

The body is limited to 256 KiB, and a publication may contain at most 200 references. A successful
publication protects `sourceOid` with rvw's immutable commit ref. The response contains the saved
Walkthrough and its `rvw://walkthrough/<uuid>` reference. Publication is
not a viewer command: it does not open a browser, activate a document, choose a commit, or change any
tab or scroll position. The human later chooses which inline reference or bound diagram node to open;
the viewer then tries one direct conservative mapping from `sourceOid` to the saved Pull Request's latest
head. It opens the latest code after an unambiguous unchanged-range or file/rename match, otherwise it
opens the identified source fallback and may offer the latest file without a line guarantee. It does not
scan intermediate commits or duplicate all references in a side or bottom index.

### Update in place

```bash
rvw walkthrough update <WALKTHROUGH_URI> --stdin --json
```

Update accepts the same `sourceOid`, `title`, `body`, `diagramBindings`, and `references` fields as
publication, but does not accept `pullRequest`: the stable URI already identifies it. The input is a
complete replacement rather than a patch. Omitting `authorLabel` preserves the current value; a string
or `null` replaces it. Commit, document, line, Markdown-link, and diagram-binding validation is identical
to publication.

Success returns the updated Walkthrough with the same ID, URI, and `createdAt`, and advances its
`updatedAt`. No previous body,
reference set, source OID, or update revision is retained. Existing whole-Walkthrough comments resolve
to the current body and references; line comments are re-anchored from their bounded quoted text or reported
Outdated. Updating remains passive and does not control a viewer.

### Delete

```bash
rvw walkthrough delete <WALKTHROUGH_URI> --json
rvw walkthrough delete <WALKTHROUGH_URI> --yes --json
```

The first form returns `WALKTHROUGH_DELETE_CONFIRMATION_REQUIRED`, the current Walkthrough, and counts
for references, comments, and posts that would be removed. The confirmed form permanently deletes the
Walkthrough, its references, and those comments and posts. Copied Walkthrough and comment URIs stop
resolving. Deletion does not remove the retained Git commit ref because other review state may share it;
`rvw pr reset` remains the ref cleanup boundary.

## Structure lifecycle

Structures expose one current relationship graph and optional authorial spatial presentation under a
stable URI. A Structure is either a bounded PR-relevant behavior/review-question space or a
PR-scoped file responsibility/dependency map visible as one explorable map, while a Walkthrough makes
ordered prose itself the artifact. The latter uses one real repository file per Node and the same
existing source-anchor schema; no stored Structure kind distinguishes it.
Generic repository-wide static architecture and responsibility inventories remain outside the producer contract. rvw does
not infer nodes or edges, store layout coordinates/focus/viewport/manual positions, retain Structure
revisions, or provide a version selector.

Read the current value before replacing or deleting it:

```bash
rvw structure get <STRUCTURE_URI> --json
```

The response contains the complete Structure and its Pull Request identity, including the local
repository path. Version-6 output always contains `presentation`; a legacy saved value without it is
normalized to `null`. It does not contain browser focus, positions, viewport, or expansion state.

### Preview

```bash
rvw structure preview --stdin --json
```

Preview accepts the same normalized content as publish/update: `sourceOid`, `title`, `scope`,
`originNodeId`, required nullable `presentation`, `nodes`, and `edges`, without persisted identity, Pull
Request identity, idempotency, or compare-and-swap fields. It performs pure graph and presentation
validation plus neutral topology diagnostics only;
it does not initialize a database, repository runtime, or Agent socket and does not resolve files.
Success returns `{ "ok": true, "layout": { ... }, "warnings": [...] }`. Layout contains
`columnCount`, `rowsPerColumn`, `maxRows`, `directionalLinkCount`,
`nonForwardDirectionalLinkCount`, `nonForwardDirectionalLinkRatio`, and
`originOutgoingDirectionalLinkCount`. The ratio is zero when there are no canonical directional links.

Every warning has this shape:

```ts
type StructureAuthoringWarning = {
  code:
    | "STRUCTURE_ORIGIN_NO_OUTGOING_DIRECTIONAL_RELATION"
    | "STRUCTURE_LAYOUT_MAX_ROWS_HIGH"
    | "STRUCTURE_LAYOUT_NON_FORWARD_DIRECTIONAL_LINK_RATIO_HIGH";
  message: string;
};
```

The current codes and conditions are:

- `STRUCTURE_ORIGIN_NO_OUTGOING_DIRECTIONAL_RELATION`: the origin has zero outgoing canonical
  directional links. Its message asks authors to verify the factual source-verification start: a
  behavior Structure should recheck its code entrypoint, while a terminal, intermediate, or
  single-file origin can be valid for a file map. Authors must not reverse factual relations merely
  to silence this diagnostic.
- `STRUCTURE_LAYOUT_MAX_ROWS_HIGH`: the presentation-independent topology diagnostic has `maxRows >= 8`.
- `STRUCTURE_LAYOUT_NON_FORWARD_DIRECTIONAL_LINK_RATIO_HIGH`: the presentation-independent topology
  diagnostic has a non-forward directional-link ratio of at least `0.25`.

All layout fields are calculated from the factual topology, origin, and stable IDs, even when the
Viewer uses an organizer-backed presentation for different display geometry. Start-only presentation
shares the topology geometry. These fields diagnose graph shape without treating a reverse authorial
reading order as a wrong Edge direction.

Consumers branch on `code`, never on the display-oriented `message`, and ignore unknown warning
codes. Future warning codes may be added to protocol v8 without changing the protocol version;
consumers that require a particular feedback operation still require the `structure.preview`
capability. Preview always returns a `warnings` array. Publish and update use the same warning object
and code semantics but may omit the field when no warnings exist.

### Publish

```bash
rvw structure publish --stdin --json
```

The stdin value is:

```json
{
  "idempotencyKey": "task-stable-key-for-this-structure-publication",
  "pullRequest": "https://github.com/owner/repository/pull/123",
  "sourceOid": "0123456789abcdef0123456789abcdef01234567",
  "title": "Request policy boundary",
  "scope": "The request policy and the contracts it directly consumes; transport setup is excluded.",
  "originNodeId": "request-policy",
  "presentation": {
    "thesis": "The request decision is grounded in one committed input contract.",
    "startNodeId": "policy-input",
    "primaryBackbone": {
      "edgeIds": ["request-policy-consumes-input"]
    }
  },
  "nodes": [
    {
      "id": "request-policy",
      "label": "RequestPolicy",
      "description": "Owns the allow/deny decision.",
      "notation": "class",
      "anchor": {
        "path": "src/request-policy.ts",
        "startLine": 8,
        "endLine": 34
      }
    },
    {
      "id": "policy-input",
      "label": "PolicyInput",
      "description": "The committed input contract.",
      "notation": "interface",
      "anchor": {
        "path": "src/types.ts"
      }
    }
  ],
  "edges": [
    {
      "id": "request-policy-consumes-input",
      "from": "request-policy",
      "to": "policy-input",
      "label": "consumes",
      "directed": true,
      "anchors": [
        {
          "path": "src/request-policy.ts",
          "startLine": 10,
          "endLine": 15
        }
      ]
    }
  ]
}
```

`idempotencyKey`, `pullRequest`, `sourceOid`, nonblank `title` and `scope`, `originNodeId`, nullable
`presentation`, one or more nodes, and `edges` are required. `presentation` must be present; use `null`
to retain the topology-derived projection. `originNodeId` names an existing source-anchored Node and every Node
must be reachable from it when Edge direction, parallel multiplicity, and self-loops are ignored. Node and Edge IDs match
`^[A-Za-z][A-Za-z0-9_-]{0,63}$`, are unique within their own collections, and are stable claim
identities rather than labels. Every edge
endpoint must exist and `directed` is required. Nodes may contain zero or one anchor; edges may contain
zero to twenty anchors. Every anchor is a repository-relative available UTF-8 document at `sourceOid`
and either omits both line fields or supplies both as an existing positive inclusive range. Omitted
nullable Node fields normalize to `null`; omitted edge anchors normalize to an empty array. The
top-level `presentation` field may not be omitted.
Node `notation` is optional and normalizes to `plain`; accepted values are `plain`, `class`,
`database`, `interface`, `component`, `external`, and `concept`. Notation affects Node rendering only;
it is not part of the authorial `presentation` contract.

A non-null `presentation` has a 1–1000-character `thesis`, a current `startNodeId`, a required nullable
`primaryBackbone`. The exact start-only shape (`primaryBackbone: null`) is valid. A backbone contains
1–16 unique current Edge IDs, sorted by stable ID, deriving 2–12 endpoint Nodes including `startNodeId`.
It must be weakly connected ignoring direction, parallel multiplicity, and self-loops. Paths, fan-out,
convergence, reciprocal pairs, and small cycles are valid; self-loops cannot connect distinct Nodes.
Presentation never changes factual claims, directions, or exact Edge identities.

Node and Edge IDs are stable within one Structure URI. Preserve surviving claims across updates and
never reuse retired IDs. Both kinds retain tombstones across whole-value replacements. Ordinary label,
anchor, and endpoint edits are valid; preserving claim semantics remains the producer’s responsibility.

The viewer uses a declared backbone for canonical placement and visual emphasis. Null and start-only
presentations share topology-derived geometry; a non-null presentation supplies Guide thesis and initial
attention. All Nodes and Edges remain available. Single-click selects without moving the camera;
double-click frames the Node and its exact factual 1-hop neighborhood. Home, Back, All/1-hop/2-hop,
pan/zoom, manual placement, source navigation, and Graph export remain viewer operations.
Pane-local positions and viewports survive tab and pane movement and artifact updates. Changed backbone
endpoint adjacency rebases geometry while preserving focus position; prose and exact parallel-edge
substitution retain geometry. No coordinates or reviewer state enter the machine protocol.

Limits are 50 nodes, 200 edges, a 200-character title, a 4000-character scope, 200-character labels,
2000-character descriptions, 100-character kinds, and 2 MiB for the normalized Structure content.
The application validates commit availability and Pull Request ownership before saving one transaction
and retaining `sourceOid`. An exact retry with the same idempotency key returns the original Structure;
reusing the key for another canonical payload fails, and retrying after that Structure was deleted
reports a deleted result. `rvw pr reset` removes publication records with the rest of the PR review
state, so the same logical key can begin a fresh publication after reset. Success returns the saved
Structure and `rvw://structure/<uuid>`. Successful publish and update responses may add `warnings`.
Warnings are deterministic metadata derived from the exact persisted graph, are not saved, and do not
change command success or graph content. Publication
is passive: it never opens a browser or changes a tab, commit range, focus, viewport, or scroll position.

### List and recover references

```bash
rvw structure list <PR> --json
```

The result includes the saved Pull Request identity and Structure summaries with their stable `ref`,
title, scope, source OID, and timestamps. Use it to recover the URI after an uncertain publish result.

### Replace in place

```bash
rvw structure update <STRUCTURE_URI> --stdin --json
```

Update accepts `expectedUpdatedAt` from the value that was read plus the complete `sourceOid`, `title`,
`scope`, `originNodeId`, `presentation`, `nodes`, and `edges` value, but does not accept `pullRequest`. It performs the
same validation and atomically replaces the graph only while `updatedAt` still matches, while
keeping the Structure ID, URI, Pull Request, and `createdAt`; `updatedAt` changes. No previous graph is
retained. A mismatch returns `STRUCTURE_CONFLICT` and the caller must read and reconcile the current
value. Producers preserve IDs for surviving claims of the same subject, never recycle removed IDs,
and publish a new Structure when the declared subject changes. Update is also passive.

### Delete

```bash
rvw structure delete <STRUCTURE_URI> --json
rvw structure delete <STRUCTURE_URI> --yes --expected-updated-at <PREVIEW_UPDATED_AT> --json
```

The first form returns `STRUCTURE_DELETE_CONFIRMATION_REQUIRED`, the current Structure, and Node, Edge,
and source-anchor counts. The confirmed form requires that preview's exact `updatedAt` and permanently
deletes only the unchanged Structure. A stale preview returns `STRUCTURE_CONFLICT`. The retained commit
ref is not removed because other review state may share it; `rvw pr reset` remains the cleanup boundary.

## Local transport and database path

While an rvw runtime is running, even with no browser tabs open, it exposes a database-scoped Unix socket
with mode `0600` inside a per-user `0700` temporary directory. Agent CLI commands try that socket
first, so writes such as comment creation, reply, resolve, Walkthrough update, Structure update,
and repository attachment execute through the already-authorized rvw process instead of requiring the
Agent sandbox to open SQLite for writing. Without `RVW_AGENT_SOCKET_PATH`, a connection failure before
request transmission may fall back to the selected direct database. When `RVW_AGENT_SOCKET_PATH` is
explicit, that socket is required: connection failure or database mismatch returns
`AGENT_SOCKET_UNAVAILABLE` and never opens SQLite as a fallback. If a sent request times out or the
connection closes without a valid response, the CLI reports an uncertain outcome and does not repeat
a potentially non-idempotent operation. Re-read state before retrying.

`rvw agent ping --json` tests socket connectivity and exits 2 unless the socket answers. `rvw agent
status --json` reports the transport that normal commands would select and exits 2 only when an
explicit socket makes the transport unavailable. Both expose `socketPath`, `socketPathSource`,
`connectionResult`, `expectedDatabasePath`, `socketDatabasePath`, `socketOwnerPid`,
`selectedTransport`, `selectedDatabasePath`, `fallbackReason`, and any OS-level `connectionDetails`.
The non-JSON output shows the same diagnostic fields. The same socket also carries private
`viewer.open` and `runtime.stop` lifecycle requests for `rvw` / `rvw open` and `rvw stop`.
They are private operations. Internal socket protocol <!-- rvw-value:AGENT_SOCKET_PROTOCOL_VERSION -->10<!-- /rvw-value --> pairs with public Agent
protocol <!-- rvw-value:PROTOCOL_VERSION -->8<!-- /rvw-value -->. A version mismatch returns `STALE_PROTOCOL` before dispatch,
so a socket-v9 client cannot receive an unfamiliar comment target. Stop a running viewer with the
matching CLI's `rvw stop` before upgrading, then start the new runtime with `rvw open`.
An atomic owner lock is acquired before Runtime, SQLite, or HTTP initialization. Exactly one runtime may
serve a database path, while different database paths may have independent owners. A concurrent loser
delegates its requested target to the owner and exits; if the owner is stopping, it retries ownership
after the old lock is released rather than waiting only for a disappearing socket. `viewer.open` returns
a URL without creating a viewer lease or startup reservation. The default background launch returns
after runtime readiness and successful OS browser launch, without waiting for a browser request.
`--no-open` reuses an active runtime, prints its URL, and returns; only a newly started runtime remains
terminal-attached. `--foreground` requires a new terminal-attached owner and rejects an existing one.
Browser change-sequence polling updates the UI but does not own runtime lifetime.
Shutdown stops socket request acceptance, drains accepted requests and HTTP, closes Runtime/SQLite,
and only then removes the socket and releases ownership. A later invocation may remove an exact stale
lock/socket whose recorded owner PID is dead. CLI stdin and socket request/response frames are capped
at 40 MiB.

The default database directory and file are created with modes `0700` and `0600`. Existing paths are
checked with `stat`; rvw does not chmod them when owner and mode are already safe. A failed chmod on a
new path is tolerated only when the resulting owner and mode are safe. Set `RVW_DATABASE_PATH` to use
an explicitly managed database path; rvw does not chmod existing components of that path. Missing
directory/file components created by rvw use creation modes `0700` / `0600`. The socket request includes this
expected path and is dispatched only when the viewer uses the same database. `rvw doctor --json`
reports the active path, its source, whether rvw manages its permissions, actual/expected permission
metadata and warnings, a real write-transaction probe, Agent transport connectivity, and installed
Skill status.

## Explicit runtime stop

```bash
rvw stop
rvw stop --json
```

This command stops only the runtime for the currently configured database. `RVW_DATABASE_PATH`
selects that database just as it does for startup; `RVW_AGENT_SOCKET_PATH`, when set, selects the
private socket to inspect. Stop never starts a runtime, opens or initializes SQLite, or creates a
missing database. It sends the private `runtime.stop` request to the verified owner rather than
signaling a recorded PID or killing a process on the HTTP port.

Successful JSON output is:

```json
{
  "ok": true,
  "stopped": true,
  "databasePath": "/absolute/path/to/reviews.sqlite"
}
```

`stopped: true` means the owner acknowledged shutdown and its original ownership lock has been
released after request, HTTP, and database cleanup. If there is no active runtime, stop succeeds with
`stopped: false`; repeated calls are idempotent. An absent socket with no live owner is also a success
when `RVW_AGENT_SOCKET_PATH` is explicit, because stop never falls back to direct database execution.
A dead-owner stale lock/socket may be reclaimed only after exact-inode validation. Stop pins the
owner record's per-instance UUID as well as its file identity through request, acknowledgement, and
completion polling; a replacement runtime cannot be stopped even if the filesystem reuses its inode.
A live owner without a valid instance token fails closed. Accepted HTTP/socket application operations
finish before Runtime closes even if the client has already disconnected.

Permission errors, database mismatch, non-rvw or malformed responses, incompatible protocol, an
unresponsive live owner, and shutdown timeout fail closed with the normal error envelope. Stop never
signals an unrelated live PID or treats a received acknowledgement alone as completed cleanup.
An older browser-owned runtime must first be ended using its prior tab-closing or Ctrl+C behavior;
the new CLI does not force-stop an incompatible runtime. Closing tabs, missing polls, and browser
crashes do not stop a new runtime. SIGINT/SIGTERM and process exit remain supported shutdown paths.

## Bundled Skills

`rvw skill install codex` and `rvw skill install claude` each install the same five capability-named
Skills: `rvw` for comment creation, handling, and synchronization; `rvw-review-compose` for a required
PR-scoped file map plus adaptive composition across a whole Pull Request, or adaptive composition for
an explicitly bounded review subject; `rvw-walkthrough` for one source-anchored ordered path;
`rvw-structure` for one bounded behavior map or PR-scoped file map; and `rvw-watch-comments` for
continuous new-post intake. The platform argument selects only
the destination Skill root. No Skill hardcodes an Agent identity; the current Agent may supply an
accurate optional `authorLabel`.

`rvw-review-compose` investigates committed code. For a whole Pull Request it requires at least one
file-map Structure (or explicitly reports why that requirement is unmet), then chooses only the useful
Walkthrough, normal Structure, or direct-code surfaces and rechecks the whole composition for overlap,
terminology drift, missing or cross-boundary risk, and over-fragmentation. An explicitly bounded local
subject may still need no Artifact. The composer does not require a fixed three-Artifact template,
mandatory reading order, or a Walkthrough / normal-Structure pair. Its candidate understanding units,
Structure roles, and Artifact briefs are session-local instructions to
the single-Artifact producers, and its recommended entry and resulting URIs are returned as ordinary
Agent output. It adds no Review Set, persistent group, Artifact kind, URI, database or API state, Viewer
UI, protocol capability, or generic runtime sub-Skill invocation framework. Review composition itself adds
no command schema or capability. The bundled Skills require protocol 8. Structure presentation
retains the protocol-6 shape without Regions.

The brief's subject, review question, purpose or behavior boundary, scope, inclusions, exclusions, and
emphasis control what a producer investigates. `mustEstablish`, suggested origins, relationships,
invariants, and other implementation assertions are candidates that the producer independently verifies
against committed source and tests; authoring authority and valid source coordinates do not prove a
semantic claim. An essential unsupported or contradicted claim returns to composition rather than being
forced into an Artifact. The composer activates each installed producer by canonical name through the
current host's native Skill mechanism and fails before Artifact operations when that producer is
unavailable or disabled. User-facing `$name` and `/name` spellings are not a shared invocation protocol.

When an existing Artifact URI is supplied, the composer uses the matching producer's current-value read
and same-subject update contract instead of publishing an unconditional revised copy. Existing
`structure.list` and `walkthrough list` may inspect bounded summaries or recover an uncertain
publication. The composer reads plausible Walkthrough candidates with `walkthrough get` before making a
same-subject decision and does not access SQLite or treat a title as proof of identity.

`rvw-watch-comments` documents the complete state-script stdin/stdout contract. Its driver derives
`--after` from task state, its auto-ack reuses each batch operation's idempotency key and status post
only when that batch is retried, accepts the current runtime's accurate `--author-label` for the
acknowledgement/final post, and hands every acknowledged lease to one fresh subagent in the
same parent scheduling turn. The parent never substitutes direct processing. Each subagent handoff uses
an absolute JSON result path rather than relying on relayed completion text. Subagent outcomes carry
`body`, `relatedCommitOid`, a complete `references` array, `pushStatus`, and nullable
`pushedHeadOid` and `synchronizedHeadOid`. The pushed OID is retained after a sync failure and passed
to the retry worker; it is null when nothing was pushed. A successful pushed outcome sets
`synchronizedHeadOid` and `relatedCommitOid` to the returned head after checking that it includes the
pushed commit. Unpushed or sync/check-failed outcomes use null for `synchronizedHeadOid`. Parents
independently check ancestry in the repository from fresh `comment get` before posting success.
The Skill uses typed references by default for concrete code behavior, implemented
changes, and relevant tests when an exact committed range adds navigation value. Investigation-only
outcomes may cite their evidence commit without claiming that a change was pushed.

Each rvw-managed installation records the bundled digest. Status distinguishes a clean older bundle
(`updateAvailable` and `updateRequired`), local customization (`locallyModified`), and a differing
installation with no trustworthy rvw marker (`unmanaged-difference`). None is overwritten without
an explicit forced install.

`rvw-walkthrough` constrains commit identity, code references, diagram bindings, CLI validation,
passive publication and update, and explicit destructive authorization for one bounded Walkthrough. It
treats the explanation as one ordered orientation path made of small question/evidence/understanding
updates. When multiple actors, states, conditions, ordering constraints, or branches would otherwise
need to be reconstructed from prose, it selects a question-appropriate Mermaid diagram as a standard
explanatory tool; local changes may still be clearest with no diagram. It follows an upstream brief's subject, review
question, purpose, scope, inclusions, exclusions, and emphasis as authoring authority, while independently
verifying `mustEstablish` and all implementation assertions. It uses a flexible default guide only for
unspecified choices. It does not own PR-wide coverage, Artifact count, or the type mix, but it
retains the local rejection boundary when the requested subject has no useful ordered path. It
deliberately avoids a fixed template, an exhaustive review boundary, and AI-review conclusions.

`rvw-structure` produces either one PR-relevant behavior/review-question space with a factual code
entrypoint or one PR-scoped file map whose factual origin is a real file from which its bounded file
relations can be checked. It gives an upstream brief's subject, review question, role, behavior boundary,
scope, inclusions, exclusions, and emphasis
and requested spatial-presentation emphasis, independently verifies every suggested origin,
relation, invariant, and other implementation assertion in committed code, and publishes stable-ID Node
and Edge claims plus an optional thesis, attention start, and connected exact-relation primary backbone
at one exact commit. It
does not choose PR-wide coverage, the type mix, or companion Artifacts. It retains the local rejection
boundaries for ordered prose or transition paths, missing role-appropriate factual origins, and generic
repository architecture inventories; a source-verifiable PR-scoped file map is the narrow permitted
file-inventory use. It also
rejects giant or inferred graphs, vague relationships, raw coordinates or reviewer-state instructions, implicit
same-URI subject changes, browser control, and deletion without exact preview authorization.

## Protocol discovery

For a comment whose target is `kind: "walkthrough"`, `rvw comment get` also returns the complete
current `walkthrough` object. This gives the Agent the explanation body and exact code references being
discussed without relying on rendered browser positions. If the Walkthrough is updated, the same
comment URI subsequently returns the updated current object.

`rvw protocol --json` returns `protocolVersion: 8`, the application version, and these capabilities:

```text
agent.transport
comment.create
comment.list
comment.watch
comment.watchOwnership
comment.changePermission
comment.read
comment.reply
comment.edit
comment.codeReferences
comment.githubArtifact
comment.resolve
comment.reopen
pullRequest.sync
pullRequest.list
pullRequest.archive
structure.list
structure.read
structure.presentation
structure.preview
structure.publish
structure.update
structure.delete
walkthrough.list
walkthrough.read
walkthrough.publish
walkthrough.update
walkthrough.delete
walkthrough.htmlPreview
walkthrough.staticAssets
```

Consumers must reject an unsupported protocol version or missing required capability rather than
guessing a fallback command.

## Pull Request list and archive

```bash
rvw pr list --json
rvw pr list --include-archived --include-closed --offset 0 --limit 50 --json
rvw pr archive <PR> --json
rvw pr unarchive <PR> --json
```

These are additive v6 capabilities: `pullRequest.list` and `pullRequest.archive`.
List returns `{ ok, items, pagination }`; each summary includes `pullRequestId`, repository identity,
title, cached GitHub status and dates, review item counts, and nullable `archivedAt`.
Pagination includes `offset`, `limit`, `returned`, `total`, `hasMore`, and nullable `nextOffset`.
Defaults hide archived and Closed/Merged PRs independently; use both include flags for all saved PRs.
Filtering precedes pagination. Limit defaults to 50 and accepts 1–100; offset defaults to 0.

Archive commands accept a saved PR URL or an unambiguous number and return `{ ok, pullRequest }`
with nullable `archivedAt`. They set an explicit state: retries preserve the original archive timestamp
and do not emit another change when the requested state already holds. Unknown PRs return `PR_NOT_FOUND`.
Both commands and list use the Agent socket when available, with the existing direct database fallback.
They require neither a Git checkout nor GitHub access and never open a viewer.

Archive state belongs to the local database, is shared by its users and Agents, and survives open,
sync, refresh, and reset. It only filters the list; content, comments, and direct access remain usable.
New commits or comments never unarchive automatically. Bundled Skills do not make archive decisions;
custom user Skills may inspect GitHub reviews and invoke these commands with the user's own rules.

### HTML Walkthrough comment targets

Walkthrough comment targets optionally accept `htmlAnchor` with `fenceStartLine` (the opening fence's
1-based source line) and `path` (child-node indexes from the rendered `.rvw-preview-root`). Text
selections additionally include `startOffset`, `endPath`, and `endOffset`, using DOM Range UTF-16
coordinates. These paths describe rvw's sanitized and instrumented rendering, not the authored HTML
source tree. Producers should normally create these comments through the viewer.

Creation also requires `expectedDocumentHash`, the SHA-256 hex digest of the LF-normalized complete
Walkthrough body. A stale hash or a source range outside the named HTML fence is rejected. The saved
target includes `htmlAnchor` alongside its existing source lines, quoted source and document hash;
`expectedDocumentHash` is only a write precondition. A body update makes precise HTML targets
Outdated, keeping their threads. Legacy line-only targets retain quoted-line remapping.

### Static artifact import and assets

`walkthrough.staticAssets` advertises standalone HTML and bundled assets. `walkthrough publish/update` accept optional `assets: [{path, mediaType, base64}]`; `get` returns only asset metadata. `--html <file>` fills the body from a standalone HTML file; omit stdin `body`. `--assets-dir <dir>` fills assets from local regular files; omit stdin `assets`. Existing JSON-only calls remain compatible. See [static-artifacts.md](static-artifacts.md) for MIME/size/path constraints and atomic replacement/preservation/deletion semantics.
