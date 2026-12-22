# Architecture

rvw is a human reading environment for the software produced by a pull request. Its primary code
read model is the repository snapshot at an exact Git commit. Pull Request metadata explains intent;
commit ranges and diffs are derived lenses that locate change inside that snapshot. Changed files do
not limit which repository documents can be opened, searched, or commented on.

rvw is a local Node.js application with four boundaries:

- `domain`: pure commit/document, source-anchor, comment, Walkthrough, and line-mapping rules.
- `application`: use cases shared by HTTP and CLI transports.
- `infrastructure`: SQLite, Git, GitHub CLI, filesystem, and subprocess adapters.
- `server`, `cli`, and `web`: transport and presentation only.

The SQLite database is user-global by default. Observed PR heads are retained by `refs/rvw/...` in the base
repository's common Git directory. The browser polls `app_meta.change_sequence` for data updates,
independently of the database-scoped runtime's lifetime. The runtime persists until explicitly stopped
and has no agent session coupling. It exposes a user/database-specific Unix socket inside a `0700`
temporary directory as an alternate transport for the same application service and for the internal
`viewer.open` and `runtime.stop` lifecycle requests. A later `rvw open`
resolves its requested Pull Request through that owner and opens another URL on the same HTTP origin;
it does not construct another Runtime, SQLite connection, or HTTP server. Different explicitly selected
database paths have separate socket identities and may run independently. Agent
CLI operations prefer that socket and fall back to direct local execution only before a request has
been sent and only when no socket path was explicitly configured. `RVW_AGENT_SOCKET_PATH` is
fail-closed: an unavailable or database-mismatched configured socket never falls back to SQLite. A
sent operation with an unknown outcome is never automatically repeated. Concurrent starters for one
database compete for an atomic filesystem owner lock before Runtime and HTTP initialization, so only
the winner can become the runtime. A loser delegates its open request to the winner and exits instead
of becoming a second owner. If that owner is already stopping, the loser retries election after the
owner releases its lock; the next lock winner alone initializes Runtime. A later invocation recovers a dead-PID lock and stale socket by
exact inode. Shutdown stops accepting socket requests, drains HTTP, and closes Runtime/SQLite before
removing the socket and releasing the owner lock, so a new runtime cannot start while the old one is
still draining. Transport diagnostics report the
socket, connection, database identity, selected transport, and fallback reason. Doctor also executes
a rollback-only write transaction instead of inferring writeability from Unix modes.

The viewer reads committed Git objects rather than the worktree or index. That keeps the human's
reading context stable while an external Agent edits, tests, commits, and pushes. Comments bridge the
two processes through stable references and the JSON CLI protocol: an authorized Agent can create an
ordinary unresolved thread or act on an existing one through the same application validation used by
the browser. Post bodies remain UTF-8 Markdown source in SQLite and render as sanitized GFM with soft
line breaks, repository-relative links and images, and strict display-only Mermaid diagrams. Link and
image resolution uses the post's related commit, repository target, current Walkthrough source, or
thread creation head in that order. A post may additionally own validated `rvw-ref:` links backed by
typed paths and optional line ranges at its exact related commit. Comment Markdown still has neither
source-position targets nor Mermaid-node bindings. Walkthroughs reuse the same code-reference model
and renderer while adding their document mapping and diagram bindings. Browser state, prompts, and
Agent sessions never enter the domain model.

New root posts and replies also append a database-wide event sequence. A long-running external Agent
task may consume that sequence with an opaque database-scoped cursor through `rvw comment watch`.
rvw retains minimal event identifiers independently of deletable posts and owns only ordering and
replay. The bundled Skill's task-local state script atomically owns its cursor, queue, leases, retries,
per-batch status posts, self-event suppression, and a recovery mirror of writer ownership. The rvw
database atomically fences the active watch generation while acquiring each shared repository writer
reservation, so different task-state databases cannot overlap writers. After claim, the
task creates one immediate acknowledgement per currently unresolved affected thread and later edits that same normal post
to the final outcome. A retry of that batch restores its acknowledgement, while a later batch for the
same thread creates a new post and preserves the earlier outcome. The parent reserves subagent capacity
before intake; the driver caps in-flight claims to that capacity and polls task state to drain same-PR
follow-ups after lease release and retries after their due time. Every acknowledged lease is handed to
one fresh subagent immediately, while the parent retains only intake, state, and final-post ownership.
Separate tasks retain separate private state, while the rvw database holds one active logical watcher
generation that fences superseded states and retains old-generation writer reservations until their
exact leases release them. The event cursor remains an independent stream position.
Historical events for resolved or missing threads are durably skipped before acknowledgement. This
terminal-bound consumer is not a daemon
and rvw never starts it. A durable
reply-idempotency ledger makes an exact caller-payload retry safe without introducing Agent session
identity into comments.

Agents publish Walkthroughs through the CLI. Each explanation links to files or inclusive line ranges
in one Git commit. New explanations use a static HTML preview in the Markdown body. Existing Markdown
and Mermaid diagrams retain their links and node bindings. SQLite stores one current explanation per
stable Walkthrough ID. The CLI can read and replace that value in place. The HTTP API exposes reads and
human-confirmed deletion. Whole-document comments keep targeting the stable ID across updates.
Line comments retain a document hash and exact quote. They re-anchor only on a unique current match
and otherwise appear Outdated. Precise HTML selections become Outdated when the body changes.
Mermaid feedback targets the complete source fence. Deletion removes the Walkthrough, its bundled
assets, and its attached feedback together.

Publication and updates leave browser navigation to the reader. When the reader follows a link or a
bound Mermaid node, the viewer opens the matching code at the latest saved head if the reference maps
unambiguously. Otherwise it offers the original source snapshot. The explanation stays open in its
own tab.

The browser owns an ephemeral two-pane workspace: every document identity may appear once per pane, tabs
can move between panes, ordinary document-opening clicks target the left pane, and modifier-click targets
the right pane regardless of focus or origin. Pane placement never enters SQLite or the Agent protocol. Repository Markdown uses
the same exact Git document fetch and can switch locally between source and a safe rendered preview.
The preview preserves native browser text selection while translating parser positions back to source line ranges;
it never persists DOM or layout coordinates.
The selection boundary resolves to the smallest mapped Markdown leaf, and its composer is portaled
into a React-owned declarative slot in normal document flow immediately after the selected block so
wrapped text is never covered.
Relative preview and comment images are fetched from their resolved exact commit through a size-limited
read-only endpoint. Static HTML Walkthroughs can reference bundled assets or repository images from
their source commit. Unsupported image URLs render as non-fetching placeholders. Same-origin SVG asset responses carry a restrictive Content Security
Policy and sandbox so direct navigation cannot execute repository-controlled script under the viewer origin.

The four bundled Skills share a CLI contract across Codex and Claude Code.

- `rvw` handles review comments and synchronization.
- `rvw-review-compose` chooses where to read code directly and where a Walkthrough helps. Either a
  whole Pull Request or a specific question may need no Walkthrough.
- `rvw-walkthrough` produces one source-anchored explanation. It can follow a concrete case through
  the code or show relationships such as ownership, dependencies, and contracts in a table or diagram.
- `rvw-watch-comments` keeps an external Agent task subscribed to new posts and verifies PR ownership
  before allowing code changes.

The composer calls `rvw-walkthrough` by its canonical name through the host's native Skill mechanism.
Its brief defines the question, scope, and emphasis. The producer checks implementation claims against
committed source and tests. The brief and suggested reading order stay within the session. Composition
uses the existing Walkthrough operations and adds no persisted review plan or protocol capability.
Each platform installs the same Skill directories under its own root. Installer metadata records the
bundled digest so update availability and local customization are reported separately.

Browser polling carries only change-sequence and domain-revision data; it does not renew a viewer
lease or control shutdown. Closing the last tab, reloading, browser crashes, missing polls, and machine
suspend do not stop the runtime. By default, `rvw` and `rvw open` start a background runtime when none
exists, open the browser after readiness, and return control to the terminal after the OS browser-launch
request succeeds. They do not wait for the browser's first request. A failed initial startup or browser
launch cleans up the new worker; a browser-launch failure when reusing an existing runtime leaves that
runtime running. Later opens use the runtime socket and same HTTP origin without viewer reservations.

`rvw stop` asks the current database's owner to shut down through the private `runtime.stop` socket
operation. It does not initialize Runtime or SQLite, send a signal to a recorded PID, or target a
process merely because it occupies the HTTP port. A missing runtime is an idempotent success,
including an explicitly selected socket that is absent with no live owner. Unsafe socket permissions, a database mismatch, a non-rvw or incompatible endpoint,
and an unresponsive live owner fail closed. The command waits for acknowledgement and the original
owner lock's release after cleanup; timeout is an error. A fresh UUID in each owner record is checked
alongside file identity in the stop request, acknowledgement, and completion poll, preventing a
replacement runtime from being targeted even if an inode is reused. Accepted application work drains
even after its HTTP or socket client disconnects. `RVW_DATABASE_PATH` scopes
both startup and stop. Private socket protocol <!-- rvw-value:AGENT_SOCKET_PROTOCOL_VERSION -->12<!-- /rvw-value --> rejects mismatched clients before dispatch.
The public Agent protocol is <!-- rvw-value:PROTOCOL_VERSION -->9<!-- /rvw-value -->. Stop remains a private operation. Explicit stop,
SIGINT/SIGTERM, and process exit end the runtime; there is no browser-tab idle timeout.

`--foreground` explicitly owns a terminal-attached runtime and conflicts with an existing owner.
`--no-open` disables browser launch: it reuses an active runtime, prints the URL, and returns, or starts
a terminal-attached, signal-managed runtime when none exists. Neither form holds a browser lease.
A new runtime uses the stable default port <!-- rvw-value:DEFAULT_VIEWER_PORT -->43117<!-- /rvw-value --> for a stable URL across normal restarts; explicit
`--port 0` opts into an ephemeral port. An omitted port reuses any active runtime, while an explicit
nonzero port must match it; otherwise the command reports a conflict instead of starting a second server.

The React root treats a URL without `pullRequestId` as a lightweight workspace index over the
user-global database. Its paginated summary query first bounds the Pull Request rows and then aggregates
their comment and Walkthrough counts in SQLite, without reading Git objects or contacting GitHub. Selecting a saved Pull Request mounts the existing
commit-backed review screen; the index and review screen share change-sequence polling and
use the browser History API for transitions. A history traversal back into a review also restores that
entry's focused reading destination; a fresh row selection starts a fresh ephemeral review workspace.
