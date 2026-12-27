-- The .omac.yml a user validated for a project (#1221, docs/ENVIRONMENTS.md § 8.3): its fingerprint and its text. omac runs
-- the commands of a project's .omac.yml only while the file has this fingerprint; a change waits for the user, who sees the
-- diff against `content`. Written by packages/code/core/envtrust.ts alone, projected for the bash in env-validated.tsv.
CREATE TABLE env_validations (
  root TEXT PRIMARY KEY,
  sha TEXT NOT NULL,
  content TEXT NOT NULL,
  at REAL NOT NULL
);
