-- Routines (#1086): an agent launched on a cron cadence, without issue or PR, whose result lands in the inbox.
-- root is the project's path; prompt_file is a name under prompts/routines/ (empty: the prompt text is used); next_at is the
-- next due time (epoch seconds), NULL while the routine is paused.
CREATE TABLE routines (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  root TEXT NOT NULL,
  prompt_file TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  agent TEXT NOT NULL DEFAULT 'claude',
  model TEXT NOT NULL DEFAULT '',
  cron TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  next_at REAL,
  created_at REAL NOT NULL
);
-- status: running | ok | error | waiting (the budget holds it; the next beat retries). message_id is the inbox message it left.
CREATE TABLE routine_runs (
  id INTEGER PRIMARY KEY,
  routine_id INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  started_at REAL NOT NULL,
  ended_at REAL,
  status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd REAL,
  message_id INTEGER
);
CREATE INDEX routine_runs_routine ON routine_runs(routine_id, started_at);
ALTER TABLE inbox_messages ADD COLUMN error INTEGER NOT NULL DEFAULT 0;
