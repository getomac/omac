-- Reliable states, lot 4 (#1012).
-- F34: a transition says what caused it: the event, the task, the session and turn of the agent, the PR, its head and
-- the CI run, where it came from (source) and the build of omac that decided it.
ALTER TABLE transitions ADD COLUMN source TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN build TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN event TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN task TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN session TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN turn TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN pr TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN head TEXT NOT NULL DEFAULT '';
ALTER TABLE transitions ADD COLUMN run TEXT NOT NULL DEFAULT '';
CREATE INDEX transitions_by_task ON transitions (task, at);
CREATE INDEX transitions_by_pr ON transitions (pr, at);

-- F27: one reservation of a task, a PR or a worktree for the UI, the CLI and the loop (packages/code/core/reserve.ts).
CREATE TABLE reservations (
  resource TEXT PRIMARY KEY,
  holder TEXT NOT NULL,
  verb TEXT NOT NULL,
  pid INTEGER NOT NULL,
  at REAL NOT NULL,
  expires REAL NOT NULL
);
CREATE INDEX reservations_by_holder ON reservations (holder);

-- F29: what a flow does after its main result, kept until it is done, so that a restart replays it (packages/code/core/flows.ts).
CREATE TABLE follows (
  id TEXT PRIMARY KEY,
  job TEXT NOT NULL,
  verb TEXT NOT NULL,
  args TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL,
  done_at REAL
);
CREATE INDEX follows_by_state ON follows (state);

-- F30: a held message goes queued, sending, delivered or failed, and is removed with its receipt only (core/held.ts).
ALTER TABLE held_messages ADD COLUMN state TEXT NOT NULL DEFAULT 'queued';
ALTER TABLE held_messages ADD COLUMN job TEXT NOT NULL DEFAULT '';
ALTER TABLE held_messages ADD COLUMN receipt TEXT NOT NULL DEFAULT '';
ALTER TABLE held_messages ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE held_messages ADD COLUMN sent_at REAL;

-- F18: every resource the sync reads keeps its last attempt, its last success and its error apart (packages/code/core/sync.ts).
CREATE TABLE sync_resources (
  resource TEXT PRIMARY KEY,
  last_attempt REAL NOT NULL DEFAULT 0,
  last_success REAL NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);
