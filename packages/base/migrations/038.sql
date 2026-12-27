-- A QA run owns its verdict (#1009): qa_runs holds the commit and the content fingerprint (HEAD, the diff against it, the
-- untracked files) the run started on, and a verdict carries its run, the run's head and its fingerprint, never the
-- worktree's at the time the verdict was received.
CREATE TABLE qa_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  head TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  started_at REAL NOT NULL
);
CREATE INDEX qa_runs_by_path ON qa_runs (path, id);
ALTER TABLE qa_verdicts ADD COLUMN run_id INTEGER;
ALTER TABLE qa_verdicts ADD COLUMN fingerprint TEXT NOT NULL DEFAULT '';
