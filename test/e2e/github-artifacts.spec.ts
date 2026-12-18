import { expect, test, type Page } from "@playwright/test";
import { artifactSummary } from "../../src/domain/github-artifact.js";
import type { GitHubArtifactDetail } from "../../src/domain/models.js";

const pullRequestId = "11111111-1111-4111-8111-111111111111";
const base = `/api/pull-requests/${pullRequestId}/artifacts`;
const fileUrl = "https://github.com/user-attachments/files/123/test-plan.pdf";
const imageUrl = "https://github.com/user-attachments/assets/37948111-1227-4cdb-a76d-dc8eb469ae5c";
const html: GitHubArtifactDetail = {
  id: "pr-7",
  number: 7,
  name: "Build report",
  hash: "7".repeat(64),
  type: "embedded_html",
  creator: "reviewer",
  commitOid: "a".repeat(40),
  updatedAt: "2026-10-11T11:23:10Z",
  body: `<style>h1 { color: teal; background-image: url(https://blocked.invalid/bg) }</style>
    <meta http-equiv="refresh" content="0;url=https://blocked.invalid">
    <h1>Build passed</h1><img src="https://blocked.invalid/image">
    <script>document.body.innerText = "unsafe"</script>`,
};

async function setup(page: Page, artifacts: GitHubArtifactDetail[]) {
  await page.route(`**${base}`, async (route) => {
    await route.fulfill({
      json: { ok: true, artifacts: artifacts.map(artifactSummary) },
    });
  });
  await page.route(`**${base}/pr-*`, async (route) => {
    const id = route.request().url().split("/").at(-1);
    await route.fulfill({ json: { ok: true, artifact: artifacts.find((item) => item.id === id) } });
  });
  await page.goto(`/?pullRequestId=${pullRequestId}`);
  const tree = page.getByRole("navigation", { name: "レビュー文書" });
  await tree.getByRole("button", { name: `Artifacts ${artifacts.length}`, exact: true }).click();
  return tree;
}

test("opens sandboxed HTML and Markdown evidence in parallel with working reading history", async ({
  page,
}) => {
  const outbound: string[] = [];
  await page.route("https://blocked.invalid/**", async (route) => {
    outbound.push(route.request().url());
    await route.abort();
  });
  const report = {
    ...html,
    id: "pr-8",
    number: 8,
    name: "Screenshots",
    type: "generic",
    body: `# Test results\n\n![After](${imageUrl})\n\n![External](https://blocked.invalid/test)\n\n| Suite | Result |\n|---|---|\n| unit | ok |`,
  };
  const requests: string[] = [];
  await page.route(`**${base}/pr-8/attachment`, async (route) => {
    requests.push(route.request().postData() ?? "");
    await route.fulfill({
      headers: { "x-rvw-preview-type": "image/png" },
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
  });
  const tree = await setup(page, [html, report]);
  expect(requests).toEqual([]);
  await tree.getByRole("button", { name: html.name }).click();
  const frame = page.locator('iframe[title="HTMLプレビュー"]');
  await expect(frame).toHaveAttribute("sandbox", "");
  await expect(frame.contentFrame().getByRole("heading", { name: "Build passed" })).toHaveCSS(
    "color",
    "rgb(0, 128, 128)",
  );
  await expect(page.getByText(/最新HEADと異なります/)).toBeVisible();
  await tree.getByRole("button", { name: report.name }).click({ modifiers: ["Control"] });
  const right = page.locator('.document-pane[data-pane="right"]');
  await expect(right.getByRole("cell", { name: "unit" })).toBeVisible();
  await expect(right.getByRole("img", { name: "After" })).toHaveJSProperty("naturalWidth", 1);
  expect(requests).toEqual([JSON.stringify({ url: imageUrl })]);
  await expect(frame).toBeVisible();
  await tree.getByRole("button", { name: "Pull Request.md" }).click();
  await expect(frame).toHaveCount(0);
  await page.goBack();
  await page.goBack();
  await expect(frame).toBeVisible();
  expect(outbound).toEqual([]);
});

test("scrolls continuously through a PDF upload and keeps the page controls in sync", async ({
  page,
}) => {
  await page.setContent('<h1>Test plan</h1><h1 style="break-before:page">Verification</h1>');
  const pdf = await page.pdf();
  const item = {
    ...html,
    id: `file-${"a".repeat(64)}`,
    number: null,
    name: "test-plan.pdf",
    type: "attachment",
    body: fileUrl,
  };
  await page.route(
    `**${base}/file-*`,
    async (route) => await route.fulfill({ json: { ok: true, artifact: item } }),
  );
  await page.route(`**${base}/file-*/attachment`, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ url: fileUrl });
    await route.fulfill({ headers: { "x-rvw-preview-type": "application/pdf" }, body: pdf });
  });
  const tree = await setup(page, [item]);
  await tree.getByRole("button", { name: item.name }).click();
  const sheet = page.locator(".github-artifact-pdf-sheet");
  const first = sheet.getByRole("img", { name: "PDF 1ページ目" });
  const second = sheet.getByRole("img", { name: "PDF 2ページ目" });
  await expect(first).toBeInViewport();
  await sheet.hover();
  await page.mouse.wheel(0, 5000);
  await expect(second).toBeInViewport();
  await expect(page.getByText("2 / 2")).toBeVisible();
  await page.getByRole("button", { name: "前のページ" }).click();
  await expect(first).toBeInViewport();
  await expect(page.getByText("1 / 2")).toBeVisible();
  await page.getByRole("button", { name: "次のページ" }).click();
  await expect(second).toBeInViewport();
  await page.getByRole("button", { name: "拡大", exact: true }).click();
  await expect(page.getByText("125%")).toBeVisible();
  await expect(second).toBeInViewport();
  await sheet.evaluate((node) => node.scrollBy(55, 120));
  const readPosition = () => sheet.evaluate((node) => [node.scrollLeft, node.scrollTop]);
  const position = await readPosition();
  await page.getByRole("tab", { name: "Pull Request.md" }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("tab", { name: item.name }).click();
  await expect(second).toBeInViewport();
  await expect(page.getByText("2 / 2")).toBeVisible();
  await expect(page.getByText("125%")).toBeVisible();
  await expect.poll(readPosition).toEqual(position);
});

test("compares Git PDFs at the exact commits and opens the full document for review", async ({
  page,
}) => {
  const path = "assets/plan.PDF";
  const root = `/api/pull-requests/${pullRequestId}`;
  // The first fixture refresh advances the head. Use the same snapshot even in an isolated run.
  const view = await page.request.post(`${root}/refresh`, { data: {} });
  expect(view.ok()).toBe(true);
  const { comparisonBaseOid, headOid } = (await view.json()) as {
    comparisonBaseOid: string;
    headOid: string;
  };
  await page.setContent("<h1>Draft</h1>");
  const before = await page.pdf();
  await page.setContent('<h1>Plan</h1><h2 style="break-before:page">Results</h2>');
  const after = await page.pdf();
  // Reuse a tracked fixture entry without changing the shared file tree for other tests.
  for (const endpoint of ["tree", "changed-files"]) {
    await page.route(`**${root}/${endpoint}?*`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        body: (await response.text()).replaceAll("assets/modified.png", path),
      });
    });
  }
  const requests = new Set<string>();
  await page.route(`**${root}/repository-pdf?*`, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("path")).toBe(path);
    const oid = params.get("sourceOid")!;
    requests.add(oid);
    await route.fulfill({
      headers: { "x-rvw-preview-type": "application/pdf" },
      body: oid === headOid ? after : before,
    });
  });
  await page.goto(`/?pullRequestId=${pullRequestId}`);
  await page.getByRole("button", { name: path, exact: true }).click();
  const scope = page.getByRole("region", { name: "レビュー範囲", exact: true });
  await scope.getByRole("button", { name: "変更", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "変更前", exact: true }).getByText("1 / 1"),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "変更後", exact: true }).getByText("1 / 2"),
  ).toBeVisible();
  expect(requests).toEqual(new Set([comparisonBaseOid, headOid]));
  await scope.getByRole("button", { name: "全文", exact: true }).click();
  const full = page.getByRole("region", { name: "全文", exact: true });
  await expect(full.getByRole("img", { name: "PDF 1ページ目" })).toBeInViewport();
  await expect(full.getByRole("button", { name: "ファイル全体へコメント" })).toBeVisible();
  await full.locator(".github-artifact-pdf-sheet").hover();
  await page.mouse.wheel(0, 5000);
  await expect(full.getByRole("img", { name: "PDF 2ページ目" })).toBeInViewport();
  await expect(full.getByText("2 / 2")).toBeVisible();
  await page.getByRole("tab", { name: "Pull Request.md" }).click();
  await expect(full.getByText("2 / 2")).toHaveCount(0);
  await page.getByRole("tab", { name: "plan.PDF" }).click();
  await expect(full.getByText("2 / 2")).toBeVisible();
  await expect(full.getByRole("img", { name: "PDF 2ページ目" })).toBeInViewport();
});

test("retains a local artifact thread when the report changes or disappears", async ({ page }) => {
  const artifacts = [html];
  const tree = await setup(page, artifacts);
  await tree.getByRole("button", { name: html.name }).click();
  const pane = page.locator(".github-artifact-viewer");
  await pane.getByRole("button", { name: "Artifact全体へコメント" }).click();
  const input = pane.getByRole("textbox");
  await input.fill("再現条件も記載してください");
  await page.getByRole("tab", { name: "Pull Request.md" }).click();
  await page.getByRole("tab", { name: html.name }).click();
  await expect(input).toHaveValue("再現条件も記載してください");
  const allowChanges = pane.getByRole("checkbox", { name: "この依頼に伴う変更を許可" });
  await expect(allowChanges).not.toBeChecked();
  await allowChanges.check();
  const posted = page.waitForResponse(
    (r) => r.url().endsWith("/api/comments") && r.request().method() === "POST",
  );
  await input.press("Control+Enter");
  const response = await posted;
  expect(response.request().postDataJSON()).toMatchObject({
    target: { kind: "github-artifact", artifactId: html.id, sourceDocumentHash: html.hash },
    allowChanges: true,
  });
  const { comment } = (await response.json()) as { comment: { id: string } };
  try {
    await expect(pane.getByText("再現条件も記載してください")).toBeVisible();
    await page.goto("/?view=comments");
    const thread = page.locator(`[data-feed-comment-id="${comment.id}"]`);
    await expect(
      thread.getByRole("button", { name: "Build report · Artifact全体のスレッドを折りたたむ" }),
    ).toBeVisible();
    await thread.getByRole("link", { name: "PRで開く" }).click();
    await expect(pane.frameLocator("iframe").getByText("Build passed")).toBeVisible();
    await expect(page.locator(`.comment-sidebar [data-comment-id="${comment.id}"]`)).toBeVisible();

    artifacts[0] = { ...html, hash: "9".repeat(64), body: "<h1>Second build</h1>" };
    await page.request.post("/api/test/bump-revision", { data: { domains: ["githubArtifacts"] } });
    await expect(pane.frameLocator("iframe").getByText("Second build")).toBeVisible();
    await expect(pane.getByText("Outdated")).toBeVisible();
    artifacts.length = 0;
    await page.request.post("/api/test/bump-revision", { data: { domains: ["githubArtifacts"] } });
    await expect(pane.getByText(/このArtifactは現在のPRに見つかりません/)).toBeVisible();
    await expect(pane.getByText("再現条件も記載してください")).toBeVisible();
    await expect(pane.getByRole("button", { name: "Artifact全体へコメント" })).toHaveCount(0);
  } finally {
    expect((await page.request.delete(`/api/comments/${comment.id}`, { data: {} })).ok()).toBe(
      true,
    );
  }
});

test("keeps cached reports available after a GitHub failure and retries independently", async ({
  page,
}) => {
  let failed = true;
  await page.route(`**${base}/refresh`, async (route) => {
    if (failed) {
      await route.fulfill({
        status: 502,
        json: {
          ok: false,
          error: { code: "GITHUB_ERROR", message: "Artifactsの取得に失敗しました。" },
        },
      });
    } else await route.fulfill({ json: { ok: true } });
  });
  await page.route(`**${base}`, async (route) => {
    await route.fulfill({ json: { ok: true, artifacts: [artifactSummary(html)] } });
  });
  await page.route(
    `**${base}/pr-7`,
    async (route) => await route.fulfill({ json: { ok: true, artifact: html } }),
  );
  await page.goto(`/?pullRequestId=${pullRequestId}`);
  const tree = page.getByRole("navigation", { name: "レビュー文書" });
  await tree.getByRole("button", { name: "Artifacts 1 取得失敗" }).click();
  await expect(tree.getByText(/保存済みのレポート/)).toBeVisible();
  await tree.getByRole("button", { name: html.name }).click();
  await expect(
    page.frameLocator('iframe[title="HTMLプレビュー"]').getByText("Build passed"),
  ).toBeVisible();
  failed = false;
  await tree.getByRole("button", { name: "再取得" }).click();
  await expect(tree.getByRole("button", { name: "Artifacts 1", exact: true })).toBeVisible();
  await expect(tree.getByText(/保存済みのレポート/)).toHaveCount(0);
});

test("keeps edits made while an artifact comment is being submitted", async ({ page }) => {
  const tree = await setup(page, [html]);
  await tree.getByRole("button", { name: html.name }).click();
  const pane = page.locator(".github-artifact-viewer");
  const label = "Artifact全体へコメント";
  await pane.getByRole("button", { name: label }).click();
  const input = pane.getByRole("textbox", { name: label });
  await input.fill("Original submission");
  const permission = pane.locator(".inline-comment-composer").getByRole("checkbox");
  await permission.check();

  const release = Promise.withResolvers<void>();
  await page.route("**/api/comments", async (route) => {
    await release.promise;
    await route.continue();
  });
  const posted = page.waitForResponse((response) => response.url().endsWith("/api/comments"));
  await input.press("Control+Enter");
  await expect(permission).toBeDisabled();
  await input.fill("Original submission with a follow-up");
  release.resolve();
  const { comment } = (await (await posted).json()) as { comment: { id: string } };
  try {
    await expect(pane.getByText("Original submission", { exact: true })).toBeVisible();
    await expect(input).toHaveValue("Original submission with a follow-up");
    await expect(permission).not.toBeChecked();
    await page.getByRole("tab", { name: "Pull Request.md" }).click();
    await page.getByRole("tab", { name: html.name }).click();
    await expect(input).toHaveValue("Original submission with a follow-up");
  } finally {
    await page.request.delete(`/api/comments/${comment.id}`, { data: {} });
  }
});

test("defers only artifact placements while loading and marks the last removed artifact outdated", async ({
  page,
}) => {
  const comment = async (target: object) => {
    const response = await page.request.post("/api/comments", {
      data: { pullRequestId, target, body: "Placement test", authorLabel: "Reviewer" },
    });
    return ((await response.json()) as { comment: { id: string } }).comment.id;
  };
  const artifactId = await comment({
    kind: "github-artifact",
    artifactId: html.id,
    sourceDocumentHash: html.hash,
  });
  const otherId = await comment({
    kind: "document",
    documentKind: "pull-request-markdown",
    startLine: null,
    endLine: null,
  });
  const release = Promise.withResolvers<void>();
  const artifacts = [html];
  const batches: string[][] = [];
  try {
    await page.route(`**${base}`, async (route) => {
      await release.promise;
      await route.fulfill({ json: { ok: true, artifacts: artifacts.map(artifactSummary) } });
    });
    await page.route("**/comment-placements/resolve", async (route) => {
      const { commentIds, destinations, expectedPullRequestContentFingerprint } = route
        .request()
        .postDataJSON() as {
        commentIds: string[];
        destinations: { kind: string }[];
        expectedPullRequestContentFingerprint?: string;
      };
      if (destinations[0]?.kind !== "commit") return route.continue();
      batches.push(commentIds);
      await route.fulfill({
        json: {
          ok: true,
          pullRequestContentFingerprint: expectedPullRequestContentFingerprint,
          comments: commentIds.map((commentId) => ({
            commentId,
            placements: [
              {
                destination: destinations[0],
                placement: {
                  outdated: commentId === artifactId && !artifacts.length,
                  range: null,
                  path: null,
                },
              },
            ],
            failures: [],
          })),
          missingCommentIds: [],
        },
      });
    });
    await page.goto(`/?pullRequestId=${pullRequestId}`);
    await page.locator(".sidebar-stack--comments .sidebar-stack-toggle").click();
    const card = page.locator(`.comment-sidebar [data-comment-id="${artifactId}"]`);
    await expect(card).toBeVisible();
    await expect.poll(() => batches.some((ids) => ids.includes(otherId))).toBe(true);
    expect(batches.some((ids) => ids.includes(artifactId))).toBe(false);
    release.resolve();
    await expect.poll(() => batches.some((ids) => ids.includes(artifactId))).toBe(true);
    await expect(card.getByText("Outdated")).toHaveCount(0);
    artifacts.length = 0;
    await page.request.post("/api/test/bump-revision", { data: { domains: ["githubArtifacts"] } });
    await expect(card.getByText("Outdated")).toBeVisible();
  } finally {
    release.resolve();
    for (const id of [artifactId, otherId])
      await page.request.delete(`/api/comments/${id}`, { data: {} });
  }
});

test("preserves attachment links inside uploaded Markdown without fetching nested resources", async ({
  page,
}) => {
  const item = {
    ...html,
    id: `file-${"f".repeat(64)}`,
    number: null,
    type: "attachment",
    name: "Notes.md",
    body: "https://github.com/user-attachments/files/123/Notes.md",
  };
  const requested: string[] = [];
  await page.route(`**${base}/${item.id}`, (route) =>
    route.fulfill({ json: { ok: true, artifact: item } }),
  );
  await page.route(`**${base}/${item.id}/attachment`, async (route) => {
    requested.push((route.request().postDataJSON() as { url: string }).url);
    await route.fulfill({
      headers: { "x-rvw-preview-type": "text/markdown" },
      body: `[Test plan](${fileUrl})\n\n![Nested screenshot](${imageUrl})`,
    });
  });
  const tree = await setup(page, [item]);
  await tree.getByRole("button", { name: item.name }).click();
  const report = page.locator(".github-artifact-markdown");
  const link = report.getByRole("link", { name: "Test plan" });
  await expect(link).toHaveAttribute("href", fileUrl);
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(report.getByText(/画像を自動読み込みしません/)).toBeVisible();
  expect(requested).toEqual([item.body]);
});
