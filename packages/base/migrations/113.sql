-- The end of each task (#1852): delivered (its PR ready), blocked (a question, a conflict, a CI red twice), failed (the
-- agent gone, a delivery refused) or finished without a PR, one row per task's path. key: the ending as seen (its kind,
-- cause and head, or since), so the same ending wakes the companion once and a new one (a new commit) replaces it. state:
-- waiting (the companion woken, no card yet), carded (its card waits), decided (the card answered), fallback (no card in
-- time: omac posted its own, proposal), gone (the ending passed), noted (a first red CI, told to nobody). ci_reds and
-- ci_head count the red CIs by head. Rows of tasks no longer there are dropped. Written by packages/code/core/endings.ts alone.
CREATE TABLE task_endings (
  path TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  number INTEGER,
  kind TEXT NOT NULL,
  cause TEXT NOT NULL DEFAULT '',
  key TEXT NOT NULL,
  at REAL NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting',
  proposal INTEGER,
  ci_reds INTEGER NOT NULL DEFAULT 0,
  ci_head TEXT NOT NULL DEFAULT ''
);
-- A point's task (its path) and when the companion gave its opinion on it: what tells an ending blocked on a question it
-- has its card (#1852).
ALTER TABLE decision_asked ADD COLUMN path TEXT NOT NULL DEFAULT '';
ALTER TABLE decision_asked ADD COLUMN opined_at REAL;
