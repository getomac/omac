-- What a worker reported of a task it runs, and what the Core decided of it (#1190, docs/WORKERS.md § 3.5): its facts and its
-- declarations as they came (a transcript's text and an attachment's bytes left out: they are in the state dir), and the
-- Core's decisions with the ids of the events they rest on (`basis`). Written by core/relay.ts alone.
CREATE TABLE worker_events (
  task TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  type TEXT NOT NULL,
  at REAL NOT NULL,
  received REAL NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  tool TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  basis TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (task, epoch, id)
);
CREATE INDEX worker_events_received ON worker_events (received);
