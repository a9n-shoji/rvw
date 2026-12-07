import { RvwError } from "./errors.js";

const writeKeyPattern = /^[^/#\s]+\/[^/#\s]+(?:#[^/#\s]+)?$/;

export interface CanonicalCommentWatchWriteKey {
  writeKey: string;
  repositoryKey: string;
  hasBranch: boolean;
}

/** Repository names compare case-insensitively. Branch text keeps its case. */
export function canonicalCommentWatchWriteKey(writeKey: string): CanonicalCommentWatchWriteKey {
  if (!writeKeyPattern.test(writeKey)) {
    throw new RvwError("INVALID_INPUT", "writer reservation keyはowner/repository形式です。");
  }
  const hash = writeKey.indexOf("#");
  const repositoryKey = (hash < 0 ? writeKey : writeKey.slice(0, hash)).toLowerCase();
  if (hash < 0) return { writeKey: repositoryKey, repositoryKey, hasBranch: false };
  let decoded: string;
  try {
    decoded = decodeURIComponent(writeKey.slice(hash + 1));
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    throw new RvwError("INVALID_INPUT", "writer reservation keyはowner/repository形式です。", {
      cause: error,
    });
  }
  return {
    writeKey: `${repositoryKey}#${encodeURIComponent(decoded)}`,
    repositoryKey,
    hasBranch: true,
  };
}
