import { describe, expect, it } from "vitest";
import {
  createLongStressDocument,
  createStressCommentInputs,
} from "../fixtures/stress/stress-fixture.js";

describe("stress fixture generators", () => {
  it("creates the 100-comment workload used by viewer performance coverage", () => {
    const comments = createStressCommentInputs(100, {
      pullRequestId: "pr",
      sourceOid: "a".repeat(40),
      path: "src/deep.ts",
      line: 7_500,
    });
    expect(comments).toHaveLength(100);
    expect(comments[0]).toMatchObject({ body: "Performance fixture 1" });
    expect(comments.at(-1)).toMatchObject({
      body: "Performance fixture 100",
      target: { startLine: 7_500, endLine: 7_500 },
    });
  });

  it("creates a long document with stable deep lines", () => {
    const document = createLongStressDocument();
    expect(document.split("\n")).toHaveLength(10_001);
    expect(document.split("\n")[7_499]).toContain("stress line 7500");
  });
});
