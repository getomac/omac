-- The reply Claude predicted for you at the last turn of a companion's thread, kept when the thread is asked to rest: its rest
-- is a turn, which erases the one its bridge wrote (stream/<agent>/suggestion). suggestion: its text, '' for none;
-- suggested_at: when, epoch seconds. Written by packages/code/core/companionThreads.ts alone.
ALTER TABLE companion_threads ADD COLUMN suggestion TEXT NOT NULL DEFAULT '';
ALTER TABLE companion_threads ADD COLUMN suggested_at REAL NOT NULL DEFAULT 0;
