CREATE TABLE scheduler_tasks (
  name TEXT PRIMARY KEY,
  every_seconds INTEGER NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  last_trigger TEXT,
  last_started REAL,
  last_ended REAL,
  last_code INTEGER
);
