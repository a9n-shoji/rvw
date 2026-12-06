import { describe, expect, it } from "vitest";
import {
  storedCommentTargetKind,
  storedDocumentKind,
} from "../../src/domain/stored-comment-target.js";

describe("stored comment targets", () => {
  it("accepts the target and document kinds the schema stores", () => {
    expect(
      (["pull_request", "document", "walkthrough"] as const).map(storedCommentTargetKind),
    ).toEqual(["pull_request", "document", "walkthrough"]);
    expect((["pull_request_markdown", "repository_file"] as const).map(storedDocumentKind)).toEqual(
      ["pull_request_markdown", "repository_file"],
    );
  });

  it("rejects a target or document kind outside the schema", () => {
    const invalid = expect.objectContaining({ code: "DATABASE_ERROR" });
    expect(() => storedCommentTargetKind("repository_file")).toThrow(invalid);
    expect(() => storedDocumentKind("walkthrough")).toThrow(invalid);
  });
});
