import { describe, expect, it } from "vitest";
import { failedPlacementRefreshOnComments } from "../../src/web/failed-placement-refresh.js";

const partialPlacement = {
  comments: [
    {
      commentId: "recoverable",
      placements: [],
      failures: [
        {
          destination: { kind: "commit", oid: "b".repeat(40) },
          error: { code: "COMMIT_NOT_FOUND", message: "missing", suggestions: [] },
        },
      ],
    },
  ],
};

describe("failed placement refresh", () => {
  it("retries a failed placement cache only when the comment collection changes", () => {
    const previous = [{ id: "comment" }];
    const next = [{ id: "comment" }];
    expect(failedPlacementRefreshOnComments(previous, previous, partialPlacement)).toBe(false);
    expect(failedPlacementRefreshOnComments(previous, next, partialPlacement)).toBe(true);
    expect(
      failedPlacementRefreshOnComments(previous, next, {
        comments: [{ commentId: "healthy", placements: [], failures: [] }],
      }),
    ).toBe(false);
    expect(
      failedPlacementRefreshOnComments(previous, next, {
        comments: [{ id: "comment", body: "not a placement" }],
      }),
    ).toBe(false);
  });
});
