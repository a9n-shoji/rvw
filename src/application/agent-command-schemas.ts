import {
  walkthroughAssetInputSchema,
  MAX_WALKTHROUGH_ASSETS,
} from "../shared/walkthrough-assets.js";
import { htmlCommentAnchorSchema } from "../shared/html-comment-anchor.js";
import { githubArtifactSelectionSchema } from "../shared/github-artifact-selection.js";
import { z } from "zod";
import {
  DEFAULT_PULL_REQUEST_LIST_LIMIT,
  MAX_PULL_REQUEST_LIST_LIMIT,
  CONTENT_FINGERPRINT_PATTERN,
  DEFAULT_COMMENT_LIST_LIMIT,
  DEFAULT_WALKTHROUGH_LIST_LIMIT,
  GIT_OBJECT_ID_PATTERN,
  GITHUB_ARTIFACT_ID_PATTERN,
  MAX_AUTHOR_LABEL_CHARACTERS,
  MAX_CODE_REFERENCE_DESCRIPTION_CHARACTERS,
  MAX_CODE_REFERENCE_LABEL_CHARACTERS,
  MAX_CODE_REFERENCE_PATH_CHARACTERS,
  MAX_CODE_REFERENCES,
  MAX_COMMENT_BODY_BYTES,
  MAX_COMMENT_LIST_LIMIT,
  MAX_WALKTHROUGH_LIST_LIMIT,
  MAX_COMMENT_WATCH_LIMIT,
  MAX_IDEMPOTENCY_KEY_CHARACTERS,
  MAX_WALKTHROUGH_BODY_BYTES,
  MAX_WALKTHROUGH_TITLE_CHARACTERS,
} from "../shared/constants.js";

const nonEmptyString = z.string().min(1);
const commentUri = z.string().regex(/^rvw:\/\/comment\//);
const walkthroughUri = z.string().regex(/^rvw:\/\/walkthrough\//);
const nullableCommentLine = z.number().int().positive().nullable().optional().default(null);
const idempotencyKey = z.string().min(1).max(MAX_IDEMPOTENCY_KEY_CHARACTERS).optional();
const commentWatchTaskFenceSchema = z
  .object({ taskId: z.uuid(), generation: z.number().int().positive() })
  .strict();
const commentWatchLeaseSchema = commentWatchTaskFenceSchema.extend({ leaseId: z.uuid() }).strict();

export const githubArtifactCommentTargetSchema = z
  .object({
    kind: z.literal("github-artifact"),
    artifactId: z.string().regex(GITHUB_ARTIFACT_ID_PATTERN),
    sourceDocumentHash: z.string().regex(CONTENT_FINGERPRINT_PATTERN),
    selection: githubArtifactSelectionSchema.optional(),
  })
  .strict();

export const commentTargetInputSchema = z
  .union([
    z.object({ kind: z.literal("pull-request") }).strict(),
    githubArtifactCommentTargetSchema,
    z
      .object({
        kind: z.literal("walkthrough"),
        walkthroughId: z.uuid(),
        htmlAnchor: htmlCommentAnchorSchema.optional(),
        expectedDocumentHash: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        startLine: nullableCommentLine,
        endLine: nullableCommentLine,
      })
      .strict(),
    z
      .object({
        kind: z.literal("document"),
        documentKind: z.literal("pull-request-markdown"),
        startLine: nullableCommentLine,
        endLine: nullableCommentLine,
      })
      .strict(),
    z
      .object({
        kind: z.literal("document"),
        documentKind: z.literal("repository-file"),
        sourceOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
        path: nonEmptyString,
        startLine: nullableCommentLine,
        endLine: nullableCommentLine,
      })
      .strict(),
  ])
  .superRefine((target, context) => {
    if (target.kind === "pull-request" || target.kind === "github-artifact") return;
    if ((target.startLine === null) !== (target.endLine === null)) {
      context.addIssue({
        code: "custom",
        message: "startLineとendLineは両方指定するか、両方省略してください。",
      });
      return;
    }
    if (target.startLine !== null && target.endLine !== null && target.endLine < target.startLine) {
      context.addIssue({
        code: "custom",
        message: "endLineはstartLine以上にしてください。",
      });
    }
  });

export const codeReferenceInputSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
    label: z.string().min(1).max(MAX_CODE_REFERENCE_LABEL_CHARACTERS),
    path: z.string().min(1).max(MAX_CODE_REFERENCE_PATH_CHARACTERS),
    startLine: z.number().int().positive().nullable().optional().default(null),
    endLine: z.number().int().positive().nullable().optional().default(null),
    description: z.string().max(MAX_CODE_REFERENCE_DESCRIPTION_CHARACTERS).nullable(),
  })
  .strict()
  .superRefine((reference, context) => {
    if ((reference.startLine === null) !== (reference.endLine === null)) {
      context.addIssue({
        code: "custom",
        message: "startLineとendLineは両方指定するか、両方省略してください。",
      });
      return;
    }
    if (
      reference.startLine !== null &&
      reference.endLine !== null &&
      reference.endLine < reference.startLine
    ) {
      context.addIssue({
        code: "custom",
        message: "endLineはstartLine以上にしてください。",
      });
    }
  });

const optionalCodeReferences = z
  .array(codeReferenceInputSchema)
  .max(MAX_CODE_REFERENCES)
  .optional();

function requireRelatedCommitForReferences(
  input: {
    relatedCommitOid?: string | null | undefined;
    references?: unknown[] | undefined;
  },
  context: z.RefinementCtx,
): void {
  if ((input.references?.length ?? 0) > 0 && !input.relatedCommitOid) {
    context.addIssue({
      code: "custom",
      path: ["relatedCommitOid"],
      message: "code referenceを持つcomment postにはrelatedCommitOidが必要です。",
    });
  }
}

export const commentCreateInputSchema = z
  .object({
    pullRequest: nonEmptyString,
    target: commentTargetInputSchema,
    body: z
      .string()
      .min(1)
      .refine((value) => value.trim().length > 0)
      .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_COMMENT_BODY_BYTES, {
        message: `bodyはUTF-8で${MAX_COMMENT_BODY_BYTES} bytes（64 KiB）以下にしてください。`,
      }),
    authorLabel: z.string().max(MAX_AUTHOR_LABEL_CHARACTERS).nullable().optional(),
    relatedCommitOid: z.string().regex(GIT_OBJECT_ID_PATTERN).nullable().optional(),
    references: optionalCodeReferences,
  })
  .strict()
  .superRefine(requireRelatedCommitForReferences);

export const commentReplyInputSchema = z
  .object({
    body: z
      .string()
      .min(1)
      .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_COMMENT_BODY_BYTES, {
        message: `bodyはUTF-8で${MAX_COMMENT_BODY_BYTES} bytes（64 KiB）以下にしてください。`,
      }),
    authorLabel: z.string().max(MAX_AUTHOR_LABEL_CHARACTERS).nullable().optional(),
    relatedCommitOid: z.string().regex(GIT_OBJECT_ID_PATTERN).nullable().optional(),
    references: optionalCodeReferences,
    idempotencyKey,
    watchTask: commentWatchTaskFenceSchema.optional(),
  })
  .strict()
  .superRefine(requireRelatedCommitForReferences);

export const commentPostEditInputSchema = z
  .object({
    body: z
      .string()
      .min(1)
      .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_COMMENT_BODY_BYTES, {
        message: `bodyはUTF-8で${MAX_COMMENT_BODY_BYTES} bytes（64 KiB）以下にしてください。`,
      }),
    relatedCommitOid: z.string().regex(GIT_OBJECT_ID_PATTERN).nullable().optional(),
    references: optionalCodeReferences,
    watchTask: commentWatchTaskFenceSchema.optional(),
    expectedAcknowledgementAt: nonEmptyString.optional(),
    expectedInvestigation: z
      .object({
        headOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
        contextHash: z.string().regex(CONTENT_FINGERPRINT_PATTERN),
        history: z
          .object({
            count: z.number().int().positive(),
            hash: z.string().regex(CONTENT_FINGERPRINT_PATTERN),
          })
          .strict(),
        statusUpdatedAt: nonEmptyString,
        expiresAtMs: z.number().int().positive().optional(),
        triggers: z
          .array(z.object({ postId: z.uuid(), updatedAt: nonEmptyString }).strict())
          .min(1),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (input) =>
      input.expectedAcknowledgementAt === undefined ||
      (input.watchTask !== undefined && input.expectedInvestigation === undefined),
    {
      path: ["expectedAcknowledgementAt"],
      message:
        "expectedAcknowledgementAtにはwatchTaskが必要です。expectedInvestigationとは併用できません。",
    },
  )
  .refine((input) => !input.expectedInvestigation || input.watchTask !== undefined, {
    path: ["watchTask"],
    message: "expectedInvestigationにはwatchTaskが必要です。",
  });

export const pullRequestSyncInputSchema = z
  .object({
    pullRequest: nonEmptyString,
    commentUpdates: z
      .array(
        z
          .object({
            commentRef: commentUri,
            reply: z
              .string()
              .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_COMMENT_BODY_BYTES, {
                message: `replyはUTF-8で${MAX_COMMENT_BODY_BYTES} bytes（64 KiB）以下にしてください。`,
              }),
            resolve: z.boolean(),
            references: optionalCodeReferences,
            idempotencyKey,
          })
          .strict(),
      )
      .max(500)
      .optional(),
  })
  .strict();

const walkthroughContentInputSchema = z
  .object({
    assets: z.array(walkthroughAssetInputSchema).max(MAX_WALKTHROUGH_ASSETS).optional(),
    sourceOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
    title: z.string().min(1).max(MAX_WALKTHROUGH_TITLE_CHARACTERS),
    body: z
      .string()
      .min(1)
      .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_WALKTHROUGH_BODY_BYTES),
    authorLabel: z.string().max(MAX_AUTHOR_LABEL_CHARACTERS).nullable().optional(),
    diagramBindings: z.record(z.string(), z.string()).optional(),
    references: z.array(codeReferenceInputSchema).min(1).max(MAX_CODE_REFERENCES),
  })
  .strict();

export const walkthroughPublishInputSchema = walkthroughContentInputSchema.extend({
  pullRequest: nonEmptyString,
});

export const walkthroughUpdateInputSchema = walkthroughContentInputSchema;

export const agentCommandInputSchemas = {
  doctor: z.object({ cwd: nonEmptyString }).strict(),
  "pr.list": z
    .object({
      offset: z.number().int().min(0).default(0),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_PULL_REQUEST_LIST_LIMIT)
        .default(DEFAULT_PULL_REQUEST_LIST_LIMIT),
      hideClosedOrMerged: z.boolean().default(true),
      hideArchived: z.boolean().default(true),
    })
    .strict(),
  "pr.archive": z.object({ reference: nonEmptyString, archived: z.boolean() }).strict(),
  "pr.refresh": z.object({ reference: nonEmptyString }).strict(),
  "pr.sync": pullRequestSyncInputSchema.extend({
    repositoryPath: nonEmptyString.optional(),
    allowUntracked: z.boolean().default(false),
  }),
  "pr.attach": z.object({ reference: nonEmptyString, repositoryPath: nonEmptyString }).strict(),
  "pr.reset.preview": z.object({ reference: nonEmptyString }).strict(),
  "pr.reset": z.object({ reference: nonEmptyString, confirmed: z.literal(true) }).strict(),
  "comment.list": z
    .object({
      reference: nonEmptyString,
      resolved: z.boolean().optional(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_COMMENT_LIST_LIMIT)
        .default(DEFAULT_COMMENT_LIST_LIMIT),
      offset: z.number().int().min(0).default(0),
    })
    .strict(),
  "walkthrough.list": z
    .object({
      reference: nonEmptyString,
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_WALKTHROUGH_LIST_LIMIT)
        .default(DEFAULT_WALKTHROUGH_LIST_LIMIT),
      offset: z.number().int().min(0).default(0),
    })
    .strict(),
  "comment.watch": z
    .object({
      cursor: z.string().min(1).max(512).optional(),
      limit: z.number().int().min(1).max(MAX_COMMENT_WATCH_LIMIT),
    })
    .strict(),
  "comment.watch.activate": z.object({ taskId: z.uuid() }).strict(),
  "comment.watch.verify": commentWatchTaskFenceSchema,
  "comment.watch.reserveWrite": commentWatchLeaseSchema
    .extend({ writeKey: z.string().regex(/^[^/#\s]+\/[^/#\s]+(?:#[^/#\s]+)?$/) })
    .strict(),
  "comment.watch.releaseWrite": commentWatchLeaseSchema,
  "comment.create": commentCreateInputSchema,
  "comment.get": z.object({ uri: commentUri, live: z.boolean().default(false) }).strict(),
  "comment.reply": z.object({ uri: commentUri, reply: commentReplyInputSchema }).strict(),
  "comment.edit": z
    .object({ uri: commentUri, postId: nonEmptyString, edit: commentPostEditInputSchema })
    .strict(),
  "comment.resolve": z.object({ uri: commentUri }).strict(),
  "comment.reopen": z.object({ uri: commentUri }).strict(),
  "walkthrough.get": z.object({ uri: walkthroughUri }).strict(),
  "walkthrough.publish": walkthroughPublishInputSchema,
  "walkthrough.update": z
    .object({ uri: walkthroughUri, content: walkthroughUpdateInputSchema })
    .strict(),
  "walkthrough.delete.preview": z.object({ uri: walkthroughUri }).strict(),
  "walkthrough.delete": z.object({ uri: walkthroughUri, confirmed: z.literal(true) }).strict(),
} as const;

export type AgentCommandOperation = keyof typeof agentCommandInputSchemas;
