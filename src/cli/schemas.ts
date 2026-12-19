import type {
  CommentExactSource,
  CommentListContext,
  WalkthroughListContext,
} from "../application/rvw-service.js";
import type {
  CodeReference,
  CommentPlacement,
  CommentPost,
  CommentTarget,
  HtmlCommentAnchor,
  MappedRange,
  ReviewComment,
  Walkthrough,
  WalkthroughListItem,
} from "../domain/models.js";
import type { SourceExcerpt } from "../domain/source-excerpt.js";
import { htmlCommentAnchorSchema } from "../shared/html-comment-anchor.js";
import type { WalkthroughAssetMetadata } from "../shared/walkthrough-assets.js";
import { z } from "zod";
import { canonicalInteger } from "../shared/canonical-integer.js";
import { githubArtifactCommentTargetSchema } from "../application/agent-command-schemas.js";
import {
  CONTENT_FINGERPRINT_PATTERN,
  DEFAULT_COMMENT_LIST_LIMIT,
  DEFAULT_COMMENT_WATCH_INTERVAL_SECONDS,
  DEFAULT_COMMENT_WATCH_LIMIT,
  DEFAULT_WALKTHROUGH_LIST_LIMIT,
  MAX_COMMENT_LIST_LIMIT,
  MAX_COMMENT_WATCH_INTERVAL_SECONDS,
  MAX_COMMENT_WATCH_LIMIT,
  MAX_WALKTHROUGH_LIST_LIMIT,
} from "../shared/constants.js";
export {
  commentCreateInputSchema,
  commentPostEditInputSchema,
  commentReplyInputSchema,
  pullRequestSyncInputSchema,
  walkthroughPublishInputSchema,
  walkthroughUpdateInputSchema,
} from "../application/agent-command-schemas.js";

export const commentListOptionsSchema = z.object({
  state: z.enum(["unresolved", "resolved", "all"]).default("unresolved"),
  limit: canonicalInteger({
    min: 1,
    max: MAX_COMMENT_LIST_LIMIT,
    fallback: DEFAULT_COMMENT_LIST_LIMIT,
  }),
  offset: canonicalInteger({ min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 }),
});

export const walkthroughListOptionsSchema = z.object({
  limit: canonicalInteger({
    min: 1,
    max: MAX_WALKTHROUGH_LIST_LIMIT,
    fallback: DEFAULT_WALKTHROUGH_LIST_LIMIT,
  }),
  offset: canonicalInteger({ min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 }),
});

export const commentWatchOptionsSchema = z
  .object({
    after: z.string().min(1).max(512).optional(),
    interval: canonicalInteger({ min: 1, max: MAX_COMMENT_WATCH_INTERVAL_SECONDS }).optional(),
    intervalMs: canonicalInteger({
      min: 100,
      max: MAX_COMMENT_WATCH_INTERVAL_SECONDS * 1_000,
    }).optional(),
    limit: canonicalInteger({
      min: 1,
      max: MAX_COMMENT_WATCH_LIMIT,
      fallback: DEFAULT_COMMENT_WATCH_LIMIT,
    }),
    once: z.boolean().optional().default(false),
    jsonSeq: z.literal(true),
  })
  .refine(({ interval, intervalMs }) => interval === undefined || intervalMs === undefined, {
    message: "--interval と --interval-ms は同時に指定できません。",
  })
  .transform(({ interval = DEFAULT_COMMENT_WATCH_INTERVAL_SECONDS, intervalMs, ...options }) => ({
    ...options,
    intervalMs: intervalMs ?? interval * 1_000,
  }));

export const commentPullRequestOutputSchema = z
  .object({
    url: z.string(),
    owner: z.string(),
    repository: z.string(),
    number: z.number().int(),
    authorLogin: z.string().nullable(),
    headRepository: z
      .object({ owner: z.string(), name: z.string(), url: z.string() })
      .strict()
      .nullable(),
    title: z.string(),
    body: z.string().optional(),
    baseRefName: z.string(),
    baseOid: z.string(),
    comparisonBaseOid: z.string(),
    headRefName: z.string(),
    headOid: z.string(),
    githubUpdatedAt: z.string(),
    fetchedAt: z.string(),
    localRepositoryPath: z.string(),
  })
  .strict();

const pullRequestCommentTargetOutputSchema = z.object({ kind: z.literal("pull-request") }).strict();
const githubArtifactCommentTargetOutputSchema = githubArtifactCommentTargetSchema.extend({
  artifactName: z.string(),
});
const walkthroughCommentTargetOutputSchema = z
  .object({
    kind: z.literal("walkthrough"),
    walkthroughId: z.string(),
    walkthroughTitle: z.string(),
    htmlAnchor: htmlCommentAnchorSchema.optional(),
    sourceDocumentHash: z.string().nullable(),
    quotedText: z.string().nullable(),
    startLine: z.number().int().nullable(),
    endLine: z.number().int().nullable(),
  })
  .strict();
const pullRequestMarkdownCommentTargetOutputSchema = z
  .object({
    kind: z.literal("document"),
    documentKind: z.literal("pull-request-markdown"),
    sourceDocumentHash: z.string(),
    quotedText: z.string().nullable(),
    startLine: z.number().int().nullable(),
    endLine: z.number().int().nullable(),
  })
  .strict();
const repositoryCommentTargetOutputSchema = z
  .object({
    kind: z.literal("document"),
    documentKind: z.literal("repository-file"),
    sourceOid: z.string(),
    path: z.string(),
    startLine: z.number().int().nullable(),
    endLine: z.number().int().nullable(),
  })
  .strict();
const commentTargetOutputSchema = z.union([
  pullRequestCommentTargetOutputSchema,
  githubArtifactCommentTargetOutputSchema,
  walkthroughCommentTargetOutputSchema,
  pullRequestMarkdownCommentTargetOutputSchema,
  repositoryCommentTargetOutputSchema,
]);

const commentListTargetOutputSchema = z.union([
  pullRequestCommentTargetOutputSchema,
  githubArtifactCommentTargetOutputSchema,
  z
    .object({
      kind: z.literal("walkthrough"),
      walkthroughId: z.string(),
      walkthroughTitle: z.string(),
      startLine: z.number().int().nullable(),
      endLine: z.number().int().nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("document"),
      documentKind: z.literal("pull-request-markdown"),
      startLine: z.number().int().nullable(),
      endLine: z.number().int().nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("document"),
      documentKind: z.literal("repository-file"),
      path: z.string(),
      startLine: z.number().int().nullable(),
      endLine: z.number().int().nullable(),
    })
    .strict(),
]);

const mappedRangeOutputSchema = z
  .object({ startLine: z.number().int(), endLine: z.number().int() })
  .strict();
const currentCommentPlacementOutputSchema = z
  .object({
    outdated: z.literal(false),
    range: mappedRangeOutputSchema.nullable(),
    path: z.string().nullable(),
  })
  .strict();
const outdatedCommentPlacementOutputSchema = z
  .object({
    outdated: z.literal(true),
    range: z.null(),
    path: z.string().nullable(),
  })
  .strict();
const commentPlacementOutputSchema = z.union([
  currentCommentPlacementOutputSchema,
  outdatedCommentPlacementOutputSchema,
]);

const codeReferenceOutputSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    path: z.string(),
    startLine: z.number().int().nullable(),
    endLine: z.number().int().nullable(),
    description: z.string().nullable(),
  })
  .strict();

const commentPostOutputSchema = z
  .object({
    allowChanges: z.boolean(),
    id: z.string(),
    commentId: z.string(),
    body: z.string(),
    relatedCommitOid: z.string().nullable(),
    references: z.array(codeReferenceOutputSchema),
    authorLabel: z.string().nullable(),
    lastModifiedBy: z.enum(["human", "agent"]).nullable(),
    isRoot: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

const reviewCommentOutputSchema = z
  .object({
    id: z.string(),
    ref: z.string(),
    pullRequestId: z.string(),
    createdHeadOid: z.string(),
    resolvedAt: z.string().nullable(),
    resolved: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
    target: commentTargetOutputSchema,
    posts: z.array(commentPostOutputSchema),
  })
  .strict();

const walkthroughAssetMetadataOutputSchema = z
  .object({
    path: z.string(),
    mediaType: z.string(),
    byteLength: z.number().int().min(0),
    sha256: z.string(),
  })
  .strict();
const walkthroughOutputSchema = z
  .object({
    assets: z.array(walkthroughAssetMetadataOutputSchema).optional(),
    id: z.string(),
    ref: z.string(),
    pullRequestId: z.string(),
    sourceOid: z.string(),
    title: z.string(),
    body: z.string(),
    authorLabel: z.string().nullable(),
    diagramBindings: z.record(z.string(), z.string()),
    references: z.array(codeReferenceOutputSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

const sourceExcerptOutputSchema = z
  .object({
    startLine: z.number().int(),
    endLine: z.number().int(),
    text: z.string(),
    truncatedBefore: z.boolean(),
    truncatedAfter: z.boolean(),
    truncatedByBytes: z.boolean(),
  })
  .strict();

const exactSourceOutputSchema = z
  .object({
    sourceOid: z.string(),
    path: z.string(),
    availability: z.enum(["available", "binary", "too-large", "missing"]),
    excerpt: sourceExcerptOutputSchema.nullable(),
  })
  .strict();

export const commentGetOutputSchema = z
  .object({
    ok: z.literal(true),
    pullRequest: commentPullRequestOutputSchema,
    comment: reviewCommentOutputSchema,
    latestHeadOid: z.string(),
    investigationContext: z.string().regex(CONTENT_FINGERPRINT_PATTERN).optional(),
    latestPlacement: commentPlacementOutputSchema,
    exactSource: exactSourceOutputSchema.nullable(),
    walkthrough: walkthroughOutputSchema.nullable(),
    githubState: z
      .object({
        liveCheckedAt: z.string().nullable(),
        staleAgainstGitHub: z.boolean().nullable(),
        live: z
          .object({
            authorLogin: z.string().nullable(),
            headRepository: z
              .object({ owner: z.string(), name: z.string(), url: z.string() })
              .strict()
              .nullable(),
            title: z.string(),
            body: z.string().optional(),
            baseRefName: z.string(),
            baseOid: z.string(),
            headRefName: z.string(),
            headOid: z.string(),
            githubUpdatedAt: z.string(),
          })
          .strict()
          .nullable(),
      })
      .strict(),
  })
  .strict();

const commentListPageOutputSchema = z
  .object({
    offset: z.number().int().min(0),
    limit: z.number().int().min(1).max(MAX_COMMENT_LIST_LIMIT),
    returned: z.number().int().min(0),
    total: z.number().int().min(0),
    hasMore: z.boolean(),
    nextOffset: z.number().int().min(0).nullable(),
  })
  .strict();

const walkthroughListItemOutputSchema = z
  .object({
    id: z.uuid(),
    ref: z
      .string()
      .regex(
        /^rvw:\/\/walkthrough\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
    title: z.string(),
    sourceOid: z.string().regex(/^[0-9a-f]{40,64}$/i),
    authorLabel: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();

const walkthroughListPageOutputSchema = z
  .object({
    offset: z.number().int().min(0),
    limit: z.number().int().min(1).max(MAX_WALKTHROUGH_LIST_LIMIT),
    returned: z.number().int().min(0),
    total: z.number().int().min(0),
    hasMore: z.boolean(),
    nextOffset: z.number().int().min(0).nullable(),
  })
  .strict();

export const commentListOutputSchema = z
  .object({
    ok: z.literal(true),
    pullRequest: commentPullRequestOutputSchema,
    state: z.enum(["unresolved", "resolved", "all"]),
    page: commentListPageOutputSchema,
    comments: z.array(
      z
        .object({
          comment: z
            .object({
              ref: z.string(),
              resolved: z.boolean(),
              createdAt: z.string(),
              updatedAt: z.string(),
              target: commentListTargetOutputSchema,
              postCount: z.number().int().min(1),
              rootPost: z
                .object({
                  body: z.string(),
                  bodyTruncated: z.boolean(),
                  allowChanges: z.boolean(),
                  authorLabel: z.string().nullable(),
                  relatedCommitOid: z.string().nullable(),
                  createdAt: z.string(),
                  updatedAt: z.string(),
                })
                .strict(),
            })
            .strict(),
          latestPlacement: commentPlacementOutputSchema,
        })
        .strict(),
    ),
  })
  .strict();

export const walkthroughListOutputSchema = z
  .object({
    ok: z.literal(true),
    pullRequest: commentPullRequestOutputSchema,
    walkthroughs: z.array(walkthroughListItemOutputSchema),
    page: walkthroughListPageOutputSchema,
  })
  .strict();

export type CommentListOptions = z.infer<typeof commentListOptionsSchema>;
export type CommentGetOutput = z.infer<typeof commentGetOutputSchema>;
export type CommentListOutput = z.infer<typeof commentListOutputSchema>;
export type WalkthroughListOutput = z.infer<typeof walkthroughListOutputSchema>;

// comment get passes these domain values through a strict schema. A key that
// exists on the value and not on the schema is rejected at runtime (see the
// Walkthrough `assets` omission fixed in 0.15.2). Structural assignability
// allows extra keys, so the check is key-wise. A union member is compared with
// the schema member that shares its discriminant. A key that only a sibling
// variant declares does not cover it.
type OutputVariantTag<Value> = Value extends {
  kind: "document";
  documentKind: infer DocumentKind extends string;
}
  ? { kind: "document"; documentKind: DocumentKind }
  : Value extends { kind: infer Kind extends string }
    ? { kind: Kind }
    : Value extends { outdated: infer Outdated extends boolean }
      ? { outdated: Outdated }
      : never;

type SchemaVariantFor<Parsed, Variant> = Parsed extends unknown
  ? [OutputVariantTag<Parsed>, OutputVariantTag<Variant>] extends [
      OutputVariantTag<Variant>,
      OutputVariantTag<Parsed>,
    ]
    ? Parsed
    : never
  : never;

type MissingOutputSchemaKeys<Value, Parsed> = Value extends unknown
  ? [OutputVariantTag<Value>] extends [never]
    ? Exclude<keyof Value, keyof Parsed>
    : [SchemaVariantFor<Parsed, Value>] extends [never]
      ? keyof Value
      : Exclude<keyof Value, keyof SchemaVariantFor<Parsed, Value>>
  : never;

function assertOutputSchemaCovers<Value, Schema extends z.ZodType>(
  schema: Schema,
  proof: [MissingOutputSchemaKeys<Value, z.infer<Schema>>] extends [never]
    ? true
    : {
        error: "Add these keys to the strict output schema before it parses the value";
        missing: MissingOutputSchemaKeys<Value, z.infer<Schema>>;
      },
): Schema {
  void proof;
  return schema;
}

// Zod's `.optional()` includes `| undefined` in the value. exactOptionalPropertyTypes
// keeps that off the domain property, so compare the variants with undefined removed.
type NormalizeOutputVariant<Value> = Value extends readonly unknown[]
  ? Value
  : Value extends object
    ? { [Key in keyof Value]: Exclude<Value[Key], undefined> }
    : Value;

// A new union member is not caught by a key check when its keys already appear
// on another member. Both directions fail that case: a domain variant the
// schema cannot parse, or a schema variant the domain does not have.
type OutputSchemaUnionGap<Domain, Parsed> = [NormalizeOutputVariant<Domain>] extends [
  NormalizeOutputVariant<Parsed>,
]
  ? [NormalizeOutputVariant<Parsed>] extends [NormalizeOutputVariant<Domain>]
    ? true
    : {
        error: "Remove the strict output schema variant that is not part of the domain union";
        extra: Exclude<NormalizeOutputVariant<Parsed>, NormalizeOutputVariant<Domain>>;
      }
  : {
      error: "Add a strict output schema variant before it parses this domain variant";
      missing: Exclude<NormalizeOutputVariant<Domain>, NormalizeOutputVariant<Parsed>>;
    };

function assertOutputSchemaUnionMatches<Domain, Parsed>(
  proof: OutputSchemaUnionGap<Domain, Parsed>,
): void {
  void proof;
}

// `resolved` is added by the CLI and is not a ReviewComment field. Dropping it
// from the strict schema must fail here; a spread payload would still typecheck.
type CliAddedField<Value, Key extends PropertyKey> = Key extends keyof Value
  ? undefined extends Value[Key]
    ? {
        error: "This CLI-added field must be required on the strict output schema";
        key: Key;
      }
    : true
  : {
      error: "Add this CLI-added field to the strict output schema before it parses the value";
      missing: Key;
    };

function assertCliAddedField<Value, Key extends PropertyKey>(
  proof: CliAddedField<Value, Key>,
): void {
  void proof;
}

assertOutputSchemaCovers<Walkthrough, typeof walkthroughOutputSchema>(
  walkthroughOutputSchema,
  true,
);
assertOutputSchemaCovers<WalkthroughAssetMetadata, typeof walkthroughAssetMetadataOutputSchema>(
  walkthroughAssetMetadataOutputSchema,
  true,
);
assertOutputSchemaCovers<ReviewComment, typeof reviewCommentOutputSchema>(
  reviewCommentOutputSchema,
  true,
);
assertOutputSchemaCovers<CommentPost, typeof commentPostOutputSchema>(
  commentPostOutputSchema,
  true,
);
assertOutputSchemaCovers<CodeReference, typeof codeReferenceOutputSchema>(
  codeReferenceOutputSchema,
  true,
);
assertOutputSchemaCovers<CommentTarget, typeof commentTargetOutputSchema>(
  commentTargetOutputSchema,
  true,
);
assertOutputSchemaUnionMatches<CommentTarget, z.infer<typeof commentTargetOutputSchema>>(true);
assertOutputSchemaCovers<HtmlCommentAnchor, typeof htmlCommentAnchorSchema>(
  htmlCommentAnchorSchema,
  true,
);
assertOutputSchemaCovers<CommentPlacement, typeof commentPlacementOutputSchema>(
  commentPlacementOutputSchema,
  true,
);
assertOutputSchemaUnionMatches<CommentPlacement, z.infer<typeof commentPlacementOutputSchema>>(
  true,
);
assertCliAddedField<z.infer<typeof reviewCommentOutputSchema>, "resolved">(true);
assertCliAddedField<
  z.infer<typeof commentListOutputSchema>["comments"][number]["comment"],
  "resolved"
>(true);
assertOutputSchemaCovers<MappedRange, typeof mappedRangeOutputSchema>(
  mappedRangeOutputSchema,
  true,
);
assertOutputSchemaCovers<CommentExactSource, typeof exactSourceOutputSchema>(
  exactSourceOutputSchema,
  true,
);
assertOutputSchemaCovers<SourceExcerpt, typeof sourceExcerptOutputSchema>(
  sourceExcerptOutputSchema,
  true,
);
assertOutputSchemaCovers<WalkthroughListItem, typeof walkthroughListItemOutputSchema>(
  walkthroughListItemOutputSchema,
  true,
);
assertOutputSchemaCovers<CommentListContext["page"], typeof commentListPageOutputSchema>(
  commentListPageOutputSchema,
  true,
);
assertOutputSchemaCovers<WalkthroughListContext["page"], typeof walkthroughListPageOutputSchema>(
  walkthroughListPageOutputSchema,
  true,
);
