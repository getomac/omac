-- The guided first start (#2100, docs/COCKPIT.md § Premiers pas): what the user hands to omac, a JSON list of code, projects
-- and daily, which gives the steps shown and their order (packages/code/web/src/firstStartPath.ts); NULL while it was not
-- asked, and for a row of before the question. step takes usage, code, google and tools too; accounts is one of before.
-- rested: the reports of her assistant's metier omac paused itself at the end (a JSON list of routine ids), started again with
-- her first account.
-- Written by packages/code/core/firstStart.ts alone.
ALTER TABLE first_start ADD COLUMN usage TEXT;
ALTER TABLE first_start ADD COLUMN rested TEXT NOT NULL DEFAULT '[]';
