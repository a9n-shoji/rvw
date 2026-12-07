import { useEffect, useRef } from "react";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { cancelAndInvalidateQueries, placementQueryHasFailures } from "./query-invalidation.js";

export interface FailedPlacementCommentSnapshot {
  pullRequestId: string;
  comments: unknown;
}

/** Comment placement caches are scoped by pull request, including inactive documents. */
export function placementQueryBelongsToPullRequest(
  queryKey: QueryKey,
  pullRequestId: string,
): boolean {
  if (queryKey[0] === "comment-placements") return queryKey[2] === pullRequestId;
  if (queryKey[0] === "walkthrough-comment-placements") return queryKey[1] === pullRequestId;
  return false;
}

/**
 * A replaced comment collection retries failed placement caches for that pull request.
 * The first collection for a pull request, and a switch to another pull request, do not.
 */
export function failedPlacementRefreshForCommentSet(
  previous: FailedPlacementCommentSnapshot | undefined,
  pullRequestId: string,
  comments: unknown,
): { refresh: boolean; snapshot: FailedPlacementCommentSnapshot } {
  const snapshot = { pullRequestId, comments };
  return {
    refresh:
      previous !== undefined &&
      previous.pullRequestId === pullRequestId &&
      previous.comments !== comments,
    snapshot,
  };
}

export async function refreshFailedPlacementCaches(
  queryClient: QueryClient,
  pullRequestId: string,
): Promise<void> {
  await cancelAndInvalidateQueries(queryClient, {
    predicate: ({ queryKey, state }) =>
      placementQueryBelongsToPullRequest(queryKey, pullRequestId) &&
      placementQueryHasFailures(state.data),
  });
}

export function useRefreshFailedPlacementCaches(
  queryClient: QueryClient,
  pullRequestId: string,
  comments: unknown,
  ready: boolean,
): void {
  const snapshot = useRef<FailedPlacementCommentSnapshot | undefined>(undefined);
  useEffect(() => {
    if (!ready || comments === undefined) return;
    const decision = failedPlacementRefreshForCommentSet(snapshot.current, pullRequestId, comments);
    snapshot.current = decision.snapshot;
    if (!decision.refresh) return;
    void refreshFailedPlacementCaches(queryClient, pullRequestId);
  }, [comments, pullRequestId, queryClient, ready]);
}
