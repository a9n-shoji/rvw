import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("agent instructions", () => {
  it("does not forbid npm publish after the package is public", () => {
    const agents = readFileSync(new URL("../../AGENTS.md", import.meta.url), "utf8");
    const pkg = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as {
      private?: boolean;
      publishConfig?: { access?: string };
    };
    expect(pkg.private).not.toBe(true);
    expect(pkg.publishConfig?.access).toBe("public");
    expect(agents).not.toMatch(/do not publish to npm during phase 1/i);
  });
});
