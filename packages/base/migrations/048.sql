-- Settings › Projects › Workflow: the command omac runs once at the root of a new worktree, after its install (PROJECT_WORKTREE_SETUP, #1094).
ALTER TABLE projects ADD COLUMN worktree_setup TEXT NOT NULL DEFAULT '';
DELETE FROM project_meta WHERE key = 'global';
