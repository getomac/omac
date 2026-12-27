-- The main events of the tasks (#1340): a PR opened, a PR in conflict with its base, a CI really red (not a refusal for
-- GitHub billing, #1318), a task stopped without delivering nor asking. One detection (packages/code/core/events.ts, between two states
-- of the tasks), two readers: the project's companion (told_at: sent in one message) and the cockpit's list. An event's
-- id says it once (the PR, its head for a conflict or a CI). Rows older than a week are dropped. Written by packages/code/core/events.ts alone.
CREATE TABLE task_events (
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  path TEXT NOT NULL,
  number INTEGER,
  kind TEXT NOT NULL,
  pr INTEGER,
  title TEXT NOT NULL DEFAULT '',
  ci TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL,
  told_at REAL
);
CREATE INDEX task_events_at ON task_events (at);
