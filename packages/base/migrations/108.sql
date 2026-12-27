-- The connectors a workspace changes of each metier for its projects' agents (#1684, docs/WORKSPACES.md): a JSON
-- {metier: {add: [connector…], remove: [connector…]}}, between the metier's own and each project's (the last word).
-- Written by packages/base/core/workspaces.ts alone.
ALTER TABLE workspaces ADD COLUMN connectors TEXT NOT NULL DEFAULT '{}';
