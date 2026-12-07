import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_VIEWER_PORT } from "../../src/shared/constants.js";
import { resolveE2eViewerPort, resolveRealisticE2ePort } from "../e2e/viewer-port.ts";

const currentPortDocs = [
  "README.md",
  "docs/usage.md",
  "docs/architecture.md",
  "docs/implementation-spec.md",
];

const valueMarker = /<!-- rvw-value:([A-Z0-9_]+) -->(\d+)<!-- \/rvw-value -->/g;

describe("e2e viewer port", () => {
  it("uses the product default and rejects an override that is not a port", () => {
    expect(resolveE2eViewerPort(undefined)).toBe(DEFAULT_VIEWER_PORT);
    expect(resolveE2eViewerPort("0")).toBe(0);
    expect(resolveE2eViewerPort(String(DEFAULT_VIEWER_PORT))).toBe(DEFAULT_VIEWER_PORT);
    expect(resolveRealisticE2ePort(undefined, DEFAULT_VIEWER_PORT)).toBe(DEFAULT_VIEWER_PORT + 1);
    expect(resolveRealisticE2ePort("44000", DEFAULT_VIEWER_PORT)).toBe(44000);
    expect(() => resolveE2eViewerPort("")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveE2eViewerPort("1e2")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveE2eViewerPort("65536")).toThrow(/RVW_E2E_PORT/);
    expect(() => resolveRealisticE2ePort(undefined, 65_535)).toThrow(/RVW_REALISTIC_E2E_PORT/);
  });

  it("keeps every documented default viewer port equal to the shared constant", () => {
    const token = String(DEFAULT_VIEWER_PORT);
    for (const path of currentPortDocs) {
      const source = readFileSync(path, "utf8");
      const marked = [...source.matchAll(valueMarker)].filter(
        (match) => match[1] === "DEFAULT_VIEWER_PORT",
      );
      expect(marked.length, path).toBeGreaterThan(0);
      for (const match of marked) expect(match[2], path).toBe(token);

      let from = 0;
      let mentions = 0;
      while (from < source.length) {
        const index = source.indexOf(token, from);
        if (index < 0) break;
        mentions += 1;
        const inside = marked.some((match) => {
          const start = (match.index ?? 0) + match[0].indexOf(match[2] ?? "");
          return index >= start && index < start + token.length;
        });
        expect(inside, `${path} mentions ${token} outside a default-port marker`).toBe(true);
        from = index + token.length;
      }
      expect(mentions, path).toBe(marked.length);
    }
  });
});
