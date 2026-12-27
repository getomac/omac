-- The title of a lease's task when it has no issue to take it from (#1904): a free session started on a worker, its first
-- line of the prompt, shown on its card. Empty for a task of an issue. Written by packages/workers/core/workers.ts (leaseTitle).
ALTER TABLE task_leases ADD COLUMN title TEXT NOT NULL DEFAULT '';
