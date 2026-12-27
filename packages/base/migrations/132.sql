-- The first triage of the guided first start (#1896, packages/code/core/firstTriage.ts): when the read of her last three
-- days ended (NULL while it has not), which bounds what the screen counts, and the cause when it failed (refused,
-- unreachable, quota; '' when it went through). Written by packages/code/core/firstStart.ts alone.
ALTER TABLE first_start ADD COLUMN triage_read_at REAL;
ALTER TABLE first_start ADD COLUMN triage_error TEXT NOT NULL DEFAULT '';
