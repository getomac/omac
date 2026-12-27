-- Artifacts (#1335): a document, a page, a table or an image the project's companion (path '') or a task's agent (path:
-- its worktree) shows beside its chat, kept after the task is cleaned. A name is one artifact per (root, path); writing
-- it again adds a version and keeps the previous ones. The bytes are in STATE/artifacts/ID/FILE. Written by
-- core/artifacts.ts alone.
CREATE TABLE artifacts (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  created REAL NOT NULL,
  updated REAL NOT NULL,
  UNIQUE (root, path, name)
);
CREATE INDEX artifacts_updated ON artifacts (updated);
CREATE TABLE artifact_versions (
  artifact INTEGER NOT NULL REFERENCES artifacts (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  kind TEXT NOT NULL,
  file TEXT NOT NULL,
  size INTEGER NOT NULL,
  at REAL NOT NULL,
  PRIMARY KEY (artifact, version)
);
