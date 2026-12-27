-- A mission keeps the Claude account and the model it was started with (the Agents view's Start a mission): its pilot and
-- every specialist it starts run on them, a metier that names its own model keeping it. Empty: the project's choice, as
-- before. Written by packages/code/core/missions.ts alone. Only new columns.
ALTER TABLE missions ADD COLUMN agent TEXT NOT NULL DEFAULT '';
ALTER TABLE missions ADD COLUMN model TEXT NOT NULL DEFAULT '';
