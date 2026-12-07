import { describe, expect, it } from "vitest";
import { canonicalCommentWatchWriteKey } from "../../src/shared/comment-watch-write-key.js";

describe("comment watch write keys", () => {
  it("lowercases only the repository and re-encodes the branch", () => {
    expect(canonicalCommentWatchWriteKey("Acme/Repo#Feature%2fA")).toEqual({
      writeKey: "acme/repo#Feature%2FA",
      repositoryKey: "acme/repo",
      hasBranch: true,
    });
    expect(canonicalCommentWatchWriteKey("Acme/Repo")).toEqual({
      writeKey: "acme/repo",
      repositoryKey: "acme/repo",
      hasBranch: false,
    });
  });

  it("rejects a key the database cannot store", () => {
    expect(() => canonicalCommentWatchWriteKey("acme/repo#%")).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
    expect(() => canonicalCommentWatchWriteKey("acme")).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
  });
});
