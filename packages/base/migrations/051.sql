-- The project's autopilot setting is gone (#1128): the autopilot is chosen per task and per loop.
ALTER TABLE projects DROP COLUMN autopilot;
DELETE FROM project_meta WHERE key = 'global';
