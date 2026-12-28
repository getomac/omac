-- The starts given to a worker (#2119), one row per task, until the flow that asked it or omac has said how it ended. task:
-- ROOT#issue, or ROOT#free-… for a free session; action: the job that sent the order task-start; verb and args: what was
-- asked, for a relaunch to ask the same; branch: the task's, fresh 1 when it was made for this start (deleted if the start
-- fails and nobody committed on it); failed_at and reason: a start that failed once nobody waited for its answer, told as an
-- end of task, null and '' before. Written by packages/code/core/workerStarts.ts alone.
CREATE TABLE worker_starts (
  task TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  worker TEXT NOT NULL,
  verb TEXT NOT NULL,
  args TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  fresh INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  asked_at REAL NOT NULL,
  failed_at REAL,
  reason TEXT NOT NULL DEFAULT ''
);
