import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  cancelAndInvalidateQueries,
  domainRevisionQueryFilters,
  invalidateFailedPlacementQueries,
  placementQueryHasFailures,
} from "../../src/web/query-invalidation.js";

describe("cancelAndInvalidateQueries", () => {
  it("starts a new generation when the first fetch has no cached data", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const resolvers: Array<(value: string) => void> = [];
    const queryFn = () =>
      new Promise<string>((resolve) => {
        resolvers.push(resolve);
      });
    const observer = new QueryObserver(queryClient, {
      queryKey: ["generation-race"],
      queryFn,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      await vi.waitFor(() => expect(resolvers).toHaveLength(1));

      const invalidation = cancelAndInvalidateQueries(queryClient, {
        queryKey: ["generation-race"],
        exact: true,
      });
      await vi.waitFor(() => expect(resolvers).toHaveLength(2));

      resolvers[0]!("stale");
      resolvers[1]!("fresh");
      await invalidation;

      expect(queryClient.getQueryData(["generation-race"])).toBe("fresh");
    } finally {
      unsubscribe();
    }
  });
});

describe("placement failure recovery", () => {
  const successfulPlacement = {
    pullRequestContentFingerprint: "a".repeat(64),
    comments: [{ commentId: "healthy", placements: [], failures: [] }],
    missingCommentIds: [],
  };
  const partialPlacement = {
    ...successfulPlacement,
    comments: [
      ...successfulPlacement.comments,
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

  it("recognizes direct and wrapped partial placement responses", () => {
    expect(placementQueryHasFailures(successfulPlacement)).toBe(false);
    expect(placementQueryHasFailures(partialPlacement)).toBe(true);
    expect(
      placementQueryHasFailures({ contentFingerprint: "a".repeat(64), response: partialPlacement }),
    ).toBe(true);
  });

  it("invalidates only this pull request's cached placement queries containing item failures", async () => {
    const pullRequestId = "11111111-1111-4111-8111-111111111111";
    const otherPullRequestId = "22222222-2222-4222-8222-222222222222";
    const failedKey = ["comment-placements", "sidebar", pullRequestId, "failed"] as const;
    const healthyKey = ["comment-placements", "sidebar", pullRequestId, "healthy"] as const;
    const walkthroughKey = [
      "walkthrough-comment-placements",
      pullRequestId,
      "walkthrough",
    ] as const;
    const otherWalkthroughKey = [
      "walkthrough-comment-placements",
      otherPullRequestId,
      "walkthrough",
    ] as const;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(failedKey, partialPlacement);
    queryClient.setQueryData(healthyKey, successfulPlacement);
    queryClient.setQueryData(walkthroughKey, partialPlacement);
    queryClient.setQueryData(otherWalkthroughKey, partialPlacement);
    queryClient.setQueryData(["comments", pullRequestId], {
      comments: [{ id: "comment", body: "not a placement" }],
    });

    await invalidateFailedPlacementQueries(queryClient, pullRequestId);

    expect(queryClient.getQueryState(failedKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(walkthroughKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(healthyKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(otherWalkthroughKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(["comments", pullRequestId])?.isInvalidated).toBe(false);
  });
});

describe("domainRevisionQueryFilters", () => {
  const revisions = {
    pullRequests: 1,
    pullRequestContent: 1,
    comments: 1,
    walkthroughs: 1,
    structures: 1,
    githubArtifacts: 1,
  };

  it("refreshes the pull request view when only title or body content changes", () => {
    expect(
      domainRevisionQueryFilters("pr-1", revisions, { ...revisions, pullRequestContent: 2 }).map(
        (filters) => filters.queryKey,
      ),
    ).toEqual([["pull-request", "pr-1"]]);
  });

  it("refreshes the artifact list independently of PR metadata", () => {
    expect(
      domainRevisionQueryFilters("pr-1", revisions, { ...revisions, githubArtifacts: 2 }).map(
        (filters) => filters.queryKey,
      ),
    ).toEqual([["github-artifacts", "pr-1"]]);
  });

  it("leaves the pull request view in place when another domain changes", () => {
    expect(
      domainRevisionQueryFilters("pr-1", revisions, { ...revisions, comments: 2 }).map(
        (filters) => filters.queryKey,
      ),
    ).toEqual([["comments", "pr-1"]]);
  });
});
