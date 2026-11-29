import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_WALKTHROUGH_BODY_BYTES } from "../../src/shared/constants.js";
import { transformWalkthroughCss } from "../../src/shared/walkthrough-css.js";
import { analyzeWalkthroughHtmlPreview } from "../../src/shared/walkthrough-html.js";

const kitDir = path.resolve("skills/rvw-walkthrough/kit");
const checkScript = path.join(kitDir, "check.py");

const stories = [
  { name: "template", build: path.join(kitDir, "template", "build.py") },
  { name: "conveyor", build: path.join(kitDir, "example", "conveyor", "build.py") },
] as const;

function runPython(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("python3", args, {
      encoding: "utf8",
      env: { ...process.env, PYTHONPATH: kitDir, PYTHONDONTWRITEBYTECODE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    if (!(error instanceof Error) || !("status" in error)) throw error;
    const failed = error as Error & {
      status: number | null;
      stdout?: string;
      stderr?: string;
    };
    if (typeof failed.status !== "number") throw error;
    return {
      status: failed.status,
      stdout: failed.stdout ?? "",
      stderr: failed.stderr ?? "",
    };
  }
}

function stylesheet(html: string): string {
  const style = html.match(/<style>([\s\S]*?)<\/style>/u)?.[1];
  if (style === undefined) throw new Error("generated walkthrough HTML has no <style>");
  return style;
}

describe("animated walkthrough kit", () => {
  it.each(stories)(
    "$name HTML passes check.py, the walkthrough validators, and the body size limit",
    ({ name, build }) => {
      const directory = mkdtempSync(path.join(tmpdir(), "rvw-walkthrough-kit-"));
      try {
        const built = runPython([build]);
        if (built.status !== 0) {
          throw new Error(
            `${name} build.py exited ${built.status}\n${built.stdout}\n${built.stderr}`,
          );
        }
        const htmlPath = path.join(directory, `${name}.html`);
        writeFileSync(htmlPath, built.stdout);

        const checked = runPython([checkScript, htmlPath]);
        if (checked.status !== 0) {
          throw new Error(
            `${name} check.py exited ${checked.status}\n${checked.stdout}\n${checked.stderr}`,
          );
        }
        expect(checked.stdout).toContain("OK");

        const analysis = analyzeWalkthroughHtmlPreview(built.stdout, 1);
        expect(analysis.standalone).toBe(true);
        expect(analysis.referenceIds.length).toBeGreaterThan(0);
        expect(() =>
          transformWalkthroughCss(stylesheet(built.stdout), "stylesheet", []),
        ).not.toThrow();
        expect(Buffer.byteLength(built.stdout, "utf8")).toBeLessThanOrEqual(
          MAX_WALKTHROUGH_BODY_BYTES,
        );
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it("rejects in-picture text smaller than 14px", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-walkthrough-kit-small-"));
    try {
      const htmlPath = path.join(directory, "small.html");
      writeFileSync(
        htmlPath,
        '<svg viewBox="0 0 1040 585"><text font-size="13">tiny</text></svg>\n',
      );
      const checked = runPython([checkScript, htmlPath]);
      expect(checked.status).not.toBe(0);
      expect(checked.stdout).toContain("below 14px");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
