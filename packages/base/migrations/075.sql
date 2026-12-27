-- A mission settles what it owns once the user decides its exit (#1451, packages/code/core/missionExit.ts): the PR, head
-- and branch of each session frozen when the pilot writes its report (the head the user sees and validates), then what
-- became of each (outcome: merged, closed, cleaned, or kept and why), the pilot's in missions.outcome, and settled once
-- every session was handled (a server stopped in between settles again at its start). Written by
-- packages/code/core/missions.ts alone. Only new columns; a mission decided before them is left as it is (settled).
ALTER TABLE mission_specialists ADD COLUMN pr INTEGER;
ALTER TABLE mission_specialists ADD COLUMN head TEXT NOT NULL DEFAULT '';
ALTER TABLE mission_specialists ADD COLUMN branch TEXT NOT NULL DEFAULT '';
ALTER TABLE mission_specialists ADD COLUMN outcome TEXT NOT NULL DEFAULT '';
ALTER TABLE missions ADD COLUMN pilot_branch TEXT NOT NULL DEFAULT '';
ALTER TABLE missions ADD COLUMN outcome TEXT NOT NULL DEFAULT '';
ALTER TABLE missions ADD COLUMN settled INTEGER NOT NULL DEFAULT 0;
UPDATE missions SET settled = 1 WHERE exit != '';
