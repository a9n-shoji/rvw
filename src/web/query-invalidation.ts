import type { InvalidateQueryFilters, QueryClient } from "@tanstack/react-query";
import type { CommentPlacementBatchResult } from "../domain/models.js";
import type { ChangeSequenceResponse } from "./api.js";

/** Query filters for one domain-revision step. Content changes refresh the PR view on their own. */
export function domainRevisionQueryFilters(
  pullRequestId: string,
  previous: ChangeSequenceResponse["revisions"],
  next: ChangeSequenceResponse["revisions"],
): InvalidateQueryFilters[] {
  const filters: InvalidateQueryFilters[] = [];
  if (
    previous.pullRequests !== next.pullRequests ||
    previous.pullRequestContent !== next.pullRequestContent
  ) {
    filters.push({ queryKey: ["pull-request", pullRequestId] });
  }
  if (previous.comments !== next.comments) {
    filters.push({ queryKey: ["comments", pullRequestId] });
  }
  if (previous.walkthroughs !== next.walkthroughs) {
    filters.push(
      { queryKey: ["walkthroughs", pullRequestId] },
      { queryKey: ["walkthrough", pullRequestId] },
    );
  }
  if (previous.structures !== next.structures) {
    filters.push(
      { queryKey: ["structures", pullRequestId] },
      { queryKey: ["structure", pullRequestId] },
    );
  }
  return filters;
}

export async function cancelAndInvalidateQueries(
  queryClient: QueryClient,
  filters: InvalidateQueryFilters,
): Promise<void> {
  await queryClient.cancelQueries(filters);
  await queryClient.invalidateQueries(filters);
}

function isPlacementComment(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    "failures" in value &&
    Array.isArray(value.failures)
  );
}

function placementResponse(value: unknown): CommentPlacementBatchResult | null {
  if (typeof value !== "object" || value === null) return null;
  if ("comments" in value && Array.isArray(value.comments)) {
    if (!value.comments.every(isPlacementComment)) return null;
    return value as CommentPlacementBatchResult;
  }
  if ("response" in value) return placementResponse(value.response);
  return null;
}

export function placementQueryHasFailures(value: unknown): boolean {
  return placementResponse(value)?.comments.some(({ failures }) => failures.length > 0) ?? false;
}

export async function invalidateFailedPlacementQueries(queryClient: QueryClient): Promise<void> {
  await cancelAndInvalidateQueries(queryClient, {
    predicate: ({ state }) => placementQueryHasFailures(state.data),
  });
}
