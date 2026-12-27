-- The environment omac keeps for a project, in the .omac.yml schema, with no file in its repository (#1809,
-- docs/ENVIRONMENTS.md § 9.1): its text, as the user validated it in the Projects view, and its fingerprint. It wins over
-- the repository's .omac.yml and the project's settings. Written by packages/code/core/envtrust.ts alone, projected for the
-- bash in env-validated.tsv (source omac) and env-kept/SHA.yml.
CREATE TABLE env_kept (
  root TEXT PRIMARY KEY,
  sha TEXT NOT NULL,
  content TEXT NOT NULL,
  at REAL NOT NULL
);
