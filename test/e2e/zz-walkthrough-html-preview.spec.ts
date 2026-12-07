import type { ReviewComment, HtmlCommentAnchor } from "../../src/domain/models.js";
type SavedHtmlComment = Omit<ReviewComment, "target"> & {
  target: Extract<ReviewComment["target"], { kind: "walkthrough" }> & {
    htmlAnchor: HtmlCommentAnchor;
  };
};
import { expect, test, type Page } from "@playwright/test";

const pullRequestId = "11111111-1111-4111-8111-111111111111";
const walkthroughId = "70000000-0000-4000-8000-000000000005";

async function openWalkthrough(page: Page, title: string) {
  await page.goto(`/?pullRequestId=${pullRequestId}`);
  const folder = page.getByRole("button", { name: /^ウォークスルー \d+$/u });
  if ((await folder.getAttribute("aria-expanded")) !== "true") await folder.click();
  await page
    .getByRole("navigation", { name: "レビュー文書" })
    .getByRole("button", { name: title, exact: true })
    .click();
}

test("renders a sandboxed full-Walkthrough HTML preview with exact-source assets and comments", async ({
  page,
  request,
}) => {
  const currentResponse = await request.get(
    `/api/pull-requests/${pullRequestId}/walkthroughs/${walkthroughId}`,
  );
  expect(currentResponse.ok()).toBe(true);
  const current = (await currentResponse.json()) as {
    walkthrough: { title: string; references: Array<{ label: string }> };
  };
  const title = "HTML visual：認証境界のBefore / After";
  const body = [
    "```html-preview",
    "<style>",
    "  .cards { display: grid; min-width: 900px; grid-template-columns: 1fr 1fr; gap: 12px; }",
    "  .card { padding: 16px; border: 1px solid var(--rvw-border); border-radius: 8px; }",
    "  .card:hover { border-color: var(--rvw-accent); }",
    "  #authored a { color: rgb(170, 20, 90); border-radius: 0; text-decoration: underline; }",
    "</style>",
    '<main id="authored" class="cards">',
    '  <section class="card" data-rvw-commentable>',
    "    <h2>Before</h2>",
    "    <p>各画面が認証を判断する</p>",
    '    <a href="https://example.com/docs">通常のリンク</a>',
    "  </section>",
    '  <section class="card" data-rvw-commentable>',
    "    <h2>After</h2>",
    '    <p><a href="rvw-ref:handler">AuthGateway に集約する</a></p>',
    '    <button type="button">Preview control</button>',
    "  </section>",
    "</main>",
    '<figure><img src="docs/order-lifecycle.svg" alt="Order lifecycle"><figcaption>Exact source asset</figcaption></figure>',
    '<img src="docs/missing-preview.png" alt="Missing preview image">',
    '<svg aria-label="Inline flow" viewBox="0 0 160 40"><rect x="1" y="1" width="158" height="38" rx="6" fill="none" stroke="currentColor"></rect><text x="80" y="25" text-anchor="middle">Inline SVG</text></svg>',
    "```",
  ].join("\n");
  const updateResponse = await request.post(`/api/fixture/walkthroughs/${walkthroughId}/update`, {
    data: {
      title,
      body,
      referenceLabel: current.walkthrough.references[0]?.label ?? "Route",
    },
  });
  expect(updateResponse.ok()).toBe(true);

  await openWalkthrough(page, title);
  const shell = page.locator(".walkthrough-html-preview-shell");
  const iframe = shell.locator("iframe");
  await expect(shell).toBeVisible();
  await expect(page.locator("pre code.language-html-preview")).toHaveCount(0);
  await expect(iframe).toHaveAttribute("sandbox", "allow-same-origin");
  await expect(iframe).not.toHaveAttribute("sandbox", /allow-scripts/u);

  const frame = page.frameLocator(".walkthrough-html-preview-shell iframe");
  await expect(frame.getByRole("heading", { name: "Before" })).toBeVisible();
  await expect(frame.getByRole("heading", { name: "After" })).toBeVisible();
  await expect(page.locator(".walkthrough-html-preview-toolbar")).toHaveCount(0);
  await expect(shell).toHaveCSS("border-top-width", "0px");
  await expect(shell).toHaveCSS("box-shadow", "none");
  await expect(frame.locator(".rvw-preview-root")).toHaveCSS("padding-left", "0px");
  await expect(frame.getByText("各画面が認証を判断する")).toHaveCSS("cursor", "text");
  const initialViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 2000, height: 1000 });
  await expect.poll(async () => (await iframe.boundingBox())?.width ?? 0).toBeGreaterThan(960);
  expect((await iframe.boundingBox())!.width).toBeLessThanOrEqual(1200);
  await page.setViewportSize(initialViewport);

  await expect(frame.getByRole("img", { name: "Order lifecycle" })).toHaveAttribute(
    "src",
    /^data:image\/svg\+xml;base64,/u,
  );
  await expect(frame.getByRole("img", { name: "Missing preview image" })).toContainText(
    "Missing preview image",
  );
  await expect(frame.getByLabel("Inline flow")).toBeVisible();
  await expect
    .poll(async () =>
      Number.parseFloat(
        (await iframe.getAttribute("style"))?.match(/height:\s*([\d.]+)/u)?.[1] ?? "0",
      ),
    )
    .toBeGreaterThanOrEqual(240);

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(frame.getByRole("heading", { name: "After" })).toBeVisible();
  const contentSecurityPolicy = await frame
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute("content");
  expect(contentSecurityPolicy).toContain("default-src 'none'");
  expect(contentSecurityPolicy).toContain("connect-src 'none'");
  expect(contentSecurityPolicy).toContain("form-action 'none'");

  const leftPane = page.getByRole("region", { name: "左のコードペイン" });
  const previewLink = frame.getByRole("link", { name: "AuthGateway に集約する" });
  await expect(previewLink).toHaveCSS("cursor", "pointer");
  await expect(previewLink).toHaveClass(/code-inline-reference/u);
  await expect(previewLink).toHaveAttribute("data-rvw-ref-location", /^L\d/u);
  await expect(previewLink).toHaveCSS("border-radius", "5px");
  await expect(previewLink).toHaveCSS("text-decoration-line", "none");
  await expect(frame.getByRole("link", { name: "通常のリンク" })).toHaveCSS(
    "color",
    "rgb(170, 20, 90)",
  );
  await expect(frame.getByRole("link", { name: "通常のリンク" })).not.toHaveClass(
    /code-inline-reference/u,
  );
  // Decoration must not insert nodes and invalidate stored HTML comment paths.
  expect(await previewLink.evaluate((element) => element.children.length)).toBe(0);
  await previewLink.focus();
  await expect(previewLink).toHaveCSS("outline-style", "solid");
  const previewControl = frame.getByRole("button", { name: "Preview control" });
  await previewControl.click();
  await expect(previewControl).toBeFocused();
  await page.keyboard.press("Control+F");
  const paneFind = leftPane.getByRole("search", { name: "左ペイン内を検索" });
  const paneFindInput = paneFind.getByRole("textbox", { name: "ペイン内を検索" });
  await paneFindInput.fill("AuthGateway");
  await expect(paneFind.locator(".pane-find-status")).toHaveText("1/1");
  await expect
    .poll(
      async () =>
        await frame.locator("body").evaluate(() => {
          const highlight = CSS.highlights.get("rvw-pane-find-left-current");
          return highlight
            ? [...highlight].map((range) => (range instanceof Range ? range.toString() : ""))
            : [];
        }),
    )
    .toEqual(["AuthGateway"]);
  await paneFindInput.press("Escape");
  await expect(paneFind).toHaveCount(0);
  await expect
    .poll(
      async () =>
        await frame
          .locator("body")
          .evaluate(() => CSS.highlights.get("rvw-pane-find-left-current")?.size ?? 0),
    )
    .toBe(0);

  await previewControl.click();
  await page.keyboard.press("Control+P");
  const quickOpen = page.getByRole("dialog", { name: "ファイルを開く" });
  await expect(quickOpen).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(quickOpen).toHaveCount(0);

  await previewControl.click();
  await page.keyboard.press("Control+Shift+F");
  await expect(page.getByRole("textbox", { name: "全文検索" })).toBeFocused();

  await previewLink.press("Enter");
  await expect(
    page.getByRole("tab", { name: "src/application/orders/create-order.ts" }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: title }).click();

  await previewLink.evaluate((element) => {
    const text = [...element.childNodes].find((node) => node instanceof Text);
    if (!(text instanceof Text)) throw new Error("Expected preview text node.");
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(text);
    const selection = element.ownerDocument.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    element.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  const commentAction = page.locator(".walkthrough-html-comment-action");
  await expect(commentAction).toHaveAccessibleName("選択したテキストへコメント");
  await expect(commentAction).toHaveText("");
  await previewLink.dispatchEvent("click", { detail: 1 });
  await expect(page.getByRole("tab", { name: title })).toHaveAttribute("aria-selected", "true");
  await previewLink.evaluate((element) => {
    element.ownerDocument.getSelection()?.removeAllRanges();
  });
  await expect(commentAction).toHaveCount(0);

  const afterHeading = frame.getByRole("heading", { name: "After" });
  await afterHeading.hover();
  await expect(commentAction).toBeVisible();
  const [visualActionSourceBox, commentActionBox] = await Promise.all([
    afterHeading.boundingBox(),
    commentAction.boundingBox(),
  ]);
  expect(visualActionSourceBox).not.toBeNull();
  expect(commentActionBox).not.toBeNull();
  await page.mouse.move(
    visualActionSourceBox!.x + visualActionSourceBox!.width / 2,
    visualActionSourceBox!.y + visualActionSourceBox!.height / 2,
  );
  await page.mouse.move(
    commentActionBox!.x + commentActionBox!.width / 2,
    commentActionBox!.y + commentActionBox!.height / 2,
    { steps: 8 },
  );
  await expect(commentAction).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  const composer = shell.locator(".walkthrough-html-comment-composer");
  await expect(composer).toBeVisible();
  await expect(composer.getByRole("textbox")).toHaveAccessibleName("この要素へコメント");
  const [visualBox, composerBox] = await Promise.all([
    afterHeading.boundingBox(),
    composer.boundingBox(),
  ]);
  expect(visualBox).not.toBeNull();
  expect(composerBox).not.toBeNull();
  expect(Math.abs(composerBox!.y - visualBox!.y)).toBeLessThan(240);
  const commentBody = "Gatewayへの集約境界を確認してください。";
  await composer.getByRole("textbox").fill(commentBody);
  await composer.getByRole("textbox").press("Control+Enter");
  await expect(
    page.locator(".markdown-inline-comments .comment-thread").filter({
      hasText: commentBody,
    }),
  ).toHaveCount(0);
  const marker = shell.locator(".walkthrough-html-marker").last();
  await expect(marker).toBeVisible();
  // Full-width HTML now fits the original canvas; explicitly create a narrow viewport for scrolling.
  await page.setViewportSize({ width: 1000, height: 900 });
  await frame.locator("body").evaluate(() => window.scrollTo({ left: 0 }));
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const markerBeforeScroll = await marker.boundingBox();
  expect(markerBeforeScroll).not.toBeNull();
  await frame.locator("body").evaluate(() => window.scrollTo({ left: 140 }));
  await expect
    .poll(async () => frame.locator("body").evaluate(() => window.scrollX))
    .toBeGreaterThan(0);
  const iframeScrollLeft = await frame.locator("body").evaluate(() => window.scrollX);
  await expect
    .poll(async () => (await marker.boundingBox())?.x ?? Number.POSITIVE_INFINITY)
    .toBeLessThan(markerBeforeScroll!.x - iframeScrollLeft + 4);
  await marker.click();
  const thread = shell.getByRole("dialog", { name: "HTML上のコメント" });
  await expect(thread.getByText(commentBody, { exact: true })).toBeVisible();
  await thread.getByRole("button", { name: "コメントを閉じる" }).click();

  // Full-width HTML now fits the original canvas; explicitly create a narrow viewport for scrolling.
  await page.setViewportSize({ width: 1000, height: 900 });
  await frame.locator("body").evaluate(() => window.scrollTo({ left: 0 }));
  await frame.getByRole("heading", { name: "Before" }).hover();
  await expect(commentAction).toBeVisible();
  await previewLink.click({ modifiers: ["ControlOrMeta"] });
  await expect(
    page
      .locator('.document-pane[data-pane="right"]')
      .getByRole("tab", { name: "src/application/orders/create-order.ts" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: title })).toHaveAttribute("aria-selected", "true");
});

test("never creates a frame or network request for rejected authored HTML", async ({
  page,
  request,
}) => {
  const currentResponse = await request.get(
    `/api/pull-requests/${pullRequestId}/walkthroughs/${walkthroughId}`,
  );
  const current = (await currentResponse.json()) as {
    walkthrough: { references: Array<{ label: string }> };
  };
  const title = "HTML visual security boundary";
  const body = [
    "```html-preview",
    '<script src="http://test.invalid/x.js"></script>',
    '<img src="http://test.invalid/a.png">',
    '<style>@import "http://test.invalid/x.css";</style>',
    '<div style="background-image:url(http://test.invalid/x.png)" onclick="window.__rvwUnsafe = true">Unsafe</div>',
    "```",
  ].join("\n");
  const updateResponse = await request.post(`/api/fixture/walkthroughs/${walkthroughId}/update`, {
    data: {
      title,
      body,
      referenceLabel: current.walkthrough.references[0]?.label ?? "Route",
    },
  });
  expect(updateResponse.ok()).toBe(true);
  let authoredRequestCount = 0;
  await page.route("http://test.invalid/**", async (route) => {
    authoredRequestCount += 1;
    await route.abort();
  });

  await openWalkthrough(page, title);
  await expect(page.locator(".walkthrough-html-preview-error")).toContainText(
    "<script> は使用できません。",
  );
  await expect(page.locator(".walkthrough-html-preview-shell iframe")).toHaveCount(0);
  expect(authoredRequestCount).toBe(0);
  expect(await page.evaluate(() => "__rvwUnsafe" in window)).toBe(false);
});

test("keeps same-line cells and partial text distinct across reload, without a comment mode", async ({
  page,
  request,
}) => {
  const title = "Precise HTML comments";
  const body =
    '```html-preview\n<table><tbody><tr><td>alpha</td><td>beta gamma</td></tr></tbody></table>\n<a href="rvw-ref:handler">Source</a>\n```';
  const update = await request.post(`/api/fixture/walkthroughs/${walkthroughId}/update`, {
    data: { title, body, referenceLabel: "Route" },
  });
  expect(update.ok()).toBe(true);
  await openWalkthrough(page, title);
  const shell = page.locator(".walkthrough-html-preview-shell");
  const frame = shell.frameLocator("iframe");
  const second = frame.locator("td").nth(1);
  await second.hover();
  await expect(shell.locator(".walkthrough-html-target-options")).toHaveCount(0);
  await shell.getByRole("button", { name: "この要素へコメント", exact: true }).hover();
  await expect(second).toHaveClass(/rvw-html-comment-target/);
  await shell.getByRole("button", { name: "この要素へコメント", exact: true }).click();
  const composer = shell.locator(".walkthrough-html-comment-composer");
  await composer.getByRole("textbox").fill("Only the second cell");
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/comments") && response.request().method() === "POST",
  );
  await composer.getByRole("textbox").press("Control+Enter");
  const response = await saved;
  expect(response.ok()).toBe(true);
  const { comment } = (await response.json()) as { comment: SavedHtmlComment };
  expect(comment.target.htmlAnchor.path.length).toBeGreaterThan(0);
  await page.reload();
  await openWalkthrough(page, title);
  await shell.getByRole("button", { name: `${comment.id}のコメントを開く`, exact: true }).click();
  await expect(second).toHaveClass(/rvw-html-active-comment/);
  await expect(frame.locator("td").first()).not.toHaveClass(/rvw-html-active-comment/);
  await shell.getByRole("button", { name: "コメントを閉じる" }).click();
  await second.evaluate((element) => {
    const range = element.ownerDocument.createRange();
    const text = [...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!;
    range.setStart(text, 0);
    range.setEnd(text, 4);
    const selection = element.ownerDocument.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await shell.getByRole("button", { name: "選択したテキストへコメント" }).click();
  await composer.getByRole("textbox").fill("Only beta");
  const textSaved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/comments") && response.request().method() === "POST",
  );
  await composer.getByRole("textbox").press("Control+Enter");
  const textResponse = await textSaved;
  expect(textResponse.ok()).toBe(true);
  const textComment = ((await textResponse.json()) as { comment: SavedHtmlComment }).comment;
  expect(textComment.target.htmlAnchor.startOffset).toBe(0);
  expect(textComment.target.htmlAnchor.endOffset).toBe(4);
  await page.reload();
  await openWalkthrough(page, title);
  await shell
    .getByRole("button", { name: `${textComment.id}のコメントを開く`, exact: true })
    .click();
  await expect
    .poll(() =>
      frame.locator("body").evaluate(() => {
        const highlight = CSS.highlights.get("rvw-comment");
        return highlight
          ? [...highlight].map((range) => (range instanceof Range ? range.toString() : "")).join("")
          : "";
      }),
    )
    .toBe("beta");
  await shell.getByRole("button", { name: "コメントを閉じる" }).click();
  await frame.locator("table").evaluate((element) => {
    const cells = element.querySelectorAll("td");
    const textNode = (cell: Element) =>
      [...cell.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!;
    const range = element.ownerDocument.createRange();
    range.setStart(textNode(cells[0]!), 2);
    range.setEnd(textNode(cells[1]!), 4);
    const selection = element.ownerDocument.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await shell.getByRole("button", { name: "選択したテキストへコメント" }).click();
  await composer.getByRole("textbox").fill("Across cells, without expanding the selection");
  const acrossSaved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/comments") && response.request().method() === "POST",
  );
  await composer.getByRole("textbox").press("Control+Enter");
  const acrossResponse = await acrossSaved;
  expect(acrossResponse.ok()).toBe(true);
  const acrossComment = ((await acrossResponse.json()) as { comment: SavedHtmlComment }).comment;
  expect(acrossComment.target.htmlAnchor.startOffset).toBe(2);
  expect(acrossComment.target.htmlAnchor.endOffset).toBe(4);
  await page.reload();
  await openWalkthrough(page, title);
  await shell
    .getByRole("button", { name: `${acrossComment.id}のコメントを開く`, exact: true })
    .click();
  await expect
    .poll(() =>
      frame.locator("body").evaluate(() => {
        const highlight = CSS.highlights.get("rvw-comment");
        return highlight
          ? [...highlight].map((range) => (range instanceof Range ? range.toString() : "")).join("")
          : "";
      }),
    )
    .toBe("phabeta");
  await shell.getByRole("button", { name: "コメントを閉じる" }).click();
  const changed = await request.post(`/api/fixture/walkthroughs/${walkthroughId}/update`, {
    data: { title, body: body.replace("alpha", "changed"), referenceLabel: "Route" },
  });
  expect(changed.ok()).toBe(true);
  const stale = await request.post("/api/comments", {
    data: {
      pullRequestId,
      target: {
        kind: "walkthrough",
        walkthroughId,
        startLine: 2,
        endLine: 2,
        htmlAnchor: comment.target.htmlAnchor,
        expectedDocumentHash: comment.target.sourceDocumentHash,
      },
      body: "stale selection",
    },
  });
  expect(stale.ok()).toBe(false);
  await page.reload();
  await openWalkthrough(page, title);
  await expect(
    shell.getByRole("button", { name: `${comment.id}のコメントを開く`, exact: true }),
  ).toHaveCount(0);
});

test("keeps a middle-row cell anchored while slowly crossing the next row to its comment button", async ({
  page,
  request,
}) => {
  const title = "Middle row hover bridge";
  const body = `~~~html-preview
<style>table { border-collapse: collapse; width: 400px; } td { height: 100px; padding: 0; border: 1px solid; }</style>
<table><tbody><tr><td>before</td></tr><tr><td>alpha</td></tr><tr><td>bravo</td></tr><tr><td>after</td></tr></tbody></table>
<a href="rvw-ref:handler">Source</a>
~~~`;
  expect(
    (
      await request.post(`/api/fixture/walkthroughs/${walkthroughId}/update`, {
        data: { title, body, referenceLabel: "Route" },
      })
    ).ok(),
  ).toBe(true);
  await openWalkthrough(page, title);
  const shell = page.locator(".walkthrough-html-preview-shell");
  const frame = shell.frameLocator("iframe");
  const alpha = frame.getByRole("cell", { name: "alpha", exact: true });
  const bravo = frame.getByRole("cell", { name: "bravo", exact: true });
  await alpha.hover();
  const action = shell.getByRole("button", { name: "この要素へコメント", exact: true });
  await expect(action).toBeVisible();
  const button = (await action.boundingBox())!;
  const cell = (await alpha.boundingBox())!;
  // Cross the bottom border and the 4px gap one pixel at a time; hover() alone teleports.
  const x = Math.min(button.x + button.width / 2, cell.x + cell.width - 8);
  await page.mouse.move(x, cell.y + cell.height - 10);
  for (let y = cell.y + cell.height - 9; y <= button.y + button.height / 2; y += 1) {
    await page.mouse.move(x, y);
    await page.waitForTimeout(20);
    expect((await action.boundingBox())!.y).toBeCloseTo(button.y, 1);
  }
  await expect(alpha).toHaveClass(/rvw-html-comment-target/);
  await expect(bravo).not.toHaveClass(/rvw-html-comment-target/);
  // Leaving the bridge still permits choosing another row.
  await bravo.hover();
  await action.hover();
  await expect(bravo).toHaveClass(/rvw-html-comment-target/);
  await alpha.hover();
  await page.mouse.move(x, cell.y + cell.height - 10);
  await page.mouse.move(x, button.y + button.height / 2, { steps: 30 });
  await page.mouse.click(x, button.y + button.height / 2);
  const composer = shell.locator(".walkthrough-html-comment-composer");
  await composer.getByRole("textbox").fill("Still alpha");
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/comments") && response.request().method() === "POST",
  );
  await composer.getByRole("textbox").press("Control+Enter");
  const response = await saved;
  expect(response.ok()).toBe(true);
  const { comment } = (await response.json()) as { comment: SavedHtmlComment };
  await page.reload();
  await openWalkthrough(page, title);
  await shell.getByRole("button", { name: `${comment.id}のコメントを開く`, exact: true }).click();
  await expect(alpha).toHaveClass(/rvw-html-active-comment/);
  await expect(bravo).not.toHaveClass(/rvw-html-active-comment/);
});

test("keeps the reader's scroll after HTML preview navigation when the layout changes", async ({
  page,
  request,
}) => {
  const currentResponse = await request.get(
    `/api/pull-requests/${pullRequestId}/walkthroughs/${walkthroughId}`,
  );
  expect(currentResponse.ok()).toBe(true);
  const current = (await currentResponse.json()) as {
    walkthrough: { references: Array<{ label: string }> };
  };
  const title = "HTML visual：スクロール位置";
  const body = [
    "```html-preview",
    "<h2>先頭</h2>",
    "<p>最初の段落です。</p>",
    '<div style="height: 1400px">余白</div>',
    "<section data-rvw-commentable>",
    "<h2>移動先</h2>",
    "<p>ここへ一度だけ移動します。</p>",
    "</section>",
    "<details>",
    "<summary>後から開く詳細</summary>",
    '<div style="height: 400px">詳細を開くと高さが変わります。</div>',
    "</details>",
    "```",
  ].join("\n");
  const updateResponse = await request.post(`/api/fixture/walkthroughs/${walkthroughId}/update`, {
    data: {
      title,
      body,
      referenceLabel: current.walkthrough.references[0]?.label ?? "Route",
    },
  });
  expect(updateResponse.ok()).toBe(true);
  await page.setViewportSize({ width: 1280, height: 700 });
  await openWalkthrough(page, title);
  const shell = page.locator(".walkthrough-html-preview-shell");
  const frame = shell.frameLocator("iframe");
  const destination = frame.getByRole("heading", { name: "移動先" });
  await destination.hover();
  const commentAction = page.locator(".walkthrough-html-comment-action");
  await expect(commentAction).toBeVisible();
  await commentAction.click();
  const composer = shell.locator(".walkthrough-html-comment-composer");
  const commentBody = "スクロール回帰の確認です。";
  await composer.getByRole("textbox").fill(commentBody);
  await composer.getByRole("textbox").press("Control+Enter");
  const commentPanel = page.locator(".sidebar-stack-toggle", { hasText: "コメント" });
  if ((await commentPanel.getAttribute("aria-expanded")) === "false") await commentPanel.click();
  const sidebarComment = page.locator(".comment-list-item").filter({ hasText: commentBody });
  await expect(sidebarComment).toBeVisible();
  await sidebarComment.getByRole("button", { name: "コメント対象を開く" }).click();
  await expect.poll(() => shell.evaluate(readPreviewScrollTop)).toBeGreaterThan(0);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

  await shell.evaluate((element) => {
    let parent = element.parentElement;
    while (parent) {
      const overflow = getComputedStyle(parent).overflowY;
      if (
        (overflow === "auto" || overflow === "scroll") &&
        parent.scrollHeight > parent.clientHeight + 1
      ) {
        parent.scrollTop = 0;
        return;
      }
      parent = parent.parentElement;
    }
  });
  await expect.poll(() => shell.evaluate(readPreviewScrollTop)).toBe(0);
  await frame.locator("details").evaluate((element) => {
    if (!(element instanceof HTMLDetailsElement)) return;
    element.open = true;
    element.dispatchEvent(new Event("toggle", { bubbles: true }));
  });
  await page.setViewportSize({ width: 1100, height: 640 });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await expect.poll(() => shell.evaluate(readPreviewScrollTop)).toBe(0);
});

function readPreviewScrollTop(element: Element): number {
  let parent = element.parentElement;
  while (parent) {
    const overflow = getComputedStyle(parent).overflowY;
    if (
      (overflow === "auto" || overflow === "scroll") &&
      parent.scrollHeight > parent.clientHeight + 1
    ) {
      return parent.scrollTop;
    }
    parent = parent.parentElement;
  }
  return 0;
}
