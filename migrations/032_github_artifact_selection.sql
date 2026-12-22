ALTER TABLE comment_targets ADD COLUMN artifact_selection TEXT
  CHECK (artifact_selection IS NULL OR (target_kind = 'github_artifact' AND json_valid(artifact_selection)));
