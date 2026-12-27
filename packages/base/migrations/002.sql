CREATE TABLE usage_agents (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  record TEXT NOT NULL
);
CREATE TABLE usage_status (
  only_row INTEGER PRIMARY KEY CHECK (only_row = 1),
  collector INTEGER NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  read_at REAL NOT NULL
);
