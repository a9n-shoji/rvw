import { htmlCommentAnchorSchema } from "../shared/html-comment-anchor.js";
import { z } from "zod";
import {
  CONTENT_FINGERPRINT_PATTERN,
  DEFAULT_PULL_REQUEST_LIST_LIMIT,
  GIT_OBJECT_ID_PATTERN,
  MAX_AUTHOR_LABEL_CHARACTERS,
  MAX_COMMENT_BODY_BYTES,
  MAX_CODE_REFERENCES,
  MAX_PULL_REQUEST_LIST_LIMIT,
} from "../shared/constants.js";
import {
  codeReferenceInputSchema,
  githubArtifactCommentTargetSchema,
} from "../application/agent-command-schemas.js";
import { themePreferences } from "../shared/preferences.js";
import { canonicalInteger } from "../shared/canonical-integer.js";

const nullableLine = z.number().int().positive().nullable();

export const commentTargetSchema = z.union([
  z.object({ kind: z.literal("pull-request") }),
  githubArtifactCommentTargetSchema,
  z.object({
    kind: z.literal("walkthrough"),
    walkthroughId: z.uuid(),
    htmlAnchor: htmlCommentAnchorSchema.optional(),
    expectedDocumentHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    startLine: nullableLine.optional().default(null),
    endLine: nullableLine.optional().default(null),
  }),
  z.object({
    kind: z.literal("document"),
    documentKind: z.literal("pull-request-markdown"),
    startLine: nullableLine,
    endLine: nullableLine,
  }),
  z.object({
    kind: z.literal("document"),
    documentKind: z.literal("repository-file"),
    sourceOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
    path: z.string().min(1),
    startLine: nullableLine,
    endLine: nullableLine,
  }),
]);

export const openPullRequestSchema = z.object({
  reference: z.string().min(1).optional(),
  cwd: z.string().min(1),
});

export const pullRequestArchiveSchema = z.object({ archived: z.boolean() }).strict();

export const resetSchema = z.object({ yes: z.boolean() });
export const structureDeleteSchema = z.object({ expectedUpdatedAt: z.string().min(1).max(100) });

export const themePreferenceSchema = z.object({ themePreference: z.enum(themePreferences) });
export const pullRequestListQuerySchema = z.object({
  offset: canonicalInteger({ min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 }),
  limit: canonicalInteger({
    min: 1,
    max: MAX_PULL_REQUEST_LIST_LIMIT,
    fallback: DEFAULT_PULL_REQUEST_LIST_LIMIT,
  }),
  hideArchived: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  hideClosedOrMerged: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
});

export const createCommentSchema = z
  .object({
    allowChanges: z.boolean().optional(),
    pullRequestId: z.uuid(),
    target: commentTargetSchema,
    body: z
      .string()
      .min(1)
      .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_COMMENT_BODY_BYTES),
    authorLabel: z.string().max(MAX_AUTHOR_LABEL_CHARACTERS).nullable().optional(),
    relatedCommitOid: z.string().regex(GIT_OBJECT_ID_PATTERN).nullable().optional(),
    references: z.array(codeReferenceInputSchema).max(MAX_CODE_REFERENCES).optional(),
  })
  .superRefine((input, context) => {
    if ((input.references?.length ?? 0) > 0 && !input.relatedCommitOid) {
      context.addIssue({
        code: "custom",
        path: ["relatedCommitOid"],
        message: "code referenceを持つcomment postにはrelatedCommitOidが必要です。",
      });
    }
  });

export const replySchema = z
  .object({
    allowChanges: z.boolean().optional(),
    body: z
      .string()
      .min(1)
      .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_COMMENT_BODY_BYTES),
    relatedCommitOid: z.string().regex(GIT_OBJECT_ID_PATTERN).nullable().optional(),
    authorLabel: z.string().max(MAX_AUTHOR_LABEL_CHARACTERS).nullable().optional(),
    references: z.array(codeReferenceInputSchema).max(MAX_CODE_REFERENCES).optional(),
  })
  .superRefine((input, context) => {
    if ((input.references?.length ?? 0) > 0 && !input.relatedCommitOid) {
      context.addIssue({
        code: "custom",
        path: ["relatedCommitOid"],
        message: "code referenceを持つcomment postにはrelatedCommitOidが必要です。",
      });
    }
  });

export const editCommentPostSchema = z.object({
  body: z
    .string()
    .min(1)
    .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_COMMENT_BODY_BYTES),
  references: z.array(codeReferenceInputSchema).max(MAX_CODE_REFERENCES).optional(),
});

const placementDocumentRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pull-request-markdown"), pullRequestId: z.uuid() }),
  z.object({
    kind: z.literal("repository-file"),
    pullRequestId: z.uuid(),
    sourceOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
    path: z.string().min(1),
  }),
]);

export const resolveCommentPlacementsSchema = z.object({
  commentIds: z.array(z.uuid()),
  expectedPullRequestContentFingerprint: z.string().regex(CONTENT_FINGERPRINT_PATTERN).optional(),
  destinations: z
    .array(
      z.union([
        z.object({ kind: z.literal("document"), ref: placementDocumentRefSchema }),
        z.object({ kind: z.literal("commit"), oid: z.string().regex(GIT_OBJECT_ID_PATTERN) }),
        z.object({ kind: z.literal("walkthrough"), walkthroughId: z.uuid() }),
      ]),
    )
    .min(1)
    .max(4),
});

export const resolveCodeReferencePlacementSchema = z.object({
  sourceOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
  destinationOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
  reference: codeReferenceInputSchema,
});
