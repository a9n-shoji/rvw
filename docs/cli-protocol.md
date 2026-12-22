# CLI protocol v9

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
Agent and human write channels. Version 7 added per-post `allowChanges` and events for permission
changes. Version 8 added `github-artifact` to the closed union of targets returned by `comment get`
and `comment list`. Version 9 removes the separate relationship graph commands, capabilities, and
counts. Review the [upgrade notes](compatibility.md#protocol-9-への更新) before opening an existing
database. Upgrade consumers and all four bundled Skills together. They require version 9.

This protocol carries human review decisions from rvw's repository reading surface to an external
Agent, lets an explicitly authorized Agent record review findings, and lets that Agent publish a
source-anchored Walkthrough back to the human. It is not an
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
rvw comment watch [--after <CURSOR>] [--interval <SECONDS> | --interval-ms <MILLISECONDS>] --json-seq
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

The `comment.githubArtifact` capability covers GitHub PR artifacts and PR body uploads.
Omit `selection` to comment on the entire document.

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

Check for `comment.githubArtifactSelection` before creating a selection comment.
For a text selection, the target also carries an object such as
`"selection": {"view":"preview","start":6,"quotedText":"passed"}`. The view is `source` for
HTML source and `preview` for rendered HTML, Markdown and plain text. The start is a zero-based
UTF-16 offset (0 through 2147483647) in the concatenated text nodes of that view, excluding
styles, hidden HTML content and nested attachments. The quote is nonblank, contains
no NUL, and has at most 8192 UTF-16 code units. This is caller-provided text. The viewer checks
the quote at its recorded position before showing a marker. The service checks the artifact hash
without rendering the document or downloading an upload.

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

With a current server, `comment get` also supplies `investigationContext`, a lowercase 64-digit
hex fingerprint of the cached PR and current target. It covers the synchronized title and body even
when the body is omitted, and tracks the current GitHub Artifact or Walkthrough for those targets.
Re-reading unchanged content after a fetch preserves the fingerprint. When the field is absent,
use parent review and skip automatic delivery.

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
For GitHub artifacts, list and get return the saved ID, name, hash and optional selection. The CLI omits report bodies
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

With the `comment.investigationGuard` capability, a watcher can include `expectedInvestigation`
on `comment edit` to finish an investigation against the snapshot it read. The `--post` argument
identifies the acknowledgement reply. Copy the initial `investigationContext` into `contextHash`.
Exclude this acknowledgement from the thread, and keep the count of posts seen during investigation.
After validating the thread, hash that many leading posts in returned order using SHA-256 on the
UTF-8 bytes of `JSON.stringify(posts.map(p => [p.id, p.updatedAt]))`. Use the latest verified
versions for sibling acknowledgements that the same driver successfully replaced. Later questions
are outside this prefix.

```json
{
  "body": "調査結果を確認しました。",
  "watchTask": { "taskId": "11111111-1111-4111-8111-111111111111", "generation": 3 },
  "expectedInvestigation": {
    "headOid": "0123456789abcdef0123456789abcdef01234567",
    "contextHash": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    "history": {
      "count": 1,
      "hash": "e4842019d6b148e8a434cde460f090529da6ce511b2cb2e8548144508c8aad1a"
    },
    "statusUpdatedAt": "2026-12-19T10:00:01.000Z",
    "triggers": [
      { "postId": "33333333-3333-4333-8333-333333333333", "updatedAt": "2026-12-19T10:00:00.000Z" }
    ]
  }
}
```

This field requires `watchTask` and at least one trigger. The optional `expiresAtMs` inside
`expectedInvestigation` is an exclusive Unix millisecond deadline. It rejects a late socket
write with `STALE_CONTENT` even after the CLI caller times out. The same database transaction checks
the active task, unresolved thread, cached head, current evidence, history prefix and all supplied posts. Each trigger must still
belong to the thread, be unchanged, and have `allowChanges: false`. The target must be a separate
reply containing exactly `🔎 確認中です…` with the supplied `statusUpdatedAt`. A stale head,
trigger or acknowledgement fails with `STALE_CONTENT` and leaves the thread untouched. Existing
missing-comment, missing-post, resolved-thread and superseded-task errors still apply. Re-read the
thread before deciding how to handle a failed edit. Do not retry without the guard.

For a parent-applied outcome or a terminal warning on a current server, use `watchTask` and
`expectedAcknowledgementAt` with the intact acknowledgement's exact `updatedAt`. This checks
that the post is still the pending reply with that version and has no human edits. This option
is mutually exclusive with `expectedInvestigation`. Never use it to bypass an investigation failure.

### Continuous watch

`rvw comment watch --json-seq` watches new root comments and replies across all PRs saved in the
selected rvw database. A cursorless invocation emits a `ready` frame anchored at the current event
position and does not replay existing unresolved comments. Each subsequent `comment-posted` frame
contains an opaque database-scoped cursor plus `sequence`, `postId`, `commentRef`, `pullRequestUrl`,
`createdAt`, and `deleted`. It is a minimal trigger; consumers must
run `comment get` for complete context. Edits, deletions, resolve, and reopen do not create new events.
An existing event survives post deletion and is then returned with `deleted: true`.

Persist the `ready` or event cursor outside the reviewed repository. Resume with `--after <CURSOR>`.
A cursor from another database, beyond the current event sequence, or otherwise invalid fails.
Independent tasks may consume the log with separate cursors.

The CLI waits 10 seconds between polls by default. `--interval` accepts whole seconds from 1 to 300.
When `rvw protocol --json` advertises `comment.watchIntervalMs`, callers can instead pass
`--interval-ms` with an integer from 100 to 300000. Specifying both options returns `INVALID_INPUT`.
The CLI reads subsequent pages immediately while more events are available. `--once` reads one page
and exits.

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
A retry reuses the intact acknowledgement without editing it. It skips a deleted, human-edited
or finalized reply and continues other operations. Later batches create their own replies. Each returned post exposes `allowChanges` (default false).
Human UI submissions may set it; Agent create/reply/edit inputs cannot grant it. The UI permission
endpoint emits another `comment-posted` envelope with the same post ID, new sequence, and
`kind: "permission-changed"`; creation events use `kind: "posted"`. Events carry `allowChanges` as
historical routing context; a fresh post read remains authoritative before writes. Permission is
never an instruction: determine intent from the body, and do not change anything unnecessarily.
The Skill requires the triggering post's current permission before code/GitHub changes, and verifies
the live head repository, branch, and OID so fork PRs cannot target the base repository accidentally.
Requested rvw-local Walkthrough creation and updates, including bundled assets, do not
require `allowChanges`; another or unknown author remains code/GitHub read-only. The bundled
`watch-state.mjs reserve-write --purpose artifact` checks current post/thread actionability and
acquires the same shared branch reservation as code writes, including for investigation leases.
The default purpose is `code`, which still requires the change lane and fresh code permission.
An Artifact reservation never upgrades a lease's code permission. Artifact deletion still requires
separate explicit authorization. This is a Skill policy and additive task-script option; public CLI
and socket request schemas are unchanged.

The Skill also bundles one aggregate preflight, a cursor-resolving RFC 7464 driver, an empty-to-non-empty
pending waiter, and an auto-ack command. The normal driver uses `--auto-finish` and polls every 100 ms when the CLI supports
`comment.watchIntervalMs`, or once per second otherwise. It invokes auto-ack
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
  "title": "Request storage",
  "body": "~~~html-preview\n<article><p><a href=\"rvw-ref:handler\">The handler</a> uses <a href=\"rvw-ref:repository\">the request repository</a> registered in <a href=\"rvw-ref:composition\">the composition root</a>.</p></article>\n~~~",
  "authorLabel": "Agent name",
  "diagramBindings": {},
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

## Local transport and database path

While an rvw runtime is running, even with no browser tabs open, it exposes a database-scoped Unix socket
with mode `0600` inside a per-user `0700` temporary directory. Agent CLI commands try that socket
first, so writes such as comment creation, reply, resolve, Walkthrough update,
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
They are private operations. Internal socket protocol <!-- rvw-value:AGENT_SOCKET_PROTOCOL_VERSION -->12<!-- /rvw-value --> pairs with public Agent
protocol <!-- rvw-value:PROTOCOL_VERSION -->9<!-- /rvw-value -->. A version mismatch returns `STALE_PROTOCOL` before dispatch.
Stop a running viewer with the matching CLI's `rvw stop` before upgrading, then start the new
runtime with `rvw open`.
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

`rvw skill install codex` and `rvw skill install claude` install the same four Skills.

- `rvw` handles review comments and synchronization.
- `rvw-review-compose` selects direct code reading and any useful Walkthroughs for a Pull Request or a specific question.
- `rvw-walkthrough` manages one source-anchored explanation.
- `rvw-watch-comments` handles continuous new-post intake.

The platform selects the destination Skill root. The current Agent may supply an accurate optional
`authorLabel`.

`rvw-review-compose` investigates committed code. A whole Pull Request may need no Walkthrough if
the reader can verify the change directly in code. When an explanation helps, the composer checks
for repeated context, inconsistent terms, hidden dependencies, and unnecessary splits. Its briefs
stay in the session. The recommended entry and any resulting URIs are ordinary Agent output.
Composition adds no command, capability, database record, or mandatory reading order.

The brief's subject, review question, purpose or behavior boundary, scope, inclusions, exclusions, and
emphasis control what the producer investigates. `mustEstablish`, suggested relationships,
invariants, and other implementation assertions are candidates that the producer independently verifies
against committed source and tests; authoring authority and valid source coordinates do not prove a
semantic claim. An essential unsupported or contradicted claim returns to composition rather than being
forced into an Artifact. The composer activates `rvw-walkthrough` through the current host's native
Skill mechanism and fails before Walkthrough operations when the producer is
unavailable or disabled. User-facing `$name` and `/name` spellings are not a shared invocation protocol.

When given a Walkthrough URI, the composer reads its current value. Otherwise it may use
`walkthrough list` to discover candidates and `walkthrough get` to verify each plausible match.
An authorized update to the same subject keeps its existing URI. Supplying a URI or asking for a
recommendation alone never authorizes a write.

`rvw-watch-comments` documents the complete state-script stdin/stdout contract. Its driver derives
`--after` from task state, its auto-ack reuses each batch operation's idempotency key and status post
only when that batch is retried, accepts the current runtime's accurate `--author-label` for the
acknowledgement/final post, and hands every acknowledged lease to one subagent in the
same parent scheduling turn. The parent never substitutes direct processing. For a verified
follow-up it can resume the idle investigation worker from the previous lease. With
`comment.investigationGuard`, the driver can deliver a single read-only investigation by validating
its result file, re-reading the thread and issuing a guarded edit. Changes, Artifact writes,
multi-thread batches and older compatible CLIs keep parent-applied results. Each subagent handoff uses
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

`rvw-walkthrough` verifies code references against one committed snapshot. A new Walkthrough uses
static HTML. It can trace a concrete case or explain a relationship with a table or inline SVG and
nearby `rvw-ref:` links. A question about ownership or dependencies needs no invented execution order.
Existing Markdown and Mermaid Walkthroughs retain their format unless conversion is requested.
The producer handles one subject at a time. Publication and updates leave viewer navigation to the
human. Deletion requires explicit authorization.

## Protocol discovery

For a comment whose target is `kind: "walkthrough"`, `rvw comment get` also returns the complete
current `walkthrough` object. This gives the Agent the explanation body and exact code references being
discussed without relying on rendered browser positions. If the Walkthrough is updated, the same
comment URI subsequently returns the updated current object.

`rvw protocol --json` returns `protocolVersion: 9`, the application version, and these capabilities:

```text
agent.transport
comment.create
comment.list
comment.watch
comment.watchIntervalMs
comment.watchOwnership
comment.changePermission
comment.read
comment.reply
comment.edit
comment.investigationGuard
comment.codeReferences
comment.githubArtifact
comment.githubArtifactSelection
comment.resolve
comment.reopen
pullRequest.sync
pullRequest.list
pullRequest.archive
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

These commands use `pullRequest.list` and `pullRequest.archive`.
List returns `{ ok, items, pagination }`. Each summary includes `pullRequestId`, repository identity,
title, cached GitHub status and dates, approval, comment and Walkthrough counts, and nullable `archivedAt`.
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
