CREATE TABLE actions (
  id TEXT PRIMARY KEY,
  verb TEXT NOT NULL,
  key TEXT NOT NULL,
  started REAL NOT NULL,
  finished REAL,
  code INTEGER
);
CREATE INDEX actions_by_started ON actions (started);
