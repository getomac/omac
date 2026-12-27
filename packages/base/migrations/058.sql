-- The Claude account of this VPS's pool a task on a worker runs on (#1188, docs/WORKERS.md § 5): its id only (claude,
-- claude-perso), the account whose setup-token the worker asks for by POST /api/worker/token. Never the token.
ALTER TABLE task_leases ADD COLUMN account TEXT NOT NULL DEFAULT '';
