import { RvwError } from "../shared/errors.js";

const storedCommentTargetKinds = {
  pull_request: true,
  document: true,
  walkthrough: true,
  github_artifact: true,
} as const;

const storedDocumentKinds = {
  pull_request_markdown: true,
  repository_file: true,
} as const;

export type StoredCommentTargetKind = keyof typeof storedCommentTargetKinds;
export type StoredDocumentKind = keyof typeof storedDocumentKinds;

function isStoredCommentTargetKind(value: string): value is StoredCommentTargetKind {
  return value in storedCommentTargetKinds;
}

function isStoredDocumentKind(value: string): value is StoredDocumentKind {
  return value in storedDocumentKinds;
}

export function storedCommentTargetKind(value: string): StoredCommentTargetKind {
  if (isStoredCommentTargetKind(value)) return value;
  throw new RvwError("DATABASE_ERROR", "DB列 target_kind が不正です。");
}

export function storedDocumentKind(value: string): StoredDocumentKind {
  if (isStoredDocumentKind(value)) return value;
  throw new RvwError("DATABASE_ERROR", "DB列 document_kind が不正です。");
}
