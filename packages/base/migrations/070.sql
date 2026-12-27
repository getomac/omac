-- A project's settings live here, not in projects/<label>.sh any more (#1380): packages/base/core/projectSettings.ts is their
-- only writer and projects them to project-settings.tsv for the shell. The table of the Settings view's rows,
-- a copy of `omac dashboard --project-list`, goes: what stays cached is what only git says of each repo.
CREATE TABLE project_settings (
  label TEXT PRIMARY KEY,
  root TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}'
);
DROP TABLE projects;
CREATE TABLE project_repos (
  path TEXT PRIMARY KEY,
  stamp TEXT NOT NULL,
  facts TEXT NOT NULL
);
DELETE FROM project_meta;
