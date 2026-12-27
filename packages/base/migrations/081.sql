-- The limit of agents of each worker (#1203, docs/WORKERS.md § 7): the loop starts a task there only below it. NULL: no limit.
-- Set from the Machines view; written by packages/workers/core/workers.ts only. This server's limit is OMAC_MAX_AGENTS.
ALTER TABLE workers ADD COLUMN max_agents INTEGER;
