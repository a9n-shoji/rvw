import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  failedPlacementRefreshForCommentSet,
  refreshFailedPlacementCaches,
} from "../../src/web/failed-placement-refresh.js";
import { placementQueryBelongsToPullRequest } from "../../src/web/query-invalidation.js";

const pullRequestId = "11111111-1111-4111-8111-111111111111";
const otherPullRequestId = "22222222-2222-4222-8222-222222222222";

const successfulPlacement = {
  pullRequestContentFingerprint: "a".repeat(64),
  comments: [{ commentId: "healthy", placements: [], failures: [] }],
  missingCommentIds: [],
};
const partialPlacement = {
  ...successfulPlacement,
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
  it("refreshes only after the same pull request replaces its comment collection", () => {
    const first = [{ id: "comment" }];
    const replaced = [{ id: "comment" }];
    const initial = failedPlacementRefreshForCommentSet(undefined, pullRequestId, first);
    expect(initial.refresh).toBe(false);
    expect(
      failedPlacementRefreshForCommentSet(initial.snapshot, pullRequestId, first).refresh,
    ).toBe(false);
    expect(
      failedPlacementRefreshForCommentSet(initial.snapshot, pullRequestId, replaced).refresh,
    ).toBe(true);
    expect(
      failedPlacementRefreshForCommentSet(initial.snapshot, otherPullRequestId, replaced).refresh,
    ).toBe(false);
  });

  it("scopes document and walkthrough placement caches to their pull request", () => {
    expect(
      placementQueryBelongsToPullRequest(
        ["comment-placements", "document", pullRequestId, "doc-a"],
        pullRequestId,
      ),
    ).toBe(true);
    expect(
      placementQueryBelongsToPullRequest(
        ["walkthrough-comment-placements", pullRequestId, "walkthrough"],
        pullRequestId,
      ),
    ).toBe(true);
    expect(
      placementQueryBelongsToPullRequest(
        ["comment-placements", "document", otherPullRequestId, "doc-a"],
        pullRequestId,
      ),
    ).toBe(false);
    expect(placementQueryBelongsToPullRequest(["comments", pullRequestId], pullRequestId)).toBe(
      false,
    );
  });

  it("invalidates and refetches only this pull request's failed caches, including inactive ones", async () => {
    const hiddenFailedKey = ["comment-placements", "document", pullRequestId, "hidden"] as const;
    const visibleFailedKey = ["comment-placements", "sidebar", pullRequestId, "visible"] as const;
    const healthyKey = ["comment-placements", "document", pullRequestId, "healthy"] as const;
    const otherPullRequestKey = [
      "comment-placements",
      "document",
      otherPullRequestId,
      "hidden",
    ] as const;
    const walkthroughKey = [
      "walkthrough-comment-placements",
      pullRequestId,
      "walkthrough",
    ] as const;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
    });
    queryClient.setQueryData(hiddenFailedKey, partialPlacement);
    queryClient.setQueryData(visibleFailedKey, partialPlacement);
    queryClient.setQueryData(healthyKey, successfulPlacement);
    queryClient.setQueryData(otherPullRequestKey, partialPlacement);
    queryClient.setQueryData(walkthroughKey, partialPlacement);
    queryClient.setQueryData(["comments", pullRequestId], {
      comments: [{ id: "comment", body: "not a placement" }],
    });

    let visibleFetches = 0;
    let healthyFetches = 0;
    const visibleObserver = new QueryObserver(queryClient, {
      queryKey: visibleFailedKey,
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: () => {
        visibleFetches += 1;
        return successfulPlacement;
      },
    });
    const healthyObserver = new QueryObserver(queryClient, {
      queryKey: healthyKey,
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: () => {
        healthyFetches += 1;
        return successfulPlacement;
      },
    });
    const unsubscribeVisible = visibleObserver.subscribe(() => undefined);
    const unsubscribeHealthy = healthyObserver.subscribe(() => undefined);
    try {
      await refreshFailedPlacementCaches(queryClient, pullRequestId);
      await vi.waitFor(() => expect(visibleFetches).toBe(1));

      expect(queryClient.getQueryData(visibleFailedKey)).toEqual(successfulPlacement);
      expect(queryClient.getQueryState(hiddenFailedKey)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(walkthroughKey)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(healthyKey)?.isInvalidated).toBe(false);
      expect(queryClient.getQueryState(otherPullRequestKey)?.isInvalidated).toBe(false);
      expect(queryClient.getQueryState(["comments", pullRequestId])?.isInvalidated).toBe(false);
      expect(healthyFetches).toBe(0);
      expect(queryClient.getQueryState(healthyKey)?.fetchStatus).toBe("idle");

      let hiddenFetches = 0;
      const hiddenObserver = new QueryObserver(queryClient, {
        queryKey: hiddenFailedKey,
        staleTime: Number.POSITIVE_INFINITY,
        queryFn: () => {
          hiddenFetches += 1;
          return successfulPlacement;
        },
      });
      const unsubscribeHidden = hiddenObserver.subscribe(() => undefined);
      try {
        await vi.waitFor(() => expect(hiddenFetches).toBe(1));
      } finally {
        unsubscribeHidden();
      }
      expect(healthyFetches).toBe(0);
    } finally {
      unsubscribeVisible();
      unsubscribeHealthy();
    }
  });
});
