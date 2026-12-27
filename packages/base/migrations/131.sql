-- When a task-start was given to its worker (#1999): from then on no update of that worker's omac goes until it is answered,
-- a restart of this server in between included. NULL: still held back, or not polled for yet. Written by
-- packages/workers/core/workers.ts alone. The starts that wait as this migration runs may be under way: marked as given.
ALTER TABLE worker_orders ADD COLUMN sent_at REAL;
UPDATE worker_orders SET sent_at = at WHERE name = 'task-start' AND state = 'pending';
