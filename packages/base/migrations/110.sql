-- Reminders at a date (#1740): a watch of event `time` fires when the clock passes due_at (epoch seconds), whatever
-- its target (`none` when it has none); delay (seconds) on an event watch makes it, when its event comes, set a `time`
-- watch due that long after instead of telling. Written by packages/code/core/watches.ts alone.
ALTER TABLE watches ADD COLUMN due_at REAL;
ALTER TABLE watches ADD COLUMN delay REAL;
