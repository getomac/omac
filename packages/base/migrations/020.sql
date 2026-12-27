-- Agentic QA (#795): the verdicts the QA agent handed to `omac qa verdict`, one row per run, the last of a path is its
-- current verdict. verdict is the validated JSON, route what packages/code/core/qa.ts decided from it (ignore, unclear, pass, back) and
-- head the worktree's commit the verdict was given on.
CREATE TABLE qa_verdicts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  path TEXT NOT NULL,
  head TEXT NOT NULL,
  verdict TEXT NOT NULL,
  route TEXT NOT NULL CHECK (route IN ('ignore', 'unclear', 'pass', 'back')),
  reason TEXT NOT NULL,
  ts REAL NOT NULL
);
CREATE INDEX qa_verdicts_by_path ON qa_verdicts (path, ts);
