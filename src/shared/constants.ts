export const APP_VERSION = "0.20.0";
export const PROTOCOL_VERSION = 9;
export const DEFAULT_VIEWER_PORT = 43_117;

export const GIT_OBJECT_ID_PATTERN = /^[0-9a-f]{40,64}$/i;
export const GITHUB_ARTIFACT_ID_PATTERN = /^(?:pr-[1-9]\d{0,15}|file-[a-f0-9]{64})$/;
export const CONTENT_FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

export const MAX_TEXT_DOCUMENT_BYTES = 1024 * 1024;
export const MAX_MARKDOWN_ASSET_BYTES = 5 * 1024 * 1024;
export const MAX_REPOSITORY_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_GITHUB_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_GITHUB_ATTACHMENT_STDERR_BYTES = 64 * 1024;
export const GITHUB_ATTACHMENT_TIMEOUT_MS = 30_000;
export const MAX_COMMENT_BODY_BYTES = 64 * 1024;
export const MAX_GITHUB_ARTIFACT_QUOTE_LENGTH = 8192;
export const MAX_HTTP_BODY_BYTES = 8 * 1024 * 1024;
export const MAX_AUTHOR_LABEL_CHARACTERS = 100;
export const MAX_IDEMPOTENCY_KEY_CHARACTERS = 200;
export const DEFAULT_PULL_REQUEST_LIST_LIMIT = 50;
export const MAX_PULL_REQUEST_LIST_LIMIT = 100;
export const DEFAULT_COMMENT_LIST_LIMIT = 50;
export const MAX_COMMENT_LIST_LIMIT = 100;
export const DEFAULT_WALKTHROUGH_LIST_LIMIT = 50;
export const MAX_WALKTHROUGH_LIST_LIMIT = 100;
export const DEFAULT_COMMENT_WATCH_LIMIT = 100;
export const MAX_COMMENT_WATCH_LIMIT = 100;
export const DEFAULT_COMMENT_WATCH_INTERVAL_SECONDS = 10;
export const MAX_COMMENT_WATCH_INTERVAL_SECONDS = 300;
export const MAX_COMMENT_LIST_BODY_PREVIEW_BYTES = 512;
export const MAX_CODE_REFERENCES = 200;
export const MAX_CODE_REFERENCE_LABEL_CHARACTERS = 200;
export const MAX_CODE_REFERENCE_PATH_CHARACTERS = 4_096;
export const MAX_CODE_REFERENCE_DESCRIPTION_CHARACTERS = 1_000;
export const MAX_WALKTHROUGH_BODY_BYTES = 256 * 1024;
export const MAX_WALKTHROUGH_TITLE_CHARACTERS = 200;
export const MAX_SEARCH_QUERY_BYTES = 1024;
export const MAX_SEARCH_RESULTS = 500;
export const MAX_SEARCH_STDOUT_BYTES = 8 * 1024 * 1024;

export const DEFAULT_PROCESS_TIMEOUT_MS = 30_000;
export const DEFAULT_PROCESS_STDOUT_BYTES = 16 * 1024 * 1024;
export const DEFAULT_PROCESS_STDERR_BYTES = 2 * 1024 * 1024;

// Navigation resource budgets. Internal tuning values, not language-pack/API contracts.
export const NAVIGATION_CACHE_BYTES = 16 * 1024 * 1024; // Retained derived blob metadata.
export const NAVIGATION_LOOKUP_BYTES = 16 * 1024 * 1024; // Newly read/parsed source per lookup; reused metadata is free.
export const NAVIGATION_LOOKUP_MS = 10_000; // Bound broad-name exploration.
export const NAVIGATION_CONCURRENCY = 8; // Bound simultaneous Git work and queued parser input.
export const NAVIGATION_CANDIDATES = 100; // Keep the popup and API response usable.
export const NAVIGATION_CAPTURES = 20_000; // Bound metadata transfer from a small but dense source.
export const NAVIGATION_BATCH_FILES = 32; // Amortize Git startup without retaining a whole repository.
export const NAVIGATION_BATCH_BYTES = 4 * 1024 * 1024; // Bound buffered cat-file output.
