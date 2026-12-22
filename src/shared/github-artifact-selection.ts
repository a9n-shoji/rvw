import { z } from "zod";
import { MAX_GITHUB_ARTIFACT_QUOTE_LENGTH } from "./constants.js";

// Offsets and quote length use UTF-16 code units, like DOM Range and String.slice.
export const githubArtifactSelectionSchema = z
  .object({
    view: z.enum(["preview", "source"]),
    start: z.number().int().nonnegative().max(0x7fff_ffff),
    quotedText: z
      .string()
      .refine(
        (text) =>
          text.length <= MAX_GITHUB_ARTIFACT_QUOTE_LENGTH &&
          text.trim().length > 0 &&
          !text.includes("\0"),
      ),
  })
  .strict();

export type GitHubArtifactSelection = z.infer<typeof githubArtifactSelectionSchema>;
