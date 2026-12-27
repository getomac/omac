-- Update all from the Machines view (#1292, docs/WORKERS.md): when the user asked every worker to follow this server's omac
-- (0: not asked). A Core started after it sends the order update to its own commit at the worker's next poll with no agent
-- working, then clears it. Written by core/workers.ts only.
ALTER TABLE workers ADD COLUMN update_wanted REAL NOT NULL DEFAULT 0;
