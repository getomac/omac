-- The text a companion's thread was last asked to rest with (#1986): its turn on it tells the user nothing, so a thread
-- closed by hand never comes back in the list for it. Written by packages/code/core/companionThreads.ts alone.
ALTER TABLE companion_threads ADD COLUMN rest_text TEXT NOT NULL DEFAULT '';
