CREATE TABLE shell_runs (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  command TEXT NOT NULL,
  started REAL NOT NULL,
  finished REAL,
  code INTEGER,
  error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX shell_runs_path ON shell_runs(path, started);
