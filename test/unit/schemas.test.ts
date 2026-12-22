import { describe, expect, it } from "vitest";
import { commentTargetInputSchema } from "../../src/application/agent-command-schemas.js";
import { MAX_GITHUB_ARTIFACT_QUOTE_LENGTH } from "../../src/shared/constants.js";
import {
  commentTargetSchema,
  resolveCodeReferencePlacementSchema,
  resolveCommentPlacementsSchema,
} from "../../src/server/schemas.js";

describe("commentTargetSchema", () => {
  it("validates GitHub Artifact selections on HTTP and CLI without trimming the quote", () => {
    const selection = { view: "preview", start: 0, quotedText: "  🧪\n 結果  " };
    const target = {
      kind: "github-artifact",
      artifactId: "pr-7",
      sourceDocumentHash: "7".repeat(64),
      selection,
    };
    for (const schema of [commentTargetSchema, commentTargetInputSchema]) {
      expect(schema.parse(target)).toEqual(target);
      const longest = "🧪".repeat(MAX_GITHUB_ARTIFACT_QUOTE_LENGTH / 2);
      const source = { ...target, selection: { view: "source", start: 9, quotedText: longest } };
      expect(schema.parse(source)).toEqual(source);
      for (const invalid of [
        null,
        {},
        { ...selection, view: "html" },
        { ...selection, start: -1 },
        { ...selection, start: 0.5 },
        { ...selection, start: 2 ** 31 },
        { ...selection, quotedText: " \t\n" },
        { ...selection, quotedText: "before\0after" },
        { ...selection, quotedText: longest + "!" },
        { ...selection, end: 12 },
      ]) {
        expect(schema.safeParse({ ...target, selection: invalid }).success).toBe(false);
      }
    }
  });

  it("requires the viewed GitHub artifact ID and hash on HTTP and CLI targets", () => {
    const target = {
      kind: "github-artifact",
      artifactId: "pr-12",
      sourceDocumentHash: "a".repeat(64),
    };
    for (const schema of [commentTargetSchema, commentTargetInputSchema]) {
      expect(schema.parse(target)).toEqual(target);
      const file = { ...target, artifactId: `file-${"b".repeat(64)}` };
      expect(schema.parse(file)).toEqual(file);
      for (const invalid of [
        { sourceDocumentHash: undefined },
        { sourceDocumentHash: "bad-hash" },
        { artifactId: "https://example.test" },
        { artifactId: "pr-0" },
        { artifactId: "file-not-a-digest" },
        { artifactName: "Injected name" },
        { htmlAnchor: { fenceStartLine: 1, path: [0] } },
        { startLine: 1, endLine: 2 },
      ]) {
        expect(schema.safeParse({ ...target, ...invalid }).success).toBe(false);
      }
    }
  });

  it.each([
    { kind: "pull-request" },
    {
      kind: "walkthrough",
      walkthroughId: "70000000-0000-4000-8000-000000000001",
    },
    {
      kind: "document",
      documentKind: "pull-request-markdown",
      startLine: 1,
      endLine: 1,
    },
    {
      kind: "document",
      documentKind: "repository-file",
      sourceOid: "a".repeat(40),
      path: "src/fixture.ts",
      startLine: 1,
      endLine: 1,
    },
  ])("accepts $kind $documentKind targets", (target) => {
    expect(commentTargetSchema.safeParse(target).success).toBe(true);
  });
});

describe("resolveCommentPlacementsSchema", () => {
  it("accepts every comment in reviews larger than 500 threads", () => {
    const commentIds = Array.from(
      { length: 501 },
      (_, index) => `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
    );
    expect(
      resolveCommentPlacementsSchema.safeParse({
        commentIds,
        destinations: [{ kind: "commit", oid: "a".repeat(40) }],
      }).success,
    ).toBe(true);
  });
});

describe("resolveCodeReferencePlacementSchema", () => {
  it("accepts an exact source reference and destination commit", () => {
    expect(
      resolveCodeReferencePlacementSchema.safeParse({
        sourceOid: "a".repeat(40),
        destinationOid: "b".repeat(40),
        reference: {
          id: "stable-line",
          label: "Stable line",
          path: "src/fixture.ts",
          startLine: 5,
          endLine: 5,
          description: null,
        },
      }).success,
    ).toBe(true);
  });
});
