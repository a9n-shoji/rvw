import { expect, test } from "@playwright/test";
import { resolveE2eViewerPort } from "./viewer-port.ts";

const port = resolveE2eViewerPort(process.env.RVW_E2E_PORT);
const baseURL = `http://127.0.0.1:${port}`;
const pullRequestId = "11111111-1111-4111-8111-111111111111";

test("opens, searches, and scrolls to a deep line in a 10,000-line document", async ({ page }) => {
  await page.goto(`${baseURL}/?pullRequestId=${pullRequestId}`);
  await page.getByRole("checkbox", { name: "変更のないファイルも表示" }).check();
  const fileSearch = page.getByPlaceholder("ファイル名を検索");
  await fileSearch.fill("stress/long-document.txt");
  await page.getByRole("button", { name: "stress/long-document.txt", exact: true }).click();

  const leftPane = page.getByRole("region", { name: "左のコードペイン", exact: true });
  const deepLine = leftPane.locator('diffs-container [data-line="7500"]').first();
  await expect(deepLine).toHaveCount(1);
  await deepLine.evaluate((line) => line.scrollIntoView({ block: "center" }));
  await deepLine.click();
  await page.keyboard.press("Control+F");
  const find = leftPane.getByRole("search", { name: "左ペイン内を検索" });
  await find.getByRole("textbox", { name: "ペイン内を検索" }).fill("stress line 7500:");
  await expect(find.locator(".pane-find-status")).toHaveText("1/1");
  await expect(deepLine).toBeInViewport();
});
