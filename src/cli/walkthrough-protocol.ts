import type { WalkthroughListContext } from "../application/rvw-service.js";
import { z } from "zod";
import { formatPullRequest } from "./comment-protocol.js";
import { walkthroughListOutputSchema, type WalkthroughListOutput } from "./schemas.js";

export function formatWalkthroughListOutput(result: WalkthroughListContext): WalkthroughListOutput {
  const output = {
    ok: true,
    pullRequest: formatPullRequest(result.pullRequest),
    walkthroughs: result.walkthroughs,
    page: result.page,
  } satisfies z.input<typeof walkthroughListOutputSchema>;
  return walkthroughListOutputSchema.parse(output);
}
