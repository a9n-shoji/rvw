import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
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

  it("rejects a small font in a later inline SVG", () => {
    const checked = checkHtml(
      "second-svg",
      '<svg><text font-size="16">ok</text></svg><svg><text font-size="8">tiny</text></svg>\n',
    );
    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("below 14px");
    expect(checked.stdout).toContain("tiny");
  });

  it("rejects a filter in a later inline SVG", () => {
    const checked = checkHtml(
      "second-svg-filter",
      '<svg><rect fill="#111"/></svg><svg><filter id="f"/><rect filter="url(#f)"/></svg>\n',
    );
    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("gradient / shadow / filter");
  });

  it("counts hues in a later inline SVG", () => {
    const checked = checkHtml(
      "second-svg-hues",
      '<svg><rect fill="#111"/></svg><svg><rect fill="rgb(255,0,0)"/><rect fill="rgb(0,255,0)"/><rect fill="rgb(0,0,255)"/></svg>\n',
    );
    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("3 accent hues");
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

  it("exits non-zero when a step radio id is not sN", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-shot-broken-"));
    try {
      const htmlPath = path.join(directory, "broken.html");
      writeFileSync(
        htmlPath,
        [
          "<!doctype html><html><body>",
          '<input class="pick" type="radio" name="step" id="s1" checked>',
          '<input class="pick" type="radio" name="step" id="broken">',
          "</body></html>",
        ].join(""),
      );
      const result = runPython(
        [shotScript, htmlPath, path.join(directory, "out"), "--chrome", chrome!],
        30_000,
      );
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("step radio ids");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("exits non-zero and leaves no step PNGs when s2 is missing", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-shot-gap-"));
    try {
      const htmlPath = path.join(directory, "gap.html");
      writeFileSync(
        htmlPath,
        [
          "<!doctype html><html><body>",
          '<input class="pick" type="radio" name="step" id="s1" checked>',
          '<input class="pick" type="radio" name="step" id="s3">',
          "</body></html>",
        ].join(""),
      );
      const shots = path.join(directory, "out");
      const result = runPython([shotScript, htmlPath, shots, "--chrome", chrome!], 30_000);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("missing");
      expect(result.stderr).toContain("s2");
      const names = existsSync(shots) ? readdirSync(shots) : [];
      expect(names.filter((name) => /^step\d+\.png$/u.test(name))).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("shows conveyor captions at --at 1.0 and replaces stale step PNGs", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "rvw-shot-caption-"));
    try {
      const built = runPython([path.join(kitDir, "example", "conveyor", "build.py")], 30_000);
      if (built.status !== 0) throw new Error(built.stdout + built.stderr);
      const htmlPath = path.join(directory, "conveyor.html");
      writeFileSync(htmlPath, built.stdout);
      const shots = path.join(directory, "shots");
      mkdirSync(shots);
      writeFileSync(path.join(shots, "step9.png"), "stale");
      const result = runPython(
        [shotScript, htmlPath, shots, "--chrome", chrome!, "--at", "1.0"],
        120_000,
      );
      if (result.status !== 0) throw new Error(result.stdout + result.stderr);
      expect(existsSync(path.join(shots, "step9.png"))).toBe(false);
      for (const step of [1, 2, 3, 4, 5]) {
        const png = path.join(shots, `step${step}.png`);
        const amber = amberPixelsInInkBand(png);
        expect(amber, `step ${step} caption pixels`).toBeGreaterThan(20);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 120_000);
});

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const diagonal = Math.abs(estimate - upLeft);
  if (leftDistance <= upDistance && leftDistance <= diagonal) return left;
  if (upDistance <= diagonal) return up;
  return upLeft;
}

function decodePng(file: string): { width: number; height: number; rgb: Buffer } {
  const buf = readFileSync(file);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8] ?? 0;
      colorType = data[9] ?? 0;
      interlace = data[12] ?? 0;
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error(
      `unsupported PNG bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace}`,
    );
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rgb = Buffer.alloc(width * height * 3);
  let source = 0;
  let destination = 0;
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[source] ?? 0;
    source += 1;
    const row = Buffer.from(raw.subarray(source, source + stride));
    source += stride;
    for (let index = 0; index < stride; index += 1) {
      const left = index >= channels ? (row[index - channels] ?? 0) : 0;
      const up = previous[index] ?? 0;
      const upLeft = index >= channels ? (previous[index - channels] ?? 0) : 0;
      const value = row[index] ?? 0;
      if (filter === 1) row[index] = (value + left) & 255;
      else if (filter === 2) row[index] = (value + up) & 255;
      else if (filter === 3) row[index] = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) row[index] = (value + paeth(left, up, upLeft)) & 255;
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
    }
    previous = row;
    for (let x = 0; x < width; x += 1) {
      const index = x * channels;
      rgb[destination] = row[index] ?? 0;
      rgb[destination + 1] = row[index + 1] ?? 0;
      rgb[destination + 2] = row[index + 2] ?? 0;
      destination += 3;
    }
  }
  return { width, height, rgb };
}

function amberPixelsInInkBand(file: string): number {
  const { width, height, rgb } = decodePng(file);
  const inkRows: number[] = [];
  for (let y = 0; y < height; y += 1) {
    let ink = 0;
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      const red = rgb[index] ?? 0;
      const green = rgb[index + 1] ?? 0;
      const blue = rgb[index + 2] ?? 0;
      if (Math.abs(red - 27) < 28 && Math.abs(green - 36) < 28 && Math.abs(blue - 48) < 28)
        ink += 1;
    }
    if (ink / width > 0.35) inkRows.push(y);
  }
  let amber = 0;
  for (const y of inkRows) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      const red = rgb[index] ?? 0;
      const green = rgb[index + 1] ?? 0;
      const blue = rgb[index + 2] ?? 0;
      if (red > 140 && red > blue + 70 && green > 40 && green < 220 && blue < 110) amber += 1;
    }
  }
  return amber;
}
