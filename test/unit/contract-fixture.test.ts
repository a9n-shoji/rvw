import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import {
  contractRepositoryPaths,
  contractRepositoryText,
} from "../fixtures/contract/contract-repository.mjs";

describe("contract fixture integrity", () => {
  it("provides sources for relative imports", () => {
    const paths = new Set(contractRepositoryPaths);
    for (const filePath of paths) {
      if (!/\.[cm]?[jt]sx?$/u.test(filePath)) continue;
      const text = contractRepositoryText(filePath);
      for (const [, specifier] of text.matchAll(/\bfrom\s+["'](\.[^"']+)["']/gu)) {
        const resolved = posix.join(posix.dirname(filePath), specifier!.replace(/\.js$/u, ".ts"));
        expect(paths, `${filePath} imports missing ${resolved}`).toContain(resolved);
      }
    }
  });

  it("rejects unknown paths", () => {
    expect(() => contractRepositoryText("src/not-declared.ts")).toThrow(
      "unknown contract repository path",
    );
  });
});
