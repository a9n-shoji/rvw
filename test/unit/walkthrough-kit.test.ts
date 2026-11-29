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

function python3Available(): boolean {
  try {
    execFileSync("python3", ["-c", "0"], { stdio: "ignore", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

const hasPython3 = python3Available();

function runPython(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("python3", ["-B", ...args], {
      encoding: "utf8",
      timeout: 30_000,
      env: {
        ...process.env,
        PYTHONPATH: kitDir,
        PYTHONIOENCODING: "utf-8",
        PYTHONDONTWRITEBYTECODE: "1",
      },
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

function checkHtml(name: string, html: string): { status: number; stdout: string; stderr: string } {
  const directory = mkdtempSync(path.join(tmpdir(), "rvw-walkthrough-kit-"));
  try {
    const htmlPath = path.join(directory, `${name}.html`);
    writeFileSync(htmlPath, html);
    return runPython([checkScript, htmlPath]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (!hasPython3) {
  it.skip("python3 is not on PATH; the walkthrough kit checks need python3", () => {});
}

const describeKit = hasPython3 ? describe : describe.skip;

describeKit("animated walkthrough kit", () => {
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
    const checked = checkHtml(
      "small",
      '<svg viewBox="0 0 1040 585"><text font-size="13">tiny</text></svg>\n',
    );
    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("below 14px");
  });

  it("rejects a nested tspan whose font-size is 4px", () => {
    const checked = checkHtml(
      "tspan",
      '<svg><text font-size="16"><tspan font-size="4px">tiny</tspan></text></svg>\n',
    );
    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("below 14px");
  });

  it("rejects three rgb hues", () => {
    const checked = checkHtml(
      "hues",
      '<svg><rect fill="rgb(255,0,0)"/><rect fill="rgb(0,255,0)"/><rect fill="rgb(0,0,255)"/></svg>\n',
    );
    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("3 accent hues");
  });

  it("rejects a camera keyframe that only sets to", () => {
    const checked = checkHtml(
      "camera",
      "<style>@keyframes k1cam { to { transform: translate(8px, 0px); } }</style><svg></svg>\n",
    );
    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("camera moves");
  });

  it("allows clip-path:url(#id) fragment references", () => {
    const checked = checkHtml(
      "clip",
      '<style>svg rect { clip-path: url(#clip); }</style><svg><rect clip-path="url(#c)" fill="#111"/></svg>\n',
    );
    if (checked.status !== 0) throw new Error(checked.stdout + checked.stderr);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("OK");
  });

  it("warns, and still exits 0, when one step shows more than 120 in-picture characters", () => {
    const words = "word ".repeat(40);
    const checked = checkHtml(
      "step-chars",
      `<style>#s1:checked ~ .stage .label { animation: k1label 1s both; }</style>` +
        `<svg><text class="label" font-size="14">${words}</text></svg>\n`,
    );
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("WARN");
    expect(checked.stdout).toContain("above 120 chars");
    expect(checked.stdout).toContain("OK");
  });
});
