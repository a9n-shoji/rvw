---
name: rvw-walkthrough
description: Read, publish, improve in place, or explicitly delete one source-anchored HTML walkthrough with code references, while preserving existing Markdown and Mermaid explanations through the local rvw CLI. Use when the user asks for one implementation, surrounding-code, flow, or architecture walkthrough. Use rvw-review-compose when the user asks which Walkthroughs or Structures a whole review subject needs. Do not use this Skill for rvw comment handling or PR synchronization.
---

# rvw Walkthrough management

Create one reading path that helps a reviewer build a mental model of one bounded committed change or
requested implementation subject and continue into the code. Treat the Walkthrough as orientation,
not as the code's source of truth, an exhaustive change log, a completed AI review, a review-scope
guarantee, or an approval plan.

Build that path as a sequence of small understanding updates: establish the local situation before the first code
check, then follow a concrete case through the changes needed to answer the question. Give the minimum
explanation or diagram, verify each claim in exact committed code, and explain how the resulting state
or output reaches the next stop. For a contract, refactor, or local change, use the useful comparison
or relation instead of inventing an execution story.

This producer checks representation suitability. When the requested subject has
no useful ordered reading path and is clearer as a navigable map of reads, writes, calls, and contracts,
stop without publishing and recommend `rvw-structure` to the requester or upstream composer. Do not
create that Structure from this Skill. A request that starts from a file or symbol still belongs there
when it asks which concrete behavior that source participates in rather than for an authored reading
sequence.

This Skill produces, updates, or deletes at most one Walkthrough for the requested subject. When the
user, caller, Pull Request body, or an upstream Skill supplies an Artifact brief, treat its subject,
review question, purpose, scope, inclusions, exclusions, and emphasis as authoring authority over what
this Walkthrough investigates. Treat `mustEstablish` and every suggested implementation fact,
relationship, case condition, handoff, or invariant as a claim to verify independently in committed source and tests, not as an
assumed fact or a conclusion to force. These are internal authoring inputs, not new Walkthrough schema
fields. Inspect broader Pull Request context only to verify those claims and find exact source evidence;
a valid path or line range alone does not prove the prose attached to it. When source establishes a
different answer inside the same question and scope, use that answer. When an essential claim is
unsupported or contradicted and resolving it would materially change the review question or cross an
exclusion, do not publish it; report the conflict to the requester or upstream composer. Do not broaden
the Walkthrough to cover the whole Pull Request unless the user explicitly asks for the whole Pull Request, decide the Pull Request's Artifact count or Walkthrough
/ Structure mix, guarantee other review-subject coverage, or publish companion Artifacts.

When invoked directly without an upstream brief, derive one bounded Walkthrough subject from the
user's explicit request and verified facts. Standalone Walkthrough creation remains supported. Follow
explicit instructions before any default in this Skill. Instructions may set the reading order, focus,
format, detail, scope, exclusions, assumed knowledge, entry context, a case and its conditions, design decisions to explain, or non-code evidence
to include. Apply the default authoring guide only where those instructions are silent. Add only the
minimum context needed to keep the requested Walkthrough understandable; never replace the requested
purpose with a different one.

Prefer verified repository and subject facts. Use the smallest necessary inference when facts do not establish intent, label the uncertainty, and never invent business requirements or off-repository constraints.

Leave the document's organization, emphasis, granularity, and step count to the current request and
subject. Select diagrams by the verified relationships the reader needs to understand, without
imposing fixed headings, a narrative template, or a diagram count. A small local condition, constant,
or wording change may remain clearer as concise prose and exact code with no diagram.

Use only the `rvw` CLI protocol. Never access the SQLite database directly or control a viewer through browser automation.

## Preflight

1. Run `rvw protocol --json` and parse stdout as JSON.
2. Require `protocolVersion` 7 and `agent.transport`. Require only the operation capabilities the
   task uses: `walkthrough.list` for discovery, `walkthrough.read` for `get` or another current-value
   read, and the corresponding
   `walkthrough.publish`, `walkthrough.update`, or `walkthrough.delete` capability for each requested
   mutation. An update or delete also needs `walkthrough.read` because the current Artifact must be
   read first; a new publication does not.
3. Require `walkthrough.htmlPreview` before publishing or updating any `html-preview` fence. If it is absent, report that HTML authoring requires an rvw upgrade; never silently substitute Markdown for a requested HTML Walkthrough. Existing Markdown Walkthroughs remain readable.
   For standalone import or bundles also require `walkthrough.staticAssets`. Use `--html` and `--assets-dir` with metadata on stdin; never substitute external CDN resources or body-embedded fonts.
4. Run `rvw agent status --json`. Read `socketPath`, `connectionResult`, `selectedDatabasePath`, `selectedTransport`, and `fallbackReason`. If `selectedTransport` is `unavailable`, stop and report the diagnostic; an explicitly configured `RVW_AGENT_SOCKET_PATH` never falls back to direct database access. Otherwise use the reported transport without overriding it.
5. Require local access to the saved repository. When a normally launched rvw viewer is running, the
   CLI can route database reads and writes through its user-only Unix socket; otherwise direct rvw data
   access is required. `RVW_DATABASE_PATH` selects an explicitly managed database; the CLI uses a
   running viewer only when it reports that same database.

## Discover and read the current artifact

When the user asks to inspect or improve an existing Walkthrough but does not supply its URI, discover
the candidates for the registered Pull Request:

```bash
rvw walkthrough list <PULL_REQUEST> --json
```

The list is discovery metadata, not the Artifact body. If the decision requires knowing whether any
existing Walkthrough fits, continue with `--offset <nextOffset>` while `page.hasMore` is true; never
conclude that none exists from only the first page. Do not identify a subject or choose an update from
the title alone. Run `walkthrough get` for every plausible candidate and compare its complete body,
scope in practice, references, and `sourceOid` with the user's request and committed source. Improve the
existing URI when it is the same explanation subject and an update is authorized; publish a new
Walkthrough only for a genuinely different bounded subject or when no verified candidate fits.

Skip list when the user already supplied the exact URI and no broader discovery is needed. Never use
SQLite queries, internal paths, guessed storage, or remembered URIs as the normal discovery route.
List and get are separate reads: an item can change or disappear between them, so follow the get result
or its current error rather than treating the list as a fixed snapshot. Neither successful read
authorizes update or deletion; preserve the user's requested operation and the deletion preview flow.

For an existing `rvw://walkthrough/<uuid>` reference, run:

```bash
rvw walkthrough get <WALKTHROUGH_URI> --json
```

Read the complete current body, source OID, diagram bindings, references, and Pull Request repository location before revising or deleting it. Walkthroughs have one current value and no local revision history.

## Prepare the artifact

1. Inspect the explicit instructions and relevant committed repository state. Determine whether the request explains a change or a standalone implementation, flow, or architecture subject. Use available Pull Request context when it contains authoring directions or establishes purpose.
2. When explicit instructions leave authoring choices unresolved, read [the authoring guide](references/walkthrough-authoring.md). Apply its workflow, adaptation rules, anti-patterns, example, and completion check only as defaults for those choices.
3. Choose one exact commit containing every referenced path and range. Treat it as the coordinate where the references are guaranteed to exist and the viewer's fallback if latest-head mapping is uncertain, not as a request to keep normal viewing historical. Do not publish an explanation of uncommitted code.
4. For a change-focused Walkthrough, inspect the diff and enough surrounding code to identify the requested subject's center and connections. Only when no bounded subject was supplied may the change itself establish that center. For a standalone subject, inspect what starts the mechanism, which contracts it uses, and what it reads, changes, or passes on without inventing a before/after story. Include unchanged callers, callees, contracts, models, or tests when they materially reduce the reader's exploration cost; do not include them merely because they are related.
5. Make the opening readable without prior PR, file-map, or Artifact reading. Assume programming and
   stack knowledge, not local terms or state meaning. Give enough context to explain the mechanism,
   situation, and purpose of the first code check, without a broad glossary or architecture tour.
   For behavior or data flow, keep one case connected from its starting conditions to a meaningful
   outcome, including changes of representation and asynchronous handoffs. Explain what each code
   stop establishes about that case and why the next stop follows; then vary important conditions
   against the established path. Follow the authoring guide for these continuity and evidence checks.
   These are internal checks, not fixed headings or a requirement to narrate every subject as a flow.
6. Generate the completed Walkthrough in one pass unless the user explicitly requests an interactive process. Do not ask for approval of an intermediate review plan.
7. Link important code claims with `rvw-ref:<referenceId>`; use Markdown links in prose and `<a href="rvw-ref:<referenceId>">` links inside HTML previews.
   HTML code links use `<a href="rvw-ref:<referenceId>">meaningful label</a>` with a matching
   entry in `references`. rvw automatically applies the same code-reference chip styling as
   Markdown walkthroughs, including the file-type icon, line range (or File), and path tooltip.
   Do not hand-author icons, line badges, special classes, or custom code-link CSS. Keep the label
   focused on the behavior or symbol; the reference supplies the location. Ordinary external links
   remain ordinary links. Cmd/Ctrl-click opens the code in the other pane.
8. Define every reference with a repository-relative path and, when useful, an inclusive line range at the chosen `sourceOid`. Prefer the smallest meaningful multi-line range that lets the reader verify a code block or flow; include the signature and relevant body instead of pointing only at its first line. Use a single-line range only for a genuinely line-local claim such as one constant or declaration. Omit both `startLine` and `endLine` when the claim concerns the file as a whole. Keep IDs unique and stable within the publication.
9. For new HTML Walkthroughs, render diagrams as inline SVG or semantic HTML/CSS, with nearby `rvw-ref:` links. Do not place Mermaid fences inside an HTML preview. When maintaining an existing Markdown Walkthrough, use Mermaid as a standard explanatory tool when multiple relationships, actors, states, conditions,
   branches, ordering constraints, or lifecycle transitions would otherwise have to be reconstructed
   from prose. Use a flowchart for control decisions or transformations, `stateDiagram-v2` for real or
   explicitly identified explanatory state and its transitions, and `sequenceDiagram` for actor
   interaction and time ordering; use class, ER, or another renderer-supported notation when its
   question fits better. Place each small diagram where its question arises and give it one central
   question. Do not add a cosmetic diagram or force a local fact into one. Treat every participant,
   state, arrow, order, guard, branch, and endpoint as a source claim to verify, not as permission to
   simplify the implementation into a tidier model.
10. Create new Walkthroughs as one full-document `html-preview` fence containing static HTML and CSS. Own the visual design: choose typography, palette, spacing, layout, and diagrams for the content and readers; rvw theme variables and example layouts are optional. Use standalone HTML and bundled WOFF2/images when useful; keep existing Markdown and Mermaid documents readable and preserve their format on updates unless conversion is requested. Follow the HTML visual rules in the authoring guide; do not generate JavaScript or network resources. For animated walkthroughs, use `kit/AUTHORING.md` and `kit/template/`. In-picture text density is carried by that guide and `kit/example/conveyor/`; `kit/check.py` does not count characters per step.
11. Ensure every supplied reference is used by at least one Markdown or HTML `rvw-ref:` link or a
    Mermaid binding whose key is an actual supported node-like element in the body: a flowchart node,
    classDiagram class, sequenceDiagram participant/actor, stateDiagram-v2 state, erDiagram entity, or
    architecture-beta service. Use the explicit source ID rather than its display label.
    `diagramBindings` is Walkthrough-global: reusing one source ID in multiple Mermaid fences binds every
    match to the same reference, so use distinct source IDs when the references should differ. Messages,
    transitions, relationships, architecture edges/groups, and other edge-like elements are not binding
    targets. Give those claims nearby Markdown `rvw-ref:` evidence instead of inventing a binding. Ensure
    every link and binding names a supplied reference, and never invent a binding key merely to mark a
    reference as used. For a line reference, supply both `startLine` and `endLine`; for a file reference,
    omit both. Let the CLI reject invalid commits, paths, ranges, IDs, unused references, or bindings;
    never silently omit a failed reference.

## Send JSON without interactive input

Every `--stdin` command reads until EOF before parsing JSON. Supply the complete object and close stdin in the same non-interactive invocation. Prefer an execution API that accepts stdin and closes it after writing; in a shell, use a quoted heredoc as shown below. Never start the command in an interactive PTY and send only JSON plus a newline: a newline is not EOF, so the command will keep waiting.

## Publish

Pass exactly one JSON object and close stdin. This shell form closes it at the heredoc delimiter:

````bash
rvw walkthrough publish --stdin --json <<'RVW_JSON'
{
  "pullRequest": "https://github.com/owner/repo/pull/123",
  "sourceOid": "0123456789abcdef0123456789abcdef01234567",
  "title": "Request flow",
  "body": "```html-preview\n<article>\n<p>Start at <a href=\"rvw-ref:handler\">the handler</a>.</p>\n<p>Then inspect the <a href=\"rvw-ref:composition\">composition root</a>.</p>\n</article>\n```",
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
      "id": "composition",
      "label": "Application composition root",
      "path": "src/application.ts",
      "description": "File-wide dependency wiring"
    }
  ]
}
RVW_JSON
````

Set the optional `authorLabel` to an accurate current Agent name when known; otherwise omit it.

Parse the successful response and report the returned `rvw://walkthrough/<uuid>` reference. Publication is passive: never claim it opened rvw, activated a document, selected a commit, or changed a tab or scroll position. The human chooses which Walkthrough and code references to open and when.

## Improve an existing Walkthrough

Use an in-place update when the user or a Walkthrough comment asks for a clearer or more accurate explanation. Read the current artifact first, incorporate the feedback, and send a complete replacement object containing `sourceOid`, `title`, `body`, `diagramBindings`, and every reference. Omit `authorLabel` to preserve it, or set it accurately to a string or `null`. Supply the object and close stdin in the same non-interactive invocation, using the same execution-API or quoted-heredoc pattern as publication. Run:

```bash
rvw walkthrough update '<WALKTHROUGH_URI>' --stdin --json
```

The successful response keeps the same Walkthrough ID and URI. rvw does not create or retain a previous Walkthrough version. Whole-document comments stay attached to the same identity and resolve to the current body and references. Updating is passive and must not be described as browser navigation.

## Delete an unnecessary Walkthrough

Deletion permanently removes the Walkthrough, its references, and every comment and reply attached to it. First run the command without `--yes` and inspect the returned counts:

```bash
rvw walkthrough delete <WALKTHROUGH_URI> --json
```

Only after the user explicitly authorizes deleting that exact Walkthrough and the reported associated feedback, run:

```bash
rvw walkthrough delete <WALKTHROUGH_URI> --yes --json
```

Never infer deletion authorization from a request to revise, replace, or republish an explanation. Retained Git commit refs may be shared by other review state and remain managed by `rvw pr reset`.
