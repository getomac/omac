-- Asana and the dedicated WordPress of each worktree are gone (#1381, docs/LEGACY.md): the gids of the issues' Asana
-- tasks go, and so do the projects' PROJECT_ASANA and PROJECT_WP_WORKTREE settings.
ALTER TABLE issues DROP COLUMN asana_tasks;
UPDATE project_settings SET settings = json_remove(settings, '$.PROJECT_ASANA', '$.PROJECT_WP_WORKTREE', '$.PROJECT_WP_SHARED');
