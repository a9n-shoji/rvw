import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_VIEWER_PORT } from "../../src/shared/constants.js";

const fallbacks = [
  "playwright.config.ts",
  "test/e2e/fixture-server.mjs",
  "test/e2e/realistic-fixture.spec.ts",
  "test/e2e/stress-fixture.spec.ts",
  "test/e2e/viewport-continuity.spec.ts",
];

const currentPortDocs = [
  "README.md",
  "docs/usage.md",
  "docs/architecture.md",
  "docs/implementation-spec.md",
];

describe("default viewer port", () => {
  it("falls back to the shared viewer port", () => {
    for (const path of fallbacks) {
      const source = readFileSync(path, "utf8");
      expect(source, path).toMatch(/RVW_E2E_PORT \?\? DEFAULT_VIEWER_PORT/);
    }
  });

  it("documents that same port for the current setup", () => {
    const port = String(DEFAULT_VIEWER_PORT);
    for (const path of currentPortDocs) {
      expect(readFileSync(path, "utf8"), path).toContain(port);
    }
  });
});
