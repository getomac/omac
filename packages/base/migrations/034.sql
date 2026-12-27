-- Settings › Projects › Workflow: the project in autopilot (PROJECT_AUTOPILOT, #957).
ALTER TABLE projects ADD COLUMN autopilot TEXT NOT NULL DEFAULT '';
DELETE FROM project_meta WHERE key = 'global';
