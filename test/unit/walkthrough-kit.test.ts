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

function runPython(
  args: string[],
  timeout = 30_000,
): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("python3", ["-B", ...args], {
      encoding: "utf8",
      timeout,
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
      `<input class="pick" type="radio" name="step" id="s1" checked>` +
        `<style>#s1:checked ~ .stage .label { animation: k1label 1s both; }</style>` +
        `<svg><text class="label" font-size="14">${words}</text></svg>\n`,
    );
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("WARN");
    expect(checked.stdout).toContain("above 120 chars");
    expect(checked.stdout).toContain("OK");
  });

  it("counts a static step separately from an animated step", () => {
    const checked = checkHtml(
      "static-step",
      [
        '<input class="pick" type="radio" name="step" id="s1" checked>',
        '<input class="pick" type="radio" name="step" id="s2">',
        "<style>#s1:checked ~ .stage .move { animation: k1move 1s both; }</style>",
        '<svg><text class="move" font-size="14">MOVE</text><text class="still" font-size="14">STATIC</text>',
        '<g class="sub sub2"><text font-size="14">CAP</text></g></svg>',
      ].join(""),
    );
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("chars/step {1: 10, 2: 9}");
  });

  it("does not merge the same class when each step's selector names a different context", () => {
    const checked = checkHtml(
      "class-reuse",
      [
        '<input class="pick" type="radio" name="step" id="s1" checked>',
        '<input class="pick" type="radio" name="step" id="s2">',
        "<style>",
        "#s1:checked ~ .stage .only1.item { animation: k1item 1s both; }",
        "#s2:checked ~ .stage .only2.item { animation: k2item 1s both; }",
        "</style>",
        '<svg><text class="only1 item" font-size="14">AAAA</text>',
        '<text class="only2 item" font-size="14">BB</text></svg>',
      ].join(""),
    );
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("chars/step {1: 4, 2: 2}");
  });
});

function findChrome(): string | null {
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try {
      const found = execFileSync("which", [name], { encoding: "utf8", timeout: 5_000 }).trim();
      if (found) return found;
    } catch {
      // try the next executable name
    }
  }
  return null;
}

const chrome = findChrome();
const shotScript = path.join(kitDir, "shot.py");

if (hasPython3 && !chrome) {
  it.skip("Chrome is not available; shot.py checks need Chrome", () => {});
}

const describeShot = hasPython3 && chrome ? describe : describe.skip;

describeShot("shot.py", () => {
  it("exits non-zero when the HTML file is missing", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-shot-missing-"));
    try {
      const result = runPython(
        [
          shotScript,
          path.join(directory, "missing.html"),
          path.join(directory, "out"),
          "--chrome",
          chrome!,
        ],
        20_000,
      );
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("not a regular file");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("exits non-zero when the page has no step radios", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-shot-noradio-"));
    try {
      const htmlPath = path.join(directory, "none.html");
      writeFileSync(htmlPath, "<!doctype html><html><body><p>no radios</p></body></html>\n");
      const result = runPython(
        [shotScript, htmlPath, path.join(directory, "out"), "--chrome", chrome!],
        30_000,
      );
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("no step radios");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("times k1 without taking k10's duration, and includes the delay", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-shot-timing-"));
    try {
      const htmlPath = path.join(directory, "timing.html");
      writeFileSync(
        htmlPath,
        [
          "<!doctype html><html><head><style>",
          ".a { animation: k1box 1s linear 0.5s both; }",
          ".b { animation: k10long 8s linear both; }",
          "@keyframes k1box { from { opacity: 0; } to { opacity: 1; } }",
          "@keyframes k10long { to { opacity: 0.2; } }",
          "</style></head><body>",
          '<input class="pick" type="radio" name="step" id="s1" checked>',
          '<div class="a">a</div><div class="b">b</div>',
          "</body></html>",
        ].join(""),
      );
      const result = runPython(
        [shotScript, htmlPath, path.join(directory, "out"), "--chrome", chrome!, "--at", "1"],
        30_000,
      );
      if (result.status !== 0) throw new Error(result.stdout + result.stderr);
      expect(result.stdout).toContain("(1.5s, shot at 1.5s)");
      expect(result.stdout).not.toContain("(8.0s");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("shoots one PNG per conveyor step", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-shot-conveyor-"));
    try {
      const built = runPython([path.join(kitDir, "example", "conveyor", "build.py")], 30_000);
      if (built.status !== 0) throw new Error(built.stdout + built.stderr);
      const htmlPath = path.join(directory, "conveyor.html");
      writeFileSync(htmlPath, built.stdout);
      const shots = path.join(directory, "shots");
      const result = runPython(
        [shotScript, htmlPath, shots, "--chrome", chrome!, "--at", "0"],
        90_000,
      );
      if (result.status !== 0) throw new Error(result.stdout + result.stderr);
      for (const step of [1, 2, 3, 4, 5]) {
        expect(result.stdout).toContain(`step${step}.png`);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
