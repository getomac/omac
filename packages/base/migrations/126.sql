-- When the user closed a companion's thread by hand (#1986), null for one that rests by itself: a thread closed by hand
-- leaves the list until something in it concerns the user again. Written by packages/code/core/companionThreads.ts alone.
ALTER TABLE companion_threads ADD COLUMN ended_at REAL;
