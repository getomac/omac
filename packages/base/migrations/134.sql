-- The name you gave a companion's thread (#2034), '' for none: shown in place of its first line (title), which stays what
-- a reply quotes to reach it (threadReplies.ts). Written by packages/code/core/companionThreads.ts alone.
ALTER TABLE companion_threads ADD COLUMN name TEXT NOT NULL DEFAULT '';
