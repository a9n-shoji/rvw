CREATE TABLE github_artifacts (
  pull_request_id TEXT NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  number INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  hash TEXT NOT NULL,
  commit_oid TEXT,
  creator TEXT,
  updated_at TEXT,
  PRIMARY KEY (pull_request_id, id)
);

INSERT INTO app_meta(key, value) VALUES ('revision_github_artifacts', '0');
