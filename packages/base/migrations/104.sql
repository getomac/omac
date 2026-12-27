-- A specialist works in one of the project's repos (#1631 settled every PR in the project's folder, which has no remote
-- when the project has several repos): its checkout, '' for the project's own folder. Written by
-- packages/code/core/missions.ts alone.
ALTER TABLE mission_specialists ADD COLUMN repo TEXT NOT NULL DEFAULT '';
