-- Settings › Projects › Workflow: the claude.ai connectors the project's task agents and routines get (PROJECT_AGENT_CONNECTORS, #1139).
ALTER TABLE projects ADD COLUMN agent_connectors TEXT NOT NULL DEFAULT '';
DELETE FROM project_meta WHERE key = 'global';
