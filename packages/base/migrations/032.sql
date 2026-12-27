-- Settings › Projects › Workflow: the env (PROJECT_START_ENV) and the mode (PROJECT_START_MODE) a task starts on when its start names none.
ALTER TABLE projects ADD COLUMN start_env TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN start_mode TEXT NOT NULL DEFAULT '';
DELETE FROM project_meta WHERE key = 'global';
