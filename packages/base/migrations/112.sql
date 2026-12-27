-- The provider follows a remote task through handoffs, batches and recovery.
ALTER TABLE task_leases ADD COLUMN agent TEXT NOT NULL DEFAULT 'claude';
