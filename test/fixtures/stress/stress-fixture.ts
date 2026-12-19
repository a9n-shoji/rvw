import type { CommentTarget } from "../../../src/domain/models.js";

export interface StressCommentInput {
  target: CommentTarget;
  body: string;
  authorLabel: string;
}

export function createStressCommentInputs(
  count: number,
  options: {
    pullRequestId: string;
    sourceOid: string;
    path: string;
    line?: number;
  },
): StressCommentInput[] {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("stress comment count is invalid");
  const line = options.line ?? 1;
  return Array.from({ length: count }, (_, index) => ({
    target: {
      kind: "document",
      documentKind: "repository-file",
      sourceOid: options.sourceOid,
      path: options.path,
      startLine: line,
      endLine: line,
    },
    body: `Performance fixture ${index + 1}`,
    authorLabel: "Performance fixture",
  }));
}

export function createLongStressDocument(lineCount = 10_000): string {
  if (!Number.isSafeInteger(lineCount) || lineCount < 1) {
    throw new Error("stress document line count is invalid");
  }
  return `${Array.from(
    { length: lineCount },
    (_, index) => `stress line ${index + 1}: ${"payload ".repeat((index % 8) + 1).trimEnd()}`,
  ).join("\n")}\n`;
}
