-- Settings › Projects › Workflow: the command the cockpit's Test button runs at the root of a task's worktree (PROJECT_TEST, #1046).
ALTER TABLE projects ADD COLUMN test TEXT NOT NULL DEFAULT '';
DELETE FROM project_meta WHERE key = 'global';

-- What each run of it found, a fact of the task: the command, its exit code and duration, the commit tested.
CREATE TABLE test_runs (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  command TEXT NOT NULL,
  sha TEXT NOT NULL DEFAULT '',
  started REAL NOT NULL,
  finished REAL,
  code INTEGER,
  seconds REAL,
  error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX test_runs_path ON test_runs(path, started);
