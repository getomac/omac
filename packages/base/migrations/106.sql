-- The watches (#1638): what the project's companion or the user asked omac to watch on a task, a PR, an issue or a
-- mission (target_kind, target: a task's path, a number, a mission's id), the event awaited (plan, question, pr, ready,
-- conflict, done, blocked, failed) and what omac does when it comes: alert (omac tells the user itself on its channels,
-- a comma list of cockpit, phone, slack) or wake (omac wakes the companion with its instruction). A watch serves once:
-- state active, then fired (fired_at, path: the task it fired on, fired_text: what was said) or removed. Closed rows
-- older than a week are dropped. Written by packages/code/core/watches.ts alone.
CREATE TABLE watches (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target TEXT NOT NULL,
  event TEXT NOT NULL,
  action TEXT NOT NULL,
  channels TEXT NOT NULL DEFAULT '',
  instruction TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT 'user',
  state TEXT NOT NULL DEFAULT 'active',
  at REAL NOT NULL,
  fired_at REAL,
  path TEXT NOT NULL DEFAULT '',
  fired_text TEXT NOT NULL DEFAULT ''
);
CREATE INDEX watches_state ON watches (state, root);
