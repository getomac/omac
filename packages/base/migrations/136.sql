-- The clean up of a merged task that failed (#2046): its worktree stays with this reason, and it is not tried again for the
-- same KEY (when its PR was merged and the head it left). Written by packages/code/core/mergedClean.ts alone; the row goes
-- with its task.
CREATE TABLE merged_cleanups (
  path TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  reason TEXT NOT NULL,
  at REAL NOT NULL
);
