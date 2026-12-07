import { useEffect, useRef } from "react";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { placementQueryHasFailures } from "./query-invalidation.js";

/** A new comment collection retries a failed placement cache and leaves a successful one alone. */
export function failedPlacementRefreshOnComments(
  previousComments: unknown,
  comments: unknown,
  placementData: unknown,
): boolean {
  return previousComments !== comments && placementQueryHasFailures(placementData);
}

export function useRefreshFailedPlacements(
  queryClient: QueryClient,
  queryKey: QueryKey,
  comments: unknown,
  placementData: unknown,
): void {
  const previousComments = useRef(comments);
  useEffect(() => {
    const previous = previousComments.current;
    previousComments.current = comments;
    if (!failedPlacementRefreshOnComments(previous, comments, placementData)) return;
    void queryClient.invalidateQueries({ queryKey });
  }, [comments, placementData, queryClient, queryKey]);
}
