import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { servePdfAssets } from "../../src/server/pdf-assets.ts";
import { securityHeaders } from "../../src/server/security-headers.ts";
import {
  createContractStructures,
  fullStackRepositoryPaths,
} from "../fixtures/contract/contract-structures.mjs";
import { installFixtureLifecycle } from "../fixtures/fixture-lifecycle.mjs";
import {
  createLongStressDocument,
  createStructureStressFixture,
} from "../fixtures/stress/stress-fixture.ts";
import {
  sourceAnchorFingerprint,
  structureSourceAnchor,
} from "../../src/domain/source-reference.ts";
import { resolveE2eViewerPort } from "./viewer-port.ts";
import {
  walkthroughRepositoryPaths,
  walkthroughRepositorySources,
  walkthroughRepositoryText,
  walkthroughs,
} from "./walkthrough-fixture.mjs";

const host = "127.0.0.1";
const port = resolveE2eViewerPort(process.env.RVW_E2E_PORT);
const scenarioName = process.env.RVW_FIXTURE_SCENARIO ?? "contract";
if (!new Set(["contract", "realistic", "dogfood"]).has(scenarioName)) {
  throw new Error(
    `unknown RVW_FIXTURE_SCENARIO ${JSON.stringify(scenarioName)}; expected contract, realistic, or dogfood`,
  );
}
const repositoryFixture =
  scenarioName === "realistic"
    ? (await import("../fixtures/realistic/realistic-fixture.mjs")).createRealisticFixture()
    : scenarioName === "dogfood"
      ? (await import("../../scripts/dogfood-fixture.ts")).createDogfoodFixture(
          path.resolve(import.meta.dirname, "../.."),
        )
      : null;
const pullRequestId = repositoryFixture?.pullRequestId ?? "11111111-1111-4111-8111-111111111111";
const attachmentId = "37948111-1227-4cdb-a76d-dc8eb469ae5c";
const brokenAttachmentId = "11111111-2222-4333-8444-555555555555";
const attachmentUrl = `https://github.com/user-attachments/assets/${attachmentId}`;
const brokenAttachmentUrl = `https://github.com/user-attachments/assets/${brokenAttachmentId}`;
const fixturePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const baseOid = repositoryFixture?.baseOid ?? "a".repeat(40);
const firstHead = repositoryFixture?.commits[0]?.oid ?? "b".repeat(40);
const secondHead = repositoryFixture?.headOid ?? "c".repeat(40);
const comments = repositoryFixture ? structuredClone(repositoryFixture.comments) : [];
const activeWalkthroughs = repositoryFixture
  ? structuredClone(repositoryFixture.walkthroughs)
  : structuredClone(walkthroughs);
const activeStructures = repositoryFixture
  ? structuredClone(repositoryFixture.structures ?? [])
  : createContractStructures({ pullRequestId, baseOid, firstHead });
const longStressDocument = createLongStressDocument();
const archivedPullRequests = new Map();
let changeSequence = 0;
const revisions = {
  pullRequests: 0,
  pullRequestContent: 0,
  comments: 0,
  walkthroughs: 0,
  structures: 0,
  githubArtifacts: 0,
};
function bump(...domains) {
  changeSequence += 1;
  for (const domain of new Set(domains)) revisions[domain] += 1;
}
let syncStage = 0;
let repositoryLocationVersion = 0;
let themePreference = "system";
let blockedImageRequestCount = 0;
let imageTextRequestCount = 0;
let pullRequestListEmpty = false;
let pullRequestListPaginated = false;
let pullRequestStatusRefreshCount = 0;
let pullRequestStatusRefreshFailure = false;
const selectedLineText = (value, startLine, endLine) =>
  value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .slice(startLine - 1, endLine)
    .join("\n");
const findUniqueQuotedLineRange = (quotedText, destinationText) => {
  const selected = quotedText.split("\n");
  const destination = destinationText.split("\n");
  let match = null;
  for (let index = 0; index <= destination.length - selected.length; index += 1) {
    if (!selected.every((line, offset) => destination[index + offset] === line)) continue;
    if (match) return null;
    match = { startLine: index + 1, endLine: index + selected.length };
  }
  return match;
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const commit = (oid, parentOid, subject, hour) => ({
  oid,
  parentOids: [parentOid],
  subject,
  authorName: "Fixture Author",
  authoredAt: `2026-08-08T0${hour}:00:00.000Z`,
});

function currentPullRequest() {
  if (repositoryFixture) return repositoryFixture.pullRequest;
  const headOid = syncStage > 0 ? secondHead : firstHead;
  const body =
    syncStage > 1
      ? "The PR body was rewritten.\nAdditional review details.\n\nFinal note."
      : syncStage > 0
        ? "This is always the latest PR body."
        : "Review the fixture application.";
  return {
    id: pullRequestId,
    host: "github.com",
    owner: "acme",
    repository: "review-repo",
    number: 7,
    url: "https://github.com/acme/review-repo/pull/7",
    localRepositoryPath:
      repositoryLocationVersion === 0
        ? "/fixture/review-repo"
        : `/fixture/review-repo-${repositoryLocationVersion}`,
    gitCommonDir:
      repositoryLocationVersion === 0
        ? "/fixture/review-repo/.git"
        : `/fixture/review-repo-${repositoryLocationVersion}/.git`,
    latestTitle: syncStage > 0 ? "Fixture review updated" : "Fixture review",
    latestBody: [
      body,
      `![Private attachment](${attachmentUrl})`,
      `![Broken attachment](${brokenAttachmentUrl})`,
      `![External PR image](http://${host}:${port}/api/test/external-image)`,
    ].join("\n\n"),
    latestBaseRefName: "main",
    latestHeadRefName: "feature",
    latestBaseOid: baseOid,
    latestComparisonBaseOid: baseOid,
    latestHeadOid: headOid,
    githubCreatedAt: "2026-08-07T01:00:00.000Z",
    githubUpdatedAt:
      syncStage > 1
        ? "2026-08-08T03:00:00.000Z"
        : syncStage > 0
          ? "2026-08-08T02:00:00.000Z"
          : "2026-08-08T01:00:00.000Z",
    githubState: "OPEN",
    githubIsDraft: false,
    githubApprovalCount: 2,
    fetchedAt: "2026-08-08T02:00:00.000Z",
    createdAt: "2026-08-08T00:00:00.000Z",
    updatedAt: "2026-08-08T02:00:00.000Z",
  };
}

function pullRequestContentFingerprint(pullRequest = currentPullRequest()) {
  return createHash("sha256")
    .update(`# ${pullRequest.latestTitle}\n\n${pullRequest.latestBody}`, "utf8")
    .digest("hex");
}

function rejectStaleContent(context, actualFingerprint) {
  const expectedFingerprint = context.req.query("expectedPullRequestContentFingerprint");
  if (!expectedFingerprint || expectedFingerprint === actualFingerprint) return null;
  return context.json(
    {
      ok: false,
      error: {
        code: "STALE_CONTENT",
        message: "Pull Request本文が更新されています。",
        suggestions: ["最新のPull Request本文を再取得してください。"],
        details: { expectedFingerprint, actualFingerprint },
      },
    },
    409,
  );
}

function currentView() {
  if (repositoryFixture) {
    const pullRequest = repositoryFixture.pullRequest;
    return {
      pullRequest,
      pullRequestContentFingerprint: pullRequestContentFingerprint(pullRequest),
      comparisonBaseOid: repositoryFixture.baseOid,
      headOid: repositoryFixture.headOid,
      commits: repositoryFixture.commits,
      changeSequence,
      revisions,
    };
  }
  const pullRequest = currentPullRequest();
  return {
    pullRequest,
    pullRequestContentFingerprint: pullRequestContentFingerprint(pullRequest),
    comparisonBaseOid: baseOid,
    headOid: pullRequest.latestHeadOid,
    commits:
      syncStage > 0
        ? [
            commit(firstHead, baseOid, "Add fixture function", 1),
            commit(secondHead, firstHead, "Trim fixture input", 2),
          ]
        : [commit(firstHead, baseOid, "Add fixture function", 1)],
    changeSequence,
    revisions,
  };
}

function repositoryText(oid) {
  return [
    "export function fixture(value: string) {",
    oid === secondHead
      ? "  return value.trim();"
      : oid === baseOid
        ? "  return   value.toString();"
        : "  return value.toString();",
    "}",
    "",
    "const stableOne = true;",
    "const stableTwo = true;",
    "const stableThree = true;",
    "const stableFour = true;",
    "const stableFive = true;",
    "const stableSix = true;",
    "const stableSeven = true;",
    "const stableEight = true;",
    'export const fixtureSearchTarget = "fixture";',
    "",
  ].join("\n");
}

function viewportRepositoryText(oid) {
  return [
    "export function preserveViewport(input: string) {",
    oid === baseOid ? "  return   input.toString();" : "  return input.toString();",
    "}",
    "",
    ...Array.from({ length: 755 }, (_, index) => {
      const lineNumber = index + 5;
      const value = oid === secondHead && lineNumber % 20 === 0 ? lineNumber + 1 : lineNumber;
      return `export const viewportLine${lineNumber} = ${value};`;
    }),
    oid === secondHead
      ? 'export const viewportAnchor = "after";'
      : 'export const viewportAnchor = "before";',
    ...Array.from(
      { length: 40 },
      (_, index) => `export const viewportLine${index + 761} = ${index + 761};`,
    ),
    "",
  ].join("\n");
}

function repositoryDocumentText(oid, filePath) {
  if (repositoryFixture) return repositoryFixture.repositoryDocumentAt(oid, filePath).text ?? "";
  if (filePath === "binary.bin" || filePath === "large.txt") return "";
  if (/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(filePath)) return "";
  if (filePath === "docs/hybrid.md") {
    return "# Hybrid document\n\nThe renamed image is now Markdown.\n";
  }
  if (filePath === "README.md") {
    return [
      "# Orders service",
      "",
      "> A Fixture reference service for resilient order placement and asynchronous fulfillment.",
      "",
      oid === secondHead ? "Repository documentation updated." : "Repository documentation.",
      "This repository line uses a soft break.",
      "It stays inline when rendered as a Markdown file.",
      "",
      "Jump to [the request lifecycle](#request-lifecycle).",
      "",
      "![Order lifecycle](docs/order-lifecycle.svg)",
      "",
      "## Request lifecycle",
      "",
      "1. Authenticate the actor at the HTTP boundary.",
      "2. Validate and authorize the application command.",
      "3. Reserve inventory and authorize payment.",
      "4. Persist the order and its domain events in one transaction.",
      "5. Deliver events from the transactional outbox.",
      "",
      "## Local development",
      "",
      "```bash",
      "npm install",
      "npm test",
      "npm run dev",
      "```",
      "",
      "## Release readiness",
      "",
      "| Check | Status | Notes |",
      "| --- | --- | --- |",
      "| Unit tests | Ready | Fast checks cover the application and infrastructure boundaries. |",
      "| Deployment review | Pending | This intentionally long note verifies that prose in a wide Markdown table wraps at a readable column width instead of forcing the reader to scroll across one unbroken line for every row. |",
      "",
      "- [x] Unit tests",
      "- [ ] Deployment review",
      "",
      "<details>",
      "<summary>Operational details</summary>",
      "",
      "Payment reconciliation can be inspected without leaving the Markdown preview.",
      "",
      "</details>",
      "",
      "<script>window.__rvwUnsafeMarkdownExecuted = true;</script>",
      "",
      "## Operational notes",
      "",
      "The dispatcher uses `FOR UPDATE SKIP LOCKED`, so multiple workers can drain the outbox without claiming the same row. Consumers must still tolerate duplicate delivery.",
      "",
      "See [the order workflow](docs/order-workflow.md) for the complete failure model.",
      "",
      `![External telemetry](http://${host}:${port}/api/test/external-image)`,
      "",
    ].join("\n");
  }
  if (filePath === "src/new.ts") return "export const added = true;\n";
  if (filePath === "src/removed.ts") return "export const removed = true;\n";
  if (filePath === "stress/long-document.txt") return longStressDocument;
  if (filePath === "src/viewport-anchor.ts") return viewportRepositoryText(oid);
  if (filePath in walkthroughRepositorySources || walkthroughRepositoryPaths.includes(filePath)) {
    const source = walkthroughRepositoryText(filePath);
    return filePath === "src/application/orders/create-order.ts" && oid === secondHead
      ? `${source.trimEnd()}\n\n// Updated orchestration path.\n`
      : source;
  }
  return repositoryText(oid);
}

function repositoryPathsAt(oid) {
  if (repositoryFixture) {
    return repositoryFixture.repositoryEntriesAt(oid).map((entry) => entry.path);
  }
  return [
    ...new Set([
      "README.md",
      "binary.bin",
      "large.txt",
      "src/fixture.ts",
      "src/viewport-anchor.ts",
      "src/edge-only-evidence.ts",
      "stress/long-document.txt",
      ...(oid === secondHead ? ["src/new.ts"] : ["src/removed.ts"]),
      "assets/modified.png",
      "assets/broken.png",
      "assets/too-large.png",
      "assets/unsupported.png",
      ...(oid === baseOid
        ? ["assets/deleted.png", "assets/old-name.png", "assets/hybrid.png"]
        : []),
      ...(oid === baseOid ? [] : ["assets/added.png", "assets/new-name.png", "docs/hybrid.md"]),
      ...walkthroughRepositoryPaths,
      ...fullStackRepositoryPaths,
    ]),
  ];
}

function missingRepositoryDocument(ref) {
  return {
    ref,
    availability: "missing",
    text: null,
    byteLength: 0,
    entryKind: "file",
    normalizedLineEndings: false,
    oid: null,
  };
}

function unavailableRepositoryDocument(ref, availability) {
  return {
    ref,
    availability,
    text: null,
    byteLength: availability === "binary" ? 4 : 1024 * 1024 + 1,
    entryKind: "file",
    normalizedLineEndings: false,
    oid: "d".repeat(40),
  };
}

function fixedStringMatches(text, query, matchCase, wholeWord) {
  if (!query) return [];
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = new RegExp(escaped, matchCase ? "gu" : "giu");
  const wordCharacter = /[\p{L}\p{N}_]/u;
  const isWordCharacter = (value) => value !== undefined && wordCharacter.test(value);
  return [...text.matchAll(expression)]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
    .filter(
      ({ start, end }) =>
        !wholeWord ||
        !(
          (isWordCharacter(text[start - 1]) && isWordCharacter(text[start])) ||
          (isWordCharacter(text[end - 1]) && isWordCharacter(text[end]))
        ),
    );
}

function document(ref, text, isVirtual = false) {
  return {
    ref,
    availability: "available",
    text,
    byteLength: Buffer.byteLength(text),
    entryKind: isVirtual ? "virtual" : "file",
    normalizedLineEndings: false,
    oid: isVirtual ? null : "d".repeat(40),
  };
}

function repositoryDocument(ref) {
  if (repositoryFixture) {
    return { ref, ...repositoryFixture.repositoryDocumentAt(ref.sourceOid, ref.path) };
  }
  if (ref.path === "binary.bin") return unavailableRepositoryDocument(ref, "binary");
  if (ref.path === "large.txt") return unavailableRepositoryDocument(ref, "too-large");
  return document(ref, repositoryDocumentText(ref.sourceOid, ref.path));
}

function hashDocument(text) {
  return createHash("sha256").update(text).digest("hex");
}

function enrichCommentTarget(target) {
  if (target.kind === "github-artifact") return { ...target, artifactName: "Build report" };
  if (target.kind !== "document" || target.documentKind !== "pull-request-markdown") {
    return target;
  }
  const pullRequest = currentPullRequest();
  const markdown = `# ${pullRequest.latestTitle}\n\n${pullRequest.latestBody}`;
  const quotedText =
    target.startLine === null || target.endLine === null
      ? null
      : markdown
          .split("\n")
          .slice(target.startLine - 1, target.endLine)
          .join("\n");
  return {
    ...target,
    sourceDocumentHash: hashDocument(markdown),
    quotedText,
  };
}

const app = new Hono();
app.use("*", securityHeaders);
app.use("*", async (context, next) => {
  if (context.req.header("host") !== `${host}:${port}`) {
    return context.json(
      { ok: false, error: { code: "HOST_NOT_ALLOWED", message: "bad host" } },
      403,
    );
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(context.req.method)) {
    if (context.req.header("content-type")?.split(";")[0] !== "application/json") {
      return context.json(
        { ok: false, error: { code: "CONTENT_TYPE_REQUIRED", message: "json only" } },
        415,
      );
    }
    const origin = context.req.header("origin");
    if (origin && origin !== `http://${host}:${port}`) {
      return context.json(
        { ok: false, error: { code: "INVALID_ORIGIN", message: "bad origin" } },
        403,
      );
    }
  }
  await next();
});

app.use("/api/pull-requests/*", async (context, next) => {
  if (
    context.req.path === "/api/pull-requests" ||
    context.req.path === "/api/pull-requests/refresh-statuses"
  ) {
    await next();
    return;
  }
  const requestedId = context.req.path.match(/^\/api\/pull-requests\/([^/]+)/)?.[1] ?? "";
  if (!uuidPattern.test(requestedId)) {
    return context.json(
      { ok: false, error: { code: "INVALID_INPUT", message: "invalid pull request ID" } },
      400,
    );
  }
  if (requestedId !== pullRequestId) {
    return context.json(
      { ok: false, error: { code: "PR_NOT_FOUND", message: "missing pull request" } },
      404,
    );
  }
  await next();
});

app.get("/api/meta/change-sequence", (context) =>
  context.json({ ok: true, changeSequence, revisions }),
);

app.get("/api/preferences/theme", (context) => context.json({ ok: true, themePreference }));

app.post("/api/preferences/theme", async (context) => {
  const input = await context.req.json();
  if (!["light", "dark", "system"].includes(input.themePreference)) {
    return context.json(
      { ok: false, error: { code: "INVALID_INPUT", message: "invalid theme" } },
      400,
    );
  }
  themePreference = input.themePreference;
  return context.json({ ok: true, themePreference });
});

app.get("/api/test/external-image", (context) => {
  blockedImageRequestCount += 1;
  return context.body(null, 204);
});

app.get("/api/test/external-image-count", (context) =>
  context.json({ ok: true, count: blockedImageRequestCount }),
);

app.get("/api/test/image-text-request-count", (context) =>
  context.json({ ok: true, count: imageTextRequestCount }),
);

app.post("/api/test/pull-request-list-empty", async (context) => {
  const input = await context.req.json();
  pullRequestListEmpty = input.enabled === true;
  return context.json({ ok: true, enabled: pullRequestListEmpty });
});

app.post("/api/test/pull-request-list-paginated", async (context) => {
  const input = await context.req.json();
  pullRequestListPaginated = input.enabled === true;
  return context.json({ ok: true, enabled: pullRequestListPaginated });
});

app.post("/api/test/reset-pull-request-list", (context) => {
  archivedPullRequests.clear();
  pullRequestListEmpty = false;
  pullRequestListPaginated = false;
  pullRequestStatusRefreshCount = 0;
  pullRequestStatusRefreshFailure = false;
  return context.json({ ok: true });
});

app.post("/api/test/pull-request-status-refresh-failure", async (context) => {
  const input = await context.req.json();
  pullRequestStatusRefreshFailure = input.enabled === true;
  return context.json({ ok: true, enabled: pullRequestStatusRefreshFailure });
});

app.get("/api/test/pull-request-status-refresh-count", (context) =>
  context.json({ ok: true, count: pullRequestStatusRefreshCount }),
);

app.post("/api/test/reset-sync-stage", (context) => {
  syncStage = 0;
  return context.json({ ok: true });
});

app.post("/api/test/bump-revision", async (context) => {
  const { domains } = await context.req.json();
  bump(...domains);
  return context.json({ ok: true, changeSequence, revisions });
});

app.post("/api/test/repository-location", async (context) => {
  const input = await context.req.json();
  const version = Number(input.version);
  if (!Number.isSafeInteger(version) || version < 0) {
    return context.json(
      { ok: false, error: { code: "INVALID_INPUT", message: "invalid location version" } },
      400,
    );
  }
  if (repositoryLocationVersion !== version) {
    repositoryLocationVersion = version;
    bump("pullRequests");
  }
  const pullRequest = currentPullRequest();
  return context.json({
    ok: true,
    localRepositoryPath: pullRequest.localRepositoryPath,
    gitCommonDir: pullRequest.gitCommonDir,
    changeSequence,
    revisions,
  });
});

app.get("/api/comment-feed", (context) => {
  const pr = currentPullRequest();
  const pullRequest = {
    id: pr.id,
    owner: pr.owner,
    repository: pr.repository,
    number: pr.number,
    title: pr.latestTitle,
    githubState: pr.githubState,
    githubIsDraft: pr.githubIsDraft,
  };
  const status = context.req.query("status") ?? "unresolved";
  const search = (context.req.query("search") ?? "").toLowerCase();
  const repository = context.req.query("repository") ?? "";
  const requestedPr = context.req.query("pullRequestId") ?? "";
  const visible = comments
    .filter(
      (comment) =>
        (status === "all" || (status === "resolved") === (comment.resolvedAt !== null)) &&
        (!search || comment.posts.some((post) => post.body.toLowerCase().includes(search))) &&
        (!repository || repository === `${pr.owner}/${pr.repository}`) &&
        (!requestedPr || requestedPr === pr.id) &&
        (context.req.query("hideClosedOrMerged") === "false" ||
          !["CLOSED", "MERGED"].includes(pr.githubState)),
    )
    .sort((a, b) => {
      const last = (comment) =>
        comment.posts
          .map((post) => post.createdAt)
          .sort()
          .at(-1) ?? comment.createdAt;
      return last(b).localeCompare(last(a)) || b.id.localeCompare(a.id);
    });
  return context.json({
    ok: true,
    groups: visible.length
      ? [{ pullRequest, commentIds: visible.map((comment) => comment.id) }]
      : [],
    pullRequests: pullRequestListEmpty ? [] : [pullRequest],
    totalGroups: visible.length ? 1 : 0,
    totalComments: visible.length,
  });
});

app.get("/api/pull-requests", (context) => {
  const offset = Math.max(0, Number(context.req.query("offset") ?? 0));
  const limit = Math.min(100, Math.max(1, Number(context.req.query("limit") ?? 50)));
  const hideClosedOrMerged = context.req.query("hideClosedOrMerged") !== "false";
  const pullRequest = currentPullRequest();
  const currentSummary = {
    pullRequestId: pullRequest.id,
    owner: pullRequest.owner,
    repository: pullRequest.repository,
    number: pullRequest.number,
    title: pullRequest.latestTitle,
    githubCreatedAt: pullRequest.githubCreatedAt,
    githubUpdatedAt: pullRequest.githubUpdatedAt,
    githubState: pullRequestStatusRefreshCount > 0 ? "MERGED" : pullRequest.githubState,
    githubIsDraft: pullRequest.githubIsDraft,
    githubApprovalCount: pullRequest.githubApprovalCount,
    unresolvedCommentCount: comments.filter((comment) => comment.resolvedAt === null).length,
    resolvedCommentCount: comments.filter((comment) => comment.resolvedAt !== null).length,
    walkthroughCount: activeWalkthroughs.length,
    structureCount: activeStructures.length,
  };
  const paginatedItems = Array.from({ length: 50 }, (_, index) => ({
    pullRequestId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    owner: "fixture-org",
    repository: "pagination-repo",
    number: 100 - index,
    title: `Pagination fixture ${index + 1}`,
    githubCreatedAt: "2026-08-01T00:00:00.000Z",
    githubUpdatedAt: "2026-08-07T00:00:00.000Z",
    githubState: "OPEN",
    githubIsDraft: false,
    githubApprovalCount: 0,
    unresolvedCommentCount: 0,
    resolvedCommentCount: 0,
    walkthroughCount: 0,
    structureCount: 0,
  }));
  const statusFixtureItems = repositoryFixture
    ? [
        {
          pullRequestId,
          owner: "a9n-shoji",
          repository: "rvw",
          number: 998,
          title: "Draft: refine the review workspace",
          githubCreatedAt: "2026-08-20T00:00:00.000Z",
          githubUpdatedAt: "2026-08-22T00:00:00.000Z",
          githubState: "OPEN",
          githubIsDraft: true,
          githubApprovalCount: 1,
          unresolvedCommentCount: 1,
          resolvedCommentCount: 0,
          walkthroughCount: 1,
          structureCount: 1,
        },
        {
          pullRequestId,
          owner: "a9n-shoji",
          repository: "rvw",
          number: 997,
          title: "Legacy: status not synchronized yet",
          githubCreatedAt: null,
          githubUpdatedAt: "2026-08-21T12:00:00.000Z",
          githubState: null,
          githubIsDraft: null,
          githubApprovalCount: null,
          unresolvedCommentCount: 2,
          resolvedCommentCount: 1,
          walkthroughCount: 1,
          structureCount: 0,
        },
        {
          pullRequestId,
          owner: "a9n-shoji",
          repository: "rvw",
          number: 996,
          title: "Closed: explore an alternate navigation model",
          githubCreatedAt: "2026-08-18T00:00:00.000Z",
          githubUpdatedAt: "2026-08-21T00:00:00.000Z",
          githubState: "CLOSED",
          githubIsDraft: false,
          githubApprovalCount: 3,
          unresolvedCommentCount: 2,
          resolvedCommentCount: 3,
          walkthroughCount: 0,
          structureCount: 0,
        },
        {
          pullRequestId,
          owner: "a9n-shoji",
          repository: "rvw",
          number: 995,
          title: "Merged: add local-first review history",
          githubCreatedAt: "2026-08-15T00:00:00.000Z",
          githubUpdatedAt: "2026-08-20T00:00:00.000Z",
          githubState: "MERGED",
          githubIsDraft: false,
          githubApprovalCount: 4,
          unresolvedCommentCount: 0,
          resolvedCommentCount: 8,
          walkthroughCount: 2,
          structureCount: 1,
        },
      ]
    : [
        {
          pullRequestId: "22222222-2222-4222-8222-222222222222",
          owner: "octo-org",
          repository: "review-repo",
          number: 3,
          title:
            "Older fixture review with a deliberately long Pull Request title that must wrap onto multiple lines without being truncated",
          githubCreatedAt: null,
          githubUpdatedAt: "2026-07-01T00:00:00.000Z",
          githubState:
            pullRequestStatusRefreshCount > 0 && !pullRequestStatusRefreshFailure
              ? "CLOSED"
              : "OPEN",
          githubIsDraft: true,
          githubApprovalCount: 0,
          unresolvedCommentCount: 3,
          resolvedCommentCount: 5,
          walkthroughCount: 2,
          structureCount: 1,
        },
      ];
  const allItems = pullRequestListEmpty
    ? []
    : pullRequestListPaginated
      ? [...paginatedItems, currentSummary]
      : [currentSummary, ...statusFixtureItems];
  const items = allItems
    .map((item) => ({ ...item, archivedAt: archivedPullRequests.get(item.pullRequestId) ?? null }))
    .filter(
      (item) =>
        (!hideClosedOrMerged || item.githubState === null || item.githubState === "OPEN") &&
        (context.req.query("hideArchived") === "false" || item.archivedAt === null),
    );
  const pageItems = items.slice(offset, offset + limit);
  const hasMore = offset + pageItems.length < items.length;
  return context.json({
    ok: true,
    items: pageItems,
    pagination: {
      offset,
      limit,
      returned: pageItems.length,
      total: items.length,
      hasMore,
      nextOffset: hasMore ? offset + pageItems.length : null,
    },
  });
});

app.patch("/api/pull-requests/:id/archive", async (context) => {
  const { archived } = await context.req.json();
  if (archived) archivedPullRequests.set(context.req.param("id"), new Date().toISOString());
  else archivedPullRequests.delete(context.req.param("id"));
  bump("pullRequests");
  return context.json({ ok: true });
});

app.get("/api/pull-requests/:id", (context) => context.json({ ok: true, ...currentView() }));

app.post("/api/pull-requests/refresh-statuses", async (context) => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  pullRequestStatusRefreshCount += 1;
  bump("pullRequests");
  return context.json({
    ok: true,
    attempted: 2,
    updated: pullRequestStatusRefreshFailure ? 1 : 2,
    failures: pullRequestStatusRefreshFailure
      ? [
          {
            pullRequestId: "22222222-2222-4222-8222-222222222222",
            owner: "octo-org",
            repository: "review-repo",
            number: 3,
            error: {
              code: "GITHUB_ERROR",
              message: "Pull Request状態をGitHubから取得できませんでした。",
              suggestions: ["PR URLとgh認証を確認してください。"],
            },
          },
        ]
      : [],
  });
});

app.post("/api/pull-requests/:id/refresh", async (context) => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  const previousSyncStage = syncStage;
  if (!repositoryFixture) syncStage = Math.min(syncStage + 1, 2);
  if (syncStage !== previousSyncStage) bump("pullRequests", "pullRequestContent");
  return context.json({
    ok: true,
    ...currentView(),
    commentUpdatesApplied: 0,
    changeSequence,
    revisions,
  });
});

app.get("/api/pull-requests/:id/tree", (context) => {
  const oid = repositoryFixture
    ? (context.req.query("oid") ?? currentView().headOid)
    : currentView().headOid;
  if (repositoryFixture) {
    return context.json({
      ok: true,
      virtual: "Pull Request.md",
      entries: repositoryFixture.repositoryEntriesAt(oid),
    });
  }
  const paths = repositoryPathsAt(oid);
  return context.json({
    ok: true,
    virtual: "Pull Request.md",
    entries: paths.map((filePath, index) => ({
      mode: "100644",
      type: "blob",
      oid: index.toString(16).padStart(40, "0"),
      size:
        filePath === "binary.bin"
          ? 4
          : filePath === "large.txt"
            ? 1024 * 1024 + 1
            : Buffer.byteLength(repositoryDocumentText(oid, filePath)),
      path: filePath,
      kind: "file",
    })),
  });
});

app.get("/api/pull-requests/:id/changed-files", (context) => {
  if (repositoryFixture) {
    const oldOid = context.req.query("oldOid");
    const newOid = context.req.query("newOid");
    return context.json({
      ok: true,
      oldOid,
      newOid,
      files: repositoryFixture.changedFiles(oldOid, newOid),
    });
  }
  const range = context.req.query("oldOid") === firstHead;
  const files = range
    ? [
        {
          kind: "modified",
          status: "M",
          similarity: null,
          oldPath: "src/fixture.ts",
          newPath: "src/fixture.ts",
        },
        {
          kind: "modified",
          status: "M",
          similarity: null,
          oldPath: "README.md",
          newPath: "README.md",
        },
        {
          kind: "modified",
          status: "M",
          similarity: null,
          oldPath: "src/viewport-anchor.ts",
          newPath: "src/viewport-anchor.ts",
        },
      ]
    : [
        {
          kind: "modified",
          status: "M",
          similarity: null,
          oldPath: "src/fixture.ts",
          newPath: "src/fixture.ts",
        },
        {
          kind: "added",
          status: "A",
          similarity: null,
          oldPath: null,
          newPath: "src/new.ts",
        },
        {
          kind: "deleted",
          status: "D",
          similarity: null,
          oldPath: "src/removed.ts",
          newPath: null,
        },
        {
          kind: "modified",
          status: "M",
          similarity: null,
          oldPath: "src/viewport-anchor.ts",
          newPath: "src/viewport-anchor.ts",
        },
      ];
  files.push(
    {
      kind: "modified",
      status: "M",
      similarity: null,
      oldPath: "src/http/routes/orders.ts",
      newPath: "src/http/routes/orders.ts",
    },
    {
      kind: "modified",
      status: "M",
      similarity: null,
      oldPath: "src/application/orders/create-order.ts",
      newPath: "src/application/orders/create-order.ts",
    },
    {
      kind: "added",
      status: "A",
      similarity: null,
      oldPath: null,
      newPath: "src/infrastructure/events/postgres-outbox.ts",
    },
    {
      kind: "modified",
      status: "M",
      similarity: null,
      oldPath: "src/http/routes/order-detail.ts",
      newPath: "src/http/routes/order-detail.ts",
    },
    {
      kind: "modified",
      status: "M",
      similarity: null,
      oldPath: "src/shared/contracts/order-detail.ts",
      newPath: "src/shared/contracts/order-detail.ts",
    },
    {
      kind: "added",
      status: "A",
      similarity: null,
      oldPath: null,
      newPath: "src/frontend/orders/OrderDetailPage.tsx",
    },
    {
      kind: "modified",
      status: "M",
      similarity: null,
      oldPath: "assets/modified.png",
      newPath: "assets/modified.png",
    },
    {
      kind: "added",
      status: "A",
      similarity: null,
      oldPath: null,
      newPath: "assets/added.png",
    },
    {
      kind: "deleted",
      status: "D",
      similarity: null,
      oldPath: "assets/deleted.png",
      newPath: null,
    },
    {
      kind: "renamed",
      status: "R100",
      similarity: 100,
      oldPath: "assets/old-name.png",
      newPath: "assets/new-name.png",
    },
    {
      kind: "modified",
      status: "M",
      similarity: null,
      oldPath: "assets/too-large.png",
      newPath: "assets/too-large.png",
    },
    {
      kind: "modified",
      status: "M",
      similarity: null,
      oldPath: "assets/unsupported.png",
      newPath: "assets/unsupported.png",
    },
  );
  if (context.req.query("oldOid") === baseOid) {
    files.push({
      kind: "renamed",
      status: "R100",
      similarity: 100,
      oldPath: "assets/hybrid.png",
      newPath: "docs/hybrid.md",
    });
  }
  return context.json({
    ok: true,
    oldOid: context.req.query("oldOid"),
    newOid: context.req.query("newOid"),
    files,
  });
});

app.get("/api/pull-requests/:id/document", (context) => {
  if (context.req.query("kind") === "pull-request-markdown") {
    const pullRequest = currentPullRequest();
    const contentFingerprint = pullRequestContentFingerprint(pullRequest);
    const stale = rejectStaleContent(context, contentFingerprint);
    if (stale) return stale;
    const ref = { kind: "pull-request-markdown", pullRequestId };
    return context.json({
      ok: true,
      document: document(ref, `# ${pullRequest.latestTitle}\n\n${pullRequest.latestBody}`, true),
      pullRequestContentFingerprint: contentFingerprint,
    });
  }
  const sourceOid = context.req.query("sourceOid");
  const filePath = context.req.query("path");
  if (/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(filePath ?? "")) {
    imageTextRequestCount += 1;
  }
  const ref = { kind: "repository-file", pullRequestId, sourceOid, path: filePath };
  if (!repositoryPathsAt(sourceOid).includes(filePath)) {
    return context.json({
      ok: true,
      document: missingRepositoryDocument(ref),
    });
  }
  return context.json({
    ok: true,
    document: repositoryDocument(ref),
    pullRequestContentFingerprint: null,
  });
});

app.on(["GET", "HEAD"], "/api/pull-requests/:id/markdown-asset", (context) => {
  const sourceOid = context.req.query("sourceOid");
  const filePath = context.req.query("path");
  if (filePath === "docs/order-lifecycle.svg") {
    context.header("content-type", "image/svg+xml; charset=utf-8");
    return context.req.method === "HEAD"
      ? context.body(null)
      : context.body(
          '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60" viewBox="0 0 240 60"><rect width="240" height="60" rx="8" fill="#1f6feb"/><text x="120" y="36" text-anchor="middle" fill="white" font-family="sans-serif" font-size="16">Order lifecycle</text></svg>',
        );
  }
  if (filePath === "assets/too-large.png") {
    return context.json(
      { ok: false, error: { code: "FILE_TOO_LARGE", message: "too large" } },
      413,
    );
  }
  if (filePath === "assets/unsupported.png") {
    return context.json(
      { ok: false, error: { code: "UNSUPPORTED_IMAGE", message: "unsupported" } },
      415,
    );
  }
  if (
    !filePath ||
    !sourceOid ||
    filePath === "assets/broken.png" ||
    !repositoryPathsAt(sourceOid).includes(filePath) ||
    !/\.(?:png|jpe?g|gif|webp|avif)$/i.test(filePath)
  ) {
    return context.json(
      { ok: false, error: { code: "DOCUMENT_NOT_FOUND", message: "missing asset" } },
      404,
    );
  }
  context.header("content-type", "image/png");
  context.header("cache-control", "private, max-age=31536000, immutable");
  context.header("x-content-type-options", "nosniff");
  context.header("cross-origin-resource-policy", "same-origin");
  return context.req.method === "HEAD" ? context.body(null) : context.body(fixturePng);
});

app.get("/api/pull-requests/:id/github-attachment", (context) => {
  if (context.req.query("url") !== attachmentUrl) {
    return context.json(
      { ok: false, error: { code: "GITHUB_ERROR", message: "attachment unavailable" } },
      502,
    );
  }
  context.header("content-type", "image/png");
  context.header("cache-control", "private, max-age=31536000, immutable");
  context.header("x-content-type-options", "nosniff");
  context.header("cross-origin-resource-policy", "same-origin");
  return context.body(fixturePng);
});

app.get("/api/pull-requests/:id/diff", (context) => {
  const oldOid = context.req.query("oldOid");
  const newOid = context.req.query("newOid");
  const oldPath = context.req.query("oldPath");
  const newPath = context.req.query("newPath");
  if (
    [oldPath, newPath].some((filePath) =>
      /\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(filePath ?? ""),
    )
  ) {
    imageTextRequestCount += 1;
  }
  const oldDocument =
    oldPath && repositoryPathsAt(oldOid).includes(oldPath)
      ? repositoryDocument({
          kind: "repository-file",
          pullRequestId,
          sourceOid: oldOid,
          path: oldPath,
        })
      : null;
  const newDocument =
    newPath && repositoryPathsAt(newOid).includes(newPath)
      ? repositoryDocument({
          kind: "repository-file",
          pullRequestId,
          sourceOid: newOid,
          path: newPath,
        })
      : null;
  return context.json({ ok: true, diff: { old: oldDocument, new: newDocument } });
});

app.get("/api/pull-requests/:id/search", (context) => {
  const oid = context.req.query("oid");
  const query = context.req.query("q") ?? "";
  const matchCase = context.req.query("matchCase") === "true";
  const wholeWord = context.req.query("wholeWord") === "true";
  const pullRequest = currentPullRequest();
  const contentFingerprint = pullRequestContentFingerprint(pullRequest);
  const stale = rejectStaleContent(context, contentFingerprint);
  if (stale) return stale;
  const documents = [
    {
      document: { kind: "pull-request-markdown", pullRequestId },
      path: "Pull Request.md",
      text: `# ${pullRequest.latestTitle}\n\n${pullRequest.latestBody}`,
    },
    ...repositoryPathsAt(oid).map((filePath) => ({
      document: {
        kind: "repository-file",
        pullRequestId,
        sourceOid: oid,
        path: filePath,
      },
      path: filePath,
      text: repositoryDocumentText(oid, filePath),
    })),
  ];
  const results = documents.flatMap(({ document: documentRef, path: filePath, text }) =>
    text.split("\n").flatMap((lineText, index) => {
      const matches = fixedStringMatches(lineText, query, matchCase, wholeWord);
      return matches.length > 0
        ? [
            {
              document: documentRef,
              path: filePath,
              line: index + 1,
              text: lineText,
              matches,
            },
          ]
        : [];
    }),
  );
  return context.json({
    ok: true,
    pullRequestContentFingerprint: contentFingerprint,
    results,
    matchCount: results.reduce((count, result) => count + result.matches.length, 0),
    truncated: false,
    limits: { queryBytes: 1024, resultCount: 500, stdoutBytes: 8388608 },
  });
});

app.get("/api/pull-requests/:id/comments", (context) =>
  context.json({
    ok: true,
    comments: [...comments].sort(
      (left, right) =>
        right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id),
    ),
  }),
);

app.get("/api/pull-requests/:id/artifacts", (context) => context.json({ ok: true, artifacts: [] }));
app.post("/api/pull-requests/:id/artifacts/refresh", (context) => context.json({ ok: true }));

app.get("/api/pull-requests/:id/walkthroughs", (context) =>
  context.json({
    ok: true,
    walkthroughs: activeWalkthroughs.map((walkthrough) => ({
      id: walkthrough.id,
      pullRequestId: walkthrough.pullRequestId,
      sourceOid: walkthrough.sourceOid,
      title: walkthrough.title,
      authorLabel: walkthrough.authorLabel,
      referenceCount: walkthrough.references.length,
      createdAt: walkthrough.createdAt,
    })),
  }),
);

app.get("/api/pull-requests/:id/structures", (context) =>
  context.json({
    ok: true,
    structures: activeStructures.map((structure) => ({
      id: structure.id,
      ref: structure.ref,
      pullRequestId: structure.pullRequestId,
      sourceOid: structure.sourceOid,
      title: structure.title,
      scope: structure.scope,
      createdAt: structure.createdAt,
      updatedAt: structure.updatedAt,
    })),
  }),
);

function resolvedStructureNodePath(structure, anchorPath, targetSourceOid) {
  if (repositoryPathsAt(targetSourceOid).includes(anchorPath)) return anchorPath;
  if (
    structure.sourceOid === baseOid &&
    targetSourceOid !== baseOid &&
    anchorPath === "assets/hybrid.png" &&
    repositoryPathsAt(targetSourceOid).includes("docs/hybrid.md")
  ) {
    return "docs/hybrid.md";
  }
  return null;
}

function closestMatchingStructureNode(structure, matchingNodeIds) {
  const neighbors = new Map(structure.nodes.map((node) => [node.id, new Set()]));
  for (const edge of structure.edges) {
    neighbors.get(edge.from)?.add(edge.to);
    neighbors.get(edge.to)?.add(edge.from);
  }
  const distances = new Map([[structure.originNodeId, 0]]);
  const queue = [structure.originNodeId];
  for (let index = 0; index < queue.length; index += 1) {
    const nodeId = queue[index];
    for (const neighbor of neighbors.get(nodeId) ?? []) {
      if (distances.has(neighbor)) continue;
      distances.set(neighbor, distances.get(nodeId) + 1);
      queue.push(neighbor);
    }
  }
  return structure.nodes
    .filter((node) => matchingNodeIds.has(node.id))
    .sort((left, right) => {
      const distance =
        (distances.get(left.id) ?? Number.POSITIVE_INFINITY) -
        (distances.get(right.id) ?? Number.POSITIVE_INFINITY);
      return distance || left.id.localeCompare(right.id);
    })[0];
}

function fixtureStructureReferences(sourceOid, targetPath) {
  if (!repositoryPathsAt(sourceOid).includes(targetPath)) {
    return [];
  }
  return activeStructures.flatMap((structure) => {
    const matchingNodeIds = new Set(
      structure.nodes
        .filter(
          (node) =>
            node.anchor &&
            resolvedStructureNodePath(structure, node.anchor.path, sourceOid) === targetPath,
        )
        .map((node) => node.id),
    );
    const targetNode = closestMatchingStructureNode(structure, matchingNodeIds);
    return targetNode
      ? [
          {
            structure: {
              id: structure.id,
              ref: structure.ref,
              pullRequestId: structure.pullRequestId,
              sourceOid: structure.sourceOid,
              title: structure.title,
              scope: structure.scope,
              createdAt: structure.createdAt,
              updatedAt: structure.updatedAt,
            },
            targetNodeId: targetNode.id,
            targetNodeLabel: targetNode.label,
            matchingNodeCount: matchingNodeIds.size,
          },
        ]
      : [];
  });
}

app.get("/api/pull-requests/:id/structure-references", (context) => {
  const sourceOid = context.req.query("sourceOid");
  const targetPath = context.req.query("path");
  if (!sourceOid || !targetPath) {
    return context.json(
      { ok: false, error: { code: "INVALID_INPUT", message: "sourceOidとpathが必要です" } },
      400,
    );
  }
  return context.json({ ok: true, references: fixtureStructureReferences(sourceOid, targetPath) });
});

app.get("/api/pull-requests/:id/structure-reference-index", (context) => {
  const sourceOid = context.req.query("sourceOid");
  if (!sourceOid) {
    return context.json(
      { ok: false, error: { code: "INVALID_INPUT", message: "sourceOidが必要です" } },
      400,
    );
  }
  return context.json({
    ok: true,
    index: {
      sourceOid,
      entries: repositoryPathsAt(sourceOid).flatMap((path) => {
        const references = fixtureStructureReferences(sourceOid, path);
        return references.length > 0 ? [{ path, references }] : [];
      }),
    },
  });
});

app.get("/api/pull-requests/:id/structures/:structureId", (context) => {
  const structure = activeStructures.find(
    (candidate) => candidate.id === context.req.param("structureId"),
  );
  return structure
    ? context.json({ ok: true, structure })
    : context.json({ ok: false, error: { code: "NOT_FOUND", message: "missing structure" } }, 404);
});

app.post("/api/fixture/stress/structure", async (context) => {
  if (scenarioName !== "contract") {
    return context.json(
      { ok: false, error: { code: "NOT_FOUND", message: "contract fixture only" } },
      404,
    );
  }
  const input = await context.req.json();
  if (input.reset === true) {
    activeStructures.splice(
      0,
      activeStructures.length,
      ...createContractStructures({ pullRequestId, baseOid, firstHead }),
    );
  } else {
    if (![20, 100, 500].includes(input.nodeCount)) {
      return context.json(
        { ok: false, error: { code: "INVALID_INPUT", message: "unsupported stress node count" } },
        400,
      );
    }
    if (!["linear", "fan-out", "fan-in", "dense", "disconnected", "cycle"].includes(input.shape)) {
      return context.json(
        { ok: false, error: { code: "INVALID_INPUT", message: "unsupported stress graph shape" } },
        400,
      );
    }
    const structure = createStructureStressFixture({
      nodeCount: input.nodeCount,
      shape: input.shape,
      longLabels: input.longLabels === true,
    });
    activeStructures.splice(0, activeStructures.length, structure);
  }
  bump("structures");
  return context.json({ ok: true, structures: activeStructures });
});

app.get("/api/pull-requests/:id/structures/:structureId/anchors/resolve", (context) => {
  const structure = activeStructures.find(
    (candidate) => candidate.id === context.req.param("structureId"),
  );
  const locatorKind = context.req.query("locatorKind");
  const locator =
    locatorKind === "node"
      ? { kind: "node", nodeId: context.req.query("nodeId") }
      : locatorKind === "edge"
        ? {
            kind: "edge",
            edgeId: context.req.query("edgeId"),
            anchorIndex: Number(context.req.query("anchorIndex")),
          }
        : null;
  const sourceAnchor = structure && locator ? structureSourceAnchor(structure, locator) : null;
  if (!structure || !sourceAnchor) {
    return context.json(
      { ok: false, error: { code: "NOT_FOUND", message: "missing structure anchor" } },
      404,
    );
  }
  const latestHeadOid = currentView().headOid;
  const ref = {
    kind: "repository-file",
    pullRequestId,
    sourceOid: latestHeadOid,
    path: sourceAnchor.path,
  };
  return context.json({
    ok: true,
    resolution: {
      outcome: "latest",
      anchorSourceOid: structure.sourceOid,
      latestHeadOid,
      referenceFingerprint: sourceAnchorFingerprint(structure.sourceOid, sourceAnchor),
      resolvedAnchor: sourceAnchor,
      target: {
        sourceOid: latestHeadOid,
        path: sourceAnchor.path,
        diffBaseOid: null,
        oldPath: sourceAnchor.path,
        newPath: sourceAnchor.path,
        hasDiff: false,
        startLine: sourceAnchor.startLine,
        endLine: sourceAnchor.endLine,
      },
      latestFile: null,
      document: repositoryDocument(ref),
    },
  });
});

app.post("/api/fixture/structures/:structureId/update", async (context) => {
  const structure = activeStructures.find(
    (candidate) => candidate.id === context.req.param("structureId"),
  );
  if (!structure) {
    return context.json(
      { ok: false, error: { code: "NOT_FOUND", message: "missing structure" } },
      404,
    );
  }
  const input = await context.req.json();
  if (Object.hasOwn(input, "presentation")) {
    structure.title = input.title ?? structure.title;
    structure.presentation = structuredClone(input.presentation);
    structure.updatedAt = new Date(Date.parse(structure.updatedAt) + 1_000).toISOString();
    bump("structures");
    return context.json({ ok: true, structure });
  }
  if (input.clearFocus) {
    structure.title = input.title ?? "Order placement behavior without focus";
    structure.originNodeId = input.replacementOrigin ?? "http-controller";
    const remainingNodes = structure.nodes.filter((node) => node.id !== "hub");
    const remainingEdges = structure.edges.filter(
      (edge) => edge.from !== "hub" && edge.to !== "hub",
    );
    const neighbors = new Map(remainingNodes.map((node) => [node.id, new Set()]));
    for (const edge of remainingEdges) {
      neighbors.get(edge.from)?.add(edge.to);
      neighbors.get(edge.to)?.add(edge.from);
    }
    const reachable = new Set([structure.originNodeId]);
    const queue = [structure.originNodeId];
    while (queue.length > 0) {
      const current = queue.shift();
      for (const neighbor of neighbors.get(current) ?? []) {
        if (reachable.has(neighbor)) continue;
        reachable.add(neighbor);
        queue.push(neighbor);
      }
    }
    structure.nodes = remainingNodes.filter((node) => reachable.has(node.id));
    structure.edges = remainingEdges.filter(
      (edge) => reachable.has(edge.from) && reachable.has(edge.to),
    );
    structure.updatedAt = "2026-08-08T05:00:00.000Z";
    bump("structures");
    return context.json({ ok: true, structure });
  }
  structure.title = input.title ?? "Order placement behavior updated";
  structure.scope = input.scope ?? `${structure.scope} Updated without changing subject identity.`;
  structure.nodes = [
    ...structure.nodes
      .filter((node) => node.id !== "payment-reconciliation" && node.id !== "new-neighbor")
      .map((node) =>
        node.id === "hub" ? { ...node, label: input.hubLabel ?? "Create order updated" } : node,
      ),
    {
      id: "new-neighbor",
      label: "Order domain events",
      description: "placedとpayment.authorizedをaggregateからoutboxへ受け渡す。",
      kind: "event",
      anchor: { path: "src/domain/orders/order.ts", startLine: 14, endLine: 36 },
    },
  ];
  structure.edges = [
    ...structure.edges.filter(
      (edge) =>
        edge.id !== "reconciliation-checks-payment" &&
        edge.id !== "reconciliation-checks-order" &&
        edge.id !== "edge-new" &&
        edge.id !== "event-flows-to-outbox",
    ),
    {
      id: "edge-new",
      from: "hub",
      to: "new-neighbor",
      label: "aggregateからeventをreleaseする",
      directed: true,
      anchors: [
        { path: "src/application/orders/create-order.ts", startLine: 31, endLine: 34 },
        { path: "src/domain/orders/order.ts", startLine: 35, endLine: 37 },
      ],
    },
    {
      id: "event-flows-to-outbox",
      from: "new-neighbor",
      to: "outbox",
      label: "transaction内でreleaseして追記する",
      directed: true,
      anchors: [
        { path: "src/domain/orders/order.ts", startLine: 35, endLine: 37 },
        { path: "src/application/orders/create-order.ts", startLine: 31, endLine: 34 },
      ],
    },
  ];
  structure.updatedAt = "2026-08-08T04:00:00.000Z";
  bump("structures");
  return context.json({ ok: true, structure });
});

app.post("/api/fixture/structures/:structureId/source-lifecycle", async (context) => {
  const structure = activeStructures.find(
    (candidate) => candidate.id === context.req.param("structureId"),
  );
  if (!structure) {
    return context.json(
      { ok: false, error: { code: "NOT_FOUND", message: "missing structure" } },
      404,
    );
  }
  const input = await context.req.json();
  if (input.nodeId && input.anchor) {
    const node = structure.nodes.find((candidate) => candidate.id === input.nodeId);
    if (!node) {
      return context.json(
        { ok: false, error: { code: "NOT_FOUND", message: "missing Structure node" } },
        404,
      );
    }
    const previousAnchor = node.anchor ? structuredClone(node.anchor) : null;
    node.anchor = input.anchor;
    if (input.reusePreviousAnchorOnNodeId) {
      const reuseNode = structure.nodes.find(
        (candidate) => candidate.id === input.reusePreviousAnchorOnNodeId,
      );
      if (reuseNode) reuseNode.anchor = previousAnchor;
    }
  }
  if (input.edgeId && input.anchor) {
    const edge = structure.edges.find((candidate) => candidate.id === input.edgeId);
    const anchorIndex = Number(input.anchorIndex ?? 0);
    if (!edge || !Number.isInteger(anchorIndex) || anchorIndex < 0 || !edge.anchors[anchorIndex]) {
      return context.json(
        { ok: false, error: { code: "NOT_FOUND", message: "missing Structure edge anchor" } },
        404,
      );
    }
    edge.anchors[anchorIndex] = input.anchor;
  }
  if (input.removeNodeId) {
    const backboneEdgeIds = new Set(structure.presentation?.primaryBackbone?.edgeIds ?? []);
    const backboneNodeIds = new Set(
      structure.edges.flatMap((edge) => (backboneEdgeIds.has(edge.id) ? [edge.from, edge.to] : [])),
    );
    if (
      structure.presentation?.startNodeId === input.removeNodeId ||
      backboneNodeIds.has(input.removeNodeId)
    ) {
      return context.json(
        {
          ok: false,
          error: {
            code: "INVALID_STRUCTURE_PRESENTATION",
            message:
              "cannot remove the presentation start or an explanation-backbone Node from this fixture",
          },
        },
        400,
      );
    }
    structure.nodes = structure.nodes.filter((node) => node.id !== input.removeNodeId);
    structure.edges = structure.edges.filter(
      (edge) => edge.from !== input.removeNodeId && edge.to !== input.removeNodeId,
    );
  }
  structure.updatedAt = new Date(Date.parse(structure.updatedAt) + 1_000).toISOString();
  bump("structures");
  return context.json({ ok: true, structure });
});

app.delete("/api/pull-requests/:id/structures/:structureId", async (context) => {
  const structureIndex = activeStructures.findIndex(
    (candidate) => candidate.id === context.req.param("structureId"),
  );
  if (structureIndex < 0) {
    return context.json(
      { ok: false, error: { code: "NOT_FOUND", message: "missing structure" } },
      404,
    );
  }
  const input = await context.req.json();
  if (input.expectedUpdatedAt !== activeStructures[structureIndex].updatedAt) {
    return context.json(
      { ok: false, error: { code: "STRUCTURE_CONFLICT", message: "stale structure" } },
      409,
    );
  }
  const [structure] = activeStructures.splice(structureIndex, 1);
  const anchors =
    structure.nodes.filter((node) => node.anchor !== null).length +
    structure.edges.reduce((count, edge) => count + edge.anchors.length, 0);
  bump("structures");
  return context.json({
    ok: true,
    deleted: {
      id: structure.id,
      ref: structure.ref,
      pullRequestId,
      counts: { nodes: structure.nodes.length, edges: structure.edges.length, anchors },
    },
  });
});

app.get(
  "/api/pull-requests/:id/walkthroughs/:walkthroughId/references/:referenceId/resolve",
  (context) => {
    const walkthrough = activeWalkthroughs.find(
      (candidate) => candidate.id === context.req.param("walkthroughId"),
    );
    const reference = walkthrough?.references.find(
      (candidate) => candidate.id === context.req.param("referenceId"),
    );
    if (!walkthrough || !reference) {
      return context.json(
        { ok: false, error: { code: "NOT_FOUND", message: "missing reference" } },
        404,
      );
    }
    const latestHeadOid = currentView().headOid;
    const ref = {
      kind: "repository-file",
      pullRequestId,
      sourceOid: latestHeadOid,
      path: reference.path,
    };
    return context.json({
      ok: true,
      resolution: {
        outcome: "latest",
        anchorSourceOid: walkthrough.sourceOid,
        latestHeadOid,
        referenceFingerprint: sourceAnchorFingerprint(walkthrough.sourceOid, reference),
        target: {
          sourceOid: latestHeadOid,
          path: reference.path,
          diffBaseOid: null,
          oldPath: reference.path,
          newPath: reference.path,
          hasDiff: false,
          startLine: reference.startLine,
          endLine: reference.endLine,
        },
        latestFile: null,
        document: repositoryDocument(ref),
      },
    });
  },
);

app.get("/api/pull-requests/:id/walkthroughs/:walkthroughId", (context) => {
  const walkthrough = activeWalkthroughs.find(
    (candidate) => candidate.id === context.req.param("walkthroughId"),
  );
  return walkthrough
    ? context.json({ ok: true, walkthrough })
    : context.json(
        { ok: false, error: { code: "NOT_FOUND", message: "missing walkthrough" } },
        404,
      );
});

app.post("/api/fixture/walkthroughs/:walkthroughId/clone", async (context) => {
  const source = activeWalkthroughs.find((item) => item.id === context.req.param("walkthroughId"));
  const input = await context.req.json();
  if (!source || activeWalkthroughs.some((item) => item.id === input.id))
    return context.json({ ok: false }, 400);
  const clone = {
    ...structuredClone(source),
    id: input.id,
    ref: `rvw://walkthrough/${input.id}`,
    assets: [],
  };
  activeWalkthroughs.push(clone);
  bump("walkthroughs");
  return context.json({ ok: true, walkthrough: clone });
});

const bundledWalkthroughAssets = new Map();
app.get("/api/pull-requests/:id/walkthroughs/:walkthroughId/asset", (context) => {
  const asset = bundledWalkthroughAssets.get(
    `${context.req.param("walkthroughId")}:${context.req.query("path")}`,
  );
  if (!asset || asset.sha256 !== context.req.query("sha256"))
    return context.text("Missing asset", 404);
  context.header("Content-Type", asset.mediaType);
  return context.body(asset.bytes);
});

app.post("/api/fixture/walkthroughs/:walkthroughId/update", async (context) => {
  const walkthrough = activeWalkthroughs.find(
    (candidate) => candidate.id === context.req.param("walkthroughId"),
  );
  if (!walkthrough) {
    return context.json(
      { ok: false, error: { code: "NOT_FOUND", message: "missing walkthrough" } },
      404,
    );
  }
  const input = await context.req.json();
  if (input.assets) {
    walkthrough.assets = input.assets.map((asset) => {
      const bytes = Buffer.from(asset.base64, "base64");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      bundledWalkthroughAssets.set(`${walkthrough.id}:${asset.path}`, {
        bytes,
        sha256,
        mediaType: asset.mediaType,
      });
      return { path: asset.path, mediaType: asset.mediaType, byteLength: bytes.length, sha256 };
    });
  }
  walkthrough.title = input.title;
  walkthrough.body = input.body;
  walkthrough.updatedAt = new Date().toISOString();
  walkthrough.references[0].label = input.referenceLabel;
  if (typeof input.referencePath === "string") {
    walkthrough.references[0].path = input.referencePath;
  }
  if (input.referenceStartLine === null || Number.isInteger(input.referenceStartLine)) {
    walkthrough.references[0].startLine = input.referenceStartLine;
  }
  if (input.referenceEndLine === null || Number.isInteger(input.referenceEndLine)) {
    walkthrough.references[0].endLine = input.referenceEndLine;
  }
  for (const comment of comments) {
    if (comment.target.kind === "walkthrough" && comment.target.walkthroughId === walkthrough.id) {
      comment.target.walkthroughTitle = walkthrough.title;
    }
  }
  bump("walkthroughs");
  return context.json({ ok: true, walkthrough });
});

app.delete("/api/pull-requests/:id/walkthroughs/:walkthroughId", (context) => {
  const walkthroughIndex = activeWalkthroughs.findIndex(
    (candidate) => candidate.id === context.req.param("walkthroughId"),
  );
  if (walkthroughIndex < 0) {
    return context.json(
      { ok: false, error: { code: "NOT_FOUND", message: "missing walkthrough" } },
      404,
    );
  }
  const [walkthrough] = activeWalkthroughs.splice(walkthroughIndex, 1);
  const associatedComments = comments.filter(
    (comment) =>
      comment.target.kind === "walkthrough" && comment.target.walkthroughId === walkthrough.id,
  );
  const associatedCommentIds = new Set(associatedComments.map((comment) => comment.id));
  const postCount = associatedComments.reduce((count, comment) => count + comment.posts.length, 0);
  for (let index = comments.length - 1; index >= 0; index -= 1) {
    if (associatedCommentIds.has(comments[index].id)) comments.splice(index, 1);
  }
  bump("walkthroughs", ...(associatedComments.length > 0 ? ["comments"] : []));
  return context.json({
    ok: true,
    deleted: {
      id: walkthrough.id,
      ref: walkthrough.ref,
      pullRequestId,
      counts: {
        comments: associatedComments.length,
        posts: postCount,
        references: walkthrough.references.length,
      },
    },
  });
});

function fixtureCommentPlacement(comment, destination) {
  if (comment.target.kind === "pull-request") {
    return { outdated: false, range: null, path: null };
  }
  if (comment.target.kind === "walkthrough") {
    const walkthrough = activeWalkthroughs.find(
      (candidate) => candidate.id === comment.target.walkthroughId,
    );
    if (
      !walkthrough ||
      (destination.kind === "walkthrough" && destination.walkthroughId !== walkthrough.id)
    ) {
      return { outdated: true, range: null, path: null };
    }
    if (comment.target.startLine === null) {
      return { outdated: false, range: null, path: null };
    }
    if (
      comment.target.htmlAnchor &&
      comment.target.sourceDocumentHash !== hashDocument(walkthrough.body)
    ) {
      return { outdated: true, range: null, path: null };
    }
    const range =
      comment.target.sourceDocumentHash === hashDocument(walkthrough.body)
        ? { startLine: comment.target.startLine, endLine: comment.target.endLine }
        : findUniqueQuotedLineRange(comment.target.quotedText, walkthrough.body);
    return range
      ? { outdated: false, range, path: null }
      : { outdated: true, range: null, path: null };
  }
  const originalTargetPath =
    comment.target.documentKind === "pull-request-markdown"
      ? "Pull Request.md"
      : comment.target.path;
  const requestedRef = destination.kind === "document" ? destination.ref : null;
  const destinationOid =
    destination.kind === "commit"
      ? destination.oid
      : requestedRef?.kind === "repository-file"
        ? requestedRef.sourceOid
        : null;
  const targetPath =
    comment.target.documentKind === "repository-file" &&
    destinationOid &&
    repositoryFixture?.resolvePathAt
      ? repositoryFixture.resolvePathAt(
          comment.target.sourceOid,
          comment.target.path,
          destinationOid,
        )
      : originalTargetPath;
  const kindMatches =
    destination.kind === "commit" || requestedRef?.kind === comment.target.documentKind;
  const requestedPath = requestedRef?.kind === "repository-file" ? requestedRef.path : null;
  const pathMatches = targetPath !== null && (!requestedPath || requestedPath === targetPath);
  let range =
    comment.target.startLine === null
      ? null
      : { startLine: comment.target.startLine, endLine: comment.target.endLine };
  let targetOutdated = targetPath === null;
  if (
    range &&
    comment.target.documentKind === "repository-file" &&
    destinationOid &&
    targetPath === comment.target.path
  ) {
    range = repositoryFixture?.resolveLineRangeAt
      ? repositoryFixture.resolveLineRangeAt(
          comment.target.sourceOid,
          comment.target.path,
          range.startLine,
          range.endLine,
          destinationOid,
        )
      : findUniqueQuotedLineRange(
          selectedLineText(
            repositoryDocumentText(comment.target.sourceOid, comment.target.path),
            range.startLine,
            range.endLine,
          ),
          repositoryDocumentText(destinationOid, targetPath),
        );
    targetOutdated = range === null;
  }
  if (comment.target.documentKind === "pull-request-markdown" && range) {
    const pullRequest = currentPullRequest();
    const markdown = `# ${pullRequest.latestTitle}\n\n${pullRequest.latestBody}`;
    if (comment.target.sourceDocumentHash !== hashDocument(markdown)) {
      range = comment.target.quotedText
        ? findUniqueQuotedLineRange(comment.target.quotedText, markdown)
        : null;
      targetOutdated = range === null;
    }
  }
  return {
    outdated: !kindMatches || !pathMatches || targetOutdated,
    range: !kindMatches || !pathMatches || targetOutdated ? null : range,
    path: targetPath ?? originalTargetPath,
  };
}

app.post("/api/pull-requests/:id/comment-placements/resolve", async (context) => {
  const input = await context.req.json();
  const contentFingerprint = pullRequestContentFingerprint();
  if (
    input.expectedPullRequestContentFingerprint &&
    input.expectedPullRequestContentFingerprint !== contentFingerprint
  ) {
    return context.json(
      {
        ok: false,
        error: {
          code: "STALE_CONTENT",
          message: "Pull Request本文が更新されています。",
          suggestions: ["最新のPull Request本文を再取得してください。"],
        },
      },
      409,
    );
  }
  const uniqueIds = [...new Set(input.commentIds)];
  const found = new Map(comments.map((comment) => [comment.id, comment]));
  return context.json({
    ok: true,
    pullRequestContentFingerprint: contentFingerprint,
    comments: uniqueIds.flatMap((commentId) => {
      const comment = found.get(commentId);
      return comment
        ? [
            {
              commentId,
              placements: input.destinations.map((destination) => ({
                destination,
                placement: fixtureCommentPlacement(comment, destination),
              })),
              failures: [],
            },
          ]
        : [];
    }),
    missingCommentIds: uniqueIds.filter((commentId) => !found.has(commentId)),
  });
});

app.post("/api/pull-requests/:id/code-reference-placement", async (context) => {
  const input = await context.req.json();
  const destinationPath = repositoryFixture?.resolvePathAt
    ? repositoryFixture.resolvePathAt(input.sourceOid, input.reference.path, input.destinationOid)
    : repositoryPathsAt(input.destinationOid).includes(input.reference.path)
      ? input.reference.path
      : null;
  if (destinationPath === null) {
    return context.json({
      ok: true,
      placement: { outdated: true, range: null, path: input.reference.path },
    });
  }
  if (input.reference.startLine === null) {
    return context.json({
      ok: true,
      placement: { outdated: false, range: null, path: destinationPath },
    });
  }
  const sourceText = repositoryDocumentText(input.sourceOid, input.reference.path);
  const destinationText = repositoryDocumentText(input.destinationOid, destinationPath);
  const quotedText = selectedLineText(
    sourceText,
    input.reference.startLine,
    input.reference.endLine,
  );
  const range = findUniqueQuotedLineRange(quotedText, destinationText);
  return context.json({
    ok: true,
    placement: range
      ? { outdated: false, range, path: destinationPath }
      : { outdated: true, range: null, path: destinationPath },
  });
});

app.get("/api/comments/:id/placement", (context) => {
  const comment = comments.find((item) => item.id === context.req.param("id"));
  if (!comment) {
    return context.json(
      { ok: false, error: { code: "COMMENT_NOT_FOUND", message: "missing comment" } },
      404,
    );
  }
  const destination =
    context.req.query("kind") === "commit"
      ? { kind: "commit", oid: context.req.query("oid") }
      : context.req.query("kind") === "walkthrough"
        ? { kind: "walkthrough", walkthroughId: context.req.query("walkthroughId") }
        : context.req.query("kind") === "pull-request-markdown"
          ? { kind: "document", ref: { kind: "pull-request-markdown", pullRequestId } }
          : {
              kind: "document",
              ref: {
                kind: "repository-file",
                pullRequestId,
                sourceOid: context.req.query("sourceOid"),
                path: context.req.query("path"),
              },
            };
  return context.json({ ok: true, placement: fixtureCommentPlacement(comment, destination) });
});

app.post("/api/comments", async (context) => {
  const input = await context.req.json();
  if (input.target.kind === "walkthrough" && input.target.htmlAnchor) {
    const current = activeWalkthroughs.find((item) => item.id === input.target.walkthroughId);
    if (!current || input.target.expectedDocumentHash !== hashDocument(current.body)) {
      return context.json(
        { ok: false, error: { code: "INVALID_INPUT", message: "stale HTML selection" } },
        400,
      );
    }
  }
  const now = new Date().toISOString();
  const id = randomUUID();
  const target =
    input.target.kind === "walkthrough"
      ? (() => {
          const walkthrough = activeWalkthroughs.find(
            (candidate) => candidate.id === input.target.walkthroughId,
          );
          const startLine = input.target.startLine ?? null;
          const endLine = input.target.endLine ?? null;
          return {
            ...input.target,
            walkthroughTitle: walkthrough?.title ?? "Walkthrough",
            sourceDocumentHash:
              walkthrough && startLine !== null && endLine !== null
                ? hashDocument(walkthrough.body)
                : null,
            quotedText:
              walkthrough && startLine !== null && endLine !== null
                ? selectedLineText(walkthrough.body, startLine, endLine)
                : null,
            startLine,
            endLine,
          };
        })()
      : enrichCommentTarget(input.target);
  const comment = {
    id,
    ref: `rvw://comment/${id}`,
    pullRequestId,
    createdHeadOid: currentPullRequest().latestHeadOid,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
    target,
    posts: [
      {
        id: randomUUID(),
        commentId: id,
        body: input.body,
        allowChanges: input.allowChanges ?? false,
        relatedCommitOid: input.relatedCommitOid ?? null,
        references: input.references ?? [],
        authorLabel: input.authorLabel,
        lastModifiedBy:
          context.req.header("x-rvw-fixture-modifier") === "agent" ? "agent" : "human",
        isRoot: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  comments.push(comment);
  bump("comments");
  return context.json({ ok: true, comment }, 201);
});

app.post("/api/comments/:id/posts", async (context) => {
  const input = await context.req.json();
  const comment = comments.find((item) => item.id === context.req.param("id"));
  const now = new Date().toISOString();
  const post = {
    id: randomUUID(),
    commentId: comment.id,
    body: input.body,
    allowChanges: input.allowChanges ?? false,
    relatedCommitOid: input.relatedCommitOid,
    references: input.references ?? [],
    authorLabel: input.authorLabel,
    lastModifiedBy: context.req.header("x-rvw-fixture-modifier") === "agent" ? "agent" : "human",
    isRoot: false,
    createdAt: now,
    updatedAt: now,
  };
  comment.posts.push(post);
  comment.updatedAt = post.createdAt;
  bump("comments");
  return context.json({ ok: true, post, comment }, 201);
});

app.patch("/api/comments/:id/posts/:postId/permission", async (context) => {
  const input = await context.req.json();
  const comment = comments.find((item) => item.id === context.req.param("id"));
  const post = comment?.posts.find((item) => item.id === context.req.param("postId"));
  if (!post) return context.json({ ok: false }, 404);
  post.allowChanges = input.allowChanges;
  comment.updatedAt = post.updatedAt = new Date().toISOString();
  bump("comments");
  return context.json({ ok: true, comment });
});

app.patch("/api/comments/:id/posts/:postId", async (context) => {
  const input = await context.req.json();
  const comment = comments.find((item) => item.id === context.req.param("id"));
  const post = comment?.posts.find((item) => item.id === context.req.param("postId"));
  if (!post) {
    return context.json(
      { ok: false, error: { code: "COMMENT_POST_NOT_FOUND", message: "missing post" } },
      404,
    );
  }
  const now = new Date().toISOString();
  post.body = input.body;
  if (input.references !== undefined) post.references = input.references;
  post.lastModifiedBy =
    context.req.header("x-rvw-fixture-modifier") === "agent" ? "agent" : "human";
  post.updatedAt = now;
  comment.updatedAt = now;
  bump("comments");
  return context.json({ ok: true, post, comment });
});

app.delete("/api/comments/:id/posts/:postId", (context) => {
  const comment = comments.find((item) => item.id === context.req.param("id"));
  const postIndex =
    comment?.posts.findIndex((item) => item.id === context.req.param("postId")) ?? -1;
  if (!comment || postIndex < 0) {
    return context.json(
      { ok: false, error: { code: "COMMENT_POST_NOT_FOUND", message: "missing post" } },
      404,
    );
  }
  if (comment.posts[postIndex].isRoot) {
    return context.json(
      {
        ok: false,
        error: {
          code: "COMMENT_DELETE_NOT_ALLOWED",
          message: "root post cannot be deleted as a reply",
        },
      },
      409,
    );
  }
  const [post] = comment.posts.splice(postIndex, 1);
  comment.updatedAt = new Date().toISOString();
  bump("comments");
  return context.json({
    ok: true,
    deleted: { commentId: comment.id, postId: post.id },
    comment,
  });
});

for (const action of ["resolve", "reopen"]) {
  app.post(`/api/comments/:id/${action}`, (context) => {
    const comment = comments.find((item) => item.id === context.req.param("id"));
    comment.resolvedAt = action === "resolve" ? new Date().toISOString() : null;
    comment.updatedAt = new Date().toISOString();
    bump("comments");
    return context.json({ ok: true, comment });
  });
}

app.delete("/api/comments/:id", (context) => {
  const index = comments.findIndex((item) => item.id === context.req.param("id"));
  if (index < 0) {
    return context.json(
      { ok: false, error: { code: "COMMENT_NOT_FOUND", message: "missing comment" } },
      404,
    );
  }
  const comment = comments[index];
  comments.splice(index, 1);
  bump("comments");
  return context.json({ ok: true, deleted: { id: comment.id, ref: comment.ref } });
});

const staticRoot = path.resolve("dist/web");
app.get("/pdfjs/*", servePdfAssets(staticRoot));
app.use("*", serveStatic({ root: staticRoot }));
const index = readFileSync(path.join(staticRoot, "index.html"), "utf8");
app.get("*", (context) => context.html(index));

let server;
try {
  server = serve({ fetch: app.fetch, hostname: host, port });
} catch (error) {
  repositoryFixture?.cleanup?.();
  throw error;
}
installFixtureLifecycle({
  cleanup: () => repositoryFixture?.cleanup?.(),
  close: (done) => server.close(done),
});
