-- Computer use stopped in one session (#1918, docs/WORKERS.md § 10): the Stop and Resume of a task's live bar, one row
-- each, never changed. task: the lease's task id (the one the Mac reads in worker-lease); action: stop or resume; the
-- session is stopped while its last row is a stop. The Stop of the whole Mac stays in computer_use. Written by
-- packages/workers/core/computerUse.ts alone.
CREATE TABLE computer_use_session_events (
  worker TEXT NOT NULL,
  task TEXT NOT NULL,
  at REAL NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('stop', 'resume')),
  by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX computer_use_session_events_task ON computer_use_session_events (worker, task, at);
