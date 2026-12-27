-- The first task of the guided first start (#2102, docs/COCKPIT.md § Premiers pas), each a JSON object, '' while there is none.
-- picks: the issues proposed to her and the repositories they were read in (packages/code/core/firstTask.ts), so that a
-- reload reads nothing again. task: the one she handed to an agent, written before its launch, so that a second click or
-- a restart of omac never launches another.
-- Written by packages/code/core/firstStart.ts alone.
ALTER TABLE first_start ADD COLUMN picks TEXT NOT NULL DEFAULT '';
ALTER TABLE first_start ADD COLUMN task TEXT NOT NULL DEFAULT '';
