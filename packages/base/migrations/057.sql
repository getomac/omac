-- Settings › Projects › Workflow: the machine a task of the project is preselected on at its Start (PROJECT_WORKER, #1179).
ALTER TABLE projects ADD COLUMN worker TEXT NOT NULL DEFAULT '';
DELETE FROM project_meta WHERE key = 'global';
