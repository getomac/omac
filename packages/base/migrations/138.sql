-- What a routine's run did when it leaves no message (#2062): a JSON list of {key, params}, sentences the cockpit translates
-- and joins, '' for none. Written by packages/conversation/core/routines.ts alone.
ALTER TABLE routine_runs ADD COLUMN said TEXT NOT NULL DEFAULT '';
