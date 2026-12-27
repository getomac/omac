-- A task that runs on a worker, followed by the cockpit (#1156, docs/WORKERS.md § 3.3-3.4). Written by core/workers.ts only.
-- branch: the task's branch, from its task-start. seq: the number of the last batch of state files the worker relayed and
-- the Core applied (a batch numbered no higher is a duplicate). git: what the worker last said of the worktree's git, as JSON
-- (ahead, added, removed, dirty, unpushed, upstream, head), the columns state_tasks reads with git -C for a local row.
ALTER TABLE task_leases ADD COLUMN branch TEXT NOT NULL DEFAULT '';
ALTER TABLE task_leases ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE task_leases ADD COLUMN git TEXT NOT NULL DEFAULT '{}';
