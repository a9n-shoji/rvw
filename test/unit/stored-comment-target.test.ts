import { describe, expect, it } from "vitest";
import {
  storedCommentTargetKind,
  storedDocumentKind,
} from "../../src/domain/stored-comment-target.js";

describe("stored comment targets", () => {
  it("accepts the target and document kinds the schema stores", () => {
    const targetKinds = ["pull_request", "document", "walkthrough", "github_artifact"] as const;
    expect(targetKinds.map(storedCommentTargetKind)).toEqual(targetKinds);
    expect((["pull_request_markdown", "repository_file"] as const).map(storedDocumentKind)).toEqual(
      ["pull_request_markdown", "repository_file"],
    );
  });

  it("rejects a target or document kind outside the schema", () => {
    const invalid = { code: "DATABASE_ERROR" } as const;
    expect(() => storedCommentTargetKind("repository_file")).toThrow(
      expect.objectContaining(invalid),
    );
    expect(() => storedDocumentKind("walkthrough")).toThrow(expect.objectContaining(invalid));
  });
});
