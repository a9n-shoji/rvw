import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_VIEWER_PORT } from "../../src/shared/constants.js";
import { resolveE2eViewerPort, resolveRealisticE2ePort } from "../e2e/viewer-port.ts";

const currentPortDocs = [
  "README.md",
  "docs/usage.md",
  "docs/architecture.md",
  "docs/implementation-spec.md",
] as const;

const valueMarker = /<!-- rvw-value:([A-Z0-9_]+) -->([\s\S]*?)<!-- \/rvw-value -->/g;

const markerTokens = [
  "<!-- rvw-value:DEFAULT_VIEWER_PORT -->",
  "<!-- rvw-value:PROTOCOL_VERSION -->",
  "<!-- rvw-value:AGENT_SOCKET_PROTOCOL_VERSION -->",
  "<!-- /rvw-value -->",
];

function visibleMarkdown(source: string): string {
  return markerTokens.reduce((text, token) => text.split(token).join(""), source);
}

function markerInsideInlineCode(source: string): string | null {
  const fences: Array<[number, number]> = [];
  for (const fence of source.matchAll(/```[\s\S]*?```/g)) {
    const start = fence.index ?? 0;
    fences.push([start, start + fence[0].length]);
  }
  const inFence = (index: number): boolean =>
    fences.some(([start, end]) => index >= start && index < end);
  let codeStart = -1;
  for (let index = 0; index < source.length; index += 1) {
    if (inFence(index) || source[index] !== "`") continue;
    if (codeStart < 0) {
      codeStart = index;
      continue;
    }
    const marker = source.indexOf("<!-- rvw-value:", codeStart);
    if (marker >= codeStart && marker < index) return source.slice(codeStart, index + 1);
    codeStart = -1;
  }
  return null;
}

function withPortEnv(values: Record<string, string>, run: () => void): void {
  const previous = new Map<string, string | undefined>();
  for (const name of Object.keys(values)) previous.set(name, process.env[name]);
  Object.assign(process.env, values);
  try {
    run();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe("e2e viewer port", () => {
  it("uses the product default and rejects an override that is not a port", () => {
    expect(resolveE2eViewerPort(undefined)).toBe(DEFAULT_VIEWER_PORT);
    expect(resolveE2eViewerPort("0")).toBe(0);
    expect(resolveE2eViewerPort(String(DEFAULT_VIEWER_PORT))).toBe(DEFAULT_VIEWER_PORT);
    expect(resolveRealisticE2ePort(undefined, DEFAULT_VIEWER_PORT)).toBe(DEFAULT_VIEWER_PORT + 1);
    expect(resolveRealisticE2ePort("44000", DEFAULT_VIEWER_PORT)).toBe(44000);
    expect(() => resolveE2eViewerPort("")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveE2eViewerPort("08")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveE2eViewerPort("1e2")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveE2eViewerPort("65536")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveE2eViewerPort("10\n")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveRealisticE2ePort(undefined, 65_535)).toThrow(/RVW_REALISTIC_E2E_PORT/);
  });

  it("keeps an explicit unset override on the product default while the environment is set", () => {
    withPortEnv({ RVW_E2E_PORT: "44001", RVW_REALISTIC_E2E_PORT: "44002" }, () => {
      expect(resolveE2eViewerPort(undefined)).toBe(DEFAULT_VIEWER_PORT);
      expect(resolveRealisticE2ePort(undefined, DEFAULT_VIEWER_PORT)).toBe(DEFAULT_VIEWER_PORT + 1);
      expect(() => resolveRealisticE2ePort(undefined, 65_535)).toThrow(/RVW_REALISTIC_E2E_PORT/);
      expect(resolveE2eViewerPort(process.env.RVW_E2E_PORT)).toBe(44001);
      expect(resolveRealisticE2ePort(process.env.RVW_REALISTIC_E2E_PORT, 44001)).toBe(44002);
    });
  });

  it("keeps every documented default viewer port equal to the shared constant", () => {
    const token = String(DEFAULT_VIEWER_PORT);
    const visible = {
      "README.md": `\`http://127.0.0.1:${token}\``,
      "docs/usage.md": `\`127.0.0.1:${token}\``,
      "docs/architecture.md": `port ${token} for`,
      "docs/implementation-spec.md": `\`${token}\``,
    } as const;
    for (const path of currentPortDocs) {
      const source = readFileSync(path, "utf8");
      const marked = [...source.matchAll(valueMarker)].filter(
        (match) => match[1] === "DEFAULT_VIEWER_PORT",
      );
      expect(marked.length, path).toBeGreaterThan(0);
      for (const match of marked) {
        const body = match[2] ?? "";
        expect(body.split(token).length - 1, path).toBe(1);
      }
      expect(markerInsideInlineCode(source), path).toBeNull();
      const rendered = visibleMarkdown(source);
      expect(rendered, path).toContain(visible[path]);
      expect(rendered, path).not.toContain("rvw-value");
      expect(rendered, path).not.toContain("<!--");

      let from = 0;
      let mentions = 0;
      while (from < source.length) {
        const index = source.indexOf(token, from);
        if (index < 0) break;
        mentions += 1;
        const inside = marked.some((match) => {
          const body = match[2] ?? "";
          const start = (match.index ?? 0) + match[0].indexOf(body);
          return index >= start && index < start + body.length;
        });
        expect(inside, `${path} mentions ${token} outside a default-port marker`).toBe(true);
        from = index + token.length;
      }
      expect(mentions, path).toBe(marked.length);
    }
  });

  it("shows the marked port once its own markers are removed", () => {
    expect(
      visibleMarkdown("<!-- rvw-value:DEFAULT_VIEWER_PORT -->`43117`<!-- /rvw-value -->"),
    ).toBe("`43117`");
    expect(
      visibleMarkdown(
        "<!-- rvw-value:DEFAULT_VIEWER_PORT -->`http://127.0.0.1:43117`<!-- /rvw-value -->",
      ),
    ).toBe("`http://127.0.0.1:43117`");
  });

  it("rejects a default-port marker placed inside inline code", () => {
    const hidden =
      "`http://127.0.0.1:<!-- rvw-value:DEFAULT_VIEWER_PORT -->43117<!-- /rvw-value -->`";
    expect(markerInsideInlineCode(hidden)).toBe(hidden);
  });
});
